import { useRef, useState } from 'react'
import { deleteLine, editLine, type LyricLine, type SongStatus } from '../api'
import { clock } from './BarItem'

const NUDGE = 0.2

interface Props {
  song: SongStatus
  /** The playing position in seconds, read when asked for. */
  getTime: () => number
  onUpdate: (song: SongStatus) => void
  onSeek: (seconds: number) => void
}

const precise = (seconds: number) => `${clock(seconds)}.${Math.floor((seconds % 1) * 10)}`

/** Fix a wrong word, or the time of one line, without redoing the whole lyrics. */
export function LineEditor({ song, getTime, onUpdate, onSeek }: Props) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(0)
  const [confirming, setConfirming] = useState<number | null>(null)
  // Requests go one after another: a blur edit and a click on another row must not overtake each other.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const lyrics = song.lyrics
  if (!lyrics) return null
  const offset = lyrics.offset

  const run = (call: () => Promise<SongStatus>) => {
    setError('')
    setBusy((n) => n + 1)
    queue.current = queue.current
      .then(async () => onUpdate(await call()))
      .catch((e) => setError((e as Error).message))
      .finally(() => setBusy((n) => n - 1))
  }
  const seen = (line: LyricLine) => ({ expect_text: line.text, expect_start: line.start })
  const change = (index: number, line: LyricLine, body: { text?: string; start?: number }) =>
    run(() => editLine(song.id, index, { ...body, ...seen(line) }))
  const remove = (index: number, line: LyricLine) => {
    setConfirming(null)
    run(() => deleteLine(song.id, index, seen(line)))
  }
  // Shown times include the overall offset; the service stores times without it.
  const raw = (shown: number) => Math.max(0, Math.round((shown - offset) * 1000) / 1000)

  return (
    <section className="card line-editor" aria-label="逐行修改歌词">
      <div className="row">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收起逐行修改' : '逐行修改歌词'}
        </button>
        {!open && <span className="muted">改错字、调某一行的时间，或删掉录音里没唱的行。</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {open && (
        <ol className="lines">
          {lyrics.lines.map((line: LyricLine, i) => (
            <li key={`${i}:${line.text}:${line.start}`}>
              <button type="button" className="link" onClick={() => onSeek(line.start + offset)} aria-label={`从 ${precise(line.start + offset)} 播放`}>
                {precise(line.start + offset)}{line.approximate ? ' ≈' : ''}
              </button>
              <input
                aria-label={`第 ${i + 1} 行歌词`}
                defaultValue={line.text}
                maxLength={500}
                onBlur={(e) => {
                  const text = e.target.value.trim()
                  if (text && text !== line.text) change(i, line, { text })
                  else e.target.value = line.text
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
              <button type="button" onClick={() => change(i, line, { start: raw(line.start + offset - NUDGE) })}>−{NUDGE}s</button>
              <button type="button" onClick={() => change(i, line, { start: raw(line.start + offset + NUDGE) })}>+{NUDGE}s</button>
              <button type="button" title="把这一行的开始时间设为现在播放的位置" onClick={() => change(i, line, { start: raw(getTime()) })}>设为现在</button>
              {confirming === i ? (
                <>
                  <button type="button" disabled={busy > 0} onClick={() => remove(i, line)}>确认删除</button>
                  <button type="button" onClick={() => setConfirming(null)}>取消</button>
                </>
              ) : (
                <button type="button" disabled={busy > 0} title="录音里没有唱这一行（间奏、没唱的重复段落）" onClick={() => setConfirming(i)}>删除</button>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
