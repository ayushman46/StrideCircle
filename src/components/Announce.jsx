import { useState } from 'react'
import { useDebounced } from '../lib/hooks.js'

/**
 * Says an answer to a screen reader once the runner has stopped typing, and not for each half-typed number. It is on
 * the page from the start: words that arrive together with their own live region are often not read out. What stands
 * on the page when it opens is not announced, the runner reads it there.
 */
const Announce = ({ text }) => {
  const [first] = useState(text)
  const settled = useDebounced(text, 700)
  return (
    <p className="visually-hidden" role="status">
      {settled === first ? '' : settled}
    </p>
  )
}

export default Announce
