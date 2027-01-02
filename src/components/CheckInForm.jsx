import { useEffect, useId, useRef, useState } from 'react'
import { AREAS, PAIN, UNWELL, UNWELL_QUESTION } from '../lib/constants.js'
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
 * The first question stands alone, before anything about pain: chest pain, trouble breathing or feeling faint. "No"
 * is already chosen, so it costs a glance and no tap. "Yes" is the stop, whatever else is true: the rest of the form
 * goes away, and what to do is said at once, before anything is saved.
 * Two taps when nothing hurts: "None", then "Save check-in".
 * Effort is asked only for a run, because it is used only to explain that run. `about` says which run that is, on a
 * page that does not already show it.
 */
const CheckInForm = ({ runId = null, about = null, onSaved, onCancel }) => {
  const id = useId()
  const [unwell, setUnwell] = useState(false)
  const [pain, setPain] = useState(null)
  const [area, setArea] = useState(null)
  const [side, setSide] = useState(null)
  const [effort, setEffort] = useState(null)
  const [note, setNote] = useState('')
  const [error, setError] = useState(null)
  const save = useSaveCheckIn()
  const hurts = pain > 0
  const errorFor = (question) => (error?.about === question ? error : null)
  const form = useRef(null)

  // On a phone the question is out of sight above the pinned button, which then seemed to do nothing. Each press brings
  // it back, with the focus on its first answer: nothing is chosen by that.
  useEffect(() => {
    if (!error) return
    const group = form.current.querySelector('.field-error').closest('fieldset')
    group.querySelector('input').focus({ preventScroll: true })
    group.scrollIntoView({ block: 'start' })
  }, [error])

  // What was missing is being filled in, so it no longer says that it is missing.
  const answer = (set) => (value) => {
    set(value)
    setError(null)
  }

  const submit = (event) => {
    event.preventDefault()
    if (unwell) {
      setError(null)
      save.mutate({ runId, unwell: true, pain: 0, note: note.trim() || null }, { onSuccess: (result) => onSaved?.(result) })
      return
    }
    if (pain === null) {
      setError({ about: 'pain', message: 'Pick how it feels first. None is fine.' })
      return
    }
    if (hurts && !area) {
      setError({ about: 'area', message: 'Pick where it hurts, so we can tell if it keeps coming back.' })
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
    <form className="checkin" ref={form} onSubmit={submit} noValidate>
      <Choices legend={UNWELL_QUESTION} options={UNWELL} value={unwell} onChange={answer(setUnwell)} columns="two" />
      <div role="status">
        {unwell && (
          <div className="notice care stop-notice">
            <p className="notice-title">
              <strong>Stop running and get medical help now.</strong>
            </p>
            <p className="urgent">
              <strong>Call your local emergency number if you have chest pain, trouble breathing or feel faint.</strong>
            </p>
            <p>If you save this, we give no running advice until a doctor has said you can run again.</p>
          </div>
        )}
      </div>
      {!unwell && <Choices legend="Any pain?" options={PAIN} value={pain} onChange={answer(setPain)} error={errorFor('pain')} />}
      {!unwell && hurts && <Choices legend="Where?" options={AREAS} value={area} onChange={answer(setArea)} error={errorFor('area')} />}
      {!unwell && hurts && <Choices legend="Which side?" options={SIDES} value={side} onChange={setSide} columns="three" />}
      {!unwell && runId && (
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
            Saved with this check-in.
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
      <FormError error={save.error} id={`${id}-error`} />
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
