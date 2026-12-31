import { focusMain } from '../lib/hooks.js'
import Button from './Button.jsx'

/**
 * For a page that still shows its last answer after a newer one did not arrive. Without this, a distance from before
 * a check-in about pain would stand there as if it were today's.
 */
const Stale = ({ query }) => (
  <div className="stale span" role="status">
    {query.isError && query.data && (
      <div className="notice warn">
        <p>We could not refresh this page, so it may be out of date.</p>
        <Button
          className="link-button"
          busy={query.isFetching}
          onClick={() => query.refetch().then((result) => result.isSuccess && focusMain())}
        >
          Try again
        </Button>
      </div>
    )}
  </div>
)

export default Stale
