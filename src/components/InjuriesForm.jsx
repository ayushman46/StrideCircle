import { useState } from 'react'
import { AREAS } from '../lib/constants.js'
import { useSaveProfile } from '../lib/queries.js'
import Button from './Button.jsx'
import Choices from './Choices.jsx'
import FormError from './FormError.jsx'

const InjuriesForm = ({ initial = [], submitLabel = 'Save past injuries', onSaved, children }) => {
  const [areas, setAreas] = useState(initial)
  const save = useSaveProfile()

  const submit = (event) => {
    event.preventDefault()
    save.mutate({ pastInjuries: areas }, { onSuccess: () => onSaved?.() })
  }

  return (
    <form className="stack" onSubmit={submit}>
      <Choices
        legend="Where have you been injured before?"
        hint="Pick any that made you miss runs. Leave them all blank if none."
        options={AREAS}
        value={areas}
        onChange={setAreas}
        multiple
      />
      {/* A statement, not a question: nothing about a runner's health is asked for or kept. */}
      <p className="notice">
        If you have a heart condition, or have been told to be careful with exercise, ask a doctor before running
        harder. We do not ask about your health here and keep nothing about it.
      </p>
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

export default InjuriesForm
