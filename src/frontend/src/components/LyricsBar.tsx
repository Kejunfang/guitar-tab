import { useState, type FormEvent } from 'react'
import { findLyrics, requestLyrics, saveOffset, type Candidate, type Language, type LyricsRequest, type SongStatus } from '../api'
import { createShifter, OFFSET_LIMIT } from '../offset'
import { clock } from './ChordSheet'
import { LanguageSelect } from './LanguageSelect'

const STEP = 0.5
type Tab = 'search' | 'text' | 'transcribe'
const TABS: [Tab, string][] = [['search', '搜索歌词库'], ['text', '粘贴歌词'], ['transcribe', 'AI 听写']]

export function LyricsBar({ song, onUpdate }: { song: SongStatus; onUpdate: (song: SongStatus) => void }) {
  const { lyrics, lyricsTask: task } = song
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('search')
  const [title, setTitle] = useState(song.meta.title)
  const [artist, setArtist] = useState(song.meta.artist)
  const [language, setLanguage] = useState<Language>('auto')
  const [text, setText] = useState('')
  const [found, setFound] = useState<Candidate[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const working = task?.status === 'queued' || task?.status === 'running'

  const attempt = async (action: () => Promise<void>) => {
    setError('')
    try {
      await action()
    } catch (failure) {
      setError((failure as Error).message)
    }
  }
  const start = (body: LyricsRequest) =>
    attempt(async () => {
      onUpdate(await requestLyrics(song.id, { language, ...body }))
      setOpen(false)
    })
  const search = async (e: FormEvent) => {
    e.preventDefault()
    setSearching(true)
    await attempt(async () => setFound(await findLyrics(song.id, title, artist)))
    setSearching(false)
  }
  const [pending, setPending] = useState<number | null>(null)
  // One per song: the page is remounted when the song changes.
  const [shifter] = useState(() =>
    createShifter(
      async (value) => onUpdate(await saveOffset(song.id, value)),
      (value, failure) => {
        setPending(value)
        setError(failure ?? '')
      },
    ),
  )
  const offset = pending ?? lyrics?.offset ?? 0
  const shift = (by: number) => shifter(lyrics?.offset ?? 0, by)

  const source = !lyrics
    ? '还没有歌词'
    : lyrics.source === 'lrclib'
      ? `歌词：lrclib.net《${lyrics.sourceName}》`
      : lyrics.source === 'pasted'
        ? '歌词：手动粘贴'
        : '歌词：AI 听写（会有错字）'

  return (
    <section className="card lyrics-bar" aria-label="歌词">
      <div className="row">
        <span>{source}</span>
        {working ? (
          <span role="status" className="working">
            <span className="spinner small" aria-hidden="true" />
            {task.stage || '排队中'}…
          </span>
        ) : (
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? '收起' : lyrics ? '换歌词' : '添加歌词'}
          </button>
        )}
        {lyrics && (
          <span className="offset">
            歌词时间
            <button type="button" disabled={working || offset <= -OFFSET_LIMIT} onClick={() => shift(-STEP)}>提前</button>
            <output>{offset > 0 ? '+' : ''}{offset.toFixed(1)}s</output>
            <button type="button" disabled={working || offset >= OFFSET_LIMIT} onClick={() => shift(STEP)}>延后</button>
          </span>
        )}
      </div>
      {lyrics?.notes.map((note) => <p key={note} className="muted">{note}</p>)}
      {lyrics && lyrics.source !== 'transcribed' && lyrics.matched < 0.8 && (
        <p className="muted">
          歌词只有 {Math.round(lyrics.matched * 100)}% 和录音对上了。标着 ≈ 的行时间是估计的。
        </p>
      )}
      {(error || task?.status === 'error') && (
        <p className="error" role="alert">{error || task?.error}</p>
      )}

      {open && !working && (
        <div className="editor">
          <div className="row" role="tablist">
            {TABS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
                {label}
              </button>
            ))}
            <label className="inline">
              语言
              <LanguageSelect value={language} onChange={setLanguage} />
            </label>
          </div>
          {tab === 'search' && (
            <>
              <form className="row" onSubmit={search}>
                <input aria-label="歌名" placeholder="歌名" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
                <input aria-label="歌手" placeholder="歌手" maxLength={200} value={artist} onChange={(e) => setArtist(e.target.value)} />
                <button type="submit" disabled={searching}>{searching ? '搜索中…' : '搜索'}</button>
                <button type="button" onClick={() => start({ source: 'search', title, artist })}>自动挑最匹配的</button>
              </form>
              <p className="muted">搜索只会把歌名和歌手发送给 lrclib.net。</p>
              {found?.length === 0 && <p>没有找到。换个写法试试，或者直接粘贴歌词。</p>}
              <ul className="candidates">
                {found?.map((c) => (
                  <li key={c.id}>
                    <div>
                      <strong>{c.title}</strong> — {c.artist}
                      <span className="muted"> {clock(c.duration)}</span>
                      <p className="muted">{c.preview}</p>
                    </div>
                    <button type="button" onClick={() => start({ source: 'lrclib', lrclibId: c.id, title, artist })}>用这个</button>
                  </li>
                ))}
              </ul>
            </>
          )}
          {tab === 'text' && (
            <>
              <textarea aria-label="歌词" rows={10} maxLength={20000} placeholder="每行一句歌词" value={text} onChange={(e) => setText(e.target.value)} />
              <button type="button" className="primary" disabled={!text.trim()} onClick={() => start({ source: 'text', text })}>
                对齐这份歌词
              </button>
            </>
          )}
          {tab === 'transcribe' && (
            <>
              <p className="muted">用本机模型听写歌词，不联网。语言判断错的话，先在上面指定语言。</p>
              <button type="button" className="primary" onClick={() => start({ source: 'transcribe' })}>开始听写</button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
