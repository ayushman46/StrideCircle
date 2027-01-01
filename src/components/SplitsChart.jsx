import { formatClock, formatDuration } from '../lib/format.js'
import Drawer from './Drawer.jsx'

// A sunken plot with one pebble per kilometre, the kilometre numbers under it.
const TOP = 34
const PLOT = 92
const MARK = 12
const STOPS = TOP + PLOT + 16
const FLOOR = STOPS + 16
const LABELS = FLOOR + 20

// Never more than twelve numbers, or they run into each other on a phone.
const STEPS = [1, 2, 5, 10, 20, 50]
const labelStep = (count) => STEPS.find((step) => count / step <= 12) ?? 100

/** One mark per kilometre. Higher is faster. */
const SplitsChart = ({ splits }) => {
  if (!splits || splits.length < 2) return null

  const times = splits.map((split) => split.sec)
  const fast = Math.min(...times)
  const slow = Math.max(...times)
  const average = times.reduce((sum, sec) => sum + sec, 0) / times.length
  // Never stretch a few seconds over the whole height: small differences should look small.
  const span = Math.max(slow - fast, 30)
  const middle = (slow + fast) / 2
  const y = (sec) => TOP + PLOT / 2 + ((sec - middle) / span) * PLOT
  const width = 100 / splits.length
  const step = labelStep(splits.length)
  const fastest = times.indexOf(fast)
  const slowest = times.indexOf(slow)
  const anchor = (index) => ((index + 0.5) * width < 15 ? 'start' : (index + 0.5) * width > 85 ? 'end' : 'middle')
  const labelX = (index) => {
    const side = anchor(index)
    return `${side === 'start' ? 0 : side === 'end' ? 100 : (index + 0.5) * width}%`
  }
  const stopped = splits.some((split) => split.pausedSec >= 10)

  return (
    <div className="splits">
      <svg height={LABELS + 6} aria-hidden="true" focusable="false">
        <rect className="split-ground" x="0" y="0" width="100%" height={FLOOR} rx="16" />
        <line className="split-average" x1="12" x2="100%" y1={y(average)} y2={y(average)} />
        {splits.map((split, index) => (
          <g key={split.km}>
            <rect className="split-hit" x={`${index * width}%`} y="0" width={`${width}%`} height={FLOOR}>
              <title>
                {`Kilometre ${split.km}: ${formatClock(split.sec)}${split.pausedSec >= 10 ? `, stopped ${formatDuration(split.pausedSec)}` : ''}`}
              </title>
            </rect>
            <rect
              className={index === fastest && slow > fast ? 'split-mark fast' : index === slowest && slow > fast ? 'split-mark slow' : 'split-mark'}
              pointerEvents="none"
              x={`${(index + 0.14) * width}%`}
              y={y(split.sec) - MARK / 2}
              width={`${0.72 * width}%`}
              height={MARK}
              rx={MARK / 2}
            />
            {split.pausedSec >= 10 && (
              <svg x={`${(index + 0.5) * width}%`} y={STOPS} overflow="visible">
                <rect className="split-stop" x="-4" y="-4" width="8" height="8" rx="1.5" />
              </svg>
            )}
            {(split.km % step === 0 || step === 1) && (
              <text className="split-text" x={`${(index + 0.5) * width}%`} y={LABELS} textAnchor="middle">
                {split.km}
              </text>
            )}
          </g>
        ))}
        <text
          className="split-text strong"
          x={labelX(fastest)}
          dx={anchor(fastest) === 'start' ? 10 : anchor(fastest) === 'end' ? -10 : 0}
          y={y(fast) - 13}
          textAnchor={anchor(fastest)}
        >
          {slow > fast ? `Fastest ${formatClock(fast)}` : formatClock(fast)}
        </text>
        {slow > fast && (
          <text
            className="split-text strong"
            x={labelX(slowest)}
            dx={anchor(slowest) === 'start' ? 10 : anchor(slowest) === 'end' ? -10 : 0}
            y={y(slow) + 23}
            textAnchor={anchor(slowest)}
          >
            {`Slowest ${formatClock(slow)}`}
          </text>
        )}
      </svg>
      <p className="caution-note">
        Each mark is one kilometre. Higher is faster. The thin line is your average.
        {slow > fast && ' The fastest and the slowest are named, and the slowest is hollow.'}
        {stopped && ' A small square means you stopped in that kilometre.'}
      </p>
      <Drawer label="Show every kilometre">
        {/* Very large text can make the table wider than a phone. It scrolls by itself, and the page stays put. */}
        <div className="table-scroll" role="region" aria-label="Every kilometre" tabIndex={0}>
          <table>
            <thead>
              <tr>
                <th scope="col">Kilometre</th>
                <th scope="col">Time</th>
                <th scope="col">Stopped</th>
                <th scope="col">Heart rate</th>
              </tr>
            </thead>
            <tbody>
              {splits.map((split) => (
                <tr key={split.km}>
                  <th scope="row">{split.km}</th>
                  <td>{formatClock(split.sec)}</td>
                  <td>{split.pausedSec == null ? 'Not known' : split.pausedSec ? formatDuration(split.pausedSec) : 'No'}</td>
                  <td>{split.avgHr ? Math.round(split.avgHr) : 'Not known'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Drawer>
    </div>
  )
}

export default SplitsChart
