import type { Language } from '../api'

export function LanguageSelect({ value, onChange }: { value: Language; onChange: (language: Language) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Language)}>
      <option value="auto">自动判断</option>
      <option value="ja">日语</option>
      <option value="zh">中文</option>
      <option value="en">英语</option>
    </select>
  )
}
