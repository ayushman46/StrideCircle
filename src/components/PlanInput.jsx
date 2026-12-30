import KmField from './KmField.jsx'

function compare({ jumpPct, level }) {
  const place = level === 'within' ? 'Inside the limit' : 'Past the limit'
  if (jumpPct === 0) return `${place}: the same as your longest recent run.`
  return `${place}: ${Math.abs(jumpPct)}% ${jumpPct > 0 ? 'longer' : 'shorter'} than your longest recent run.`
}

/** The plan's distance, checked as it is typed. `answer` is the engine's answer for that distance. */
const PlanInput = ({ value, onChange, answer, invalid }) => {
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
              <strong>{compare(planned)}</strong>
            </p>
            <p>{answer.headline}</p>
          </>
        ) : (
          !invalid && <p className="muted">Type the distance from Runna, Garmin Coach or any other plan.</p>
        )}
      </div>
    </div>
  )
}

export default PlanInput
