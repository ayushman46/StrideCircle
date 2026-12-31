import { glue, planWords } from '../lib/words.js'
import { GlyphInside, GlyphOver } from './icons.jsx'
import KmField from './KmField.jsx'

/**
 * The plan's distance, checked as it is typed. `answer` is the engine's answer for exactly that distance, or null
 * while it is on its way (`waiting`). What it says back always fills the same box, so the page holds still.
 */
const PlanInput = ({ value, onChange, answer, invalid, waiting = false, painful = false, failed = false }) => {
  const words = answer?.planned ? planWords(answer, painful) : null
  const over = Boolean(words) && answer.planned.level !== 'within'
  return (
    <div className="plan">
      <KmField
        label="What does your plan say today?"
        value={value}
        onChange={onChange}
        error={invalid ? 'Enter a distance in kilometres, such as 8 or 8.5.' : null}
      />
      <div className="plan-result" aria-live="polite">
        {words ? (
          <div className={over ? 'verdict over' : 'verdict'}>
            <span className="glyph small">{over ? <GlyphOver /> : <GlyphInside />}</span>
            <div>
              <p>
                <strong>{glue(words.strong)}</strong>
              </p>
              {words.rest && <p>{words.rest}</p>}
            </div>
          </div>
        ) : waiting ? (
          !failed && <p className="verdict idle">Checking that distance</p>
        ) : (
          !invalid && <p className="verdict idle">Type the distance from Runna, Garmin Coach or any other plan.</p>
        )}
      </div>
    </div>
  )
}

export default PlanInput
