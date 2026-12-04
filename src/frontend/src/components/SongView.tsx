import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { audioUrl, reanalyze, type Analysis, type SongStatus } from '../api'
import { useChordEdits } from '../hooks/useChordEdits'
import { useLoop } from '../hooks/useLoop'
import { usePlayback } from '../hooks/usePlayback'
import { planKeyChange, rankCapos, tuneDownTip, type KeyChange } from '../music/capo'
import { chordName, toLabel, transpose, type Chord } from '../music/chord'
import { insertChord, moveChord, removeChord, setChord, stepBeat } from '../music/edit'
import { setEnd, type Loop } from '../music/loop'
import { buildBars, buildLyricSheet, indexAt, shiftLines, toSegments } from '../music/layout'
import { clock } from './BarItem'
import { CapoBar, capoText } from './CapoBar'
import { ChordEditor, type Move } from './ChordEditor'
import { ChordPanel, type Shape } from './ChordPanel'
import { ChordSheet, type Marker } from './ChordSheet'
import { EditBar } from './EditBar'
import { sameTime, type SheetEditor } from './editing'
import { SwitchSong } from './SwitchSong'
import { LineEditor } from './LineEditor'
import { LyricSheet, locate } from './LyricSheet'
import { LyricsBar } from './LyricsBar'
import { PracticeBar } from './PracticeBar'

interface Props {
  song: SongStatus
  analysis: Analysis
  /** A problem reaching the service, if any. */
  connection: string
  onPick: (file: File) => void
  onLink: (url: string) => Promise<boolean>
  onUpdate: (song: SongStatus) => void
  onSaved: (song: SongStatus) => void
  /** Told whether a chord change has still not reached the disk. */
  onUnsaved: (unsaved: boolean) => void
}

interface Selection {
  /** Start of the chord being changed, or where one is being added. */
  at: number
  adding: boolean
}

const AUTO_SCROLL = 'guitar-tab:auto-scroll'

export function SongView({ song, analysis, connection, onPick, onLink, onUpdate, onSaved, onUnsaved }: Props) {
  const [autoScroll, setAutoScroll] = useState(() => localStorage.getItem(AUTO_SCROLL) !== 'off')
  const [simple, setSimple] = useState(false)
  /** undefined = recommended; null = follow the key-change plan; a number = that capo throughout. */
  const [choice, setChoice] = useState<number | null | undefined>(undefined)
  const [view, setView] = useState<'lyrics' | 'bars'>('lyrics')
  const [editing, setEditing] = useState(false)
  const [selection, setSelection] = useState<Selection | null>(null)
  /**
   * The key-change plan and capo choice as they were when editing began. The plan is held so that
   * shapes do not shift under the cursor; afterwards both follow the corrected chords again.
   */
  const [pinned, setPinned] = useState<{ plan: KeyChange | null; choice: typeof choice } | null>(null)
  const audio = useRef<HTMLAudioElement>(null)
  const { time, playing } = usePlayback(audio)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState<Loop>({ a: null, b: null })
  useLoop(audio, loop)
  useEffect(() => {
    const element = audio.current
    if (!element) return
    element.playbackRate = speed
    // Slowing down must not lower the pitch, or the chords could no longer be played along with.
    element.preservesPitch = true
  }, [speed])
  const edits = useChordEdits(song.id, analysis.chords, song.editedChords, onSaved, analysis.created)
  useEffect(() => {
    onUnsaved(edits.unsaved)
    return () => onUnsaved(false)
  }, [edits.unsaved, onUnsaved])

  // Editing works on the chords one by one, so simplifying is paused meanwhile.
  const segments = useMemo(() => toSegments(edits.chords, simple && !editing), [edits.chords, simple, editing])
  // Polling replaces the whole object each second, but a song's beats never change.
  const bars = useMemo(() => buildBars(segments, analysis.beats, analysis.downbeats, analysis.duration), [segments])
  // The bar view opens up the silence at both ends while editing, in case chords were missed there.
  const allBars = useMemo(
    () => (editing ? buildBars(segments, analysis.beats, analysis.downbeats, analysis.duration, true) : bars),
    [editing, segments, bars],
  )
  const timed = useMemo(
    () => segments.flatMap((s) => (s.chord ? [{ chord: s.chord, start: s.start, seconds: s.end - s.start }] : [])),
    [segments],
  )
  const options = useMemo(() => rankCapos(timed), [timed])
  const tuneDown = useMemo(() => tuneDownTip(timed), [timed])
  const suggestedPlan = useMemo(() => planKeyChange(timed), [timed])
  const plan = pinned ? pinned.plan : suggestedPlan
  const recommended = options[0].capo
  // Without a plan, "follow the plan" means the recommended single position.
  const capo = typeof choice === 'number' ? choice : plan ? null : recommended
  const capoAt = useCallback(
    (seconds: number) => capo ?? (seconds >= plan!.at - 0.01 ? plan!.after : plan!.before),
    [capo, plan],
  )

  const shapes = useMemo<(Shape | null)[]>(
    () => segments.map((s) => (s.chord ? { sounding: s.chord, shape: transpose(s.chord, -capoAt(s.start)) } : null)),
    [segments, capoAt],
  )
  const names = useMemo(() => shapes.map((s) => (s ? chordName(s.shape) : '')), [shapes])
  const starts = useMemo(() => segments.map((s) => s.start), [segments])
  const used = useMemo(
    () => [...new Map(shapes.flatMap((s) => (s ? [[chordName(s.shape), s] as const] : []))).values()],
    [shapes],
  )
  const marker = useMemo<Marker | null>(
    () => (capo === null && plan ? { at: plan.at, text: `升调：${capoText(plan.after).replace('Capo ', 'Capo 改')}` } : null),
    [capo, plan],
  )

  const lyricsKey = useMemo(() => JSON.stringify(song.lyrics && [song.lyrics.offset, song.lyrics.lines]), [song.lyrics])
  const blocks = useMemo(
    () => buildLyricSheet(segments, shiftLines(song.lyrics?.lines ?? [], song.lyrics?.offset ?? 0), bars, editing),
    [segments, bars, editing, lyricsKey],
  )
  const showLyrics = view === 'lyrics' && blocks.length > 0

  // The panel shows what is playing, or the next chord during silence and before the start.
  const playingSegment = indexAt(segments, time)
  const shown = shapes.findIndex((s, i) => s !== null && segments[i].end > time)
  const following = shown < 0 ? -1 : shapes.findIndex((s, i) => i > shown && s !== null)
  const [block, part] = showLyrics ? locate(blocks, time) : [-1, -1]
  // The panel may already show a chord from after the next capo move, so warn before it.
  const capoNow = capoAt(time)
  const capoNext = [shown, following]
    .map((i) => (i < 0 ? capoNow : capoAt(segments[i].start)))
    .find((c) => c !== capoNow)

  const seek = useCallback((seconds: number) => {
    const element = audio.current
    if (!element) return
    element.currentTime = Math.max(0, seconds) + 0.001
    element.play().catch(() => {})
  }, [])

  const jumpTo = (name: string) => {
    const later = names.findIndex((n, i) => n === name && starts[i] > time + 0.05)
    const target = later >= 0 ? later : names.indexOf(name)
    if (target >= 0) seek(starts[target])
  }

  const workspace = useRef<HTMLDivElement>(null)
  // Bring the sheet to the top of the window so the editor beside it has its full height.
  useEffect(() => {
    if (editing) workspace.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [editing])

  const startEditing = () => {
    setPinned({ plan, choice })
    setChoice(capo)
    setEditing(true)
  }
  const stopEditing = () => {
    // Choosing a capo while editing clears "pinned", and that choice is then kept.
    if (pinned) setChoice(pinned.choice)
    setPinned(null)
    setEditing(false)
    setSelection(null)
  }

  // While editing there is one segment per chord, so segment indexes are chord indexes.
  const selected = editing && selection ? segments.findIndex((s) => sameTime(s.start, selection.at)) : -1
  const adding = editing && selection?.adding === true && selected < 0

  const addingAt = adding ? selection!.at : null
  // On a narrow window the editor covers the lower half, so keep the chosen spot above it.
  useEffect(() => {
    if (selection && window.matchMedia('(max-width: 900px)').matches) {
      document.querySelector('main .selected')?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    }
  }, [selection])
  // Memoized so the sheets are not redrawn on every frame of playback.
  const editor = useMemo<SheetEditor | undefined>(
    () =>
      editing
        ? {
            selected,
            adding: addingAt,
            beats: analysis.beats,
            onSelect: (index) => setSelection({ at: segments[index].start, adding: false }),
            onAdd: (at) => setSelection({ at, adding: true }),
          }
        : undefined,
    [editing, selected, addingAt, segments],
  )

  const pick = (shape: Chord | null) => {
    if (!selection) return
    const label = toLabel(shape && transpose(shape, capoAt(selection.at)))
    const result =
      selected >= 0
        ? setChord(edits.chords, selected, label)
        : insertChord(edits.chords, selection.at, label, analysis.duration)
    edits.apply(result.chords)
    setSelection({ at: result.at, adding: false })
  }
  const remove = () => {
    if (selected < 0) return
    edits.apply(removeChord(edits.chords, selected))
    setSelection(null)
  }
  const move = (target: number | null) => {
    if (selected < 0 || target === null) return null
    const result = moveChord(edits.chords, selected, target)
    if (sameTime(result.at, edits.chords[selected].start)) return null
    return () => {
      edits.apply(result.chords)
      setSelection({ at: result.at, adding: false })
    }
  }

  const moves = (): Move[] => {
    if (selected < 0) return []
    const start = segments[selected].start
    const found: Move[] = [
      { label: '← 提前一拍', go: move(stepBeat(analysis.beats, start, -1)) },
      { label: '延后一拍 →', go: move(stepBeat(analysis.beats, start, 1)) },
    ]
    if (!showLyrics) return found
    const words = blocks.flatMap((b) => (b.kind === 'line' ? b.tokens : []))
    const here = words.findIndex((w) => w.chords.includes(selected))
    return [
      ...found,
      { label: '← 前一个字', go: move(here > 0 ? words[here - 1].start : null) },
      { label: '后一个字 →', go: move(here >= 0 ? (words[here + 1]?.start ?? null) : null) },
    ]
  }

  // Refreshed every render so the handler always sees the current chords and selection.
  const onKey = useRef((_: KeyboardEvent) => {})
  onKey.current = (e: KeyboardEvent) => {
    const target = e.target as Element
    if (target.closest('input, textarea, select, audio')) return
    const element = audio.current
    if (e.code === 'Space') {
      if (!element || target.closest('button')) return
      e.preventDefault()
      if (element.paused) element.play().catch(() => {})
      else element.pause()
      return
    }
    if (!editing) return
    const command = e.metaKey || e.ctrlKey
    let action: (() => void) | null = null
    if (command && e.key.toLowerCase() === 'z') action = e.shiftKey ? edits.redo : edits.undo
    else if (command || e.altKey) return
    else if (e.key === 'Escape') action = () => setSelection(null)
    else if (e.key === 'Delete' || e.key === 'Backspace') action = remove
    else if (e.key === 'ArrowLeft') action = moves()[0]?.go ?? null
    else if (e.key === 'ArrowRight') action = moves()[1]?.go ?? null
    if (!action) return
    e.preventDefault()
    action()
  }
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current(e)
    window.addEventListener('keydown', listen)
    return () => window.removeEventListener('keydown', listen)
  }, [])

  const [redoError, setRedoError] = useState('')
  const redoTask = song.reanalysisTask
  const redoing = redoTask?.status === 'queued' || redoTask?.status === 'running'
  const recognise = async () => {
    setRedoError('')
    try {
      onUpdate(await reanalyze(song.id))
    } catch (e) {
      setRedoError((e as Error).message)
    }
  }

  const offPitch = Math.abs(analysis.tuningCents) >= 20

  return (
    <div className="song">
      <header>
        <div>
          <h1>{song.meta.title}</h1>
          {song.meta.artist && <p className="muted">{song.meta.artist}</p>}
        </div>
        <div className="actions">
          <label className="toggle">
            <input type="checkbox" checked={simple && !editing} disabled={editing} onChange={(e) => setSimple(e.target.checked)} />
            简化和弦
          </label>
          <button type="button" disabled={redoing} onClick={recognise}>重新识别和弦</button>
          <a className="button" href="#/">歌曲列表</a>
          <SwitchSong fileLabel="换一首" onPick={onPick} onLink={onLink} />
        </div>
      </header>
      {connection && <p className="error" role="alert">{connection}</p>}
      {redoing && (
        <p className="tip" role="status">
          <span className="spinner small" aria-hidden="true" />
          重新识别中：{redoTask.stage || '排队中'}…（完成前先看旧结果；手动改过的和弦不会被覆盖）
        </p>
      )}
      {(redoError || redoTask?.status === 'error') && <p className="error" role="alert">{redoError || redoTask?.error}</p>}
      <CapoBar
        options={options}
        capo={capo}
        plan={plan}
        recommended={recommended}
        tuneDown={tuneDown}
        onChange={(next) => {
          setChoice(next)
          setPinned(null)
        }}
      />
      {offPitch && (
        <p className="tip">
          原曲音高比标准音偏{analysis.tuningCents > 0 ? '高' : '低'}约 {Math.abs(analysis.tuningCents)} 音分，跟弹时可能要把琴弦微调一下。
        </p>
      )}
      <LyricsBar song={song} onUpdate={onUpdate} />
      <LineEditor song={song} getTime={() => audio.current?.currentTime ?? 0} onUpdate={onUpdate} onSeek={seek} />
      <div className="workspace" ref={workspace}>
        <main>
          <div className="sheet-head">
            {blocks.length > 0 && (
              <div className="views" role="group" aria-label="谱面">
                <button type="button" aria-pressed={showLyrics} onClick={() => setView('lyrics')}>歌词谱</button>
                <button type="button" aria-pressed={!showLyrics} onClick={() => setView('bars')}>小节谱</button>
              </div>
            )}
            {!editing && (
              <button type="button" onClick={startEditing}>编辑和弦</button>
            )}
            {!editing && (
              <p className="muted">
                {edits.changed ? '和弦已手动修改过。' : '和弦由 AI 识别，可能有错。'}点和弦或歌词从那里播放。
              </p>
            )}
          </div>
          {editing && <EditBar edits={edits} onDone={stopEditing} />}
          {!editing && edits.save.status === 'error' && (
            <p className="error" role="alert">
              修改没有保存成功：{edits.save.message}
              <button type="button" className="link" onClick={edits.retry}>重试</button>
            </p>
          )}
          {showLyrics ? (
            <LyricSheet
              blocks={blocks}
              names={names}
              starts={starts}
              marker={marker}
              currentBlock={block}
              currentPart={part}
              currentSegment={playingSegment}
              follow={autoScroll && playing && !editing}
              editor={editor}
              onSeek={seek}
            />
          ) : (
            <ChordSheet
              bars={allBars}
              names={names}
              starts={starts}
              marker={marker}
              currentBar={indexAt(allBars, time)}
              currentSegment={playingSegment}
              follow={autoScroll && playing && !editing}
              editor={editor}
              onSeek={seek}
            />
          )}
        </main>
        {selected >= 0 || adding ? (
          <ChordEditor
            title={adding ? `在 ${clock(selection!.at)} 添加和弦` : `修改 ${clock(selection!.at)} 的和弦`}
            current={selected >= 0 ? shapes[selected] : null}
            adding={adding}
            capoNote={
              capoAt(selection!.at) === 0
                ? ''
                : `按指型选和弦（${capoText(capoAt(selection!.at))}）` +
                  (selected >= 0 && shapes[selected] ? `，实际音高 ${chordName(shapes[selected].sounding)}` : '')
            }
            used={used.map((u) => u.shape)}
            moves={moves()}
            onPick={pick}
            onDelete={remove}
            onPlay={() => seek(selection!.at)}
            onClose={() => setSelection(null)}
          />
        ) : (
        <ChordPanel
          current={shown < 0 ? null : shapes[shown]}
          upcoming={shown >= 0 && shown !== playingSegment}
          next={following < 0 ? null : shapes[following]}
          all={used}
          capoNow={marker ? `现在：${capoText(capoNow)}` : ''}
          nextCapo={capoNext === undefined ? '' : capoText(capoNext)}
          onChoose={jumpTo}
        />
        )}
      </div>
      <footer>
        <PracticeBar
          speed={speed}
          onSpeed={setSpeed}
          loop={loop}
          onMark={(end) => setLoop((l) => setEnd(l, end, audio.current?.currentTime ?? 0))}
          onClear={() => setLoop({ a: null, b: null })}
        />
        <audio ref={audio} src={audioUrl(song.id)} controls preload="auto" />
        <label className="toggle">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => {
              setAutoScroll(e.target.checked)
              localStorage.setItem(AUTO_SCROLL, e.target.checked ? 'on' : 'off')
            }}
          />
          自动滚动
        </label>
      </footer>
    </div>
  )
}
