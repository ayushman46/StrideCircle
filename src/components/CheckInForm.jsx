import { useId, useState } from 'react'
import { AREAS, PAIN } from '../lib/constants.js'
import { useSaveCheckIn } from '../lib/queries.js'
import Button from './Button.jsx'
import Choices from './Choices.jsx'
import Drawer from './Drawer.jsx'
import FormError from './FormError.jsx'

const SIDES = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
  { value: 'both', label: 'Both' },
]

const EFFORT = Array.from({ length: 10 }, (_, index) => ({ value: index + 1, label: String(index + 1) }))

/**
 * Two taps when nothing hurts: "None", then "Save check-in".
 * Effort is asked only for a run, because it is used only to explain that run. `about` says which run that is, on a
 * page that does not already show it.
 */
const CheckInForm = ({ runId = null, about = null, onSaved, onCancel }) => {
  const id = useId()
  const [pain, setPain] = useState(null)
  const [area, setArea] = useState(null)
  const [side, setSide] = useState(null)
  const [effort, setEffort] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const save = useSaveCheckIn()
  const hurts = pain > 0

  // What was missing is being filled in, so it no longer says that it is missing.
  const answer = (set) => (value) => {
    set(value)
    setError(null)
  }

  const submit = (event) => {
    event.preventDefault()
    if (pain === null) {
      setError('Pick how it feels first. None is fine.')
      return
    }
    if (hurts && !area) {
      setError('Pick where it hurts, so we can tell if it keeps coming back.')
      return
    }
    setError(null)
    save.mutate(
      {
        runId,
        pain,
        area: hurts ? area : null,
        side: hurts ? side : null,
        effort: runId ? effort : null,
        note: note.trim() || null,
      },
      { onSuccess: (result) => onSaved?.(result) },
    )
  }

  return (
    <form className="checkin" onSubmit={submit} noValidate>
      <Choices legend="Any pain?" options={PAIN} value={pain} onChange={answer(setPain)} />
      {hurts && (
        <>
          <Choices legend="Where?" options={AREAS} value={area} onChange={answer(setArea)} />
          <Choices legend="Which side?" options={SIDES} value={side} onChange={setSide} columns="three" />
        </>
      )}
      {runId && (
        <div>
          {about}
          <Choices
            legend="How hard was the run? Optional"
            options={EFFORT}
            value={effort}
            onChange={setEffort}
            columns="five"
          />
          <p className="scale-ends">
            <span>1 is very easy</span>
            <span>10 is all you had</span>
          </p>
        </div>
      )}
      <Drawer label="Add a note">
        <div className="field">
          <label htmlFor={`${id}-note`}>Note</label>
          <p className="hint" id={`${id}-hint`}>
            Only you see this. It is never sent to AI.
          </p>
          <textarea
            id={`${id}-note`}
            className="input"
            rows="3"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            aria-describedby={`${id}-hint`}
          />
        </div>
      </Drawer>
      <FormError error={error ?? save.error} />
      <div className="checkin-save actions">
        <Button className="button" type="submit" busy={save.isPending}>
          Save check-in
        </Button>
        {onCancel && (
          <button type="button" className="link-button" onClick={onCancel}>
            Not now
          </button>
        )}
      </div>
    </form>
  )
}

export default CheckInForm
