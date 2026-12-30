import { useId } from 'react'

/** Start to finish as one lane: the part the watch counted, and the part it left out. */
const StopLane = ({ timerSec, elapsedSec }) => {
  const id = useId()
  if (!elapsedSec || timerSec >= elapsedSec) return null
  const share = (timerSec / elapsedSec) * 100

  return (
    <figure className="lane" aria-hidden="true">
      <svg height="28" focusable="false">
        <defs>
          <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect className="lane-hatch-ground" width="8" height="8" />
            <line className="lane-hatch-line stop" x1="1.5" x2="1.5" y1="0" y2="8" />
          </pattern>
        </defs>
        <rect x="0" y="1" width="100%" height="26" fill={`url(#${id})`} />
        <rect className="lane-done" x="0" y="1" width={`${share.toFixed(2)}%`} height="26" />
        <line className="lane-edge" x1="0" x2="100%" y1="1" y2="1" />
        <line className="lane-edge" x1="0" x2="100%" y1="27" y2="27" />
      </svg>
    </figure>
  )
}

export default StopLane
