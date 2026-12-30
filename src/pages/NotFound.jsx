import { Link } from 'react-router-dom'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/not-found.css'

const NotFound = () => {
  useTitle('Page not found')
  return (
    <div className="page not-found-page">
      <h1>There is no page here</h1>
      <p>The address may be mistyped, or the page may have moved.</p>
      <Link className="button" to="/">
        Go to the start
      </Link>
    </div>
  )
}

export default NotFound
