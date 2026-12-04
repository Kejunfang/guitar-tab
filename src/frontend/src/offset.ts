import { createSaver } from './saver'

/** The service accepts a lyric shift of at most a minute either way. */
export const OFFSET_LIMIT = 60

/**
 * Makes quick clicks on the shift buttons add up: each builds on the click before, not on what has
 * been saved, and the writes run one at a time. `report` gets the value still being saved, or null.
 */
export function createShifter(
  write: (offset: number) => Promise<void>,
  report: (pending: number | null, error?: string) => void,
) {
  let save: ((offset: number) => Promise<void>) | null = null
  let target = 0
  return (stored: number, by: number): void => {
    const from = save ? target : stored
    const next = Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, Math.round((from + by) * 10) / 10))
    if (next === from) return
    save ??= createSaver(stored, write, (state) => {
      if (state.status !== 'saved' && state.status !== 'error') return
      // Settled: the next click starts from the stored value, which new lyrics may have reset.
      save = null
      report(null, state.status === 'error' ? state.message : undefined)
    })
    target = next
    report(next)
    save(next)
  }
}
