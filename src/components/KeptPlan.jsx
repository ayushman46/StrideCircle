import { createContext, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { localDay } from '../lib/dates.js'
import {
  ageOf, canFinish, canStart, changesDone, carriedWords, endedOn, firstLines, keptCheck, longestKnown, lookAt, namedChanges, plannedLine, startsLine, weekAnswer, weekNow, weekTitle, withChanges, withPast, withStart, withTold, withWeek,
} from '../lib/keptplan.js'
import { saidUnwell, sayUnwell } from '../lib/handover.js'
import { weekOn } from '../lib/planfill.js'
import { asksOf, useNewDay, useOtherTabs, useSettled } from '../lib/hooks.js'
import { keep, keepOpen, keptSince, openNext, otherTab, readKept, revision } from '../lib/plankeep.js'
import { GUIDE_IS, showDist } from '../lib/plancheck.js'
import { FEELINGS, NO_MAKING_UP, spanOf } from '../lib/planrest.js'
import { useMe, useStopState, useToday } from '../lib/queries.js'
import { formatDay, kmOf } from '../lib/format.js'
import { glue, painOf, restOf } from '../lib/words.js'
import Choices from './Choices.jsx'
import Drawer from './Drawer.jsx'
import { PainLine, RestNotice } from './OwnToday.jsx'
import { LastRun, PastWeek, StartLast, StartRun, StartWhen } from './PlanRest.jsx'
import StartDay from './StartDay.jsx'
import Unsure from './Unsure.jsx'
import '../styles/pages/kept-plan.css'

const OpenPlan = ({ onClick, children = 'Open the whole plan' }) => (
  <Link className="link-button" to="/plan-check" onClick={onClick}>
    {children}
  </Link>
)

/** After the last week there is nothing to check, so nothing is asked about health. The next plan takes the place of this one once it is kept, and not before. */
const Over = ({ look, check, age, who, last, asksLast, onAnswer, onOneRun, children }) => {
  const navigate = useNavigate()
  const known = longestKnown(look, check, age)
  const item = look.rest.asked.at(-1)
  return (
    <>
      {asksLast && item && <PastWeek item={item} unit={check.unit} onAnswer={onAnswer} onOneRun={onOneRun} />}
      <p aria-live="polite">
        {known ? `Your longest run of the past 30 days, by your answers: ${showDist(known, check.unit)}. We fill it in for your next plan.` : `Week ${last} was the last one. There are no weeks left to check.`}
      </p>
      <div className="actions">
        <button
          type="button"
          className="button"
          onClick={() => {
            openNext(known ? String(known) : '', known ? check.unit : null, who)
            navigate('/plan-check')
          }}
        >
          Check your next plan
        </button>
        <OpenPlan onClick={() => keepOpen(null)}>Open this plan</OpenPlan>
        {children}
      </div>
      <p className="muted small">Once you keep the next plan, it takes the place of this one. Until then this one stays in this browser.</p>
    </>
  )
}

const NOT_KEPT = 'This browser did not let us keep that. It is here until you leave this page.'
const dayWords = (iso) => formatDay(iso, { weekday: 'long', day: 'numeric', month: 'long' })
/** The limit of Today where pain holds it down (`painOf`), or null. */
const Lowered = createContext(null)
/** "Still ill" on any page counts on all of them for the rest of the day. */
const feelingNow = () => (saidUnwell() ? 'bad' : null)

/** `seen` is what was kept when the card read it. Once that is not what is kept any more, nothing is written, and `onOther` reads it again. */
const Card = ({ first: kept, seen: read, said: fromTab, today, who, onQuiet, onOther }) => {
  const [plan, setPlan] = useState(kept)
  // The week the runner last put next, and the day of it: what there is to count from when nobody knows the day the plan started.
  const [said, setSaid] = useState(() => ({ from: kept.from, since: keptSince() }))
  const [feeling, setFeeling] = useState(feelingNow)
  const pain = useContext(Lowered)
  const [note, setNote] = useState(null)
  const seen = useRef(read)
  const write = (given, since) => {
    if (revision() !== seen.current) return onOther()
    const isKept = keep({ ...given, ...(ready && { span: [first, last] }) }, since)
    seen.current = revision()
    setNote(isKept ? null : NOT_KEPT)
  }
  // What the last press changed, for the way back: `{ words, back }`.
  const [undo, setUndo] = useState(null)
  const headRef = useRef(null)
  const answerRef = useRef(null)
  const id = useId()
  const check = useMemo(() => keptCheck(plan), [plan])
  const ready = canStart(check)
  const { first, last } = ready ? spanOf(check) : { first: 1, last: 1 }
  // The week the card is about. It is worked out when the card opens, and goes on only when the runner says so.
  const [week, setWeek] = useState(() => (ready ? weekNow(plan, check, { today, since: said.since }) : { next: null, sure: true, starts: null }))
  const { next, sure, starts } = week
  const now = useMemo(() => (ready ? withWeek(plan, next, { check, today }) : plan), [ready, plan, next, check, today])
  const look = useMemo(() => (ready ? lookAt(now, check, { today, feeling, pain }) : null), [ready, now, check, today, feeling, pain])
  const cardRef = useRef(null)
  const { shows } = useSettled(asksOf(look && { ...look.rest, start: now.start }, next), cardRef)
  // Ill, hurt, or back after a break: then the page under this card names no distance either.
  const isQuiet = Boolean(look) && week.next !== null && ['bad', 'back'].includes(look.rest.state)
  useLayoutEffect(() => {
    onQuiet?.(isQuiet)
    return () => onQuiet?.(false)
  }, [isQuiet, onQuiet])
  // The questions that were open when the card came to this week. They stay in view once they are answered, and can be changed.
  const openIn = (at, before) => {
    const { rest } = lookAt(at, check, { today })
    return { start: rest.asksStart && (rest.startBad || rest.startOne !== null || !at.start.trim() || (before === null && Boolean(at.startSaid))), when: !at.startWhen, near: !at.startLast, weeks: rest.asked.filter((item) => item.open).map((item) => item.week) }
  }
  const [asking, setAsking] = useState(() => look && openIn(now, plan.from))
  // "When does week 1 start?", one tap away: the card must not grow under a page that is already there (landing.css).
  const [asksDay, setAsksDay] = useState(false)

  // What the card says of the weeks ahead is kept with the plan. How the runner feels is not.
  const save = (given, feels = feeling) => {
    const then = keptCheck(given)
    const changed = given.from === null ? given : withTold(given, lookAt(given, then, { today, feeling: feels, pain }), then, today)
    setPlan(changed)
    write(changed, changed.from > last ? endedOn(said, changed.from, today) : undefined)
  }
  const goTo = (to, isSure) => {
    const moved = withWeek(plan, to, { check, today })
    setWeek({ next: to, sure: isSure, starts: null })
    if (to !== plan.from) setSaid({ from: to, since: today })
    setAsking(openIn(moved, plan.from))
    setFeeling(feelingNow())
    setUndo(null)
    headRef.current?.focus()
    return moved
  }

  // The day is one and the same for the card and for Plan check, and the week follows it.
  const giveDay = (started) => {
    // Weeks that are not over by this day were not behind the runner: then the plan goes back to the week of the day.
    const byDay = weekOn(check, started, today)
    const isAhead = plan.from !== null && (byDay === null || plan.from > byDay)
    const given = { ...withWeek(plan, isAhead ? (byDay === null || byDay === first ? null : byDay) : plan.from), started, still: undefined }
    const then = weekNow(given, check, { today, since: said.since })
    setPlan(given)
    setUndo(null)
    write(given)
    setWeek(then)
    setAsking(openIn(withWeek(given, then.next, { check, today }), plan.from))
    setAsksDay(false)
    setFeeling(feelingNow())
    headRef.current?.focus()
  }

  if (!ready) {
    return (
      <section className="card kept-plan" aria-labelledby={id}>
        <h2 className="title big" id={id}>Your plan is in this browser</h2>
        <p>One question about it is still open. Once it is answered, we can look at your weeks.</p>
        <div className="actions"><OpenPlan /></div>
      </section>
    )
  }

  const { rest } = look
  const age = ageOf(look.now, check, said, today)
  const answer = next === null ? null : weekAnswer(rest, check, next)
  // What to do this week stands in sight, with the longest run we count. How the guide is made, and what is about later weeks, is under it.
  const isAside = (line) => Boolean(answer?.distances) && line === NO_MAKING_UP
  const isOver = next !== null && next > last
  const shown = next ?? first
  const finish = (
    <button type="button" className="link-button" onClick={() => {
        save(goTo(shown + 1, true), feelingNow())
        setUndo({
          words: `Week ${shown} counts as finished.`,
          back: () => {
            setPlan(plan)
            write(plan, said.since ?? undefined)
            setWeek(week)
            setSaid(said)
            setAsking(asking)
            setFeeling(feelingNow())
          },
        })
      }}>
      I have finished week {shown}
    </button>
  )
  // What this card says of the week, Plan check says too: the week goes along, once it is certain.
  const open = <OpenPlan onClick={() => { if (sure && next !== plan.from) write(now) }} />
  const onOneRun = (dist) => save({ ...now, oneRun: [...(now.oneRun ?? []), kmOf(dist, check.unit)] })
  const onAnswer = (past, given) => {
    save(withPast(now, check, look, past, given))
  }
  const answeredWeeks = asking?.weeks.filter((past) => !rest.asked.find((item) => item.week === past)?.open) ?? []
  const upTo = asking?.weeks.find((past) => !answeredWeeks.includes(past))
  const questions = next === null || rest.state === 'bad' ? [] : rest.asked.filter((item) => answeredWeeks.includes(item.week) || item.week === upTo)
  const startOpen = Boolean(asking?.start) && rest.asksStart && (rest.startBad || rest.startOne !== null || !now.start.trim())
  const asksFeeling = rest.waitsFor === 'feeling' || rest.state !== null || (rest.waitsFor === 'start' && feeling !== null)
  const isStuck = ['day', 'start', 'week'].includes(rest.waitsFor)
  const knowsDay = starts !== null || look.now.calendar !== null
  const dayField = <StartDay isOpened check={check} from={plan.from} started={look.now.started} today={today} onDay={giveDay} />
  const dayButton = (words, className = 'link-button') => <button type="button" className={className} onClick={() => setAsksDay(true)}>{words}</button>
  const notOver = !(plan.still === today) && plan.from !== next && (!sure || next - (plan.from ?? first) === 1) && (
    <button type="button" className="link-button" onClick={() => save({ ...goTo(plan.from, true), still: today }, feelingNow())}>
      Week {plan.from ?? first} is not over yet
    </button>
  )
  const fitted = rest.changed ? withChanges(now, look) : null
  const changes = fitted ? namedChanges(check, keptCheck(fitted)) : []
  const isNamed = changes.every((line) => answer?.headline === `${line}.` || answer?.runs.includes(line))
  const noDistance = feeling === 'bad' || feeling === 'well' || rest.state === 'back' || Boolean(pain)

  return (
    <section className="card kept-plan" ref={cardRef} aria-labelledby={id}>
      <div className="kept-head">
        <h2 className="title big" id={id} ref={headRef} tabIndex={-1}>{next === null ? `Your plan: ${last - first + 1} ${last === first ? 'week' : 'weeks'}` : weekTitle(check, next)}</h2>
        {!isOver && !noDistance && <p>{glue(next === null || starts ? firstLines(check, shown).join(' ') : plannedLine(check, next))}</p>}
      </div>
      {fromTab && <p role="alert">{fromTab}</p>}
      {!isOver && Object.keys(check.lost).length > 0 && <p>Changes you made to this plan do not count now. Open the whole plan to see why.</p>}
      <div className="kept-undo" role="status">
        {undo && (
          <>
            <p>{undo.words}</p>
            <button type="button" className="link-button" onClick={() => {
                undo.back(plan)
                setUndo(null)
                headRef.current?.focus()
              }}>
              Undo
            </button>
          </>
        )}
      </div>
      {starts ? (
        <>
          <p>{startsLine(starts, plan.started === null)} After each week, say here how it went.</p>
          {asksDay && dayField}
          <div className="actions">{open}{!asksDay && dayButton('Change the start day')}</div>
        </>
      ) : next === null ? (
        <>
          <p>
            {knowsDay
              ? `Week ${first} started on ${dayWords(look.now.started)}. After each week, say here how it went. Then we check the next one against what you ran.`
              : `We do not know when your plan starts, so we cannot tell which week it is.`}
          </p>
          {asksDay && dayField}
          <div className="actions">{!knowsDay && !asksDay && dayButton('Give the day', 'button compact')}{finish}{open}{knowsDay && !asksDay && dayButton('Change the start day')}</div>
        </>
      ) : isOver ? (
        <Over onOneRun={onOneRun} look={look} check={check} age={age} who={who} last={last} asksLast={asking.weeks.includes(last) && age(last) <= 30} onAnswer={onAnswer}>
          {knowsDay && !asksDay && dayButton('Change the start day')}
          {asksDay && dayField}
        </Over>
      ) : (
        <>
          {asking.start && shows('Start') && rest.state !== 'bad' && (
            <StartRun first={first} value={now.start} bad={rest.startBad} one={rest.startOne} onOneRun={onOneRun} about={carriedWords(now)} unit={check.unit} onChange={(value) => save(withStart(now, check, look, value))} />
          )}
          {!startOpen && questions.map((item) => <PastWeek key={item.week} item={item} unit={check.unit} onAnswer={onAnswer} onOneRun={onOneRun} />)}
          {asking.when && shows('When') && <StartWhen first={first} value={now.startWhen ?? null} onChange={(startWhen) => save({ ...now, startWhen })} />}
          {shows('Near') && (asking.near || !now.startLast) && <StartLast first={first} value={now.startLast ?? null} startWhen={now.startWhen} onChange={(startLast) => save({ ...now, startLast })} />}
          {shows('Last') && <LastRun value={now.lastRun ?? ''} bad={rest.lastBad} today={today} onChange={(value) => save({ ...now, lastRun: value || undefined })} />}
          {isStuck && rest.waitsFor !== 'start' && <p>The day your plan started and the week do not fit together. Put it right in the whole plan.</p>}
          {asksFeeling && (
            <Choices legend="How are you now?" hint="This answer is never stored." columns="three wordy" options={FEELINGS} value={feeling} onChange={(feels) => {
                sayUnwell(feels === 'bad')
                setFeeling(feels)
                save(now, feels)
              }} />
          )}
          {pain && answer && feeling !== 'bad' && <PainLine pain={pain} />}
          {rest.waitsFor === 'start' && (asksDay ? dayField : <p>We need the day week {first} started. Without it we cannot tell how long ago your runs were. {dayButton('Give the day')}</p>)}
          <div className="kept-answer" ref={answerRef} tabIndex={-1} aria-live="polite">
            {answer && (
              <>
                <h3 className="voice second">{glue(answer.headline)}</h3>
                {answer.lines.filter((line) => !isAside(line)).map((line) => <p key={line}>{glue(line)}</p>)}
                {answer.runs.length > 0 && <ul className="plain-list">{answer.runs.map((run) => <li key={run}>{glue(run)}</li>)}</ul>}
                {!isNamed && (
                  <>
                    <p>These changes would fit:</p>
                    <ul className="plain-list">{changes.map((line) => <li key={line}>{glue(line)}</li>)}</ul>
                  </>
                )}
              </>
            )}
          </div>
          <div className="actions">
            {rest.changed && (
              <button
                type="button"
                className="button compact"
                onClick={() => {
                  save(fitted)
                  setUndo({
                    words: changesDone(changes),
                    back: (current) => save({ ...current, text: now.text, edits: now.edits, isFitted: now.isFitted }),
                  })
                  answerRef.current?.focus()
                }}
              >
                Use these changes in my plan
              </button>
            )}
            {notOver}
            {open}
            {answer && rest.state !== 'bad' && canFinish(look.now, check, next) && finish}
            {knowsDay && !asksDay && rest.state !== 'bad' && dayButton('Change the start day')}
          </div>
          {knowsDay && asksDay && dayField}
          {answer && !knowsDay && (asksDay ? dayField : <p className="muted small">We do not know the day week {first} started, so we count from your last answer. {dayButton('Give the day')}</p>)}
          {(answer?.more.length > 0 || answer?.distances) && (
            <Drawer label={answer.more.length ? `Later weeks: ${answer.more.length === 1 ? '1 thing' : `${answer.more.length} things`} to know` : 'How we count'}>
              {answer.more.map((line) => <p key={line}>{glue(line)}</p>)}
              {answer.lines.filter(isAside).map((line) => <p key={line}>{glue(line)}</p>)}
              {answer.distances && <p className="muted small">{glue(GUIDE_IS)}</p>}
            </Drawer>
          )}
        </>
      )}
      {note && <p className="field-error" role="alert">{note}</p>}
    </section>
  )
}

const Low = ({ safe, children }) => <Lowered value={useMemo(() => painOf(safe), [safe])}>{children}</Lowered>

/** For a runner who is signed in: when Today says not to run, or does not answer, this card names no distance either, as on Plan check. */
const ForRunner = ({ children, onQuiet }) => {
  const today = useToday()
  const isQuiet = !today.isPending && (!today.data?.safe || Boolean(restOf(today.data.safe)))
  useLayoutEffect(() => {
    if (isQuiet) onQuiet?.(true)
    return () => onQuiet?.(false)
  }, [isQuiet, onQuiet])
  if (today.isPending) return <div />
  const safe = today.data?.safe
  if (!safe) return <Unsure account={today} />
  return restOf(safe) ? <RestNotice pain={safe} /> : <Low safe={safe}>{children}</Low>
}

const lookUp = (round, said = null) => ({ round, said, kept: readKept(), seen: revision(), today: localDay(new Date()) })
/** What another tab kept is taken over. `said` is the line about it. */
const lookAgain = (before) => lookUp(before.round + 1, revision() === before.seen ? null : otherTab(readKept()))

/**
 * The plan that is kept in this browser, at the top of the front page: which week it is, how the last one went, how the runner is now, and one
 * answer. `onQuiet` is told whether this card gives no distance because the runner should rest. An empty box stands for it while something is on its way, and nothing at all when what was kept cannot be read.
 */
const KeptPlan = ({ onQuiet }) => {
  const account = useMe()
  const { stop, unsure } = useStopState()
  // Another day, another tab or Back can have changed what is kept, and how the runner is now is asked anew.
  const [{ round, said, kept, seen, today }, setOpened] = useState(() => lookUp(0))
  const again = () => setOpened(lookAgain)
  useEffect(() => {
    const onShow = (event) => { if (event.persisted) setOpened(lookAgain) }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])
  useOtherTabs(() => { if (revision() !== seen) again() })
  useNewDay(today, again)
  // Who is not known may be a runner who was told to stop: the page says so where its own answer stands. A visitor who was never
  // signed in is not held up when our server cannot be reached.
  if (stop || (unsure && !account.isFetching)) return null
  if (!kept) return said && <p className="kept-gone" role="alert">{said}</p>
  if (account.isPending || unsure) return <div />
  const user = account.data?.user
  const card = <Card key={round} first={kept} seen={seen} said={said} onOther={again} today={today} who={user?.id ?? null} onQuiet={onQuiet} />
  return user ? <ForRunner onQuiet={onQuiet}>{card}</ForRunner> : card
}

export default KeptPlan
