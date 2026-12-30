import { useEffect, useRef, useState } from 'react'

export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} | Stride Circle` : 'Stride Circle'
  }, [title])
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
