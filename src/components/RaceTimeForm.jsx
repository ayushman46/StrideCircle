import { useId, useState } from 'react'
import { RACES } from '../lib/constants.js'
import { localDay, raceDateProblem } from '../lib/dates.js'
import { useSaveProfile } from '../lib/queries.js'
import { EMPTY_TIME, timeProblem, toFields, toSeconds } from '../lib/time.js'
import Button from './Button.jsx'
import Choices from './Choices.jsx'
import FormError from './FormError.jsx'
import TimeField from './TimeField.jsx'

const RaceTimeForm = ({ initial, submitLabel = 'Save my race time', onSaved, children }) => {
  const id = useId()
  const [distanceM, setDistanceM] = useState(initial?.distanceM ?? 5000)
  const [time, setTime] = useState(initial ? toFields(initial.timeSec) : EMPTY_TIME)
  const [date, setDate] = useState(initial?.date?.slice(0, 10) ?? '')
  const [latest] = useState(() => localDay(new Date()))
  const [errors, setErrors] = useState({})
  const save = useSaveProfile()

  const submit = (event) => {
    event.preventDefault()
    const found = { time: timeProblem(distanceM, time), date: raceDateProblem(date) }
    setErrors(found)
    if (found.time || found.date) return
    save.mutate({ declaredRace: { distanceM, timeSec: toSeconds(time), date } }, { onSuccess: () => onSaved?.() })
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Choices legend="Race distance" options={RACES} value={distanceM} onChange={setDistanceM} />
      <TimeField
        legend="Your finish time"
        value={time}
        onChange={(value) => {
          setTime(value)
          setErrors((found) => ({ ...found, time: null }))
        }}
        error={errors.time}
      />
      <div className="field">
        <label htmlFor={`${id}-date`}>Date</label>
        <p className="hint" id={`${id}-hint`}>
          Only races from the past 90 days count.
        </p>
        <input
          id={`${id}-date`}
          className="input"
          type="date"
          max={latest}
          value={date}
          onChange={(event) => {
            setDate(event.target.value)
            setErrors((found) => ({ ...found, date: null }))
          }}
          aria-invalid={errors.date ? true : undefined}
          aria-describedby={errors.date ? `${id}-hint ${id}-error` : `${id}-hint`}
        />
        {errors.date && (
          <p className="field-error" id={`${id}-error`} role="alert">
            {errors.date}
          </p>
        )}
      </div>
      <FormError error={save.error} />
      <div className="actions">
        <Button className="button" type="submit" busy={save.isPending}>
          {submitLabel}
        </Button>
        {children}
      </div>
    </form>
  )
}

export default RaceTimeForm
