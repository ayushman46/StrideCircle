import { useState } from 'react'
import { useDebounced } from '../lib/hooks.js'

/**
 * Says an answer to a screen reader once the runner has stopped typing, and not for each half-typed number. It is on
 * the page from the start: words that arrive together with their own live region are often not read out. What stands
 * on the page when it opens is not announced, the runner reads it there. Should it come back after something else, it
 * is news again. Words that no longer hold are gone at once: after a stop no distance stands here either.
 */
const Announce = ({ text }) => {
  const [first] = useState(text)
  const [changed, setChanged] = useState(false)
  const settled = useDebounced(text, 700)
  if (!changed && settled !== first) setChanged(true)
  return (
    <p className="visually-hidden" role="status">
      {changed && text ? settled : ''}
    </p>
  )
}

export default Announce
