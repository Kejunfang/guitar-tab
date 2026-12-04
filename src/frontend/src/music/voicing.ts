// How to finger a chord shape on a guitar in standard tuning.

import database from '../data/chords-db-guitar.json'
import { QUALITIES, ROOT_NAMES, bassName, bassPitch, chordName, mod12, type Chord, type Quality } from './chord'

export interface Voicing {
  /** Frets from the low E string to the high E string. -1 = not played, 0 = open. */
  frets: number[]
  /** Finger numbers in the same order, 0 = none. */
  fingers: number[]
  /** Frets that one finger holds across several strings. */
  barres: number[]
  /** False when the diagram shows a related chord because no exact fingering is known. */
  exact: boolean
}

const OPEN_STRINGS = [4, 9, 2, 7, 11, 4]

/** The shapes guitarists actually reach for, where the database prefers something else or has nothing. */
const COMMON: Record<string, [frets: string, fingers: string, barre?: number]> = {
  C: ['x32010', '032010'],
  A: ['x02220', '001230'],
  G: ['320003', '210003'],
  E: ['022100', '023100'],
  D: ['xx0232', '000132'],
  Am: ['x02210', '002310'],
  Em: ['022000', '023000'],
  Dm: ['xx0231', '000231'],
  F: ['133211', '134211', 1],
  Fmaj7: ['xx3210', '003210'],
  B7: ['x21202', '021304'],
  'C/E': ['032010', '032010'],
  'C/G': ['332010', '342010'],
  'C/B': ['x22010', '023010'],
  'D/F#': ['2x0232', '100243'],
  'G/B': ['x20003', '020004'],
  'G/D': ['xx0003', '000003'],
  'G/F#': ['2x0003', '100004'],
  'Am/G': ['3x2210', '402310'],
  'Am/E': ['002210', '002310'],
  'F/C': ['x33211', '034211', 1],
  'F/A': ['x03211', '003211', 1],
  'Em/D': ['xx0000', '000000'],
  'Dm/C': ['x30231', '030241'],
  'A/C#': ['x42220', '041230'],
  'E/G#': ['4x2100', '403100'],
  'E/B': ['x22100', '023100'],
  'A/E': ['002220', '001230'],
  'D/A': ['x00232', '000132'],
  A7: ['x02020', '001030'],
  E7: ['020100', '020100'],
  D7: ['xx0212', '000213'],
  G7: ['320001', '320001'],
  C7: ['x32310', '032410'],
  Am7: ['x02010', '002010'],
  Em7: ['020000', '020000'],
  Dm7: ['xx0211', '000211', 1],
  Cmaj7: ['x32000', '032000'],
  Dmaj7: ['xx0222', '000111', 2],
  Amaj7: ['x02120', '002130'],
  Emaj7: ['021100', '031200'],
  Gmaj7: ['320002', '310002'],
  Asus4: ['x02230', '001240'],
  Dsus4: ['xx0233', '000134'],
  Esus4: ['022200', '023400'],
  Asus2: ['x02200', '001200'],
  Dsus2: ['xx0230', '000130'],
  A7sus4: ['x02030', '001030'],
  D7sus4: ['xx0213', '000213'],
  E7sus4: ['020200', '020300'],
  C9: ['x3233x', '021340'],
  B9: ['x2122x', '021340'],
}

/**
 * Movable shapes, written as frets above the root's fret on the low E string (E shape) or the
 * A string (A shape). null = not played.
 */
type Movable = [offsets: (number | null)[], fingers: string, barred: boolean]
const E_SHAPES: Partial<Record<Quality, Movable>> = {
  maj: [[0, 2, 2, 1, 0, 0], '134211', true],
  min: [[0, 2, 2, 0, 0, 0], '134111', true],
  '7': [[0, 2, 0, 1, 0, 0], '131211', true],
  min7: [[0, 2, 0, 0, 0, 0], '131111', true],
  maj7: [[0, null, 1, 1, 0, null], '103420', false],
  sus4: [[0, 2, 2, 2, 0, 0], '123411', true],
  'sus4(b7)': [[0, 2, 0, 2, 0, 0], '131411', true],
}
const A_SHAPES: Partial<Record<Quality, Movable>> = {
  maj: [[null, 0, 2, 2, 2, 0], '012341', true],
  min: [[null, 0, 2, 2, 1, 0], '013421', true],
  '7': [[null, 0, 2, 0, 2, 0], '013141', true],
  min7: [[null, 0, 2, 0, 1, 0], '013121', true],
  maj7: [[null, 0, 2, 1, 2, 0], '013241', true],
  sus4: [[null, 0, 2, 2, 3, 0], '012341', true],
  sus2: [[null, 0, 2, 2, 0, 0], '013411', true],
  'sus4(b7)': [[null, 0, 2, 0, 3, 0], '013141', true],
  dim: [[null, 0, 1, 2, 1, null], '012430', false],
  hdim7: [[null, 0, 1, 0, 1, null], '013240', false],
  dim7: [[null, 0, 1, -1, 1, null], '023140', false],
}

const DB_SUFFIX: Record<Quality, string> = {
  maj: 'major',
  min: 'minor',
  aug: 'aug',
  dim: 'dim',
  maj7: 'maj7',
  '7': '7',
  min7: 'm7',
  hdim7: 'm7b5',
  dim7: 'dim7',
  maj9: 'maj9',
  '9': '9',
  min9: 'm9',
  '11': '11',
  '13': '13',
  sus4: 'sus4',
  sus2: 'sus2',
  'sus4(b7)': '7sus4',
}

interface DbPosition {
  frets: number[]
  fingers: number[]
  baseFret: number
  barres: number[]
}
const DB = database.chords as unknown as Record<string, { suffix: string; positions: DbPosition[] }[]>

const dbKey = (root: number) => ROOT_NAMES[root].replace('#', 'sharp')
const absolute = (fret: number, baseFret: number) => (fret > 0 ? fret + baseFret - 1 : fret)

export const soundingPitches = (frets: number[]): number[] =>
  frets.flatMap((fret, string) => (fret < 0 ? [] : [mod12(OPEN_STRINGS[string] + fret)]))

/** A fingering is acceptable if it plays only chord tones, keeps the defining ones, and has the right bass. */
export function fits(frets: number[], chord: Chord): boolean {
  const pitches = soundingPitches(frets)
  const { tones, required } = QUALITIES[chord.quality]
  const allowed = new Set(tones.map((t) => mod12(chord.root + t)))
  if (chord.bass) allowed.add(bassPitch(chord))
  return (
    pitches.length >= 3 &&
    pitches.every((p) => allowed.has(p)) &&
    required.every((t) => pitches.includes(mod12(chord.root + t))) &&
    (!chord.bass || pitches[0] === bassPitch(chord))
  )
}

function fromCommon(chord: Chord): Voicing | null {
  const shape = COMMON[chordName(chord)]
  if (!shape) return null
  const [frets, fingers, barre] = shape
  return {
    frets: [...frets].map((c) => (c === 'x' ? -1 : Number(c))),
    fingers: [...fingers].map(Number),
    barres: barre ? [barre] : [],
    exact: true,
  }
}

/** The E or A shape closest to the nut. Returns null when an open shape exists at fret 0. */
function fromMovable(chord: Chord): Voicing | null {
  if (chord.bass) return null
  const options = [
    { shape: E_SHAPES[chord.quality], fret: mod12(chord.root - OPEN_STRINGS[0]) },
    { shape: A_SHAPES[chord.quality], fret: mod12(chord.root - OPEN_STRINGS[1]) },
  ].filter((o): o is { shape: Movable; fret: number } => o.shape !== undefined)
  if (options.length === 0 || options.some((o) => o.fret === 0)) return null
  const { shape, fret } = options.reduce((a, b) => (b.fret < a.fret ? b : a))
  const [offsets, fingers, barred] = shape
  return {
    frets: offsets.map((o) => (o === null ? -1 : fret + o)),
    fingers: [...fingers].map(Number),
    barres: barred ? [fret] : [],
    exact: true,
  }
}

function dbSuffixes(chord: Chord): string[] {
  if (!chord.bass) return [DB_SUFFIX[chord.quality]]
  if (chord.quality !== 'maj' && chord.quality !== 'min') return []
  const prefix = chord.quality === 'min' ? 'm' : ''
  // The database writes each bass note one way only, so try both spellings.
  return [...new Set([ROOT_NAMES[bassPitch(chord)], bassName(chord)])].map((bass) => `${prefix}/${bass}`)
}

function fromDatabase(chord: Chord): Voicing | null {
  const candidates = dbSuffixes(chord)
    .flatMap((suffix) => DB[dbKey(chord.root)].find((c) => c.suffix === suffix)?.positions ?? [])
    .map((p) => ({
      frets: p.frets.map((f) => absolute(f, p.baseFret)),
      fingers: p.fingers,
      barres: p.barres.map((f) => absolute(f, p.baseFret)),
      exact: true,
    }))
    .filter((v) => fits(v.frets, chord))
  // Prefer a shape whose lowest note is the root, then the one closest to the nut.
  const rank = (v: Voicing) =>
    (soundingPitches(v.frets)[0] === bassPitch(chord) ? 0 : 100) + Math.max(...v.frets)
  return candidates.sort((a, b) => rank(a) - rank(b))[0] ?? null
}

/** Last resort: the lowest hand position that fits, using at most four fretted strings. */
function search(chord: Chord): Voicing | null {
  for (let low = 1; low <= 10; low++) {
    let best: number[] | null = null
    let bestScore = -Infinity
    const frets: number[] = []
    const visit = (string: number) => {
      if (string === 6) {
        const played = frets.filter((f) => f >= 0)
        const started = frets.findIndex((f) => f >= 0)
        const gap = started >= 0 && frets.slice(started).includes(-1)
        if (gap || frets.filter((f) => f > 0).length > 4 || !fits(frets, chord)) return
        const rootInBass = soundingPitches(frets)[0] === bassPitch(chord)
        const score = (rootInBass ? 100 : 0) + played.length * 10 - played.reduce((a, b) => a + b, 0)
        if (score > bestScore) [best, bestScore] = [[...frets], score]
        return
      }
      for (const fret of [-1, 0, low, low + 1, low + 2, low + 3]) {
        frets[string] = fret
        visit(string + 1)
      }
    }
    visit(0)
    if (best) {
      const found: number[] = best
      const order = found
        .map((fret, string) => ({ fret, string }))
        .filter((n) => n.fret > 0)
        .sort((a, b) => a.fret - b.fret || a.string - b.string)
      const fingers = found.map((_, string) => order.findIndex((n) => n.string === string) + 1)
      return { frets: found, fingers, barres: [], exact: true }
    }
  }
  return null
}

const cache = new Map<string, Voicing>()

export function voicingFor(chord: Chord): Voicing {
  const name = chordName(chord)
  let voicing = cache.get(name)
  if (!voicing) {
    voicing =
      fromCommon(chord) ??
      fromMovable(chord) ??
      fromDatabase(chord) ??
      search(chord) ??
      // Only reachable for slash chords: show the chord without its bass note.
      { ...voicingFor({ ...chord, bass: null }), exact: false }
    cache.set(name, voicing)
  }
  return voicing
}

/** Compact notation such as "x32010". Frets of 10 and above are separated by dashes. */
export function fretString(frets: number[]): string {
  const text = frets.map((f) => (f < 0 ? 'x' : String(f)))
  return text.join(frets.some((f) => f >= 10) ? '-' : '')
}
