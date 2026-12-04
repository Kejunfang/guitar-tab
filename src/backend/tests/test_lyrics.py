import json

import numpy as np
import pytest

from app.pipeline import lrclib, lyrics, models
from app.pipeline.ingest import AudioError
from app.pipeline.lyrics_text import script_language, tidy_title
from app.schema import LyricsRequest, SongMeta

META = SongMeta(id="0" * 16, title="Song", artist="Artist", file_name="a.mp3")
HEARD = [{"start": 1.0, "end": 4.0, "text": "hello my old friend",
          "words": [{"word": w, "start": 1.0 + i * 0.7, "end": 1.6 + i * 0.7}
                    for i, w in enumerate("hello my old friend".split())],
          "no_speech_prob": 0.0, "avg_logprob": -0.1, "compression_ratio": 1.0}]


def record(number, text):
    return {"id": number, "title": f"T{number}", "artist": "A", "album": "", "duration": 10, "text": text}


@pytest.fixture
def song(tmp_path, monkeypatch):
    monkeypatch.setattr(lyrics, "_vocals", lambda *_: np.random.default_rng(0).normal(0, 0.1, 16000 * 8).astype(np.float32))
    monkeypatch.setattr(lyrics.ingest, "probe", lambda _: {"duration": 8.0})
    monkeypatch.setattr(models, "detect_language", lambda _: "en")
    monkeypatch.setattr(models, "transcribe", lambda *_: HEARD)
    monkeypatch.setattr(models, "force_align", lambda *_: [])
    monkeypatch.setattr(models, "release_memory", lambda: None)
    return tmp_path


def run(song, **request):
    return lyrics.build_lyrics(LyricsRequest(**request), song / "a.mp3", song, META, lambda _: None)


def test_search_picks_the_version_that_matches_the_recording(song, monkeypatch):
    monkeypatch.setattr(lrclib, "search", lambda *_: [record(1, "something else entirely\nnothing alike"),
                                                      record(2, "hello my old friend")])
    result = run(song, source="search")
    assert (result.source, result.lrclib_id, result.matched) == ("lrclib", 2, 1.0)
    assert result.lines[0].text == "hello my old friend"
    assert json.loads((song / "heard-en.json").read_text()) == HEARD


def test_search_with_only_wrong_songs_transcribes_instead(song, monkeypatch):
    monkeypatch.setattr(lrclib, "search", lambda *_: [record(1, "zzz qqq xxx jjj vvv")])
    result = run(song, source="search")
    assert result.source == "transcribed" and "对不上" in result.notes[0]


def test_search_when_service_is_down_transcribes_and_says_so(song, monkeypatch):
    def down(*_):
        raise lrclib.LyricsServiceError("连不上歌词库")

    monkeypatch.setattr(lrclib, "search", down)
    result = run(song, source="search")
    assert result.source == "transcribed" and "连不上" in result.notes[0]


def test_pasted_lyrics_are_never_sent_anywhere(song, monkeypatch):
    monkeypatch.setattr(lrclib, "_fetch", lambda *_: pytest.fail("network used"))
    result = run(song, source="text", text="[00:09.00]hello my\nold friend")
    assert result.source == "pasted"
    assert [line.text for line in result.lines] == ["hello my", "old friend"]
    assert result.lines[0].start == pytest.approx(1.0, abs=0.5)


def test_pasting_nothing_is_explained(song):
    with pytest.raises(AudioError, match="没有歌词"):
        run(song, source="text", text="   \n")


def test_cached_transcription_is_reused(song, monkeypatch):
    run(song, source="transcribe")
    monkeypatch.setattr(lyrics.align, "fill_missed", lambda segments, *_: segments)
    monkeypatch.setattr(models, "transcribe", lambda *_: pytest.fail("transcribed twice"))
    assert run(song, source="transcribe").source == "transcribed"


def test_lrclib_search_merges_queries_and_sorts_by_length(monkeypatch):
    seen = []

    def fetch(path):
        seen.append(path)
        return [{"id": 1, "trackName": "S", "artistName": "A", "duration": 300, "plainLyrics": "a"},
                {"id": 2, "trackName": "S", "artistName": "A", "duration": 200, "syncedLyrics": "[00:01.00]b"},
                {"id": 3, "trackName": "S", "artistName": "A", "duration": 200}]

    monkeypatch.setattr(lrclib, "_fetch", fetch)
    assert [r["id"] for r in lrclib.search("S", "A", 201)] == [2, 1]
    assert len(seen) == 3 and "artist_name=A" in seen[0]


def test_language_comes_from_the_lyrics_not_the_intro(song, monkeypatch):
    monkeypatch.setattr(models, "detect_language", lambda _: pytest.fail("audio consulted"))
    asked = []
    sung = [{**HEARD[0], "text": "窗外的红气球", "words": [{"word": "窗外的红气球", "start": 1.0, "end": 4.0}]}]
    monkeypatch.setattr(models, "transcribe", lambda _, language, hint=None: asked.append(language) or sung)
    monkeypatch.setattr(lrclib, "search", lambda *_: [record(1, "窗外的红气球"), record(2, "从黄昏那里就飞着"),
                                                      record(3, "gu shi de xiao huang hua")])
    run(song, source="search")
    assert set(asked) == {"zh"}


@pytest.mark.parametrize("text, language", [
    ("雨上がりの空を見上げた", "ja"), ("窗外的红气球", "zh"), ("I built a boat", "en"),
    ("LINEだってしていたいし", "ja"),
])
def test_script_language(text, language):
    assert script_language(text) == language


@pytest.mark.parametrize("title, artist, expected", [
    ("Michi Teyu Ku (Overflowing) Official Video", "Fujii Kaze", "Michi Teyu Ku (Overflowing)"),
    ("再会 Vaundy：MUSIC VIDEO", "vaundy", "再会"),
    ("Perfect (Official Music Video)", "Ed Sheeran", "Perfect"),
    ("Yellow [Official Lyric Video] [4K]", "Coldplay", "Yellow"),
    ("周杰伦 - 晴天【官方版MV】", "周杰伦", "晴天"),
    ("夜に駆ける MV", "YOASOBI", "夜に駆ける"),
    # Words that belong to the song stay.
    ("Video Killed the Radio Star", "The Buggles", "Video Killed the Radio Star"),
    ("Yellow (Live)", "Coldplay", "Yellow (Live)"),
    ("Official", "A", "Official"),
    ("Taylor Swift", "Taylor Swift", "Taylor Swift"),
    ("Official Music Video", "", "Official Music Video"),
])
def test_tidy_title_drops_what_video_sites_add(title, artist, expected):
    assert tidy_title(title, artist) == expected


def test_the_database_is_asked_for_the_tidied_title(monkeypatch):
    seen = []
    monkeypatch.setattr(lrclib, "_fetch", lambda path: seen.append(path) or [])
    lrclib.search("Song Official Video", "A", 100)
    assert seen and not any("Official" in path for path in seen)


def test_tags_kept_on_the_audio_stream_are_read():
    from app.pipeline.ingest import _tags
    ogg = {"format": {}, "streams": [{"tags": {"TITLE": " Song ", "ARTIST": "Band"}}]}
    assert _tags(ogg) == {"title": "Song", "artist": "Band"}
    both = {"format": {"tags": {"title": "A"}}, "streams": [{"tags": {"title": "B", "artist": "C"}}]}
    assert _tags(both) == {"title": "A", "artist": "C"}
