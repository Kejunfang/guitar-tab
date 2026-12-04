"""Read user audio with ffmpeg: probe it, decode it for analysis, encode it for playback."""

import json
import subprocess
from pathlib import Path

from app.pipeline.lyrics_text import tidy_title

AUDIO_SUFFIXES = {".mp3", ".m4a", ".flac", ".wav", ".aac", ".ogg", ".opus"}
MAX_SECONDS = 20 * 60
# Uploaded files are untrusted: stop crafted playlists from making ffmpeg open URLs.
SAFE_INPUT = ["-protocol_whitelist", "file,pipe"]


class AudioError(ValueError):
    """A problem with the user's file, worded for the user."""


def probe(path: Path) -> dict:
    done = subprocess.run(
        ["ffprobe", "-v", "error", *SAFE_INPUT, "-select_streams", "a",
         "-show_entries", "format=duration:format_tags=title,artist:stream=codec_type:stream_tags=title,artist",
         "-of", "json", str(path)],
        capture_output=True, text=True,
    )
    if done.returncode != 0:
        raise AudioError("读不出这个文件，它可能已损坏或不是音频。")
    info = json.loads(done.stdout)
    if not info.get("streams"):
        raise AudioError("这个文件里没有声音。")
    duration = float(info["format"].get("duration") or 0)
    _check_length(duration)
    tags = _tags(info)
    return {"duration": duration, "title": tags.get("title", ""), "artist": tags.get("artist", "")}


def _tags(info: dict) -> dict:
    """Title and artist. Ogg and Opus keep them on the audio stream; the container's win when both exist."""
    tags: dict[str, str] = {}
    for source in (info["streams"][0], info["format"]):
        for key, value in source.get("tags", {}).items():
            if str(value).strip() or key.lower() not in tags:  # an empty tag never hides a real one
                tags[key.lower()] = str(value).strip()
    return tags


def _check_length(seconds: float) -> None:
    if seconds > MAX_SECONDS:
        raise AudioError(f"音频超过 {MAX_SECONDS // 60} 分钟，请裁短后再试。")


def decoded_seconds(wav: Path) -> float:
    """The real length of decoded audio. For some VBR files probe() can only estimate it."""
    import soundfile
    seconds = soundfile.info(wav).duration
    _check_length(seconds)
    return seconds


def guess_names(file_name: str, tags: dict) -> tuple[str, str]:
    """Return (title, artist) from the file's tags, else from an "Artist - Title" file name."""
    return guess_from_stem(Path(file_name).stem.strip(), tags)


def guess_from_stem(stem: str, tags: dict) -> tuple[str, str]:
    """Like guess_names, for a name that is not a file name (a video title may contain slashes and dots)."""
    # A spaced dash separates the two; a bare one may be part of a name, as in "Anne-Marie".
    artist, separator, title = stem.partition(" - ")
    if not separator:
        artist, separator, title = stem.partition("-")
    if not (separator and artist.strip() and title.strip()):
        artist, title = "", stem
    artist = tags.get("artist") or artist.strip()
    return tidy_title(tags.get("title") or title.strip(), artist), artist


def _ffmpeg(source: Path, target: Path, options: list[str]) -> None:
    done = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", *SAFE_INPUT, "-i", str(source), "-vn", *options, str(target)],
        capture_output=True, text=True,
    )
    if done.returncode != 0:
        raise AudioError("音频解码失败，换一个格式（mp3 / m4a / wav）试试。")


def decode(source: Path, target: Path) -> None:
    _ffmpeg(source, target, ["-ac", "2", "-ar", "44100"])


def resample_mono(source: Path, target: Path, rate: int) -> None:
    _ffmpeg(source, target, ["-ac", "1", "-ar", str(rate)])


def retune(wav: Path, target: Path, cents: float) -> float:
    """Raise decoded audio's pitch by resampling, which also changes its speed.

    Returns the factor that turns a time in the new audio back into a time in the original.
    """
    import soundfile
    rate = soundfile.info(wav).samplerate
    relabelled = round(rate * 2 ** (cents / 1200))
    _ffmpeg(wav, target, ["-af", f"asetrate={relabelled},aresample={rate}"])
    return relabelled / rate


def encode_playback(wav: Path, target: Path) -> None:
    """AAC seeks accurately in browsers; variable bit rate MP3 can drift by seconds."""
    _ffmpeg(wav, target, ["-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart"])
