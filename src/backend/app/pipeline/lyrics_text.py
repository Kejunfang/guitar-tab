"""Plain lyric text: cleaning it, and reducing it to the characters used for matching."""

import re
from functools import lru_cache

TIMESTAMP = re.compile(r"\[\d+:\d+(?:[.:]\d+)?\]|<\d+:\d+(?:[.:]\d+)?>")
TAG_LINE = re.compile(r"^\[[a-z]+:[^\]]*\]$", re.IGNORECASE)
CREDIT = re.compile(
    r"^\s*(?:作?[词詞曲]|[编編]曲|制作人?|製作人?|[监監]制|[监監]製|混音|和[声聲]|吉他|[录錄]音|[贝貝]斯|鼓|[键鍵][盘盤]|弦[乐樂]|[原配]?唱|演唱|"
    r"OP|SP|Lyrics?|Music|Composer|Arrange[rd]|Written|Produced)(?:\s+by)?\s*[:：]",
    re.IGNORECASE,
)
HEADER_LINES = 10
MAX_WIDTH = 120
"""Longest lyric line, counting a CJK character as three. The aligner fails on much longer text."""
# A word or phrase with the space or punctuation that ends it.
PHRASE = re.compile(r"[^\s,，。、；：！？…]*[\s,，。、；：！？…]*")

# What video sites add to a title. Single everyday words ("video", "audio") are not enough.
PROMO = (r"(?:official\s+(?:(?:music|lyrics?)\s+)?(?:video|audio|mv)|(?:music|lyrics?)\s+video|"
         r"官方(?:高清)?(?:完整)?版?\s*(?:MV|版)|ミュージックビデオ)")
SEPARATORS = " -–—|｜:：/／_"
PROMO_IN_BRACKETS = re.compile(
    rf"\s*[(（\[【](?:[^()（）\[\]【】]*{PROMO}[^()（）\[\]【】]*|\s*(?:MV|M/V|official|HD|4K)\s*)[)）\]】]", re.IGNORECASE)
PROMO_AT_END = re.compile(rf"(?:{PROMO}|(?<![A-Za-z])M/?V)\s*$", re.IGNORECASE)


def tidy_title(title: str, artist: str = "") -> str:
    """The song's own name, so that it can be found in a lyrics database."""
    tidied = PROMO_IN_BRACKETS.sub("", title).strip()
    tidied = PROMO_AT_END.sub("", tidied).strip(SEPARATORS)
    if tidied == title.strip(SEPARATORS):
        return title.strip()
    # A video title usually repeats the artist beside the song name.
    if name := artist.strip():
        edge = f"[{re.escape(SEPARATORS)}]+"
        tidied = re.sub(rf"^{re.escape(name)}{edge}|{edge}{re.escape(name)}$", "", tidied, flags=re.IGNORECASE)
    return tidied.strip(SEPARATORS) or title.strip()


def _width(text: str) -> int:
    return sum(3 if ord(c) >= 0x2E80 else 1 for c in text.rstrip())


def _cut(line: str) -> list[str]:
    """Break an over-long line between phrases, or inside one that is too long by itself."""
    if _width(line) <= MAX_WIDTH:
        return [line]
    parts, current = [], ""
    for phrase in PHRASE.findall(line):
        if current and _width(current + phrase) > MAX_WIDTH:
            parts.append(current)
            current = ""
        for char in phrase:
            if _width(current + char) > MAX_WIDTH:
                parts.append(current)
                current = ""
            current += char
    return [part.strip() for part in [*parts, current] if any(c.isalnum() for c in part)]


def clean_lines(text: str) -> list[str]:
    """Lyric lines without timestamps, blank lines, or the credits block some databases put first.

    Very long lines, such as a whole song pasted without line breaks, are cut up.
    """
    lines = []
    for raw in text.splitlines():
        line = TIMESTAMP.sub("", raw).strip()
        if line and not TAG_LINE.match(line) and any(c.isalnum() for c in line):
            lines.append(line)
    credits = [i for i, line in enumerate(lines[:HEADER_LINES]) if CREDIT.match(line)]
    # Anything before the last credit (typically "artist - title") belongs to the header too.
    if credits:
        lines = [line for line in lines[credits[-1] + 1:] if not CREDIT.match(line)]
    return [part for line in lines for part in _cut(line)]


@lru_cache(maxsize=1)
def _to_simplified():
    from opencc import OpenCC
    return OpenCC("t2s")


@lru_cache(maxsize=8192)
def fold(char: str) -> str:
    """Make spellings comparable: ignore case, read katakana as hiragana, and simplify Chinese.

    Transcriptions mix traditional and simplified characters regardless of how the lyrics are written.
    """
    code = ord(char)
    if 0x30A1 <= code <= 0x30F6:
        return chr(code - 0x60)
    if 0x3400 <= code <= 0x9FFF:
        simple = _to_simplified().convert(char)
        return simple if len(simple) == 1 else char
    return char.lower()


def script_language(text: str) -> str:
    """The language lyrics are written in, judged by their script: "ja", "zh" or "en"."""
    found = [c for c in text if c.isalpha()]
    kana = sum(0x3040 <= ord(c) <= 0x30FF for c in found)
    han = sum(0x3400 <= ord(c) <= 0x9FFF for c in found)
    # Japanese mixes kana with Chinese characters; a few stray kana do not make a song Japanese.
    if kana > 0.1 * len(found):
        return "ja"
    return "zh" if han > 0.2 * len(found) else "en"


def letters(text: str) -> list[str]:
    return [fold(c) for c in text if c.isalnum()]
