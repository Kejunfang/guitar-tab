import { describe, expect, it } from 'vitest'
import { createShifter } from './offset'

function harness() {
  const written: number[] = []
  const shown: (number | null)[] = []
  const errors: string[] = []
  const gates: ((error?: Error) => void)[] = []
  const shift = createShifter(
    (value) =>
      new Promise<void>((resolve, reject) => {
        gates.push((error) => {
          if (error) return reject(error)
          written.push(value)
          resolve()
        })
      }),
    (pending, error) => {
      shown.push(pending)
      if (error) errors.push(error)
    },
  )
  const settle = () => new Promise((done) => setTimeout(done))
  const finish = async (error?: Error) => {
    await settle()
    gates.shift()!(error)
    await settle()
  }
  return { shift, written, shown, errors, gates, finish, settle }
}

describe('shifting the lyrics', () => {
  it('counts every click made before the first save returns', async () => {
    const h = harness()
    h.shift(0, 0.5)
    await h.settle()
    // The first save is on its way; the stored offset still reads 0.
    h.shift(0, 0.5)
    h.shift(0, 0.5)
    expect(h.shown.at(-1)).toBe(1.5)
    await h.finish()
    await h.finish()
    expect(h.written).toEqual([0.5, 1.5])
    expect(h.gates).toHaveLength(0)
    expect(h.shown.at(-1)).toBeNull()
  })

  it('starts from the stored value again once everything is saved', async () => {
    const h = harness()
    h.shift(0, 0.5)
    await h.finish()
    // New lyrics arrived meanwhile and reset the offset.
    h.shift(0, 0.5)
    await h.finish()
    expect(h.written).toEqual([0.5, 0.5])
  })

  it('stops at one minute either way', async () => {
    const h = harness()
    h.shift(60, 0.5)
    h.shift(-60, -0.5)
    await h.settle()
    expect(h.shown).toEqual([])
    expect(h.gates).toHaveLength(0)
    h.shift(59.8, 0.5)
    await h.finish()
    expect(h.written).toEqual([60])
  })

  it('reports a failure and goes back to the stored value', async () => {
    const h = harness()
    h.shift(0, 0.5)
    await h.finish(new Error('offline'))
    expect(h.errors).toEqual(['offline'])
    expect(h.shown.at(-1)).toBeNull()
    h.shift(0, -0.5)
    await h.finish()
    expect(h.written).toEqual([-0.5])
  })
})
