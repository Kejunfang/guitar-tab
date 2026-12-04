import { useEffect, useState } from 'react'
import { listSongs, type SongSummary } from '../api'
import { clock } from './BarItem'
import { FileButton } from './FileButton'

interface Props {
  onPick: (file: File) => void
  onLink: (url: string) => void
  /** Non-empty while a song is being processed. */
  working: string
  error: string
}

function SongList() {
  const [songs, setSongs] = useState<SongSummary[]>([])
  useEffect(() => {
    const controller = new AbortController()
    listSongs(controller.signal).then(setSongs, () => {})
    return () => controller.abort()
  }, [])
  if (songs.length === 0) return null
  return (
    <section className="song-list" aria-label="以前的歌">
      <h2>以前的歌</h2>
      <ul>
        {songs.map((s) => (
          <li key={s.id}>
            <a href={`#/song/${s.id}`}>
              <strong>{s.title}</strong>
              {s.artist && <span className="muted"> — {s.artist}</span>}
            </a>
            <span className="muted">
              {s.analysed ? [s.duration ? clock(s.duration) : '', s.edited ? '改过和弦' : '', s.hasLyrics ? '有歌词' : ''].filter(Boolean).join(' · ') : '还没分析'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Importer({ onPick, onLink, working, error }: Props) {
  const [link, setLink] = useState('')
  return (
    <main className="importer">
      <h1>扒谱</h1>
      <p className="muted">放进一首歌，得到和弦谱、按法图和 capo 位置。</p>
      <div className="dropzone">
        {working ? (
          <div role="status">
            <div className="spinner" aria-hidden="true" />
            <p>{working}…</p>
            <p className="muted">一首歌通常不到一分钟；第一次运行会慢一些。</p>
          </div>
        ) : (
          <>
            <p>把音频文件拖到这里</p>
            <FileButton label="选择文件" onPick={onPick} className="primary" />
            <p className="muted">mp3 · m4a · flac · wav · aac · ogg</p>
            <form
              className="link-form"
              onSubmit={(e) => {
                e.preventDefault()
                if (link.trim()) onLink(link.trim())
              }}
            >
              <input
                type="url"
                aria-label="视频链接"
                placeholder="或者贴 YouTube / B站 视频链接"
                maxLength={500}
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <button type="submit" disabled={!link.trim()}>用链接</button>
            </form>
          </>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!working && <SongList />}
    </main>
  )
}
