import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { restoreChords, saveChords, type SongStatus } from '../api'
import type { RawChord } from '../music/layout'
import { createSaver, type SaveState } from '../saver'

export interface History {
  past: RawChord[][]
  present: RawChord[]
  future: RawChord[][]
}

/** After a new recognition: unchanged chords take the new result, chords the user edited stay. */
export function adoptRecognised(h: History, old: RawChord[], recognised: RawChord[]): History {
  return JSON.stringify(h.present) === JSON.stringify(old) ? { ...h, present: recognised } : h
}

/** The chords being shown, with undo, redo and automatic saving of manual changes. */
export function useChordEdits(
  id: string, recognised: RawChord[], edited: RawChord[] | null, onSaved: (song: SongStatus) => void,
  version: unknown = null,
) {
  // The page's own copy wins from here on: polling must not overwrite changes being made.
  const [original, setOriginal] = useState(recognised)
  const originalRef = useRef(original)
  originalRef.current = original
  const [history, setHistory] = useState<History>(() => ({ past: [], present: edited ?? recognised, future: [] }))
  const [save, setSave] = useState<SaveState>({ status: 'idle' })
  const chords = history.present
  const changed = useMemo(() => JSON.stringify(chords) !== JSON.stringify(original), [chords, original])

  const [persist] = useState(() =>
    createSaver(
      history.present,
      async (next: RawChord[]) => {
        const same = JSON.stringify(next) === JSON.stringify(originalRef.current)
        onSaved(same ? await restoreChords(id) : await saveChords(id, next))
      },
      setSave,
    ))
  // A finished re-recognition replaces the recognised chords; chords the user changed stay as they are.
  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    const old = originalRef.current
    setOriginal(recognised)
    setHistory((h) => adoptRecognised(h, old, recognised))
  }, [version])
  const initial = useRef(chords)
  const touched = useRef(false)
  useEffect(() => {
    if (!touched.current && chords === initial.current) return
    touched.current = true
    persist(chords)
  }, [chords])

  // Warn before closing the page while a change has not reached the disk.
  const unsaved = save.status === 'saving' || save.status === 'error'
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  const apply = useCallback((next: RawChord[]) => {
    setHistory((h) => ({ past: [...h.past.slice(-199), h.present], present: next, future: [] }))
  }, [])
  const undo = useCallback(() => {
    setHistory((h) =>
      h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h)
  }, [])
  const redo = useCallback(() => {
    setHistory((h) =>
      h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h)
  }, [])

  return {
    chords,
    changed,
    save,
    unsaved,
    apply,
    undo,
    redo,
    reset: () => apply(original),
    retry: () => void persist(chords),
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
  }
}
