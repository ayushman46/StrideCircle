import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useToday } from '../lib/queries.js'
import { glue, layOut, painLine, painOf, restOf } from '../lib/words.js'
import Unsure from './Unsure.jsx'

/**
 * From the answer Today already asks for, for a signed-in runner: their own longest run of the past 30 days, and that answer itself
 * when their check-ins say not to run now: not at all, or not before the pain has gone (`wait`). Until Today has answered, or when it
 * cannot, nobody knows that (undefined), and this says so in place of any distance. `onPain` gets the limit that pain holds down there
 * (`painOf`), or null. `quiet` is for a page that shows a stop.
 */
const OwnToday = ({ onFound, onRest, onPain, quiet = false }) => {
  const today = useToday()
  const safe = today.data?.safe
  const km = safe?.longestKm
  const resting = safe && restOf(safe)
  useEffect(() => onRest(resting), [resting, onRest])
  useEffect(() => onPain(safe ? painOf(safe) : null), [safe, onPain])
  useEffect(() => {
    if (km > 0) onFound?.(km)
  }, [km, onFound])
  return safe || quiet ? null : <Unsure account={today} />
}

/** In place of every distance on a page, for a runner whom Today tells not to run. `pain` is that answer. */
export const RestNotice = ({ pain }) => (
  <section className="notice care">
    <h2 className="notice-title">{glue(pain.headline)}</h2>
    <p>{glue(layOut(pain).lead)}</p>
    <div className="actions">
      <Link className="button" to="/check-in">
        Tell us how it is now
      </Link>
    </div>
  </section>
)

/** Above an answer with distances, where pain holds the limit of Today down. No distance under it goes past that one. */
export const PainLine = ({ pain, children }) => (
  <p>
    <strong>{glue(painLine(pain))}</strong> {children}
    <Link to="/today">See Today</Link>
  </p>
)

export default OwnToday
