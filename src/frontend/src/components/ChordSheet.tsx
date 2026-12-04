import { Fragment, memo, useRef } from 'react'
import { useFollow } from '../hooks/useFollow'
import { latestAt, type Bar } from '../music/layout'
import { BarItem } from './BarItem'
import type { SheetEditor } from './editing'

export { clock } from './BarItem'

/** A note placed in the sheet where something changes, such as moving the capo. */
export interface Marker {
  at: number
  text: string
}

interface Props {
  bars: Bar[]
  names: string[]
  starts: number[]
  marker: Marker | null
  currentBar: number
  currentSegment: number
  follow: boolean
  editor?: SheetEditor
  onSeek: (seconds: number) => void
}

export const ChordSheet = memo(function ChordSheet({ bars, marker, currentBar, follow, ...shared }: Props) {
  const active = useRef<HTMLLIElement>(null)
  useFollow(active, currentBar, follow)

  if (bars.length === 0) return <p className="muted">没有识别到和弦。</p>
  // The note goes before the first bar that is mostly after the change.
  const markerBar = marker ? latestAt(bars.map((b) => ({ start: (b.start + b.end) / 2 })), marker.at) + 1 : -1
  return (
    <ol className="sheet">
      {bars.map((bar, i) => (
        <Fragment key={bar.start}>
          {i === markerBar && <li className="marker">{marker!.text}</li>}
          <BarItem
            {...shared}
            bar={bar}
            ref={i === currentBar ? active : undefined}
            playing={i === currentBar}
            showTime={i % 4 === 0 || i === markerBar}
          />
        </Fragment>
      ))}
    </ol>
  )
})
