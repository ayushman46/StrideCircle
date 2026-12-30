const FormError = ({ error }) => (
  <div role="alert">{error && <p className="field-error">{error.message ?? error}</p>}</div>
)

export default FormError
