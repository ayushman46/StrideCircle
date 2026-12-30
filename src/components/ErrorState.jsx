const ErrorState = ({ error, onRetry, title = 'We could not load this', inline = false }) => {
  const Heading = inline ? 'h2' : 'h1'
  return (
    <div className="page stack" role="alert">
      <Heading>{title}</Heading>
      <p>{error?.message ?? 'Something went wrong on our side. Wait a moment, then try again.'}</p>
      <button type="button" className="button plain" onClick={() => onRetry()}>
        Try again
      </button>
    </div>
  )
}

export default ErrorState
