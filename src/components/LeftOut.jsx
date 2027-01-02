import { formatKm, formatRunDate } from '../lib/format.js'
import Drawer from './Drawer.jsx'

const MOST_LEFT_OUT = 10
const LEFT_OUT = {
  unsure: 'We have too few of your runs to tell whether one this fast was on foot.',
  walk: 'The speed looks more like a walk.',
  odd: 'The speed or length does not look like a run on foot.',
  race: 'You said that this was a race, so the answers use it.',
}

/** The recordings that no answer uses. The engine asks the runner to open one and say that it was a race: this is where. */
const LeftOut = ({ items, races, onRace, level = 2, className = 'card' }) => {
  const Title = `h${level}`
  return items.length > 0 && (
    <section className={className}>
      <Title className="title">Recordings that do not look like your runs</Title>
      <p>These do not look like the rest of your runs. If one was a race, say so, and the answers use it if it can be a run.</p>
      <div>
        {items.slice(0, MOST_LEFT_OUT).map(({ run, why }) => (
          <Drawer key={run.id} label={`${formatKm(run.distanceM)}, ${formatRunDate(run)}`}>
            <p>{LEFT_OUT[why]}</p>
            <label className="check">
              <input type="checkbox" checked={races.includes(run.id)} onChange={(event) => onRace(run.id, event.target.checked)} />
              <span>This was a race</span>
            </label>
          </Drawer>
        ))}
      </div>
      {items.length > MOST_LEFT_OUT && <p className="muted small">And {items.length - MOST_LEFT_OUT} more, older than these.</p>}
    </section>
  )
}

export default LeftOut
