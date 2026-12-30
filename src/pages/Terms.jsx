import { Link } from 'react-router-dom'
import Contact from '../components/Contact.jsx'
import DraftNote from '../components/DraftNote.jsx'
import { useTitle } from '../lib/hooks.js'

const Terms = () => {
  useTitle('Terms')
  return (
    <div className="page words">
      <DraftNote />
      <h1>Terms</h1>
      <p className="lead">Stride Circle is a second opinion on your running. You decide what to do with it.</p>

      <h2>Not medical advice</h2>
      <p>
        We do not diagnose anything. The answers are general guides worked out from your runs and what you tell us. If
        something hurts, keeps coming back or worries you, stop and see a doctor or a physiotherapist.
      </p>

      <h2>What the answers can and cannot do</h2>
      <ul>
        <li>
          The safe distance is your longest run in the past 30 days plus 10%. One large study linked bigger jumps with
          more injuries. It did not prove that the jump was the cause, and staying under the limit does not guarantee
          that you will not get hurt.
        </li>
        <li>The reasons for a run are the ones your data supports. The real reason may be something we cannot see.</li>
        <li>The race range is an estimate. We show our misses next to our hits.</li>
      </ul>

      <h2>Who can use it</h2>
      <p>You must be 18 or over, and link only a watch account that belongs to you.</p>

      <h2>Your watch brand</h2>
      <p>
        We depend on your watch brand to send runs. It can be late, leave things out or stop. Stride Circle is not made
        or endorsed by COROS, Polar, Fitbit, Garmin or any training plan.
      </p>

      <h2>Your data</h2>
      <p>
        Your runs stay yours. The <Link to="/privacy">privacy page</Link> says what we store, who handles it and how to
        delete it.
      </p>

      <h2>Leaving</h2>
      <p>
        You can delete everything in <Link to="/settings">Settings</Link> whenever you like. We may close an account that
        is used to attack the site or to reach another person’s data.
      </p>

      <h2>Changes and contact</h2>
      <p>
        If these terms change, the new version will be on this page. Questions: <Contact />.
      </p>
    </div>
  )
}

export default Terms
