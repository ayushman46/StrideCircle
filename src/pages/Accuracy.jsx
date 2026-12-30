import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { useTitle } from '../lib/hooks.js'
import { useAccuracy } from '../lib/queries.js'
import '../styles/pages/accuracy.css'

const QUESTION = 'How often are our race ranges right?'

const Accuracy = () => {
  useTitle('Our accuracy')
  const query = useAccuracy()

  if (query.isPending) return <Loading question={QUESTION} />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { ready, races, inside } = query.data

  return (
    <div className="page accuracy-page">
      <p className="question">{QUESTION}</p>
      {ready ? (
        <>
          <h1 className="answer-line">
            <mark>
              {inside} of {races}
            </mark>{' '}
            races finished inside our range
          </h1>
          {races > inside && (
            <p className="answer-detail">The other {races - inside} finished faster or slower than we said.</p>
          )}
        </>
      ) : (
        <>
          <h1 className="answer-line">Not enough races yet</h1>
          <p className="answer-detail">
            We publish this number once we have 20 races to compare with. Fewer than that could mislead
            you either way.
          </p>
        </>
      )}
      <section className="section">
        <h2>How we count</h2>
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
  )
}

export default Accuracy
