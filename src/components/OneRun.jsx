import { formatKmExact } from '../lib/format.js'
import '../styles/one-run.css'

/** Beside a box with a distance that is hardly one run. There is no answer before it is changed, or the runner says that it was: one press, and never again for that number. */
const OneRun = ({ dist, unit, field, onYes }) => (
  <div className="one-run" role="status">
    {dist !== null && dist !== undefined && (
      <>
        <p>{formatKmExact(dist * 1000).replace('.0 ', ' ').replace('km', unit)} in one run? If it is a week’s total, type the longest single run.</p>
        <button type="button" className="button tonal compact" onClick={() => {
            onYes(dist)
            document.getElementById(field)?.focus()
          }}>
          Yes, one run
        </button>
      </>
    )}
  </div>
)

export default OneRun
