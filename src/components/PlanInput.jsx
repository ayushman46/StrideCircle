import { glue, isPlanOver, planWords } from '../lib/words.js'
import Announce from './Announce.jsx'
import { GlyphInside, GlyphOver } from './icons.jsx'
import KmField from './KmField.jsx'

/**
 * The plan's distance, checked as it is typed. `answer` is the engine's answer for exactly that distance, or null
 * while it is on its way (`waiting`). What it says back always fills the same box, so the page holds still.
 */
export const PLAN_LABEL = 'What does your plan say today?'
export const PLAN_ERROR = 'Enter a distance in kilometres, such as 8 or 8.5.'

/** What the check says back, in a box of its own, for a page that puts the field somewhere else. */
export const PlanVerdict = ({ answer, invalid, waiting = false, painful = false, failed = false }) => {
  const words = answer?.planned ? planWords(answer, painful) : null
  const over = Boolean(words) && isPlanOver(answer.planned)
  return (
    <>
      <div className="plan-result">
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
      <Announce text={words ? [words.strong, words.rest].filter(Boolean).join(' ') : ''} />
    </>
  )
}

const PlanInput = ({ value, onChange, answer, invalid, waiting = false, painful = false, failed = false }) => (
  <div className="plan">
    <KmField label={PLAN_LABEL} value={value} onChange={onChange} error={invalid ? PLAN_ERROR : null} />
    <PlanVerdict answer={answer} invalid={invalid} waiting={waiting} painful={painful} failed={failed} />
  </div>
)

export default PlanInput
