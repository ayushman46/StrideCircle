import { useMe } from '../lib/queries.js'
import { brandsBehind } from '../lib/sources.js'

/** Names the watch brands behind an answer that comes from many runs, where their terms ask for it. */
const RunCredit = () => {
  const { data: me } = useMe()
  const brands = brandsBehind(me)
  return brands ? <p className="sources small muted">Worked out from run data by {brands}</p> : null
}

export default RunCredit
