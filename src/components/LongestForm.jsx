import { useState } from 'react'
import { dayBefore, WHEN, whenFor } from '../lib/dates.js'
import { parseKm } from '../lib/format.js'
import { useSaveProfile } from '../lib/queries.js'
import Button from './Button.jsx'
import Choices from './Choices.jsx'
import FormError from './FormError.jsx'
import KmField from './KmField.jsx'

// The same limits as the server.
const LIMITS = { min: 0.5, max: 250 }

const LongestForm = ({ initialKm, initialAt, submitLabel = 'Save my longest run', onSaved, children }) => {
  const [km, setKm] = useState(initialKm ? String(initialKm) : '')
  const [when, setWhen] = useState(() => whenFor(initialAt))
  const [error, setError] = useState(null)
  const save = useSaveProfile()

  const submit = (event) => {
    event.preventDefault()
    const value = parseKm(km, LIMITS)
    if (!value) {
      setError('Enter a distance from 0.5 to 250 kilometres, such as 8 or 8.5.')
      return
    }
    setError(null)
    save.mutate(
      { declaredLongestKm: value, declaredLongestAt: dayBefore(when) },
      { onSuccess: () => onSaved?.() },
    )
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <KmField
        label="Your longest single run in the past month"
        hint="A good guess is fine."
        value={km}
        onChange={(value) => {
          setKm(value)
          setError(null)
        }}
        error={error}
      />
      <Choices legend="When was it?" options={WHEN} value={when} onChange={setWhen} columns="three wordy" />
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

export default LongestForm
