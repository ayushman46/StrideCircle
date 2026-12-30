import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import RunCredit from '../components/RunCredit.jsx'
import { formatDay, formatKm } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { usePlan } from '../lib/queries.js'
import '../styles/pages/plan.css'

const KIND = { rest: 'Rest', easy: 'Easy run', long: 'Longer run', quality: 'Faster run' }

const Plan = () => {
  useTitle('Simple plan')
  const query = usePlan()

  if (query.isPending) return <Loading />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { days, note } = query.data.plan

  return (
    <div className="page plan-page">
      <h1>A simple plan for the next 7 days</h1>
      <p className="lead">
        For weeks with no other plan. If you follow one, check its distances on <Link to="/today">Today</Link>.
      </p>
      {days?.length ? (
        <ol className="rows section">
          {days.map((day, index) => (
            <li className="plan-day" key={day.dateIso}>
              <span>{formatDay(day.dateIso, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              <div>
                <p className="row-head">
                  <span className="row-main">{KIND[day.kind] ?? day.kind}</span>
                  {day.km > 0 && <span className="row-figure">{formatKm(day.km * 1000)}</span>}
                </p>
                {/* Four rest days do not need the same sentence four times. */}
                {day.note && days.findIndex((other) => other.note === day.note) === index && (
                  <p className="row-sub">{day.note}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="lead">There is not enough to build a plan from yet. Answer the question on Today first.</p>
      )}
      {note && <p className="answer-sure">{note}</p>}
      <RunCredit />
    </div>
  )
}

export default Plan
