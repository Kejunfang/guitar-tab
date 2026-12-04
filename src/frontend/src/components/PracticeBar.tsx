import { isActive, SPEEDS, type Loop } from '../music/loop'
import { clock } from './BarItem'

interface Props {
  speed: number
  onSpeed: (speed: number) => void
  loop: Loop
  /** Mark one end of the loop at the playing position. */
  onMark: (end: 'a' | 'b') => void
  onClear: () => void
}

const at = (seconds: number | null) => (seconds === null ? '—' : clock(seconds) + '.' + Math.floor((seconds % 1) * 10))

export function PracticeBar({ speed, onSpeed, loop, onMark, onClear }: Props) {
  const looping = isActive(loop)
  return (
    <div className="practice" role="group" aria-label="练习">
      <label className="inline">
        速度
        <select value={speed} onChange={(e) => onSpeed(Number(e.target.value))}>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>{s === 1 ? '原速' : `${Math.round(s * 100)}%`}</option>
          ))}
        </select>
      </label>
      <span className="loop">
        循环
        <button type="button" onClick={() => onMark('a')} title="把现在的位置设为循环起点">起点 {at(loop.a)}</button>
        <button type="button" onClick={() => onMark('b')} title="把现在的位置设为循环终点">终点 {at(loop.b)}</button>
        <button type="button" className="link" disabled={loop.a === null && loop.b === null} onClick={onClear}>清除</button>
        {looping && <span className="muted" role="status">循环中</span>}
      </span>
    </div>
  )
}
