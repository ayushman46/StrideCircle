import { useState } from 'react'
import { AREAS } from '../lib/constants.js'
import { useSaveProfile } from '../lib/queries.js'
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

export default InjuriesForm
