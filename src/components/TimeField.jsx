import { useId, useRef } from 'react'
import { parseClock } from '../lib/time.js'

const PARTS = [
  ['h', 'Hours'],
  ['m', 'Minutes'],
  ['s', 'Seconds'],
]

const TimeField = ({ legend, hint, value, onChange, error }) => {
  const id = useId()
  const group = useRef(null)
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined

  // "1:52:03" pasted into any box fills all three.
  const paste = (event) => {
    const time = parseClock(event.clipboardData.getData('text'))
    if (!time) return
    event.preventDefault()
    onChange(time)
  }

  // Typing a colon moves on, the way the time is written down.
  const next = (event, index) => {
    if (event.key !== ':') return
    event.preventDefault()
    group.current?.querySelectorAll('input')[index + 1]?.focus()
  }

  return (
    <fieldset ref={group} aria-describedby={describedBy}>
      <legend className="field-label">{legend}</legend>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <div className="time-fields">
        {PARTS.map(([key, label], index) => (
          <label key={key} htmlFor={`${id}-${key}`}>
            {label}
            <input
              id={`${id}-${key}`}
              className="input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={key === 'm' ? 3 : 2}
              placeholder="0"
              value={value[key]}
              onPaste={paste}
              onKeyDown={(event) => next(event, index)}
              onChange={(event) => onChange({ ...value, [key]: event.target.value.replace(/\D/g, '') })}
              aria-invalid={error ? true : undefined}
            />
          </label>
        ))}
      </div>
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}

export default TimeField
