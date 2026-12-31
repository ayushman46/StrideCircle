import { useEffect, useRef, useState } from 'react'
import { canonicalFor } from './site.js'

const SITE = 'Stride Circle'
const FRONT = `${SITE}: how far is safe to run today?`

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | ${SITE}` : FRONT
  }, [title])
}

/**
 * Tells a search engine the one full address of a public page, so a copy at another address does not count as a second
 * page. It is written here and not in index.html, because every address is served that same file. Built without
 * APP_BASE_URL there is no such link.
 */
export function useCanonical(pathname) {
  useEffect(() => {
    const href = canonicalFor(import.meta.env.SITE_ORIGIN, pathname)
    if (!href) return
    const link = document.createElement('link')
    link.rel = 'canonical'
    link.href = href
    document.head.append(link)
    return () => link.remove()
  }, [pathname])
}

/**
 * The name of the page after a move inside the site, for a screen reader. A browser reads the title out when it loads
 * a page, but not when only the address changes. Empty until the first move.
 */
export function usePageName() {
  const [name, setName] = useState('')
  useEffect(() => {
    const title = document.querySelector('title')
    let last = null
    const watcher = new MutationObserver(() => {
      const next = document.title.replace(` | ${SITE}`, '')
      if (last !== null && next !== last) setName(next)
      last = next
    })
    watcher.observe(title, { childList: true })
    return () => watcher.disconnect()
  }, [])
  return name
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
