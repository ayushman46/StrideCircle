import { useState } from 'react'
import { parseKm } from '../lib/format.js'
import { useSaveProfile } from '../lib/queries.js'
import Choices from './Choices.jsx'
import FormError from './FormError.jsx'
import KmField from './KmField.jsx'

const WHEN = [
  { value: 3, label: 'This past week' },
  { value: 11, label: '1 to 2 weeks ago' },
  { value: 21, label: '2 to 4 weeks ago' },
]

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString()

const LongestForm = ({ initialKm = '', submitLabel = 'Save my longest run', onSaved, children }) => {
  const [km, setKm] = useState(initialKm ? String(initialKm) : '')
  const [when, setWhen] = useState(3)
  const [error, setError] = useState(null)
  const save = useSaveProfile()

  const submit = (event) => {
    event.preventDefault()
    const value = parseKm(km)
    if (!value) {
      setError('Enter a distance in kilometres, such as 8 or 8.5.')
      return
    }
    setError(null)
    save.mutate(
      { declaredLongestKm: value, declaredLongestAt: daysAgo(when) },
      { onSuccess: () => onSaved?.() },
    )
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <KmField
        label="Your longest single run in the past month"
        hint="A good guess is fine."
        value={km}
        onChange={setKm}
        error={error}
      />
      <Choices legend="When was it?" options={WHEN} value={when} onChange={setWhen} columns="three" />
      <FormError error={save.error} />
      <div className="actions">
        <button className="button" type="submit" disabled={save.isPending}>
          {submitLabel}
        </button>
        {children}
      </div>
    </form>
  )
}

export default LongestForm
