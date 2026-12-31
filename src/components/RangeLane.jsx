import { useId, useRef } from 'react'
import { formatClock } from '../lib/format.js'
import { useWidth } from '../lib/measure.js'
import LaneFlag from './LaneFlag.jsx'

const TRACK = 28
// The band keeps clear of both ends of the track. styles/drawings.css puts the words under its ends at the same 8%.
const START = 8
const END = 92

/**
 * The same lane, measured in time: a band that is densest at the likely time, fast on the left, slow on the right. It
 * fades out past both ends and has no edge there: a race can end outside the range, and some do.
 */
const RangeLane = ({ lowSec, midSec, highSec }) => {
  const id = useId()
  const stage = useRef(null)
  const width = useWidth(stage)
  const share = Math.min(1, Math.max(0, (midSec - lowSec) / Math.max(1, highSec - lowSec)))
  const mid = START + share * (END - START)

  return (
    <figure className="range">
      <div className="lane-stage" ref={stage} aria-hidden="true">
        <div className="lane-track">
          <svg height={TRACK} focusable="false">
            <defs>
              <linearGradient id={id}>
                <stop className="band-out" offset="0" />
                <stop className="band-end" offset={START / 100} />
                <stop className="band-mid" offset={(mid / 100).toFixed(3)} />
                <stop className="band-end" offset={END / 100} />
                <stop className="band-out" offset="1" />
              </linearGradient>
            </defs>
            <rect x="0" y="0" width="100%" height={TRACK} fill={`url(#${id})`} />
          </svg>
        </div>
        <svg className="lane-marks" focusable="false">
          <line className="lane-pin" x1={`${mid.toFixed(2)}%`} x2={`${mid.toFixed(2)}%`} y1="37.5" y2="78.5" />
          <LaneFlag at={mid / 100} stage={width} label="Likely" value={formatClock(midSec)} />
        </svg>
      </div>
      <p className="range-ends" aria-hidden="true">
        <span>
          Fast <b>{formatClock(lowSec)}</b>
        </span>
        <span>
          Slow <b>{formatClock(highSec)}</b>
        </span>
      </p>
      <figcaption className="visually-hidden">
        Fast end {formatClock(lowSec)}, likely {formatClock(midSec)}, slow end {formatClock(highSec)}.
      </figcaption>
    </figure>
  )
}

export default RangeLane
