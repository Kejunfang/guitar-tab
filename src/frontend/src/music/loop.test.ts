import { describe, expect, it } from 'vitest'
import { isActive, setEnd, wrapTo } from './loop'

describe('loop', () => {
  it('wraps to A when playback crosses B', () => {
    const loop = { a: 10, b: 20 }
    expect(wrapTo(loop, 19.7, 19.9)).toBeNull()
    expect(wrapTo(loop, 19.9, 20.01)).toBe(10)
  })

  it('leaves a jump to a point after B alone', () => {
    const loop = { a: 10, b: 20 }
    expect(wrapTo(loop, 15, 21)).toBeNull() // clicked a chord just past B
    expect(wrapTo(loop, 21, 21.2)).toBeNull() // and playing on from there
    expect(wrapTo(loop, 60, 61)).toBeNull()
  })

  it('does not wrap before the first look at the time', () => {
    expect(wrapTo({ a: 10, b: 20 }, null, 20.5)).toBeNull()
  })

  it('does nothing until both ends are set, or when they are almost together', () => {
    expect(wrapTo({ a: 10, b: null }, 29.9, 30)).toBeNull()
    expect(isActive({ a: 10, b: 10.2 })).toBe(false)
  })

  it('keeps the loop forward when the ends are marked out of order', () => {
    expect(setEnd({ a: null, b: 30 }, 'a', 40)).toEqual({ a: 30, b: 40 })
    expect(setEnd({ a: 10, b: 30 }, 'b', 5)).toEqual({ a: 5, b: 10 })
  })
})
