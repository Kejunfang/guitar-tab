"""Failures around files, the network and background work."""

import http.client
import json
import ssl
import subprocess
import threading
import urllib.request

import numpy as np
import pytest
import soundfile
from fastapi.testclient import TestClient

from app import main
from app.pipeline import analyze as analysis_module
from app.pipeline import ingest, lrclib, lyrics, models
from app.pipeline.ingest import AudioError
from app.schema import Chord, SongMeta
from test_api import analyze, app, client, fake_analyzer, fake_lyricist, wav  # noqa: F401  (fixtures)
from test_lyrics import HEARD, META, record, run, song  # noqa: F401  (fixtures)


@pytest.fixture
def quiet_models(monkeypatch):
    monkeypatch.setattr(models, "recognize_chords", lambda _: [Chord(start=0, end=3, label="C:maj")])
    monkeypatch.setattr(models, "track_beats", lambda _: ([0.0, 0.5], [0.0]))
    monkeypatch.setattr(models, "tuning_cents", lambda _: 0)


def test_the_duration_comes_from_the_decoded_audio(tmp_path, monkeypatch, quiet_models):
    source = tmp_path / "source.wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=3", str(source)], check=True)
    # Some VBR files report a length far from the real one.
    monkeypatch.setattr(ingest, "probe", lambda _: {"duration": 1.0})
    result = analysis_module.analyze(source, tmp_path, META, lambda _: None)
    assert result.duration == pytest.approx(3.0, abs=0.01)


def test_audio_that_decodes_too_long_is_refused(tmp_path, monkeypatch, quiet_models):
    source = tmp_path / "source.wav"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=3", str(source)], check=True)
    monkeypatch.setattr(ingest, "MAX_SECONDS", 2)
    monkeypatch.setattr(ingest, "probe", lambda _: {"duration": 1.0})
    with pytest.raises(AudioError, match="超过"):
        analysis_module.analyze(source, tmp_path, META, lambda _: None)


def test_lyrics_are_queued_before_the_analysis_becomes_visible(tmp_path, wav, monkeypatch):
    app = main.create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none")
    queued = []
    original = main.save

    def watching(path, model):
        if path.name == "analysis.json":
            queued.append(app.state.jobs.busy(f"lyrics:{path.parent.name}"))
        original(path, model)

    monkeypatch.setattr(main, "save", watching)
    analyze(app, TestClient(app, base_url="http://127.0.0.1"), wav)
    assert queued == [True]


def test_a_status_read_while_analysis_finishes_still_shows_the_lyrics_task(tmp_path, wav, monkeypatch):
    app = main.create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none")
    client = TestClient(app, base_url="http://127.0.0.1")
    song_id = analyze(app, client, wav, lyrics="none")
    original = main.load
    release = threading.Event()

    def finishing_now(path, kind, version):
        # The analysis task queues the lyrics just before this status request reads its result.
        if path.name == "analysis.json" and not release.is_set():
            app.state.jobs.submit(f"lyrics:{song_id}", lambda _: release.wait(5))
        return original(path, kind, version)

    monkeypatch.setattr(main, "load", finishing_now)
    body = client.get(f"/api/songs/{song_id}").json()
    release.set()
    app.state.jobs.wait()
    assert body["lyricsTask"] is not None


def test_shifting_lyrics_cannot_bring_back_replaced_ones(tmp_path, wav, monkeypatch):
    app = main.create_app(tmp_path / "songs", fake_analyzer, fake_lyricist, web_dir=tmp_path / "none")
    client = TestClient(app, base_url="http://127.0.0.1")
    song_id = analyze(app, client, wav)
    url = f"/api/songs/{song_id}"
    original = main.load
    started = []

    def slow_read(path, kind, version):
        value = original(path, kind, version)
        if path.name == "lyrics.json" and not started:
            started.append(True)
            # New lyrics arrive between the offset request's read and its write.
            client_thread = threading.Thread(target=lambda: (
                client.post(f"{url}/lyrics", json={"source": "text", "text": "new words"}), app.state.jobs.wait()))
            client_thread.start()
            client_thread.join(0.5)
            started.append(client_thread)
        return value

    monkeypatch.setattr(main, "load", slow_read)
    client.put(f"{url}/lyrics/offset", json={"offset": 1})
    started[1].join(5)
    app.state.jobs.wait()
    assert client.get(url).json()["lyrics"]["lines"][0]["text"] == "new words"


def test_simultaneous_saves_do_not_trip_over_each_other(tmp_path):
    target = tmp_path / "meta.json"
    errors = []

    def write():
        try:
            for _ in range(200):
                main.save(target, META)
        except OSError as error:
            errors.append(error)

    threads = [threading.Thread(target=write) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert not errors
    assert SongMeta.model_validate_json(target.read_text()) == META
    assert list(tmp_path.iterdir()) == [target]


@pytest.mark.parametrize("failure", [
    http.client.RemoteDisconnected("closed"), ConnectionResetError(), http.client.IncompleteRead(b""),
    ssl.SSLError("bad"), UnicodeDecodeError("utf-8", b"\xff", 0, 1, "bad"),
])
def test_every_network_failure_is_reported_as_the_service_being_unreachable(monkeypatch, failure):
    def broken(*_, **__):
        raise failure

    monkeypatch.setattr(urllib.request, "urlopen", broken)
    with pytest.raises(lrclib.LyricsServiceError):
        lrclib.search("title", "artist", 1.0)


def test_a_wrong_language_guess_is_corrected_before_giving_up_on_the_database(song, monkeypatch):
    japanese = "眠らない港の灯り"
    segments = [{**HEARD[0], "text": japanese, "words": [{"word": japanese, "start": 1.0, "end": 4.0}]}]
    # Only romanised copies and the real words are listed, and the romanised ones are the majority.
    monkeypatch.setattr(lrclib, "search", lambda *_: [
        record(1, "nemuranai minato no akari"), record(2, "nemuranai minato"), record(3, japanese)])
    monkeypatch.setattr(models, "detect_language", lambda _: "ja")
    monkeypatch.setattr(models, "transcribe", lambda _clip, language, *a: segments if language == "ja" else HEARD)
    result = run(song, source="search")
    assert (result.source, result.language, result.lrclib_id) == ("lrclib", "ja", 3)
    assert result.notes == []


def test_falling_back_to_transcription_uses_the_language_that_is_heard(song, monkeypatch):
    monkeypatch.setattr(lrclib, "search", lambda *_: [record(1, "zzz qqq xxx jjj vvv")])
    monkeypatch.setattr(models, "detect_language", lambda _: "ja")
    asked = []
    monkeypatch.setattr(models, "transcribe", lambda _clip, language, *a: asked.append(language) or HEARD)
    result = run(song, source="search")
    assert (result.source, result.language) == ("transcribed", "ja")
    assert asked[-1] == "ja"


def test_a_language_chosen_by_hand_is_kept(song, monkeypatch):
    monkeypatch.setattr(lrclib, "search", lambda *_: [record(1, "zzz qqq xxx jjj vvv")])
    monkeypatch.setattr(models, "detect_language", lambda _: pytest.fail("second guessed"))
    assert run(song, source="search", language="en").language == "en"


@pytest.mark.parametrize("damaged", [b'[{"start": 1.0, "end"', b"", b"\xff\xfe"])
def test_a_damaged_transcription_cache_is_made_again(song, damaged):
    (song / "heard-en.json").write_bytes(damaged)
    assert run(song, source="transcribe", language="en").source == "transcribed"
    assert json.loads((song / "heard-en.json").read_text()) == HEARD


def loudest_pitch(path):
    samples, rate = soundfile.read(path)
    mono = samples.mean(axis=1) if samples.ndim > 1 else samples
    spectrum = np.abs(np.fft.rfft(mono * np.hanning(len(mono)), n=1 << 20))
    return spectrum.argmax() * rate / (1 << 20)


@pytest.mark.parametrize("cents, retuned", [(-34, True), (30, True), (-5, False), (0, False)])
def test_chords_are_read_at_standard_pitch_and_timed_on_the_recording(tmp_path, monkeypatch, quiet_models, cents, retuned):
    source = tmp_path / "source.wav"
    pitch = 440 * 2 ** (cents / 1200)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i",
                    f"sine=frequency={pitch}:duration=4", str(source)], check=True)
    heard = {}

    def recognise(wav):
        heard["pitch"], seconds = loudest_pitch(wav), soundfile.info(wav).duration
        return [Chord(start=0, end=seconds / 2, label="C:maj"), Chord(start=seconds / 2, end=seconds, label="G:maj")]

    monkeypatch.setattr(models, "recognize_chords", recognise)
    monkeypatch.setattr(models, "tuning_cents", lambda _: cents)
    monkeypatch.setattr(models, "track_beats", lambda _: ([], []))
    result = analysis_module.analyze(source, tmp_path, META, lambda _: None)
    assert heard["pitch"] == pytest.approx(440 if retuned else pitch, abs=0.5)
    assert [c.start for c in result.chords] == pytest.approx([0, 2], abs=0.01)
    assert result.chords[-1].end == pytest.approx(4, abs=0.01)
    assert result.tuning_cents == cents
    assert sorted(p.name for p in tmp_path.iterdir()) == ["playback.m4a", "source.wav"]


def test_lyrics_found_before_a_failing_query_are_kept(monkeypatch):
    calls = []

    def flaky(path):
        calls.append(path)
        if len(calls) > 1:
            raise lrclib.LyricsServiceError("timeout")
        return [{"id": 1, "trackName": "t", "artistName": "a", "duration": 1, "plainLyrics": "words"}]

    monkeypatch.setattr(lrclib, "_fetch", flaky)
    assert [r["id"] for r in lrclib.search("t", "a", 1.0)] == [1]
