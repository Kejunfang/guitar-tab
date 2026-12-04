import { describe, expect, it } from 'vitest'
import { createSaver, type SaveState } from './saver'

function harness() {
  const written: string[] = []
  const states: SaveState['status'][] = []
  const gates: ((error?: Error) => void)[] = []
  const save = createSaver(
    'A',
    (value) =>
      new Promise<void>((resolve, reject) => {
        gates.push((error) => {
          if (error) return reject(error)
          written.push(value)
          resolve()
        })
      }),
    (state) => states.push(state.status),
  )
  const settle = () => new Promise((done) => setTimeout(done))
  const finish = async (error?: Error) => {
    await settle()
    gates.shift()!(error)
    await settle()
  }
  return { save, written, states, gates, finish, settle }
}

describe('saving', () => {
  it('writes a change and says so', async () => {
    const h = harness()
    h.save('B')
    await h.finish()
    expect(h.written).toEqual(['B'])
    expect(h.states.at(-1)).toBe('saved')
  })

  it('puts the old value back when a change is undone while its write is under way', async () => {
    const h = harness()
    h.save('B')
    await h.settle()
    const last = h.save('A')
    await h.finish()
    await h.finish()
    await last
    expect(h.written).toEqual(['B', 'A'])
  })

  it('skips versions that were replaced before their turn', async () => {
    const h = harness()
    h.save('B')
    await h.settle()
    h.save('C')
    h.save('D')
    await h.finish()
    await h.finish()
    expect(h.written).toEqual(['B', 'D'])
  })

  it('writes nothing when a change is undone before its turn', async () => {
    const h = harness()
    h.save('B')
    await h.save('A')
    expect(h.gates).toHaveLength(0)
    expect(h.states.at(-1)).toBe('saved')
  })

  it('reports a failure, and writes again afterwards even for the original value', async () => {
    const h = harness()
    h.save('B')
    await h.finish(new Error('disk full'))
    expect(h.states.at(-1)).toBe('error')
    h.save('A')
    await h.finish()
    expect(h.written).toEqual(['A'])
    expect(h.states.at(-1)).toBe('saved')
  })
})
