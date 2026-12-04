import { chordName, type Chord } from '../music/chord'
import { fretString, voicingFor } from '../music/voicing'
import { ChordDiagram } from './ChordDiagram'

export interface Shape {
  /** The chord the left hand plays. */
  shape: Chord
  /** The chord that is heard. */
  sounding: Chord
}

interface Props {
  current: Shape | null
  /** True when "current" is about to start rather than playing now. */
  upcoming: boolean
  next: Shape | null
  all: Shape[]
  /** Capo position right now, shown when it changes during the song. */
  capoNow: string
  /** Set when the next chord needs the capo moved first. */
  nextCapo: string
  onChoose: (name: string) => void
}

export function ChordPanel({ current, upcoming, next, all, capoNow, nextCapo, onChoose }: Props) {
  const currentName = current ? chordName(current.shape) : ''
  const voicing = current ? voicingFor(current.shape) : null
  const moved = current && chordName(current.sounding) !== currentName
  return (
    <aside className="panel" aria-label="和弦按法">
      <section className="now">
        {capoNow && <p className="capo-now">{capoNow}</p>}
        {current && voicing ? (
          <>
            <p className="eyebrow">{upcoming ? '下一个和弦' : '当前和弦'}</p>
            <h2>{currentName}</h2>
            <ChordDiagram voicing={voicing} name={currentName} />
            <p className="frets">{fretString(voicing.frets)}</p>
            {moved && <p className="muted">实际音高 {chordName(current.sounding)}</p>}
            {!voicing.exact && <p className="muted">图中省略了低音</p>}
            {next && <p className="muted">接下来 {chordName(next.shape)}</p>}
            {nextCapo && <p className="warn">即将换到：{nextCapo}</p>}
          </>
        ) : (
          <p className="muted">这里没有和弦</p>
        )}
      </section>
      <section>
        <p className="eyebrow">本曲用到的 {all.length} 个和弦</p>
        <ul className="library">
          {all.map(({ shape }) => {
            const name = chordName(shape)
            return (
              <li key={name}>
                <button type="button" aria-current={name === currentName} onClick={() => onChoose(name)} title={`跳到下一处 ${name}`}>
                  <span>{name}</span>
                  <ChordDiagram voicing={voicingFor(shape)} name={name} />
                </button>
              </li>
            )
          })}
        </ul>
      </section>
    </aside>
  )
}
