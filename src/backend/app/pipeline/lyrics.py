"""The lyrics job: isolate the voice, find the right words, and time them."""

import json
from collections import Counter
from pathlib import Path
from typing import Callable

from app.pipeline import align, ingest, lrclib, models
from app.pipeline.ingest import AudioError
from app.pipeline.lyrics_text import clean_lines, script_language
from app.schema import Lyrics, LyricsRequest, SongMeta

# Below this share of heard lyrics, a database entry is probably a different song.
MIN_MATCH = 0.25
CANDIDATES_TO_COMPARE = 8


def build_lyrics(request: LyricsRequest, source: Path, song_dir: Path, meta: SongMeta,
                 progress: Callable[[str], None]) -> Lyrics:
    vocals = _vocals(source, song_dir, progress)
    voiced = align.voiced_mask(vocals, models.SAMPLE_RATE)
    notes: list[str] = []

    candidates: list[dict] = []
    if request.source == "search":
        progress("查歌词库")
        try:
            duration = len(vocals) / models.SAMPLE_RATE
            candidates = lrclib.search(meta.title, meta.artist, duration)
            if not candidates:
                notes.append("歌词库里没有找到这首歌，改用 AI 听写。")
        except lrclib.LyricsServiceError as error:
            notes.append(f"{error}，改用 AI 听写。")
    elif request.source == "lrclib":
        progress("读取歌词")
        try:
            candidates = [lrclib.get(request.lrclib_id or 0)]
        except lrclib.LyricsServiceError as error:
            raise AudioError(str(error)) from error

    pasted = clean_lines(request.text) if request.source == "text" else []
    if request.source == "text" and not pasted:
        raise AudioError("粘贴的内容里没有歌词。")

    language = request.language
    if language == "auto":
        texts = ["\n".join(pasted)] if pasted else [c["text"] for c in candidates[:CANDIDATES_TO_COMPARE]]
        if texts:
            # Known lyrics say more reliably than the audio which language is sung.
            language = Counter(script_language(t) for t in texts).most_common(1)[0][0]
        else:
            progress("判断语言")
            language = _heard_language(vocals, voiced)
    segments = _transcription(song_dir, vocals, language, progress)

    chosen, lines = None, pasted
    if candidates:
        progress("核对歌词版本")
        picked_by_hand = request.source == "lrclib"
        best = _best_match(candidates, segments)
        if request.language == "auto" and not _fits(best):
            # The language was judged from candidates that turn out not to match: ask the audio.
            progress("判断语言")
            heard = _heard_language(vocals, voiced)
            if heard != language:
                again = _transcription(song_dir, vocals, heard, progress)
                retried = _best_match(candidates, again)
                if _fits(retried) or not picked_by_hand:
                    language, segments, best = heard, again, retried
        # A record the user picked by hand is used even if it matches poorly.
        if best and (_fits(best) or picked_by_hand):
            chosen, lines = best[2], best[3]
        else:
            notes.append("歌词库里的结果和录音对不上，改用 AI 听写。")

    def listen(low: float, high: float, hint: str | None) -> list[dict]:
        clip = vocals[int(low * models.SAMPLE_RATE) : int(high * models.SAMPLE_RATE)]
        return [{**s, "start": s["start"] + low, "end": s["end"] + low,
                 "words": [{**w, "start": w["start"] + low, "end": w["end"] + low} for w in s["words"]]}
                for s in models.transcribe(clip, language, hint)]

    progress("重听没听清的部分")
    segments = align.rehear(lines, segments, voiced, listen) if lines else align.fill_missed(segments, voiced, listen)

    progress("对齐歌词")
    if lines:
        def aligner(low: float, high: float, text: str):
            clip = vocals[int(low * models.SAMPLE_RATE) : int(high * models.SAMPLE_RATE)]
            return [(word, low + a, low + b) for word, a, b in models.force_align(clip, text, language)]

        timed = align.align_lyrics(lines, segments, voiced, aligner)
        share = align.match_quality(lines, segments)[0]
        if share < MIN_MATCH:
            notes.append("这份歌词和录音对得很差，请确认是不是同一首歌。")
        source_kind = "pasted" if request.source == "text" else "lrclib"
    else:
        timed = align.transcribed_lines(segments, voiced)
        share, source_kind = 1.0, "transcribed"
        if not timed:
            raise AudioError("没有听到可以辨认的人声。可以手动粘贴歌词。")
    models.release_memory()
    return Lyrics(
        source=source_kind, language=language, lines=timed, notes=notes, matched=round(share, 3),
        lrclib_id=chosen["id"] if chosen else None,
        source_name=f"{chosen['title']} — {chosen['artist']}" if chosen else "",
    )


Match = tuple[float, float, dict, list[str]]
"""(balance, share of the lyrics heard, database record, its lines)"""


def _best_match(candidates: list[dict], segments: list[dict]) -> Match | None:
    scored: list[Match] = []
    seen: set[str] = set()
    for candidate in candidates:
        text = clean_lines(candidate["text"])
        if not text or "".join(text) in seen:
            continue
        seen.add("".join(text))
        share, balance = align.match_quality(text, segments)
        scored.append((balance, share, candidate, text))
        if len(scored) == CANDIDATES_TO_COMPARE:
            break
    return max(scored, key=lambda item: item[0], default=None)


def _fits(match: Match | None) -> bool:
    return bool(match and match[1] >= MIN_MATCH)


def _heard_language(vocals, voiced) -> str:
    """Ask the model about several sung passages; one alone may be an intro or a hum."""
    sung = voiced.nonzero()[0]
    if not len(sung):
        return models.detect_language(vocals[: 30 * models.SAMPLE_RATE])
    votes = []
    for share in (0.2, 0.4, 0.6, 0.8):
        start = int(sung[int(share * (len(sung) - 1))] * align.FRAME * models.SAMPLE_RATE)
        votes.append(models.detect_language(vocals[start : start + 30 * models.SAMPLE_RATE]))
    return Counter(votes).most_common(1)[0][0]


def _vocals(source: Path, song_dir: Path, progress: Callable[[str], None]):
    import soundfile
    cached = song_dir / "vocals16.wav"
    if not cached.exists():
        progress("分离人声")
        mix, stem, partial = (song_dir / n for n in ("mix.wav", "vocals.wav", "vocals16.part.wav"))
        try:
            ingest.decode(source, mix)
            models.separate_vocals(mix, stem)
            ingest.resample_mono(stem, partial, models.SAMPLE_RATE)
            partial.replace(cached)
        finally:
            for path in (mix, stem, partial):
                path.unlink(missing_ok=True)
    return soundfile.read(cached, dtype="float32")[0]


def _transcription(song_dir: Path, vocals, language: str, progress: Callable[[str], None]) -> list[dict]:
    """Cached, so changing the lyrics later only takes a few seconds."""
    cached = song_dir / f"heard-{language}.json"
    if cached.exists():
        try:
            return json.loads(cached.read_text(encoding="utf-8"))
        except ValueError:
            cached.unlink()
    progress("听写人声")
    segments = models.transcribe(vocals, language)
    partial = cached.with_suffix(".part")
    partial.write_text(json.dumps(segments, ensure_ascii=False), encoding="utf-8")
    partial.replace(cached)
    return segments
