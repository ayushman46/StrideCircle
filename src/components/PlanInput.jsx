import KmField from './KmField.jsx'

function compare({ jumpPct, level }, painful) {
  const gap =
    jumpPct === 0
      ? 'the same as your longest recent run.'
      : `${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'} than your longest recent run.`
  // With recent pain the advice is to rest or run less, so "inside the limit" would be the wrong thing to say.
  if (painful) return `That is ${gap}`
  return `${level === 'within' ? 'Inside the limit' : 'Past the limit'}: ${gap}`
}

/**
 * The plan's distance, checked as it is typed. `answer` is the engine's answer for exactly that distance, or null
 * while it is on its way (`waiting`).
 */
const PlanInput = ({ value, onChange, answer, invalid, waiting = false, painful = false, failed = false }) => {
  const planned = answer?.planned
  return (
    <div className="plan-input">
      <KmField
        label="What does your plan say today?"
        value={value}
        onChange={onChange}
        error={invalid ? 'Enter a distance in kilometres, such as 8 or 8.5.' : null}
      />
      <div className={planned && planned.level !== 'within' ? 'plan-result over' : 'plan-result'} aria-live="polite">
        {planned ? (
          <>
            <p>
              <strong>{compare(planned, painful)}</strong>
            </p>
            <p>{answer.headline}</p>
          </>
        ) : waiting ? (
          !failed && <p className="muted">Checking that distance</p>
        ) : (
          !invalid && <p className="muted">Type the distance from Runna, Garmin Coach or any other plan.</p>
        )}
      </div>
    </div>
  )
}

export default PlanInput
