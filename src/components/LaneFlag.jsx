import { useRef } from 'react'
import { useWidth } from '../lib/measure.js'

// In rem, so the flag grows with the reader's text size. It grows upwards, away from the lane: see .lane-flag in drawings.css.
const HEIGHT = 1.625
const PAD = 12
// The width of one character of the label, before it has been measured.
const ROUGH = 6.3

/**
 * The flag on a lane: a pill with a few words, centred on its place and held inside the drawing however near the
 * edge that place is. `at` is from 0 to 1 along the lane, `stage` the lane's width in px (null before it is known).
 * Drawn inside the lane's `svg.lane-marks`.
 */
const LaneFlag = ({ at, stage, label, value }) => {
  const words = useRef(null)
  const measured = useWidth(words)
  const plate = (measured ?? (label.length + value.length + 1) * ROUGH) + 2 * PAD
  const x = stage ? Math.min(Math.max(at * stage, plate / 2), stage - plate / 2) : `${(at * 100).toFixed(2)}%`
  return (
    <svg className="lane-flag" x={x} y="0">
      <g>
        <rect x={-plate / 2} y="0" width={plate} height={`${HEIGHT}rem`} rx={`${HEIGHT / 2}rem`} />
        <text ref={words} x="0" y="1.09375rem" textAnchor="middle">
          {label} <tspan>{value}</tspan>
        </text>
      </g>
    </svg>
  )
}

export default LaneFlag
