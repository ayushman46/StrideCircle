import { useId } from 'react'
import { AFTER_BREAK, GUIDE_IS, showDist } from '../lib/plancheck.js'
import { startWords, weekWords } from '../lib/planfill.js'
import { AFTER_ILLNESS, FEELINGS, HOW, NOT_NOW, spanOf, weeksAhead } from '../lib/planrest.js'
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
  if (rest.waitsFor === 'feeling') return 'One more question above: how are you now?'
  if (rest.waitsFor === 'day') return 'No answer yet: the day and the week do not fit together.'
  if (rest.waitsFor !== 'weeks') return ''
  const week = rest.asked.find((item) => item.open)
  const missing = rest.asksStart && (start.trim() === '' || rest.startBad)
    ? `your longest run in the 30 days before week ${first}`
    : week?.how === 'other' ? `your longest run in week ${week.week}` : week ? `how week ${week.week} went` : null
  return `Answer each question above. ${missing ? `Still missing: ${missing}.` : ''}`.trim()
}

/**
 * The part of Plan check for a plan that is already under way. `rest` is what buildRest made of the answers;
 * `children` are the buttons that copy it or keep it, which belong to the page. So does `filesPart`, where run files are
 * chosen; `notices` say that the calendar does not fit the chosen week or the answers; `found` is what they say (fillFromRuns).
 */
const PlanRest = ({ check, rest, from, feeling, start, startByFile, found, notices, filesPart, answerRef, weekRef, onFrom, onStart, onAnswer, onFeeling, onNextWeek, children }) => {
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

      <div className="rest-answer" ref={answerRef} tabIndex={-1} aria-live="polite">
        {rest.headline && <h3 className="voice second">{glue(rest.headline)}</h3>}
        {rest.state === 'bad' && NOT_NOW.lines.map((line) => <p key={line}>{line}</p>)}
        {answered && <p>{glue(rest.basis)}</p>}
        {/* Said with the answer: "carry on" alone is not all of it after an illness. */}
        {answered && rest.words.includes(AFTER_ILLNESS) && <p>{glue(AFTER_ILLNESS)}</p>}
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
          {rest.words.filter((line) => line !== AFTER_ILLNESS).map((line) => (
            <p key={line}>{glue(line)}</p>
          ))}
          {rest.state === 'back' && <p className="caution-note">{AFTER_BREAK}</p>}
          {children}
          {rest.state !== 'done' && (
            <button type="button" className="button tonal compact" onClick={onNextWeek}>
              I have finished week {from}
            </button>
          )}
        </>
      )}
    </section>
  )
}

export default PlanRest
