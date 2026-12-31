const hold = (event) => event.preventDefault()

/**
 * A button that waits. While `busy` it does nothing, and it says so to a screen reader, but it keeps the focus: a
 * button switched off with `disabled` drops it, and whoever uses a keyboard is sent back to the top of the page.
 * A submit button that is busy holds its form back too, for the Enter key as well as for a click.
 */
const Button = ({ busy = false, type = 'button', onClick, ...rest }) => (
  <button type={type} {...rest} aria-disabled={busy || undefined} onClick={busy ? hold : onClick} />
)

export default Button
