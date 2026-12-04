// Turn timed chords and beats into rows of bars, like a lead sheet.

import { chordName, parseLabel, simplify, type Chord } from './chord'

export interface RawChord {
  start: number
  end: number
  label: string
}

export interface Segment {
  start: number
  end: number
  /** Sounding chord, or null where there is none. */
  chord: Chord | null
}

export interface Cell {
  segment: number
  /** Beat within the bar, starting at 0. */
  beat: number
  /** True when the chord carries over from the previous bar. */
  held: boolean
}

export interface Bar {
  start: number
  end: number
  beats: number
  cells: Cell[]
}

/** Parse labels. When simplifying, neighbours that then read the same are merged. */
export function toSegments(raw: RawChord[], simple: boolean): Segment[] {
  const segments: Segment[] = []
  for (const { start, end, label } of raw) {
    const parsed = parseLabel(label)
    const chord = parsed && simple ? simplify(parsed) : parsed
    const last = segments[segments.length - 1]
    // Without simplifying, one segment per chord: a repeat the user added by hand must stay visible.
    const same = simple && last && (last.chord && chord ? chordName(last.chord) === chordName(chord) : last.chord === chord)
    if (same) last.end = end
    else segments.push({ start, end, chord })
  }
  return segments
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i])

/**
 * Bar start times covering the whole song, plus the usual number of beats in a bar.
 * Beat tracking can lose its place in quiet passages, so downbeats that disagree with the usual bar
 * length are dropped and the gap is filled evenly.
 */
function barGrid(beats: number[], downbeats: number[], duration: number) {
  let found = downbeats
  if (found.length < 2) found = beats.filter((_, i) => i % 4 === 0)
  if (found.length < 2) found = Array.from({ length: Math.ceil(duration / 2) }, (_, i) => i * 2)
  if (found.length < 2) return { starts: [0], length: duration, meter: 4 }
  const length = median(gaps(found))
  const meter = usualBeats(beats, found)
  const regular = (gap: number) => Math.abs(gap - length) <= length * 0.15

  const kept = [found[0]]
  found.slice(1).forEach((t, i) => {
    const gap = t - kept[kept.length - 1]
    const following = found[i + 2]
    // Trust a downbeat that starts a normal bar, which also picks the count up again after a
    // short bar, or one that sits a whole number of bars after the last trusted one.
    const startsNormalBar = gap >= length * 0.4 && following !== undefined && regular(following - t)
    const wholeBars = Math.round(gap / length)
    if (startsNormalBar || (wholeBars >= 1 && Math.abs(gap / length - wholeBars) <= 0.15)) kept.push(t)
  })
  // Extend to both ends, splitting long stretches where no downbeat was found.
  while (kept[0] > length * 0.25) kept.unshift(Math.max(0, kept[0] - length))
  while (kept[kept.length - 1] + length * 1.25 < duration) kept.push(kept[kept.length - 1] + length)
  const starts = kept.flatMap((start, i) => {
    const next = kept[i + 1] ?? duration
    const parts = Math.max(1, Math.round((next - start) / length))
    return Array.from({ length: parts }, (_, p) => start + ((next - start) * p) / parts)
  })
  return { starts, length, meter }
}

/** The most common number of beats between two downbeats. */
function usualBeats(beats: number[], downbeats: number[]): number {
  const tally = new Map<number, number>()
  downbeats.slice(1).forEach((end, i) => {
    const count = beats.filter((t) => t >= downbeats[i] - 0.05 && t < end - 0.05).length
    if (count >= 2) tally.set(count, (tally.get(count) ?? 0) + 1)
  })
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 4
}

/** The beat slot of a bar that a chord starting at the given time falls in. */
const beatAt = (start: number, end: number, beats: number, time: number) =>
  time > start ? Math.min(beats - 1, Math.round(((time - start) / (end - start)) * beats)) : 0

/** keepSilent: also return the bars without chords at both ends, so chords can be added there. */
export function buildBars(
  segments: Segment[], beats: number[], downbeats: number[], duration: number, keepSilent = false,
): Bar[] {
  const { starts, length, meter } = barGrid(beats, downbeats, duration)
  const beatLength = length / meter

  const bars = starts.map((start, i): Bar => {
    const end = starts[i + 1] ?? duration
    const count = Math.max(1, Math.round((end - start) / beatLength))
    const cells: Cell[] = []
    segments.forEach((segment, index) => {
      const overlap = Math.min(end, segment.end) - Math.max(start, segment.start)
      // Ignore a chord that only spills a fraction of a beat into the bar.
      if (overlap < Math.min(beatLength * 0.5, (segment.end - segment.start) * 0.5)) return
      const held = segment.start < start - beatLength * 0.5
      const beat = beatAt(start, end, count, segment.start)
      // Two changes closer than a beat: the later one wins the slot.
      if (cells.length && cells[cells.length - 1].beat === beat) cells.pop()
      cells.push({ segment: index, beat, held })
    })
    return { start, end, beats: count, cells }
  })

  if (keepSilent) return bars
  // Trim silence at both ends.
  const sounds = (bar: Bar) => bar.cells.some((c) => segments[c.segment].chord)
  const first = bars.findIndex(sounds)
  if (first < 0) return []
  const last = bars.length - 1 - [...bars].reverse().findIndex(sounds)
  return bars.slice(first, last + 1)
}

export interface TimedText {
  text: string
  start: number
  end: number
}

export interface Line {
  start: number
  end: number
  approximate: boolean
  tokens: TimedText[]
}

export interface PlacedToken extends TimedText {
  /** Segments whose chord starts on this piece of the lyric. */
  chords: number[]
  /** A chord still ringing from before, shown at the start of a line. */
  held: number | null
}

export type Block =
  | { kind: 'line'; start: number; end: number; approximate: boolean; tokens: PlacedToken[]; tail: number[] }
  | { kind: 'bars'; start: number; end: number; label: string; bars: Bar[] }

/** A chord may come in this much before the word it belongs to. */
const LEAD = 0.25

/**
 * A lead sheet drops a chord that shares its beat with a later one, or that only just starts before
 * the bar ends. A lyric sheet shows every change, so put the wanted ones back, a beat apart.
 */
function withEvery(bars: Bar[], segments: Segment[], wanted: number[]): Bar[] {
  const shown = new Set(bars.flatMap((bar) => bar.cells.filter((c) => !c.held).map((c) => c.segment)))
  const missing = wanted.filter((segment) => !shown.has(segment))
  return bars.map((bar, b) => {
    const added = missing
      .filter((segment) => Math.max(0, latestAt(bars, segments[segment].start)) === b)
      .map((segment): Cell => ({ segment, beat: beatAt(bar.start, bar.end, bar.beats, segments[segment].start), held: false }))
    if (added.length === 0) return bar
    const cells = [...bar.cells, ...added].sort((x, y) => x.segment - y.segment)
    const beats = Math.max(bar.beats, cells.length)
    // Push later chords right to free a beat each, then pull back any that left the bar.
    let previous = -1
    for (const [i, cell] of cells.entries()) cells[i] = { ...cell, beat: (previous = Math.max(cell.beat, previous + 1)) }
    let next = beats
    for (let i = cells.length - 1; i >= 0; i--) cells[i].beat = next = Math.min(cells[i].beat, next - 1)
    return { ...bar, beats, cells }
  })
}

/**
 * Lyrics with the chords above them. Instrumental stretches (intro, interlude, outro) are shown as
 * bars; every chord change appears once, either above a word or in one of those bars.
 */
export function buildLyricSheet(segments: Segment[], lines: Line[], bars: Bar[], keepSilent = false): Block[] {
  if (lines.length === 0) return []
  const barLength = bars.length ? median(bars.map((b) => b.end - b.start)) : 2
  const longGap = Math.max(1.5 * barLength, 5)
  const end = bars.length ? bars[bars.length - 1].end : lines[lines.length - 1].end

  // interludes[i] sits before lines[i]; the last entry follows the final line.
  const interludes = Array.from({ length: lines.length + 1 }, (_, i) => {
    const from = i === 0 ? 0 : lines[i - 1].end
    const to = i === lines.length ? end : lines[i].start
    if (to - from < longGap) return null
    const slack = barLength * 0.25
    const inside = bars.filter((b) => b.start >= from - slack && b.end <= to + slack)
    if (inside.length === 0) return null
    // Changes close to the next word belong to that word, not to the bars.
    const low = i === 0 ? 0 : Math.max(from, inside[0].start - 0.05)
    const high = i === lines.length ? Infinity : Math.min(inside[inside.length - 1].end, to - LEAD * 2)
    const label = i === 0 ? '前奏' : i === lines.length ? '尾奏' : '间奏'
    return { bars: inside, low, high, label }
  })

  const placed = lines.map((line) => ({
    tokens: line.tokens.map((t): PlacedToken => ({ ...t, chords: [], held: null })),
    tail: [] as number[],
  }))
  // A chord that starts exactly with a word belongs to that word, however close its neighbours are.
  const words = new Map<string, [line: number, token: number]>()
  lines.forEach((line, i) => line.tokens.forEach((t, k) => {
    const key = t.start.toFixed(3)
    if (!words.has(key)) words.set(key, [i, k])
  }))

  const onLines = new Set<number>()
  segments.forEach((segment, index) => {
    if (!segment.chord) return
    const t = segment.start
    const exact = words.get(t.toFixed(3))
    if (exact) {
      placed[exact[0]].tokens[exact[1]].chords.push(index)
      onLines.add(index)
      return
    }
    if (interludes.some((gap) => gap && t >= gap.low && t < gap.high)) return
    let i = lines.findIndex((line) => line.start - LEAD > t) - 1
    if (i === -2) i = lines.length - 1
    i = Math.max(0, i)
    // After a line has ended, a chord nearer the next line leads into it.
    const next = lines[i + 1]
    if (next && t > lines[i].end) {
      const gap = interludes[i + 1]
      if (gap ? t >= gap.high : next.start - t < t - lines[i].end) i += 1
    }
    const { tokens, tail } = placed[i]
    const last = tokens[tokens.length - 1]
    if (t >= last.end - 0.05 && t > last.start + LEAD) tail.push(index)
    else {
      let k = 0
      while (k + 1 < tokens.length && tokens[k + 1].start <= t + LEAD) k++
      tokens[k].chords.push(index)
    }
    onLines.add(index)
  })
  placed.forEach(({ tokens }, i) => {
    if (tokens[0].chords.length) return
    const ringing = indexAt(segments, lines[i].start + 0.1)
    if (ringing >= 0 && segments[ringing].chord && !tokens.some((t) => t.chords.includes(ringing))) tokens[0].held = ringing
  })

  const blocks: Block[] = []
  interludes.forEach((gap, i) => {
    if (gap) {
      const own = segments.flatMap((s, index) =>
        s.chord && !onLines.has(index) && s.start >= gap.low && s.start < gap.high ? [index] : [])
      const offLines = gap.bars.map((bar) => ({ ...bar, cells: bar.cells.filter((c) => c.held || !onLines.has(c.segment)) }))
      const shown = withEvery(offLines, segments, own)
      if (keepSilent || shown.some((bar) => bar.cells.some((c) => segments[c.segment].chord))) {
        blocks.push({ kind: 'bars', start: shown[0].start, end: shown[shown.length - 1].end, label: gap.label, bars: shown })
      }
    }
    if (i < lines.length) {
      const { start, end, approximate } = lines[i]
      blocks.push({ kind: 'line', start, end, approximate, ...placed[i] })
    }
  })
  return blocks
}

/** Apply the manual lyric offset, and keep word starts apart so each can take its own chord. */
export function shiftLines<T extends Line>(lines: T[], offset: number): T[] {
  let previous = -Infinity
  return lines.map((line) => {
    const tokens = line.tokens.map((t) => {
      previous = Math.max(t.start + offset, previous + 0.01)
      return { ...t, start: previous, end: Math.max(previous, t.end + offset) }
    })
    return { ...line, start: tokens[0].start, end: Math.max(line.end + offset, tokens[0].start), tokens }
  })
}

/** Approximate widths in pixels of the sheet's chord and lyric type. */
const CHORD_LETTER = 9
const CHORD_GAP = 6
const textWidth = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) > 0x2e7f ? 19 : 9.5), 0)

/**
 * Which tokens may let their chords hang over the words that follow. A chord name is often wider
 * than one Chinese or Japanese character; widening the character for it would break up the lyric, so
 * that happens only when the next chord would otherwise collide.
 */
export function floatingChords(tokens: PlacedToken[], names: string[]): boolean[] {
  return tokens.map((token, i) => {
    const shown = [...(token.held === null ? [] : [token.held]), ...token.chords]
    if (shown.length === 0) return false
    const needed = shown.reduce((sum, segment) => sum + names[segment].length * CHORD_LETTER + CHORD_GAP, 0)
    let room = textWidth(token.text)
    for (let k = i + 1; k < tokens.length && room < needed; k++) {
      if (tokens[k].chords.length) return false
      room += textWidth(tokens[k].text)
    }
    // At the end of a line there is nothing to collide with.
    return true
  })
}

/** The last item that has started by the given time, or -1. Items must be in time order. */
export function latestAt(items: { start: number }[], time: number): number {
  let index = -1
  while (index + 1 < items.length && items[index + 1].start <= time) index++
  return index
}

/** Index of the item playing at the given time, or -1. Items must be in time order. */
export function indexAt(items: { start: number; end: number }[], time: number): number {
  let low = 0
  let high = items.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    if (time < items[middle].start) high = middle - 1
    else if (time >= items[middle].end) low = middle + 1
    else return middle
  }
  return -1
}
