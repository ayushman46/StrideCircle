import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import { GlyphMoon, GlyphRun } from '../components/icons.jsx'
import Loading from '../components/Loading.jsx'
import PainAnswer from '../components/PainAnswer.jsx'
import RunCredit from '../components/RunCredit.jsx'
import { RestScene } from '../components/Scenes.jsx'
import Stale from '../components/Stale.jsx'
import { localDay } from '../lib/dates.js'
import { formatDay, formatKm } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { usePlan } from '../lib/queries.js'
import { glue } from '../lib/words.js'
import '../styles/pages/plan.css'

const KIND = { rest: 'Rest', easy: 'Easy run', long: 'Longer run', quality: 'Faster run' }

/** "6.5 km" with the figure strong and the unit quiet. The words stay the same. */
const Km = ({ km }) => {
  const [figure, ...unit] = formatKm(km * 1000).split(' ')
  return (
    <span className="plan-km">
      <b>{figure}</b> {unit.join(' ')}
    </span>
  )
}

// The first sentence of the note is what the week comes to. Sentences end at a full stop followed by a capital.
function split(note) {
  const end = note.search(/\.\s+(?=[A-Z])/)
  return end < 0 ? [note, null] : [note.slice(0, end + 1), note.slice(end + 1).trim()]
}

/** What the week comes to, in the engine's own words. Clay when it comes to rest. */
const Week = ({ note, resting }) => {
  const [first, more] = split(glue(note))
  if (resting) {
    return (
      <section className="notice care">
        <div className="notice-head">
          <span className="glyph">
            <GlyphMoon />
          </span>
          <h2 className="notice-title">{first}</h2>
        </div>
        {more && <p>{more}</p>}
        <p>
          <Link to="/check-in">Tell us how it is now</Link>
        </p>
      </section>
    )
  }
  return (
    <section className="card plan-week">
      <p className="eyebrow">This week</p>
      <h2 className="title">{first}</h2>
      {more && <p>{more}</p>}
    </section>
  )
}

const Plan = () => {
  useTitle('Simple plan')
  const query = usePlan()

  if (query.isPending) return <Loading wide />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { days, note, status, headline, detail } = query.data.plan
  const intro = (
    <div className="page-intro span">
      <h1>A simple plan for the next 7 days</h1>
      <p className="lead">
        For weeks with no other plan. If you follow one, check its distances on <Link to="/today">Today</Link>, or{' '}
        <Link to="/plan-check">check the whole plan</Link>.
      </p>
    </div>
  )

  // A chest check-in: no plan, and the same words as on Today.
  if (status === 'stop') {
    return (
      <div className="page plan-page">
        {intro}
        <PainAnswer pain={{ status, headline, detail }} />
      </div>
    )
  }

  if (!days?.length) {
    return (
      <div className="page plan-page">
        {intro}
        <section className="card">
          <p>There is not enough to build a plan from yet. Answer the question on Today first.</p>
          {note && <p className="caution-note">{note}</p>}
        </section>
        <RunCredit />
      </div>
    )
  }

  const resting = days.every((day) => !(day.km > 0))
  const today = localDay(new Date())

  return (
    <div className="page wide plan-page">
      {intro}
      <Stale query={query} />
      {/* Read before the days, and beside them on a desk. */}
      {note && (
        <div className="column aside">
          <Week note={note} resting={resting} />
        </div>
      )}
      <div className="column">
        <section className="card answer">
          {resting && <RestScene />}
          <ol className="plan-days">
            {days.map((day, index) => (
              <li
                className={`plan-day ${day.kind in KIND ? day.kind : 'easy'}${day.dateIso === today ? ' today' : ''}`}
                aria-current={day.dateIso === today ? 'date' : undefined}
                key={day.dateIso}
              >
                <span className={day.kind === 'rest' ? 'glyph night' : 'glyph'}>
                  {day.kind === 'rest' ? <GlyphMoon /> : <GlyphRun />}
                </span>
                <div className="plan-what">
                  <span className="plan-date">
                    {day.dateIso === today && <span className="plan-today">Today, </span>}
                    {formatDay(day.dateIso, { weekday: 'short', day: 'numeric', month: 'short' })}
                  </span>
                  <b>{KIND[day.kind] ?? day.kind}</b>
                  {/* Four rest days do not need the same sentence four times. */}
                  {day.note && days.findIndex((other) => other.note === day.note) === index && (
                    <span className="plan-hint">{day.note}</span>
                  )}
                </div>
                {day.km > 0 && <Km km={day.km} />}
              </li>
            ))}
          </ol>
        </section>
        <RunCredit />
      </div>
    </div>
  )
}

export default Plan
