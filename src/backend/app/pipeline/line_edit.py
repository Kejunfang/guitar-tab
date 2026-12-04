"""Correct one line of finished lyrics by hand: its words, or the time it starts."""

from app.pipeline.align import build_tokens
from app.pipeline.lyrics_text import letters
from app.schema import LyricLine, Lyrics


class LineEditError(ValueError):
    """The change cannot be made; the message is for the user."""


def edit_line(lyrics: Lyrics, index: int, text: str | None, start: float | None, duration: float) -> Lyrics:
    """Return the lyrics with one line changed.

    New words are spread evenly over the time the line already had, the same as a word inside a line
    whose real timing is unknown. A new start moves the whole line and keeps its length, and clears its
    approximate mark; changing only the words leaves the mark as it was. Times are as
    stored, that is, without the lyrics' overall offset.
    """
    if not 0 <= index < len(lyrics.lines):
        raise LineEditError("没有这一行")
    line = lyrics.lines[index]
    begin, end = line.start, line.end
    if start is not None:
        low = lyrics.lines[index - 1].start if index > 0 else 0.0
        high = lyrics.lines[index + 1].start if index + 1 < len(lyrics.lines) else duration
        if not low <= start <= min(high, duration):
            raise LineEditError("这一行要排在上一行和下一行的开始时间之间")
        begin, end = start, start + (line.end - line.start)
    words = line.text
    if text is not None:
        words = " ".join(text.split())
        if not letters(words):
            raise LineEditError("这一行没有文字")
    if text is None:
        shift = begin - line.start
        tokens = [t.model_copy(update={"start": round(t.start + shift, 3), "end": round(t.end + shift, 3)})
                  for t in line.tokens]
    else:
        count = len(letters(words))
        step = max(end - begin, 0.01 * count) / count
        tokens = build_tokens(words, [(begin + i * step, begin + (i + 1) * step) for i in range(count)])
        end = max(end, tokens[-1].end)
    # Fixing words keeps the estimated timing, so it stays marked; a start time set by hand is no longer a guess.
    approximate = line.approximate and start is None
    changed = LyricLine(start=begin, end=round(end, 3), text=words, tokens=tokens, approximate=approximate)
    lines = [*lyrics.lines[:index], changed, *lyrics.lines[index + 1:]]
    return lyrics.model_copy(update={"lines": lines})


def delete_line(lyrics: Lyrics, index: int) -> Lyrics:
    """Return the lyrics without one line, for words the recording does not actually sing."""
    if not 0 <= index < len(lyrics.lines):
        raise LineEditError("没有这一行")
    if len(lyrics.lines) == 1:
        raise LineEditError("至少要留一行歌词")
    return lyrics.model_copy(update={"lines": [l for i, l in enumerate(lyrics.lines) if i != index]})
