import type { Line, RawChord } from './music/layout'

export interface Analysis {
  id: string
  title: string
  artist: string
  fileName: string
  duration: number
  beats: number[]
  downbeats: number[]
  chords: RawChord[]
  tuningCents: number
  created: number
}

export interface Meta {
  id: string
  title: string
  artist: string
  fileName: string
}

export interface LyricLine extends Line {
  text: string
}

export interface Lyrics {
  source: 'lrclib' | 'pasted' | 'transcribed'
  sourceName: string
  language: string
  /** Share of the lyrics that the transcription confirmed. */
  matched: number
  offset: number
  notes: string[]
  lines: LyricLine[]
}

export interface Task {
  status: 'queued' | 'running' | 'error'
  stage: string
  error: string
}

export interface SongStatus {
  id: string
  status: 'new' | 'queued' | 'running' | 'done' | 'error'
  stage: string
  error: string
  meta: Meta
  analysis: Analysis | null
  /** The user's corrected chords, when they have changed any. */
  editedChords: RawChord[] | null
  lyrics: Lyrics | null
  lyricsTask: Task | null
  reanalysisTask: Task | null
}

export type Language = 'auto' | 'ja' | 'zh' | 'en'

export interface AnalyzeOptions {
  title: string
  artist: string
  language: Language
  lyrics: 'search' | 'transcribe' | 'none'
}

export interface LyricsRequest {
  source: 'search' | 'lrclib' | 'text' | 'transcribe'
  title?: string
  artist?: string
  language?: Language
  lrclibId?: number
  text?: string
}

export interface Candidate {
  id: number
  title: string
  artist: string
  album: string
  duration: number
  preview: string
}

export const isBusy = (song: SongStatus) =>
  [song.status, song.lyricsTask?.status, song.reanalysisTask?.status].some((s) => s === 'queued' || s === 'running')

async function read<T>(response: Response): Promise<T> {
  if (response.ok) return response.json()
  const detail = await response.json().then((body) => body.detail, () => null)
  throw new Error(typeof detail === 'string' ? detail : `服务出错（${response.status}）`)
}

async function request<T = SongStatus>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init).catch(() => {
    throw new Error('连不上本地服务，确认它还在运行。')
  })
  return read<T>(response)
}

const send = <T = SongStatus>(method: string, url: string, body: unknown) =>
  request<T>(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const startAnalysis = (id: string, options: AnalyzeOptions) => send('POST', `/api/songs/${id}/analyze`, options)

export const requestLyrics = (id: string, body: LyricsRequest) => send('POST', `/api/songs/${id}/lyrics`, body)

export const findLyrics = (id: string, title: string, artist: string) =>
  send<Candidate[]>('POST', `/api/songs/${id}/lyrics/candidates`, { title, artist })

/** `seen` is the line as the page shows it; the service refuses the change if the line is no longer that. */
export interface SeenLine { expect_text: string; expect_start: number }

export const editLine = (id: string, index: number, body: { text?: string; start?: number } & SeenLine) =>
  send('PUT', `/api/songs/${id}/lyrics/lines/${index}`, body)

export const deleteLine = (id: string, index: number, seen: SeenLine) =>
  send('DELETE', `/api/songs/${id}/lyrics/lines/${index}`, seen)

export const saveOffset = (id: string, offset: number) => send('PUT', `/api/songs/${id}/lyrics/offset`, { offset })

export function uploadSong(file: File): Promise<SongStatus> {
  const form = new FormData()
  form.append('file', file)
  return request('/api/songs', { method: 'POST', body: form })
}

export const getSong = (id: string, signal: AbortSignal) => request(`/api/songs/${id}`, { signal })

export const saveChords = (id: string, chords: RawChord[]) => send('PUT', `/api/songs/${id}/chords`, { chords })

export const restoreChords = (id: string) => request(`/api/songs/${id}/chords`, { method: 'DELETE' })

export interface SongSummary {
  id: string
  title: string
  artist: string
  duration: number | null
  analysed: boolean
  edited: boolean
  hasLyrics: boolean
}

export const listSongs = (signal?: AbortSignal) => request<SongSummary[]>('/api/songs', { signal })

export const reanalyze = (id: string) => request(`/api/songs/${id}/reanalyze`, { method: 'POST' })

export interface Download {
  key: string
  status: 'queued' | 'running' | 'error' | 'done'
  stage: string
  error: string
  songId: string | null
}

export const startDownload = (url: string) => send<Download>('POST', '/api/downloads', { url })

export const getDownload = (key: string) => request<Download>(`/api/downloads/${key}`)

export const audioUrl = (id: string) => `/api/songs/${id}/audio`
