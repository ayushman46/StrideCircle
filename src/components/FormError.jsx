const FormError = ({ error, id }) => (
  <div role="alert">{error && <p className="field-error" id={id}>{error.message ?? error}</p>}</div>
)

export default FormError
