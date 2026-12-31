import { Link } from 'react-router-dom'
import Drawer from './Drawer.jsx'

/**
 * What agreeing means, in full: said when a watch is linked and again when the text has changed.
 * Who else handles the data stays in sight, one line each. The long list of what is stored is one tap away.
 */
const HealthData = () => (
  <>
    <div className="small stack-tight">
      <h3 className="eyebrow">Who else handles it</h3>
      <ul className="plain-list">
        <li>
          <strong>Supabase</strong> keeps the database.
        </li>
        <li>
          <strong>Vercel</strong> runs the website.
        </li>
        <li>
          <strong>Open-Meteo</strong> gets a rounded place and dates, to look up the weather, and is not told who you
          are.
        </li>
        <li>
          <strong>Groq</strong>, an AI company in the United States, gets a finished explanation only if you turn on AI
          wording, which is a separate choice.
        </li>
      </ul>
    </div>
    <p className="small">
      You can change your mind at any time. In Settings, unlink a watch to stop new runs, or delete everything.{' '}
      <Link to="/privacy">Read the privacy page</Link>
    </p>
    <Drawer label="Show everything we store" small>
      <h3 className="eyebrow">What is stored</h3>
      <ul className="plain-list">
        <li>Each run’s date, name, distance, times, stops, climbing, average and highest heart rate</li>
        <li>Time, stops and average heart rate for each kilometre, and your fastest standard distances</li>
        <li>Where the run started, rounded to about 11 km, and the weather there</li>
        <li>How long you slept each night, if your watch sends it</li>
        <li>Your account number at the watch brand, and your first name if the brand sends it</li>
        <li>What you type in: pain, effort and notes in check-ins, race times, past injuries and other answers</li>
        <li>The race ranges we gave you, what you agreed to, and the days you opened the site</li>
      </ul>
      <h3 className="eyebrow">What is thrown away</h3>
      <ul className="plain-list not">
        <li>Your GPS route</li>
        <li>Second-by-second heart rate, speed and height</li>
      </ul>
    </Drawer>
  </>
)

export default HealthData
