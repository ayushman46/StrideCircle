import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { useLocation, useNavigationType } from 'react-router-dom'
import { localDay } from './dates.js'
import { canonicalFor, nameIn, titleFor } from './site.js'

const never = () => () => {}

/**
 * False where a page is drawn without a browser (the front page, when the site is built) and while React takes that
 * drawing over, which must give the very same words. True straight after, and from the start on a page that is drawn
 * in the browser. For what only the visitor's own device knows: its date, and where it came from.
 */
export const useInBrowser = () => useSyncExternalStore(never, () => true, () => false)

/** Calls back with the new day once `today` is over: when the page is looked at again, and within a minute while it stays in view. */
export function useNewDay(today, onNewDay) {
  const latest = useRef(onNewDay)
  useEffect(() => { latest.current = onNewDay })
  useEffect(() => {
    const look = () => {
      const day = localDay(new Date())
      if (day !== today) latest.current(day)
    }
    const timer = setInterval(look, 60_000)
    document.addEventListener('visibilitychange', look)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [today])
}

/** Another tab may have changed what this browser keeps: looks when it says so, and when this tab is shown again. */
export function useOtherTabs(onLook) {
  const latest = useRef(onLook)
  useEffect(() => { latest.current = onLook })
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible') latest.current() }
    const onStorage = () => latest.current()
    window.addEventListener('storage', onStorage)
    window.addEventListener('pageshow', look)
    window.addEventListener('focus', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pageshow', look)
      window.removeEventListener('focus', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
}

export function useTitle(title) {
  useEffect(() => {
    document.title = titleFor(title)
  }, [title])
}

/**
 * Tells a search engine the one full address of a public page, so a copy at another address does not count as a second
 * page. It is written here and not in index.html, because nearly every address is served that same file. Plan check has
 * a file of its own with the link already in it, which goes when this starts, so there is never a second one. Built
 * without APP_BASE_URL there is no such link.
 */
export function useCanonical(pathname) {
  useEffect(() => {
    document.head.querySelector('link[rel="canonical"]')?.remove()
    const href = canonicalFor(import.meta.env.SITE_ORIGIN, pathname)
    if (!href) return
    const link = document.createElement('link')
    link.rel = 'canonical'
    link.href = href
    document.head.append(link)
    return () => link.remove()
  }, [pathname])
}

const nameNow = () => nameIn(document.title)

/**
 * The name of the page after a move inside the site, for a screen reader. A browser reads the title out when it loads
 * a page, but not when only the address changes. Empty until the first move.
 *
 * The move is what counts, not which title was seen first: a page that is already in memory sets its title before
 * this hook starts to watch, and then the first Back or Forward said nothing. A page that is still on its way has the
 * old title for a moment, so the title is watched as well and the name follows it.
 */
export function usePageName() {
  const { pathname } = useLocation()
  const [name, setName] = useState('')
  const start = useRef(pathname)
  const moved = useRef(false)
  useEffect(() => {
    const watcher = new MutationObserver(() => {
      if (moved.current) setName(nameNow())
    })
    watcher.observe(document.querySelector('title'), { childList: true })
    return () => watcher.disconnect()
  }, [])
  // After the page's own effect, which has set the title if the page was ready.
  useEffect(() => {
    if (!moved.current && pathname === start.current) return
    moved.current = true
    setName(nameNow())
  }, [pathname])
  return name
}

/** Puts the focus on the page itself, for when the button that had it is gone. */
export const focusMain = () => document.getElementById('main')?.focus({ preventScroll: true })

const FRAMES = 30
const ACTS = ['wheel', 'touchstart', 'pointerdown', 'mousedown', 'keydown']

/**
 * Where the page stands after a move inside the site. A new page starts at the top, with the focus on it; Back and
 * Forward return to where somebody was reading. The browser cannot do that by itself here, because it moves before
 * the page is drawn.
 */
export function usePlace() {
  const { pathname, hash, key } = useLocation()
  const isBack = useNavigationType() === 'POP'
  const here = useRef({ pathname, key })
  const heights = useRef(new Map())

  useEffect(() => {
    const note = () => heights.current.set(here.current.key, window.scrollY)
    // A page that is loaded again is still put back by the browser.
    const leave = () => { window.history.scrollRestoration = 'auto' }
    const arrive = () => { window.history.scrollRestoration = 'manual' }
    arrive()
    window.addEventListener('scroll', note, { passive: true })
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', arrive)
    return () => {
      leave()
      window.removeEventListener('scroll', note)
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('pageshow', arrive)
    }
  }, [])

  // Before the browser paints, so that a scroll the new page causes is never noted as the old page's.
  useLayoutEffect(() => {
    const before = here.current
    if (before.key === key && before.pathname === pathname) return undefined
    here.current = { pathname, key }
    const isNewPage = before.pathname !== pathname
    const height = isBack && !hash ? heights.current.get(key) : undefined
    if (isNewPage) focusMain()
    if (height === undefined) {
      if (isNewPage) window.scrollTo(0, 0)
      heights.current.set(key, window.scrollY)
      return undefined
    }
    // A long list can take a moment to be as long as it was. From then on the page is the visitor's: once they scroll, press or
    // type, it is not moved any more, or what they press would slip away under the finger.
    let left = FRAMES
    let stood = null
    let frame
    const stop = () => {
      cancelAnimationFrame(frame)
      for (const act of ACTS) window.removeEventListener(act, stop, true)
    }
    const go = () => {
      const isMoved = stood !== null && Math.abs(window.scrollY - stood) > 1 && window.scrollY < document.documentElement.scrollHeight - window.innerHeight - 1
      if (isMoved) return stop()
      window.scrollTo(0, height)
      stood = window.scrollY
      left -= 1
      if (left > 0 && stood < height - 1) frame = requestAnimationFrame(go)
      else stop()
    }
    for (const act of ACTS) window.addEventListener(act, stop, { capture: true, passive: true })
    go()
    return stop
  }, [pathname, hash, key, isBack])
}

/** Takes somebody to the part of the page that the address names, once that part is drawn. */
export function useHashTarget() {
  const { hash, key } = useLocation()
  useEffect(() => {
    if (!hash) return undefined
    // After usePlace, which starts every new page at the top.
    const frame = requestAnimationFrame(() => {
      const part = document.getElementById(hash.slice(1))
      if (!part) return
      part.scrollIntoView()
      const target = part.matches('[tabindex]') ? part : part.querySelector('summary, [tabindex]')
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [hash, key])
}

export function useDebounced(value, ms = 300) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

// Kept in state so rendering stays pure. It moves on once a minute, for pages left open.
export function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/**
 * Moves focus to the returned ref when `value` changes. For a button that is replaced by a form, or a form that
 * goes away once saved: without this a keyboard or screen reader user is sent back to the top of the page.
 */
export function useFocusOnChange(value) {
  const ref = useRef(null)
  const seen = useRef(value)
  useEffect(() => {
    if (seen.current === value) return
    seen.current = value
    ref.current?.focus()
  }, [value])
  return ref
}

const SETTLED_MS = 700
/** The questions that hang on a number, as `useSettled` takes them: what `rest` asks, what was typed, and everything else that was answered. */
export const asksOf = (rest, from) => [
  ['Start', 'When', 'Near', 'Last'].filter((name) => rest?.[`asks${name}`]).join(),
  `${rest?.start ?? ''} ${(rest?.asked ?? []).map(({ typed }) => typed).join(' ')}`,
  `${from} ${(rest?.asked ?? []).map(({ how }) => how).join(' ')}`,
]
/**
 * Which questions stand there (`asks`), while a number is typed that they hang on. After "1" on the way to "12" a question came in above the
 * field and went again. So they wait until nothing was typed for a moment, and then what has the focus stays where it stands. What is not
 * `typed` but chosen (`about`) changes them at once.
 */
export function useSettled([asks, typed, about], box) {
  const [now, setNow] = useState({ asks, typed, about })
  const isTyped = typed !== now.typed && about === now.about
  if (asks === now.asks ? typed !== now.typed || about !== now.about : !isTyped) setNow({ asks, typed, about })
  useEffect(() => {
    if (asks === now.asks) return undefined
    const timer = setTimeout(() => {
      const at = box.current?.contains(document.activeElement) ? document.activeElement : null
      const stood = at?.getBoundingClientRect().top
      flushSync(() => setNow({ asks, typed, about }))
      if (at?.isConnected) window.scrollBy({ top: at.getBoundingClientRect().top - stood, behavior: 'instant' })
    }, SETTLED_MS)
    return () => clearTimeout(timer)
  }, [asks, typed, about, now, box])
  return { isSettled: asks === now.asks, shows: (name) => now.asks.split(',').includes(name) }
}

/**
 * Holds what the runner touched last where it stands while something slow goes on in `box`, above it. What that brings makes the
 * box taller, and the next press would meet another answer: not every browser holds a page by itself. Gives a function to call
 * just before the change, in the same turn in which `busy` ends.
 */
export function useHeldPlace(busy, box) {
  const touched = useRef(null)
  const stood = useRef(null)
  useEffect(() => {
    if (!busy) return undefined
    const note = ({ target }) => {
      touched.current = box.current?.contains(target) ? null : target
    }
    const events = ['pointerdown', 'focusin', 'input']
    for (const name of events) document.addEventListener(name, note, true)
    return () => {
      for (const name of events) document.removeEventListener(name, note, true)
    }
  }, [busy, box])
  useLayoutEffect(() => {
    const at = touched.current
    if (busy || !at) return
    touched.current = null
    if (at.isConnected && stood.current !== null) window.scrollBy({ top: at.getBoundingClientRect().top - stood.current, behavior: 'instant' })
  }, [busy])
  return () => {
    stood.current = touched.current?.getBoundingClientRect().top ?? null
  }
}
