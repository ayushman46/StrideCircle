import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Announce from '../components/Announce.jsx'
import Answer from '../components/Answer.jsx'
import Choices from '../components/Choices.jsx'
import DistanceLane from '../components/DistanceLane.jsx'
import Drawer from '../components/Drawer.jsx'
import ExportHelp from '../components/ExportHelp.jsx'
import FileQuestions from '../components/FileQuestions.jsx'
import { Arrow } from '../components/icons.jsx'
import LeftOut from '../components/LeftOut.jsx'
import OwnToday, { PainLine, RestNotice } from '../components/OwnToday.jsx'
import PlanInput from '../components/PlanInput.jsx'
import RangeLane from '../components/RangeLane.jsx'
import { RecordsAnswer, RecordsTable } from '../components/RecordTimes.jsx'
import StopNotice from '../components/StopNotice.jsx'
import Unsure from '../components/Unsure.jsx'
import { RACES } from '../lib/constants.js'
import { countedRuns } from '../lib/counted.js'
import { formatClock, formatKm } from '../lib/format.js'
import { handedOver, handOver, held, hold, sayUnwell } from '../lib/handover.js'
import { useHeldPlace, useNow, useTitle } from '../lib/hooks.js'
import {
  engineRuns, forgetRuns, hasTimes, joinKept, keepRuns, KEPT_RUNS, lacksEffort, raceOf, readKept, readLines, readStored, recordsOf, REMOVED, removeRuns, saidOfFiles,
  todayOf,
} from '../lib/myruns.js'
import { readPlan } from '../lib/plan.js'
import { addRead, answered, isInPart, skippedCount, skippedLines, withoutFiles } from '../lib/planfill.js'
import { clearOpen } from '../lib/plankeep.js'
import { AFTER_ILLNESS, FEELINGS, NOT_NOW } from '../lib/planrest.js'
import { useMe, useStopState } from '../lib/queries.js'
import { shownRecords } from '../lib/records.js'
import { runsFromFiles } from '../lib/runfiles.js'
import { MY_RUNS } from '../lib/site.js'
import { flagLabel, glue, isPlanOver, painLine } from '../lib/words.js'
import '../styles/pages/my-runs.css'

const NOTHING = { files: null, races: [], isSample: false, kept: null }
const EMPTY = { runs: [], skipped: [] }
const NO_RUNS = []

/** What the page holds from before, or what this browser kept, or nothing. `kept` is true while every change is kept, and false when the browser refused. */
function atFirst() {
  const before = held()
  if (before) return before
  const kept = readKept()
  return kept ? { ...NOTHING, ...joinKept(EMPTY, [], kept), kept: true } : NOTHING
}

/** Plan check goes by these runs no longer, in its box and in its weeks. */
const takeBack = () => {
  if (handedOver()) clearOpen(withoutFiles)
  handOver(null)
}

// Another tab of this site may keep the same runs. What it does to them counts here too, also while another page is open.
let isListening = false
let onOtherTab = null
function listen() {
  if (isListening) return
  isListening = true
  window.addEventListener('storage', ({ key, newValue }) => {
    const before = held()
    if ((key !== KEPT_RUNS && key !== null) || before?.kept !== true) return
    const kept = readStored(newValue)
    takeBack()
    // "Remove" there takes them away here. When only the tick was taken away, they stay until this page is closed.
    const after = newValue === REMOVED ? NOTHING : kept ? { ...before, ...joinKept(before.files, before.races, kept, true) } : { ...before, kept: null }
    hold(after)
    onOtherTab?.(after)
  })
}

/** Choosing the files, what was read, keeping it and taking it away. There is no distance in here: nobody has said yet how they are. */
const Files = ({ state, nowIso, onRead, onAnswer, onSample, onKeep, onRemove }) => {
  const { files, isSample, kept } = state
  const hintId = useId()
  const input = useRef(null)
  const button = useRef(null)
  const [reading, setReading] = useState(0)
  const [failed, setFailed] = useState(false)
  const box = useRef(null)
  const mark = useHeldPlace(reading > 0, box)
  const choose = async (event) => {
    const chosen = Array.from(event.target.files ?? [])
    // The same files can be chosen again.
    event.target.value = ''
    if (!chosen.length) return
    setFailed(false)
    setReading(chosen.length)
    const read = await runsFromFiles(chosen, { whole: true }).catch(() => null)
    mark()
    if (read) onRead(read)
    else setFailed(true)
    setReading(0)
  }
  const skipped = files && !reading ? skippedLines(files.skipped) : []
  const own = files && !isSample
  const has = own && files.runs.length > 0
  const asks = files && !reading ? (files.asks ?? []) : []
  return (
    <section className="card" ref={box}>
      <h2 className="title">Your run files</h2>
      <p>
        Choose .fit, .tcx or .gpx files, a .zip with these in it, the Activities.csv of Garmin Connect, or the activities.csv of a full export. You
        can choose many at once.
      </p>
      <div className="file-actions">
        <button
          type="button"
          ref={button}
          className={has ? 'button tonal' : 'button'}
          aria-disabled={reading > 0 || undefined}
          onClick={() => !reading && input.current.click()}
        >
          {has ? 'Add more files' : 'Choose files'}
        </button>
        {/* No `accept`: a phone that does not know an ending would not let the runner choose the file. */}
        <input ref={input} type="file" multiple aria-label="Run files" hidden onChange={choose} />
        {!files && !reading && (
          <button type="button" className="link-button" onClick={onSample}>
            Try it with invented runs
          </button>
        )}
      </div>
      <div className="files-read" role="status">
        {reading > 0 && <p>Reading {reading === 1 ? '1 file' : `${reading} files`}…</p>}
        {files && !reading && isSample && <p>These are the runs of an invented runner. Choose your own files at any time.</p>}
        {files && !reading && !files.runs.length && asks.length > 0 && <p>One more answer below, and we can count what was read.</p>}
        {files && !reading && (files.runs.length > 0 || !asks.length) && readLines(files.runs, nowIso).map((line) => <p key={line}>{line}</p>)}
        {skipped.length > 0 && <p>{skippedCount(files.skipped)}</p>}
      </div>
      {failed && (
        <p className="field-error" role="alert">
          We could not load the part of this site that reads run files. Check your connection and try again.
        </p>
      )}
      <FileQuestions
        asks={asks}
        onAnswer={(...answer) => {
          onAnswer(...answer)
          button.current.focus()
        }}
      />
      {skipped.length > 0 && (
        <div className="files-skipped">
          <h3 className="title">Left out</h3>
          <ul className="plain-list small">
            {skipped.map(({ why, names }) => (
              <li key={why}>
                <b>{names}:</b> {why}
              </li>
            ))}
          </ul>
        </div>
      )}
      {files && !reading && (
        <>
          <div className="keep-row">
            {has && (
              <label className="check">
                <input type="checkbox" checked={kept === true} aria-describedby={hintId} onChange={(event) => onKeep(event.target.checked)} />
                <span>Keep on this device</span>
              </label>
            )}
            <button
              type="button"
              className="button tonal"
              onClick={() => {
                onRemove()
                button.current.focus()
              }}
            >
              Remove
            </button>
          </div>
          {has && (
            <p className="muted small" id={hintId}>
              Off unless you tick it. It keeps the date, distance and times of each run, and whether you called it a race. It does not keep your
              files, routes, heart rate or how you feel. Anyone who uses this browser can see it.
            </p>
          )}
          {kept === false && (
            <p className="field-error" role="alert">
              This browser did not let us keep the runs, or has no room for them. They stay on this page until you close it.
            </p>
          )}
        </>
      )}
    </section>
  )
}

const isLowered = (safe, pain) => Boolean(pain) && safe.limitKm > pain.km

/** How far today, as on Today, and the distance of a plan beside it. */
const HowFar = ({ all, nowIso, sources, feeling, pain }) => {
  const [typed, setTyped] = useState('')
  const safe = useMemo(() => saidOfFiles(todayOf(all, nowIso)), [all, nowIso])
  const settled = readPlan({ typed, settled: typed, safe: null })
  const checked = useMemo(() => (settled.km === null ? null : todayOf(all, nowIso, settled.km)), [all, nowIso, settled.km])
  const plan = readPlan({ typed, settled: typed, safe: checked })
  const over = isPlanOver(checked?.planned)
  const from = sources.get(safe.longestRunId)
  // Today knows of the pain, and the files do not.
  if (isLowered(safe, pain)) {
    return (
      <section className="card">
        <h2 className="title">How far today?</h2>
        <PainLine pain={pain}>These files alone would give more, so we go by Today.{' '}</PainLine>
      </section>
    )
  }
  return (
    <Answer question="How far today?" answer={safe} level={2} highlight={safe.limitKm && !safe.beyond ? formatKm(safe.limitKm * 1000) : false}>
      {feeling === 'well' && (
        <p>
          <strong>{AFTER_ILLNESS}</strong>
        </p>
      )}
      {safe.limitKm > 0 && (
        <>
          {from && <p className="muted small from-file">{from}</p>}
          <DistanceLane longestKm={safe.longestKm} limitKm={safe.limitKm} label={flagLabel(safe)} plannedKm={checked?.planned?.km ?? null} over={over} />
          <PlanInput value={typed} onChange={setTyped} answer={plan.answer} invalid={plan.invalid} />
        </>
      )}
      {safe.status === 'needs_input' && (
        <p>
          There is a box for that number on <Link to="/">the front page</Link>.
        </p>
      )}
    </Answer>
  )
}

const RaceRange = ({ all, nowIso, needsFiles }) => {
  const [distanceM, setDistanceM] = useState(10000)
  const race = useMemo(() => (needsFiles ? null : raceOf(all, nowIso, distanceM)), [all, nowIso, distanceM, needsFiles])
  if (!race) {
    return (
      <section className="card">
        <h2 className="title">For a race range, choose your files again</h2>
        <p>
          The range also looks at heart rate and climb, and we do not keep those on this device. Choose the files of the last 90 days and it
          comes back.
        </p>
      </section>
    )
  }
  const ready = race.status === 'ok'
  return (
    <>
      <Answer
        question="What time can you honestly race?"
        answer={race}
        level={2}
        highlight={ready && `${formatClock(race.lowSec)} to ${formatClock(race.highSec)}`}
      >
        <Choices legend="Distance" hideLegend columns="segments" options={RACES} value={distanceM} onChange={setDistanceM} />
        {ready && <RangeLane lowSec={race.lowSec} midSec={race.midSec} highSec={race.highSec} />}
        {/tell us a race result/i.test(race.detail) && <p>This page has no box for a race result. Choose the file of that race instead.</p>}
        {ready && !all.some((run) => run.weather) && (
          <p className="caution-note">
            We do not know how warm it was on those days: asking would send out where you ran. So this range makes no allowance for heat.
          </p>
        )}
      </Answer>
      <p className="visually-hidden" role="status">
        {race.headline}
      </p>
    </>
  )
}

/** Records and a race range, when the files say how long a distance took without a stop. */
const Times = ({ all, runs, nowIso }) => {
  const records = useMemo(() => recordsOf(all, nowIso), [all, nowIso])
  if (!hasTimes(all)) {
    return (
      <section className="card">
        <h2 className="title">No records and no race range from these files</h2>
        <p>
          Both need to know where you stopped. A .gpx file or a table does not say when your watch was paused, so a time from it could be wrong,
          and we leave it out. A .fit or .tcx file of a run of 1&nbsp;km or more has what it takes.
        </p>
      </section>
    )
  }
  const without = all.filter((run) => !run.efforts.length && run.distanceM >= 1000).length
  return (
    <>
      {shownRecords(records).length ? (
        <>
          <RecordsAnswer question="How fast are you without stopping?" data={records} level={2} />
          <section className="card bare">
            <h2 className="title">Every distance</h2>
            <RecordsTable data={records} linked={false} level={3} />
            {without > 0 && (
              <p className="muted small">
                {without === 1 ? '1 run has' : `${without} runs have`} no stops in the file, so no time was taken from{' '}
                {without === 1 ? 'it' : 'them'}.
              </p>
            )}
          </section>
        </>
      ) : (
        <section className="card">
          <h2 className="title">No records yet</h2>
          <p>{records.heldBack ?? 'None of these runs gave a time that we can trust.'}</p>
        </section>
      )}
      <RaceRange all={all} nowIso={nowIso} needsFiles={lacksEffort(runs, nowIso)} />
    </>
  )
}

/** In place of every distance and time, for somebody who is ill or in pain. The words of Plan check, but for the plan. */
const NotNow = () => (
  <section className="notice care">
    <h2 className="notice-title">{NOT_NOW.headline}</h2>
    <p className="urgent">
      <strong>{NOT_NOW.lines[0]}</strong>
    </p>
    <p>{NOT_NOW.lines[1]}</p>
    <p>Come back to this page when you are well.</p>
  </section>
)

const Intro = ({ children }) => (
  <div className="page-intro span">
    <h1>{MY_RUNS.heading}</h1>
    {children}
  </div>
)

const MyRuns = () => {
  useTitle(MY_RUNS.name)
  const account = useMe()
  const { stop, unsure } = useStopState()
  const now = useNow()
  const [state, setState] = useState(atFirst)
  // Asked each time. Only "ill" is remembered, for Plan check and for this day, in the memory of the open page.
  const [feeling, setFeeling] = useState(null)
  const [pain, setPain] = useState(undefined)
  const [lowered, setLowered] = useState(null)
  const live = useRef(state)
  const { files, races, isSample } = state
  const runs = files?.runs ?? NO_RUNS
  const nowIso = new Date(now).toISOString()
  const all = useMemo(() => engineRuns(runs, races), [runs, races])
  const { counted, leftOut } = useMemo(() => countedRuns(runs, races, nowIso), [runs, races, nowIso])
  // Where each run comes from, in words, by its id.
  const sources = useMemo(
    () => new Map(runs.flatMap((run) => (isSample ? [] : engineRuns([run]).map(({ id }) => [id, run.kept ? 'Your longest run of the last 30 days was kept on this device.' : `Your longest run of the last 30 days is in the file ${run.source}.`])))),
    [runs, isSample],
  )

  useEffect(() => {
    listen()
    if (live.current.files) hold(live.current)
    onOtherTab = (after) => {
      live.current = after
      setState(after)
      if (!after.files) setFeeling(null)
    }
    return () => {
      onOtherTab = null
    }
  }, [])

  const signedIn = Boolean(account.data?.user)
  const ownToday = signedIn && <OwnToday key="own" onRest={setPain} onPain={setLowered} quiet={Boolean(stop)} />

  if (stop || (signedIn && pain)) {
    return (
      <div className="page my-runs-page">
        <Intro />
        {/* A runner who is stopped, or told not to run on Today, gets no distance here either. */}
        {ownToday}
        {stop ? <StopNotice stop={stop} /> : <RestNotice pain={pain} />}
      </div>
    )
  }

  const change = (next) => {
    // Plan check would go on with the runs from before.
    takeBack()
    let after = { ...live.current, ...next(live.current) }
    // While they are kept, every change is kept too, beside what another tab kept meanwhile.
    if (after.kept === true) {
      const kept = readKept()
      if (kept) after = { ...after, ...joinKept(after.files, after.races, kept) }
      // Taken away in another tab: that is not undone here.
      if (!kept && live.current.kept === true) after.kept = null
      else if (!keepRuns(after.files.runs, after.races, isInPart(after.files))) after.kept = false
    }
    live.current = after
    hold(after)
    setState(after)
  }
  const sendToPlanCheck = () => {
    const { longestKm, longestRunId } = todayOf(all, nowIso)
    handOver(counted, longestKm, all.find((run) => run.id === longestRunId))
  }
  const trySample = async () => {
    const { sampleFor } = await import('../sample/sampleRunner.js')
    const invented = sampleFor(new Date()).runs
    change(() => ({
      isSample: true,
      races: [],
      files: {
        skipped: [],
        runs: invented.map((facts) => ({ startAt: facts.startAt, utcOffsetMin: facts.utcOffsetMin, distanceM: facts.distanceM, movingSec: facts.timerSec, source: '', facts })).reverse(),
      },
    }))
  }
  // Nothing is shown before the answer, and nothing while it is not known whether this runner was told to stop or to rest.
  const ready = (feeling === 'fine' || feeling === 'well') && !account.isPending && !unsure && !(signedIn && pain === undefined)
  const answers = runs.length > 0 && ready
  const notNow = runs.length > 0 && feeling === 'bad'
  const low = signedIn ? lowered : null
  const said = answers ? saidOfFiles(todayOf(all, nowIso)) : null

  return (
    <div className="page wide my-runs-page">
      <Intro>
        <p className="lead">
          Get the files out of your watch’s app and choose them here. You get your own answers, with no account. Your browser reads the files, and
          nothing is sent.
        </p>
        {/* On the page before there is an answer: words that arrive together with their live region are often not read out. */}
        <Announce text={said ? (isLowered(said, low) ? painLine(low) : said.headline) : ''} />
        <Announce text={notNow ? `${NOT_NOW.headline} ${NOT_NOW.lines[0]}` : ''} />
      </Intro>
      {unsure && (!signedIn || pain !== undefined) && <Unsure account={account} />}
      {ownToday}
      <div className="column">
        <Files
          state={state}
          nowIso={nowIso}
          onRead={(read) => change((before) => ({ files: addRead(before.isSample ? null : before.files, read), isSample: false }))}
          onAnswer={(asks, answer) => change((before) => ({ files: answered(before.files, asks, answer) }))}
          onSample={trySample}
          onKeep={(on) => {
            if (!on) forgetRuns()
            change(() => ({ kept: on || null }))
          }}
          onRemove={() => {
            if (live.current.kept === true) removeRuns()
            setFeeling(null)
            change(() => NOTHING)
          }}
        />
      </div>
      <div className="column">
        {runs.length === 0 && (
          <section className="card">
            <h2 className="title">How to get the files</h2>
            <ExportHelp />
          </section>
        )}
        {runs.length > 0 && (
          <section className="card feeling">
            <Choices
              legend="How are you now?"
              hint="Chest pain, trouble breathing or feeling faint counts as ill. This answer is never stored. After “ill”, Plan check gives no distance today either, until you say something else."
              columns="three wordy"
              options={FEELINGS}
              value={feeling}
              onChange={(value) => {
                setFeeling(value)
                sayUnwell(value === 'bad')
              }}
            />
            {!ready && feeling !== 'bad' && <p className="muted small">Your answers come after this one.</p>}
          </section>
        )}
        {notNow && <NotNow />}
        {answers && (
          <>
            {isInPart(files) && (
              <p className="in-part">
                <b>These answers may be incomplete.</b> Not all of your files were read, or one still needs an answer from you. A run in them could
                change what it says here.
              </p>
            )}
            {low && !isLowered(said, low) && <PainLine pain={low} />}
            <HowFar all={all} nowIso={nowIso} sources={sources} feeling={feeling} pain={low} />
            <LeftOut
              items={leftOut}
              races={races}
              onRace={(id, on) => change((before) => ({ races: on ? [...before.races, id] : before.races.filter((one) => one !== id) }))}
            />
            <Times all={all} runs={runs} nowIso={nowIso} />
            {!isSample && (
              <section className="card bare">
                <h2 className="title">Check a plan against these runs</h2>
                <p>Plan check can take these runs, in this browser, and compare each week of your plan with them. You do not choose the files again.</p>
                <Link className="text-link" to="/plan-check" onClick={sendToPlanCheck}>
                  {glue('Open Plan check with these runs')}
                  <Arrow />
                </Link>
              </section>
            )}
          </>
        )}
        {runs.length > 0 && (
          <section className="card bare">
            <Drawer label="How to get files from your watch’s app">
              <ExportHelp />
            </Drawer>
          </section>
        )}
      </div>
    </div>
  )
}

export default MyRuns
