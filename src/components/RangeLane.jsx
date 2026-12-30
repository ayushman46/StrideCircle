import { formatClock } from '../lib/format.js'

const TOP = 34
const HEIGHT = 44
const BOTTOM = TOP + HEIGHT
const START = 12
const END = 88

/** The same lane, measured in time: fast on the left, slow on the right, the likely time marked. */
const RangeLane = ({ lowSec, midSec, highSec }) => {
  const span = Math.max(1, highSec - lowSec)
  const mid = START + ((midSec - lowSec) / span) * (END - START)
  const likely = `Likely ${formatClock(midSec)}`
  const plate = 16 + likely.length * 8

  return (
    <figure className="lane">
      <svg height="106" aria-hidden="true" focusable="false">
        <rect className="lane-surface" x="0" y={TOP} width="100%" height={HEIGHT} />
        <rect className="lane-done" x={`${START}%`} y={TOP} width={`${END - START}%`} height={HEIGHT} />
        <line className="lane-edge" x1="0" x2="100%" y1={TOP} y2={TOP} />
        <line className="lane-edge" x1="0" x2="100%" y1={BOTTOM} y2={BOTTOM} />
        <text className="lane-label" x={`${START}%`} y={BOTTOM + 22}>
          Fast {formatClock(lowSec)}
        </text>
        <text className="lane-label" x={`${END}%`} y={BOTTOM + 22} textAnchor="end">
          Slow {formatClock(highSec)}
        </text>
        <svg className="lane-marker" x={`${mid.toFixed(2)}%`} y="0">
          <line x1="0" x2="0" y1="2" y2={BOTTOM} />
          <rect x={-plate / 2} y="0" width={plate} height="28" />
          <text x="0" y="20" textAnchor="middle">
            {likely}
          </text>
        </svg>
      </svg>
      <figcaption className="visually-hidden">
        Fast end {formatClock(lowSec)}, likely {formatClock(midSec)}, slow end {formatClock(highSec)}.
      </figcaption>
    </figure>
  )
}

export default RangeLane
