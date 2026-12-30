import { Link } from 'react-router-dom'
import { useAgree } from '../lib/queries.js'
import { useTitle } from '../lib/hooks.js'
import FormError from './FormError.jsx'
import HealthData from './HealthData.jsx'

/** The consent text changed, so the runner is asked again. Nothing new is fetched until they agree. */
const ConsentRenewal = ({ onLater }) => {
  useTitle('Please read this again')
  const agree = useAgree()
  return (
    <div className="page">
      <h1>We changed what you agree to</h1>
      <p className="lead">
        Please read it again. We fetch no new runs until you agree. Everything you already have here stays.
      </p>
      <section className="section">
        <h2>What we ask you to agree to</h2>
        <p>
          Stride Circle stores your runs, heart rate, sleep and what you say about pain and injuries. This is health data.
          It is used only to work out your answers.
        </p>
        <HealthData />
        <FormError error={agree.error} />
        <div className="actions">
          <button type="button" className="button" disabled={agree.isPending} onClick={() => agree.mutate()}>
            I agree
          </button>
          <button type="button" className="link-button" onClick={onLater}>
            Not now
          </button>
        </div>
      </section>
      <section className="section">
        <h2>If you do not agree</h2>
        <p>You can take your data with you, and delete everything we hold about you.</p>
        <div className="actions">
          <a className="button plain" href="/api/export" download="stride-circle-data.json">
            Download my data
          </a>
          <Link className="text-link" to="/settings#delete">
            Delete everything
          </Link>
        </div>
      </section>
    </div>
  )
}

export default ConsentRenewal
