"""Synthesize test songs with a known answer: fixed chords plus spoken lines at known times.

The voice is macOS text-to-speech, so this checks that the pipeline works end to end.
It says nothing about accuracy on real singing.

Usage: uv run python ../scripts/make_test_audio.py OUT_DIR
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
BEAT = 0.5  # 120 BPM
PROGRESSION = [("C:maj", [48, 52, 55, 60, 64]), ("G:maj", [43, 47, 50, 55, 59]),
               ("A:min", [45, 52, 57, 60, 64]), ("F:maj", [41, 48, 53, 57, 60])]
REPEATS = 4
SONGS = {
    "ja": ("Kyoko", ["今日はいい天気ですね", "一緒に公園へ行きましょう", "青い空を見上げて歌う", "明日もまた会えるかな"]),
    "zh": ("Tingting", ["今天天气非常好", "我们一起去公园", "抬头看着蓝色的天空", "明天还能再见面吗"]),
    "en": ("Samantha", ["The weather is lovely today", "Let us walk to the park", "Singing under a clear blue sky", "Will I see you again tomorrow"]),
}


def tone(midi: int, seconds: float) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    freq = 440.0 * 2 ** ((midi - 69) / 12)
    wave = sum(np.sin(2 * np.pi * freq * h * t) / h**1.5 for h in range(1, 7))
    return wave * np.exp(-3.0 * t) * np.minimum(1.0, t / 0.005)


def backing() -> tuple[np.ndarray, list[dict]]:
    rng = np.random.default_rng(0)
    bar = 4 * BEAT
    audio = np.zeros(int(len(PROGRESSION) * REPEATS * bar * SR) + SR)
    chords = []
    for i in range(len(PROGRESSION) * REPEATS):
        label, notes = PROGRESSION[i % len(PROGRESSION)]
        chords.append({"start": i * bar, "end": (i + 1) * bar, "label": label})
        for beat in range(4):
            at = int((i * bar + beat * BEAT) * SR)
            strum = sum(tone(n, BEAT) for n in notes) * 0.08
            strum[: len(strum)] += tone(notes[0] - 12, BEAT) * (0.35 if beat == 0 else 0.15)
            click = rng.standard_normal(int(0.03 * SR)) * np.exp(-np.linspace(0, 8, int(0.03 * SR)))
            audio[at : at + len(strum)] += strum
            audio[at : at + len(click)] += click * (0.25 if beat == 0 else 0.1)
    return audio, chords


def speak(voice: str, text: str) -> np.ndarray:
    with tempfile.TemporaryDirectory() as tmp:
        aiff, wav = Path(tmp) / "a.aiff", Path(tmp) / "a.wav"
        subprocess.run(["say", "-v", voice, "-o", str(aiff), text], check=True)
        subprocess.run(["ffmpeg", "-loglevel", "error", "-i", str(aiff), "-ar", str(SR), "-ac", "1", str(wav)], check=True)
        data, _ = sf.read(wav)
    loud = np.flatnonzero(np.abs(data) > 0.02)
    return data[loud[0] : loud[-1] + 1]


def main(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    music, chords = backing()
    for lang, (voice, texts) in SONGS.items():
        mix = music.copy()
        lines = []
        for i, text in enumerate(texts):
            start = 4.0 + i * 7.0
            speech = speak(voice, text)
            at = int(start * SR)
            mix[at : at + len(speech)] += speech * 0.9
            lines.append({"start": start, "end": start + len(speech) / SR, "text": text})
        mix /= np.abs(mix).max() * 1.05
        sf.write(out_dir / f"{lang}.wav", np.column_stack([mix, mix]), SR)
        truth = {"language": lang, "chords": chords, "lines": lines}
        (out_dir / f"{lang}.truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=1))
        print("wrote", out_dir / f"{lang}.wav")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
