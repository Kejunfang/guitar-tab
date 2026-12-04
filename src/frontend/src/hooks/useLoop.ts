import { useEffect, useRef, type RefObject } from 'react'
import { wrapTo, type Loop } from '../music/loop'

/** Jump back to A whenever playback reaches B. */
export function useLoop(audio: RefObject<HTMLAudioElement | null>, loop: Loop) {
  const current = useRef(loop)
  current.current = loop
  useEffect(() => {
    const element = audio.current
    if (!element) return
    let frame = 0
    let before: number | null = null
    const check = () => {
      const time = element.currentTime
      const target = wrapTo(current.current, before, time)
      if (target !== null) element.currentTime = target
      before = target ?? time
    }
    const tick = () => {
      check()
      frame = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      tick()
    }
    const stop = () => cancelAnimationFrame(frame)
    // timeupdate still fires when the tab is hidden and frames are not drawn.
    element.addEventListener('timeupdate', check)
    element.addEventListener('play', start)
    element.addEventListener('pause', stop)
    element.addEventListener('ended', stop)
    if (!element.paused) start()
    return () => {
      stop()
      element.removeEventListener('timeupdate', check)
      element.removeEventListener('play', start)
      element.removeEventListener('pause', stop)
      element.removeEventListener('ended', stop)
    }
  }, [audio])
}
