import { Link } from 'react-router-dom'
import Contact from '../components/Contact.jsx'
import Words, { Part } from '../components/Words.jsx'
import { useTitle } from '../lib/hooks.js'
import '../styles/pages/privacy.css'

const Privacy = () => {
  useTitle('Privacy')
  return (
    <Words
      page="privacy-page"
      title="Privacy"
      lead={
        <>
          We keep what is needed to answer three questions about your running, and throw the rest away. Some of it is
          health data. You can download or delete all of it yourself.
        </>
      }
    >
      <Part id="what-we-store" title="What we store, and why">
        <ul>
          <li>
            <strong>Each run</strong>, to work out your answers: start time, sport, name, distance, clock time, watch time,
            stops, climbing, average and highest heart rate, your fastest standard distances, and the time, stops and
            average heart rate for each kilometre.
          </li>
          <li>
            <strong>Where each run started</strong>, rounded to 0.1 degree, which is about 11 km, and the weather there.
            Heat can explain a slower run.
          </li>
          <li>
            <strong>How long you slept each night</strong>, if your watch brand sends it. A short night can explain a slower
            run.
          </li>
          <li>
            <strong>What you type in</strong>: pain, effort and notes in check-ins, past injuries, your longest run, race
            times and race goal. Pain that comes back changes our advice. The rest fills gaps your watch leaves.
          </li>
          <li>
            <strong>The race ranges we gave you</strong>, to check them against your results. A range is saved whenever it
            changes: after new runs arrive, after you change an answer or a race time, and when you open the Race page.
          </li>
          <li>
            <strong>Your account number at the watch brand</strong>, and your first name if the brand sends it, to know it
            is you when you come back. There are no passwords.
          </li>
          <li>
            <strong>The key your watch brand gives us</strong> to fetch runs, encrypted with AES-256-GCM.
          </li>
          <li>
            <strong>How far your clock is from UTC</strong>, so your runs land on the right day.
          </li>
          <li>
            <strong>What you agreed to and when</strong>, to prove that you agreed.
          </li>
          <li>
            <strong>One line for each day you open the site</strong>, to count how many people come back.
          </li>
          <li>
            <strong>When you last logged out</strong>, so that logging out signs you out on every device.
          </li>
          <li>
            <strong>Counters that keep use within limits</strong>: requests from your internet address, requests from your
            account, and files fetched from COROS for your watch account. Each is stored in scrambled form, never under
            the address or the account itself. A nightly job removes each one when its period is over, which is between
            10 minutes and about a day.
          </li>
        </ul>
        <p>
          Heart rate, sleep, pain and past injuries are health data. We use your data only for the reasons above. We do not
          sell it, show adverts or use it to train AI.
        </p>
      </Part>

      <Part id="what-we-throw-away" title="What we throw away">
        <ul>
          <li>Your GPS route.</li>
          <li>Second-by-second heart rate, speed and height.</li>
        </ul>
        <p>We read these once, in memory, to work out the numbers above. They are never saved.</p>
      </Part>

      <Part id="what-you-agree-to" title="What you agree to">
        <ul>
          <li>Before you link a watch, you confirm you are 18 or over and agree to us storing this data.</li>
          <li>AI wording is a separate choice. It is off until you turn it on, and you can turn it off again.</li>
          <li>If this text changes in a way that matters, we ask you again before we fetch more runs.</li>
          <li>You can take back your agreement at any time with Delete everything in Settings.</li>
        </ul>
        <p>
          You do not have to give us anything, but without runs, or a longest run you type in, there are no answers to give.
          The answers are advice. Nothing is decided about you.
        </p>
      </Part>

      <Part id="ai" title="AI">
        <p>
          Code works out every number. AI can only reword a finished explanation, and only if you turn it on and ask for it.
          We then send the finished explanation and its numbers to Groq. Those can include your average heart rate, how long
          you slept and how hard you said the run felt. We do not send your name, account, location, notes, route or the
          date you ran.
        </p>
        <p>
          Groq says it does not keep this by default, but may hold it for up to 30 days while it looks into a fault or
          misuse. AI wording is not available for Garmin runs yet, so an explanation that uses one is not sent.
        </p>
      </Part>

      <Part id="who-else" title="Who else handles your data">
        <ul>
          <li>
            <strong>Supabase</strong> stores the database.
          </li>
          <li>
            <strong>Vercel</strong> runs the website, and keeps short request logs that include your internet address.
          </li>
          <li>
            <strong>Open-Meteo</strong> gives us past weather. It receives the rounded position and a range of dates, up to
            92 days, and nothing about who you are. Its own logs can hold these for 90 days.
          </li>
          <li>
            <strong>Groq</strong>, in the United States, rewords an explanation, only if you turn AI wording on.
          </li>
        </ul>
        <p>
          These companies may handle data outside your country. Your watch brand sends us your runs under its own privacy
          policy, and knows that you linked us.
        </p>
      </Part>

      <Part id="fitbit" title="Fitbit data from Google">
        <p>
          Fitbit runs and sleep reach us through the Google Health API. Our use of information received from the Google
          Health API will adhere to the{' '}
          <a href="https://developers.google.com/health/policies/health-api-developer-user-data-policy">
            Google Health API Developer and User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
      </Part>

      <Part id="how-long" title="How long we keep it">
        <ul>
          <li>We keep your data until you delete it. New runs keep arriving for as long as a watch is linked.</li>
          <li>
            Unlinking a watch deletes its key. You choose whether its runs stay. If you delete them, the sleep that brand
            sent and the race ranges worked out from its runs go too. Your check-ins and typed answers stay until you
            remove them.
          </li>
          <li>
            If you keep the runs, or that watch is your last way to sign back in, we also keep your account number at that
            brand. Delete everything removes that too.
          </li>
          <li>After you delete everything, a copy can stay in database backups for up to 7 days.</li>
          <li>Sample runners are deleted by themselves within two days.</li>
        </ul>
      </Part>

      <Part id="cookies" title="Cookies">
        <p>
          One cookie keeps you logged in for 30 days after your last visit, and never more than 180 days after you signed
          in. While linking a watch is not open, the sample runner’s cookie lasts one day instead, and can also hold how
          far your clock is from UTC. While you link a watch, a second one lasts 10 minutes and checks that the brand’s
          reply is meant for you. If the site asks for an invite code, a third one remembers for an hour that you gave a
          valid one. There are no tracking cookies.
        </p>
      </Part>

      <Part id="what-you-can-do" title="What you can do">
        <ul>
          <li>Download everything we hold about you, in one file. Watch keys and the counters for limits are left out.</li>
          <li>Change your answers and race details, and remove check-ins.</li>
          <li>Turn AI wording off.</li>
          <li>Unlink a watch, and keep or delete its runs.</li>
          <li>
            Delete everything. This cuts the link to your watch brands, then deletes your runs, sleep, check-ins, answers and
            past race ranges.
          </li>
        </ul>
        <p>
          All of these are in <Link to="/settings">Settings</Link>, except check-ins, which are on the{' '}
          <Link to="/check-in">Check in page</Link>.
        </p>
      </Part>

      <Part id="logs" title="Our own logs">
        <p>Logs help us fix faults. They never contain names, health values, watch keys or login codes.</p>
      </Part>

      <Part id="public-accuracy" title="Public accuracy">
        <p>
          The <Link to="/accuracy">accuracy page</Link> shows two totals across all runners: races, and how many finished
          inside our range. It appears only once there are 20 races from at least 10 runners. Nobody counts with more
          than their 3 latest races.
        </p>
      </Part>

      <Part id="if-something-goes-wrong" title="If something goes wrong">
        <p>
          If your data may have been exposed, we will tell you what happened and what to do. The message stays at the top of
          every page when you are signed in, until you say that you have read it.
        </p>
      </Part>

      <Part id="children" title="Children">
        <p>Stride Circle is for people aged 18 or over.</p>
      </Part>

      <Part id="contact" title="Contact">
        <p>
          Questions or complaints about your data: <Contact />. You can also complain to the data protection authority where
          you live.
        </p>
      </Part>
    </Words>
  )
}

export default Privacy
