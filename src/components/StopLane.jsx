import { useId } from 'react'

const TRACK = 20

/** Start to finish as one short lane: the part the watch counted, and the part it left out. */
const StopLane = ({ timerSec, elapsedSec }) => {
  const id = useId()
  if (!elapsedSec || timerSec >= elapsedSec) return null
  const share = (timerSec / elapsedSec) * 100

  return (
    <figure className="lane" aria-hidden="true">
      <div className="lane-track short">
        <svg height={TRACK} focusable="false">
          <defs>
            <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
              <rect className="lane-hatch-ground stop" width="7" height="7" />
              <line className="lane-hatch-line stop" x1="1" x2="1" y1="0" y2="7" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="100%" height={TRACK} fill={`url(#${id})`} />
          <rect className="lane-fill" x="0" y="0" width={`${share.toFixed(2)}%`} height={TRACK} rx={TRACK / 2} />
        </svg>
      </div>
    </figure>
  )
}

export default StopLane
