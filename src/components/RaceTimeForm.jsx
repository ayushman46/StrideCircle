import { useId, useState } from 'react'
import { RACES } from '../lib/constants.js'
import { useSaveProfile } from '../lib/queries.js'
import { EMPTY_TIME, isPlausible, toFields, toSeconds } from '../lib/time.js'
import Choices from './Choices.jsx'
import FormError from './FormError.jsx'
import TimeField from './TimeField.jsx'

const today = () => new Date().toLocaleDateString('en-CA')

const RaceTimeForm = ({ initial, submitLabel = 'Save my race time', onSaved, children }) => {
  const id = useId()
  const [distanceM, setDistanceM] = useState(initial?.distanceM ?? 5000)
  const [time, setTime] = useState(initial ? toFields(initial.timeSec) : EMPTY_TIME)
  const [date, setDate] = useState(initial?.date?.slice(0, 10) ?? '')
  const [latest] = useState(today)
  const [error, setError] = useState(null)
  const save = useSaveProfile()

  const submit = (event) => {
    event.preventDefault()
    const timeSec = toSeconds(time)
    if (!timeSec || !isPlausible(distanceM, timeSec)) {
      setError('That time does not fit the distance. Check the hours, minutes and seconds.')
      return
    }
    if (!date || date > latest) {
      setError('Choose the day you ran it. It cannot be in the future.')
      return
    }
    setError(null)
    save.mutate({ declaredRace: { distanceM, timeSec, date } }, { onSuccess: () => onSaved?.() })
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Choices legend="Distance" options={RACES} value={distanceM} onChange={setDistanceM} />
      <TimeField legend="Your finish time" value={time} onChange={setTime} />
      <div className="field">
        <label htmlFor={`${id}-date`}>Date</label>
        <input
          id={`${id}-date`}
          className="input"
          type="date"
          max={latest}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </div>
      <FormError error={error ?? save.error} />
      <div className="actions">
        <button className="button" type="submit" disabled={save.isPending}>
          {submitLabel}
        </button>
        {children}
      </div>
    </form>
  )
}

export default RaceTimeForm
