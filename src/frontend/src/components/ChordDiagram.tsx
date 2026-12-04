import { useEffect, useRef } from 'react'
import { SVGuitarChord, type Barre, type Finger } from 'svguitar'
import { fretString, type Voicing } from '../music/voicing'

const FRETS = 4

function draw(element: HTMLElement, voicing: Voicing) {
  const fretted = voicing.frets.filter((f) => f > 0)
  const highest = Math.max(0, ...fretted)
  const position = highest <= FRETS ? 1 : Math.min(...fretted)
  const relative = (fret: number) => fret - position + 1
  // svguitar numbers strings from 1 (high E) to 6 (low E).
  const stringNumber = (index: number) => 6 - index

  const barres: Barre[] = voicing.barres.flatMap((fret) => {
    const held = voicing.frets.flatMap((f, i) => (f === fret ? [i] : []))
    if (held.length < 2) return []
    return [{ fromString: stringNumber(held[0]), toString: stringNumber(held[held.length - 1]), fret: relative(fret), text: '1' }]
  })
  const covered = (fret: number, index: number) =>
    barres.some((b) => b.fret === relative(fret) && stringNumber(index) <= b.fromString && stringNumber(index) >= b.toString)

  const fingers: Finger[] = voicing.frets.flatMap((fret, index): Finger[] => {
    if (fret < 0) return [[stringNumber(index), 'x']]
    if (fret === 0) return [[stringNumber(index), 0]]
    if (covered(fret, index)) return []
    return [[stringNumber(index), relative(fret), voicing.fingers[index] ? String(voicing.fingers[index]) : '']]
  })

  const chart = new SVGuitarChord(element)
  chart
    .configure({
      strings: 6,
      frets: Math.max(FRETS, relative(highest)),
      position,
      color: 'var(--ink)',
      fingerColor: 'var(--accent)',
      fingerTextColor: 'var(--on-accent)',
      fingerTextSize: 26,
      fretLabelFontSize: 42,
      sidePadding: 0.18,
    })
    .chord({ fingers, barres })
    .draw()
  return chart
}

export function ChordDiagram({ voicing, name }: { voicing: Voicing; name: string }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = box.current!
    const chart = draw(element, voicing)
    return () => {
      chart.remove()
      element.replaceChildren()
    }
  }, [voicing])
  return <div ref={box} className="diagram" role="img" aria-label={`${name} 按法 ${fretString(voicing.frets)}`} />
}
