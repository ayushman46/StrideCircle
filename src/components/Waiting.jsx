import { useNow } from '../lib/hooks.js'
import { useMe } from '../lib/queries.js'
import { sayWait } from '../lib/sync.js'

/** Why runs are not here yet and when they can be, for a watch whose brand makes us wait. Nothing otherwise. */
const Waiting = () => {
  const { data: me } = useMe()
  const now = useNow()
  return (me?.connections ?? []).map((connection) => {
    const text = !connection.needsReconnect && sayWait(connection, now)
    return text ? <p className="notice span" key={connection.id}>{text}</p> : null
  })
}

export default Waiting
