import { useRef } from 'react'

export const ACCEPT = '.mp3,.m4a,.flac,.wav,.aac,.ogg,.opus'

export function FileButton({ label, onPick, className }: { label: string; onPick: (file: File) => void; className?: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onPick(file)
          e.target.value = ''
        }}
      />
    </>
  )
}
