import type { Ref } from 'react'
import { slotTime } from '../music/edit'
import type { Bar } from '../music/layout'
import { sameTime, type SheetEditor } from './editing'

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

interface Props {
  bar: Bar
  /** Shape name per segment; empty where there is no chord. */
  names: string[]
  starts: number[]
  playing: boolean
  currentSegment: number
  showTime: boolean
  editor?: SheetEditor
  onSeek: (seconds: number) => void
  ref?: Ref<HTMLLIElement>
}

const classes = (...names: (string | false)[]) => names.filter(Boolean).join(' ')

export function BarItem({ bar, names, starts, playing, currentSegment, showTime, editor, onSeek, ref }: Props) {
  const on = (segment: number) => playing && segment === currentSegment

  // While editing, every beat is a target: a chord to change, or a free spot to add one.
  const slots = editor && Array.from({ length: bar.beats }, (_, beat) => {
    const cell = bar.cells.find((c) => c.beat === beat)
    const time = slotTime(bar, beat, editor.beats)
    if (cell && !cell.held) {
      return (
        <button
          key={beat}
          type="button"
          className={classes('cell', on(cell.segment) && 'on', editor.selected === cell.segment && 'selected')}
          style={{ gridColumn: beat + 1 }}
          onClick={() => editor.onSelect(cell.segment)}
        >
          {names[cell.segment] || '–'}
        </button>
      )
    }
    const adding = editor.adding !== null && sameTime(editor.adding, time)
    return (
      <button
        key={beat}
        type="button"
        className={classes('cell', 'free', !!cell && 'held', adding && 'selected')}
        style={{ gridColumn: beat + 1 }}
        onClick={() => editor.onAdd(time)}
        aria-label={`在 ${clock(time)} 第 ${beat + 1} 拍添加和弦`}
      >
        {cell ? names[cell.segment] || '+' : '+'}
      </button>
    )
  })

  return (
    <li ref={ref} className={playing ? 'bar playing' : 'bar'}>
      <button type="button" className="bar-time" onClick={() => onSeek(bar.start)} aria-label={`从 ${clock(bar.start)} 播放`}>
        {showTime ? clock(bar.start) : ''}
      </button>
      <div className="cells" style={{ gridTemplateColumns: `repeat(${bar.beats}, 1fr)` }}>
        {slots ??
          bar.cells.map((cell, c) => (
            <button
              key={cell.segment}
              type="button"
              className={classes('cell', cell.held && 'held', on(cell.segment) && 'on')}
              style={{ gridColumn: `${cell.beat + 1} / ${(bar.cells[c + 1]?.beat ?? bar.beats) + 1}` }}
              onClick={() => onSeek(cell.held ? bar.start : starts[cell.segment])}
            >
              {names[cell.segment] || '–'}
            </button>
          ))}
      </div>
    </li>
  )
}
