import subprocess

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.pipeline import lrclib
from app.pipeline.ingest import guess_names
from app.schema import Chord, LyricLine, Lyrics, SongAnalysis, Token


def fake_analyzer(source, song_dir, meta, progress):
    progress("识别和弦")
    (song_dir / "playback.m4a").write_bytes(b"0123456789")
    return SongAnalysis(**meta.model_dump(), duration=1.0, beats=[0.0], downbeats=[0.0],
                        chords=[Chord(start=0, end=1, label="C:maj")], tuning_cents=0)


def fake_lyricist(request, source, song_dir, meta, progress):
    assert source.exists()
    if request.text == "boom":
        raise RuntimeError("boom")
    text = request.text or meta.title
    return Lyrics(source="pasted", language="en", matched=1,
                  lines=[LyricLine(start=0, end=1, text=text, tokens=[Token(text=text, start=0, end=1)])])


@pytest.fixture
def wav(tmp_path):
    path = tmp_path / "Artist - Song.wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", str(path)], check=True)
    return path


@pytest.fixture
def app(tmp_path):
    return create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none")


@pytest.fixture
def client(app):
    return TestClient(app, base_url="http://127.0.0.1")


def upload(client, path, **headers):
    with path.open("rb") as file:
        return client.post("/api/songs", files={"file": (path.name, file)}, headers=headers)


def analyze(app, client, wav, **body):
    song_id = upload(client, wav).json()["id"]
    client.post(f"/api/songs/{song_id}/analyze", json={"title": "Song", "artist": "Artist", **body})
    app.state.jobs.wait()
    return song_id


def test_upload_waits_for_the_names_to_be_confirmed(app, client, wav):
    body = upload(client, wav).json()
    app.state.jobs.wait()
    assert body["status"] == "new"
    assert (body["meta"]["title"], body["meta"]["artist"]) == ("Song", "Artist")
    assert client.get(f"/api/songs/{body['id']}").json()["status"] == "new"


def test_analyze_uses_confirmed_names_then_adds_lyrics(app, client, wav):
    song_id = analyze(app, client, wav, title="晴天", artist="周杰伦")
    body = client.get(f"/api/songs/{song_id}").json()
    assert body["status"] == "done" and body["analysis"]["tuningCents"] == 0
    assert body["meta"]["title"] == "晴天"
    assert body["lyrics"]["lines"][0]["text"] == "晴天"
    assert body["lyricsTask"] is None
    ranged = client.get(f"/api/songs/{song_id}/audio", headers={"Range": "bytes=2-4"})
    assert ranged.status_code == 206 and ranged.content == b"234"
    assert upload(client, wav).json()["status"] == "done"


def test_lyrics_can_be_skipped_added_replaced_and_shifted(app, client, wav):
    song_id = analyze(app, client, wav, lyrics="none")
    url = f"/api/songs/{song_id}"
    assert client.get(url).json()["lyrics"] is None
    assert client.put(f"{url}/lyrics/offset", json={"offset": 1}).status_code == 404
    client.post(f"{url}/lyrics", json={"source": "text", "text": "la la"})
    app.state.jobs.wait()
    assert client.get(url).json()["lyrics"]["lines"][0]["text"] == "la la"
    assert client.put(f"{url}/lyrics/offset", json={"offset": -1.5}).json()["lyrics"]["offset"] == -1.5
    assert client.put(f"{url}/lyrics/offset", json={"offset": 999}).status_code == 422


def test_failed_lyrics_keep_the_old_ones_and_report_why(app, client, wav):
    song_id = analyze(app, client, wav)
    client.post(f"/api/songs/{song_id}/lyrics", json={"source": "text", "text": "boom"})
    app.state.jobs.wait()
    body = client.get(f"/api/songs/{song_id}").json()
    assert body["lyrics"]["lines"][0]["text"] == "Song"
    assert body["lyricsTask"]["status"] == "error" and "boom" in body["lyricsTask"]["error"]


def chords_body(*items):
    return {"chords": [{"start": s, "end": e, "label": label} for s, e, label in items]}


def test_edited_chords_are_kept_apart_from_the_analysis_and_can_be_restored(app, client, wav, tmp_path):
    song_id = analyze(app, client, wav)
    url = f"/api/songs/{song_id}/chords"
    body = chords_body((0, 0.5, "A:min7"), (0.5, 1, "D:maj/3"))
    saved = client.put(url, json=body)
    assert saved.status_code == 200
    assert [c["label"] for c in saved.json()["editedChords"]] == ["A:min7", "D:maj/3"]
    assert saved.json()["analysis"]["chords"][0]["label"] == "C:maj"
    # Analysing again must not throw the corrections away.
    analyze(app, client, wav)
    assert len(client.get(f"/api/songs/{song_id}").json()["editedChords"]) == 2
    assert client.delete(url).json()["editedChords"] is None
    assert client.delete(url).status_code == 200


@pytest.mark.parametrize("body", [
    chords_body(),
    chords_body((0, 1, "Am")),
    chords_body((0, 1, "C:maj/9")),
    chords_body((0.5, 0.5, "C:maj")),
    chords_body((0, 0.8, "C:maj"), (0.5, 1, "G:maj")),
    chords_body((-1, 1, "C:maj")),
    chords_body((0, 99, "C:maj")),
])
def test_rejects_impossible_chords(app, client, wav, body):
    song_id = analyze(app, client, wav)
    assert client.put(f"/api/songs/{song_id}/chords", json=body).status_code == 422
    assert client.get(f"/api/songs/{song_id}").json()["editedChords"] is None


def test_accepts_every_label_the_model_and_the_editor_produce(app, client, wav):
    song_id = analyze(app, client, wav)
    labels = ["N", "Bb:sus4(b7)", "F#:hdim7", "C:maj/7", "A:min/b7", "G:13", "E:maj/b7", "Eb:min/b3"]
    step = 1 / len(labels)
    body = chords_body(*[(i * step, (i + 1) * step, label) for i, label in enumerate(labels)])
    assert client.put(f"/api/songs/{song_id}/chords", json=body).status_code == 200


def test_editing_needs_an_analysis_and_a_local_origin(app, client, wav):
    song_id = upload(client, wav).json()["id"]
    url = f"/api/songs/{song_id}/chords"
    assert client.put(url, json=chords_body((0, 1, "C:maj"))).status_code == 404
    assert client.delete(url, headers={"Origin": "https://evil.example"}).status_code == 403


def test_candidates_show_a_preview(app, client, wav, monkeypatch):
    monkeypatch.setattr(lrclib, "search", lambda *_: [
        {"id": i, "title": "S", "artist": "A", "album": "", "duration": 1.0, "text": text}
        for i, text in ((7, "one\ntwo\nthree"), (8, "[00:01.00]One,\n[00:02.00]two\nthree"), (9, "other"))])
    song_id = upload(client, wav).json()["id"]
    found = client.post(f"/api/songs/{song_id}/lyrics/candidates", json={"title": "S"}).json()
    assert found[0]["preview"] == "one / two" and "text" not in found[0]
    assert [c["id"] for c in found] == [7, 9]


def test_failed_analysis_reports_the_error_and_can_be_retried(tmp_path, wav):
    calls = []

    def flaky(*args):
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("boom")
        return fake_analyzer(*args)

    app = create_app(tmp_path / "songs", flaky, fake_lyricist, web_dir=tmp_path / "none")
    client = TestClient(app, base_url="http://127.0.0.1")
    song_id = analyze(app, client, wav)
    body = client.get(f"/api/songs/{song_id}").json()
    assert body["status"] == "error" and "boom" in body["error"]
    analyze(app, client, wav)
    assert client.get(f"/api/songs/{song_id}").json()["status"] == "done"


def test_rejects_wrong_type_and_broken_file(client, tmp_path):
    text = tmp_path / "notes.txt"
    text.write_text("hi")
    assert upload(client, text).status_code == 415
    fake = tmp_path / "fake.mp3"
    fake.write_text("not audio")
    assert upload(client, fake).status_code == 422


def test_rejects_playlist_disguised_as_audio(client, tmp_path):
    playlist = tmp_path / "list.mp3"
    playlist.write_text("#EXTM3U\n#EXTINF:1,\nhttp://example.invalid/a.ts\n#EXT-X-ENDLIST\n")
    assert upload(client, playlist).status_code == 422


def test_rejects_other_origins_and_hosts(app, client, wav):
    assert upload(client, wav, Origin="https://evil.example").status_code == 403
    assert upload(client, wav, Origin="http://localhost:5173").status_code == 200
    assert TestClient(app, base_url="http://evil.example").get("/api/songs/0").status_code == 400


def test_unknown_or_malformed_id(client):
    assert client.get("/api/songs/0123456789abcdef").status_code == 404
    assert client.get("/api/songs/..%2Fetc").status_code == 404


@pytest.mark.parametrize("name, tags, expected", [
    ("Ed Sheeran - Perfect .mp3", {}, ("Perfect", "Ed Sheeran")),
    ("JayChou-晴天.mp3", {}, ("晴天", "JayChou")),
    ("justatitle.mp3", {}, ("justatitle", "")),
    ("a - b.mp3", {"title": "T", "artist": "A"}, ("T", "A")),
    ("Fujii Kaze - Michi Teyu Ku Official Video.mp3", {}, ("Michi Teyu Ku", "Fujii Kaze")),
    ("再会 Vaundy：MUSIC VIDEO.mp3", {"artist": "vaundy"}, ("再会", "vaundy")),
    ("Anne-Marie - 2002.mp3", {}, ("2002", "Anne-Marie")),
    ("A-ha - Take On Me.mp3", {}, ("Take On Me", "A-ha")),
    ("Anne-Marie - 2002.mp3", {"artist": "Anne-Marie"}, ("2002", "Anne-Marie")),
])
def test_guess_names(name, tags, expected):
    assert guess_names(name, tags) == expected


def test_the_song_list_shows_each_song_with_its_state(app, client, wav):
    assert client.get("/api/songs").json() == []
    song_id = upload(client, wav).json()["id"]
    (listed,) = client.get("/api/songs").json()
    assert (listed["id"], listed["analysed"], listed["duration"]) == (song_id, False, None)
    analyze(app, client, wav)
    client.put(f"/api/songs/{song_id}/chords", json={"chords": [{"start": 0, "end": 1, "label": "G:maj"}]})
    (listed,) = client.get("/api/songs").json()
    assert (listed["analysed"], listed["edited"], listed["duration"], listed["title"]) == (True, True, 1.0, "Song")


def test_reanalysis_replaces_the_result_but_keeps_hand_edits(app, client, wav):
    song_id = analyze(app, client, wav)
    client.put(f"/api/songs/{song_id}/chords", json={"chords": [{"start": 0, "end": 1, "label": "G:maj"}]})
    started = client.post(f"/api/songs/{song_id}/reanalyze").json()
    assert started["reanalysisTask"]["status"] in ("queued", "running")
    app.state.jobs.wait()
    done = client.get(f"/api/songs/{song_id}").json()
    assert done["reanalysisTask"] is None
    assert done["editedChords"][0]["label"] == "G:maj"


def test_reanalysis_needs_an_earlier_analysis(client, wav):
    song_id = upload(client, wav).json()["id"]
    assert client.post(f"/api/songs/{song_id}/reanalyze").status_code == 409


def test_a_failed_reanalysis_is_reported_and_the_old_result_stays(tmp_path, wav):
    calls = []

    def flaky(source, song_dir, meta, progress):
        calls.append(1)
        if len(calls) > 1:
            raise RuntimeError("model gone")
        return fake_analyzer(source, song_dir, meta, progress)

    app = create_app(tmp_path / "songs", flaky, fake_lyricist, web_dir=tmp_path / "none")
    client = TestClient(app, base_url="http://127.0.0.1")
    song_id = analyze(app, client, wav)
    client.post(f"/api/songs/{song_id}/reanalyze")
    app.state.jobs.wait()
    body = client.get(f"/api/songs/{song_id}").json()
    assert body["status"] == "done" and body["analysis"]
    assert body["reanalysisTask"]["status"] == "error"


def lyric_lines(*spans):
    lines = []
    for n, (a, b) in enumerate(spans):
        text = f"line {n} here"
        lines.append(LyricLine(start=a, end=b, text=text, approximate=True, tokens=[Token(text=text, start=a, end=b)]))
    return Lyrics(source="pasted", language="en", matched=1, lines=lines)


def test_one_lyric_line_can_be_reworded_and_moved():
    from app.pipeline.line_edit import LineEditError, edit_line
    lyrics = lyric_lines((1, 3), (4, 6), (8, 9))
    worded = edit_line(lyrics, 1, "new words", None, 10)
    assert worded.lines[1].text == "new words"
    assert "".join(t.text for t in worded.lines[1].tokens) == "new words"
    assert (worded.lines[1].start, worded.lines[1].end) == (4, 6)
    assert worded.lines[0] == lyrics.lines[0]
    moved = edit_line(lyrics, 1, None, 5, 10)
    assert (moved.lines[1].start, moved.lines[1].end) == (5, 7)
    assert moved.lines[1].tokens[0].start == 5
    assert worded.lines[1].approximate and not moved.lines[1].approximate
    assert lyrics.lines[1].approximate  # input untouched
    with pytest.raises(LineEditError):
        edit_line(lyrics, 1, None, 9.5, 10)  # past the next line
    with pytest.raises(LineEditError):
        edit_line(lyrics, 1, "!!!", None, 10)  # nothing to sing
    with pytest.raises(LineEditError):
        edit_line(lyrics, 7, "x", None, 10)


def test_editing_a_line_through_the_service(app, client, wav):
    song_id = analyze(app, client, wav, )
    client.post(f"/api/songs/{song_id}/lyrics", json={"source": "text", "text": "hello"})
    app.state.jobs.wait()
    body = client.put(f"/api/songs/{song_id}/lyrics/lines/0", json={"text": "goodbye now"}).json()
    assert body["lyrics"]["lines"][0]["text"] == "goodbye now"
    assert client.put(f"/api/songs/{song_id}/lyrics/lines/0", json={}).status_code == 422
    assert client.put(f"/api/songs/{song_id}/lyrics/lines/3", json={"text": "x"}).status_code == 422


def test_line_changes_from_a_stale_page_are_refused(app, client, wav, tmp_path):
    song_id = analyze(app, client, wav, )
    client.post(f"/api/songs/{song_id}/lyrics", json={"source": "text", "text": "hello"})
    app.state.jobs.wait()
    path = tmp_path / "songs" / song_id / "lyrics.json"
    lyrics = Lyrics.model_validate_json(path.read_text())
    second = LyricLine(start=1, end=2, text="world again", tokens=[Token(text="world again", start=1, end=2)])
    path.write_text(lyrics.model_copy(update={"lines": [*lyrics.lines, second]}).model_dump_json())
    line = client.get(f"/api/songs/{song_id}").json()["lyrics"]["lines"][0]
    url = f"/api/songs/{song_id}/lyrics/lines/0"
    assert client.put(url, json={"text": "x", "expect_text": "other", "expect_start": line["start"]}).status_code == 409
    assert client.request("DELETE", url, json={"expect_text": "other", "expect_start": line["start"]}).status_code == 409
    body = client.request("DELETE", url, json={"expect_text": line["text"], "expect_start": line["start"]})
    assert body.status_code == 200 and body.json()["lyrics"]["lines"][0]["text"] == "world again"


def test_only_video_sites_are_fetched(client):
    for url in ["https://example.com/a.mp3", "http://localhost:8000/x", "file:///etc/passwd",
                "https://youtube.com.evil.example/watch?v=1", "ftp://youtube.com/x"]:
        assert client.post("/api/downloads", json={"url": url}).status_code == 422, url
    for url in ["https://www.youtube.com/watch?v=abc", "https://youtu.be/abc", "https://www.bilibili.com/video/BV1",
                "https://b23.tv/x", "https://music.youtube.com/watch?v=abc"]:
        from app.pipeline.fetch import check_url
        assert check_url(url) == url


def test_a_downloaded_song_opens_like_an_uploaded_one(tmp_path, wav):
    def fake_download(url, folder, progress):
        progress("下载音频 50%")
        target = folder / "download.wav"
        target.write_bytes(wav.read_bytes())
        return target, "Video Song", "Singer"

    app = create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none", downloader=fake_download)
    client = TestClient(app, base_url="http://127.0.0.1")
    started = client.post("/api/downloads", json={"url": "https://youtu.be/abc"}).json()
    app.state.downloads.wait()
    done = client.get(f"/api/downloads/{started['key']}").json()
    assert done["status"] == "done"
    song = client.get(f"/api/songs/{done['songId']}").json()
    assert (song["meta"]["title"], song["meta"]["artist"]) == ("Video Song", "Singer")
    assert client.get("/api/downloads/0000000000000000").status_code == 404


def test_a_failed_download_says_why(tmp_path):
    from app.pipeline.ingest import AudioError

    def refuse(url, folder, progress):
        raise AudioError("下载失败：这个视频需要登录才能看")

    app = create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none", downloader=refuse)
    client = TestClient(app, base_url="http://127.0.0.1")
    key = client.post("/api/downloads", json={"url": "https://www.bilibili.com/video/BV1"}).json()["key"]
    app.state.downloads.wait()
    body = client.get(f"/api/downloads/{key}").json()
    assert (body["status"], body["error"]) == ("error", "下载失败：这个视频需要登录才能看")


def test_download_failures_are_worded_for_the_user():
    from app.pipeline.fetch import explain
    assert "需要登录" in explain(Exception("\x1b[0;31mERROR:\x1b[0m [youtube] x: Sign in to confirm you're not a bot"))
    assert explain(Exception("")).startswith("下载失败")


def test_the_downloaded_file_is_the_one_ytdlp_reports(tmp_path):
    from app.pipeline.fetch import pick_download
    real, stray = tmp_path / "download.webm", tmp_path / "download.f251.webm"
    real.write_bytes(b"a" * 10)
    stray.write_bytes(b"b" * 99)
    (tmp_path / "download.m4a.part").write_bytes(b"c" * 500)
    assert pick_download({"requested_downloads": [{"filepath": str(real)}]}, tmp_path) == real
    assert pick_download({}, tmp_path) == stray  # no report: the largest finished file, not a partial
    assert pick_download(None, tmp_path / "empty") is None


def test_a_lyric_line_can_be_deleted():
    from app.pipeline.line_edit import LineEditError, delete_line
    lyrics = lyric_lines((1, 3), (4, 6), (8, 9))
    shorter = delete_line(lyrics, 1)
    assert [l.start for l in shorter.lines] == [1, 8]
    assert len(lyrics.lines) == 3
    with pytest.raises(LineEditError):
        delete_line(lyrics, 5)
    with pytest.raises(LineEditError):
        delete_line(lyric_lines((1, 3)), 0)
