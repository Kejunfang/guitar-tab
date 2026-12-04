import { useEffect, useRef, useState, type RefObject } from 'react'

/** How far down the window the playing line is held, as a share of the window's height. */
const ANCHOR = 0.35
/** Scrolling by hand pauses following for this long. */
const REST_MS = 4000

const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']
/** Parts of the page with their own scrolling, which say nothing about where the sheet should be. */
const OWN_SCROLL = '.panel, .candidates, .lines, textarea, select, audio'
/** Fallback end of a smooth scroll for browsers without `scrollend`; the event ends it earlier. */
const GLIDE_MS = 3000

/**
 * Scroll the window as playback moves, so the sheet can be read without touching it.
 * "position" changes whenever the playing line or bar does.
 */
export function useFollow(active: RefObject<HTMLElement | null>, position: string | number, follow: boolean) {
  const resting = useRef(false)
  /** Until when scroll events are our own gliding rather than the reader dragging the scroll bar. */
  const gliding = useRef(0)
  /** Bumped when a rest ends, so the page returns to the playing line at once. */
  const [rests, setRests] = useState(0)

  useEffect(() => {
    if (!follow) return
    let timer = 0
    const wake = () => {
      window.clearTimeout(timer)
      resting.current = false
    }
    const byHand = (e: Event) => {
      if (e.target instanceof Element && e.target.closest(OWN_SCROLL)) return
      if (e instanceof KeyboardEvent && !SCROLL_KEYS.includes(e.key)) return
      if (e.type === 'scroll' && performance.now() < gliding.current) return
      window.clearTimeout(timer)
      resting.current = true
      timer = window.setTimeout(() => {
        wake()
        setRests((n) => n + 1)
      }, REST_MS)
    }
    // Dragging the scroll bar or middle-click scrolling raise only scroll events.
    const grab = (e: PointerEvent) => {
      // Pressing on the scroll bar targets the page itself; that is the reader taking over, even mid-glide.
      if (e.target !== document.documentElement) return
      gliding.current = 0
      byHand(e)
    }
    const landed = () => { gliding.current = 0 }
    window.addEventListener('pointerdown', grab, { passive: true })
    window.addEventListener('scrollend', landed)
    const events = ['wheel', 'touchmove', 'keydown', 'scroll'] as const
    for (const name of events) window.addEventListener(name, byHand, { passive: true })
    // Jumping to another place in the song means "show me that place".
    document.addEventListener('seeking', wake, true)
    return () => {
      wake()
      for (const name of events) window.removeEventListener(name, byHand)
      window.removeEventListener('pointerdown', grab)
      window.removeEventListener('scrollend', landed)
      document.removeEventListener('seeking', wake, true)
    }
  }, [follow])

  useEffect(() => {
    const element = active.current
    if (!follow || !element || resting.current) return
    const top = element.getBoundingClientRect().top + window.scrollY - window.innerHeight * ANCHOR
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    gliding.current = performance.now() + GLIDE_MS
    window.scrollTo({ top: Math.max(0, top), behavior: calm ? 'auto' : 'smooth' })
  }, [position, follow, rests])
}
