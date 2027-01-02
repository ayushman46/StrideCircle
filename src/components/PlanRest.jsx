import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { AFTER_BREAK, agoOf, GUIDE_IS, showDist, WHEN, WHEN_HINT } from '../lib/plancheck.js'
import { startWords, weekWords } from '../lib/planfill.js'
import { FEELINGS, HOW, nextTitle, NO_MAKING_UP, restLines, restMore, spanOf, weeksAhead } from '../lib/planrest.js'
import { asksOf, useSettled } from '../lib/hooks.js'
import { glue, weeksSaid } from '../lib/words.js'
import Choices from './Choices.jsx'
import Drawer from './Drawer.jsx'
import OneRun from './OneRun.jsx'
import { PainLine } from './OwnToday.jsx'
import PlanNext from './PlanNext.jsx'

const hintOf = ({ planned, choice }, unit) =>
  !planned ? 'The plan has no distance that we could read in this week.'
    : !choice ? 'One run. The distance in your plan does not count here.'
    : choice < planned ? null // both distances stand there by name
    : `Planned longest run: ${showDist(planned, unit)}.`

/** Where we gave a shorter distance than the plan, both stand there by name. Where we gave none, only the runner's own distance counts. */
const optionsOf = ({ planned, choice }, unit) =>
  !choice ? HOW.filter(({ value }) => value !== 'done').map((how) => (how.value === 'other' ? { ...how, label: 'I ran' } : how))
    : choice === planned ? HOW
    : [
        { value: 'done', label: `${showDist(choice, unit)}, as we said` },
        { value: 'plan', label: `${showDist(planned, unit)}, as in the plan` },
        ...HOW.filter(({ value }) => value !== 'done'),
      ]

/** How one past week went: see `choice` in buildRest. */
export const PastWeek = ({ item, found, unit, onAnswer, onOneRun }) => {
  const id = useId()
  const words = weekWords(found, item, unit)
  return (
    <div className="past-week">
      <Choices
        legend={item.planned && !item.choice ? `What was your longest run in week ${item.week}?` : `How did week ${item.week} go?`}
        hint={hintOf(item, unit)}
        columns={item.choice && item.choice < item.planned ? 'four' : 'segments'}
        options={optionsOf(item, unit)}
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
          <OneRun dist={item.one} unit={unit} field={id} onYes={onOneRun} />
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

/** How old that run was. Asked only where the answer changes with it. */
export const StartWhen = ({ first, value, onChange }) => (
  <Choices legend={`How long before week ${first} was that run?`} hint={WHEN_HINT} columns="two" options={WHEN} value={value} onChange={onChange} />
)

/** The last run before the plan, no older than the longest one, as the days without a run. Asked only where there may have been two weeks with no run after it. */
const daysOff = WHEN.map(({ value, label }) => ({ value, label: label.replace(/ before$/, '') }))
export const StartLast = ({ first, value, startWhen, onChange }) => (
  <Choices legend={`Before week ${first} began, how many days had you not run?`} hint="Two weeks without a run change what counts. If you are not sure, take the longer time." columns="two" options={daysOff.filter((when) => Number(when.value) <= agoOf(startWhen))} value={value} onChange={onChange} />
)

/** What is still to be answered, by name: an empty box further up is easily missed. */
function waitWords(rest, start, first) {
  if (rest.waitsFor === 'start') return `One more answer: the day week ${first} started. Without it we cannot tell how long ago your runs were.`
  if (rest.waitsFor === 'when') return `One more question above: how long before week ${first} was your longest run?`
  if (rest.waitsFor === 'near') return `One more question above: how many days had you not run before week ${first} began?`
  if (rest.waitsFor === 'last') return 'One more answer above: the day of your last run. The plan does not say how long ago it was.'
  if (rest.waitsFor === 'feeling') return 'One more question above: how are you now?'
  if (rest.waitsFor === 'files') return 'No answer yet: your files and the chosen week do not fit together.'
  if (rest.waitsFor === 'day') return 'No answer yet: the day and the week do not fit together.'
  if (rest.waitsFor !== 'weeks') return ''
  const week = rest.asked.find((item) => item.open)
  if (rest.startOne !== null || rest.asked.some((item) => item.one !== null)) return 'One more answer above: was that long distance one run?'
  const missing = rest.asksStart && (start.trim() === '' || rest.startBad)
    ? `your longest run in the 30 days before week ${first}`
    : week?.how === 'other' ? `your longest run in week ${week.week}` : week ? `how week ${week.week} went` : null
  return `Answer each question above. ${missing ? `Still missing: ${missing}.` : ''}`.trim()
}

/** The longest run from before the plan, asked for only while it can still count. */
export const StartRun = ({ first, value, bad, one, about, unit, onChange, onOneRun }) => {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>Your longest run in the 30 days before week {first}</label>
      <p className="hint" id={`${id}-hint`}>
        One run. It can still count. Write 0 if you had not run.
      </p>
      <div className="field-box">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          maxLength={10}
          value={value}
          aria-invalid={bad ? true : undefined}
          aria-describedby={`${id}-hint${bad ? ` ${id}-error` : ''}${about ? ` ${id}-files` : ''}`}
          onChange={(event) => onChange(event.target.value)}
        />
        <span className="unit" aria-hidden="true">
          {unit}
        </span>
      </div>
      {bad && (
        <p className="field-error" id={`${id}-error`} role="alert">
          Enter a distance from 0.5 to 250, or 0 for none.
        </p>
      )}
      <OneRun dist={one} unit={unit} field={id} onYes={onOneRun} />
      {about && (
        <p className="hint" id={`${id}-files`}>
          {about}
        </p>
      )}
    </div>
  )
}

/** Asked only where the plan cannot tell how long the break was. */
export const LastRun = ({ value, bad, today, onChange }) => {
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
 * chosen. What was answered before this part was opened, for a kept plan, is one line until the runner wants to change it, so that the open question
 * stands near the top. `weekNote` says why another week is chosen than last time. `clash` is what the files say against the chosen week (filesNotice),
 * and `onClash` takes the week of the files. `next` is the next long run of a shared plan (plannext.js): it stands first, and the rest folds under it. `notices` say that the calendar does not fit the chosen week or the answers; `found` is what they say (fillFromRuns).
 */
const PlanRest = ({ check, rest, from, feeling, start, startWhen, startLast, startByFile, startNote, found, notices, weekNote = null, clash = null, onClash, filesPart, dayPart, keepPart, isKept, lastRun, today, pain, next = null, answerRef, weekRef, onFrom, onStart, onStartWhen, onStartLast, onAnswer, onFeeling, onLastRun, onNextWeek, onOneRun, children }) => {
  const weekId = useId()
  const weeks = weeksAhead(check)
  const { first, last } = spanOf(check)
  const isOver = from !== null && from > last
  const answered = rest.state && rest.state !== 'bad'
  const sectionRef = useRef(null)
  const [isBack] = useState(from !== null)
  // A question that hangs on a number comes and goes once that is typed, and not at every key.
  const { isSettled, shows } = useSettled(asksOf({ ...rest, start }, from), sectionRef)
  const startOpen = rest.startBad || rest.startOne !== null || start.trim() === ''
  const [folded, setFolded] = useState(() => ({ weeks: rest.asked.filter((item) => !item.open).map((item) => item.week), start: !startOpen, when: startWhen !== null, last: startLast !== null }))
  // A question that is open again, because something else was changed, comes out by itself.
  // So does every answer while run files are in the page or a day does not fit: the runner has to see what stands there.
  // And so does a week for which we gave something else than the plan: its question says what we gave.
  const isPlainBack = !found && notices.length === 0 && !clash
  const isAsWritten = (item) => !item.planned || item.choice === item.planned
  const answeredWeeks = rest.asked.filter((item) => isPlainBack && !item.open && isAsWritten(item) && folded.weeks.includes(item.week)).map((item) => item.week)
  const hidesStart = folded.start && !startOpen && !startNote
  const change = () => {
    flushSync(() => setFolded({ weeks: [], start: false, when: false, last: false }))
    sectionRef.current.querySelector('input[type=text], .past-week input:checked').focus()
  }
  const isLastDone = ['done', 'plan'].includes(rest.asked.at(-1)?.how)
  const aboutStart = startWords(found?.before, startByFile, start, check.unit) ?? startNote
  const whole = answered && (
    <>
      {rest.next.length > 0 && (
        <section className="found">
          <h3 className="title">{nextTitle(rest)}</h3>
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
      {/* After a week that went as planned nobody thinks of making up for it. */}
      {restMore(rest).filter((line) => !(isLastDone && line === NO_MAKING_UP)).map((line) => (
        <p key={line}>{glue(line)}</p>
      ))}
      {rest.state === 'back' && <p className="caution-note">{AFTER_BREAK}</p>}
      {children}
      {!next && keepPart}
      {rest.state !== 'done' && (
        <button type="button" className="button tonal compact" onClick={onNextWeek}>
          I have finished week {from}
        </button>
      )}
    </>
  )
  return (
    <section className="card plan-rest" ref={sectionRef}>
      <h2 className="title">{isOver ? 'Your plan is over' : isBack ? 'The weeks ahead of you' : 'Already started this plan?'}</h2>
      <p>{isOver ? 'There are no weeks left to check. On the front page you can check your next plan.' : isBack ? 'They are checked against what you ran, not against what was planned.' : 'Tell us how the last weeks went, and we check the weeks ahead against what you really ran.'}</p>
      <div className="field">
        <label htmlFor={weekId}>Which week starts next?</label>
        {weekNote && (
          <p className="hint" id={`${weekId}-note`}>
            {weekNote}
          </p>
        )}
        <select
          id={weekId}
          ref={weekRef}
          aria-describedby={weekNote ? `${weekId}-note` : undefined}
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
        {clash && <p className="caution-note">{clash.text}</p>}
      </div>
      {clash && (
        <button type="button" className="button tonal compact" onClick={() => onClash(clash.week)}>
          {clash.label}
        </button>
      )}
      {answeredWeeks.length > 0 && (
        <p className="rest-answered">
          {weeksSaid(answeredWeeks)} answered.{' '}
          <button type="button" className="link-button" onClick={change}>
            Change<span className="visually-hidden">the answers of {weeksSaid(answeredWeeks).replace('W', 'w')}</span>
          </button>
        </p>
      )}
      {shows('Start') && !(hidesStart && answeredWeeks.length > 0) && <StartRun first={first} value={start} bad={rest.startBad} one={rest.startOne} about={aboutStart} unit={check.unit} onChange={onStart} onOneRun={onOneRun} />}
      {shows('When') && !(folded.when && startWhen !== null && answeredWeeks.length > 0) && <StartWhen first={first} value={startWhen} onChange={onStartWhen} />}
      {shows('Near') && !(folded.last && startLast !== null && answeredWeeks.length > 0) && <StartLast first={first} value={startLast} startWhen={startWhen} onChange={onStartLast} />}
      {rest.asked.filter((item) => !answeredWeeks.includes(item.week)).map((item) => (
        <PastWeek key={item.week} item={item} found={found?.weeks[item.week]} unit={check.unit} onAnswer={onAnswer} onOneRun={onOneRun} />
      ))}
      {shows('Last') && <LastRun value={lastRun} bad={rest.lastBad} today={today} onChange={onLastRun} />}
      {from !== null && (
        <Choices
          legend="How are you now?"
          hint="This answer is never stored. After “ill”, this page gives no distance today until you say something else."
          columns="three wordy"
          options={FEELINGS}
          value={feeling}
          onChange={onFeeling}
        />
      )}
      <p className="muted small rest-waits" role="status">
        {from === null || isOver || !isSettled ? '' : waitWords(rest, start, first)}
      </p>
      {dayPart}

      {rest.headline && <SeeAnswer answerRef={answerRef} />}
      <div className="rest-answer" ref={answerRef} tabIndex={-1} aria-live="polite">
        {pain && answered && <PainLine pain={pain} />}
        {next ? <PlanNext next={next} Title="h3" /> : (
          <>
            {rest.headline && <h3 className="voice second">{glue(rest.headline)}</h3>}
            {/* After an illness, what to do is said with the answer: "carry on" alone is not all of it. */}
            {restLines(rest).map((line) => <p key={line}>{glue(line)}</p>)}
            {answered && rest.state !== 'done' && <p className="muted small">{glue(GUIDE_IS)}</p>}
          </>
        )}
      </div>
      {answered && (next ? (
        <>
          <Drawer label="See the whole check of the weeks ahead">
            <h3 className="title">{glue(rest.headline)}</h3>
            {restLines(rest).map((line) => <p key={line}>{glue(line)}</p>)}
            {whole}
          </Drawer>
          {keepPart}
        </>
      ) : whole)}
      {/* The questions left can wait: what is kept is what was answered. */}
      {/* Before the plan has begun it stands with the first check. A kept plan whose first check still waits has it here. */}
      {(from !== null || (isKept && !check.result)) && !rest.state && keepPart}
    </section>
  )
}

export default PlanRest
