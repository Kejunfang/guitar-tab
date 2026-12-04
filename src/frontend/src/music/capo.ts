// Pick the capo fret that turns a song's chords into the easiest shapes to play.

import { chordName, transpose, type Chord } from './chord'
import { voicingFor } from './voicing'

export const MAX_CAPO = 7
/** Cost of each fret of capo: higher positions sound thinner and leave less neck. */
const PER_FRET = 0.025
const EASY = 0.25

export interface Timed {
  chord: Chord
  seconds: number
}

export interface CapoOption {
  capo: number
  score: number
  /** Share of playing time spent on easy open shapes, 0 to 1. */
  easyShare: number
  /** Shapes that still need a barre or a stretch, longest first. */
  hard: string[]
}

// 0 = trivial, 1 = very hard.
const DIFFICULTY: Record<string, number> = {
  C: 0, A: 0, G: 0, E: 0, D: 0, Am: 0, Em: 0, Dm: 0,
  A7: 0.05, E7: 0.05, D7: 0.05, Am7: 0.05, Em7: 0.05, Dm7: 0.05,
  G7: 0.1, C7: 0.1, Cmaj7: 0.1, Amaj7: 0.1, Dmaj7: 0.1, Asus2: 0.1, Asus4: 0.1,
  Dsus2: 0.1, Dsus4: 0.1, Esus4: 0.1, E7sus4: 0.1, A7sus4: 0.1, D7sus4: 0.1,
  B7: 0.2, Fmaj7: 0.2, Gmaj7: 0.2, Gsus4: 0.25,
  Csus2: 0.35, Csus4: 0.35, Bm7: 0.4, F: 0.5, 'F#m7': 0.5, Bm: 0.55, 'F#7': 0.6, 'F#m': 0.65,
  'C#m': 0.75, Gm: 0.75, B: 0.8, Bb: 0.8, Fm: 0.8, Cm: 0.8, 'G#m': 0.8,
  'D/F#': 0.2, 'G/B': 0.15, 'C/E': 0.1, 'C/G': 0.1, 'G/D': 0.15, 'Am/G': 0.15, 'Am/E': 0.1,
  'F/C': 0.5, 'F/A': 0.45, 'Em/D': 0.1, 'Dm/C': 0.15, 'A/C#': 0.2, 'E/G#': 0.35, 'C/B': 0.15,
  'G/F#': 0.2, 'A/E': 0, 'D/A': 0, 'E/B': 0.05,
}

export function difficulty(shape: Chord): number {
  const known = DIFFICULTY[chordName(shape)]
  if (known !== undefined) return known
  if (shape.bass) return Math.min(1, difficulty({ ...shape, bass: null }) + 0.15)
  const { frets, barres } = voicingFor(shape)
  const highUp = Math.max(...frets) > 4
  return barres.length > 0 || highUp ? 0.8 : 0.5
}

/** semitones: how far each sounding chord is moved to get the shape the left hand plays. */
function rate(chords: Timed[], semitones: number): Omit<CapoOption, 'capo'> {
  const total = chords.reduce((sum, c) => sum + c.seconds, 0)
  if (!total) return { score: 0, easyShare: 1, hard: [] }
  let cost = 0
  let easy = 0
  const hard = new Map<string, number>()
  for (const { chord, seconds } of chords) {
    const shape = transpose(chord, semitones)
    const d = difficulty(shape)
    cost += d * seconds
    if (d <= EASY) easy += seconds
    else hard.set(chordName(shape), (hard.get(chordName(shape)) ?? 0) + seconds)
  }
  return {
    score: cost / total,
    easyShare: easy / total,
    hard: [...hard].sort((a, b) => b[1] - a[1]).map(([name]) => name),
  }
}

/** All capo positions, best first. */
export function rankCapos(chords: Timed[]): CapoOption[] {
  return Array.from({ length: MAX_CAPO + 1 }, (_, capo) => {
    const rated = rate(chords, -capo)
    return { capo, ...rated, score: rated.score + PER_FRET * capo }
  }).sort((a, b) => a.score - b.score || a.capo - b.capo)
}

export interface TimedAt extends Timed {
  start: number
}

export interface KeyChange {
  /** When to move the capo, in seconds. */
  at: number
  before: number
  after: number
  /** Share of playing time on easy shapes when the capo is moved. */
  easyShare: number
}

/** Both parts must be long enough to be worth stopping to move a capo. */
const MIN_BEFORE = 30
const MIN_AFTER = 15
const MIN_GAIN = 0.05
const MIN_TAIL_IMPROVEMENT = 0.4

/**
 * Many songs go up a semitone or a tone for the last chorus. When moving the capo up one or two
 * frets at that point keeps the same easy shapes, suggest it. Returns null for other songs.
 */
export function planKeyChange(chords: TimedAt[]): KeyChange | null {
  const total = chords.reduce((sum, c) => sum + c.seconds, 0)
  if (total < MIN_BEFORE + MIN_AFTER) return null
  const single = rankCapos(chords)[0]
  let best: (KeyChange & { score: number }) | null = null
  for (let before = 0; before < MAX_CAPO; before++) {
    for (const after of [before + 1, before + 2]) {
      if (after > MAX_CAPO) continue
      const costs = (capo: number) => chords.map((c) => (difficulty(transpose(c.chord, -capo)) + PER_FRET * capo) * c.seconds)
      const early = costs(before)
      const late = costs(after)
      let cost = late.reduce((a, b) => a + b, 0)
      let elapsed = 0
      for (let split = 0; split < chords.length; split++) {
        if (elapsed >= MIN_BEFORE && total - elapsed >= MIN_AFTER) {
          // Between equally easy plans, take the one with the lower starting capo.
          const score = cost / total + 0.001 * before
          if (!best || score < best.score) best = { at: chords[split].start, before, after, easyShare: 0, score }
        }
        cost += early[split] - late[split]
        elapsed += chords[split].seconds
      }
    }
  }
  if (!best || single.score - best.score < MIN_GAIN) return null
  const head = chords.filter((c) => c.start < best.at)
  const tail = chords.filter((c) => c.start >= best.at)
  // The later part has to become much easier, otherwise this is not a key change.
  if (rate(tail, -best.after).easyShare - rate(tail, -best.before).easyShare < MIN_TAIL_IMPROVEMENT) return null
  const easy = rate(head, -best.before).easyShare * seconds(head) + rate(tail, -best.after).easyShare * seconds(tail)
  return { at: best.at, before: best.before, after: best.after, easyShare: easy / total }
}

const seconds = (chords: Timed[]) => chords.reduce((sum, c) => sum + c.seconds, 0)

/**
 * A capo can only raise pitch. For songs recorded with the guitar tuned down, suggest doing the same
 * when it is clearly easier than every capo position.
 */
export function tuneDownTip(chords: Timed[]): { semitones: number; easyShare: number } | null {
  const best = rankCapos(chords)[0]
  if (!best || best.score <= 0.2) return null
  for (const semitones of [1, 2]) {
    const rated = rate(chords, semitones)
    if (rated.score < best.score - 0.15) return { semitones, easyShare: rated.easyShare }
  }
  return null
}
