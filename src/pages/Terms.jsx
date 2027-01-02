import { Link } from 'react-router-dom'
import Contact from '../components/Contact.jsx'
import Words, { Part } from '../components/Words.jsx'
import { useTitle } from '../lib/hooks.js'

const Terms = () => {
  useTitle('Terms')
  return (
    <Words
      title="Terms"
      lead="Stride Circle is a second opinion on your running. You decide what to do with it."
    >
      <Part id="not-medical-advice" title="Not medical advice">
        <p>
          We do not diagnose anything. The answers are general guides worked out from your runs and what you tell us. If
          something hurts, keeps coming back or worries you, stop and see a doctor or a physiotherapist. If you have a health
          condition, ask a doctor before you follow a distance or race time from here. In an emergency, call your local
          emergency number.
        </p>
      </Part>

      <Part id="the-answers" title="What the answers can and cannot do">
        <ul>
          <li>
            The limit is your longest run in the past 30 days plus 10%. When your longest run went up in the last 7
            days we do not raise the limit again until that run is 7 days old. That is our own caution and not a
            finding of the study. One large study linked runs more than 10% longer than that with more overuse
            injuries. The link did not grow steadily with the size of the jump, and most of those injuries came with no
            such jump. It did not prove that the jump was the cause, and staying under the limit does not guarantee that
            you will not get hurt.
          </li>
          <li>
            After you report that something is sore, made you stop, or keeps coming back, we give no distance until you
            check in without pain. Keeps coming back means pain in one place, or with no place given, on 3 or more days
            within 3 weeks, even a little. Days going by do not change that. If somebody has seen it, go by what they
            told you.
          </li>
          <li>The reasons for a run are the ones your data supports. The real reason may be something we cannot see.</li>
          <li>The race range is an estimate. We show our misses next to our hits.</li>
          <li>Watches make mistakes, and our answers can repeat them.</li>
        </ul>
      </Part>

      <Part id="who-can-use-it" title="Who can use it">
        <p>You must be 18 or over, and link only a watch account that belongs to you.</p>
      </Part>

      <Part id="your-account" title="Your account">
        <p>
          There are no passwords. Whoever can sign in to your watch account can open your Stride Circle account, so keep
          that account safe.
        </p>
      </Part>

      <Part id="your-watch-brand" title="Your watch brand">
        <p>
          We depend on your watch brand to send runs. It can be late, leave things out or stop. Stride Circle is not made
          or endorsed by COROS, Polar, Fitbit, Google, Garmin or any training plan.
        </p>
      </Part>

      <Part id="weather" title="Weather">
        <p>
          Weather data by <a href="https://open-meteo.com/">Open-Meteo.com</a>, used under{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. We show the hour closest to the middle of your
          run.
        </p>
      </Part>

      <Part id="your-data" title="Your data">
        <p>
          Your runs stay yours. The <Link to="/privacy">privacy page</Link> says what we store, who handles it and how to
          delete it.
        </p>
      </Part>

      <Part id="an-early-version" title="An early version">
        <p>This is an early, free version. It can change, break or close.</p>
      </Part>

      <Part id="leaving" title="Leaving">
        <p>
          You can delete everything in <Link to="/settings">Settings</Link> whenever you like. We then ask your watch brand
          to end our access. If the brand does not confirm, we say so, and you can remove Stride Circle in the brand’s own
          app. We may close an account that is used to attack the site or to reach another person’s data.
        </p>
      </Part>

      <Part id="changes-and-contact" title="Changes and contact">
        <p>
          If these terms change, the new version will be on this page. Questions: <Contact />.
        </p>
      </Part>
    </Words>
  )
}

export default Terms
