import { describe, expect, it } from 'vitest'
import { adoptRecognised, type History } from './useChordEdits'

const c = (label: string, start: number) => ({ start, end: start + 1, label })
const old = [c('C', 0), c('G', 1)]
const fresh = [c('Am', 0), c('F', 1)]

describe('adoptRecognised', () => {
  it('takes the new result when the user has not changed anything', () => {
    const h: History = { past: [], present: old, future: [] }
    expect(adoptRecognised(h, old, fresh).present).toEqual(fresh)
  })

  it('keeps the undo history when taking the new result', () => {
    const h: History = { past: [[c('D', 0)]], present: old, future: [] }
    expect(adoptRecognised(h, old, fresh).past).toEqual(h.past)
  })

  it('keeps chords the user edited', () => {
    const edited = [c('C', 0), c('Em', 1)]
    const h: History = { past: [old], present: edited, future: [] }
    expect(adoptRecognised(h, old, fresh)).toBe(h)
  })

  it('treats an edit undone back to the old result as unchanged', () => {
    const h: History = { past: [], present: [...old], future: [[c('Em', 1)]] }
    expect(adoptRecognised(h, old, fresh).present).toEqual(fresh)
  })
})
