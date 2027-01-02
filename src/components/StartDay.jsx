import { useId, useState } from 'react'
import { dayProblem } from '../lib/planfill.js'
import { spanOf } from '../lib/planrest.js'
import '../styles/pages/start-day.css'

/**
 * "When does week 1 start?" for a kept plan. The day counts once the button is pressed, and not while it is being typed: the page would
 * move on under the field. `onUnknown` is for a runner who does not know yet, and `isOpened` says that a button brought it here: then the field has the focus.
 */
const StartDay = ({ check, from, started = '', today, onDay, onUnknown = null, unknownLabel = 'I do not know yet', isOpened = false }) => {
  const id = useId()
  const [typed, setTyped] = useState(started)
  const [problem, setProblem] = useState(null)
  const { first } = spanOf(check)
  return (
    <div className="start-day">
      <div className="field">
        <label htmlFor={id}>{from === null ? `When does week ${first} start?` : `When did week ${first} start?`}</label>
        <p className="hint" id={`${id}-hint`}>
          Often a Monday. Each week is seven days from there.
        </p>
        <input
          id={id}
          className="input"
          type="date"
          autoFocus={isOpened}
          value={typed}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint${problem ? ` ${id}-error` : ''}`}
          onChange={(event) => {
            setTyped(event.target.value)
            setProblem(null)
          }}
        />
        {problem && (
          <p className="field-error" id={`${id}-error`} role="alert">
            {problem}
          </p>
        )}
      </div>
      <div className="actions">
        <button
          type="button"
          className="button tonal compact"
          onClick={() => {
            const wrong = dayProblem(check, { started: typed, from: null, today })
            setProblem(wrong)
            if (!wrong) onDay(typed)
          }}
        >
          Use this day
        </button>
        {onUnknown && (
          <button type="button" className="link-button" onClick={onUnknown}>
            {unknownLabel}
          </button>
        )}
      </div>
    </div>
  )
}

export default StartDay
