import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { focusMain, useInBrowser } from '../lib/hooks.js'
import { readKept } from '../lib/plankeep.js'
import { linkOf, planInAddress, planInLink, SHARE_TEXT, needsDay } from '../lib/planshare.js'
import { formatDay } from '../lib/format.js'
import { dayNumber, isoOf } from '../lib/planfill.js'
import { spanOf } from '../lib/planrest.js'
import StartDay from './StartDay.jsx'
import Drawer from './Drawer.jsx'
import '../styles/pages/plan-share.css'

const count = (number, one) => `${number} ${one}${number === 1 ? '' : 's'}`

/**
 * Plan check, with the plan of a link when the address holds one. `children` draws the page from `{ plan, shared, notice }`.
 * The plan is taken out of the address at once, so it is not in there when the address is copied. It goes into the state that
 * the browser keeps with this page in its history, so that a reload, or Back from another page, brings it again. It leaves
 * that too when it is no longer the plan on the page (`onGone`).
 * A plan that stands here already, kept or only pasted, stays until the runner says otherwise.
 */
export const SharedPlan = ({ children }) => {
  const { pathname, search, hash, state } = useLocation()
  const navigate = useNavigate()
  // `hash` is the one that was looked at last. What the link held stays when the address is plain again.
  const [link, setLink] = useState(null)
  const [opened, setOpened] = useState(null)
  if (link?.hash !== hash) {
    const back = link === null && typeof state?.sharedPlan === 'string' ? state : null
    const found = planInLink(hash) ?? (back && planInLink(back.sharedPlan))
    if (!found) setLink({ ...link, hash })
    else {
      // A link that comes later comes to a page that is in use. The first one comes to an empty page, or to a kept plan.
      const overKept = readKept() !== null
      const ask = !found.damaged && (planInAddress(hash) ? link !== null || overKept : back.ask === true)
      const count = (link?.count ?? 0) + 1
      const plan = { ...found, overKept, count, isBack: !planInAddress(hash) }
      setLink({ ...plan, from: found.hash, hash, ask })
      if (!found.damaged && !ask) setOpened(plan)
    }
  }

  const keepState = useCallback((next) => navigate({ pathname, search }, { replace: true, state: next }), [navigate, pathname, search])
  const inAddress = planInAddress(hash)
  const [from, ask] = [link?.from, link?.ask]
  useEffect(() => {
    if (inAddress) keepState(from ? { sharedPlan: from, ask } : null)
  }, [inAddress, from, ask, keepState])

  const answer = (open) => {
    if (open) setOpened({ ...link, hash: link.from })
    keepState(open ? { sharedPlan: link.from } : opened ? { sharedPlan: opened.hash } : null)
    setLink({ hash, count: link.count })
    // Both buttons are gone now.
    focusMain()
  }
  const notice = link?.damaged ? (
    <p className="field-error span" role="alert">
      We could not open this plan. Ask for it again, or paste it.
    </p>
  ) : link?.ask ? (
    <section className="card span">
      <h2 className="title">A plan was shared with you</h2>
      <p>
        It has {count(link.weeks, 'week')} and {count(link.runs, 'run')}.{' '}
        {link.overKept
          ? 'This browser keeps a plan of yours. Opening the shared one does not delete it.'
          : 'If you open it, it takes the place of what is on this page now.'}
      </p>
      <div className="entry-actions">
        <button type="button" className="button compact" onClick={() => answer(true)}>
          Open the shared plan
        </button>
        <button type="button" className="button tonal compact" onClick={() => answer(false)}>
          {link.overKept ? 'Keep my plan' : 'Keep this page as it is'}
        </button>
      </div>
    </section>
  ) : null

  return children({ key: opened?.count ?? 0, notice, ...(opened && { plan: opened.text, shared: opened, onGone: () => state?.sharedPlan && !state.ask && keepState(null) }) })
}

/** The head of the plan's card when it came in a link. The plan itself is folded, so that the one question left is in sight. */
export const SharedHead = ({ shared, folded, underway, onShow }) => (
  <div className="shared-head">
    <h2 className="title">A plan was shared with you</h2>
    <p>
      {underway ? 'Answer the questions about your last weeks.' : 'Type your longest run below.'} You see the next long run of the plan, and whether it
      fits you.
    </p>
    {folded && (
      <div className="entry-actions">
        <p>
          <b>
            {count(shared.weeks, 'week')}, {count(shared.runs, 'run')}.
          </b>
        </p>
        <button type="button" className="link-button" onClick={onShow}>
          Show the plan
        </button>
      </div>
    )}
    {shared.left > 0 && (
      <p>
        {shared.left === 1 ? '1 line of the plan could not be checked and is' : `${shared.left} lines of the plan could not be checked and are`} not
        here. Ask for the whole plan too.
      </p>
    )}
    {folded && <p className="muted small">Nothing you type here is saved or sent. It is worked out in your browser.</p>}
  </div>
)

/** Hands the plan on as a link. `Copy` is the page's own copy button, for a browser that cannot share. */
export const PlanShare = ({ check, Copy, started = '', today }) => {
  const inBrowser = useInBrowser()
  const [failed, setFailed] = useState(false)
  // Null while nobody has said when week 1 starts, and '' when it goes without that.
  const [day, setDay] = useState(null)
  const partRef = useRef(null)
  const { first } = spanOf(check)
  // The day is that of the plan's first week, and a link counts from week 1.
  const begin = day ? isoOf(dayNumber(day) - (first - 1) * 7) : null
  const link = useMemo(() => linkOf(check, inBrowser ? window.location.origin : '', begin), [check, inBrowser, begin])
  if (!link) return null
  const { url, left, problem } = link
  const canShare = inBrowser && typeof navigator.share === 'function' && !failed
  const asksDay = !problem && needsDay(check)
  const say = (given) => {
    flushSync(() => setDay(given))
    partRef.current.focus()
  }
  const share = async () => {
    try {
      await navigator.share({ text: SHARE_TEXT, url })
    } catch (error) {
      // Closing the list of apps is an answer too.
      if (error?.name !== 'AbortError') setFailed(true)
    }
  }
  return (
    <Drawer label="Share this plan" className="drawer plan-share">
      {problem ? (
        <p>{problem}</p>
      ) : (
        <div className="share-part" ref={partRef} tabIndex={-1}>
          <p>
            The link holds the weeks, days or dates, distances and races, and the start day when it is known. It does not
            hold your longest run, your answers, names or notes. Anyone with the link can read the plan.
          </p>
          {left > 0 && (
            <p>
              {left === 1 ? '1 line we could not check is' : `${left} lines we could not check are`} left out of the link.
            </p>
          )}
          {asksDay && day !== null && (
            <p>
              {day ? `Week ${first} starts on ${formatDay(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.` : 'The link does not say when the plan starts.'}{' '}
              <button type="button" className="link-button" onClick={() => setDay(null)}>
                {day ? 'Change the day' : 'Give the day'}
              </button>
            </p>
          )}
          {failed && <p role="alert">This browser could not share it. Copy the link instead.</p>}
          {asksDay && day === null ? (
            <>
              <p>With the day week {first} starts, each runner sees the run that is next for them. The day goes into the link.</p>
              <StartDay check={check} from={null} started={started} today={today} onDay={say} unknownLabel="Share without a day" onUnknown={() => say('')} />
            </>
          ) : canShare ? (
            <div className="entry-actions">
              <button type="button" className="button tonal compact" onClick={share}>
                Share the plan as a link
              </button>
            </div>
          ) : (
            <Copy key={url} label="Copy the plan as a link" text={`${SHARE_TEXT}\n${url}`} done="Copied. Paste it into a message." rows={6} />
          )}
        </div>
      )}
    </Drawer>
  )
}
