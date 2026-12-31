import { useId, useRef, useState } from 'react'
import { useSendInvite } from '../lib/queries.js'
import Button from './Button.jsx'

const problem = (error) =>
  error?.code === 'bad_invite' ? 'That code did not work. Check it for typing mistakes, then try again.' : error?.message

/** A new account needs a code. Somebody who has been here before goes past it with `onReturning`. */
const InviteForm = ({ onReturning }) => {
  const id = useId()
  const [code, setCode] = useState('')
  const [empty, setEmpty] = useState(false)
  const send = useSendInvite()
  const input = useRef(null)
  const error = empty ? 'Type the code from your invitation.' : problem(send.error)

  const submit = (event) => {
    event.preventDefault()
    const clean = code.trim()
    setEmpty(!clean)
    // The button is switched off while it waits, which drops focus, so a wrong code goes back to the field.
    if (clean) send.mutate(clean, { onError: () => input.current?.focus() })
    else input.current?.focus()
  }

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor={id}>Invite code</label>
        <input
          id={id}
          ref={input}
          className="input"
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck="false"
          maxLength={100}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <div role="alert">
          {error && (
            <p className="field-error" id={`${id}-error`}>
              {error}
            </p>
          )}
        </div>
      </div>
      <div className="actions">
        <Button className="button" type="submit" busy={send.isPending}>
          Use this code
        </Button>
        <button type="button" className="link-button" onClick={onReturning}>
          I have been here before
        </button>
      </div>
    </form>
  )
}

export default InviteForm
