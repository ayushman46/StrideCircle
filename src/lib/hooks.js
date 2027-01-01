import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'
import { canonicalFor, nameIn, titleFor } from './site.js'

const never = () => () => {}

/**
 * False where a page is drawn without a browser (the front page, when the site is built) and while React takes that
 * drawing over, which must give the very same words. True straight after, and from the start on a page that is drawn
 * in the browser. For what only the visitor's own device knows: its date, and where it came from.
 */
export const useInBrowser = () => useSyncExternalStore(never, () => true, () => false)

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
    // A long list can take a moment to be as long as it was.
    let left = FRAMES
    let frame
    const go = () => {
      window.scrollTo(0, height)
      left -= 1
      if (left > 0 && window.scrollY < height - 1) frame = requestAnimationFrame(go)
    }
    go()
    return () => cancelAnimationFrame(frame)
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
