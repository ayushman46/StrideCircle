import Numbers from './Numbers.jsx'

const SURE = { high: 'fairly sure', medium: 'moderately sure', low: 'not very sure' }

// The first figure in a sentence, with its unit: "11.4 km", "49:10", "1 min 5 s per km".
const FIGURE = /\d(?:[\d.,:]*\d)?(?:\s?%|\s(?:km|h|min|s)\b)?(?:\s\d+\s(?:min|s)\b)?(?:\s(?:\/km|per km))?/

function split(headline, highlight) {
  if (!highlight) return null
  const text = typeof highlight === 'string' && headline.includes(highlight) ? highlight : headline.match(FIGURE)?.[0]
  if (!text) return null
  const at = headline.indexOf(text)
  return [headline.slice(0, at), text, headline.slice(at + text.length)]
}

/**
 * One answer: the question, the sentence, the reason, how sure it is, and the numbers behind it.
 * Every word comes from the engine. `highlight` puts the yellow on one figure: use it once per screen.
 */
const Answer = ({ question, answer, highlight = false, level = 1, children }) => {
  const Line = `h${level}`
  const parts = split(answer.headline, highlight)
  // The reason usually says how sure it is. Add a line only when it does not.
  const sure = answer.confidence && !/\bsure\b/.test(answer.detail ?? '') ? SURE[answer.confidence] : null

  return (
    <section className="answer">
      {question && <p className="question">{question}</p>}
      <Line className="answer-line">
        {parts ? (
          <>
            {parts[0]}
            <mark>{parts[1]}</mark>
            {parts[2]}
          </>
        ) : (
          answer.headline
        )}
      </Line>
      {children}
      {answer.detail && <p className="answer-detail">{answer.detail}</p>}
      {sure && answer.status === 'ok' && <p className="answer-sure">We are {sure} about this.</p>}
      {answer.caveat && <p className="answer-sure">{answer.caveat}</p>}
      <Numbers numbers={answer.numbers} />
    </section>
  )
}

export default Answer
