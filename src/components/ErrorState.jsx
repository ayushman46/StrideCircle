/** Something did not load. Says so in a card, with one way to try again. */
const ErrorState = ({ error, onRetry, title = 'We could not load this', inline = false }) => {
  const Heading = inline ? 'h2' : 'h1'
  return (
    <div className="page" role="alert">
      <div className="card">
        <Heading className="title big">{title}</Heading>
        <p>{error?.message ?? 'Something went wrong on our side. Wait a moment, then try again.'}</p>
        <div className="actions">
          <button type="button" className="button tonal" onClick={() => onRetry()}>
            Try again
          </button>
        </div>
      </div>
    </div>
  )
}

export default ErrorState
