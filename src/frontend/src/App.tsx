import { useCallback, useEffect, useRef, useState } from 'react'
import { getDownload, getSong, isBusy, startDownload, uploadSong, type SongStatus } from './api'
import { ConfirmForm } from './components/ConfirmForm'
import { Importer } from './components/Importer'
import { SongView } from './components/SongView'

const songFromHash = () => /^#\/song\/([0-9a-f]{16})$/.exec(location.hash)?.[1] ?? null

export function App() {
  const [songId, setSongId] = useState(songFromHash)
  const [status, setStatus] = useState<SongStatus | null>(null)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState('')
  const [uploadError, setUploadError] = useState('')
  const unsaved = useRef(false)
  const shownId = useRef(songId)
  shownId.current = songId
  /** Counts file picks, so that only the newest one takes effect. */
  const picks = useRef(0)
  // Bumped whenever new work starts, so polling resumes even for the same song.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const onHash = () => {
      setSongId(songFromHash())
      setError('')
      setUploadError('')
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const update = useCallback((result: SongStatus) => {
    setStatus(result)
    setAttempt((n) => n + 1)
  }, [])

  /** Switch to a newly accepted song; false if the user chose to stay. */
  const show = useCallback(
    (result: SongStatus) => {
      const leaving = result.id !== shownId.current
      if (leaving && unsaved.current && !window.confirm('和弦修改还没有保存成功，换歌会丢掉这些修改。仍然换歌吗？')) return false
      location.hash = `#/song/${result.id}`
      setSongId(result.id)
      update(result)
      return true
    },
    [update],
  )

  // The current song stays on screen until the new file has been accepted.
  const open = useCallback(
    async (file: File) => {
      const pick = ++picks.current
      setUploadError('')
      setUploading(`正在读取 ${file.name}`)
      try {
        const result = await uploadSong(file)
        if (pick !== picks.current) return
        show(result)
      } catch (e) {
        if (pick === picks.current) setUploadError((e as Error).message)
      } finally {
        if (pick === picks.current) setUploading('')
      }
    },
    [show],
  )

  /** Fetch a song from a video link, then open it like a dropped file. */
  const openLink = useCallback(
    async (url: string) => {
      const pick = ++picks.current
      setUploadError('')
      setUploading('正在连接视频网站')
      try {
        let job = await startDownload(url)
        while (job.status === 'queued' || job.status === 'running') {
          setUploading(job.stage || '排队中')
          await new Promise((resolve) => setTimeout(resolve, 1000))
          if (pick !== picks.current) return false
          job = await getDownload(job.key)
        }
        if (pick !== picks.current) return false
        if (job.status === 'error' || !job.songId) throw new Error(job.error || '下载失败')
        const result = await getSong(job.songId, new AbortController().signal)
        if (pick !== picks.current) return false
        return show(result)
      } catch (e) {
        if (pick === picks.current) setUploadError((e as Error).message)
        return false
      } finally {
        if (pick === picks.current) setUploading('')
      }
    },
    [show],
  )

  const noteUnsaved = useCallback((value: boolean) => {
    unsaved.current = value
  }, [])

  // Keep what was just saved, so coming back to a song shows it. No need to restart polling.
  const remember = useCallback((result: SongStatus) => {
    setStatus((previous) => (previous?.id === result.id ? result : previous))
  }, [])

  // Poll while anything is being worked on.
  useEffect(() => {
    if (!songId) return
    const controller = new AbortController()
    let timer = 0
    const poll = async () => {
      try {
        const result = await getSong(songId, controller.signal)
        if (controller.signal.aborted) return
        setStatus(result)
        setError('')
        if (isBusy(result)) timer = window.setTimeout(poll, 1000)
      } catch (e) {
        if (controller.signal.aborted) return
        setError((e as Error).message)
        // The service may only be restarting; keep trying.
        timer = window.setTimeout(poll, 3000)
      }
    }
    poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [songId, attempt])

  // Accept a dropped file anywhere, and never let the browser navigate to it.
  useEffect(() => {
    const files = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    const over = (e: DragEvent) => files(e) && e.preventDefault()
    const drop = (e: DragEvent) => {
      if (!files(e)) return
      e.preventDefault()
      const file = e.dataTransfer?.files[0]
      if (file) open(file)
    }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [open])

  const current = status && status.id === songId ? status : null
  const reading = uploading
  let page = null
  if (current?.analysis)
    page = (
      <SongView
        key={current.id}
        song={current}
        analysis={current.analysis}
        connection={error}
        onPick={open}
        onLink={openLink}
        onUpdate={update}
        onSaved={remember}
        onUnsaved={noteUnsaved}
      />
    )
  else if (current && (current.status === 'new' || current.status === 'error'))
    page = <ConfirmForm key={current.id} song={current} onPick={open} onLink={openLink} onStarted={update} />

  const working = songId && !error ? current?.stage || (current?.status === 'queued' ? '排队中' : '准备分析') : ''
  return (
    <>
      {page ?? <Importer onPick={open} onLink={openLink} working={reading || working} error={uploadError || error} />}
      {page && reading && <p className="toast" role="status">{reading}…</p>}
      {page && uploadError && (
        <p className="toast error" role="alert">
          没有打开新歌：{uploadError}
          <button type="button" className="link" onClick={() => setUploadError('')}>知道了</button>
        </p>
      )}
    </>
  )
}
