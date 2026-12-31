import { Link } from 'react-router-dom'
import { useAgree } from '../lib/queries.js'
import { useTitle } from '../lib/hooks.js'
import FormError from './FormError.jsx'
import HealthData from './HealthData.jsx'
import { Arrow } from './icons.jsx'
// The same words and pieces as the renewal card in Settings, so the same rules.
import '../styles/pages/settings.css'

/** The consent text changed, so the runner is asked again. Nothing new is fetched until they agree. */
const ConsentRenewal = ({ onLater }) => {
  useTitle('Please read this again')
  const agree = useAgree()
  return (
    <div className="page wide settings-page">
      <div className="page-intro span">
        <h1>We changed what you agree to</h1>
        <p className="lead">
          Please read it again. We fetch no new runs until you agree. Everything you already have here stays.
        </p>
      </div>
      <div className="column">
        <section className="card">
          <h2 className="title">What we ask you to agree to</h2>
          <p>
            Stride Circle stores your runs, heart rate, sleep and what you say about pain and injuries. This is health
            data. It is used only to work out your answers.
          </p>
          <HealthData />
          <FormError error={agree.error} />
          <div className="actions">
            <button type="button" className="button" disabled={agree.isPending} onClick={() => agree.mutate()}>
              I agree
            </button>
            <button type="button" className="button tonal" onClick={onLater}>
              Not now
            </button>
          </div>
        </section>
      </div>
      <div className="column aside">
        <section className="card">
          <h2 className="title">If you do not agree</h2>
          <p>You can take your data with you, and delete everything we hold about you.</p>
          <div className="actions">
            <a className="button tonal" href="/api/export" download="stride-circle-data.json">
              Download my data
            </a>
          </div>
          <Link className="text-link" to="/settings#delete">
            Delete everything
            <Arrow />
          </Link>
        </section>
      </div>
    </div>
  )
}

export default ConsentRenewal
