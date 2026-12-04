import type { CapoOption, KeyChange } from '../music/capo'
import { clock } from './BarItem'

export const capoText = (capo: number) =>
  capo > 0 ? `Capo 夹 ${capo} 品` : capo === 0 ? '不用 Capo' : `全部弦降 ${-capo} 个半音`

const percent = (share: number) => `${Math.round(share * 100)}%`

interface Props {
  options: CapoOption[]
  /** The single position in use, or null while following the key-change plan. */
  capo: number | null
  plan: KeyChange | null
  recommended: number
  tuneDown: { semitones: number; easyShare: number } | null
  onChange: (capo: number | null) => void
}

export const planText = (plan: KeyChange) =>
  `${capoText(plan.before)}，${clock(plan.at)} 起${plan.after > plan.before ? '改' : ''}夹 ${plan.after} 品`

export function CapoBar({ options, capo, plan, recommended, tuneDown, onChange }: Props) {
  const chosen = options.find((o) => o.capo === capo)
  // Keep a tuned-down choice listed even if simplifying chords removes the suggestion.
  const lowered = capo !== null && capo < 0 ? capo : tuneDown ? -tuneDown.semitones : null
  const following = capo === null && plan !== null
  const reason = following
    ? `歌曲后段升调，中途挪一下 capo，指型就能保持简单：${percent(plan.easyShare)} 的时间是开放和弦`
    : chosen
    ? `${percent(chosen.easyShare)} 的时间是开放和弦${chosen.hard.length ? `，较难的有 ${chosen.hard.slice(0, 4).join('、')}` : ''}`
    : tuneDown
      ? `${percent(tuneDown.easyShare)} 的时间是开放和弦；弹之前先把六根弦一起调低`
      : ''
  return (
    <section className="capo" aria-label="变调夹">
      <div className="capo-main">
        <strong>{following ? planText(plan) : capoText(capo!)}</strong>
        {(following || (!plan && capo === recommended)) && <span className="badge">推荐</span>}
        <span className="muted">{reason}</span>
      </div>
      <div className="capo-choices">
        {plan && (
          <button type="button" aria-pressed={following} onClick={() => onChange(null)}>
            中途换 capo
            <small>{percent(plan.easyShare)}</small>
          </button>
        )}
        {options.slice(0, 3).map((o) => (
          <button key={o.capo} type="button" aria-pressed={o.capo === capo} onClick={() => onChange(o.capo)}>
            {o.capo === 0 ? '不夹' : `${o.capo} 品`}
            <small>{percent(o.easyShare)}</small>
          </button>
        ))}
        <label>
          其他
          <select value={capo ?? 'plan'} onChange={(e) => onChange(e.target.value === 'plan' ? null : Number(e.target.value))}>
            {plan && <option value="plan">中途换 capo</option>}
            {[...options].sort((a, b) => a.capo - b.capo).map((o) => (
              <option key={o.capo} value={o.capo}>
                {capoText(o.capo)}
              </option>
            ))}
            {lowered !== null && <option value={lowered}>{capoText(lowered)}</option>}
          </select>
        </label>
      </div>
      {tuneDown && !plan && capo !== -tuneDown.semitones && (
        <p className="tip">
          这首歌{capoText(-tuneDown.semitones)}会简单很多（开放和弦 {percent(tuneDown.easyShare)}）。
          <button type="button" className="link" onClick={() => onChange(-tuneDown.semitones)}>
            用这种弹法
          </button>
        </p>
      )}
    </section>
  )
}
