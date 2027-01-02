import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link } from 'react-router-dom'
import { DAY_NAMES, MAX_CHARS } from '../../shared/engine/plan-read.js'
import { BEYOND } from '../../shared/engine/safe.js'
import Announce from '../components/Announce.jsx'
import Choices from '../components/Choices.jsx'
import Drawer from '../components/Drawer.jsx'
import LeftOut from '../components/LeftOut.jsx'
import OwnToday, { PainLine, RestNotice } from '../components/OwnToday.jsx'
import PlanAhead from '../components/PlanAhead.jsx'
import PlanBars from '../components/PlanBars.jsx'
import PlanCalendar from '../components/PlanCalendar.jsx'
import { Cost, OtherRuns, Verdict } from '../components/PlanVerdict.jsx'
import PlanFiles from '../components/PlanFiles.jsx'
import PlanReminder from '../components/PlanReminder.jsx'
import OneRun from '../components/OneRun.jsx'
import PlanNext from '../components/PlanNext.jsx'
import PlanRest from '../components/PlanRest.jsx'
import { PlanShare, SharedHead, SharedPlan } from '../components/PlanShare.jsx'
import StartDay from '../components/StartDay.jsx'
import StopNotice from '../components/StopNotice.jsx'
import Unsure from '../components/Unsure.jsx'
import { countedRuns } from '../lib/counted.js'
import { localDay } from '../lib/dates.js'
import { formatDay, formatRunDate, kmOf } from '../lib/format.js'
import { handedOver, handOver, saidUnwell, sayUnwell, takeOver } from '../lib/handover.js'
import { focusMain, useInBrowser, useNewDay, useOtherTabs, useTitle } from '../lib/hooks.js'
import {
  AFTER_BREAK, beyondLine, buildCheck, copyText, costOf, EXAMPLE_LONGEST, EXAMPLE_PLAN, EXAMPLE_WHEN, fromKm, GUIDE, GUIDE_IS, NOT_CHECKED,
  planWithChanges, raceLine, showDist, startsFrom, unguidedLine, UNIT_NAMES, verdictOf, WEEKLY, WHEN, whenBefore, WHEN_HINT,
} from '../lib/plancheck.js'
import { FILE_TYPES, planFromFile, readCalendar } from '../lib/planfile.js'
import { lostWords, placeEdits } from '../lib/planedits.js'
import { addRead, answered, changedBy, CLEARED, dayNotice, dayNumber, dayOfRun, daysOf, editsIn, editsSaid, editsWith, filesNotice, heldDay, inUnitOf, NOTHING_GIVEN, planNow, planStart, startChangedBy, startProblem, typedIn, unitSaid, weekOn, whenForOf, withoutFiles } from '../lib/planfill.js'
import { carried, carriedWords, changesDone, namedChanges, openedAt } from '../lib/keptplan.js'
import { forget, isForNext, isSamePlan, keep, keepOpen, keptSince, otherTab, readKept, readOpen, revision } from '../lib/plankeep.js'
import { reminderDays } from '../lib/planremind.js'
import { nextRun, nextWords, weekUnderWay } from '../lib/plannext.js'
import { answersBefore, buildRest, FEELINGS, moveWeek, NOT_NOW, restWords, spanOf, toldBy, weeksAhead, weeksBehind } from '../lib/planrest.js'
import { canLink } from '../lib/planshare.js'
import { useMe, useStopState } from '../lib/queries.js'
import { glue, painLine } from '../lib/words.js'
import '../styles/pages/plan-check.css'

const QUESTION = 'Does any run jump too far?'
const WAITING = {
  runs: ['We could not find a distance in this text.', 'Write each run with its distance, such as “Mon 5 km” or “Week 1: 5k, 8k, 12k”. You can also add a distance to a line below.'],
  times: ['This plan is in minutes, and the check needs distances.', 'Write a distance on each long run, such as “Sun 16 km”, here or beside a line below. We do not turn a time into a distance.'],
  groups: ['There are plans for more than one person or group here.', 'Paste only yours: the days, and the one row or column that is for you. If more than one is yours, paste one at a time.'],
  m: ['Does “m” mean miles here?', 'Some lines say “m”, which could be miles, minutes or metres. We do not guess. Choose one under your plan.'],
  unit: ['Are the distances in kilometres or miles?', 'The plan gives numbers with no unit, and we do not guess. Choose one under your plan.'],
  dates: ['Which comes first in the dates, the day or the month?', 'Dates such as 03/04 can be read both ways. Choose one under your plan.'],
  beside: ['Is that the longest run of each week, or its total?', 'The plan gives one distance for each week and does not say which. The answer would be very different, so we do not guess. Choose one under your plan.'],
  totals: ['Weekly totals cannot be checked.', 'This check compares single runs. Add the longest run of each week, such as “Week 1: 30 km, long run 12 km”.'],
  weeks: ['Which week is each run in?', 'We found many runs and nothing that says when they are. Write “Week 1” before the first ones, “Week 2” before the next, or put a day or a date before each run.'],
  when: ['The result comes after one more answer: how long before the plan was your longest run?', 'Choose one under your plan. A run counts for 30 days, so the result for this plan changes with the day of that run, and we do not guess.'],
  one: ['First: was that long distance one run?', 'Every figure here would be made from it, so there is no answer before we know. Answer beside the box, or type your longest single run.'],
  longest: ['One more number: your longest run in the past 30 days.', 'Every run is compared with the longest run of the 30 days before it. For the first weeks of the plan, that is a run you have already done.'],
}

const Lines = ({ title, lines }) =>
  lines.length > 0 && (
    <section className="found">
      <h3 className="title">{title}</h3>
      <ul className="plain-list">
        {lines.map((line) => (
          <li key={line}>{glue(line)}</li>
        ))}
      </ul>
    </section>
  )

/** Copies a text, or shows it in a box where the browser has no clipboard. `quiet` draws it as a link, beside a button that matters more. Give it the text as its key: a new text has not been copied. */
const CopyButton = ({ label, text, done, rows = 8, quiet = false }) => {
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
        <button type="button" className={quiet ? 'link-button' : 'button tonal compact'} onClick={copy}>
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
  // While nobody has said what a bare number is, the line shows it bare too.
  const dist = row.dist === null ? '' : showDist(row.dist, known ? unit : '').trim()
  const isRun = row.dist !== null
  const state = row.off ? 'Left out' : row.checked?.state === 'past' ? (row.checked.near ? 'Just past the guide' : row.checked.kind === 'run' ? 'Past the guide' : 'A jump') : null
  const change = (patch) => onEdit(row.id, { ...edit, ...patch })
  return (
    <li className={`${row.off ? 'read-row off' : isRun ? 'read-row' : 'read-row unread'}${same ? ' same' : ''}`}>
      <div className="read-main">
        <p className="read-as">
          {isRun ? (
            <>
              <b>
                {row.label}: <span className="keep">{dist}</span>
              </b>
              {row.race && <span className="chip">Race</span>}
            </>
          ) : (
            <b>Not checked. {row.badEdit ? 'We could not read that distance.' : row.why}</b>
          )}
          {state && <span className={state === 'Left out' || row.checked.near ? 'chip' : 'chip clay'}>{state}</span>}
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
        <span className="visually-hidden">{isRun ? `${row.label}, ${dist}` : row.text}</span>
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

/** The plan had this line as a run, and we have no doubt about it. What the runner changes does not count: a line that is open must not change places. */
const isPlain = (row) => row.written !== null && !row.notes?.length

/** Lines of the plan. Three runs of one line say where they come from once, to the eye. A screen reader still hears it each time. */
const Rows = ({ rows, children }) => <ol className="read-rows">{rows.map((row, at) => children(row, at > 0 && rows[at - 1].text === row.text))}</ol>

/** More than one line came or went at once: a paste or a file, and not a key. */
const isPasted = (old, text) => Math.abs(text.split('\n').length - old.split('\n').length) > 1

// `plan` and `longest` are what stands in the boxes at first. A shared link gives a plan (`shared`, see PlanShare.jsx), and a
// test gives both: it has no browser to type in. `notice` is about a link that was not opened, and `onGone` is
// called when the shared plan is no longer the one on the page.
const PlanCheck = ({ plan = '', longest: startLongest = '', when: atFirst = null, noRecent: startNoRecent = false, shared = null, notice = null, onGone = null, onOther = null, fromTab = null }) => {
  useTitle('Plan check')
  const { stop, unsure } = useStopState()
  const account = useMe()
  const me = account.data
  // A plan the runner asked this browser to keep. Without one everything starts empty.
  const who = me?.user?.id ?? null
  // Or the page is for the next one, and the kept one waits until that is kept.
  const [isNext] = useState(() => !plan && isForNext(who) && readKept() !== null)
  const [saved] = useState(() => (plan || isNext ? null : readKept()))
  // What was typed before a look at another page of the site. What was kept comes first.
  // Runs the runner sent here from the page for their own files, for as long as this page is open. Their longest counts as their own.
  const [handed, setHanded] = useState(handedOver)
  // Sent here just now, they are newer than any longest run typed before, and no part of the example.
  const [before] = useState(() => {
    // After Back to a shared plan, what was typed beside it is still there. It is not when it was typed beside another plan.
    const typed = !plan || shared?.isBack ? readOpen(who) : null
    // A kept plan opens on the week that is next by the day it started.
    const open = (saved && openedAt(saved, { today: localDay(new Date()), since: keptSince() })) ?? (plan && typed && !isSamePlan(plan, typed.text) ? null : typed)
    if (!handed?.isNew || !open) return open
    return open.isExample ? null : { ...open, longest: '', longestUnit: null, longestEarly: false, when: null, noRecent: false }
  })
  useEffect(takeOver, [])
  const [text, setText] = useState(before?.text ?? plan)
  // A plan that came in one piece needs no large box: what is under it comes nearer. Nothing moves for somebody who types.
  const [isShort, setIsShort] = useState(text !== '')
  // Lines that a shared link left out: they were not checked, and the answer has to say so here too.
  const [left, setLeft] = useState(before?.left ?? shared?.left ?? 0)
  // As typed, with the unit it was typed in: `{ dist, unit, early }` (see `typedIn`).
  const [ownLongest, setOwnLongest] = useState({ dist: before?.longest ?? startLongest, unit: before?.longestUnit ?? null, early: before?.longestEarly ?? false })
  const [own, setOwn] = useState(handed?.longestKm ?? null)
  const [resting, setResting] = useState(undefined)
  const [lowered, setLowered] = useState(null)
  const [noRecent, setNoRecent] = useState(before?.noRecent ?? startNoRecent)
  // How long before the plan that run was, and the same for the run asked about in a plan under way. A new distance is another run.
  const [ownWhen, setWhen] = useState(before?.when ?? atFirst)
  const [whenFor, setWhenFor] = useState(before?.whenFor ?? null)
  const [startWhen, setStartWhen] = useState(before?.startWhen ?? null)
  const [startLast, setStartLast] = useState(before?.startLast ?? null)
  const [unit, setUnit] = useState(before?.unit ?? null)
  const [dateOrder, setDateOrder] = useState(before?.dateOrder ?? null)
  const [beside, setBeside] = useState(before?.beside ?? null)
  const [m, setM] = useState(before?.m ?? null)
  // By the names that the lines have now. One that fits no line stays until the runner has read that it does not count.
  const [ownEdits, setEdits] = useState(() => {
    if (!before?.edits) return {}
    const { edits, lost } = placeEdits(before.edits, buildCheck(before).read)
    return { ...edits, ...lost }
  })
  const [isExample, setIsExample] = useState(before?.isExample ?? false)
  // What became of an opened file: `{ note }` or `{ error }`. It is about that file only, so new text clears it.
  const [file, setFile] = useState(null)
  // A plan that is under way: the first week not started, and how the weeks before it went.
  // A shared plan whose dates say that weeks of it are over opens on the next one: how those went is asked first.
  const [sharedFrom] = useState(() => (shared && !before?.from ? weekUnderWay(plan, localDay(new Date())) : null))
  const [ownFrom, setFrom] = useState(before?.from ?? sharedFrom)
  // Whether the runner chose that week on this visit. The week of a kept plan goes on with the calendar until they do.
  const [isChosen, setIsChosen] = useState(!saved || saved.still === localDay(new Date()))
  // How they went, and the longest run before the plan (`start`): what the runner said, or what this browser kept of run files.
  const [given, setGiven] = useState(() => {
    if (!before) return NOTHING_GIVEN
    const { past, start, startBy, startRuns, startUnit, startDay, startLost } = before
    return inUnitOf({ past, start, startBy, startRuns, startUnit, startDay, startLost }, buildCheck(before).unit)
  })
  // Answers of weeks that are ahead by the week now chosen, for the way back. Only in this page, and never kept.
  const [aside, setAside] = useState(null)
  // The day of the last run, or 'unsure': asked only where the plan cannot tell how long the break before the chosen week is.
  const [lastRun, setLastRun] = useState(before?.lastRun ?? '')
  // What was read from run files. Only here, and gone with the page. `started` is the day the plan began, as
  // typed, and null until the runner has touched it: then it is the day the plan gives.
  const [files, setFiles] = useState(before?.isExample ? null : (handed?.files ?? null))
  // The recordings in them that the runner said were a race. The others that do not look like theirs count nowhere on this page.
  const [races, setRaces] = useState([])
  const [started, setStarted] = useState(before?.started ?? null)
  const [today, setToday] = useState(() => localDay(new Date()))
  const [feeling, setFeeling] = useState(null)
  // They said so before they came here, on the page for their own runs or on this one.
  const [unwell, setUnwell] = useState(saidUnwell)
  const feel = (value) => {
    sayUnwell(value === 'bad')
    setFeeling(value)
  }
  // A page that was left open overnight: how the runner was yesterday is no answer for today.
  useNewDay(today, (day) => {
    hasActed.current = false
    setToday(day)
    setFeeling(null)
    setUnwell(false)
  })
  // The day on which the longest run was typed, and what became of it once the plan was under way (`carried`).
  const [longestOn, setLongestOn] = useState(before?.longestOn ?? null)
  const [startSaid, setStartSaid] = useState(before?.startSaid ?? null)
  const [askWhen, setAskWhen] = useState(before?.askWhen ?? false)
  // What we said of the weeks ahead (`toldBy`): a week for which we gave another answer than the plan is not "as planned" later.
  const [told, setTold] = useState(before?.told ?? {})
  // null: not kept. true: kept, and every change is kept too. false: this browser did not allow it.
  const [kept, setKept] = useState(saved ? true : null)
  // What is kept now, as this page read or wrote it. Another tab can change it, and then this page takes that over (`onOther`) and writes nothing.
  // `hasActed`: only what the runner does is kept, and not that the page was opened or that a day went by.
  const [atStart] = useState(revision)
  const seen = useRef(atStart)
  const hasActed = useRef(Boolean(handed?.isNew))
  const [hasOther, setHasOther] = useState(atStart !== null)
  useEffect(() => {
    const act = () => { hasActed.current = true }
    const kinds = ['click', 'input', 'change', 'drop']
    for (const kind of kinds) document.addEventListener(kind, act, true)
    return () => { for (const kind of kinds) document.removeEventListener(kind, act, true) }
  }, [])
  const isOld = () => kept && revision() !== seen.current
  useOtherTabs(() => {
    if (isOld()) onOther?.()
    else setHasOther(revision() !== null)
  })
  // The name of the calendar reminder. A new plan in this page takes the place of the old one, and so does its reminder.
  const [reminder, setReminder] = useState(before?.reminder ?? null)
  // The name its runs have in the calendar. Another plan gets another: two plans may stand in one calendar.
  const [runsId, setRunsId] = useState(before?.runsId ?? null)
  // Where the focus goes when the button that had it is gone.
  const answerRef = useRef(null)
  const weekRef = useRef(null)
  const keepRef = useRef(null)
  const planRef = useRef(null)
  const headRef = useRef(null)
  // Where the week's box stood when a week was chosen. The cards above it go or come back then, and the questions the
  // runner was about to answer would leave the window with them.
  const weekTop = useRef(null)
  const [deleted, setDeleted] = useState(false)
  // "When does week 1 start?" is asked once, when the plan is kept. After that it waits behind a button.
  // What "Use these changes in my plan" did last: `{ now, words, text, edits, isFitted }`, the last three as they were before.
  const [used, setUsed] = useState(null)
  const [dayOpen, setDayOpen] = useState(saved ? false : null)
  const isShared = shared !== null && text === shared.text
  const [unfolded, setUnfolded] = useState(false)
  const folded = isShared && !unfolded
  // Under the next long run of a shared plan, the whole check is one tap away.
  const [isWhole, setIsWhole] = useState(false)
  // Long distances that the runner said were one run, in kilometres. Their own recorded run is one.
  const [saidOne, setSaidOne] = useState(before?.oneRun ?? [])
  const inBrowser = useInBrowser()
  // The box holds the plan with the changes that fit this runner. That one is not for others.
  const [isFitted, setIsFitted] = useState(before?.isFitted ?? false)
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
  // Runs sent here have a day, and a plan with dates has one too: then nobody has to count. Without dates it is asked for.
  const sentOn = ownTyped ? (handed?.longestRun ?? null) : null
  const when = ownWhen ?? (sentOn && whenBefore(dayOfRun(sentOn), dayNumber(planStart(first, today))))
  const firstDay = started ?? heldDay(first, today, before?.held ?? null, ownFrom).day
  const { lead, weekday, moved } = daysOf(firstDay, ownTyped ? today : longestOn, whenFor)
  const nowFor = whenForOf({ when: ownWhen, whenFor, longestOn: ownTyped ? today : longestOn }, firstDay) ?? null
  if (nowFor !== whenFor) setWhenFor(nowFor)
  const oneRun = useMemo(() => (ownTyped ? [...saidOne, own] : saidOne), [saidOne, ownTyped, own])
  const check = useMemo(
    () => buildCheck({ text, unit, dateOrder, beside, m, longest, when, noRecent, edits, left, lead, weekday, moved, oneRun }),
    [text, unit, dateOrder, beside, m, longest, when, noRecent, edits, left, lead, weekday, moved, oneRun],
  )

  const canStart = check.result !== null || ['longest', 'when'].includes(check.waitsFor)
  // The day the plan gives. It is held, so that it does not change with the clock under the answers.
  const [lastHeld, setHeld] = useState(before?.held ?? null)
  const held = canStart ? heldDay(check, today, lastHeld, ownFrom) : lastHeld
  if (held !== lastHeld) setHeld(held)
  const byDay = canStart && !isChosen && ownFrom !== null ? weekOn(check, started ?? held.day, today) : null
  const from = byDay === null ? ownFrom : Math.max(ownFrom, byDay)
  const judged = useMemo(() => files && countedRuns(files.runs, races, new Date().toISOString()), [files, races])
  const now = useMemo(
    () => planNow({ check, files: canStart && judged ? { runs: judged.counted } : null, from, given, started, held, today }),
    [check, canStart, judged, from, given, started, held, today],
  )
  const { found, answers, calendar } = now
  // Runs in weeks that are said to be ahead: an answer that leaves them out would speak of a break that was none. So there is none yet.
  const clash = filesNotice({ found, check, from, started: now.started, today })
  const hasClash = clash !== null
  // Where pain holds the limit of Today down, no distance here goes past it.
  const low = me?.user ? lowered : null
  const rest = useMemo(() => {
    const built = buildRest(check, { from, feeling: hasClash && feeling !== 'bad' ? null : feeling, pain: low, ...answers, startWhen, startLast, askWhen, told, weekday: now.weekday, today: now.today, lastRun, date: today, oneRun })
    return hasClash && ['feeling', 'when', 'last'].includes(built.waitsFor) ? { ...built, asksWhen: false, asksLast: false, waitsFor: 'files' } : built
  }, [check, from, answers, startWhen, startLast, askWhen, told, feeling, low, now, lastRun, today, hasClash, oneRun])

  // PlanRest says what is new in its answer itself. The page says the two things that it cannot: an answer that stands there
  // when that part comes back (words that arrive together with their own live region are often not read out), and one that only
  // lost a line, such as the one about an illness.
  const pain = me?.user && !stop ? resting : null
  const waiting = !stop && (unsure || pain === undefined)
  // While the page gives no distance to somebody who is stopped, that is what it said of these weeks.
  const nowTold = toldBy(told, stop || pain || unwell ? { state: 'bad' } : waiting ? { state: null } : rest, check, { from, today })
  if (nowTold !== told) setTold(nowTold)
  const hasRest = !stop && !waiting && !pain && canStart && (weeksAhead(check).length > 0 || from !== null)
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
    return { text, ...(canStart && { span: [spanOf(check).first, spanOf(check).last] }), unit, dateOrder, beside, m, longest: dist, longestUnit, longestEarly, when, ...(whenFor && { whenFor }), startWhen, ...(startLast && { startLast }), noRecent, edits: saidEdits, from, ...answers, started, held, ...(lastRun && { lastRun }), ...(reminder && { reminder }), ...(runsId && { runsId }), ...(left > 0 && { left }), ...(oneRun.length > 0 && { oneRun }),
      told, ...((ownTyped || longestOn) && { longestOn: ownTyped ? today : longestOn }), ...(startSaid && { startSaid }), ...(askWhen && { askWhen }), ...(isFitted && { isFitted }), ...(before?.still && from === before.from && { still: before.still }) }
  }, [check, canStart, text, unit, dateOrder, beside, m, ownTyped, knownUnit, saidLongest, when, whenFor, startWhen, startLast, noRecent, saidEdits, from, answers, started, held, lastRun, reminder, runsId, left, oneRun, told, longestOn, startSaid, askWhen, isFitted, before, today])
  useEffect(() => {
    if (!kept || !hasActed.current) return
    if (revision() !== seen.current) onOther?.()
    else {
      keep(toKeep)
      seen.current = revision()
    }
  }, [kept, toKeep, onOther])
  const isOwnFile = Boolean(handed && ownTyped)
  // Deleted is deleted: then it is not there either once this page is left.
  useEffect(() => {
    keepOpen(kept || deleted ? null : { ...toKeep, isExample, isOwnFile }, who, isNext)
  }, [kept, deleted, toKeep, isExample, isOwnFile, who, isNext])

  const clearFiles = () => {
    setFiles(null)
    setRaces([])
    if (handed) {
      handOver(null)
      setHanded(null)
      setOwn(null)
    }
    setGiven(withoutFiles(given))
    setAside(null)
  }
  // "Remove" in another tab takes the runs away here too (MyRuns.jsx listens for it, and was there first).
  useEffect(() => {
    const look = () => handed && !handedOver() && clearFiles()
    window.addEventListener('storage', look)
    return () => window.removeEventListener('storage', look)
  })

  const { result, waitsFor, rows } = check
  const waitsWith = waitsFor === 'longest' && check.asksOne !== null ? 'one' : waitsFor
  // Under way, the answer to the plan as it was written would stand against the answer to the rest of it.
  const underway = from !== null
  const restAnswers = underway && canStart
  // One and the same on the page with a stop and without: what comes back after it is said again. The stop says itself.
  // For somebody who was sent the plan, the next long run comes first. Not while Today holds the limit down: then no other figure may stand here.
  const next = isShared && !low ? nextRun({ check, rest, from, started: now.started, today }) : null
  const nextFirst = next !== null && !underway
  const announce = <Announce key="announce" text={stop || waiting || unwell ? '' : pain ? pain.headline : restAnswers ? news.says : waitsFor === 'text' ? '' : nextFirst ? nextWords(next) : result ? check.headline : WAITING[waitsWith][0]} />

  const ownToday = me?.user && <OwnToday key="own" onFound={handed ? null : setOwn} onRest={setResting} onPain={setLowered} quiet={Boolean(stop)} />

  if (stop || waiting || pain) {
    return (
      <div className="page plan-check-page">
        <div className="page-intro">
          <h1>Check a plan before you run it</h1>
        </div>
        {/* A runner who is stopped, or told not to run on Today, gets no distance here either, nor one who may be. */}
        {unsure && !stop && (!me?.user || resting !== undefined) && <Unsure account={account} />}
        {ownToday}
        <StopNotice stop={stop} />
        {pain && <RestNotice pain={pain} />}
        {announce}
      </div>
    )
  }

  if (unwell) {
    return (
      <div className="page plan-check-page">
        <div className="page-intro">
          <h1>Check a plan before you run it</h1>
        </div>
        {ownToday}
        <section className="notice care">
          <h2 className="notice-title">{NOT_NOW.headline}</h2>
          <p className="urgent">
            <strong>{NOT_NOW.lines[0]}</strong>
          </p>
          {NOT_NOW.lines.slice(1).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>
        <section className="card">
          <Choices
            legend="How are you now?"
            hint="You said today that you are ill or something hurts. Nothing you typed here is lost. This answer is never stored."
            columns="three wordy"
            options={FEELINGS}
            value="bad"
            onChange={(value) => {
              flushSync(() => {
                feel(value)
                setUnwell(false)
              })
              planRef.current?.focus()
            }}
          />
        </section>
      </div>
    )
  }

  /** False when another tab kept something newer: that is not deleted unseen. */
  const drop = () => {
    if (isOld()) {
      onOther?.()
      return false
    }
    forget()
    seen.current = revision()
    setHasOther(false)
    setKept(null)
    return true
  }
  const newText = (value, example = false, note = null) => {
    setText(value)
    setIsShort(value !== '' && (isShort || isPasted(text, value)))
    setEdits({})
    setFeeling(null)
    // A word changed in the weeks ahead does not undo what the runner told us. Another plan does, and so does a change
    // in the weeks behind: the answers would then stand beside other weeks.
    setDeleted(false)
    const same = !example && isSamePlan(text, value)
    const behind = (of) => weeksBehind(buildCheck({ text: of, unit, dateOrder, beside, m }), from)
    if (!same) {
      onGone?.()
      setLeft(0)
      setIsFitted(false)
      setTold({})
      setStartSaid(null)
      setAskWhen(false)
      setM(null)
      setWhen(null)
      setStartWhen(null)
      setStartLast(null)
      setFiles(example ? null : (handed?.files ?? null))
      setRaces([])
      setStarted(null)
      setRunsId(null)
      setDayOpen(null)
      // Kept was the other plan. This one is kept when the runner asks for it.
      if (kept && !drop()) return
    }
    if (!same || (from !== null && behind(text) !== behind(value))) {
      setFrom(null)
      setIsChosen(true)
      setGiven(NOTHING_GIVEN)
      setAside(null)
      setLastRun('')
    }
    setFile(note ? { note } : null)
    setIsExample(example)
  }
  const shownUnit = check.unit
  const full = text.length >= MAX_CHARS
  const longestBad = !noRecent && longest.trim() !== '' && check.longest === null && check.asksOne === null
  const summary = result ? `${low ? `${painLine(low)}\n\n` : ''}${copyText(check, inBrowser ? `${window.location.origin}/plan-check` : null)}` : ''
  const changed = result ? planWithChanges(check) : ''
  const verdict = result ? verdictOf(result) : null
  const cost = result ? costOf(result) : null
  const ill = rest.state === 'bad'
  // "Use these changes in my plan" can be undone for as long as the text is as it made it.
  const undo = used?.now === text ? used : null
  const notices = canStart && rest.state !== 'bad' ? [now.cleared && CLEARED, !clash && dayNotice({ check, from, started: now.started, today })].filter(Boolean) : []
  // The plan's own day stands until the runner gives another, or takes it away.
  const isPlansDay = started === null && now.started !== ''
  const planFirst = canStart ? spanOf(check).first : 1
  const knowsDay = now.started !== '' && (from === null || calendar !== null)
  const asksDay = dayOpen ?? !knowsDay
  const weekNote = !isChosen && saved && from !== null && from !== saved.from && calendar
    ? `${from > spanOf(check).last ? 'The plan is over' : `Week ${from} is next`}, by the day week ${planFirst} started. ${saved.from === null ? 'We ask how the weeks before it went.' : `Last time it was week ${saved.from}, and we ask how the weeks since went.`}`
    : isShared && sharedFrom !== null && from === sharedFrom ? `By the dates of the plan, week ${from} is next. We ask how the weeks before it went.` : null
  const moveTo = (week, day = started) => {
    const moved = moveWeek({ past: answers.past, aside, from, to: week, check, today })
    // A plan that was kept before it began: its longest run then is the one from before the plan.
    const first = saved?.from === null && from === null && week !== null ? carried({ ...toKeep, started: day }, check, { next: week, today }) : {}
    const { told: toldFirst, startSaid: said, startWhen: age, askWhen: asks, ...start } = first
    if (toldFirst) setTold(toldFirst)
    if (said) setStartSaid(said)
    if (start.start) {
      setStartWhen(age)
      setStartLast(null)
      setAskWhen(asks)
    }
    setGiven({ ...answers, ...start, past: moved.past })
    setAside(moved.aside)
    setLastRun('')
    setFrom(week)
    setFeeling(null)
  }
  const giveDay = (day) => {
    const week = weekOn(check, day, today)
    // Weeks that are not over by this day were not behind the runner.
    const isAhead = from !== null && (week === null || from > week)
    flushSync(() => {
      setStarted(day)
      setDayOpen(false)
      if (isAhead) moveTo(week === null || week === planFirst ? null : week, day)
      setIsChosen((was) => was && !isAhead)
      // Week 1 is over already: this is a plan under way.
      if (from === null && week !== null && week > planFirst) {
        moveTo(week, day)
        setIsChosen(false)
      }
    })
    ;(from === null && week > planFirst ? weekRef : keepRef).current?.focus()
  }
  const dropButton = (
    <button type="button" className="link-button" onClick={() => {
        if (!drop()) return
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
      <p role="status">{kept && underway && from > spanOf(check).last ? 'This plan is kept in this browser until you delete it.' : kept ? `This plan is kept in this browser. ${underway ? 'Come back' : 'Once you have started it, come back'} after each week and tell us how it went.` : ''}</p>
      {kept && canStart && rest.waitsFor !== 'start' && (
        asksDay ? (
          <StartDay isOpened={dayOpen === true} check={check} from={from} started={now.started} today={today} onDay={giveDay} onUnknown={() => {
              setDayOpen(false)
              keepRef.current?.focus()
            }} />
        ) : (
          <p>
            {knowsDay
              ? `Week ${planFirst} ${now.started > today ? 'starts' : 'started'} on ${formatDay(now.started, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}${isPlansDay ? ', by your plan' : ''}.`
              : `We do not know when week ${planFirst} ${from === null ? 'starts' : 'started'}, so we cannot tell which week it is.`}{' '}
            <button type="button" className="link-button" onClick={() => setDayOpen(true)}>
              {knowsDay ? 'Change' : 'Give'}<span className="visually-hidden">{knowsDay ? '' : 'the day'} the day week {planFirst} starts</span>
            </button>
          </p>
        )
      )}
      {kept && canStart && from === null && !asksDay && reminderDays({ check, from, started: now.started, today }) && (
        <Drawer label="Put a weekly reminder in your calendar">
          <PlanReminder Title={null} check={check} from={from} started={now.started} today={today} id={reminder} onId={setReminder} />
        </Drawer>
      )}
      {kept ? dropButton : (
        <>
          <p className="muted small">
            {isAnswered
              ? 'Keep the plan and these answers in this browser, and next week there is one question to answer.'
              : underway
                ? 'Keep the plan and your answers so far in this browser, and answer the rest later.'
                : 'Keep the plan in this browser, and it is here when you have run a week, or missed one.'}{' '}
            Nothing is sent to us. Anyone who uses this browser can see it.
            {hasOther && ' It takes the place of the plan this browser keeps now.'}
          </p>
          <button type="button" className={nextFirst ? 'link-button' : 'button tonal compact'} onClick={() => {
              (isAnswered && knowsDay ? answerRef : keepRef).current?.focus()
              setDeleted(false)
              const isKept = keep(toKeep, today)
              seen.current = revision()
              setKept(isKept)
              // From now on the kept plan is the one that comes back.
              if (isKept) onGone?.()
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
  const addOne = (dist) => setSaidOne([...saidOne, kmOf(dist, check.unit)])
  const planRest = hasRest && (
    <PlanRest
      check={check}
      rest={rest}
      pain={low}
      from={from}
      feeling={feeling}
      onFrom={(week) => {
        weekTop.current = weekRef.current?.getBoundingClientRect().top ?? null
        moveTo(week)
        setIsChosen(true)
      }}
      start={answers.start}
      startWhen={startWhen}
      onStartWhen={setStartWhen}
      startLast={startLast}
      onStartLast={setStartLast}
      startNote={carriedWords({ startSaid, start: answers.start })}
      startByFile={answers.startBy === 'file'}
      found={found}
      notices={notices}
      weekNote={weekNote}
      clash={rest.state === 'bad' ? null : clash}
      onClash={(week) => {
        moveTo(week)
        setIsChosen(true)
        weekRef.current?.focus()
      }}
      filesPart={
        <>
          <PlanFiles
            needed={notices.length > 0}
            first={spanOf(check).first}
            files={files}
            counted={judged?.counted}
            found={found}
            started={now.started}
            fromPlan={isPlansDay}
            problem={startProblem(now.started, today)}
            today={today}
            onStarted={setStarted}
            onRead={(read) => setFiles((before) => addRead(before, read))}
            onAnswer={(asks, answer) => setFiles((before) => answered(before, asks, answer))}
            onClear={clearFiles}
          />
          {judged && !ill && (
            <LeftOut
              items={judged.leftOut}
              races={races}
              level={4}
              className="left-out"
              onRace={(id, on) => setRaces((before) => (on ? [...before, id] : before.filter((one) => one !== id)))}
            />
          )}
        </>
      }
      next={underway ? next : null}
      answerRef={answerRef}
      weekRef={weekRef}
      onStart={(value) => {
        setStartWhen(null)
        setStartLast(null)
        setStartSaid(null)
        setAskWhen(false)
        setGiven(startChangedBy(answers, value, check.unit, calendar?.plan))
      }}
      onAnswer={(week, answer) => setGiven({ ...answers, past: { ...answers.past, [week]: changedBy(answers.past[week], answer, check.unit, calendar?.week(week)) } })}
      onFeeling={feel}
      lastRun={lastRun}
      today={today}
      onLastRun={setLastRun}
      onOneRun={addOne}
      dayPart={rest.waitsFor === 'start' && (
        <StartDay check={check} from={from} started={now.started} today={today} onDay={(day) => {
            if (kept) giveDay(day)
            else flushSync(() => setStarted(day))
            answerRef.current?.focus()
          }} />
      )}
      keepPart={keepPart}
      isKept={Boolean(kept)}
      onNextWeek={() => {
        setGiven({ ...answers, past: answersBefore(answers.past, from, from + 1) })
        // A week that was really finished is asked about anew.
        setAside(null)
        setLastRun('')
        setFrom(from + 1)
        setIsChosen(true)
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
              const after = buildCheck({ text: rest.changed, unit, dateOrder, beside, m, longest, when, noRecent, edits: editsIn(editsSaid(rest.edits, knownUnit), knownUnit), left, oneRun })
              setUsed({ now: rest.changed, words: changesDone(namedChanges(check, after)), text, edits: ownEdits, isFitted })
              setText(rest.changed)
              setIsFitted(true)
              setEdits(rest.edits)
              answerRef.current?.focus()
            }}
          >
            Use these changes in my plan
          </button>
        </div>
      )}
      <div className={undo ? 'entry-actions' : undefined} role="status">
        {undo && (
          <>
            <p>{undo.words}</p>
            <button type="button" className="link-button" onClick={() => {
                setText(undo.text)
                setEdits(undo.edits)
                setIsFitted(undo.isFitted)
                setUsed(null)
                answerRef.current?.focus()
              }}>
              Undo
            </button>
          </>
        )}
      </div>
      <PlanAhead
        key={`${from} ${text}`}
        check={check}
        rest={rest}
        started={calendar ? now.started : ''}
        copyButton={(label, copied, done) => <CopyButton key={copied} label={label} text={copied} done={done} />}
        onUse={(next) => {
          setText(next)
          // The new text may have no date in it. The weeks still began on the day that is known.
          if (calendar) setStarted(now.started)
          setIsFitted(true)
          setEdits({})
          // The new text says all of this itself.
          setUnit(null)
          setM(null)
          setBeside(null)
          setDateOrder(null)
          setFile({ note: 'The new plan is in the box now.' })
          answerRef.current?.focus()
        }}
      />
      <PlanCalendar
        check={check}
        // After an illness or a break there is no file with distances, also not of the weeks after.
        result={feeling === 'fine' && rest.state !== 'done' && !isExample ? (rest.result ?? null) : null}
        given={rest.given}
        leave={rest.leave}
        lastAt={rest.lastAt}
        from={from}
        canMove={Boolean(rest.given)}
        started={now.started}
        onStarted={isPlansDay ? null : setStarted}
        today={today}
        id={runsId}
        onId={setRunsId}
        reminder={kept && isAnswered && rest.state !== 'done' && !isExample ? (Title) => <PlanReminder Title={Title} check={check} from={from} started={now.started} today={today} id={reminder} onId={setReminder} /> : null}
      >
        {rest.changed && <CopyButton quiet key={rest.changed} label="Copy the plan with these changes" text={rest.changed} done="Copied. The weeks behind you are as they were." />}
        {rest.copied && <CopyButton quiet key={rest.copied} label="Copy this answer" text={rest.copied} done="Copied. Paste it into a message to your coach." />}
      </PlanCalendar>
    </PlanRest>
  )
  // A plan from somebody else, with the one question not answered: nothing but that question, and the way for a plan under way.
  const isOpen = isShared && !underway && !result
  const offersCopy = !underway && !low && Boolean(cost)
  // With no run in the past 30 days the runner comes back from a break: no file with distances. A plan that is in the box twice would be in the file twice.
  const offersCalendar = !underway && !low && result !== null && !noRecent && !isExample && !check.twice
  // The plan as it was written, for anyone. Under way it is one runner's own.
  const offersShare = !underway && !isOpen && !isExample && !isFitted && canLink(check)
  const runCount = rows.filter((row) => row.dist !== null).length
  const readNote = <p className="muted small">Lines with a time, repeats or no distance are not checked, and never guessed. Rest days are left out of this list.</p>
  const plainRows = rows.filter(isPlain)
  const oddRows = rows.filter((row) => !isPlain(row))
  const drawRow = (row, same) => (
    <Row
      key={row.id}
      same={same}
      row={underway ? { ...row, checked: null } : row}
      unit={shownUnit}
      known={knownUnit !== null}
      edit={edits[row.id] ?? {}}
      onEdit={(id, edit) => setEdits(editsWith(saidEdits, edits, id, edit, knownUnit))}
    />
  )

  const hidesRest = nextFirst && !isWhole
  // Under the size of the jump, so that nothing stands between a run and how far past the guide it is.
  const toTheRest = planRest && (
    <button type="button" className="link-button" onClick={() => {
        weekRef.current.focus({ preventScroll: true })
        weekRef.current.closest('.plan-rest').scrollIntoView({ behavior: 'instant', block: 'start' })
      }}>
      Already started, or missed some runs? Go to the weeks ahead
    </button>
  )

  return (
    <div className="page wide plan-check-page">
      {ownToday}
      <div className="page-intro span">
        <h1>Check a plan before you run it</h1>
        <p className="lead" hidden={folded}>
          Paste a plan from any app, book or coach. You see which runs jump too far, which one to look at first, and
          the smallest change that would fit.
        </p>
      </div>

      {notice}
      {fromTab && <p className="span" role="alert">{fromTab}</p>}
      {lostWords(check.lost) && (
        <section className="card span">
          <h2 className="title">Changes of yours that do not count now</h2>
          <p>{lostWords(check.lost)}</p>
          <div className="entry-actions">
            <button
              type="button"
              className="button tonal compact"
              onClick={() => {
                setEdits(Object.fromEntries(Object.entries(saidEdits).filter(([id]) => !check.lost[id])))
                focusMain()
              }}
            >
              I have read this
            </button>
          </div>
        </section>
      )}

      {/* Someone who comes back to a kept plan comes for this, so it stands first and not under the plan. */}
      {saved && planRest && <div className="span plan-rest-first">{planRest}</div>}

      <div className="column plan-entry">
        <section className="card">
          {isShared && <SharedHead shared={shared} folded={folded} underway={underway} onShow={() => {
              flushSync(() => setUnfolded(true))
              planRef.current?.focus()
            }} />}
          <div className="field" hidden={folded}>
            <label htmlFor={planId}>Your plan</label>
            <p className="hint" id={`${planId}-hint`} hidden={isShort}>
              One line for each week or each day, a table copied from a spreadsheet, or a CSV or calendar file.
            </p>
            <textarea
              id={planId}
              ref={planRef}
              className={isShort ? 'input short' : 'input'}
              rows={isShort ? 5 : 8}
              maxLength={MAX_CHARS}
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${planId}-hint ${planId}-private`}
              placeholder={'Week 1: 5 km, 8 km, 12 km\nWeek 2: 5 km, 8 km, 13 km'}
              value={text}
              onChange={(event) => newText(event.target.value)}
              onPaste={(event) => {
                // Read before the box cuts it: a calendar is long, and its runs are not.
                const read = readCalendar(event.clipboardData.getData('text/plain'))
                if (!read) return
                event.preventDefault()
                const { selectionStart, selectionEnd } = event.currentTarget
                newText([text.slice(0, selectionStart).trimEnd(), read.text, text.slice(selectionEnd).trimStart()].filter(Boolean).join('\n').slice(0, MAX_CHARS), false, read.note)
              }}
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
          <div className="entry-actions" hidden={folded}>
            <OpenFile onRead={(read) => (read.error ? setFile(read) : newText(read.text, false, read.note))} />
            {/* The example would take the place of a kept plan, and of one that was just pasted. */}
            {!kept && (!isShort || isExample) && (
              <button
                type="button"
                className="button tonal compact"
                onClick={() => {
                  newText(EXAMPLE_PLAN, true)
                  setOwnLongest({ dist: EXAMPLE_LONGEST, unit: null, early: false })
                  setWhen(EXAMPLE_WHEN)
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
                  setLongestOn(today)
                  setWhen(null)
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
            <OneRun dist={check.asksOne} unit={shownUnit} field={longestId} onYes={addOne} />
          </div>
          <label className="check">
            <input type="checkbox" checked={noRecent} onChange={(event) => setNoRecent(event.target.checked)} />
            <span>I have not run in the past 30 days</span>
          </label>
          {(check.needsWhen || next?.asksWhen) && (
            <Choices legend="How long before the plan was that run?" hint={sentOn ? `${WHEN_HINT} It was on ${formatRunDate(sentOn)}.` : WHEN_HINT} columns="two" options={WHEN} value={when} onChange={(value) => {
                setWhen(value)
                setWhenFor(null)
              }} />
          )}
          </>
          )}

          {/* On a phone the answer is under the box, and perhaps under the window. On a desk it is beside it. */}
          {result && !underway && (
            <div className="see-answer">
              <p>{glue(nextFirst ? [next.headline, next.numbers ?? next.act].join(' ') : check.headline)}</p>
              {!verdict && !nextFirst && <p className="muted small">{glue(GUIDE_IS)}</p>}
              <button type="button" className="link-button" onClick={() => {
                  headRef.current.focus({ preventScroll: true })
                  headRef.current.closest('.card').scrollIntoView({ behavior: 'instant', block: 'start' })
                }}>
                See the answer
              </button>
            </div>
          )}
        </section>
      </div>

      <div className="column plan-result">
        {low && !restAnswers && result && <PainLine pain={low}>The changed plan and the calendar file wait for your next check-in.{' '}</PainLine>}
        {nextFirst && (
          <section className="card">
            <PlanNext next={next} headRef={headRef}>
              {next.assumed && toTheRest}
              <button type="button" className="button tonal" aria-expanded={isWhole} onClick={() => setIsWhole(!isWhole)}>
                {isWhole ? 'Hide the whole check' : 'See the whole check'}
              </button>
              <p className="muted small">The run to look at first, the other runs, the race, and how we read the plan.</p>
              {planRest && keepPart}
            </PlanNext>
          </section>
        )}
        {hidesRest || restAnswers || (isOpen && waitsFor === 'longest') ? null : waitsFor === 'text' ? (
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
              <h2 className="voice second" ref={nextFirst ? null : headRef} tabIndex={-1}>
                {glue(result ? check.headline : WAITING[waitsWith][0])}
              </h2>
              {result && !verdict && <p className="muted small">{glue(GUIDE_IS)}</p>}
              {!verdict && !next?.assumed && toTheRest}
            </div>
            {verdict && <Verdict verdict={verdict} />}
            <div className="answer-body">
              {verdict && !next?.assumed && toTheRest}
              {!result && <p>{glue(WAITING[waitsWith][1])}</p>}
              {check.twice && (
                <p>
                  The same plan is in the box two times.{' '}
                  <button type="button" className="link-button" onClick={() => {
                    newText(check.twice)
                    planRef.current?.focus()
                  }}>Keep one of them</button>
                </p>
              )}
              {check.weeksNote && <p>{glue(check.weeksNote)}</p>}
            </div>
            {result && (
              <>
                <PlanBars weeks={result.weeks} unit={shownUnit} />
                <div className="answer-basis">
                  <p>{glue(check.basis)}</p>
                  {check.placed && <p className="muted small">This plan names no days for some weeks. We put the longest run of such a week last in the week.</p>}
                </div>
                {verdict && <OtherRuns groups={verdict.groups} about={verdict.about} />}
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

        {!underway && !hidesRest && cost && <Cost cost={cost} result={result} />}

        {/* After what the changes cost: every way to take the plan along, and to keep it, in one place. */}
        {!underway && !hidesRest && (result || offersShare) && (
          <section className="card plan-take">
            <h2 className="title">{result ? 'What next' : 'Take the plan with you'}</h2>
            {offersCopy && <CopyButton key={changed} label="Copy the changed plan" text={changed} done="Copied. It is your own text, with only these distances changed." />}
            {result && <CopyButton quiet key={summary} label="Copy this check" text={summary} done="Copied. Paste it into a message to your coach." />}
            {offersCalendar && <PlanCalendar check={check} result={result} started={now.started} onStarted={isPlansDay ? null : setStarted} today={today} id={runsId} onId={setRunsId} />}
            {offersShare && <PlanShare key={text} check={check} started={now.started} today={today} Copy={CopyButton} />}
            {result && planRest && !nextFirst && keepPart}
          </section>
        )}

        {!saved && !(hidesRest && !next.assumed) && planRest}

        {result && !hidesRest && (
          <section className="card">
            <h2 className="title">What this check is, and is not</h2>
            <p>{GUIDE}</p>
            <p>{NOT_CHECKED} Weekly totals are not checked either.</p>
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
            <Drawer label={verdict && !underway ? 'Why no weekly totals, and what a longer run changes' : 'Why no weekly totals'}>
              <p>{WEEKLY}</p>
              {verdict && !underway && <p>{glue(startsFrom(check.longest, shownUnit))}</p>}
            </Drawer>
          </section>
        )}

        {!ill && !isOpen && !hidesRest && rows.length > 0 && (
          <section className="card">
            <p className="eyebrow">How we read your plan</p>
            <h2 className="title">
              {runCount} {runCount === 1 ? 'run' : 'runs'} read
              {check.skipped > 0 && `, ${check.skipped} ${check.skipped === 1 ? 'line' : 'lines'} not checked`}
            </h2>
            {check.skipped > 0 && readNote}
            {oddRows.length > 0 && <Rows rows={oddRows}>{drawRow}</Rows>}
            {plainRows.length > 0 && (
              <Drawer label={plainRows.length === 1 ? 'See or change the run that we read' : `See or change ${oddRows.length ? `the ${plainRows.length} runs with no doubt` : `all ${plainRows.length} runs`}`}>
                {check.skipped === 0 && readNote}
                <Rows rows={plainRows}>{drawRow}</Rows>
              </Drawer>
            )}
          </section>
        )}
      </div>
      {announce}
    </div>
  )
}

/** The page of one link, or of none. It is drawn anew with what another tab kept, and is then no longer about a plan from a link. */
const WithTabs = (props) => {
  const [other, setOther] = useState({ round: 0, says: null })
  const onOther = useCallback(() => setOther(({ round }) => ({ round: round + 1, says: otherTab(readKept()) })), [])
  const taken = other.round ? { plan: '', shared: null, onGone: null, fromTab: other.says } : null
  return <PlanCheck key={other.round} {...props} {...taken} onOther={onOther} />
}

const PlanCheckPage = (props) => <SharedPlan>{({ key, ...link }) => <WithTabs key={key} {...props} {...link} />}</SharedPlan>

export default PlanCheckPage
