import { useId, useState } from 'react'
import { newEventId, saveCalendar } from '../lib/icsfile.js'
import { AGAIN, beginProblem, calendarRuns, calendarWords, fileName, longAgo, NOT_MOVED, notInFile, notInWords, runsFile, SHARED } from '../lib/plancalendar.js'
import { calendarOf, dayNumber, isoOf } from '../lib/planfill.js'
import { beginsNow } from '../lib/planremind.js'
import { spanOf } from '../lib/planrest.js'
import { glue } from '../lib/words.js'
import Choices from './Choices.jsx'
import Drawer from './Drawer.jsx'

const VERSIONS = [
  { value: 'changed', label: 'With the changes' },
  { value: 'written', label: 'As written' },
]

/** The runs as a calendar file. What is in it, and what is not, is said before the button. */
const Runs = ({ check, result, given, leave, lastAt, from, canMove, started, onStarted, today, id, onId }) => {
  const dayId = useId()
  const aboutId = useId()
  const [version, setVersion] = useState('changed')
  const [typed, setTyped] = useState('')
  const [made, setMade] = useState(null)
  const { first } = spanOf(check)
  const week = from ?? first
  // The page has one start day, and its answer follows it: a day given here is given to the whole page. Before the start it may be a day to come.
  const own = from === null ? (dayNumber(started) === null ? '' : started) : (calendarOf(check, started, today)?.plan ?? '')
  const asksDay = onStarted !== null
  const problem = asksDay ? beginProblem(typed, { today, from }) : null
  const shown = typed || !own ? typed : from === null ? own : isoOf(beginsNow(dayNumber(own) + (week - first) * 7, dayNumber(today)))
  const type = (day) => {
    const isGood = day && !beginProblem(day, { today, from })
    setTyped(isGood ? '' : day)
    if (isGood) onStarted(isoOf(dayNumber(day) - (week - first) * 7))
  }
  const runsWith = (changed) => (own && !problem ? calendarRuns({ check, result, changed, given, leave, lastAt, from, started: own, today }) : null)
  const fitted = runsWith(true)
  // Under way, the answer to the weeks ahead is the plan as it is now. Before the start the runner chooses.
  const asks = from === null && (result.fit.changes.length > 0 || Boolean(fitted?.changed))
  const runs = asks && version === 'written' ? runsWith(false) : fitted
  const far = runs && from === null ? longAgo(check, own, today) : null
  const left = notInFile(check, from, leave)
  const which = JSON.stringify(runs)
  const make = () => {
    const name = id ?? newEventId()
    if (!id) onId(name)
    saveCalendar(runsFile(runs, { id: name }), fileName(runs.changed))
    setMade(which)
  }
  return (
    <>
      {asks && <Choices legend="Which runs?" columns="segments" options={VERSIONS} value={version} onChange={setVersion} />}
      {asksDay && (
        <div className="field">
          <label htmlFor={dayId}>The day week {week} starts</label>
          <p className="hint" id={`${dayId}-hint`}>
            {from === null ? 'Your plan has no dates that we could use. Each week is seven days from this one.' : 'Your plan has no dates that we could use. The answer above counts from this day too.'}
          </p>
          <input
            id={dayId}
            className="input"
            type="date"
            value={shown}
            aria-invalid={problem ? true : undefined}
            aria-describedby={`${dayId}-hint${problem ? ` ${dayId}-error` : ''}`}
            onChange={(event) => type(event.target.value)}
          />
          {problem && (
            <p className="field-error" id={`${dayId}-error`} role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
      {runs && !runs.events.length && (
        <p>
          {far ? 'So there is no file yet.' : runs.isBreak
            ? 'By these days your next run is two weeks or more after your last one, or has no run of the 30 days before it to be compared with. We give no distance then, so there is no file.'
            : 'No run is left for a calendar: each is on a day before today, or is left for later.'}
        </p>
      )}
      {far && <p>{glue(far)}</p>}
      {runs?.events.length > 0 && (
        <>
          <p id={aboutId}>{glue(calendarWords(runs, { noYear: from === null && onStarted === null && check.read.starts?.y === null }).join(' '))}</p>
          {canMove && <p>{NOT_MOVED}</p>}
          {left.length > 0 && (
            <Drawer label={notInWords(left)} open={left.length < 6}>
              <ul className="plain-list">
                {left.map((line) => (
                  <li key={line.id}>
                    {line.why} <span className="muted small">From the line: {line.text}</span>
                  </li>
                ))}
              </ul>
            </Drawer>
          )}
          <p className="muted small" id={`${aboutId}-shared`}>
            {SHARED}
          </p>
          <p className="muted small" id={`${aboutId}-again`}>
            {AGAIN}
          </p>
          <div className="entry-actions">
            <button type="button" className="button tonal compact" aria-describedby={`${aboutId} ${aboutId}-shared ${aboutId}-again`} onClick={make}>
              Download these runs
            </button>
            <p className="saved" role="status">
              {made === which ? 'File made. Import it into your calendar.' : ''}
            </p>
          </div>
        </>
      )}
    </>
  )
}

/**
 * The runs for the runner's calendar, one tap away. Under way it is the one place to take the plan along, and the copy buttons of the page are its `children`. `result` is the answer whose runs are shown, or null when the page gives no
 * distance: then there is no file of runs either. With `from` it is about the weeks ahead. `reminder` draws the weekly reminder of a kept
 * plan under the heading level it is given. `started` is the day week 1 starts, or '', and `onStarted` is null when the plan gives the day itself. `given`, `leave` and `lastAt` come with the answer (buildRest). With `canMove` the page also lays the plan out again for weeks away or a new race day (PlanAhead). `id` is the name the runs have in the calendar, null until the first file was made.
 */
const PlanCalendar = ({ check, result, given = null, leave = [], lastAt = null, from = null, canMove = false, started = '', onStarted = null, today, id, onId, reminder = null, children = null }) => {
  if (!result?.runs.length) {
    return (
      <>
        {children}
        {reminder?.('h3')}
      </>
    )
  }
  const runs = (
    <Drawer label="Put these runs in your calendar" className="drawer plan-calendar">
      <Runs key={from} check={check} result={result} given={given} leave={leave} lastAt={lastAt} from={from} canMove={canMove} started={started} onStarted={onStarted} today={today} id={id} onId={onId} />
    </Drawer>
  )
  if (from === null) return runs
  return (
    <section className="found plan-take">
      <h3 className="title">Take the plan with you</h3>
      {children}
      {runs}
      {reminder?.('h4')}
    </section>
  )
}

export default PlanCalendar
