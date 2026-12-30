import { formatClock } from '../lib/format.js'

/** A past range as a thin lane, with the official time marked where it landed. */
const ResultLane = ({ lowSec, highSec, actualSec, inside }) => {
  const low = Math.min(lowSec, actualSec)
  const high = Math.max(highSec, actualSec)
  const pad = Math.max(1, (high - low) * 0.12)
  const pct = (sec) => ((sec - low + pad) / (high - low + 2 * pad)) * 100

  return (
    <figure className="lane inline">
      <svg height="30" aria-hidden="true" focusable="false">
        <rect className="lane-surface" x="0" y="5" width="100%" height="20" />
        <rect className="lane-done" x={`${pct(lowSec)}%`} y="5" width={`${pct(highSec) - pct(lowSec)}%`} height="20" />
        <svg className={inside ? 'lane-marker' : 'lane-marker over'} x={`${pct(actualSec)}%`} y="0">
          <rect x="-4" y="0" width="8" height="30" />
        </svg>
      </svg>
      <figcaption className="visually-hidden">
        Range {formatClock(lowSec)} to {formatClock(highSec)}, official time {formatClock(actualSec)}.
      </figcaption>
    </figure>
  )
}

export default ResultLane
