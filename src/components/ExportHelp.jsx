// How to get run files out of each brand's app. Polar and Fitbit: read on their own help pages on 2 January 2027. COROS: as its
// help pages are quoted by a search, since they could not be opened, and Suunto the same way. Runkeeper: read on its help page on
// the same day. Garmin: from its own forum and other sites only, and the page says so.
const WAYS = [
  ['Garmin Connect', 'The quickest: on a computer, open connect.garmin.com, then Activities and All Activities. Scroll down as far as you want to go back, because only the rows on the screen are in it, and press Export CSV. You get Activities.csv, with the day and distance of each run. For records and a race range, open one run, press the gear at the top right and choose Export File or Export Original. We could not find this on Garmin’s own help pages, so the words may differ.'],
  ['COROS', 'In the app, open a run, press the three dots at the top right, choose Export Data and then .fit.'],
  ['Polar', 'On a computer, open flow.polar.com, then Diary and one run. Press Export at the top right and choose FIT or TCX.'],
  ['Suunto', 'In the app, open a run, press the three dots at the top right and choose the FIT file.'],
  ['Runkeeper', 'On its website, press the gear, then Account Settings and Export Data. Choose the days. You get a file with a .gpx for each run.'],
  ['Fitbit', 'In the Google Health app, open Fitness and then one run. Tap More, then Export. You get a .tcx file. It is there for runs with GPS.'],
  ['Another phone app', 'Open a run and look for Export or Share. Some apps offer a .fit, .tcx or .gpx file there, and some do not.'],
  ['Apple Health', 'We do not read its export. It is one large file with all of your health data. If another app recorded the run, export it from there.'],
]

const ExportHelp = () => (
  <>
    <ul className="plain-list">
      {WAYS.map(([name, how]) => (
        <li key={name}>
          <b>{name}.</b> {how}
        </li>
      ))}
    </ul>
    <p className="muted small">
      For how far today, the runs of the last 30 days matter most. Every run you leave out can change the answer. Brands move their buttons now
      and then, so look for the word Export.
    </p>
  </>
)

export default ExportHelp
