import { useId } from 'react'

/**
 * A labelled group of choices. `multiple` turns radios into checkboxes and `value` into an array.
 * `columns` is two, three, four or five across, or 'segments' for one pill with a few short choices in it.
 * `errorId` is the id of what is wrong with the answer, while something is.
 * Add 'wordy' to three across when each is a few words: 'three wordy'.
 */
const Choices = ({ legend, hint, options, value, onChange, columns = 'four', multiple = false, hideLegend = false, errorId }) => {
  const name = useId()
  const hintId = `${name}-hint`
  const isOn = (option) => (multiple ? value.includes(option) : value === option)
  const pick = (option) => {
    if (!multiple) return onChange(option)
    return onChange(isOn(option) ? value.filter((item) => item !== option) : [...value, option])
  }

  return (
    <fieldset aria-describedby={[hint && hintId, errorId].filter(Boolean).join(' ') || undefined}>
      <legend className={hideLegend ? 'visually-hidden' : 'field-label'}>{legend}</legend>
      {hint && (
        <p className="hint" id={hintId}>
          {hint}
        </p>
      )}
      <div className={`choices ${columns}`}>
        {options.map((option) => (
          <label className="choice" key={String(option.value)}>
            <input
              type={multiple ? 'checkbox' : 'radio'}
              name={name}
              checked={isOn(option.value)}
              onChange={() => pick(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export default Choices
