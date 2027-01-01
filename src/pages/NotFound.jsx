import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/not-found.css'

const NotFound = () => {
  useTitle('Page not found')
  // The host answers every address with the same file, so only the page itself can tell a search engine to leave it out.
  useEffect(() => {
    const tag = document.createElement('meta')
    tag.name = 'robots'
    tag.content = 'noindex'
    document.head.append(tag)
    return () => tag.remove()
  }, [])
  return (
    <div className="page not-found-page">
      <section className="card answer">
        {/* Hills under an empty sky. Decoration: the words below say it. */}
        <div className="scene banner" aria-hidden="true">
          <span className="hill far" />
          <span className="hill near" />
        </div>
        <div className="answer-head">
          <h1>There is no page here</h1>
        </div>
        <div className="answer-body">
          <p>The address may be mistyped, or the page may have moved.</p>
        </div>
        <div className="actions">
          <Link className="button" to="/">
            Go to the start
          </Link>
          <Link className="button tonal" to="/plan-check">
            Check your plan
          </Link>
        </div>
      </section>
    </div>
  )
}

export default NotFound
