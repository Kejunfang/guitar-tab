export type SaveState = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string }

/**
 * Keeps the stored copy equal to the newest value. Writes run one at a time, so an older version can
 * never land after a newer one, and values already superseded are skipped.
 */
export function createSaver<T>(initial: T, write: (value: T) => Promise<void>, report: (state: SaveState) => void) {
  let stored = initial
  let latest = initial
  // False after a failed write: the stored copy is then unknown and must be written again.
  let known = true
  let queue = Promise.resolve()
  return (value: T): Promise<void> => {
    latest = value
    report({ status: 'saving' })
    queue = queue.then(async () => {
      if (latest !== value) return
      try {
        if (!known || value !== stored) await write(value)
        stored = value
        known = true
        if (latest === value) report({ status: 'saved' })
      } catch (failure) {
        known = false
        if (latest === value) report({ status: 'error', message: (failure as Error).message })
      }
    })
    return queue
  }
}
