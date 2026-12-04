import { useState } from 'react'
import type { useChordEdits } from '../hooks/useChordEdits'

type Edits = ReturnType<typeof useChordEdits>

export function EditBar({ edits, onDone }: { edits: Edits; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const { save } = edits
  return (
    <div className="card edit-bar" role="toolbar" aria-label="编辑和弦">
      <div className="row">
        <strong>正在编辑和弦</strong>
        <button type="button" disabled={!edits.canUndo} onClick={edits.undo} title="⌘Z">撤销</button>
        <button type="button" disabled={!edits.canRedo} onClick={edits.redo} title="⇧⌘Z">重做</button>
        {confirming ? (
          <span className="row">
            放弃全部手动修改？
            <button
              type="button"
              className="danger"
              onClick={() => {
                edits.reset()
                setConfirming(false)
              }}
            >
              恢复
            </button>
            <button type="button" onClick={() => setConfirming(false)}>取消</button>
          </span>
        ) : (
          <button type="button" disabled={!edits.changed} onClick={() => setConfirming(true)}>恢复识别结果</button>
        )}
        <span className="muted save-state" role="status">
          {save.status === 'saving' ? '保存中…' : save.status === 'saved' ? '已保存' : ''}
        </span>
        <button type="button" className="primary done" onClick={onDone}>完成</button>
      </div>
      <p className="muted">点亮色的和弦修改它；点歌词、浅色和弦或空拍，在那里添加。修改会自动保存。</p>
      {save.status === 'error' && (
        <p className="error" role="alert">
          没有保存成功：{save.message}
          <button type="button" className="link" onClick={edits.retry}>重试</button>
        </p>
      )}
    </div>
  )
}
