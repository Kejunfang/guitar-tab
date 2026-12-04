from statistics import median

from app.schema import Chord

# A chord change is moved onto a beat only if it is already this close, as a fraction of the beat.
TOLERANCE = 0.35
MIN_SECONDS = 0.05


def snap_chords(chords: list[Chord], beats: list[float]) -> list[Chord]:
    """Move chord changes onto nearby beats, then drop empty segments and merge repeats."""
    if not chords:
        return []
    interval = median(b - a for a, b in zip(beats, beats[1:])) if len(beats) > 1 else 0.0

    def snap(time: float) -> float:
        if not interval:
            return time
        nearest = min(beats, key=lambda beat: abs(beat - time))
        return nearest if abs(nearest - time) <= TOLERANCE * interval else time

    starts = [chords[0].start]
    for chord in chords[1:]:
        starts.append(max(starts[-1], snap(chord.start)))
    ends = starts[1:] + [max(starts[-1], chords[-1].end)]

    result: list[Chord] = []
    for chord, start, end in zip(chords, starts, ends):
        if end - start < MIN_SECONDS:
            if result:
                result[-1].end = end
        elif result and result[-1].label == chord.label:
            result[-1].end = end
        else:
            # A dropped sliver leaves no gap: the next segment starts where the previous one ends.
            result.append(Chord(start=result[-1].end if result else start, end=end, label=chord.label))
    return result
