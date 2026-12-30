import { useId } from 'react'
import { formatKm } from '../lib/format.js'

const TOP = 30
const HEIGHT = 56
const BOTTOM = TOP + HEIGHT
// Room to the right of the last mark, wide enough for the plan's plate on a 360 px phone.
const ROOM = 1.46
// The scale holds still for ordinary plans, so the marker is what moves across the line.
const STILL = 1.75

const km = (value) => formatKm(value * 1000)

const tickStep = (max) => (max <= 25 ? 1 : max <= 60 ? 5 : 10)

function describe({ longestKm, limitKm, plannedKm, over }) {
  const parts = []
  if (longestKm) parts.push(`Longest recent run ${km(longestKm)}.`)
  parts.push(`Limit ${km(limitKm)}.`)
  if (plannedKm) parts.push(`Plan ${km(plannedKm)}, ${over ? 'past' : 'inside'} the limit.`)
  return parts.join(' ')
}

/** A track lane: how far you have run lately, where the limit is, and where today's plan lands. */
const DistanceLane = ({ longestKm, limitKm, plannedKm = null, over = false }) => {
  const id = useId()
  if (!limitKm) return null

  const max = Math.max(limitKm * STILL, (longestKm ?? 0) * ROOM, (plannedKm ?? 0) * ROOM)
  const pct = (value) => `${((value / max) * 100).toFixed(2)}%`
  const labelSide = (value) => (value / max > 0.5 ? 'end' : 'start')

  const step = tickStep(max)
  const ticks = Array.from({ length: Math.floor(max / step) }, (_, index) => (index + 1) * step)

  const text = plannedKm ? `Plan ${km(plannedKm)}` : ''
  const plate = 14 + text.length * 7.8
  // Behind the marker while it is inside the limit, ahead of it once it has crossed.
  const behind = !over && plannedKm / max > 0.28

  return (
    <figure className="lane">
      <svg height="116" aria-hidden="true" focusable="false">
        <defs>
          <pattern id={id} width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect className="lane-hatch-ground" width="12" height="12" />
            <line className="lane-hatch-line" x1="2.5" x2="2.5" y1="0" y2="12" />
          </pattern>
        </defs>

        <rect className="lane-surface" x="0" y={TOP} width="100%" height={HEIGHT} />
        {longestKm > 0 && <rect className="lane-done" x="0" y={TOP} width={pct(longestKm)} height={HEIGHT} />}
        {over && (
          <rect
            x={pct(limitKm)}
            y={TOP}
            width={pct(plannedKm - limitKm)}
            height={HEIGHT}
            fill={`url(#${id})`}
          />
        )}
        {ticks.map((value) => (
          <line
            key={value}
            className={value < (longestKm ?? 0) ? 'lane-tick on-fill' : 'lane-tick'}
            x1={pct(value)}
            x2={pct(value)}
            y1={BOTTOM - 8}
            y2={BOTTOM}
          />
        ))}
        <line className="lane-edge" x1="0" x2="100%" y1={TOP} y2={TOP} />
        <line className="lane-edge" x1="0" x2="100%" y1={BOTTOM} y2={BOTTOM} />

        <line className="lane-limit" x1={pct(limitKm)} x2={pct(limitKm)} y1={TOP - 8} y2={BOTTOM + 6} />
        <text
          className="lane-label"
          x={pct(limitKm)}
          y={TOP - 12}
          dx={labelSide(limitKm) === 'end' ? 3 : -3}
          textAnchor={labelSide(limitKm)}
        >
          Limit {km(limitKm)}
        </text>
        {longestKm > 0 && (
          <text
            className="lane-label"
            x={pct(longestKm)}
            y={BOTTOM + 22}
            dx={labelSide(longestKm) === 'end' ? -4 : 8}
            textAnchor={labelSide(longestKm)}
          >
            Longest lately {km(longestKm)}
          </text>
        )}

        {plannedKm && (
          <svg className={over ? 'lane-marker over' : 'lane-marker'} x={pct(plannedKm)} y="0">
            <line x1="0" x2="0" y1={TOP + 4} y2={BOTTOM - 4} />
            <rect x={behind ? -plate : 0} y={TOP + 12} width={plate} height="30" />
            <text x={behind ? -plate / 2 : plate / 2} y={TOP + 33} textAnchor="middle">
              {text}
            </text>
          </svg>
        )}
      </svg>
      <figcaption className="visually-hidden">{describe({ longestKm, limitKm, plannedKm, over })}</figcaption>
    </figure>
  )
}

export default DistanceLane
