import { useState } from 'react'
import { focusMain, useFocusOnChange } from '../lib/hooks.js'
import { useClearCheckIn, useStop } from '../lib/queries.js'
import Button from './Button.jsx'
import FormError from './FormError.jsx'

/**
 * The one way back from a yes to chest pain, trouble breathing or feeling faint: the runner says a doctor has
 * cleared them, and then confirms. Two steps on purpose, wherever it is shown. The check-ins stay in the list,
 * marked as cleared. `ids` are those to clear; without them, the ones the account says are open.
 */
const RunAgain = ({ ids, label = 'A doctor has said I can run again' }) => {
  const [asking, setAsking] = useState(false)
  const clear = useClearCheckIn()
  const box = useFocusOnChange(asking)
  const open = useStop()?.checkInIds
  const all = ids?.length ? ids : (open ?? [])
  if (!all.length) return null
  const clearAll = async () => {
    // Its error is shown below from `clear.error`.
    for (const id of all) if (!(await clear.mutateAsync(id).then(() => true, () => false))) return
    // The answers are back, and this box is gone with the button that had the focus.
    focusMain()
  }
  return (
    <div className="stack run-again" ref={box} tabIndex={-1}>
      {asking ? (
        <>
          <p>
            Only say yes if a doctor has told you that you can run again. Your answers then come back. The check-in stays
            in your list, marked as cleared.
          </p>
          <FormError error={clear.error} />
          <div className="actions">
            <Button className="button" busy={clear.isPending} onClick={clearAll}>
              Yes, a doctor has said so
            </Button>
            <button type="button" className="link-button" onClick={() => setAsking(false)}>
              Not now
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="button tonal" onClick={() => setAsking(true)}>
          {label}
        </button>
      )}
    </div>
  )
}

export default RunAgain
