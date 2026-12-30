import { Link } from 'react-router-dom'
import ErrorState from '../components/ErrorState.jsx'
import Loading from '../components/Loading.jsx'
import { formatDay } from '../lib/format.js'
import { useTitle } from '../lib/hooks.js'
import { usePlan } from '../lib/queries.js'

const KIND = { rest: 'Rest', easy: 'Easy run', long: 'Longer run', quality: 'Faster run' }

const Plan = () => {
  useTitle('Simple plan')
  const query = usePlan()

  if (query.isPending) return <Loading />
  if (!query.data) return <ErrorState error={query.error} onRetry={query.refetch} />

  const { days, note } = query.data.plan

  return (
    <div className="page">
      <h1>A simple plan for the next 7 days</h1>
      <p className="lead">
        For weeks when you have no other plan. If you follow Runna, Garmin Coach or a coach, keep to theirs and check
        each distance on <Link to="/today">Today</Link>.
      </p>
      {days?.length ? (
        <ol className="rows section">
          {days.map((day) => (
            <li className="plan-day" key={day.dateIso}>
              <span>{formatDay(day.dateIso, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              <span className="row-head">
                <span className="row-main">{KIND[day.kind] ?? day.kind}</span>
                {day.km > 0 && <span className="row-figure">{day.km} km</span>}
              </span>
              {day.note && <p className="row-sub">{day.note}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <p className="lead">There is not enough to build a plan from yet. Answer the question on Today first.</p>
      )}
      {note && <p className="answer-sure">{note}</p>}
    </div>
  )
}

export default Plan
