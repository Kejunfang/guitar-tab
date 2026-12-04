/** A practice loop between two points of the song. */
export interface Loop {
  a: number | null
  b: number | null
}

/** A loop shorter than this is a slip of the finger, not something to practise. */
export const MIN_LOOP = 0.5
/** Playback moving further than this between two looks is a jump the listener made, not playing on. */
const STEP = 1

export const SPEEDS = [0.5, 0.6, 0.7, 0.8, 0.9, 1] as const

export const isActive = (loop: Loop): loop is { a: number; b: number } =>
  loop.a !== null && loop.b !== null && loop.b - loop.a >= MIN_LOOP

/** Set one end at "time". Setting an end beyond the other swaps them, so a loop is always forward. */
export function setEnd(loop: Loop, end: 'a' | 'b', time: number): Loop {
  const next = { ...loop, [end]: time }
  if (next.a !== null && next.b !== null && next.a > next.b) return { a: next.b, b: next.a }
  return next
}

/**
 * Where playback should jump to, or null to carry on. Only playing across B counts: a jump
 * from elsewhere to a point at or after B (a click on a later chord) is left alone.
 */
export function wrapTo(loop: Loop, before: number | null, time: number): number | null {
  if (!isActive(loop) || before === null) return null
  return before < loop.b && time >= loop.b && time - before <= STEP ? loop.a : null
}
