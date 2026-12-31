import { formatClock } from '../lib/format.js'

// Closer than this, in per cent of the lane, and two labels would run into each other.
const CLEAR = 17

/** A past range as a thin lane, with the official time marked where it landed: pine inside the range, clay outside. */
const ResultLane = ({ lowSec, highSec, actualSec, inside }) => {
  const low = Math.min(lowSec, actualSec)
  const high = Math.max(highSec, actualSec)
  const pad = Math.max(1, (high - low) * 0.12)
  const at = (sec) => ((sec - low + pad) / (high - low + 2 * pad)) * 100
  const pct = (sec) => `${at(sec).toFixed(2)}%`
  const clear = (sec) => Math.abs(at(sec) - at(actualSec)) >= CLEAR

  return (
    <figure className={inside ? 'result' : 'result missed'}>
      <svg height="50" aria-hidden="true" focusable="false">
        <rect className="result-track" x="0" y="8" width="100%" height="12" rx="6" />
        <rect className="result-band" x={pct(lowSec)} y="8" width={`${(at(highSec) - at(lowSec)).toFixed(2)}%`} height="12" rx="6" />
        <circle className="result-halo" cx={pct(actualSec)} cy="14" r="13" />
        <circle className="result-at" cx={pct(actualSec)} cy="14" r="10" />
        {clear(lowSec) && (
          <text className="result-end" x={pct(lowSec)} y="45" textAnchor="middle">
            {formatClock(lowSec)}
          </text>
        )}
        {clear(highSec) && (
          <text className="result-end" x={pct(highSec)} y="45" textAnchor="middle">
            {formatClock(highSec)}
          </text>
        )}
        <text className="result-end at" x={pct(actualSec)} y="45" textAnchor="middle">
          {formatClock(actualSec)}
        </text>
      </svg>
      <figcaption className="visually-hidden">
        Range {formatClock(lowSec)} to {formatClock(highSec)}, official time {formatClock(actualSec)}.
      </figcaption>
    </figure>
  )
}

export default ResultLane
