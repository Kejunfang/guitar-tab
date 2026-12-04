// Manual corrections to the chord track. Segments stay in time order and touch each other.

import type { RawChord } from './layout'

/** No chord may be shorter than this, in seconds. */
export const MIN_SECONDS = 0.05

export interface Edit {
  chords: RawChord[]
  /** Start time of the chord the edit concerns, so it can stay selected. */
  at: number
}

export function setChord(chords: RawChord[], index: number, label: string): Edit {
  return { chords: chords.map((c, i) => (i === index ? { ...c, label } : c)), at: chords[index].start }
}

/** Remove a chord: the one before keeps ringing. The very first becomes silence instead. */
export function removeChord(chords: RawChord[], index: number): RawChord[] {
  if (index === 0) return setChord(chords, 0, 'N').chords
  const result = [...chords]
  result[index - 1] = { ...result[index - 1], end: result[index].end }
  result.splice(index, 1)
  return result
}

/** Start a chord at the given time, cutting short whatever was ringing there. */
export function insertChord(chords: RawChord[], time: number, label: string, duration: number): Edit {
  const at = Math.max(0, Math.min(time, duration - MIN_SECONDS))
  const first = chords[0]
  if (!first || at < first.start - MIN_SECONDS) {
    const end = first ? first.start : duration
    return { chords: [{ start: at, end, label }, ...chords], at }
  }
  const index = chords.findIndex((c) => at < c.end - MIN_SECONDS)
  if (index < 0) {
    const last = chords[chords.length - 1]
    const stretched = chords.map((c) => (c === last ? { ...c, end: at } : c))
    return { chords: [...stretched, { start: at, end: Math.max(duration, at + MIN_SECONDS), label }], at }
  }
  const current = chords[index]
  // Too close to the start of an existing chord to be a second one: replace it.
  if (at - current.start < MIN_SECONDS) return setChord(chords, index, label)
  const result = [...chords]
  result.splice(index, 1, { ...current, end: at }, { start: at, end: current.end, label })
  return { chords: result, at }
}

/** Move where a chord begins. It cannot pass the chord before it, or its own end. */
export function moveChord(chords: RawChord[], index: number, time: number): Edit {
  const current = chords[index]
  const previous = chords[index - 1]
  const lowest = previous ? previous.start + MIN_SECONDS : 0
  const at = Math.max(lowest, Math.min(time, current.end - MIN_SECONDS))
  const result = [...chords]
  result[index] = { ...current, start: at }
  if (previous) result[index - 1] = { ...previous, end: at }
  // Moving the first chord later leaves silence before it.
  else if (at - current.start >= MIN_SECONDS) result.unshift({ start: current.start, end: at, label: 'N' })
  return { chords: result, at }
}

/** The beat before (-1) or after (+1) a time, or null when there is none. */
export function stepBeat(beats: number[], time: number, direction: -1 | 1): number | null {
  const found =
    direction > 0 ? beats.find((b) => b > time + MIN_SECONDS) : [...beats].reverse().find((b) => b < time - MIN_SECONDS)
  return found ?? null
}

/** The time of one beat slot of a bar: the tracked beat if there is one close by. */
export function slotTime(bar: { start: number; end: number; beats: number }, slot: number, beats: number[]): number {
  const length = (bar.end - bar.start) / bar.beats
  const even = bar.start + slot * length
  const near = beats.reduce((best, b) => (Math.abs(b - even) < Math.abs(best - even) ? b : best), Infinity)
  return Math.abs(near - even) <= length * 0.4 ? near : even
}
