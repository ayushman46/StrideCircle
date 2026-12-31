import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { formatAgo } from '../lib/format.js'
import { useNow } from '../lib/hooks.js'
import { useSync } from '../lib/queries.js'
import { sayResult } from '../lib/sync.js'
import Button from './Button.jsx'

const HOUR = 3_600_000
let lastAutoSync = 0

/** `auto` runs one quiet sync when the last one is over an hour old. */
const SyncButton = ({ lastSyncAt, auto }) => {
  const sync = useSync()
  const { mutate } = sync
  const now = useNow()

  useEffect(() => {
    const clock = Date.now()
    const stale = !lastSyncAt || clock - Date.parse(lastSyncAt) > HOUR
    if (!auto || !stale || clock - lastAutoSync < HOUR) return
    lastAutoSync = clock
    mutate()
  }, [auto, lastSyncAt, mutate])

  const results = sync.data?.results ?? []
  return (
    <div className="sync">
      <div className="split-row">
        <Button className="link-button" onClick={() => mutate()} busy={sync.isPending}>
          {sync.isPending ? 'Checking for new runs' : 'Check for new runs'}
        </Button>
        {lastSyncAt && !sync.isPending && (
          <span className="sources">Last checked {formatAgo(lastSyncAt, now)}</span>
        )}
      </div>
      <div className="stack-tight" aria-live="polite">
        {sync.isError && <p>{sync.error.message}</p>}
        {sync.isSuccess && !results.length && <p>No watch is linked, so there is nothing to check.</p>}
        {results.map((result, index) => (
          <p key={`${result.provider}-${index}`}>
            {sayResult(result)} {result.status === 'reconnect' && <Link to="/connect">Link it again</Link>}
          </p>
        ))}
      </div>
    </div>
  )
}

export default SyncButton
