import { describe, expect, it } from 'vitest'
import { QUALITIES, ROOT_NAMES, chordName, parseLabel, parseName, simplify, toLabel, transpose, type Chord, type Quality, BASS_DEGREES, type BassDegree } from './chord'
import { insertChord, moveChord, removeChord, setChord, slotTime, stepBeat } from './edit'
import { difficulty, planKeyChange, rankCapos, tuneDownTip, type Timed, type TimedAt } from './capo'
import { buildBars, buildLyricSheet, floatingChords, indexAt, latestAt, toSegments, shiftLines, type Block, type Line, type PlacedToken } from './layout'
import { fits, fretString, voicingFor } from './voicing'

const chord = (label: string) => parseLabel(label)!
const name = (label: string) => chordName(chord(label))
const timed = (...labels: string[]): Timed[] => labels.map((label) => ({ chord: chord(label), seconds: 2 }))

/** Every chord the recognition model can output (lv-chordia "submission" vocabulary). */
const ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const VOCABULARY = [
  'min/b7', 'min/2', 'maj/b7', 'maj/2', 'sus4(b7)', 'sus2', 'sus4', '13', '11', 'min9', '9', 'maj9', 'dim7',
  'hdim7', 'min7', '7', 'maj7', 'min/5', 'min/b3', 'maj/5', 'maj/3', 'dim', 'aug', 'min', 'maj',
]

describe('chord', () => {
  it('names chords the way guitarists write them', () => {
    expect(name('C:maj')).toBe('C')
    expect(name('A:min7')).toBe('Am7')
    expect(name('F#:hdim7')).toBe('F#m7b5')
    expect(name('G:sus4(b7)')).toBe('G7sus4')
  })

  it('spells slash bass notes by interval', () => {
    expect(name('D:maj/3')).toBe('D/F#')
    expect(name('E:maj/3')).toBe('E/G#')
    expect(name('Ab:maj/5')).toBe('Ab/Eb')
    expect(name('C:maj/b7')).toBe('C/Bb')
    expect(name('G:maj/3')).toBe('G/B')
  })

  it('treats N and junk as no chord', () => {
    expect(parseLabel('N')).toBeNull()
    expect(parseLabel('X')).toBeNull()
  })

  it('transposes root and bass together', () => {
    expect(chordName(transpose(chord('D:maj/3'), -2))).toBe('C/E')
    expect(chordName(transpose(chord('C:maj'), -1))).toBe('B')
  })

  it('simplifies to basic shapes', () => {
    expect(chordName(simplify(chord('D:maj7/3')))).toBe('D')
    expect(chordName(simplify(chord('A:min9')))).toBe('Am')
    expect(chordName(simplify(chord('G:13')))).toBe('G7')
  })
})

describe('voicing', () => {
  const every: Chord[] = ROOTS.flatMap((root) => VOCABULARY.map((q) => {
    const [quality, bass] = q.split('/')
    return chord(bass ? `${root}:${quality}/${bass}` : `${root}:${quality}`)
  }))

  it('covers the whole model vocabulary with correct notes', () => {
    expect(every.every((c) => c.quality in QUALITIES && (!c.bass || c.bass in BASS_DEGREES))).toBe(true)
    const wrong = every.filter((c) => {
      const voicing = voicingFor(c)
      return !fits(voicing.frets, voicing.exact ? c : { ...c, bass: null })
    })
    expect(wrong.map(chordName)).toEqual([])
  })

  it('gives an exact fingering for every chord', () => {
    expect(every.filter((c) => !voicingFor(c).exact).map(chordName)).toEqual([])
  })

  it('stays playable: at most a four fret span', () => {
    const stretched = every.filter((c) => {
      const fretted = voicingFor(c).frets.filter((f) => f > 0)
      return Math.max(...fretted) - Math.min(...fretted) > 3
    })
    expect(stretched.map((c) => `${chordName(c)} ${fretString(voicingFor(c).frets)}`)).toEqual([])
  })

  it('uses the familiar open shapes', () => {
    const shape = (label: string) => fretString(voicingFor(chord(label)).frets)
    expect(shape('C:maj')).toBe('x32010')
    expect(shape('A:min')).toBe('x02210')
    expect(shape('G:maj')).toBe('320003')
    expect(shape('D:maj/3')).toBe('2x0232')
  })

  it('uses standard barre shapes near the nut', () => {
    const shapes = ['B:min', 'F#:min', 'C#:min', 'G#:min', 'B:maj', 'Bb:maj', 'C:min', 'Eb:maj', 'B:min7', 'F#:min7']
      .map((label) => fretString(voicingFor(chord(label)).frets))
    expect(shapes).toEqual(['x24432', '244222', 'x46654', '466444', 'x24442', 'x13331', 'x35543', 'x68886', 'x24232', '242222'])
  })

  it('uses open sevenths', () => {
    const shapes = ['D:min7', 'E:min7', 'C:maj7'].map((label) => fretString(voicingFor(chord(label)).frets))
    expect(shapes).toEqual(['xx0211', '020000', 'x32000'])
  })

  it('has a fingering that matches every hand-written shape', () => {
    const labels = [
      'C:maj', 'F:maj', 'F:maj7', 'B:7', 'C:maj/3', 'E:min/b7', 'A:maj/3', 'G:maj/2',
      'A:7', 'E:7', 'D:7', 'G:7', 'C:7', 'A:min7', 'E:min7', 'D:min7', 'C:maj7', 'D:maj7', 'A:maj7', 'E:maj7',
      'G:maj7', 'A:sus4', 'D:sus4', 'E:sus4', 'A:sus2', 'D:sus2', 'A:sus4(b7)', 'D:sus4(b7)', 'E:sus4(b7)', 'C:9', 'B:9',
    ]
    for (const label of labels) {
      const c = chord(label)
      expect(fits(voicingFor(c).frets, c), label).toBe(true)
    }
  })

  it('types stay in step with the data', () => {
    const qualities: Quality[] = Object.keys(QUALITIES) as Quality[]
    const degrees: BassDegree[] = Object.keys(BASS_DEGREES) as BassDegree[]
    expect(qualities.length).toBe(17)
    expect(degrees.length).toBe(6)
  })
})

describe('typed chords', () => {
  it('reads every chord it can write', () => {
    for (const root of ROOT_NAMES.keys()) {
      for (const quality of Object.keys(QUALITIES) as Quality[]) {
        for (const bass of [null, ...(Object.keys(BASS_DEGREES) as BassDegree[])]) {
          const original: Chord = { root, quality, bass }
          expect(parseName(chordName(original)), chordName(original)).toEqual(original)
          expect(parseLabel(toLabel(original))).toEqual(original)
        }
      }
    }
  })

  it('accepts the ways people type', () => {
    const read = (text: string) => chordName(parseName(text)!)
    expect(read(' am7 ')).toBe('Am7')
    expect(read('bb')).toBe('Bb')
    expect(read('Gb')).toBe('F#')
    expect(read('F♯m')).toBe('F#m')
    expect(read('Cmin7')).toBe('Cm7')
    expect(read('Dsus')).toBe('Dsus4')
    expect(read('d/f#')).toBe('D/F#')
    expect(read('C/B')).toBe('C/B')
    expect(read('Am/A')).toBe('Am')
  })

  it('refuses what it does not understand', () => {
    for (const text of ['', 'H', 'Cfoo', 'C/C#', 'Am7/', '123']) expect(parseName(text), text).toBeNull()
  })

  it('writes silence as N', () => {
    expect(toLabel(null)).toBe('N')
  })

  it('has a correct fingering for the added bass note', () => {
    for (const root of ROOT_NAMES) {
      for (const quality of ['maj', 'min']) {
        const c = chord(`${root}:${quality}/7`)
        const voicing = voicingFor(c)
        expect(fits(voicing.frets, voicing.exact ? c : { ...c, bass: null }), chordName(c)).toBe(true)
      }
    }
  })
})

describe('editing', () => {
  const track = [
    { start: 0, end: 2, label: 'C:maj' },
    { start: 2, end: 4, label: 'G:maj' },
    { start: 4, end: 6, label: 'A:min' },
  ]
  const rows = (chords: { start: number; end: number; label: string }[]) => chords.map((c) => [c.start, c.end, c.label])
  const touching = (chords: { start: number; end: number }[]) =>
    chords.every((c, i) => c.end > c.start && (i === 0 || c.start === chords[i - 1].end))

  it('changes a chord without touching the original', () => {
    expect(setChord(track, 1, 'F:maj').chords[1].label).toBe('F:maj')
    expect(track[1].label).toBe('G:maj')
  })

  it('removes a chord by letting the previous one ring on', () => {
    expect(rows(removeChord(track, 1))).toEqual([[0, 4, 'C:maj'], [4, 6, 'A:min']])
    expect(removeChord(track, 0)[0].label).toBe('N')
  })

  it('inserts a chord inside another', () => {
    const { chords, at } = insertChord(track, 3, 'F:maj', 6)
    expect(rows(chords)).toEqual([[0, 2, 'C:maj'], [2, 3, 'G:maj'], [3, 4, 'F:maj'], [4, 6, 'A:min']])
    expect(at).toBe(3)
  })

  it('replaces rather than stacking two chords at one moment', () => {
    expect(rows(insertChord(track, 2.01, 'F:maj', 6).chords)).toEqual([[0, 2, 'C:maj'], [2, 4, 'F:maj'], [4, 6, 'A:min']])
  })

  it('keeps a repeated chord the user adds', () => {
    const { chords } = insertChord(track, 1, 'C:maj', 6)
    expect(toSegments(chords, false)).toHaveLength(4)
  })

  it('inserts before, after, and into an empty track', () => {
    const late = [{ start: 2, end: 4, label: 'G:maj' }]
    expect(rows(insertChord(late, 1, 'C:maj', 8).chords)).toEqual([[1, 2, 'C:maj'], [2, 4, 'G:maj']])
    expect(rows(insertChord(late, 6, 'C:maj', 8).chords)).toEqual([[2, 6, 'G:maj'], [6, 8, 'C:maj']])
    expect(rows(insertChord([], 1, 'C:maj', 8).chords)).toEqual([[1, 8, 'C:maj']])
    expect(touching(insertChord(track, 99, 'F:maj', 6).chords)).toBe(true)
  })

  it('moves a chord and its neighbour together', () => {
    expect(rows(moveChord(track, 1, 2.5).chords)).toEqual([[0, 2.5, 'C:maj'], [2.5, 4, 'G:maj'], [4, 6, 'A:min']])
  })

  it('never moves a chord past its neighbours', () => {
    const early = moveChord(track, 1, -10)
    const late = moveChord(track, 1, 10)
    expect(touching(early.chords) && touching(late.chords)).toBe(true)
    expect(early.at).toBeCloseTo(0.05)
    expect(late.at).toBeCloseTo(3.95)
  })

  it('leaves silence when the first chord moves later', () => {
    expect(rows(moveChord(track, 0, 1).chords).slice(0, 2)).toEqual([[0, 1, 'N'], [1, 2, 'C:maj']])
  })

  it('finds neighbouring beats and bar slots', () => {
    expect(stepBeat([0, 0.5, 1], 0.5, 1)).toBe(1)
    expect(stepBeat([0, 0.5, 1], 0.5, -1)).toBe(0)
    expect(stepBeat([0, 0.5, 1], 1, 1)).toBeNull()
    const bar = { start: 0, end: 2, beats: 4 }
    expect(slotTime(bar, 2, [0, 0.52, 1.03, 1.5])).toBe(1.03)
    expect(slotTime(bar, 2, [])).toBe(1)
  })
})

describe('capo', () => {
  it('suggests capo 4 for B, F#, G#m, E', () => {
    const best = rankCapos(timed('B:maj', 'F#:maj', 'G#:min', 'E:maj'))[0]
    expect(best).toMatchObject({ capo: 4, easyShare: 1, hard: [] })
  })

  it('leaves an easy song without a capo, even with one F', () => {
    expect(rankCapos(timed('C:maj', 'G:maj', 'A:min', 'F:maj'))[0].capo).toBe(0)
  })

  it('reports the shapes that remain hard', () => {
    const none = rankCapos(timed('C:maj', 'F:maj')).find((o) => o.capo === 0)!
    expect(none.hard).toEqual(['F'])
    expect(none.easyShare).toBe(0.5)
  })

  it('weighs chords by how long they last', () => {
    const mostlyHard: Timed[] = [{ chord: chord('Bb:maj'), seconds: 60 }, { chord: chord('C:maj'), seconds: 1 }]
    expect(rankCapos(mostlyHard)[0].capo).toBe(1)
  })

  it('suggests tuning down when no capo helps', () => {
    // Open-position chords played with the whole guitar a half step down.
    const song = timed('Eb:maj', 'Ab:maj', 'C#:maj', 'F#:maj', 'B:maj', 'G#:min', 'Eb:min', 'C#:min')
    expect(tuneDownTip(song)).toEqual({ semitones: 1, easyShare: 1 })
    expect(tuneDownTip(timed('C:maj', 'G:maj'))).toBeNull()
  })

  it('handles a song with no chords', () => {
    expect(rankCapos([])[0].capo).toBe(0)
  })

  it('rates barre chords harder than open ones', () => {
    expect(difficulty(chord('C#:maj'))).toBeGreaterThan(difficulty(chord('C:maj')))
  })
})

describe('layout', () => {
  const beats = Array.from({ length: 16 }, (_, i) => i * 0.5)
  const downbeats = [0, 2, 4, 6]
  const raw = [
    { start: 0, end: 2, label: 'C:maj' },
    { start: 2, end: 3, label: 'G:maj' },
    { start: 3, end: 6, label: 'A:min' },
    { start: 6, end: 8, label: 'N' },
  ]

  it('places each change on its beat and marks held chords', () => {
    const bars = buildBars(toSegments(raw, false), beats, downbeats, 8)
    expect(bars.map((b) => b.cells)).toEqual([
      [{ segment: 0, beat: 0, held: false }],
      [{ segment: 1, beat: 0, held: false }, { segment: 2, beat: 2, held: false }],
      [{ segment: 2, beat: 0, held: true }],
    ])
    expect(bars.every((b) => b.beats === 4)).toBe(true)
  })

  it('adds bars before the first downbeat so an intro is not lost', () => {
    const bars = buildBars(toSegments([{ start: 0, end: 8, label: 'C:maj' }], false), beats, [4, 6], 8)
    expect(bars.map((b) => b.start)).toEqual([0, 2, 4, 6])
  })

  it('splits long stretches without downbeats', () => {
    const bars = buildBars(toSegments([{ start: 0, end: 12, label: 'C:maj' }], false), [], [0, 2, 4, 10], 12)
    expect(bars.map((b) => b.start)).toEqual([0, 2, 4, 6, 8, 10])
  })

  it('keeps an even grid when beat tracking doubles the tempo for a while', () => {
    // 4/4 at 2 s per bar; between 6 s and 10 s the tracker reports eighth notes and extra downbeats.
    const normal = (from: number, to: number) => Array.from({ length: (to - from) * 2 }, (_, i) => from + i * 0.5)
    const fast = Array.from({ length: 16 }, (_, i) => 6 + i * 0.25)
    const noisy = [...normal(0, 6), ...fast, ...normal(10, 16)]
    const bars = buildBars(
      toSegments([{ start: 0, end: 16, label: 'C:maj' }], false),
      noisy, [0, 2, 4, 6, 7, 7.5, 9, 10, 12, 14], 16,
    )
    expect(bars.map((b) => b.start)).toEqual([0, 2, 4, 6, 8, 10, 12, 14])
    expect(bars.map((b) => b.beats)).toEqual([4, 4, 4, 4, 4, 4, 4, 4])
  })

  it('keeps a genuine short bar', () => {
    const beats = Array.from({ length: 20 }, (_, i) => i * 0.5)
    const bars = buildBars(toSegments([{ start: 0, end: 10, label: 'C:maj' }], false), beats, [0, 2, 4, 5, 7], 10)
    expect(bars.map((b) => b.beats).slice(0, 4)).toEqual([4, 4, 2, 4])
  })

  it('still draws bars when no beats were found', () => {
    expect(buildBars(toSegments(raw, false), [], [], 8).length).toBe(3)
  })

  it('merges chords that read the same once simplified', () => {
    const segments = toSegments([
      { start: 0, end: 1, label: 'C:maj7' },
      { start: 1, end: 2, label: 'C:maj' },
    ], true)
    expect(segments).toHaveLength(1)
    expect(segments[0].end).toBe(2)
  })

  it('finds what is playing', () => {
    const segments = toSegments(raw, false)
    expect(indexAt(segments, 0)).toBe(0)
    expect(indexAt(segments, 3)).toBe(2)
    expect(indexAt(segments, 99)).toBe(-1)
  })
})

describe('key change', () => {
  const play = (rounds: [labels: string[], times: number][]): TimedAt[] => {
    let start = 0
    return rounds.flatMap(([labels, times]) =>
      Array.from({ length: times }, () => labels).flat().map((label) => {
        const item = { chord: chord(label), start, seconds: 3 }
        start += 3
        return item
      }))
  }
  const verse = ['A:min', 'F:maj', 'G:maj', 'C:maj']
  const raised = ['Bb:min', 'F#:maj', 'Ab:maj', 'C#:maj']

  it('moves the capo up a fret when the last chorus goes up a semitone', () => {
    const plan = planKeyChange(play([[verse, 12], [raised, 5]]))
    expect(plan).toMatchObject({ at: 144, before: 0, after: 1 })
    expect(plan!.easyShare).toBeGreaterThan(0.7)
  })

  it('handles a whole tone and a song that already needs a capo', () => {
    const plan = planKeyChange(play([[['C:maj', 'G:maj', 'A:min', 'E:min'].map((l) => l), 10], [['D:maj', 'A:maj', 'B:min', 'F#:min'], 5]]))
    expect(plan).toMatchObject({ before: 0, after: 2 })
    const high = planKeyChange(play([[['Ab:maj', 'Eb:maj', 'F:min', 'C#:maj'], 10], [['A:maj', 'E:maj', 'F#:min', 'D:maj'], 5]]))
    expect(high!.after - high!.before).toBe(1)
  })

  it('stays quiet when the key never changes', () => {
    expect(planKeyChange(play([[verse, 20]]))).toBeNull()
    expect(planKeyChange(play([[['B:maj', 'F#:maj', 'G#:min', 'E:maj'], 20]]))).toBeNull()
    expect(planKeyChange([])).toBeNull()
  })

  it('ignores a change too short to be worth it', () => {
    expect(planKeyChange(play([[verse, 15], [raised.slice(0, 2), 1]]))).toBeNull()
  })
})

describe('lyric sheet', () => {
  const beats = Array.from({ length: 80 }, (_, i) => i * 0.5)
  const downbeats = beats.filter((_, i) => i % 4 === 0)
  const raw = (...changes: [number, string][]) =>
    changes.map(([start, label], i) => ({ start, end: changes[i + 1]?.[0] ?? 40, label }))
  const line = (start: number, ...words: string[]): Line => ({
    start,
    end: start + words.length,
    approximate: false,
    tokens: words.map((text, i) => ({ text, start: start + i, end: start + i + 1 })),
  })
  const sheet = (changes: [number, string][], lines: Line[]) => {
    const segments = toSegments(raw(...changes), false)
    return buildLyricSheet(segments, lines, buildBars(segments, beats, downbeats, 40))
  }
  const onLine = (block: Block) =>
    block.kind === 'line' ? { tokens: block.tokens.map((t) => t.chords), held: block.tokens[0].held, tail: block.tail } : null

  it('puts each change above the word being sung', () => {
    const [first] = sheet([[10, 'C:maj'], [12.1, 'G:maj']], [line(10, 'a', 'b', 'c', 'd')]).filter((b) => b.kind === 'line')
    expect(onLine(first)).toEqual({ tokens: [[0], [], [1], []], held: null, tail: [] })
  })

  it('gives a chord that arrives just early to the word it leads into', () => {
    const [first] = sheet([[10, 'C:maj'], [11.85, 'G:maj']], [line(10, 'a', 'b', 'c')]).filter((b) => b.kind === 'line')
    expect(onLine(first)!.tokens).toEqual([[0], [], [1]])
  })

  it('reminds of a chord still ringing at the start of a line', () => {
    const blocks = sheet([[10, 'C:maj']], [line(10, 'a', 'b'), line(13, 'c', 'd')]).filter((b) => b.kind === 'line')
    expect(onLine(blocks[1])).toEqual({ tokens: [[], []], held: 0, tail: [] })
  })

  it('keeps a change in a short pause with the nearer line', () => {
    const blocks = sheet([[10, 'C:maj'], [12.3, 'F:maj'], [13.5, 'G:maj']], [line(10, 'a', 'b'), line(14.2, 'c')])
      .filter((b) => b.kind === 'line')
    expect(onLine(blocks[0])!.tail).toEqual([1])
    expect(onLine(blocks[1])!.tokens).toEqual([[2]])
  })

  it('shows intro, interlude and outro as bars', () => {
    const blocks = sheet(
      [[0, 'C:maj'], [4, 'G:maj'], [10, 'A:min'], [16, 'F:maj'], [26, 'C:maj'], [34, 'G:maj']],
      [line(10, 'a', 'b'), line(26, 'c', 'd')],
    )
    expect(blocks.map((b) => (b.kind === 'bars' ? b.label : 'line'))).toEqual(['前奏', 'line', '间奏', 'line', '尾奏'])
  })

  it('shows every change exactly once', () => {
    const changes: [number, string][] = Array.from({ length: 26 }, (_, i) => [i * 1.5, i % 2 ? 'G:maj' : 'C:maj'])
    const blocks = sheet(changes, [line(7.3, 'a', 'b', 'c'), line(11, 'd'), line(24.2, 'e', 'f'), line(27, 'g')])
    const seen = blocks.flatMap((b) =>
      b.kind === 'line'
        ? [...b.tokens.flatMap((t) => t.chords), ...b.tail]
        : b.bars.flatMap((bar) => bar.cells.filter((c) => !c.held).map((c) => c.segment)))
    expect([...seen].sort((a, b) => a - b)).toEqual(changes.map((_, i) => i))
  })

  /** Segment indexes in the order the sheet shows them, ignoring reminders of held chords. */
  const shownChords = (blocks: Block[]) => blocks.flatMap((b) =>
    b.kind === 'line'
      ? [...b.tokens.flatMap((t) => t.chords), ...b.tail]
      : b.bars.flatMap((bar) => bar.cells.filter((c) => !c.held).map((c) => c.segment)))

  it('keeps an interlude chord that shares a beat with one leading into the next line', () => {
    const blocks = sheet([[10, 'C:maj'], [19.4, 'G:maj'], [19.6, 'F:maj']], [line(10, 'a', 'b'), line(20, 'c', 'd')])
    expect(shownChords(blocks)).toEqual([0, 1, 2])
  })

  it('shows two interlude chords that fall on one beat', () => {
    const blocks = sheet([[10, 'C:maj'], [15.9, 'G:maj'], [16.1, 'F:maj']], [line(10, 'a', 'b'), line(24, 'c')])
    expect(shownChords(blocks)).toEqual([0, 1, 2])
    for (const block of blocks) {
      if (block.kind !== 'bars') continue
      for (const bar of block.bars) {
        const slots = bar.cells.map((c) => c.beat)
        expect(slots).toEqual([...new Set(slots)].sort((a, b) => a - b))
        expect(slots.every((beat) => beat >= 0 && beat < bar.beats)).toBe(true)
      }
    }
  })

  it('keeps a chord that starts at the very end of an interlude', () => {
    const blocks = sheet([[10, 'C:maj'], [21.78, 'G:maj']], [line(10, 'a', 'b'), line(22.3, 'c', 'd')])
    expect(shownChords(blocks)).toEqual([0, 1])
  })

  it('never loses a change, wherever it falls', () => {
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let run = 0; run < 500; run++) {
      let at = 0
      const changes: [number, string][] = []
      while (at < 39) {
        changes.push([at, changes.length % 2 ? 'G:maj' : 'C:maj'])
        at += 0.1 + random() * (random() < 0.5 ? 0.6 : 5)
      }
      const first = 2 + random() * 10
      const second = first + 2 + random() * 14
      const lines = [line(first, 'a', 'b'), line(second, 'c', 'd')]
      const seen = new Set(shownChords(sheet(changes, lines)))
      expect({ run, missing: changes.map((_, i) => i).filter((i) => !seen.has(i)) }).toEqual({ run, missing: [] })
    }
  })

  it('lets a wide chord hang over the following characters unless another chord is there', () => {
    const token = (text: string, chords: number[] = []): PlacedToken => ({ text, start: 0, end: 1, chords, held: null })
    const names = ['C/G', 'Am']
    const apart = [token('好', [0]), token('き'), token('だ', [1]), token('よ')]
    expect(floatingChords(apart, names)).toEqual([true, false, true, false])
    const close = [token('好', [0]), token('き', [1])]
    expect(floatingChords(close, names)).toEqual([false, true])
  })

  it('puts a chord on exactly the word it starts with, even among fast syllables', () => {
    const fast: Line = {
      start: 10, end: 10.6, approximate: false,
      tokens: [0, 1, 2, 3, 4, 5].map((i) => ({ text: 'あ', start: 10 + i * 0.1, end: 10.1 + i * 0.1 })),
    }
    const [first] = sheet([[fast.tokens[1].start, 'C:maj']], [fast]).filter((b) => b.kind === 'line')
    expect(onLine(first)!.tokens.map((c) => c.length)).toEqual([0, 1, 0, 0, 0, 0])
  })

  it('gives words with the same time their own positions', () => {
    const [line] = shiftLines([{
      start: 1, end: 3, approximate: false,
      tokens: [{ text: 'a', start: 1, end: 1 }, { text: 'b', start: 1, end: 2 }, { text: 'c', start: 2, end: 3 }],
    }], 0.5)
    expect(line.tokens.map((t) => t.start)).toEqual([1.5, 1.51, 2.5])
    expect(line.start).toBe(1.5)
  })

  it('keeps empty interludes while editing', () => {
    const segments = toSegments([{ start: 0, end: 40, label: 'N' }], false)
    const bars = buildBars(segments, beats, downbeats, 40, true)
    expect(bars).toHaveLength(20)
    expect(buildLyricSheet(segments, [line(20, 'a')], bars).map((b) => b.kind)).toEqual(['line'])
    expect(buildLyricSheet(segments, [line(20, 'a')], bars, true).map((b) => b.kind)).toEqual(['bars', 'line', 'bars'])
  })

  it('is empty without lyrics', () => {
    expect(sheet([[0, 'C:maj']], [])).toEqual([])
  })

  it('finds the latest started item', () => {
    expect(latestAt([{ start: 1 }, { start: 3 }], 0)).toBe(-1)
    expect(latestAt([{ start: 1 }, { start: 3 }], 9)).toBe(1)
  })
})
