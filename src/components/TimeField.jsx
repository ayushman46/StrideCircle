import { useId } from 'react'

const PARTS = [
  ['h', 'Hours', 2],
  ['m', 'Minutes', 2],
  ['s', 'Seconds', 2],
]

const TimeField = ({ legend, value, onChange }) => {
  const id = useId()
  return (
    <fieldset>
      <legend className="field-label">{legend}</legend>
      <div className="time-fields">
        {PARTS.map(([key, label, maxLength]) => (
          <label key={key} htmlFor={`${id}-${key}`}>
            {label}
            <input
              id={`${id}-${key}`}
              className="input"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={maxLength}
              placeholder="0"
              value={value[key]}
              onChange={(event) => onChange({ ...value, [key]: event.target.value.replace(/\D/g, '') })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export default TimeField
