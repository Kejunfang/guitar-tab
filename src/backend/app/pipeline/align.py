"""Place lyrics in time.

Timestamps from lyric databases often belong to another edit of the song, so they are not used.
Instead the vocals are transcribed, the correct lyrics are matched against what was heard to find
where each line is sung, and each line is then aligned inside that window.
"""

from math import ceil
from typing import Callable

import numpy as np

from app.pipeline.lyrics_text import letters
from app.schema import LyricLine, Token

FRAME = 0.05
"""Seconds per entry of a voiced mask."""
SECONDS_PER_LETTER = {True: 0.28, False: 0.09}  # CJK / other scripts
MAX_WINDOW = 29.0
SMALL_KANA = set("ぁぃぅぇぉゃゅょゎァィゥェォャュョヮー")

Span = tuple[float, float]
Aligner = Callable[[float, float, str], list[tuple[str, float, float]]]
"""(window start, window end, text) -> (piece of text, start, end) in song time."""


def is_cjk(char: str) -> bool:
    code = ord(char)
    return 0x3040 <= code <= 0x30FF or 0x3400 <= code <= 0x9FFF or 0xF900 <= code <= 0xFAFF


def voiced_mask(samples: np.ndarray, rate: int) -> np.ndarray:
    """True for each frame of the isolated vocals where somebody is singing."""
    size = int(rate * FRAME)
    frames = samples[: len(samples) // size * size].reshape(-1, size)
    if not len(frames):
        return np.zeros(0, bool)
    level = 20 * np.log10(np.sqrt(np.mean(frames**2, axis=1)) + 1e-7)
    return (level > np.percentile(level, 95) - 28) & (level > -55)


def heard_letters(segments: list[dict]) -> tuple[list[str], list[Span]]:
    """Flatten a transcription with word timestamps into letters and their times."""
    chars, spans = [], []
    for segment in segments:
        for word in segment.get("words", []):
            # A word with no duration is a timing failure of the model; its time cannot be used.
            if word["end"] - word["start"] <= 0:
                continue
            found = letters(word["word"])
            step = (word["end"] - word["start"]) / max(1, len(found))
            for i, char in enumerate(found):
                chars.append(char)
                spans.append((word["start"] + step * i, word["start"] + step * (i + 1)))
    return chars, spans


def match(wanted: list[str], heard: list[str]) -> dict[int, int]:
    """Global alignment of two letter sequences; keeps only runs of two or more equal letters."""
    n, m = len(wanted), len(heard)
    if not n or not m:
        return {}
    codes = np.array([ord(c) for c in heard])
    column = np.arange(m + 1, dtype=np.int32)
    table = np.empty((n + 1, m + 1), np.int32)
    table[0] = -column
    for i in range(1, n + 1):
        row = np.empty(m + 1, np.int32)
        row[0] = -i
        scores = np.where(codes == ord(wanted[i - 1]), 3, -1)
        row[1:] = np.maximum(table[i - 1, :-1] + scores, table[i - 1, 1:] - 1)
        # Gaps along the row cost 1 per step, which a running maximum handles in one pass.
        table[i] = np.maximum.accumulate(row + column) - column
    pairs, i, j = [], n, m
    while i and j:
        equal = wanted[i - 1] == heard[j - 1]
        if table[i, j] == table[i - 1, j - 1] + (3 if equal else -1):
            if equal:
                pairs.append((i - 1, j - 1))
            i, j = i - 1, j - 1
        elif table[i, j] == table[i - 1, j] - 1:
            i -= 1
        else:
            j -= 1
    found = set(pairs)
    return {a: b for a, b in pairs if (a - 1, b - 1) in found or (a + 1, b + 1) in found}


def match_quality(lines: list[str], segments: list[dict]) -> tuple[float, float]:
    """Return (share of the lyrics that was heard, balance of that against extra heard material)."""
    wanted = [c for line in lines for c in letters(line)]
    heard, _ = heard_letters(segments)
    hits = len(match(wanted, heard))
    return hits / max(1, len(wanted)), 2 * hits / max(1, len(wanted) + len(heard))


def anchor_lines(lines: list[str], segments: list[dict]) -> list[dict[int, Span]]:
    """For each line, the times of those of its letters that were heard ({} when too few were)."""
    wanted, owner = [], []
    for index, line in enumerate(lines):
        for position, char in enumerate(letters(line)):
            wanted.append(char)
            owner.append((index, position))
    heard, spans = heard_letters(segments)
    per_line: list[dict[int, Span]] = [{} for _ in lines]
    for i, j in match(wanted, heard).items():
        line, position = owner[i]
        per_line[line][position] = spans[j]

    anchored = []
    for line, times in zip(lines, per_line):
        # A stray letter matched far away must not stretch the line: keep the biggest cluster.
        clusters: list[list[int]] = []
        for position in sorted(times):
            if clusters and times[position][0] - times[clusters[-1][-1]][1] <= 5.0:
                clusters[-1].append(position)
            else:
                clusters.append([position])
        best = max(clusters, key=len, default=[])
        enough = len(best) >= max(2, ceil(0.4 * len(letters(line))))
        anchored.append({p: times[p] for p in best} if enough else {})
    return anchored


def _expected_seconds(line: str) -> float:
    return sum(SECONDS_PER_LETTER[is_cjk(c)] for c in letters(line))


def line_windows(lines: list[str], anchors: list[dict[int, Span]], voiced: np.ndarray) -> list[tuple[float, float, bool]]:
    """A (start, end, estimated) window for every line, in order and without overlaps."""
    windows: list[tuple[float, float, bool] | None] = [None] * len(lines)
    floor = 0.0
    for i, (line, times) in enumerate(zip(lines, anchors)):
        if not times:
            continue
        found = letters(line)
        first, last = min(times), max(times)
        rate = _expected_seconds(line) / max(1, len(found))
        start = max(floor, times[first][0] - first * rate)
        end = max(start + 0.2, times[last][1] + (len(found) - 1 - last) * rate)
        windows[i] = (start, end, False)
        floor = end

    song_end = len(voiced) * FRAME
    i = 0
    while i < len(lines):
        if windows[i]:
            i += 1
            continue
        j = i
        while j < len(lines) and not windows[j]:
            j += 1
        low = windows[i - 1][1] if i else 0.0
        high = max(low, windows[j][0] if j < len(lines) else song_end)
        needed = [max(0.5, _expected_seconds(line)) for line in lines[i:j]]
        for k, window in enumerate(_spread(needed, low, high, voiced, leading=i == 0, trailing=j == len(lines))):
            windows[i + k] = (*window, True)
        i = j
    return windows


def _spread(needed: list[float], low: float, high: float, voiced: np.ndarray,
            leading: bool, trailing: bool) -> list[Span]:
    """Share the singing time between low and high among lines that were not heard."""
    times = np.arange(int(low / FRAME), int(high / FRAME))
    times = times[times < len(voiced)]
    singing = times[voiced[times]] * FRAME if len(times) else np.zeros(0)
    total = sum(needed)
    if len(singing) * FRAME < total * 0.5:
        singing = np.arange(low, max(high, low + FRAME), FRAME)
    spare = len(singing) * FRAME - total * 1.5
    # With room to spare, unheard lines hug the line that was heard before them (or after, at the start)
    # instead of stretching over an instrumental stretch.
    if spare > 0 and not (leading and trailing):
        # Cap by time, not by the number of voiced frames: voicing can be sparse.
        reach = total * 1.5
        near = singing >= singing[-1] - reach if leading else singing <= singing[0] + reach
        singing = singing[near]
    edges = np.cumsum([0.0, *needed]) / total * (len(singing) - 1)
    return [(float(singing[int(a)]), float(max(singing[int(b)], singing[int(a)] + 0.1)))
            for a, b in zip(edges, edges[1:])]


def _aligned_letters(line: str, pieces: list[tuple[str, float, float]]) -> dict[int, Span]:
    """Spread aligner pieces over the line's letters; {} if the aligner's text does not line up."""
    wanted = letters(line)
    times: dict[int, Span] = {}
    position = 0
    for text, start, end in pieces:
        found = letters(text)
        if wanted[position : position + len(found)] != found:
            return {}
        step = (end - start) / max(1, len(found))
        for i in range(len(found)):
            times[position + i] = (start + step * i, start + step * (i + 1))
        position += len(found)
    return times if position == len(wanted) else {}


def _trustworthy(times: dict[int, Span], heard: dict[int, Span]) -> bool:
    if not times:
        return False
    starts = [times[i][0] for i in sorted(times)]
    # Failed alignments pile most of the line onto one instant.
    distinct = 1 + sum(b - a >= 0.03 for a, b in zip(starts, starts[1:]))
    if distinct < 0.5 * len(starts):
        return False
    gaps = [abs(times[i][0] - span[0]) for i, span in heard.items() if i in times]
    return not gaps or float(np.median(gaps)) <= 1.0


def _fill(count: int, known: dict[int, Span], start: float, end: float) -> list[Span]:
    """Give every letter a time, interpolating between the ones that are known."""
    anchors = {-1: (start, start), count: (end, end), **known}
    positions = sorted(anchors)
    result: list[Span] = []
    for left, right in zip(positions, positions[1:]):
        if left >= 0:
            result.append(anchors[left])
        missing = right - left - 1
        if missing:
            low = anchors[left][1]
            step = max(0.0, anchors[right][0] - low) / missing
            result.extend((low + step * k, low + step * (k + 1)) for k in range(missing))
    ordered, previous = [], start
    for a, b in result:
        a = max(a, previous)
        ordered.append((a, max(a, b)))
        previous = a
    return ordered


def build_tokens(text: str, times: list[Span]) -> list[Token]:
    """Cut a line into the pieces a chord can sit above: single CJK characters, or whole words.

    Joined together the tokens reproduce the line exactly.
    """
    groups: list[tuple[int, list[int]]] = []  # (start offset in text, letter indexes)
    letter, in_word = 0, False
    for offset, char in enumerate(text):
        if not char.isalnum():
            # Apostrophes and hyphens stay inside a word; anything else ends it.
            in_word = in_word and char in "'’-"
            continue
        attach = (char in SMALL_KANA and groups) or (in_word and not is_cjk(char))
        if attach:
            groups[-1][1].append(letter)
        else:
            groups.append((offset, [letter]))
        in_word = not is_cjk(char)
        letter += 1
    tokens = []
    for n, (offset, indexes) in enumerate(groups):
        begin = 0 if n == 0 else offset
        stop = groups[n + 1][0] if n + 1 < len(groups) else len(text)
        tokens.append(Token(text=text[begin:stop], start=round(times[indexes[0]][0], 3),
                            end=round(times[indexes[-1]][1], 3)))
    return tokens


def snap_to_voice(tokens: list[Token], voiced: np.ndarray) -> list[Token]:
    """Move a start that falls in silence forward to where the voice comes in.

    The model tends to begin a word after a pause a few tenths of a second early.
    """
    for token, following in zip(tokens, [*tokens[1:], None]):
        first = int(token.start / FRAME)
        limit = min(token.start + 1.0, following.start if following else token.end)
        ahead = voiced[first : int(limit / FRAME) + 1]
        if len(ahead) and not ahead[0] and ahead.any():
            token.start = round(min(limit, (first + int(ahead.argmax())) * FRAME), 3)
            token.end = max(token.end, token.start)
    return tokens


def _line(text: str, times: list[Span], approximate: bool, voiced: np.ndarray) -> LyricLine:
    tokens = snap_to_voice(build_tokens(text, times), voiced)
    return LyricLine(start=tokens[0].start, end=max(t.end for t in tokens), text=text,
                     approximate=approximate, tokens=tokens)


def align_lyrics(lines: list[str], segments: list[dict], voiced: np.ndarray, aligner: Aligner) -> list[LyricLine]:
    """Time known lyrics against a transcription of the same recording."""
    anchors = anchor_lines(lines, segments)
    windows = line_windows(lines, anchors, voiced)
    result, previous = [], 0.0
    for index, (text, heard, window) in enumerate(zip(lines, anchors, windows)):
        start, end, estimated = window
        count = len(letters(text))
        times: dict[int, Span] = {}
        if not estimated:
            # Listen a little beyond the line, but not into the start of the next one.
            following = windows[index + 1][0] if index + 1 < len(windows) else end + 0.4
            low = max(previous, start - 0.4)
            high = min(end + 0.4, low + MAX_WINDOW, max(end, following))
            aligned = _aligned_letters(text, aligner(low, high, text))
            times = aligned if _trustworthy(aligned, heard) else heard
        filled = _fill(count, times, start, end)
        result.append(_line(text, filled, estimated, voiced))
        previous = max(previous, filled[-1][0])
    return result


def voiced_chunks(voiced: np.ndarray, low: float, high: float, longest: float = 28.0) -> list[Span]:
    """The stretches between low and high that contain singing, none longer than the model's window."""
    frames = np.flatnonzero(voiced[int(low / FRAME) : int(high / FRAME)]) + int(low / FRAME)
    runs: list[list[float]] = []
    for time in frames * FRAME:
        if runs and time - runs[-1][1] < 1.5 and time - runs[-1][0] < longest:
            runs[-1][1] = time + FRAME
        else:
            runs.append([time, time + FRAME])
    chunks: list[list[float]] = []
    for start, end in runs:
        if chunks and end - chunks[-1][0] <= longest:
            chunks[-1][1] = end
        else:
            chunks.append([start, end])
    return [(max(low, float(a) - 0.3), min(high, float(b) + 0.3)) for a, b in chunks if b - a >= 1.0]


def _sung_words(segments: list[dict], voiced: np.ndarray) -> list[dict]:
    """Drop words placed where nobody is singing: a prompted model can recite text over silence."""
    kept = []
    for segment in segments:
        words = []
        for word in segment["words"]:
            span = voiced[int(word["start"] / FRAME) : int(word["end"] / FRAME) + 1]
            if len(span) and span.mean() >= 0.3:
                words.append(word)
        if words:
            kept.append(_regroup(segment, words))
    return kept


Listener = Callable[[float, float, str | None], list[dict]]
"""(start, end, hint of what is sung) -> transcription segments in song time."""


def _regroup(segment: dict, words: list[dict]) -> dict:
    """The segment cut down to some of its words."""
    return {**segment, "words": words, "start": words[0]["start"], "end": words[-1]["end"],
            "text": "".join(w["word"] for w in words)}


def _without(segments: list[dict], low: float, high: float) -> list[dict]:
    """Remove the words lying wholly between low and high.

    A segment with words on both sides is split, so that what is heard there can sit between them.
    """
    kept = []
    for segment in segments:
        words = segment.get("words", [])
        before = [w for w in words if w["start"] < high and (w["start"] < low or w["end"] > high)]
        after = [w for w in words if w["start"] >= high]
        kept += [_regroup(segment, part) for part in (before, after) if part]
    return kept


def rehear(lines: list[str], segments: list[dict], voiced: np.ndarray, listen: Listener) -> list[dict]:
    """Listen again, with the lyrics as a hint, wherever lines were not found.

    Transcribing a whole song sometimes skips a verse and invents a caption in its place.
    """
    def heard_count(found: list[dict]) -> int:
        return sum(len(times) for times in anchor_lines(lines, found))

    anchors = anchor_lines(lines, segments)
    song_end = len(voiced) * FRAME
    i = 0
    while i < len(lines):
        if anchors[i]:
            i += 1
            continue
        j = i
        while j < len(lines) and not anchors[j]:
            j += 1
        low = max((t[1] for t in anchors[i - 1].values()), default=0.0) if i else 0.0
        high = min((t[0] for t in anchors[j].values()), default=song_end) if j < len(lines) else song_end
        hint = "\n".join(lines[i:j])[:200]
        new = [s for a, b in voiced_chunks(voiced, low, high) for s in _sung_words(listen(a, b, hint), voiced)]
        if new:
            candidate = sorted(_without(segments, low, high) + new, key=lambda s: s["start"])
            if heard_count(candidate) > heard_count(segments):
                segments = candidate
        i = j
    return segments


def fill_missed(segments: list[dict], voiced: np.ndarray, listen: Listener) -> list[dict]:
    """For transcribed lyrics: listen again to long sung stretches that produced no believable text."""
    believed = [s for s in segments if not _invented(s, voiced)]
    covered = voiced.copy()
    for segment in believed:
        covered[int(segment["start"] / FRAME) : int(segment["end"] / FRAME) + 1] = False
    extra = []
    for a, b in voiced_chunks(covered, 0.0, len(voiced) * FRAME):
        if covered[int(a / FRAME) : int(b / FRAME)].sum() * FRAME >= 4.0:
            extra += [s for s in _sung_words(listen(a, b, None), covered) if not _invented(s, voiced)]
    return sorted(believed + extra, key=lambda s: s["start"])


HALLUCINATIONS = ("ご視聴ありがとうございました", "チャンネル登録", "请不吝点赞", "字幕志愿者", "字幕由", "Amara.org",
                  "优优独播剧场", "Thanks for watching", "Thank you for watching")


def _invented(segment: dict, voiced: np.ndarray) -> bool:
    """True for text the model most likely made up, typically over silence or instruments."""
    span = voiced[int(segment["start"] / FRAME) : int(segment["end"] / FRAME) + 1]
    return (
        not segment.get("words") or not len(span) or float(span.mean()) < 0.3
        or any(p.lower() in segment["text"].lower() for p in HALLUCINATIONS)
        or segment.get("compression_ratio", 0) > 2.4
        or (segment.get("no_speech_prob", 0) > 0.6 and segment.get("avg_logprob", 0) < -0.8)
    )


def _letter_times(words: list[dict]) -> list[Span]:
    """A time for every letter of the words, including those the model gave no duration."""
    known: dict[int, Span] = {}
    position = 0
    for word in words:
        _, spans = heard_letters([{"words": [word]}])
        known.update((position + i, span) for i, span in enumerate(spans))
        position += len(letters(word["word"]))
    return _fill(position, known, words[0]["start"], words[-1]["end"])


def transcribed_lines(segments: list[dict], voiced: np.ndarray) -> list[LyricLine]:
    """Turn a raw transcription into lyric lines, dropping text invented over silence."""
    result: list[LyricLine] = []
    previous_text = ""
    for segment in segments:
        if _invented(segment, voiced):
            continue
        text = segment["text"].strip()
        words = segment["words"]
        span = voiced[int(segment["start"] / FRAME) : int(segment["end"] / FRAME) + 1]
        if text == previous_text and span.mean() < 0.6:
            continue
        previous_text = text
        # Long segments are split at pauses so a line fits on screen.
        groups: list[list[dict]] = [[]]
        for word in words:
            current = "".join(w["word"] for w in groups[-1])
            limit = 20 if any(is_cjk(c) for c in current) else 55
            if groups[-1] and (word["start"] - groups[-1][-1]["end"] >= 0.6 or len(current) >= limit):
                groups.append([])
            groups[-1].append(word)
        for group in groups:
            line = "".join(w["word"] for w in group).strip()
            if not letters(line):
                continue
            result.append(_line(line, _letter_times(group), False, voiced))
    return result
