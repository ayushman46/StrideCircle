import { glue } from '../lib/words.js'

// Out of four, and the last one is never filled: the most we ever say is "fairly sure".
const MARKS = { high: 3, medium: 2, low: 1 }

// The few words that say how sure, wherever the engine put them in its sentence.
const HOW = /\bwe are (?:only )?(?:fairly|moderately|not very) sure\b/i

/**
 * How sure we are, in the engine's own sentence. The marks repeat the words for the eye and are hidden from
 * a screen reader: they are not a score.
 */
const Sure = ({ text, confidence }) => {
  if (!text) return null
  const sentence = glue(text)
  const said = HOW.exec(sentence)
  const filled = MARKS[confidence] ?? 0
  return (
    <div className="sure">
      {filled > 0 && (
        <span className="sure-marks" aria-hidden="true">
          {[1, 2, 3, 4].map((mark) => (
            <span key={mark} className={mark > filled ? 'off' : undefined} />
          ))}
        </span>
      )}
      <p>
        {said ? (
          <>
            {sentence.slice(0, said.index)}
            <strong>{said[0]}</strong>
            {sentence.slice(said.index + said[0].length)}
          </>
        ) : (
          sentence
        )}
      </p>
    </div>
  )
}

export default Sure
