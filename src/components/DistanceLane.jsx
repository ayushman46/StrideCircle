import { useId, useRef } from 'react'
import { formatKm, formatKmExact } from '../lib/format.js'
import { useWidth } from '../lib/measure.js'
import { isPastFlag } from '../lib/words.js'
import LaneFlag from './LaneFlag.jsx'

// The stage is 80 px tall: the flag on top, the 28 px track from 44 px down, and the pin standing a little proud.
const TRACK = 28
const MID = 44 + TRACK / 2
// Room to the right of the last mark, so the plan's ring never sits against the end of the lane.
const ROOM = 1.46
// The scale holds still for ordinary plans, so the ring is what moves along the lane.
const STILL = 1.75

const LIMIT = 'Limit'

const km = (value) => formatKm(value * 1000)
// Shown as the engine's sentence shows it, so that this figure plus 10% is always the limit beside it. The plan too:
// 10.15 km must not turn into 10.2.
const exactKm = (value) => formatKmExact(value * 1000)

function describe({ longestKm, limitKm, plannedKm, over, label }) {
  const parts = []
  if (longestKm) parts.push(`Longest recent run ${exactKm(longestKm)}.`)
  parts.push(`${label} ${km(limitKm)}.`)
  if (plannedKm) {
    const where = over ? 'past' : isPastFlag(plannedKm, limitKm) ? 'at' : 'inside'
    parts.push(`Plan ${exactKm(plannedKm)}, ${where} ${label === LIMIT ? 'the limit' : 'that'}.`)
  }
  return parts.join(' ')
}

/**
 * A lane: filled as far as you have run lately, a flag at the limit, and today's plan as a ring that crosses into
 * clay hatching when it is past the limit. Everything that depends on the distances is an SVG attribute, in per
 * cent of the lane, so nothing needs a style attribute. `label` is for a flag that is not the limit but less, such as
 * a short run while something hurts.
 */
const DistanceLane = ({ longestKm, limitKm, plannedKm = null, over = false, label = LIMIT }) => {
  const id = useId()
  const stage = useRef(null)
  const width = useWidth(stage)
  if (!limitKm) return null

  const max = Math.max(limitKm * STILL, (longestKm ?? 0) * ROOM, (plannedKm ?? 0) * ROOM)
  const pct = (value) => `${((value / max) * 100).toFixed(2)}%`

  return (
    <figure className={over ? 'lane over' : 'lane'}>
      <div className="lane-stage" ref={stage} aria-hidden="true">
        <div className="lane-track">
          <svg height={TRACK} focusable="false">
            <defs>
              <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
                <rect className="lane-hatch-ground" width="7" height="7" />
                <line className="lane-hatch-line" x1="1" x2="1" y1="0" y2="7" />
              </pattern>
            </defs>
            <rect className="lane-room" x="0" y="0" width={pct(limitKm)} height={TRACK} />
            {longestKm > 0 && (
              <rect className="lane-fill" x="0" y="0" width={pct(longestKm)} height={TRACK} rx={TRACK / 2} />
            )}
            {over && (
              <rect
                className="lane-over"
                x={pct(limitKm)}
                y="0"
                width={pct(plannedKm - limitKm)}
                height={TRACK}
                fill={`url(#${id})`}
              />
            )}
          </svg>
        </div>
        <svg className="lane-marks" focusable="false">
          <line className="lane-pin" x1={pct(limitKm)} x2={pct(limitKm)} y1="37.5" y2="78.5" />
          <LaneFlag at={limitKm / max} stage={width} label={label} value={km(limitKm)} />
          {plannedKm > 0 && (
            <svg className="lane-plan" x={pct(plannedKm)} y={MID}>
              <circle className="halo" r="17" />
              <circle className="ring" r="11.5" />
            </svg>
          )}
        </svg>
      </div>
      {(longestKm > 0 || plannedKm > 0) && (
        <ul className="key" aria-hidden="true">
          {longestKm > 0 && (
            <li>
              <span className="swatch" />
              Longest lately <b>{exactKm(longestKm)}</b>
            </li>
          )}
          {plannedKm > 0 && (
            <li>
              <span className={over ? 'swatch ring over' : 'swatch ring'} />
              Your plan <b>{exactKm(plannedKm)}</b>
            </li>
          )}
        </ul>
      )}
      <figcaption className="visually-hidden">{describe({ longestKm, limitKm, plannedKm, over, label })}</figcaption>
    </figure>
  )
}

export default DistanceLane
