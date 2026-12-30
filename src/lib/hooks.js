import { useEffect, useState } from 'react'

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

// Read the clock once per mount so rendering stays pure.
export function useNow() {
  const [now] = useState(() => Date.now())
  return now
}
