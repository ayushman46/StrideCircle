import { glue, layOut } from '../lib/words.js'
import Numbers from './Numbers.jsx'
import { StopWords } from './StopNotice.jsx'
import Sure from './Sure.jsx'

// The first figure in a sentence, with its unit: "11.4 km", "49:10", "1 min 5 s per km".
const FIGURE = /\d(?:[\d.,:]*\d)?(?:\s?%|\s(?:km|h|min|s)\b)?(?:\s\d+\s(?:min|s)\b)?(?:\s(?:\/km|per km))?/

function split(headline, highlight) {
  if (!highlight) return null
  const text = typeof highlight === 'string' && headline.includes(highlight) ? highlight : headline.match(FIGURE)?.[0]
  if (!text) return null
  const at = headline.indexOf(text)
  // A full stop or comma straight after the figure stays with it, so a line never begins with one.
  const after = headline.slice(at + text.length)
  const stop = /^[.,;:!?]+/.exec(after)?.[0] ?? ''
  return [headline.slice(0, at), text, stop, after.slice(stop.length)]
}

/**
 * One answer, as one card: the question, the sentence in the coach's voice, the drawing (`children`), the reason,
 * how sure it is, and the numbers behind it. Every word comes from the engine.
 *
 * `highlight` tints one figure in the sentence: use it once per screen.
 * `brief` is for the examples on the front page: true keeps the caution in the drawer, 'all' keeps the reason there
 * too. `scene` is a picture across the top of the card.
 */
const Answer = ({ question, answer, highlight = false, level = 1, brief = false, scene = null, children }) => {
  const Line = `h${level}`
  const headline = glue(answer.headline)
  const parts = split(headline, typeof highlight === 'string' ? glue(highlight) : highlight)
  const { lead, sure, sureTucked, minor, tucked } = layOut(answer, brief)
  const howSure = <Sure text={sure} confidence={answer.confidence} />

  return (
    <section className="card answer">
      {scene}
      <div className="answer-head">
        {question && <p className="eyebrow">{question}</p>}
        <Line className={level === 1 ? 'voice' : 'voice second'}>
          {parts ? (
            <>
              {parts[0]}
              <span className="keep">
                {/* No role: some screen readers say "highlighted" before the figure and again after it. */}
                <mark role="none">{parts[1]}</mark>
                {parts[2]}
              </span>
              {parts[3]}
            </>
          ) : (
            headline
          )}
        </Line>
      </div>
      {children}
      {(lead || minor || (sure && !sureTucked)) && (
        <div className="answer-body">
          {lead && (answer.status === 'stop' ? <StopWords detail={lead} /> : <p>{glue(lead)}</p>)}
          {!sureTucked && howSure}
          {minor && <p className="caution-note">{glue(minor)}</p>}
        </div>
      )}
      <Numbers numbers={answer.numbers} label={brief && tucked.length ? 'Show the numbers and cautions' : undefined}>
        {tucked.map((text) => (
          <p className="caution-note" key={text}>
            {glue(text)}
          </p>
        ))}
        {sureTucked && howSure}
      </Numbers>
    </section>
  )
}

export default Answer
