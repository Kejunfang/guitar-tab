import { useState } from 'react'
import { FileButton } from './FileButton'

interface Props {
  fileLabel: string
  onPick: (file: File) => void
  onLink: (url: string) => Promise<boolean>
}

/** Switch to another song: choose an audio file, or paste a video link. */
export function SwitchSong({ fileLabel, onPick, onLink }: Props) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <>
      <FileButton label={fileLabel} onPick={onPick} />
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}>贴链接</button>
      {open && (
        <form
          className="link-form switch-link"
          onSubmit={async (e) => {
            e.preventDefault()
            const url = link.trim()
            if (!url || busy) return
            setBusy(true)
            // Keep the link in the box until the song opens, so a failure needs no re-pasting.
            const ok = await onLink(url)
            setBusy(false)
            if (ok) {
              setLink('')
              setOpen(false)
            }
          }}
        >
          <input
            type="url"
            aria-label="视频链接"
            placeholder="贴 YouTube / B站 视频链接"
            maxLength={500}
            autoFocus
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
          <button type="submit" disabled={busy || !link.trim()}>用链接</button>
        </form>
      )}
    </>
  )
}
