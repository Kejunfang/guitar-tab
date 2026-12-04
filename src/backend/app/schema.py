from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.alias_generators import to_camel

ANALYSIS_VERSION = 1
LYRICS_VERSION = 1

Language = Literal["auto", "ja", "zh", "en"]


class Model(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Chord(Model):
    start: float
    end: float
    label: str
    """Sounding pitch in "root:quality/bass" form, or "N" for no chord."""


class SongMeta(Model):
    id: str
    title: str
    artist: str
    file_name: str


class SongAnalysis(SongMeta):
    version: int = ANALYSIS_VERSION
    duration: float
    beats: list[float]
    downbeats: list[float]
    chords: list[Chord]
    tuning_cents: int
    """How far the recording sits from A=440, in cents."""
    created: float = 0.0
    """When the analysis was made (seconds since the epoch); 0 for results saved before this was kept."""


class Token(Model):
    text: str
    start: float
    end: float


class LyricLine(Model):
    start: float
    end: float
    text: str
    approximate: bool = False
    """True when the line was not heard clearly and its time is a guess."""
    tokens: list[Token]


class Lyrics(Model):
    version: int = LYRICS_VERSION
    source: Literal["lrclib", "pasted", "transcribed"]
    source_name: str = ""
    lrclib_id: int | None = None
    language: str
    matched: float
    """Share of the lyrics that the transcription confirmed."""
    offset: float = 0.0
    """Manual correction in seconds, added to every time."""
    notes: list[str] = []
    lines: list[LyricLine]


class AnalyzeRequest(Model):
    title: str = Field(min_length=1, max_length=200)
    artist: str = Field(default="", max_length=200)
    language: Language = "auto"
    lyrics: Literal["search", "transcribe", "none"] = "search"


class LyricsRequest(Model):
    source: Literal["search", "lrclib", "text", "transcribe"]
    title: str = Field(default="", max_length=200)
    artist: str = Field(default="", max_length=200)
    language: Language = "auto"
    lrclib_id: int | None = None
    text: str = Field(default="", max_length=20000)


class CandidatesRequest(Model):
    title: str = Field(min_length=1, max_length=200)
    artist: str = Field(default="", max_length=200)


class Candidate(Model):
    id: int
    title: str
    artist: str
    album: str
    duration: float
    preview: str


class LineEditRequest(Model):
    text: str | None = Field(default=None, min_length=1, max_length=500)
    start: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    # What the client believes this line is now; a mismatch means its lyrics are out of date.
    expect_text: str | None = Field(default=None, max_length=500)
    expect_start: float | None = Field(default=None, allow_inf_nan=False)


class LineDeleteRequest(Model):
    expect_text: str = Field(max_length=500)
    expect_start: float = Field(allow_inf_nan=False)


class DownloadRequest(Model):
    url: str = Field(min_length=1, max_length=500)


class DownloadStatus(Model):
    key: str
    status: str  # "queued" | "running" | "error" | "done"
    stage: str = ""
    error: str = ""
    song_id: str | None = None


class OffsetRequest(Model):
    offset: float = Field(ge=-60, le=60)


CHORD_LABEL = r"^(N|[A-G][#b]?:(maj|min|aug|dim|maj7|7|min7|hdim7|dim7|maj9|9|min9|11|13|sus4|sus2|sus4\(b7\))(/(2|b3|3|5|b7|7))?)$"
EDITS_VERSION = 1


class EditedChord(Model):
    start: float = Field(ge=0, allow_inf_nan=False)
    end: float = Field(gt=0, allow_inf_nan=False)
    label: str = Field(pattern=CHORD_LABEL)


class ChordEdits(Model):
    """The user's corrected chords. Kept apart from the analysis, which stays as recognised."""

    version: int = EDITS_VERSION
    chords: list[EditedChord] = Field(min_length=1, max_length=3000)

    @model_validator(mode="after")
    def in_order(self):
        previous = 0.0
        for chord in self.chords:
            if chord.end <= chord.start or chord.start < previous - 1e-6:
                raise ValueError("chords must be in time order without overlaps")
            previous = chord.end
        return self


class TaskState(Model):
    status: str  # "queued" | "running" | "error"
    stage: str = ""
    error: str = ""


class SongSummary(Model):
    """One entry of the song list."""

    id: str
    title: str
    artist: str
    duration: float | None = None
    """Known once the song has been analysed."""
    analysed: bool
    edited: bool
    has_lyrics: bool
    modified: float
    """Seconds since the epoch of the last change, for ordering."""


class SongStatus(Model):
    id: str
    status: str  # "new" | "queued" | "running" | "done" | "error"
    stage: str = ""
    error: str = ""
    meta: SongMeta
    analysis: SongAnalysis | None = None
    edited_chords: list[EditedChord] | None = None
    lyrics: Lyrics | None = None
    lyrics_task: TaskState | None = None
    reanalysis_task: TaskState | None = None
