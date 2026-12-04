import { useState, type FormEvent } from 'react'
import {
  BASS_DEGREES, QUALITIES, ROOT_NAMES, bassName, chordName, parseName, type BassDegree, type Chord, type Quality,
} from '../music/chord'
import { fretString, voicingFor } from '../music/voicing'
import { ChordDiagram } from './ChordDiagram'
import type { Shape } from './ChordPanel'

const COMMON: Quality[] = ['maj', 'min', '7', 'maj7', 'min7', 'sus4', 'sus2', 'dim', 'aug']
const OTHERS = (Object.keys(QUALITIES) as Quality[]).filter((q) => !COMMON.includes(q))
const qualityLabel = (quality: Quality) => QUALITIES[quality].suffix || '大三'

export interface Move {
  label: string
  /** null when the chord cannot move that way. */
  go: (() => void) | null
}

interface Props {
  title: string
  /** The chord being changed; null when adding one, or for a stretch without chords. */
  current: Shape | null
  adding: boolean
  /** Explains how shapes relate to sound at this point, when a capo is on. */
  capoNote: string
  /** Chords already used in the song, as shapes. */
  used: Chord[]
  moves: Move[]
  onPick: (shape: Chord | null) => void
  onDelete: () => void
  onPlay: () => void
  onClose: () => void
}

export function ChordEditor({ title, current, adding, capoNote, used, moves, onPick, onDelete, onPlay, onClose }: Props) {
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const shape = current?.shape ?? null
  const name = shape ? chordName(shape) : ''
  const voicing = shape ? voicingFor(shape) : null

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const typed = parseName(text)
    setInvalid(!typed)
    if (!typed) return
    setText('')
    onPick(typed)
  }

  return (
    <aside className="panel editor-panel" aria-label="修改和弦">
      <section>
        <div className="row spread">
          <strong>{title}</strong>
          <button type="button" onClick={onClose} aria-label="关闭">×</button>
        </div>
        {shape && voicing ? (
          <div className="preview">
            <div>
              <h2>{name}</h2>
              <p className="frets">{fretString(voicing.frets)}</p>
            </div>
            <ChordDiagram voicing={voicing} name={name} />
          </div>
        ) : (
          <p className="muted">{adding ? '选一个和弦添加到这里' : '这里目前没有和弦'}</p>
        )}
        {capoNote && <p className="muted">{capoNote}</p>}

        <form className="row" onSubmit={submit}>
          <input
            aria-label="输入和弦名"
            aria-invalid={invalid}
            placeholder="如 Am7、D/F#"
            maxLength={12}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setInvalid(false)
            }}
          />
          <button type="submit">确定</button>
        </form>
        {invalid && <p className="error" role="alert">看不懂这个和弦名</p>}

        <p className="eyebrow">本曲用过的</p>
        <div className="chips">
          {used.map((c) => (
            <button key={chordName(c)} type="button" aria-pressed={chordName(c) === name} onClick={() => onPick(c)}>
              {chordName(c)}
            </button>
          ))}
        </div>

        <p className="eyebrow">根音</p>
        <div className="chips roots">
          {ROOT_NAMES.map((root, pitch) => (
            <button
              key={root}
              type="button"
              aria-pressed={shape?.root === pitch}
              onClick={() => onPick({ root: pitch, quality: shape?.quality ?? 'maj', bass: shape?.bass ?? null })}
            >
              {root}
            </button>
          ))}
        </div>

        <p className="eyebrow">类型</p>
        <div className="chips types">
          {COMMON.map((quality) => (
            <button
              key={quality}
              type="button"
              disabled={!shape}
              aria-pressed={shape?.quality === quality}
              onClick={() => shape && onPick({ ...shape, quality })}
            >
              {qualityLabel(quality)}
            </button>
          ))}
        </div>
        <div className="row">
          <label className="inline">
            更多
            <select
              disabled={!shape}
              value={shape && OTHERS.includes(shape.quality) ? shape.quality : ''}
              onChange={(e) => shape && e.target.value && onPick({ ...shape, quality: e.target.value as Quality })}
            >
              <option value="">—</option>
              {OTHERS.map((q) => <option key={q} value={q}>{qualityLabel(q)}</option>)}
            </select>
          </label>
          <label className="inline">
            低音
            <select
              disabled={!shape}
              value={shape?.bass ?? ''}
              onChange={(e) => shape && onPick({ ...shape, bass: (e.target.value || null) as BassDegree | null })}
            >
              <option value="">根音</option>
              {shape &&
                (Object.keys(BASS_DEGREES) as BassDegree[]).map((bass) => (
                  <option key={bass} value={bass}>{bassName({ ...shape, bass })}</option>
                ))}
            </select>
          </label>
        </div>

        {!adding && (
          <>
            <p className="eyebrow">换和弦的位置</p>
            <div className="chips two">
              {moves.map((move) => (
                <button key={move.label} type="button" disabled={!move.go} onClick={() => move.go?.()}>
                  {move.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div className="row spread">
          <button type="button" onClick={onPlay}>▶ 从这里听</button>
          {!adding && (
            <span className="row">
              <button type="button" onClick={() => onPick(null)}>无和弦</button>
              <button type="button" className="danger" onClick={onDelete}>删除</button>
            </span>
          )}
        </div>
      </section>
    </aside>
  )
}
