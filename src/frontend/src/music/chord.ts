// Chords arrive from the backend as "root:quality/bass" at sounding pitch, e.g. "D:maj/3".

export const ROOT_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

const LETTERS = 'CDEFGAB'
const LETTER_PITCH = [0, 2, 4, 5, 7, 9, 11]

/** suffix: shown after the root. tones: semitones above the root. required: tones a fingering may not drop. */
export const QUALITIES = {
  maj: { suffix: '', tones: [0, 4, 7], required: [0, 4] },
  min: { suffix: 'm', tones: [0, 3, 7], required: [0, 3] },
  aug: { suffix: 'aug', tones: [0, 4, 8], required: [0, 4, 8] },
  dim: { suffix: 'dim', tones: [0, 3, 6], required: [0, 3, 6] },
  maj7: { suffix: 'maj7', tones: [0, 4, 7, 11], required: [0, 4, 11] },
  '7': { suffix: '7', tones: [0, 4, 7, 10], required: [0, 4, 10] },
  min7: { suffix: 'm7', tones: [0, 3, 7, 10], required: [0, 3, 10] },
  hdim7: { suffix: 'm7b5', tones: [0, 3, 6, 10], required: [0, 3, 6, 10] },
  dim7: { suffix: 'dim7', tones: [0, 3, 6, 9], required: [0, 3, 6, 9] },
  maj9: { suffix: 'maj9', tones: [0, 4, 7, 11, 2], required: [4, 11, 2] },
  '9': { suffix: '9', tones: [0, 4, 7, 10, 2], required: [4, 10, 2] },
  min9: { suffix: 'm9', tones: [0, 3, 7, 10, 2], required: [3, 10, 2] },
  '11': { suffix: '11', tones: [0, 4, 7, 10, 2, 5], required: [0, 10, 5] },
  '13': { suffix: '13', tones: [0, 4, 7, 10, 2, 5, 9], required: [4, 10, 9] },
  sus4: { suffix: 'sus4', tones: [0, 5, 7], required: [0, 5] },
  sus2: { suffix: 'sus2', tones: [0, 2, 7], required: [0, 2] },
  'sus4(b7)': { suffix: '7sus4', tones: [0, 5, 7, 10], required: [0, 5, 10] },
} satisfies Record<string, { suffix: string; tones: number[]; required: number[] }>

export type Quality = keyof typeof QUALITIES

/** Bass written as a scale degree: [semitones above the root, letters above the root]. */
export const BASS_DEGREES = {
  '2': [2, 1],
  b3: [3, 2],
  '3': [4, 2],
  '5': [7, 4],
  b7: [10, 6],
  '7': [11, 6],
} satisfies Record<string, [number, number]>

export type BassDegree = keyof typeof BASS_DEGREES

export interface Chord {
  /** Pitch class, 0 = C. */
  root: number
  quality: Quality
  bass: BassDegree | null
}

export const mod12 = (n: number) => ((n % 12) + 12) % 12

function pitchOfName(name: string): number {
  const base = LETTER_PITCH[LETTERS.indexOf(name[0])]
  return mod12(base + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0))
}

/** Returns null for "N" (no chord) and anything unreadable. */
export function parseLabel(label: string): Chord | null {
  const match = /^([A-G][#b]?)(?::([^/]+))?(?:\/(.+))?$/.exec(label)
  if (!match) return null
  const [, rootName, rawQuality = 'maj', rawBass] = match
  const quality: Quality =
    rawQuality in QUALITIES ? (rawQuality as Quality) : rawQuality.startsWith('min') ? 'min' : 'maj'
  const bass = rawBass && rawBass in BASS_DEGREES ? (rawBass as BassDegree) : null
  return { root: pitchOfName(rootName), quality, bass }
}

export const transpose = (chord: Chord, semitones: number): Chord => ({
  ...chord,
  root: mod12(chord.root + semitones),
})

export const bassPitch = (chord: Chord): number =>
  mod12(chord.root + (chord.bass ? BASS_DEGREES[chord.bass][0] : 0))

/** Spell the bass by its interval, so E/G# is not written E/Ab. */
export function bassName(chord: Chord): string {
  const pitch = bassPitch(chord)
  if (!chord.bass) return ROOT_NAMES[pitch]
  const letter = (LETTERS.indexOf(ROOT_NAMES[chord.root][0]) + BASS_DEGREES[chord.bass][1]) % 7
  const accidental = mod12(pitch - LETTER_PITCH[letter] + 6) - 6
  const spelled = { [-1]: 'b', 0: '', 1: '#' }[accidental]
  return spelled === undefined ? ROOT_NAMES[pitch] : LETTERS[letter] + spelled
}

export function chordName(chord: Chord): string {
  const name = ROOT_NAMES[chord.root] + QUALITIES[chord.quality].suffix
  return chord.bass ? `${name}/${bassName(chord)}` : name
}

/** The inverse of parseLabel. */
export function toLabel(chord: Chord | null): string {
  if (!chord) return 'N'
  return `${ROOT_NAMES[chord.root]}:${chord.quality}${chord.bass ? `/${chord.bass}` : ''}`
}

/** Other ways guitarists write the same suffix. */
const ALIASES: Record<string, Quality> = {
  min: 'min', '-': 'min', maj: 'maj', M7: 'maj7', 'Δ': 'maj7', min7: 'min7', '-7': 'min7', 'm7-5': 'hdim7',
  'ø': 'hdim7', 'ø7': 'hdim7', '°': 'dim', '°7': 'dim7', '+': 'aug', sus: 'sus4', M9: 'maj9', min9: 'min9',
}

/** Read a typed chord name such as "Am7", "F#m" or "D/F#". Returns null if it is not understood. */
export function parseName(text: string): Chord | null {
  const compact = text.replace(/\s/g, '').replace(/♯/g, '#').replace(/♭/g, 'b')
  const match = /^([A-Ga-g])([#b]?)([^/]*)(?:\/([A-Ga-g][#b]?))?$/.exec(compact)
  if (!match) return null
  const [, letter, accidental, suffix, bassText] = match
  const quality =
    (Object.keys(QUALITIES) as Quality[]).find((q) => QUALITIES[q].suffix === suffix) ?? ALIASES[suffix]
  if (!quality) return null
  const root = pitchOfName(letter.toUpperCase() + accidental)
  if (!bassText) return { root, quality, bass: null }
  const above = mod12(pitchOfName(bassText[0].toUpperCase() + bassText.slice(1)) - root)
  if (above === 0) return { root, quality, bass: null }
  const bass = (Object.keys(BASS_DEGREES) as BassDegree[]).find((d) => BASS_DEGREES[d][0] === above)
  return bass ? { root, quality, bass } : null
}

const SIMPLER: Partial<Record<Quality, Quality>> = {
  maj7: 'maj',
  maj9: 'maj',
  min7: 'min',
  min9: 'min',
  hdim7: 'dim',
  dim7: 'dim',
  '9': '7',
  '11': '7',
  '13': '7',
  'sus4(b7)': 'sus4',
}

export const simplify = (chord: Chord): Chord => ({
  root: chord.root,
  quality: SIMPLER[chord.quality] ?? chord.quality,
  bass: null,
})
