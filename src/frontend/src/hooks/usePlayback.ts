import { useEffect, useState, type RefObject } from 'react'

/** Follow an audio element's position, updating every frame while it plays. */
export function usePlayback(audio: RefObject<HTMLAudioElement | null>) {
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    const element = audio.current
    if (!element) return
    let frame = 0
    const read = () => setTime(element.currentTime)
    const tick = () => {
      read()
      frame = requestAnimationFrame(tick)
    }
    const start = () => {
      cancelAnimationFrame(frame)
      setPlaying(true)
      tick()
    }
    const stop = () => {
      cancelAnimationFrame(frame)
      setPlaying(false)
      read()
    }
    const events = [['play', start], ['pause', stop], ['ended', stop], ['seeked', read], ['timeupdate', read]] as const
    for (const [name, handler] of events) element.addEventListener(name, handler)
    return () => {
      cancelAnimationFrame(frame)
      for (const [name, handler] of events) element.removeEventListener(name, handler)
    }
  }, [audio])

  return { time, playing }
}
