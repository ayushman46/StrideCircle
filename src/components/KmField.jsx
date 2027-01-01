import { useId, useLayoutEffect, useRef } from 'react'

/** A distance in kilometres: a well with the unit inside it. The unit makes way for one that is typed: never "9 mi km". */
const KmField = ({ label, hint, value, onChange, error }) => {
  const id = useId()
  // A page can stand in the HTML before its scripts have run (the front page does), and somebody may have typed a
  // number by then. React would put its own number back at the next change, so it is told once what the box holds.
  const box = useRef(null)
  const taken = useRef(false)
  useLayoutEffect(() => {
    if (taken.current) return
    taken.current = true
    if (box.current.value !== value) onChange(box.current.value)
  }, [value, onChange])
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <div className="field-box">
        <input
          ref={box}
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={10}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined}
        />
        {!/\d\s*[a-z]/i.test(value) && (
          <span className="unit" aria-hidden="true">
            km
          </span>
        )}
      </div>
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export default KmField
