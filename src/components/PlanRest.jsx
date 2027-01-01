import { useEffect, useId, useState } from 'react'
import { AFTER_BREAK, GUIDE_IS, showDist } from '../lib/plancheck.js'
import { startWords, weekWords } from '../lib/planfill.js'
import { FEELINGS, HOW, restLines, restMore, spanOf, weeksAhead } from '../lib/planrest.js'
import { glue } from '../lib/words.js'
import Choices from './Choices.jsx'

/** How one past week went. */
const PastWeek = ({ item, found, unit, onAnswer }) => {
  const id = useId()
  const words = weekWords(found, item, unit)
  return (
    <div className="past-week">
      <Choices
        legend={`How did week ${item.week} go?`}
        hint={item.planned ? `Planned longest run: ${showDist(item.planned, unit)}.` : 'The plan has no distance that we could read in this week.'}
        columns="segments"
        options={item.planned ? HOW : HOW.filter((how) => how.value !== 'done').map((how) => (how.value === 'other' ? { ...how, label: 'I ran' } : how))}
        value={item.how}
        onChange={(how) => onAnswer(item.week, { how, typed: item.typed })}
      />
      {item.how === 'other' && (
        <div className="field">
          <label htmlFor={id}>Your longest run in week {item.week}</label>
          <div className="field-box">
            <input
              id={id}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={10}
              value={item.typed}
              aria-invalid={item.bad ? true : undefined}
              aria-describedby={[item.bad && `${id}-error`, words && `${id}-files`].filter(Boolean).join(' ') || undefined}
              onChange={(event) => onAnswer(item.week, { how: 'other', typed: event.target.value })}
            />
            <span className="unit" aria-hidden="true">
              {unit}
            </span>
          </div>
          {item.bad && (
            <p className="field-error" id={`${id}-error`} role="alert">
              Enter a distance from 0.5 to 250, such as 8 or 8.5.
            </p>
          )}
        </div>
      )}
      {words && (
        <p className="hint" id={`${id}-files`}>
          {words}
        </p>
      )}
    </div>
  )
}

/** What is still to be answered, by name: an empty box further up is easily missed. */
function waitWords(rest, start, first) {
  if (rest.waitsFor === 'start') return `One more answer above: the day week ${first} started. Without it we cannot tell how long ago your runs were.`
  if (rest.waitsFor === 'last') return 'One more answer above: the day of your last run. The plan does not say how long ago it was.'
  if (rest.waitsFor === 'feeling') return 'One more question above: how are you now?'
  if (rest.waitsFor === 'day') return 'No answer yet: the day and the week do not fit together.'
  if (rest.waitsFor !== 'weeks') return ''
  const week = rest.asked.find((item) => item.open)
  const missing = rest.asksStart && (start.trim() === '' || rest.startBad)
    ? `your longest run in the 30 days before week ${first}`
    : week?.how === 'other' ? `your longest run in week ${week.week}` : week ? `how week ${week.week} went` : null
  return `Answer each question above. ${missing ? `Still missing: ${missing}.` : ''}`.trim()
}

/** Asked only where the plan cannot tell how long the break was. */
const LastRun = ({ value, bad, today, onChange }) => {
  const id = useId()
  const isUnsure = value === 'unsure'
  return (
    <div className="field">
      <label htmlFor={id}>When was your last run?</label>
      <p className="hint" id={`${id}-hint`}>
        Your plan does not tell us how long your break is, and two weeks with no run change the answer.
      </p>
      <input
        id={id}
        className="input"
        type="date"
        max={today}
        disabled={isUnsure}
        value={isUnsure ? '' : value}
        aria-invalid={bad ? true : undefined}
        aria-describedby={`${id}-hint${bad ? ` ${id}-error` : ''}`}
        onChange={(event) => onChange(event.target.value)}
      />
      {bad && (
        <p className="field-error" id={`${id}-error`} role="alert">
          {bad}
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={isUnsure} onChange={(event) => onChange(event.target.checked ? 'unsure' : '')} />
        <span>I am not sure</span>
      </label>
    </div>
  )
}

/**
 * Says that the answer has arrived while it is still below the window, and goes there when it is pressed. Nothing moves
 * by itself: the runner may still be typing.
 */
const SeeAnswer = ({ answerRef }) => {
  const [isBelow, setIsBelow] = useState(false)
  useEffect(() => {
    // The answer counts as seen once its first line stands clear of the button and of the bar of the site.
    const watcher = new IntersectionObserver(([{ isIntersecting, boundingClientRect }]) => setIsBelow(!isIntersecting && boundingClientRect.top > 0), { rootMargin: '0px 0px -140px 0px' })
    watcher.observe(answerRef.current)
    return () => watcher.disconnect()
  }, [answerRef])
  const go = () => {
    const isStill = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    answerRef.current.focus({ preventScroll: true })
    answerRef.current.scrollIntoView({ behavior: isStill ? 'instant' : 'smooth', block: 'start' })
  }
  return (
    <div className="rest-see">
      {isBelow && (
        <div>
          <button type="button" className="button compact" onClick={go}>
            See your answer
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * The part of Plan check for a plan that is already under way. `rest` is what buildRest made of the answers;
 * `children` are the buttons that copy it, and `keepPart` the one that keeps it, which belong to the page. So does `filesPart`, where run files are
 * chosen; `notices` say that the calendar does not fit the chosen week or the answers; `found` is what they say (fillFromRuns).
 */
const PlanRest = ({ check, rest, from, feeling, start, startByFile, found, notices, filesPart, keepPart, lastRun, today, answerRef, weekRef, onFrom, onStart, onAnswer, onFeeling, onLastRun, onNextWeek, children }) => {
  const weekId = useId()
  const startId = useId()
  const weeks = weeksAhead(check)
  const { first } = spanOf(check)
  const answered = rest.state && rest.state !== 'bad'
  const aboutStart = startWords(found?.before, startByFile, start, check.unit)
  return (
    <section className="card plan-rest">
      <h2 className="title">Already started this plan?</h2>
      <p>Tell us how the last weeks really went. We check the weeks ahead against what you ran, not against what was planned.</p>
      <div className="field">
        <label htmlFor={weekId}>Which week starts next?</label>
        <select
          id={weekId}
          ref={weekRef}
          className="input"
          value={from === null || !weeks.includes(from) ? '' : String(from)}
          onChange={(event) => onFrom(event.target.value === '' ? null : Number(event.target.value))}
        >
          <option value="">{from !== null && !weeks.includes(from) ? 'None, the plan is over' : 'Choose a week'}</option>
          {weeks.map((week) => (
            <option value={week} key={week}>
              Week {week}
            </option>
          ))}
        </select>
      </div>
      {rest.asked.length > 0 && filesPart}
      <div role="status">
        {notices.map((notice) => (
          <p className="caution-note" key={notice}>
            {notice}
          </p>
        ))}
      </div>
      {rest.asksStart && (
        <div className="field">
          <label htmlFor={startId}>Your longest run in the 30 days before week {first}</label>
          <p className="hint" id={`${startId}-hint`}>
            One run. It can still count. Write 0 if you had not run.
          </p>
          <div className="field-box">
            <input
              id={startId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={10}
              value={start}
              aria-invalid={rest.startBad ? true : undefined}
              aria-describedby={`${startId}-hint${rest.startBad ? ` ${startId}-error` : ''}${aboutStart ? ` ${startId}-files` : ''}`}
              onChange={(event) => onStart(event.target.value)}
            />
            <span className="unit" aria-hidden="true">
              {check.unit}
            </span>
          </div>
          {rest.startBad && (
            <p className="field-error" id={`${startId}-error`} role="alert">
              Enter a distance from 0.5 to 250, or 0 for none.
            </p>
          )}
          {aboutStart && (
            <p className="hint" id={`${startId}-files`}>
              {aboutStart}
            </p>
          )}
        </div>
      )}
      {rest.asked.map((item) => (
        <PastWeek key={item.week} item={item} found={found?.weeks[item.week]} unit={check.unit} onAnswer={onAnswer} />
      ))}
      {rest.asksLast && <LastRun value={lastRun} bad={rest.lastBad} today={today} onChange={onLastRun} />}
      {from !== null && (
        <Choices
          legend="How are you now?"
          hint="This answer is never kept."
          columns="three wordy"
          options={FEELINGS}
          value={feeling}
          onChange={onFeeling}
        />
      )}
      <p className="muted small rest-waits" role="status">
        {from === null ? '' : waitWords(rest, start, first)}
      </p>

      {rest.headline && <SeeAnswer answerRef={answerRef} />}
      <div className="rest-answer" ref={answerRef} tabIndex={-1} aria-live="polite">
        {rest.headline && <h3 className="voice second">{glue(rest.headline)}</h3>}
        {/* After an illness, what to do is said with the answer: "carry on" alone is not all of it. */}
        {restLines(rest).map((line) => <p key={line}>{glue(line)}</p>)}
        {answered && rest.state !== 'done' && <p className="muted small">{glue(GUIDE_IS)}</p>}
      </div>
      {answered && (
        <>
          {rest.next.length > 0 && (
            <section className="found">
              <h3 className="title">The next two weeks</h3>
              <ul className="plain-list">
                {rest.next.map((run) => (
                  <li key={run.id}>{run.changed ? <b>{glue(run.text)}</b> : glue(run.text)}</li>
                ))}
              </ul>
            </section>
          )}
          {rest.later.length > 0 && (
            <section className="found">
              <h3 className="title">Later changes</h3>
              <ul className="plain-list">
                {rest.later.map((line) => (
                  <li key={line}>{glue(line)}</li>
                ))}
              </ul>
            </section>
          )}
          {rest.notes.map((note) => (
            <section className={note.far ? 'found clay' : 'found'} key={note.id}>
              <h3 className="title">{note.title}</h3>
              {note.lines.map((line) => (
                <p key={line}>{glue(line)}</p>
              ))}
            </section>
          ))}
          {restMore(rest).map((line) => (
            <p key={line}>{glue(line)}</p>
          ))}
          {rest.state === 'back' && <p className="caution-note">{AFTER_BREAK}</p>}
          {children}
          {keepPart}
          {rest.state !== 'done' && (
            <button type="button" className="button tonal compact" onClick={onNextWeek}>
              I have finished week {from}
            </button>
          )}
        </>
      )}
      {/* The questions left can wait: what is kept is what was answered. */}
      {from !== null && !rest.state && keepPart}
    </section>
  )
}

export default PlanRest
