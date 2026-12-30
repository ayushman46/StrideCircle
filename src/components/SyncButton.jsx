import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { brandName } from '../lib/constants.js'
import { formatAgo } from '../lib/format.js'
import { useNow } from '../lib/hooks.js'
import { useSync } from '../lib/queries.js'

const HOUR = 3_600_000
const UP_TO_DATE = 'Up to date.'
let lastAutoSync = 0

const runs = (count) => (count === 1 ? '1 new run' : `${count} new runs`)

function say({ provider, status, added, message }) {
  const brand = brandName(provider)
  if (status !== 'ok') return `${brand}: ${message ?? 'we could not check for runs. Try again later.'}`
  const found = `${brand}: ${added > 0 ? runs(added) : 'no new runs'}.`
  return message && message !== UP_TO_DATE ? `${found} ${message}` : found
}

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
        <button type="button" className="link-button" onClick={() => mutate()} disabled={sync.isPending}>
          {sync.isPending ? 'Checking for new runs' : 'Check for new runs'}
        </button>
        {lastSyncAt && !sync.isPending && (
          <span className="sources">Last checked {formatAgo(lastSyncAt, now)}</span>
        )}
      </div>
      <div aria-live="polite">
        {sync.isError && <p>{sync.error.message}</p>}
        {sync.isSuccess && !results.length && <p>No watch is linked, so there is nothing to check.</p>}
        {results.map((result, index) => (
          <p key={`${result.provider}-${index}`}>
            {say(result)} {result.status === 'reconnect' && <Link to="/connect">Link it again</Link>}
          </p>
        ))}
      </div>
    </div>
  )
}

export default SyncButton
