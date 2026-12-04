import { Fragment, memo, useRef } from 'react'
import { useFollow } from '../hooks/useFollow'
import { floatingChords, indexAt, latestAt, type Block } from '../music/layout'
import { BarItem, clock } from './BarItem'
import type { Marker } from './ChordSheet'
import { sameTime, type SheetEditor } from './editing'

interface Props {
  blocks: Block[]
  names: string[]
  starts: number[]
  marker: Marker | null
  currentBlock: number
  /** Position within the current block: the word being sung or the bar being played. */
  currentPart: number
  currentSegment: number
  follow: boolean
  editor?: SheetEditor
  onSeek: (seconds: number) => void
}

/** Where playback is, as indexes the sheet can highlight. */
export function locate(blocks: Block[], time: number): [block: number, part: number] {
  const block = latestAt(blocks, time + 0.1)
  const current = blocks[block]
  if (!current) return [-1, -1]
  return [block, current.kind === 'bars' ? indexAt(current.bars, time) : latestAt(current.tokens, time + 0.05)]
}

export const LyricSheet = memo(function LyricSheet(props: Props) {
  const { blocks, names, starts, marker, currentBlock, currentPart, currentSegment, follow, editor, onSeek } = props
  const active = useRef<HTMLLIElement>(null)
  // An interlude can be taller than the window, so inside one the current bar is followed.
  const inBars = blocks[currentBlock]?.kind === 'bars'
  useFollow(active, `${currentBlock}/${inBars ? currentPart : 0}`, follow)

  const markerBlock = marker ? blocks.findIndex((b) => b.end > marker.at + 0.5) : -1
  // While editing, a bright chord is changed; a word or a dim reminder takes a new chord there.
  const chord = (segment: number, playing: boolean, position: number, held = false) => (
    <button
      key={segment}
      type="button"
      className={[
        'chord',
        held && 'held',
        playing && segment === currentSegment && 'on',
        !held && editor?.selected === segment && 'selected',
      ].filter(Boolean).join(' ')}
      onClick={() => {
        if (!editor) onSeek(starts[segment])
        else if (held) editor.onAdd(position)
        else editor.onSelect(segment)
      }}
    >
      {names[segment] || '–'}
    </button>
  )
  const adding = (time: number) => editor?.adding != null && sameTime(editor.adding, time)

  return (
    <ol className="lyric-sheet">
      {blocks.map((block, i) => {
        const playing = i === currentBlock
        return (
          <Fragment key={`${block.kind}-${i}`}>
            {i === markerBlock && <li className="marker">{marker!.text}</li>}
            <li ref={playing && !inBars ? active : undefined} className={`block ${block.kind}${playing ? ' playing' : ''}`}>
              {block.kind === 'bars' ? (
                <>
                  <p className="eyebrow">{block.label}</p>
                  <ol className="sheet">
                    {block.bars.map((bar, b) => (
                      <BarItem
                        key={bar.start}
                        ref={playing && b === currentPart ? active : undefined}
                        bar={bar}
                        names={names}
                        starts={starts}
                        playing={playing && b === currentPart}
                        currentSegment={currentSegment}
                        showTime={b % 4 === 0}
                        editor={editor}
                        onSeek={onSeek}
                      />
                    ))}
                  </ol>
                </>
              ) : (
                <>
                  <button type="button" className="line-time" onClick={() => onSeek(block.start)} aria-label={`从 ${clock(block.start)} 播放这一行`}>
                    {clock(block.start)}
                    {block.approximate && <span title="这一行没听清，时间是估计的"> ≈</span>}
                  </button>
                  <div className="words">
                    {floatingChords(block.tokens, names).map((floating, t) => {
                      const token = block.tokens[t]
                      return (
                      <span key={t} className={floating ? 'token floating' : 'token'}>
                        <span className="chords">
                          {token.held !== null && chord(token.held, playing, token.start, true)}
                          {token.chords.map((segment) => chord(segment, playing, token.start))}
                        </span>
                        <button
                          type="button"
                          className={`word${playing && t <= currentPart ? ' sung' : ''}${adding(token.start) ? ' selected' : ''}`}
                          tabIndex={editor ? 0 : -1}
                          onClick={() => {
                            if (!editor) onSeek(token.start)
                            else if (token.chords.length) editor.onSelect(token.chords[0])
                            else editor.onAdd(token.start)
                          }}
                        >
                          {token.text}
                        </button>
                      </span>
                      )
                    })}
                    {(block.tail.length > 0 || editor) && (
                      <span className="token tail">
                        <span className="chords">{block.tail.map((segment) => chord(segment, playing, block.end))}</span>
                        {editor && (
                          <button
                            type="button"
                            className={adding(block.end) ? 'word add selected' : 'word add'}
                            onClick={() => editor.onAdd(block.end)}
                            aria-label="在这一行末尾添加和弦"
                          >
                            +
                          </button>
                        )}
                      </span>
                    )}
                  </div>
                </>
              )}
            </li>
          </Fragment>
        )
      })}
    </ol>
  )
})
