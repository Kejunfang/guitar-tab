/** Handed to the sheets while chords are being edited. */
export interface SheetEditor {
  /** Index of the chord being changed, or -1. */
  selected: number
  /** Where a new chord is about to be added, or null. */
  adding: number | null
  beats: number[]
  onSelect: (segment: number) => void
  onAdd: (time: number) => void
}

export const sameTime = (a: number, b: number) => Math.abs(a - b) < 0.005
