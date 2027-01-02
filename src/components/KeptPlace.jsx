import { lazy, Suspense, useLayoutEffect } from 'react'
import { useInBrowser } from '../lib/hooks.js'
import { hasKept, loadCard } from '../lib/keptkey.js'
import { markRoom } from '../lib/keptroom.js'
import { useStop } from '../lib/queries.js'

const KeptPlan = lazy(loadCard)

/** The place of the card at the top of the front page: nothing for a visitor whose browser keeps no plan, and for a runner who was told to stop. */
const KeptPlace = ({ onQuiet }) => {
  const inBrowser = useInBrowser()
  const stop = useStop()
  // The room that was kept in the HTML: from here on this place holds it, as high as the state of the plan asks for.
  useLayoutEffect(() => {
    if (!inBrowser) return
    markRoom()
    document.documentElement.classList.remove('has-kept')
  }, [inBrowser])
  return inBrowser && !stop && hasKept() ? (
    <div className="kept-place">
      <Suspense fallback={<div />}>
        <KeptPlan onQuiet={onQuiet} />
      </Suspense>
    </div>
  ) : null
}

export default KeptPlace
