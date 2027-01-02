import Answer from '../components/Answer.jsx'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { useTitle } from '../lib/hooks.js'
import { useAccuracy } from '../lib/queries.js'
import '../styles/pages/accuracy.css'

const QUESTION = 'How often are our race ranges right?'
const TRACK = 20

/**
 * All the races as one short lane: the part that finished inside our range is filled. The sentence above it says
 * the same two figures, so the drawing is hidden from a screen reader.
 */
const Share = ({ inside, races }) => (
  <figure className="lane" aria-hidden="true">
    <div className="lane-track short">
      <svg height={TRACK} focusable="false">
        <rect
          className="lane-fill"
          x="0"
          y="0"
          width={`${((inside / races) * 100).toFixed(2)}%`}
          height={TRACK}
          rx={TRACK / 2}
        />
      </svg>
    </div>
    <ul className="key">
      <li>
        <span className="swatch" />
        Inside our range <b>{inside}</b>
      </li>
      {races > inside && (
        <li>
          <span className="swatch rest" />
          Faster or slower <b>{races - inside}</b>
        </li>
      )}
    </ul>
  </figure>
)

const Accuracy = () => {
  useTitle('Our accuracy')
  const query = useAccuracy()

  if (query.isPending) return <Loading question={QUESTION} wide />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { ready, races, inside } = query.data
  const answer = ready
    ? {
        headline: `${inside} of ${races} races finished inside our range`,
        detail: races > inside ? `The other ${races - inside} finished faster or slower than we said.` : null,
      }
    : {
        headline: 'Not enough races yet',
        detail:
          'We publish this number once we have 20 races to compare with. Fewer than that could mislead you either way.',
      }

  return (
    <div className="page wide accuracy-page">
      <div className="column">
        <Answer question={QUESTION} answer={answer} highlight={ready && `${inside} of ${races}`}>
          {ready && races > 0 && <Share inside={inside} races={races} />}
        </Answer>
      </div>
      <div className="column aside">
        <section className="card bare">
          <h2 className="title">How we count</h2>
          <ul className="plain-list">
            <li>Before a race we give a range, from a fast time to a slow one.</li>
            <li>
              After the race the runner adds the official time. Without one we use the watch, but only if there was no
              stop.
            </li>
            <li>The range must come from before the race started. We never use one made afterwards.</li>
            <li>Misses count the same as hits. Sample runners are left out.</li>
            <li>Only the totals are public. No runner can be picked out.</li>
          </ul>
        </section>
      </div>
    </div>
  )
}

export default Accuracy
