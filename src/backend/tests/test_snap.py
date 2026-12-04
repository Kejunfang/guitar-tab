from app.pipeline.snap import snap_chords
from app.schema import Chord

BEATS = [0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0]


def chords(*items):
    return [Chord(start=s, end=e, label=label) for s, e, label in items]


def as_tuples(result):
    return [(c.start, c.end, c.label) for c in result]


def test_change_near_a_beat_moves_onto_it():
    result = snap_chords(chords((0, 1.09, "C:maj"), (1.09, 3, "G:maj")), BEATS)
    assert as_tuples(result) == [(0, 1.0, "C:maj"), (1.0, 3, "G:maj")]


def test_change_far_from_any_beat_stays():
    result = snap_chords(chords((0, 1.25, "C:maj"), (1.25, 3, "G:maj")), BEATS)
    assert as_tuples(result) == [(0, 1.25, "C:maj"), (1.25, 3, "G:maj")]


def test_sliver_is_dropped_without_a_gap_and_repeats_merge():
    result = snap_chords(chords((0, 0.95, "C:maj"), (0.95, 1.05, "F:maj"), (1.05, 3, "C:maj")), BEATS)
    assert as_tuples(result) == [(0, 3, "C:maj")]


def test_without_beats_chords_are_only_merged():
    result = snap_chords(chords((0, 1.2, "C:maj"), (1.2, 3, "C:maj")), [])
    assert as_tuples(result) == [(0, 3, "C:maj")]


def test_empty():
    assert snap_chords([], BEATS) == []
