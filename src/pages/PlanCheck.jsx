import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { DAY_NAMES, MAX_CHARS } from '../../shared/engine/plan-read.js'
import { BEYOND } from '../../shared/engine/safe.js'
import Announce from '../components/Announce.jsx'
import Choices from '../components/Choices.jsx'
import PlanBars from '../components/PlanBars.jsx'
import PlanFiles from '../components/PlanFiles.jsx'
import PlanReminder from '../components/PlanReminder.jsx'
import PlanRest from '../components/PlanRest.jsx'
import StopNotice from '../components/StopNotice.jsx'
import { localDay } from '../lib/dates.js'
import { useTitle } from '../lib/hooks.js'
import {
  AFTER_BREAK, beyondLine, buildCheck, changeLine, copyText, EXAMPLE_LONGEST, EXAMPLE_PLAN, FIT_NOTE, fitWords, flagLine, fromKm,
  GUIDE, GUIDE_IS, NOT_CHECKED, planWithChanges, raceLine, showDist, unguidedLine, UNIT_NAMES, WEEKLY,
} from '../lib/plancheck.js'
import { FILE_TYPES, planFromFile } from '../lib/planfile.js'
import { addRead, changedBy, CLEARED, dayNotice, editsIn, editsSaid, editsWith, heldDay, inUnitOf, NOTHING_GIVEN, planNow, startChangedBy, startProblem, typedIn, unitSaid, withoutFiles } from '../lib/planfill.js'
import { forget, isSamePlan, keep, keepOpen, readKept, readOpen } from '../lib/plankeep.js'
import { answersBefore, buildRest, moveWeek, restWords, spanOf, weeksAhead, weeksBehind } from '../lib/planrest.js'
import { useMe, useStop, useToday } from '../lib/queries.js'
import { glue, layOut } from '../lib/words.js'
import '../styles/pages/plan-check.css'

const QUESTION = 'Does any run jump too far?'
const WAITING = {
  runs: ['We could not find a distance in this text.', 'Write each run with its distance, such as “Mon 5 km” or “Week 1: 5k, 8k, 12k”. You can also add a distance to a line below.'],
  m: ['Does “m” mean miles here?', 'Some lines say “m”, which could be miles, minutes or metres. We do not guess. Choose one above.'],
  unit: ['Are the distances in kilometres or miles?', 'The plan gives numbers with no unit, and we do not guess. Choose one above.'],
  dates: ['Which comes first in the dates, the day or the month?', 'Dates such as 03/04 can be read both ways. Choose one above.'],
  beside: ['Is that the longest run of each week, or its total?', 'The plan gives one distance for each week and does not say which. The answer would be very different, so we do not guess. Choose one above.'],
  totals: ['Weekly totals cannot be checked.', 'This check compares single runs. Add the longest run of each week, such as “Week 1: 30 km, long run 12 km”.'],
  weeks: ['Which week is each run in?', 'We found many runs and nothing that says when they are. Write “Week 1” before the first ones, “Week 2” before the next, or put a day or a date before each run.'],
  longest: ['One more number: your longest run in the past 30 days.', 'Every run is compared with the longest run of the 30 days before it. For the first weeks of the plan, that is a run you have already done.'],
}

/**
 * From the answer Today already asks for, for a signed-in runner: their own longest run of the past 30 days, and that answer itself
 * when their check-ins say not to run. Draws nothing.
 */
const OwnToday = ({ onFound, onRest }) => {
  const safe = useToday().data?.safe
  const km = safe?.longestKm
  const resting = safe?.rest && safe.status !== 'stop' ? safe : null
  useEffect(() => onRest(resting), [resting, onRest])
  useEffect(() => {
    if (km > 0) onFound(km)
  }, [km, onFound])
  return null
}

const Lines = ({ title, lines, clay = false }) =>
  lines.length > 0 && (
    <section className={clay ? 'found clay' : 'found'}>
      <h3 className="title">{title}</h3>
      <ul className="plain-list">
        {lines.map((line) => (
          <li key={line}>{glue(line)}</li>
        ))}
      </ul>
    </section>
  )

/** Copies a text, or shows it in a box where the browser has no clipboard. Give it the text as its key: a new text has not been copied. */
const CopyButton = ({ label, text, done, rows = 8 }) => {
  const [copied, setCopied] = useState(null)
  const id = useId()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('done')
    } catch {
      setCopied('show')
    }
  }
  return (
    <>
      <div className="entry-actions">
        <button type="button" className="button tonal compact" onClick={copy}>
          {label}
        </button>
        <p className="saved" role="status">
          {copied === 'done' ? done : ''}
        </p>
      </div>
      {copied === 'show' && (
        <div className="field">
          <label htmlFor={id}>
            <span role="alert">We could not copy it for you. Select this text and copy it.</span>
          </label>
          <textarea id={id} className="input" rows={rows} readOnly value={text} />
        </div>
      )}
    </>
  )
}

/** Opens a file from this device. A button of the page stands in for the browser's own, which cannot be styled. */
const OpenFile = ({ onRead }) => {
  const input = useRef(null)
  const open = async (event) => {
    const file = event.target.files?.[0]
    // The same file can be chosen again after it was changed.
    event.target.value = ''
    if (!file) return
    onRead(await planFromFile(file))
  }
  return (
    <>
      <button type="button" className="button tonal compact" onClick={() => input.current.click()}>
        Open a file
      </button>
      <input ref={input} type="file" accept={FILE_TYPES} aria-label="Plan file" hidden onChange={open} />
    </>
  )
}

/** One line of the plan as we read it, with a way to put it right or leave it out. */
const Row = ({ row, unit, known, edit, onEdit, same = false }) => {
  const [open, setOpen] = useState(false)
  const id = useId()
  const isRun = row.dist !== null
  const state = row.off ? 'Left out' : row.checked?.state === 'past' ? (row.checked.kind === 'run' ? 'Past the guide' : 'A jump') : null
  const change = (patch) => onEdit(row.id, { ...edit, ...patch })
  return (
    <li className={`${row.off ? 'read-row off' : isRun ? 'read-row' : 'read-row unread'}${same ? ' same' : ''}`}>
      <div className="read-main">
        <p className="read-as">
          {isRun ? (
            <>
              <b>
                {row.label}: <span className="keep">{showDist(row.dist, unit)}</span>
              </b>
              {row.race && <span className="chip">Race</span>}
            </>
          ) : (
            <b>Not checked. {row.badEdit ? 'We could not read that distance.' : row.why}</b>
          )}
          {state && <span className={state === 'Left out' ? 'chip' : 'chip clay'}>{state}</span>}
          {row.edited && !row.off && <span className="chip">Changed by you</span>}
        </p>
        <p className={same ? 'read-from visually-hidden' : 'read-from muted small'}>
          <span className="visually-hidden">From the line: </span>
          {row.text}
        </p>
        {isRun && !row.off && (row.notes ?? []).map((note) => (
          <p className="muted small" key={note}>
            {note}
          </p>
        ))}
      </div>
      <button type="button" className="link-button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {open ? 'Close' : isRun ? 'Change' : 'Add a distance'}
        <span className="visually-hidden">{isRun ? `${row.label}, ${showDist(row.dist, unit)}` : row.text}</span>
      </button>
      {open && (
        <div className="read-edit" id={id}>
          <div className="field">
            <label htmlFor={`${id}-week`}>Week</label>
            <input
              id={`${id}-week`}
              className="input"
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={edit.weekTyped ?? String(row.week)}
              onChange={(event) => {
                const week = Number(event.target.value)
                change({ weekTyped: event.target.value, week: Number.isInteger(week) && week >= 1 && week <= 99 ? week : undefined })
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-day`}>Day</label>
            <select
              id={`${id}-day`}
              className="input"
              value={row.when ? 'dated' : row.pos === null ? 'none' : String(row.pos)}
              onChange={(event) => change({ pos: event.target.value === 'none' ? null : Number(event.target.value) })}
            >
              {row.when && <option value="dated">{row.when}</option>}
              <option value="none">No day</option>
              {DAY_NAMES.map((name, pos) => (
                <option value={pos} key={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${id}-dist`}>Distance</label>
            <div className="field-box">
              <input
                id={`${id}-dist`}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                maxLength={10}
                value={edit.dist ?? (isRun ? String(row.dist) : '')}
                aria-invalid={row.badEdit ? true : undefined}
                aria-describedby={row.badEdit ? `${id}-error` : undefined}
                onChange={(event) => change({ dist: event.target.value })}
              />
              {known && (
                <span className="unit" aria-hidden="true">
                  {unit}
                </span>
              )}
            </div>
            {row.badEdit && (
              <p className="field-error" id={`${id}-error`} role="alert">
                We could not read that distance. Enter a number, such as 8 or 8.5.
              </p>
            )}
          </div>
          <label className="check">
            <input type="checkbox" checked={row.race} onChange={(event) => change({ race: event.target.checked })} />
            <span>This is a race</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={row.off} onChange={(event) => change({ off: event.target.checked })} />
            <span>Leave this line out</span>
          </label>
        </div>
      )}
    </li>
  )
}

// `plan` and `longest` are what stands in the boxes at first. Only a test gives them: it has no browser to type in.
const PlanCheck = ({ plan = '', longest: startLongest = '', noRecent: startNoRecent = false }) => {
  useTitle('Plan check')
  const stop = useStop()
  const me = useMe().data
  // A plan the runner asked this browser to keep. Without one everything starts empty.
  const [saved] = useState(() => (plan ? null : readKept()))
  const who = me?.user?.id ?? null
  // What was typed before a look at another page of the site. What was kept comes first.
  const [before] = useState(() => saved ?? (plan ? null : readOpen(who)))
  const [text, setText] = useState(before?.text ?? plan)
  // As typed, with the unit it was typed in: `{ dist, unit, early }` (see `typedIn`).
  const [ownLongest, setOwnLongest] = useState({ dist: before?.longest ?? startLongest, unit: before?.longestUnit ?? null, early: before?.longestEarly ?? false })
  const [own, setOwn] = useState(null)
  const [resting, setResting] = useState(null)
  const [noRecent, setNoRecent] = useState(before?.noRecent ?? startNoRecent)
  const [unit, setUnit] = useState(before?.unit ?? null)
  const [dateOrder, setDateOrder] = useState(before?.dateOrder ?? null)
  const [beside, setBeside] = useState(before?.beside ?? null)
  const [m, setM] = useState(before?.m ?? null)
  const [ownEdits, setEdits] = useState(before?.edits ?? {})
  const [isExample, setIsExample] = useState(before?.isExample ?? false)
  // What became of an opened file: `{ note }` or `{ error }`. It is about that file only, so new text clears it.
  const [file, setFile] = useState(null)
  // A plan that is under way: the first week not started, and how the weeks before it went.
  const [from, setFrom] = useState(before?.from ?? null)
  // How they went, and the longest run before the plan (`start`): what the runner said, or what this browser kept of run files.
  const [given, setGiven] = useState(() => {
    if (!before) return NOTHING_GIVEN
    const { past, start, startBy, startRuns, startUnit, startDay } = before
    return inUnitOf({ past, start, startBy, startRuns, startUnit, startDay }, buildCheck(before).unit)
  })
  // Answers of weeks that are ahead by the week now chosen, for the way back. Only in this page, and never kept.
  const [aside, setAside] = useState(null)
  // The day of the last run, or 'unsure': asked only where the plan cannot tell how long the break before the chosen week is.
  const [lastRun, setLastRun] = useState(before?.lastRun ?? '')
  // What was read from run files. Only here, and gone with the page. `started` is the day the plan began, as
  // typed, and null until the runner has touched it: then it is the day the plan gives.
  const [files, setFiles] = useState(null)
  const [started, setStarted] = useState(before?.started ?? null)
  const [today, setToday] = useState(() => localDay(new Date()))
  // A page that was left open overnight.
  useEffect(() => {
    const look = () => setToday(localDay(new Date()))
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  const [feeling, setFeeling] = useState(null)
  // null: not kept. true: kept, and every change is kept too. false: this browser did not allow it.
  const [kept, setKept] = useState(saved ? true : null)
  // The name of the calendar reminder. A new plan in this page takes the place of the old one, and so does its reminder.
  const [reminder, setReminder] = useState(before?.reminder ?? null)
  // Where the focus goes when the button that had it is gone.
  const answerRef = useRef(null)
  const weekRef = useRef(null)
  const keepRef = useRef(null)
  const planRef = useRef(null)
  // Where the week's box stood when a week was chosen. The cards above it go or come back then, and the questions the
  // runner was about to answer would leave the window with them.
  const weekTop = useRef(null)
  const [deleted, setDeleted] = useState(false)
  const longestId = useId()
  const planId = useId()

  // The runner's own figure stands in the box until they type one. It is theirs already: nothing new is asked for.
  const first = useMemo(() => buildCheck({ text, unit, dateOrder, beside, m }), [text, unit, dateOrder, beside, m])
  // Null while the plan gives numbers with no unit and nobody has said which. The first answer says what was typed before it.
  const knownUnit = first.read.needsUnit || first.read.needsM || !first.rows.length ? null : first.unit
  const saidLongest = unitSaid(ownLongest, knownUnit)
  if (saidLongest !== ownLongest) setOwnLongest(saidLongest)
  const saidEdits = editsSaid(ownEdits, knownUnit)
  if (saidEdits !== ownEdits) setEdits(saidEdits)
  const typed = typedIn(saidLongest, knownUnit)
  const edits = useMemo(() => editsIn(saidEdits, knownUnit), [saidEdits, knownUnit])
  const ownTyped = own && typed === '' ? String(fromKm(own, first.unit)) : null
  const longest = ownTyped ?? typed
  const check = useMemo(
    () => buildCheck({ text, unit, dateOrder, beside, m, longest, noRecent, edits }),
    [text, unit, dateOrder, beside, m, longest, noRecent, edits],
  )

  const canStart = check.result !== null || check.waitsFor === 'longest'
  // The day the plan gives. It is held, so that it does not change with the clock under the answers.
  const [lastHeld, setHeld] = useState(before?.held ?? null)
  const held = canStart ? heldDay(check, today, lastHeld, from) : lastHeld
  if (held !== lastHeld) setHeld(held)
  const now = useMemo(
    () => planNow({ check, files: canStart ? files : null, from, given, started, held, today }),
    [check, canStart, files, from, given, started, held, today],
  )
  const { found, answers, calendar } = now
  const rest = useMemo(
    () => buildRest(check, { from, feeling, ...answers, weekday: now.weekday, today: now.today, lastRun, date: today }),
    [check, from, answers, feeling, now, lastRun, today],
  )

  // PlanRest says what is new in its answer itself. The page says the two things that it cannot: an answer that stands there
  // when that part comes back (words that arrive together with their own live region are often not read out), and one that only
  // lost a line, such as the one about an illness.
  const pain = me?.user && !stop ? resting : null
  const hasRest = !stop && !pain && canStart && (weeksAhead(check).length > 0 || from !== null)
  const words = hasRest ? restWords(rest) : []
  const [news, setNews] = useState({ hasRest, words, says: '' })
  if (news.hasRest !== hasRest || news.words.join() !== words.join()) {
    const isUnsaid = news.hasRest !== hasRest || words.every((line) => news.words.includes(line))
    setNews({ hasRest, words, says: isUnsaid ? words.join(' ') : '' })
  }

  useLayoutEffect(() => {
    if (weekTop.current === null || !weekRef.current) return
    window.scrollBy({ top: weekRef.current.getBoundingClientRect().top - weekTop.current, behavior: 'instant' })
    weekTop.current = null
  }, [from])

  // What was typed is kept as it was typed. The figure from the runner's own runs is in the unit of the plan.
  const toKeep = useMemo(() => {
    const { dist, unit: longestUnit, early: longestEarly } = ownTyped ? { dist: ownTyped, unit: knownUnit, early: false } : saidLongest
    return { text, unit, dateOrder, beside, m, longest: dist, longestUnit, longestEarly, noRecent, edits: saidEdits, from, ...answers, started, held, ...(lastRun && { lastRun }), ...(reminder && { reminder }) }
  }, [text, unit, dateOrder, beside, m, ownTyped, knownUnit, saidLongest, noRecent, saidEdits, from, answers, started, held, lastRun, reminder])
  useEffect(() => {
    if (kept) keep(toKeep)
  }, [kept, toKeep])
  // Deleted is deleted: then it is not there either once this page is left.
  useEffect(() => {
    keepOpen(kept || deleted ? null : { ...toKeep, isExample }, who)
  }, [kept, deleted, toKeep, isExample, who])

  const { result, waitsFor, rows } = check
  // Under way, the answer to the plan as it was written would stand against the answer to the rest of it.
  const underway = from !== null
  const restAnswers = underway && canStart
  // One and the same on the page with a stop and without: what comes back after it is said again. The stop says itself.
  const announce = <Announce key="announce" text={stop ? '' : pain ? pain.headline : restAnswers ? news.says : waitsFor === 'text' ? '' : result ? check.headline : WAITING[waitsFor][0]} />

  const ownToday = me?.user && <OwnToday key="own" onFound={setOwn} onRest={setResting} />

  if (stop || pain) {
    return (
      <div className="page plan-check-page">
        <div className="page-intro">
          <h1>Check a plan before you run it</h1>
        </div>
        {/* A runner who is stopped, or told not to run on Today, gets no distance here either. */}
        {ownToday}
        <StopNotice stop={stop} />
        {pain && (
          <section className="notice care">
            <h2 className="notice-title">{glue(pain.headline)}</h2>
            <p>{glue(layOut(pain).lead)}</p>
            <div className="actions">
              <Link className="button" to="/check-in">
                Tell us how it is now
              </Link>
            </div>
          </section>
        )}
        {announce}
      </div>
    )
  }

  const drop = () => {
    forget()
    setKept(null)
  }
  const newText = (value, example = false, note = null) => {
    setText(value)
    setEdits({})
    setFeeling(null)
    // A word changed in the weeks ahead does not undo what the runner told us. Another plan does, and so does a change
    // in the weeks behind: the answers would then stand beside other weeks.
    setDeleted(false)
    const same = !example && isSamePlan(text, value)
    const behind = (of) => weeksBehind(buildCheck({ text: of, unit, dateOrder, beside, m }), from)
    if (!same) {
      setM(null)
      setFiles(null)
      setStarted(null)
      // Kept was the other plan. This one is kept when the runner asks for it.
      if (kept) drop()
    }
    if (!same || (from !== null && behind(text) !== behind(value))) {
      setFrom(null)
      setGiven(NOTHING_GIVEN)
      setAside(null)
      setLastRun('')
    }
    setFile(note ? { note } : null)
    setIsExample(example)
  }
  const shownUnit = check.unit
  const full = text.length >= MAX_CHARS
  const longestBad = !noRecent && longest.trim() !== '' && check.longest === null
  const summary = result ? copyText(check) : ''
  const changed = result ? planWithChanges(check) : ''
  const fit = result ? [...result.fit.changes.map((run) => changeLine(run, shownUnit))] : []
  const ill = rest.state === 'bad'
  const notices = canStart && rest.state !== 'bad' ? [now.cleared && CLEARED, dayNotice({ check, from, started: now.started, today })].filter(Boolean) : []
  const dropButton = (
    <button type="button" className="link-button" onClick={() => {
        drop()
        setDeleted(true)
        planRef.current?.focus()
      }}>
      Delete it from this browser
    </button>
  )
  const isAnswered = rest.state !== null && !ill
  // Offered from the first check on. What is kept is what was typed, and a question left open stays open.
  const keepPart = rest.state !== 'done' && !isExample && (
    <div className="keep" ref={keepRef} tabIndex={-1}>
      <p role="status">{kept ? `This plan is kept in this browser. ${underway ? 'Come back' : 'Once you have started it, come back'} after each week and tell us how it went.` : ''}</p>
      {kept ? (
        <>
          {dropButton}
          {isAnswered && <PlanReminder check={check} from={from} started={now.started} today={today} id={reminder} onId={setReminder} />}
        </>
      ) : (
        <>
          <p className="muted small">
            {isAnswered
              ? 'Keep the plan and these answers in this browser, and next week there is one question to answer.'
              : underway
                ? 'Keep the plan and your answers so far in this browser, and answer the rest later.'
                : 'Keep the plan in this browser, and it is here when you have run a week, or missed one.'}{' '}
            Nothing is sent to us. Anyone who uses this browser can see it.
          </p>
          <button type="button" className="button tonal compact" onClick={() => {
              (isAnswered ? answerRef : keepRef).current?.focus()
              setDeleted(false)
              setKept(keep(toKeep))
            }}>
            Keep this plan in this browser
          </button>
          {kept === false && (
            <p className="field-error" role="alert">
              This browser did not let us keep it. Copy the plan instead.
            </p>
          )}
        </>
      )}
    </div>
  )
  const planRest = hasRest && (
    <PlanRest
      check={check}
      rest={rest}
      from={from}
      feeling={feeling}
      onFrom={(week) => {
        weekTop.current = weekRef.current?.getBoundingClientRect().top ?? null
        const moved = moveWeek({ past: answers.past, aside, from, to: week, check, today })
        setGiven({ ...answers, past: moved.past })
        setAside(moved.aside)
        setLastRun('')
        setFrom(week)
        setFeeling(null)
      }}
      start={answers.start}
      startByFile={answers.startBy === 'file'}
      found={found}
      notices={notices}
      filesPart={
        <PlanFiles
          needed={notices.length > 0 || rest.waitsFor === 'start'}
          first={spanOf(check).first}
          files={files}
          found={found}
          started={now.started}
          fromPlan={started === null && now.started !== ''}
          problem={startProblem(now.started, today)}
          today={today}
          onStarted={setStarted}
          onRead={(read) => setFiles((before) => addRead(before, read))}
          onClear={() => {
            setFiles(null)
            setGiven(withoutFiles(given))
            setAside(null)
          }}
        />
      }
      answerRef={answerRef}
      weekRef={weekRef}
      onStart={(value) => setGiven(startChangedBy(answers, value, check.unit, calendar?.plan))}
      onAnswer={(week, answer) => setGiven({ ...answers, past: { ...answers.past, [week]: changedBy(answers.past[week], answer, check.unit, calendar?.week(week)) } })}
      onFeeling={setFeeling}
      lastRun={lastRun}
      today={today}
      onLastRun={setLastRun}
      keepPart={keepPart}
      onNextWeek={() => {
        setGiven({ ...answers, past: answersBefore(answers.past, from, from + 1) })
        // A week that was really finished is asked about anew.
        setAside(null)
        setLastRun('')
        setFrom(from + 1)
        setFeeling(null)
        weekRef.current?.focus()
      }}
    >
      {rest.changed && (
        <div className="entry-actions">
          <button
            type="button"
            className="button compact"
            onClick={() => {
              setText(rest.changed)
              setEdits(rest.edits)
              answerRef.current?.focus()
            }}
          >
            Use these changes in my plan
          </button>
        </div>
      )}
      {rest.changed && <CopyButton key={rest.changed} label="Copy the plan with these changes" text={rest.changed} done="Copied. The weeks behind you are as they were." />}
      {rest.copied && <CopyButton key={rest.copied} label="Copy this answer" text={rest.copied} done="Copied. Paste it into a message to your coach." />}
    </PlanRest>
  )
  const runCount = rows.filter((row) => row.dist !== null).length

  return (
    <div className="page wide plan-check-page">
      {ownToday}
      <div className="page-intro span">
        <h1>Check a plan before you run it</h1>
        <p className="lead">
          Paste a plan from any app, book or coach. You see the first run that jumps too far, and the smallest change
          that would fit.
        </p>
      </div>

      {/* Someone who comes back to a kept plan comes for this, so it stands first and not under the plan. */}
      {saved && planRest && <div className="span plan-rest-first">{planRest}</div>}

      <div className="column plan-entry">
        <section className="card">
          <div className="field">
            <label htmlFor={planId}>Your plan</label>
            <p className="hint" id={`${planId}-hint`}>
              One line for each week or each day, a table copied from a spreadsheet, or a CSV or calendar file.
            </p>
            <textarea
              id={planId}
              ref={planRef}
              className="input"
              rows={8}
              maxLength={MAX_CHARS}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${planId}-hint ${planId}-private`}
              placeholder={'Week 1: 5 km, 8 km, 12 km\nWeek 2: 5 km, 8 km, 13 km'}
              value={text}
              onChange={(event) => newText(event.target.value)}
            />
            <p className="muted small" id={`${planId}-private`}>
              {kept ? 'This plan is kept in this browser until you delete it. Nothing is sent.' : 'Nothing you type here is saved or sent. It is worked out in your browser.'}
            </p>
            {(full || check.read.cut) && (
              <p className="field-error" role="alert">
                That is the most this box can read: {MAX_CHARS.toLocaleString('en-GB')} letters and 400 lines. The rest was left out.
              </p>
            )}
          </div>
          <div className="entry-actions">
            <OpenFile onRead={(read) => (read.error ? setFile(read) : newText(read.text, false, read.note))} />
            {/* The example would take the place of a kept plan. */}
            {!kept && (
              <button
                type="button"
                className="button tonal compact"
                onClick={() => {
                  newText(EXAMPLE_PLAN, true)
                  setOwnLongest({ dist: EXAMPLE_LONGEST, unit: null, early: false })
                  setNoRecent(false)
                }}
              >
                Try an example plan
              </button>
            )}
            {kept && dropButton}
            {text !== '' && !kept && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  newText('')
                  if (isExample) setOwnLongest({ dist: '', unit: null, early: false })
                  planRef.current?.focus()
                }}
              >
                Clear
              </button>
            )}
          </div>
          <p className={deleted ? 'muted small' : 'visually-hidden'} role="status">
            {deleted ? 'Deleted from this browser. The plan stays in the box until you leave this page.' : ''}
          </p>
          {file?.error && (
            <p className="field-error" role="alert">
              {file.error}
            </p>
          )}
          <p className={file?.note ? 'muted small' : 'visually-hidden'} role="status">
            {file?.note ?? ''}
          </p>
          {isExample && <p className="example-note">An invented plan and an invented runner. Paste your own plan over it.</p>}

          {(check.read.needsM || m) && (
            <Choices
              legend="What does “m” mean in this plan?"
              hint="Some lines give a number and “m”."
              columns="segments"
              options={[
                { value: 'miles', label: 'Miles' },
                { value: 'minutes', label: 'Minutes' },
                { value: 'metres', label: 'Metres' },
              ]}
              value={m}
              onChange={setM}
            />
          )}
          {(check.read.needsUnit || (unit && check.read.rows.some((row) => row.dist !== null))) && (
            <Choices
              legend="Are the distances in kilometres or miles?"
              hint="The plan gives numbers with no unit."
              columns="segments"
              options={[
                { value: 'km', label: 'Kilometres' },
                { value: 'mi', label: 'Miles' },
              ]}
              value={unit}
              onChange={setUnit}
            />
          )}
          {(check.read.needsDateOrder || (dateOrder && check.read.dateOrder === dateOrder)) && (
            <Choices
              legend="In the dates, which comes first?"
              hint="Dates such as 03/04 can be read both ways."
              columns="segments"
              options={[
                { value: 'dmy', label: 'The day' },
                { value: 'mdy', label: 'The month' },
              ]}
              value={dateOrder}
              onChange={setDateOrder}
            />
          )}

          {(check.read.needsBeside || check.read.beside) && (
            <Choices
              legend="What is the distance beside each week?"
              hint="The plan gives one for each week and does not say."
              columns="segments"
              options={[
                { value: 'longest', label: 'Longest run' },
                { value: 'total', label: 'Week’s total' },
              ]}
              value={beside}
              onChange={setBeside}
            />
          )}

          {!underway && (
          <>
          <div className="field">
            <label htmlFor={longestId}>Your longest run in the past 30 days</label>
            <p className="hint" id={`${longestId}-hint`}>
              {ownTyped ? 'From your own runs. Change it if it is wrong.' : `One run, in ${knownUnit ? UNIT_NAMES[knownUnit] : 'the unit of your plan'}. Not a week’s total.`}
            </p>
            <div className="field-box">
              <input
                id={longestId}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                maxLength={10}
                disabled={noRecent}
                value={noRecent ? '' : longest}
                onChange={(event) => {
                  setOwnLongest({ dist: event.target.value, unit: knownUnit, early: false })
                  if (event.target.value === '') setOwn(null)
                }}
                aria-invalid={longestBad ? true : undefined}
                aria-describedby={`${longestId}-hint${longestBad ? ` ${longestId}-error` : ''}`}
              />
              {knownUnit && (
                <span className="unit" aria-hidden="true">
                  {knownUnit}
                </span>
              )}
            </div>
            {longestBad && (
              <p className="field-error" id={`${longestId}-error`} role="alert">
                Enter a distance from 0.5 to 250 {UNIT_NAMES[shownUnit]}, such as 8 or 8.5.
              </p>
            )}
          </div>
          <label className="check">
            <input type="checkbox" checked={noRecent} onChange={(event) => setNoRecent(event.target.checked)} />
            <span>I have not run in the past 30 days</span>
          </label>
          </>
          )}
        </section>
      </div>

      <div className="column plan-result">
        {restAnswers ? null : waitsFor === 'text' ? (
          <section className="card">
            <p className="eyebrow">What you get</p>
            <ul className="plain-list">
              <li>Each run is compared with your longest run of the 30 days before it, plus 10%.</li>
              <li>You see every run that goes past that, and what would fit.</li>
              <li>You see how we read each line, and can put any line right.</li>
              <li>Already started, or missed some weeks? Tell us what you ran, and the rest of the plan is checked against that.</li>
            </ul>
          </section>
        ) : (
          <section className="card answer">
            <div className="answer-head">
              <p className="eyebrow">{QUESTION}</p>
              <h2 className="voice second">
                {glue(result ? check.headline : WAITING[waitsFor][0])}
              </h2>
              {planRest && (
                <button type="button" className="link-button" onClick={() => {
                    weekRef.current.focus({ preventScroll: true })
                    weekRef.current.closest('.plan-rest').scrollIntoView({ behavior: 'instant', block: 'start' })
                  }}>
                  Already started, or missed some runs? Go to the weeks ahead
                </button>
              )}
            </div>
            <div className="answer-body">
              <p>{glue(result ? check.basis : WAITING[waitsFor][1])}</p>
              {result && <p className="muted small">{glue(GUIDE_IS)}</p>}
              {check.weeksNote && <p>{glue(check.weeksNote)}</p>}
              {check.placed && <p className="muted small">This plan names no days for some weeks. We put the longest run of such a week last in the week.</p>}
            </div>
            {result && (
              <>
                <PlanBars weeks={result.weeks} unit={shownUnit} />
                <Lines title="Past the guide" clay lines={result.flags.map((run) => flagLine(run, shownUnit))} />
                <Lines
                  title={result.races.some((run) => run.kind === 'race') ? 'The race' : 'The last run'}
                  lines={result.races.map((run) => raceLine(run, shownUnit))}
                />
                <Lines title="Past a marathon" lines={result.beyond.map((run) => beyondLine(run, shownUnit))} />
                {result.beyond.length > 0 && <p className="caution-note">{BEYOND}</p>}
                <Lines title="Nothing to compare with" lines={result.unguided.map((run) => unguidedLine(run, shownUnit))} />
                {result.unguided.length > 0 && <p className="caution-note">{AFTER_BREAK}</p>}
              </>
            )}
          </section>
        )}

        {!underway && result && fit.length > 0 && (
          <section className="card">
            <p className="eyebrow">What would fit</p>
            <h2 className="title">The same plan, with {fit.length === 1 ? '1 run' : `${fit.length} runs`} brought down to the guide</h2>
            <ul className="plain-list">
              {fit.map((line) => (
                <li key={line}>{glue(line)}</li>
              ))}
            </ul>
            {fitWords(result).map((line) => (
              <p key={line}>{glue(line)}</p>
            ))}
            <p className="caution-note">{FIT_NOTE}</p>
            <CopyButton key={changed} label="Copy the changed plan" text={changed} done="Copied. It is your own text, with only these distances changed." />
          </section>
        )}

        {!underway && result && planRest && keepPart && (
          <section className="card">
            <h2 className="title">Come back to this plan</h2>
            {keepPart}
          </section>
        )}

        {!saved && planRest}

        {result && (
          <section className="card">
            <h2 className="title">What this check is, and is not</h2>
            <p>{GUIDE}</p>
            <p>{NOT_CHECKED}</p>
            <p>{WEEKLY}</p>
            <p>
              If something hurts, do not go by this page.{' '}
              {/* The check-in needs an account. Without one, the sentence must not end at a closed door. */}
              {me?.user ? (
                <>
                  <Link to="/check-in">Check in</Link> and tell us how your body feels.
                </>
              ) : (
                'Ask a physiotherapist or a doctor before you follow any plan.'
              )}
            </p>
            {!underway && <CopyButton key={summary} label="Copy this check" text={summary} done="Copied. Paste it into a message to your coach." />}
          </section>
        )}

        {!ill && rows.length > 0 && (
          <section className="card">
            <p className="eyebrow">How we read your plan</p>
            <h2 className="title">
              {runCount} {runCount === 1 ? 'run' : 'runs'} read
              {check.skipped > 0 && `, ${check.skipped} ${check.skipped === 1 ? 'line' : 'lines'} not checked`}
            </h2>
            <p className="muted small">
              Lines with a time, repeats or no distance are not checked, and never guessed. Rest days are left out of this list.
            </p>
            <ol className="read-rows">
              {rows.map((row, at) => (
                <Row
                  key={row.id}
                  /* Three runs of one line say where they come from once, to the eye. A screen reader still hears it each time. */
                  same={at > 0 && rows[at - 1].text === row.text}
                  row={underway ? { ...row, checked: null } : row}
                  unit={shownUnit}
                  known={knownUnit !== null}
                  edit={edits[row.id] ?? {}}
                  onEdit={(id, edit) => setEdits(editsWith(saidEdits, edits, id, edit, knownUnit))}
                />
              ))}
            </ol>
          </section>
        )}
      </div>
      {announce}
    </div>
  )
}

export default PlanCheck
