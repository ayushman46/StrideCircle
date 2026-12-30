import { Link } from 'react-router-dom'
import Contact from '../components/Contact.jsx'
import DraftNote from '../components/DraftNote.jsx'
import { useTitle } from '../lib/hooks.js'

const Privacy = () => {
  useTitle('Privacy')
  return (
    <div className="page words">
      <DraftNote />
      <h1>Privacy</h1>
      <p className="lead">
        We keep what is needed to answer three questions about your running, and throw the rest away. You can download
        or delete all of it yourself.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>
          For each run: start time, sport, name, distance, clock time, watch time, stops, climbing, average and highest
          heart rate, your fastest standard distances, and the time, stops and average heart rate for each kilometre.
        </li>
        <li>
          Where the run started, rounded to 0.1 degree, which is about 11 km. We use it to look up the weather, and we
          store the temperature and humidity.
        </li>
        <li>How long you slept each night, if your watch brand sends it.</li>
        <li>What you type in: pain, effort and notes in check-ins, your longest run, race times and past injuries.</li>
        <li>The race ranges we gave you, so we can check them against your results.</li>
        <li>What you agreed to and when, and one line for each day you open the site.</li>
        <li>
          Your account number at the watch brand, your first name if the brand sends it, and how far your clock is from
          UTC, so your runs land on the right day.
        </li>
        <li>The key your watch brand gives us to fetch runs, encrypted with AES-256-GCM.</li>
      </ul>

      <h2>What we throw away</h2>
      <ul>
        <li>Your GPS route.</li>
        <li>Second-by-second heart rate, speed and height.</li>
      </ul>
      <p>We read these once, in memory, to work out the numbers above. They are never saved.</p>

      <h2>What you agree to</h2>
      <ul>
        <li>Before you link a watch, you confirm you are 18 or over and agree to us storing your runs.</li>
        <li>AI wording is a separate choice. It is off until you turn it on, and you can turn it off again.</li>
      </ul>

      <h2>AI</h2>
      <p>
        Code works out every number. AI can only reword a finished explanation, and only if you turn it on. We then send
        the finished explanation and its numbers to Groq. Those can include your average heart rate, how long you slept
        and how hard you said the run felt. We do not send your name, account, location, notes, route or
        the date you ran. AI wording is not available for Garmin runs yet, so an explanation that uses one
        is not sent.
      </p>
      <p>We do not use your runs to train AI models.</p>

      <h2>Who handles the data for us</h2>
      <ul>
        <li>Supabase stores the database.</li>
        <li>Vercel runs the website.</li>
        <li>Groq rewords explanations, only if you turn AI wording on.</li>
        <li>
          Open-Meteo gives us past weather. It receives the rounded position and a date, and nothing about who you are.
        </li>
      </ul>
      <p>Your watch brand sends us your runs under its own privacy policy. We do not sell your data or show adverts.</p>

      <h2>Cookies</h2>
      <p>
        One cookie keeps you logged in for 30 days after your last visit. While you link a watch, a second one lasts 10
        minutes and checks that the brand’s reply is meant for you. There are no tracking cookies.
      </p>

      <h2>Download or delete</h2>
      <ul>
        <li>Download my data gives you one file with everything we hold about you. Watch keys are left out.</li>
        <li>
          Delete everything cuts the link to your watch brands, then deletes your runs, check-ins, answers and past race
          ranges.
        </li>
        <li>
          You can also unlink one watch and choose to keep or delete its runs. If you keep them, or if that
          watch is your last way to sign back in, we also keep a record of the watch account. Delete everything removes
          that too.
        </li>
      </ul>
      <p>
        All three are in <Link to="/settings">Settings</Link>. We keep your data until you delete it. Sample
        runners are deleted by themselves within two days.
      </p>

      <h2>Our own logs</h2>
      <p>Logs help us fix faults. They never contain names, health values, watch keys or login codes.</p>

      <h2>Public accuracy</h2>
      <p>
        The <Link to="/accuracy">accuracy page</Link> shows two totals across all runners: races, and how many finished
        inside our range. It appears only once there are 20 races.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or complaints about your data: <Contact />.
      </p>
    </div>
  )
}

export default Privacy
