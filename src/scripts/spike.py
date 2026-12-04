"""Step 0: run every model on a few songs and record time, memory and quality.

Usage (from src/backend):
    uv run python ../scripts/spike.py ../../samples/*

Name files "Artist - Title.ext" so the lyrics database can be searched. A
"<name>.truth.json" next to a file (see make_test_audio.py) enables scoring.
Results are written to data/spike/<name>/.
"""

import json
import re
import resource
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from contextlib import contextmanager
from pathlib import Path

import numpy as np
import soundfile as sf

ROOT = Path(__file__).resolve().parents[2]
ALIGNER = "mlx-community/Qwen3-ForcedAligner-0.6B-8bit"
WHISPER = "mlx-community/whisper-large-v3-turbo"
AUDIO_SUFFIXES = {".mp3", ".m4a", ".flac", ".wav", ".aac", ".ogg", ".opus", ".mp4"}
LANGUAGE_NAMES = {"ja": "Japanese", "zh": "Chinese", "en": "English"}
MAX_ALIGN_SECONDS = 300

timings: dict[str, float] = {}


@contextmanager
def stage(name: str):
    print(f"  [{name}] ...", flush=True)
    t0 = time.time()
    yield
    timings[name] = round(time.time() - t0, 1)
    print(f"  [{name}] {timings[name]}s", flush=True)


def to_wav(source: Path, target: Path, sr: int, channels: int) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(source), "-vn",
                    "-ar", str(sr), "-ac", str(channels), str(target)], check=True)


def guess_language(text: str) -> str:
    if re.search(r"[぀-ヿ]", text):
        return "ja"
    if re.search(r"[一-鿿]", text):
        return "zh"
    return "en"


def search_lyrics(name: str, duration: float) -> dict | None:
    parts = [p.strip() for p in name.split("-", 1)]
    if len(parts) != 2:
        return None
    artist, title = parts
    # Tags in file names often differ from the database ("JayChou"), so fall back to broader searches.
    for params in ({"track_name": title, "artist_name": artist}, {"q": f"{artist} {title}"}, {"track_name": title}):
        request = urllib.request.Request(f"https://lrclib.net/api/search?{urllib.parse.urlencode(params)}",
                                         headers={"User-Agent": "lyrics-client/0.1"})
        with urllib.request.urlopen(request, timeout=60) as response:
            hits = [h for h in json.load(response) if h.get("syncedLyrics")]
        close = [h for h in hits if abs((h.get("duration") or 0) - duration) <= 15]
        if close:
            return min(close, key=lambda h: abs(h["duration"] - duration))
    return None


def parse_lrc(lrc: str) -> list[dict]:
    lines = []
    for raw in lrc.splitlines():
        match = re.match(r"\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)", raw)
        if match:
            minutes, seconds, text = match.groups()
            lines.append({"start": int(minutes) * 60 + float(seconds), "text": text.strip()})
    for line, following in zip(lines, lines[1:] + [None]):
        line["end"] = following["start"] if following else line["start"] + 8
    return [line for line in lines if line["text"]]


def letters(text: str) -> str:
    return "".join(c for c in text if c.isalnum())


def line_starts_from_items(lines: list[dict], items: list[dict]) -> list[float | None]:
    """Find the aligned start time of each line by counting characters."""
    starts, consumed, index = [], 0, 0
    target = 0
    for line in lines:
        while index < len(items) and consumed + len(letters(items[index]["text"])) <= target:
            consumed += len(letters(items[index]["text"]))
            index += 1
        starts.append(items[index]["start"] if index < len(items) else None)
        target += len(letters(line["text"]))
    return starts


def run(path: Path) -> dict:
    timings.clear()
    name = path.stem
    out = ROOT / "data" / "spike" / name
    out.mkdir(parents=True, exist_ok=True)
    truth_path = path.with_suffix(".truth.json")
    truth = json.loads(truth_path.read_text()) if truth_path.exists() else None
    print(f"\n=== {path.name}")

    mix = out / "mix.wav"
    to_wav(path, mix, 44100, 2)
    duration = sf.info(mix).duration

    with stage("chords"):
        from lv_chordia.chord_recognition import chord_recognition
        chords = [{"start": c["start_time"], "end": c["end_time"], "label": c["chord"]}
                  for c in chord_recognition(str(mix))]

    with stage("beats"):
        from beat_this.inference import File2Beats
        beats, downbeats = File2Beats(checkpoint_path="final0", device="cpu", dbn=False)(str(mix))

    with stage("separate"):
        from demucs_mlx.api import Separator
        separator = Separator(model="htdemucs")
        _, stems = separator.separate(str(mix))
        vocals = out / "vocals.wav"
        sf.write(vocals, np.asarray(stems["vocals"]).T, separator.samplerate)
        vocals16 = out / "vocals16.wav"
        to_wav(vocals, vocals16, 16000, 1)
    voice, _ = sf.read(vocals16, dtype="float32")

    if truth:
        lines, source = truth["lines"], "truth"
    else:
        with stage("lyrics-search"):
            hit = search_lyrics(name, duration)
        lines = parse_lrc(hit["syncedLyrics"]) if hit else []
        source = f"lrclib #{hit['id']} (duration {hit['duration']}s)" if hit else "none"

    with stage("whisper"):
        import mlx_whisper
        heard = mlx_whisper.transcribe(str(vocals16), path_or_hf_repo=WHISPER, word_timestamps=True)
    if not lines:
        lines = [{"start": s["start"], "end": s["end"], "text": s["text"].strip()} for s in heard["segments"]]
        source = "whisper"

    language = LANGUAGE_NAMES[truth["language"] if truth else guess_language("".join(l["text"] for l in lines))]
    with stage("align-load"):
        from mlx_audio.stt import load
        aligner = load(ALIGNER)

    def align(clip: np.ndarray, text: str, offset: float) -> list[dict]:
        result = aligner.generate(audio=clip, text=text, language=language)
        return [{"text": i.text, "start": round(i.start_time + offset, 3),
                 "end": round(i.end_time + offset, 3)} for i in result]

    with stage("align-per-line"):
        for line in lines:
            begin = max(0.0, line["start"] - 0.3)
            clip = voice[int(begin * 16000) : int((line["end"] + 0.3) * 16000)]
            line["tokens"] = align(clip, line["text"], begin) if len(clip) > 1600 else []

    # Whole-song alignment uses no line times, so comparing it against them measures the aligner.
    whole_error = None
    if lines and source != "whisper" and duration <= MAX_ALIGN_SECONDS:
        with stage("align-whole"):
            items = align(voice, "\n".join(l["text"] for l in lines), 0.0)
        errors = [abs(a - l["start"]) for a, l in zip(line_starts_from_items(lines, items), lines) if a is not None]
        if errors:
            whole_error = {"median_s": round(float(np.median(errors)), 2),
                           "within_1s": round(float(np.mean(np.array(errors) <= 1.0)), 2), "lines": len(errors)}

    chord_score = None
    if truth:
        grid = np.arange(0, truth["chords"][-1]["end"], 0.1)
        at = lambda segments, t: next((s["label"] for s in segments if s["start"] <= t < s["end"]), "N")
        chord_score = round(float(np.mean([at(chords, t) == at(truth["chords"], t) for t in grid])), 3)

    report = {
        "file": path.name, "duration_s": round(duration, 1), "language": language, "lyrics_source": source,
        "timings_s": dict(timings),
        "peak_rss_gb": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1e9, 2),
        "chord_match_truth": chord_score, "whole_song_align_vs_line_times": whole_error,
        "beats": len(beats), "downbeats": len(downbeats),
        "bpm": round(60 / float(np.median(np.diff(beats))), 1) if len(beats) > 1 else None,
    }
    result = {**report, "chords": chords, "beat_times": [float(b) for b in beats],
              "downbeat_times": [float(b) for b in downbeats], "lines": lines,
              "whisper_text": heard["text"]}
    (out / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=1))
    (out / "sheet.txt").write_text(sheet(chords, lines))
    return report


def sheet(chords: list[dict], lines: list[dict]) -> str:
    """Plain-text preview: [chord] inserted before the word being sung when it changes."""
    rows = []
    for line in lines:
        active = [c for c in chords if c["end"] > line["start"] and c["start"] < line["end"]]
        text, pending = "", list(active)
        for token in line["tokens"]:
            while pending and pending[0]["start"] <= token["start"] + 0.15:
                text += f"[{pending.pop(0)['label']}]"
            text += token["text"] + (" " if token["text"].isascii() else "")
        rows.append(f"{line['start']:7.2f}  {text}")
    return "\n".join(rows) + "\n"


def main(arguments: list[str]) -> None:
    files = [Path(a).resolve() for a in arguments if Path(a).suffix.lower() in AUDIO_SUFFIXES]
    if not files:
        sys.exit("No audio files given. Put songs in samples/ and pass their paths.")
    reports = [run(f) for f in files]
    print(json.dumps(reports, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main(sys.argv[1:])
