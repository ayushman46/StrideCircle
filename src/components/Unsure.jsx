import { focusMain } from '../lib/hooks.js'

/**
 * In place of every distance on a page that needs no account, while this browser may hold a runner who was told to
 * stop and the account has not answered (`unsure` of `useStopState`). `account` is the page's own `useMe()`: asked for
 * here, a failed account would be asked again each time this notice appears, and it would never stay.
 */
const Unsure = ({ account }) => {
  const { isFetching, error, refetch } = account
  return (
    <div className="notice span" role="status">
      {isFetching ? (
        <p>Checking your account.</p>
      ) : (
        <>
          <p className="notice-title">
            <strong>No distances until we can check your account.</strong>
          </p>
          <p>
            A runner has been signed in on this browser, and what they told us can change the answer.
            {error?.message ? ` ${error.message}` : ''}
          </p>
          <button
            type="button"
            className="link-button"
            onClick={() => {
              focusMain()
              refetch()
            }}
          >
            Try again
          </button>
        </>
      )}
    </div>
  )
}

export default Unsure
