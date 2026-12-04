import { useState, type FormEvent } from 'react'
import { startAnalysis, type AnalyzeOptions, type SongStatus } from '../api'
import { SwitchSong } from './SwitchSong'
import { LanguageSelect } from './LanguageSelect'

const CHOICES: [AnalyzeOptions['lyrics'], string, string][] = [
  ['search', '联网查歌词（推荐）', '只把歌名和歌手发送给 lrclib.net，音频不上传'],
  ['transcribe', '只用本机 AI 听写', '完全离线，错字会多一些'],
  ['none', '暂时不要歌词', '只出和弦，之后可以再加'],
]

interface Props {
  song: SongStatus
  onPick: (file: File) => void
  onLink: (url: string) => Promise<boolean>
  onStarted: (song: SongStatus) => void
}

export function ConfirmForm({ song, onPick, onLink, onStarted }: Props) {
  const [options, setOptions] = useState<AnalyzeOptions>({
    title: song.meta.title,
    artist: song.meta.artist,
    language: 'auto',
    lyrics: 'search',
  })
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const set = (change: Partial<AnalyzeOptions>) => setOptions((o) => ({ ...o, ...change }))

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSending(true)
    setError('')
    try {
      onStarted(await startAnalysis(song.id, options))
    } catch (failure) {
      setError((failure as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <main className="importer">
      <h1>确认歌曲信息</h1>
      <p className="muted">{song.meta.fileName}</p>
      <form className="card confirm" onSubmit={submit}>
        <label>
          歌名
          <input required maxLength={200} value={options.title} onChange={(e) => set({ title: e.target.value })} />
        </label>
        <label>
          歌手
          <input maxLength={200} value={options.artist} onChange={(e) => set({ artist: e.target.value })} />
        </label>
        <p className="muted">歌名和歌手写得越准，歌词越容易查到（用原文，例如日文歌名）。</p>
        <label>
          歌曲语言
          <LanguageSelect value={options.language} onChange={(language) => set({ language })} />
        </label>
        <fieldset>
          <legend>歌词</legend>
          {CHOICES.map(([value, label, hint]) => (
            <label key={value} className="choice">
              <input type="radio" name="lyrics" checked={options.lyrics === value} onChange={() => set({ lyrics: value })} />
              <span>
                {label}
                <small>{hint}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="submit" className="primary" disabled={sending}>
          开始分析
        </button>
      </form>
      {(error || song.error) && (
        <p className="error" role="alert">
          {error || song.error}
        </p>
      )}
      <div className="actions">
        <SwitchSong fileLabel="换一个文件" onPick={onPick} onLink={onLink} />
      </div>
    </main>
  )
}
