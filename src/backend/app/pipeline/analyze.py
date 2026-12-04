import time
from pathlib import Path
from typing import Callable

from app.pipeline import ingest, models
from app.pipeline.snap import snap_chords
from app.schema import Chord, SongAnalysis, SongMeta

# Cents. Further from A=440 than this, a recording is retuned before its chords are read: on one
# 34 cents flat, the model got 9% of a synthetic test right as it was and 99% after retuning.
TUNING_TOLERANCE = 10


def analyze(source: Path, song_dir: Path, meta: SongMeta, progress: Callable[[str], None]) -> SongAnalysis:
    progress("解码音频")
    wav = song_dir / "mix.wav"
    try:
        ingest.decode(source, wav)
        duration = ingest.decoded_seconds(wav)
        ingest.encode_playback(wav, song_dir / "playback.m4a")
        progress("检查调音")
        cents = models.tuning_cents(wav)
        progress("识别和弦")
        chords = _chords(wav, cents)
        progress("识别节拍")
        beats, downbeats = models.track_beats(wav)
    finally:
        wav.unlink(missing_ok=True)
    return SongAnalysis(
        **meta.model_dump(), duration=duration, beats=beats, downbeats=downbeats,
        chords=snap_chords(chords, beats), tuning_cents=cents, created=time.time(),
    )


def _chords(wav: Path, cents: int) -> list[Chord]:
    """The chords of a recording that sits this many cents from standard pitch."""
    if abs(cents) < TUNING_TOLERANCE:
        return models.recognize_chords(wav)
    tuned = wav.with_name("tuned.wav")
    try:
        scale = ingest.retune(wav, tuned, -cents)
        return [Chord(start=c.start * scale, end=c.end * scale, label=c.label)
                for c in models.recognize_chords(tuned)]
    finally:
        tuned.unlink(missing_ok=True)
