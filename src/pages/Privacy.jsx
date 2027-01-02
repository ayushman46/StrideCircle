import { Link } from 'react-router-dom'
import Contact from '../components/Contact.jsx'
import Words, { Part } from '../components/Words.jsx'
import { useTitle } from '../lib/hooks.js'
import { HOST } from '../lib/host.js'

const Privacy = () => {
  useTitle('Privacy')
  return (
    <Words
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
            <strong>Each run</strong>, to work out your answers: start time, sport, distance, clock time, watch time,
            stops, climbing, average and highest heart rate, your fastest standard distances, and the time, stops and
            average heart rate for each kilometre.
          </li>
          <li>
            <strong>The name of each run</strong>, exactly as your watch brand sends it, and the brand’s own number for
            the run. If you named a run after a place or a person, that name is stored here.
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
            <strong>What you type in</strong>: pain, where it was and on which side, effort and notes in check-ins, when
            you saved each one, past injuries, your longest run, race times, race goal and whether you want the simple
            plan. Pain that comes back changes our advice. The rest fills gaps your watch leaves. A check-in also asks
            about chest pain, trouble breathing or feeling faint. If you say yes, we keep that answer and give no running
            advice until you tell us a doctor has said you can run again. We keep the day you told us. You can see both
            in your list of check-ins.
          </li>
          <li>
            <strong>The race ranges we gave you</strong>, to check them against your results. A range is saved whenever it
            changes: after new runs arrive, after you change an answer or a race time, and when you open the Race page.
          </li>
          <li>
            <strong>Your account number at the watch brand</strong>, and your first name if the brand sends it, to know it
            is you when you come back. There are no passwords. We also keep the day you joined.
          </li>
          <li>
            <strong>Notes about each linked watch</strong>, to fetch runs without asking for the same ones twice: when we
            last checked, how far back we have fetched, whether the link needs renewing, and what the brand lets us read.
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
            <strong>A support code</strong> of eight random letters and digits, shown in Settings. It is not worked out from
            anything about you and cannot be used to sign in. We hold no email address, so quote it if you write to us
            about your data.
          </li>
          <li>
            <strong>Which messages from us you marked as read</strong>, and when, so a message you have read does not
            come back.
          </li>
          <li>
            <strong>Counters that keep use within limits</strong>: requests from your internet address, requests from your
            account, files fetched from COROS for your watch account, each sign-in at a watch brand that has been used, so
            it cannot be used twice, and a note that a brand asked us to wait before we call it again. Each is stored in
            scrambled form, never under the address or the account itself. A nightly job removes each one when its
            period is over, which is between 10 minutes and about a day.
          </li>
        </ul>
        <p>
          Heart rate, sleep, pain and past injuries are health data. We use your data only for the reasons above. We do not
          sell it or show adverts. Stride Circle uses no AI, and nothing about you is sent to an AI service.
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
          <li>If this text changes in a way that matters, we ask you again before we fetch more runs.</li>
          <li>You can take back your agreement at any time with Delete everything in Settings.</li>
        </ul>
        <p>
          You do not have to give us anything, but without runs, or a longest run you type in, there are no answers to give.
          The answers are advice. Nothing is decided about you.
        </p>
      </Part>

      <Part id="who-else" title="Who else handles your data">
        <ul>
          <li>
            <strong>Neon</strong> stores the database, in Singapore.
          </li>
          <li>
            <strong>{HOST}</strong> runs the website, and keeps request logs that include your internet address and
            the address of each page you ask for. While you link a watch, that page address carries a one-time code from
            the brand for a moment. The code works once, we use it at once, and it is no use to anyone afterwards.
          </li>
          <li>
            <strong>Open-Meteo</strong> gives us past weather. It receives the rounded position and a range of dates, up to
            92 days, and nothing about who you are. Its own logs can hold these for 90 days.
          </li>
        </ul>
        <p>
          These companies may handle data outside your country. Your watch brand (COROS, Polar, Garmin, or Google for
          Fitbit) sends us your runs under its own privacy policy, and knows that you linked us. We ask it for your runs
          and sleep with the access you gave us, and tell it when you end that access.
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
            Unlinking a watch deletes its key, and we ask the brand to end our access. You choose whether its runs stay. If you delete them, the sleep that brand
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
          far your clock is from UTC and the check-ins you save there, with pain and a yes to chest pain, but never their notes. While you link a watch, a second one lasts 10 minutes and checks that the brand’s
          reply is meant for you. If the site asks for an invite code, a third one remembers for an hour that you gave a
          valid one. There are no tracking cookies.
        </p>
        <p>
          While you are signed in, your browser also keeps one note: that a runner has been signed in here, and when that
          note runs out. That is 30 days after your last visit, or one day for the sample runner. Plan check,
          the front page and the page for your own files work without an account, and with this note they show no distance
          until your account has answered. It does not say who you are, holds nothing about your health and is never sent
          to us. It goes when you log out, leave the sample or delete everything, and when we find that nobody is signed in.
        </p>
        <p>
          On Plan check you can ask your browser to keep a plan, with the longest run you typed, any very long distance you said was one run, how its weeks went, the day it starts or started, the first
          day of each of those weeks, and the day you last said which week comes next. If you filled the weeks in from run files, it also keeps the few runs that the
          answer needs, at most one for a day: how far each was, in metres, and how many days after the start of its
          week, or before the start of the plan. For each week it keeps the day of your first run too. That gives the
          dates of those runs. The files, their names, and the times and places in them are not kept.
          If you download a calendar file there, it also keeps a random name for it, so that a newer one can take its
          place. The file is made in your browser. A reminder holds the days to come back, a link to the front page and that name, and
          no distances. A file of your runs holds the day, the distance and the week of each run ahead, and what your plan said where we changed it. Once you add it to a calendar, whoever runs that calendar has it, and it stays there until you delete it there.
          What your browser keeps stays in that browser and is never sent to us. Anyone who uses the browser can see it. It goes when you press Delete there, or clear the
          site’s data in the browser. “Delete everything” in Settings does not reach it, because we do not have it.
        </p>
        <p>
          On Your own runs, your browser reads the files you choose, and nothing in them is sent to us. They are gone when you close the page,
          unless you tick “Keep on this device”. Your browser then keeps, for each run, when it began, how far the clock there was from UTC, which
          is your time zone, what kind of run it was, its distance and its times, with your fastest stretches and stops, and whether you called
          it a race. It also keeps whether some of your files were not read. It does not keep the files, their names,
          routes, places, heart rate or how you feel. Anyone who uses the browser can see it. It goes when you press Remove or take the tick
          away there, or clear the site’s data in the browser. “Delete everything” does not reach this either.
          If you say there or on Plan check that you are ill or something hurts, Plan check knows it until you say something else, for that day and only while
          the page is open. That answer is not stored.
        </p>
        <p>
          You can also share a plan from Plan check as a link. The link itself holds the plan: its weeks, days or dates,
          distances and races, the day it starts when the plan or you say so, and how many lines could not be checked. It does not hold your longest run, your answers, names or notes. Your browser does not send
          that part of the link to us, so we do not get the plan. The app you send it with does, and anyone with the link
          can read the plan. We cannot take a link back once you have sent it. A browser that opens it may keep it in its history.
          When you open such a link, your browser also remembers the plan with that page, in that tab, so that it is still there after a reload or Back. What you type
          beside it is not in there. It goes when you put another plan in the box, keep the plan, or close the tab. A browser that restores
          closed tabs can bring it back.
        </p>
      </Part>

      <Part id="what-you-can-do" title="What you can do">
        <ul>
          <li>
            Download everything we hold about you, in one file. Watch keys, the counters for limits and the technical
            details of a link that work like keys are left out.
          </li>
          <li>
            Change your answers and race details, and remove check-ins. A yes to chest pain, trouble breathing or feeling
            faint can be removed after you tell us a doctor has said you can run again.
          </li>
          <li>Unlink a watch, and keep or delete its runs.</li>
          <li>
            Delete everything. This asks each watch brand to end our access, deletes our keys, then deletes your runs,
            sleep, check-ins, answers and past race ranges.
          </li>
        </ul>
        <p>
          Ending our access at a brand can fail: the brand may not answer, or may not offer a way to do it. We delete our
          key either way, so we can no longer fetch your runs, and we tell you on the screen which brand did not confirm.
          To be sure, open that brand’s own app or website and remove Stride Circle from its connected apps.
        </p>
        <p>
          All of these are in <Link to="/settings">Settings</Link>, except check-ins, which are on the{' '}
          <Link to="/check-in">Check in page</Link>.
        </p>
      </Part>

      <Part id="logs" title="Our own logs">
        <p>
          Logs help us fix faults. The lines we write ourselves never contain names, health values, watch keys or login
          codes. The request logs of the company that runs the website are not ours to shape: they hold the one-time code described under{' '}
          <a href="#who-else">Who else handles your data</a>.
        </p>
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
