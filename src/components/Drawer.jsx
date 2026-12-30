import { Chevron } from './icons.jsx'

/**
 * More to read, one tap away: a full-width row that opens what is under it. For use inside a card or a notice.
 * The numbers behind an answer have their own drawer: see Numbers. Other props (id, open) go to the details element.
 */
const Drawer = ({ label, small = false, children, ...rest }) => (
  <details className="drawer" {...rest}>
    <summary>
      {label}
      <Chevron />
    </summary>
    <div className={small ? 'drawer-body small' : 'drawer-body'}>{children}</div>
  </details>
)

export default Drawer
