// Reads a training plan that was written somewhere else: pasted from an app, a book, a coach's message or a
// spreadsheet. It only reads. What the distances mean is worked out in plan-check.js.
//
// Nothing here guesses. A line gives a run only when it names a distance; every other line that says something is
// handed back as "not checked", with the reason, so the page can show its work and the runner can put it right.
//
// No text can make this slow: the input is cut to MAX_CHARS and MAX_LINES, runs of spaces are folded first, every
// regular expression is anchored or has no repeat inside a repeat, and the rest is one walk over the characters.
//
// The text is cleaned before it is read, but the runner's own text is never touched: every character of the cleaned
// text knows where it came from, so a changed distance can be written into the text as it was pasted.
import { distanceIn, KM_PER_MILE } from './units.js'

export const MAX_CHARS = 20000
export const MAX_LINES = 400
// A plan of a year with two runs on every day has half as many.
const MAX_RUNS = 1500
// A line longer than this is shown cut. It is read whole: a run at its end must not be lost.
const MAX_SHOWN = 300

export { distanceIn, KM_PER_MILE }
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const DAY_WORDS = {
  mon: 0, monday: 0, tue: 1, tues: 1, tuesday: 1, wed: 2, weds: 2, wednesday: 2, thu: 3, thur: 3, thurs: 3, thursday: 3,
  fri: 4, friday: 4, sat: 5, saturday: 5, sun: 6, sunday: 6,
}
const UNITS = {
  km: 'km', k: 'km', kms: 'km', kilometre: 'km', kilometres: 'km', kilometer: 'km', kilometers: 'km',
  mi: 'mi', mile: 'mi', miles: 'mi', miler: 'mi',
}
const set = (words) => new Set(words.split(' '))
const METRES = set('m metre metres meter meters')
const TIMES = set('min mins minute minutes h hr hrs hour hours sec secs s second seconds')
const REST = set('rest off')
// These have distances of their own: "bike 30 km" is no run. "10 km run/walk" is one.
const MOVES = set('biked cycled swam rode walked hiked bike biking cycle cycling ride swim swimming row rowing walk walking hike hiking elliptical cross xt crosstrain crosstraining')
// These have none, so a distance beside one is a run: "5 km easy + strength".
const STILL = set('yoga pilates strength gym weights')
const RUNNING = set('run runs running jog jogging parkrun')
const PARTS = set('warm warmup cool cooldown wu cd einlaufen auslaufen échauffement calentamiento enfriamiento riscaldamento defaticamento inlopen uitlopen uppvärmning nedvarvning aquecimento')
// "Tue 6 km, did 6.2 km": what was run stands beside what is planned.
const DID = set('did ran done actual actually')
// "3 km easy, when done 20 km": not what was run, but what comes next.
const LATER = set('then when once and after if')
// "Thu 8 km, moved to Fri", "18 km (sorry, 14 km)"
const MOVED = set('moved swapped postponed shifted rescheduled cancelled canceled skipped')
const MENDED = set('sorry oops correction corrected instead becomes')
const MINUTES = set('minutes mins minuten minutos minuti minuter')
// "16 km, vs 15 km last week": the second one is another week's.
const NESTERS = set('with w incl inc including includes include which instead vs versus than mit davon dont avec con med met waarvan com inkl incluye incluyendo varav')
const PACE = set('pace effort')
// After a distance these say how it is run ("6 km tempo"). After "at" the distance names a pace ("at 10k tempo").
const PACE_IF_AT = set('tempo speed')
const TOTAL = set('altogether subtotal tot ttl vol σ gesamt summe total totals totalling totaling overall sum mileage volume')
// The same in other languages, and "5 km tempo, 9 km all in". Alone beside a day they say nothing about a week: "9 km insgesamt" is a run.
const TOTAL_ABROAD = set('insgesamt totaal totale totaux yhteensä totalt')
const IN_TOTAL = set('in au en al no im i')
// A distance with one of these is a part of a run far more often than all of it.
const HARD = set('tempo threshold schwelle schwellentempo seuil umbral soglia ritmo fast faster quick brisk hard pace mp hmp gmp lt steady hill hills hilly strides fartlek progression zügig flott schnell vlot snel rapide rapides vite allure rápido rápidos fuerte forte veloce effort cruise speed uphill')
const COUNTS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
// What may stand between "total" and its number: "total distance: approx 40 km".
const JOINS = set('goal load run runs of is about approx around ca circa distance km kms miles mi for the this running est planned target week')
const PER_WEEK = set('weekly wkly pwk cumulative wtd ytd pw mpw kpw kmpw mpwk')
const A_WEEK = set('week wk')
// "18 km, last 5 km at MP": a part of the run, never a run.
// The same in the languages of ABROAD: "die letzten 4 km", "últimos 3 km".
const LAST = 'letzte letzten letzter letztes dernier derniers dernière dernières último último ultimo últimos ultimos ultimi última ultima ultime últimas ultimas laatste sista sidste siste ostatni ostatnie ostatnich viimeiset viimeinen'
const FIRST = 'erste ersten premier premiers première premières primer primeros primeiros primi prime eerste första første pierwsze ensimmäiset'
const PART_OF = set(`last final middle first every after until remaining halfway is from for between beyond past ${LAST} ${FIRST}`)
// These name a part only after a run: "the long run is 16" is a run.
const AFTER_RUN = set('is from for between beyond past')
const NO_TOTAL = set(`last final middle ${LAST}`)
// "Add 2 km", "increase by 2 km", "2 km further than last time": how much more, never how far.
const ADDING = set('add adding increase')
const MORE = set('longer further farther shorter more less fewer mehr weniger länger más meer')
// "Same loop as 11 miles", "like the 12 km last week": another run, of another day.
// The word stands right before the distance: "Sun same route 14 km" is a run.
const LIKENED = set('as like wie comme como come als som')
// "If missed, 10 km on Sunday": a run nobody has planned yet.
const CONDITIONS = 'if unless falls wenn si se als jos hvis om jeśli'
const IFS = set(CONDITIONS)
const SOFT = set('possible can able feasible möglich posible possibile possível mogelijk möjligt muligt')
const BEFORE_IF = set('but or and oder ou und')
const OR = set('or oder ou eller lub o')
const TWO_TIMES = set('twice zweimal')
// "2.5 km each", "2.5 km per lap"
const EACH = set('each apiece')
const LAP = set('lap laps loop loops round rounds circuit circuits runden tours vueltas giri rondes varv')
const REPEATS = set('reps rep repeats repeat repetitions')
// Metres that are climbed, not run: "1200 m elevation", "1200 m D+".
const CLIMB = set('elevation elev climb climbing gain ascent vert vertical descent up uphill altitude')
const TWICE = set('am pm morning evening afternoon lunch noon night later double')
const LONG = set('long longest lr')
const MEDIUM = set('medium mid semi moderately')
// A number that is not a distance: "zone 2", "4 strides", "3 sets", "2nd".
const MONTHS = 'jan january feb february mar march apr april may jun june jul july aug august sep sept september oct october nov november dec december'
const BEFORE_BARE = set(`month phase block stage part session workout cycle zone z rpe level lvl group gruppe groupe option km mile hr heart rate set sets at grade x max min under below above cadence power watts keep week weeks wk day version v page chapter ${MONTHS}`)
// "RPE: 4", "Runs: 3"
const COUNTED_BY = set('zone z rpe hr rate cadence power watts runs sessions gels strides reps sets')
// "6 Th 8" are a run and a day, "6th" is neither.
const ORDINAL = set('st nd rd th')
const AFTER_BARE = set(`x st nd rd th am pm runs run sets set reps rep times strides stride hills hill bpm days day weeks week gel gels ml cl liter liters litre litres g kg grams kcal cal calories carbs bottle bottles sips salt tabs kph kmh mph spm watt watts beats ft feet foot steps stairs squats lunges planks pushups drills lap laps loop loops round rounds circuit circuits runden tours vueltas giri rondes varv ${MONTHS}`)
// "Marathon plan" and "to a half marathon" name the plan, not a run.
const GROUPS = 'group groups squad squads team teams runner runners gruppe groupe grupo gruppo groep grupp crew club batch batches'
const AFTER_NAME = set(`pace effort tempo speed plan plans training build block schedule program programme prep week weeks goal time specific simulation sim shakeout shake expo long intensity rhythm distance entry entries entrants ${GROUPS}`)
const BEFORE_NAME = set('to for my first your a the at before after pre post until till')
// "28 km race simulation" and "5 km the day before the race" are no races.
const NO_RACE_NEXT = set('pace effort simulation sim specific prep week weeks practice practise rehearsal gear kit shoes fuel fuelling fueling nutrition plan weight')
const NO_RACE_LAST = set('before pre after post to until till for')

// "2.5 m run": many people write miles so. Nobody runs 2.5 metres, and a repeat of 400 m is over 60. Not the minutes of
// "1 h 30 m", a repeat ("4 x 50 m"), or what is counted in metres by its nature ("20 m sprints").
const SMALL_M = /(?<![\d.,:/])(?<![x×*] ?)(?<!\dh(?:rs?|ours?)? ?(?:and )?)(?<!\d h(?:rs?|ours?)? ?(?:and )?)(\d{1,2}(?:[.,]\d{1,2})?)( ?)m(?![\p{L}\d/])(?! (?:\p{L}+ )?(?:sprint|stride|hill|climb|ascent|elev|gain|up|descent|swim))/giu
// Past this an "m" is minutes far more often than miles. Such a line stays unread, and the page says so.
const MOST_MILES = 27
// "2 m run + strength" is a day with a run in it, whatever else is on it.
const M_RUN = /(?<![\d.,:/])\d{1,2}(?:[.,]\d{1,2})? ?m (?:\p{L}+ )?(?:run|jog)(?!\p{L})/iu
const isSmall = (figure) => Number(figure.replace(',', '.')) <= 60

export const WHY = {
  time: 'A time, not a distance.',
  interval: 'Repeats with no total distance. Write how long the whole run is, such as “8 km in total”.',
  parts: 'Several parts and no total distance. Write the total, such as “9 km total”.',
  inside: 'A part of the run beside it, which has its own distance.',
  notRun: 'Not a run.',
  metres: '“m” could mean metres or miles.',
  short: 'Metres, and no distance for the whole run.',
  none: 'No distance found.',
  size: 'A distance we could not use.',
  weekTotal: 'A weekly total. Weekly totals are not checked.',
  weeks: 'Several weeks in one line. Write a line for each week.',
  headTotal: 'A distance beside the week, with its runs under it. We took it as the week’s total.',
  column: 'In a column with no day or week.',
  looseTotal: 'Longer than the runs beside it, and with no day of its own. It may be the week’s total.',
  minutes: 'A number with no unit, far above the other runs. It may be minutes.',
  header: 'A number in a table whose header we could not read. Name the columns, such as “Week”, “Mon” or “Distance (km)”.',
  comma: '“5,12” could be one distance or two. Write “5.12” or “5, 12”.',
  noDate: 'No date, in a plan with dates.',
  date: 'We could not read its date.',
  remark: 'A remark, not a run. If it is a run, write its day and its distance, such as “Sun 12 km”.',
  otherWeek: 'About another week. If it is a run of this plan, write its week, its day and its distance, such as “Week 2: Sun 12 km”.',
  cells: 'One cell on each line, and we could not tell which column it was in. Copy the table again, or write a line for each week.',
  changed: 'The line says that this run is moved or changed. Write it as it is now.',
  struck: 'Struck out in your text, so we left it out.',
  strikes: 'Part of the line is struck out, and we could not tell what takes its place.',
  day: 'A day we could not make out. It is near to more than one.',
  choices: 'Several distances side by side, and we could not tell which one is yours.',
  typo: 'A number we are not sure of, such as “2O” or “1 8” for 20 or 18. Write it again.',
  spaces: 'Columns with only spaces between them, and we could not tell them apart. Write a line for each week.',
  groups: 'There are plans for more than one group or race here. Paste only yours. If more than one is yours, paste one at a time.',
  goal: 'A goal, not a run of this week. If it is a run of this plan, write its day, such as “Sun marathon”.',
  raceName: 'The name of a race with no day, so we took it as a heading. If it is your race, write its day, such as “Sun half marathon”.',
  heading: 'Above the first week or day, so we took it as a heading.',
}
// Words that say how or when a run is, or which part of a day. Any other word with a capital before a distance may be a name.
const KNOWN = set('am pm morning evening afternoon lunch noon night later double morgens mittags abends vormittag nachmittag abend matin midi soir mañana tarde noche mattina sera pomeriggio ochtend avond manhã noite morgon kväll aften ' +
  'a an the then and plus or also with of to from in at on for optional another second extra first last next main set total run runs running jog jogging long longest lr easy steady tempo recovery progression race slow fast quick hard strong parkrun threshold interval intervals fartlek hills hill hilly day flat track trail road treadmill speed pace effort warm warmup cool cooldown wu cd up down medium mid short moderate relaxed gentle strides work home commute back out there ' +
  'e m t i r p mp hm lt gp ga rec mlr ml wl gmp hmp einlaufen auslaufen dauerlauf locker lang footing sortie longue échauffement rodaje tirada larga suave lento lungo medio')
// "Two routes: 8 km and 15 km", "choose your distance"
const OFFERS = set('routes options distances choice choose pick alternatives rutas parcours strecken percorsi afstanden distanzen')
const OFFERED = /(?<!\p{L})(?:two|three|four|both|several|different|[2-4]|zwei|drei|deux|trois|dos|tres|due|tre|twee|drie|choose|pick|choice of|short and (?:a )?long)(?: \p{L}+){0,3} (?:routes?|options?|distances?|strecken|distanzen|parcours|distancias|rutas|percorsi|afstanden|routen)(?!\p{L})/iu
// A plan for each of several groups: "Group 1", "A group", "Option B".
const LEVELS = set('beginner beginners novice novices starter starters improver improvers intermediate intermediates advanced experienced elite elites marathoner marathoners halfers')
const OF_PLACE = set('loop lap route circuit course session workout zone park trail road track field hall gate strecke runde parcours ruta rondje')
const SETS = set('group gr gruppe groupe grupo gruppo groep grupp option level squad team')
// These say that a run is training, so it is not the race, even where it is the last of the plan.
const TRAINING = set('long longest lr lsd lsr easy recovery tempo steady progression intervals interval fartlek hills threshold shakeout jog lang langer longue larga lungo locker footing suave')
// "TMM half", "Delhi full"
const SHORT_NAMES = { half: 'half', full: 'marathon', fm: 'marathon' }
// A day that has a run, and no distance for it.
const UNREAD = new Set([WHY.time, WHY.interval, WHY.parts, WHY.short, WHY.metres])
const NOTE = {
  range: 'A range: we took the longer end.',
  total: 'We used the total that is written.',
  repeats: 'The repeats were not added to it.',
  several: 'More than one run on this day. Each one counts on its own.',
  seven: 'No day names: we took the 7 columns as Monday to Sunday.',
  parkrun: 'A parkrun is 5 km.',
  either: 'Either day: we took the later one.',
  each: 'The same run on each of these days.',
  choice: 'A choice: we took the longer one.',
  parts: 'The parts of it were not added to it.',
  laps: 'We took this as the whole run, not as one lap.',
  weekTotal: 'We took the total beside it as that of the week.',
  timed: 'The parts given in minutes were not added to it.',
}
// A distance beside a week is a run when one of these stands with it: "Week 3: 18 km long run".
const RUN_WORDS = set('long longest lr run runs jog easy steady tempo recovery progression race slow parkrun')
// "10k training plan" and "5k goal" name the plan, not a run.
const PLAN_WORDS = set('plan plans training block schedule program programme prep goal')

const MONTH = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?'
// The point of ".5 mile" belongs to its number.
const END = ' ?(?:[:,)\\-]|(?<! )\\.|\\.(?!\\d))? ?'
const WEEK_AT = /^(?:(?:weeks?|wk) ?[#.-]? ?|w)(\d{1,2})(?!\d)(?: ?(?:of|\/) ?\d{1,2}(?![\d/]))?/i
// "Week 2 - 29.5 km" is no range of weeks.
const WEEK_RANGE = /^ ?(?:-|to) ?\d{1,2} ?(?:[:)(]|\.(?!\d)|$)/i
// "Weeks 1 and 2: ...", "Weeks 1, 2 & 3: ..."
const WEEKS_LIST = /^(?: ?(?:-|to|&|and|\+|,|\/) ?\d{1,2}(?!\d)){1,8} ?(?:[:)(]|\.(?!\d)|$)/i
// "Recovery week 4: ...": a word or two before the week. "Same as week 3" names another week.
const WEEK_LATER = /^((?:\p{L}{3,14} ){1,3}(?:- )?)(?:week|wk) ?#?\d{1,2}(?= ?(?:[:.)(-]|$))/iu
// "Month 2, Week 1: ...", "Block A - Week 3"
const BLOCK = /^(?:month|block|phase|cycle|part|stage|mesocycle) ?#?(?:\d{1,2}|\p{L}{1,2})[ ,:;-]{1,3}(?=(?:week|wk) ?#?\d)/iu
const OTHER_WEEK = /(?:^| )(?:as|in|by|until|till|after|before|of|see|from|to|since|repeat|like|than|the|last|next)(?: |$)/i
// "Week of 4 Jan", "w/c 11 Jan"
const WEEK_OF = /^(?:(?:week|wk) ?(?:of|commencing|beginning|starting|start|from|ending)|w\/?[cb])(?!\p{L})(?: the)?[ :-]{0,3}/iu
const WEEK_END = /^ ?(?:\([^()]{0,60}\))? ?[:.,)-]? ?/
const WEEK_CELL = /^(?:week|wk|w) ?#? ?(\d{1,2})$/i
// "1-4", "Weeks 5 & 6" in the column of the weeks.
const WEEKS_CELL = /^(?:weeks?|wks?|w)? ?#?\d{1,2} ?(?:-|to|&|and|\+) ?\d{1,2}(?!\d)(?: ?\(.{0,40}\))?$/i
const DAY_AT = new RegExp(`^(${Object.keys(DAY_WORDS).sort((a, b) => b.length - a.length).join('|')})(?!\\p{L})${END}`, 'iu')
const DAY_WORD = `(?:${Object.keys(DAY_WORDS).sort((a, b) => b.length - a.length).join('|')})`
// One day, or several that share a run: "Mon, Wed, Fri", "Sat/Sun", "Mon to Thu".
const DAYS_AT = new RegExp(`^${DAY_WORD}(?!\\p{L})(?:(?: ?[,/&+-] ?| (?:and|or|to) )${DAY_WORD}(?!\\p{L})){0,6}${END}`, 'iu')
// "A1: Tue 8 km": the first week of block A.
const BLOCK_WEEK = new RegExp(`^[A-H]\\d{1,2} ?[:.-] ?(?=${DAY_WORD}(?!\\p{L}))`, 'iu')
// "Next week: ...", "And the week after: ..."
const WEEK_ON = new RegExp(`^(?:(?:hey|hi|hello|ok|so|for|and|then|now|in)[!,.]? ){0,4}(?:(this week)|next week|(?:the )?(?:week after(?: that| next)?|following week))(?: ?[:,-] ?| (?=${DAY_WORD}(?!\\p{L})|(?:do|run) \\d))`, 'iu')
const WEEK_ON_CUT = /(?<=\d[^\d:]{0,60}[.,;] ?)(?:and |then ){0,2}(?:the )?(?:week after(?: that| next)?|following week|next week) ?:/gi
const WEEKS_LEFT = /^(?:t ?- ?(?=\d{1,2} ?(?:weeks?|wks?)))?(\d{1,2}) ?(?:weeks?|wks?)(?: (?:to go|to race|out|left|before|until|till)|(?<=^t.*)(?= ?[:.,)-]))(?: (?:the )?(?:race|event)(?: day)?)? ?[:.,)-]? ?/i
// "Cutback" in the place of a number, in the column of the weeks.
const NAMED_WEEK = /^(?:cut ?back|down|recovery|deload|taper|step ?back|easy|light|rest)(?: week)?$/i
const LAST_WEEK = /^(?:race|final|last) week ?[:.,)-]? ?/i
// More runs than this with no week, day or date cannot be one week.
const MAX_LOOSE = 7
const DAY_N = new RegExp(`^(?:day ?|d(?=\\d))(\\d{1,3})(?!\\d)${END}`, 'i')
const ISO = new RegExp(`^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})(?!\\d)${END}`)
// "5/8.5/5/12" is a list of runs.
const SLASH = new RegExp(`^(\\d{1,2})/(\\d{1,2})(?:/(\\d{4}|\\d{2}))?(?![\\d/]|\\.\\d|,\\d{1,2}/)${END}`)
const DOTTED = new RegExp(`^(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4}|\\d{2})?(?!\\d)${END}`)
const DAY_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?(?: of)?[ -](${MONTH})(?!\\p{L})\\.?(?:(?:,? |-)(\\d{4}|(?<=-)\\d{2}))?(?!\\d)${END}`, 'iu')
// "mar 5 km" is a French Tuesday, not the 5th of March.
const MONTH_DAY = new RegExp(`^(${MONTH})(?!\\p{L})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?!\\d|[.,]\\d(?!\\d{3})| ?(?:k|kms?|mi|miles?)(?!\\p{L}))(?:,? (\\d{4}))?(?!\\d)${END}`, 'iu')
const BULLET = /^(?:[-•·‣▪◦>#]+ |\[[ x]?\] ?)+/i
const RESTING = /^(?:-+|x|0|n\/a|r|off|rest(?: day)?)?[.!]?$/i
// The lines of a calendar file that hold no run.
const CALENDAR_LINE = /^(?:BEGIN|END|VERSION|PRODID|CALSCALE|METHOD|UID|DTSTAMP|DTSTART|DTEND|DURATION|CREATED|LAST-MODIFIED|SEQUENCE|STATUS|TRANSP|CLASS|PRIORITY|CATEGORIES|RRULE|EXDATE|TZID|TZNAME|TZOFFSETFROM|TZOFFSETTO|TZURL|ORGANIZER|TRIGGER|ACTION|URL|X-[A-Z][A-Z-]*)(?:;[^:]*)?:(?! )/
const TOTAL_ROW = /^(?:(?:weekly |week |est\.? )?(?:totals?|sum|volume|mileage|gesamt|summe|totaal|totale)|(?:weekly|week) (?:km|kms|miles|mi|distance|kilomet(?:re|er)s))(?!\p{L})/iu
// "Notes: ...", "Remember: ...": what stands after it is advice.
const REMARK = /^(?:notes?|tips?|remember|reminder|nb|ps|fuel|fuell?ing|nutrition|hydration|key|legend|goals?|important|rules?|shoes?|gear|pbs?|prs?) ?[:-]|^(?:never|always|remember|don't|do not|current(?:ly)?|(?:my )?longest (?:run )?so far|max(?:imum)? (?:single|run|long|week|weekly|distance)|entry|entries|registration|sign-?up) |^\(?1 ?(?:miles?|mi|km) ?=/i
// "Goal race: Mumbai Marathon 42.2 km, 16 weeks away" stands under any week.
const GOAL = /^(?:(?:my|our|the|your) )?(?:goal|target|main|a|dream)[ -](?:race|event|distance) ?[:=-]|^goals? ?[:-](?=.*(?<!\p{L})(?:marathon|race)(?!\p{L}))|(?:marathon|race)(?!\p{L})[^:]*(?<!\p{L})\d{1,2} weeks? (?:away|from now|later)(?!\p{L})/iu
const AWAY = /(?<!\p{L})(?:\d{1,2} (?:weeks?|months?) (?:away|from now|later|to go)|in \d{1,2} (?:weeks|months))(?!\p{L})/iu
// "All runs easy. 1 mile = 1.6 km"
const CONVERTS = /(?:^|[ (])1 ?(?:miles?|mi|km) ?(?:=|is) ?\d/i
// "Sat 14 km. If missed, 10 km on Sunday", "Thu 8 km, if you are tired 5 km on Friday": from there on nothing is planned.
const IF_AT = new RegExp(`(?:^|[.;!?:,] ?)(?:(?:but|or|and|oder|und|ou) )?(?:${CONDITIONS.replaceAll(' ', '|')}|when you|in case)(?!\\p{L})`, 'giu')
const IF_FIRST = new RegExp(`^(?:(?:but|or|and) )?(?:${CONDITIONS.replaceAll(' ', '|')}|when you|in case)(?!\\p{L})`, 'iu')
const RESTS = /(?<!\p{L})(?:rest|skip|off|stop|walk|pause)(?!\p{L})/iu
const HAS_DAY = new RegExp(`(?<!\\p{L})${DAY_WORD}(?!\\p{L})`, 'iu')
const EACH_DAY = new RegExp(`(?<!\\p{L})${DAY_WORD}(?!\\p{L})`, 'giu')
const IS_DAY = new RegExp(`^${DAY_WORD}(?!\\p{L})`, 'iu')
// "Make it 11 miles", "last week you ran 31 km", "recap: 31 km"
const SECOND_THOUGHT = /^(?:or |and |then |but )?make (?:it|that|this)(?!\p{L})|^(?:last week|recap|so far)(?!\p{L})(?=.*(?<!\p{L})(?:you|we|i|was|were|did|ran|went|had|recap)(?!\p{L}))/iu
// "Marathon group", "10K squad", "Advanced", "Plan B": a heading for some of the runners only.
const FOR_SOME = new RegExp(`(?<!\\p{L})(?:${GROUPS.replaceAll(' ', '|')}|beginners?|novices?|improvers?|intermediates?|advanced|(?:plan|option|version|level) ?[a-d1-4])(?!\\p{L})`, 'iu')
const OF_GROUP = set('1 2 3 4 a b c d the our for only half full marathon 5k 10k plan training programme program schedule distance target sub')
const FOR_RACE = /(?<!\p{L})(?:marathon|10 ?km?|5 ?km?|10 ?miles?|ultra|hm)(?!\p{L})/iu
// "The longest run is 32 km", "You will build to 30 km": a sentence about the plan.
const SENTENCE = /(?:^|[ ,;.])(?:is|are|was|were|will|should|must|we|we'll|you|you'll|your|i|i'll|if|because|never)(?=[ ,;.]|$)/i
const NUMBERED = new RegExp(`^(\\d{1,2})(?:[.):](?!\\d)|$) ?(?!(?:${MONTH})(?!\\p{L}))`, 'iu')
const PM = /^\(?(?:pm|p\.m|evening|afternoon|night|later|second|2nd)(?!\p{L})/iu

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.33, '⅔': 0.67, '⅛': 0.125, '⅜': 0.375, '⅝': 0.625, '⅞': 0.875 }
const COUNT_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
const UNIT_NEXT = '(?=[ -]?(?:km|kms|k|kilomet(?:re|er)s?|mi|miles?|h|hrs?|hours?)(?!\\p{L}))'
const WHOLE_AND = new RegExp(`(?<![\\d.,/:])(\\d{1,3}) ([1-7])/([2348])${UNIT_NEXT}`, 'giu')
const PART_ONLY = new RegExp(`(?<![\\d.,/:] ?)([1-7])/([2348])${UNIT_NEXT}`, 'giu')
const AND_A_HALF = new RegExp(`(?<![\\d.,/:])(\\d{1,3}) and a half${UNIT_NEXT}`, 'giu')
const WEEK_WORD = new RegExp(`(?<!\\p{L})(week |wk )(${COUNT_WORDS.join('|')})(?!\\p{L})`, 'giu')
const COUNTED = new RegExp(`(?<!\\p{L})(${COUNT_WORDS.join('|')})${UNIT_NEXT}`, 'giu')

/** Text that knows, for each of its characters, where in the pasted text it stands. */
const asPasted = (text) => ({ text, from: Array.from({ length: text.length }, (_, i) => i), to: Array.from({ length: text.length }, (_, i) => i + 1) })
const part = (m, a, b) => ({ text: m.text.slice(a, b), from: m.from.slice(a, b), to: m.to.slice(a, b) })
const join = (one, glue, two) => {
  const at = one.to.at(-1) ?? two.from[0] ?? 0
  const between = Array(glue.length).fill(at)
  return { text: one.text + glue + two.text, from: [...one.from, ...between, ...two.from], to: [...one.to, ...between, ...two.to] }
}

/** The same as `replace`, but every new character keeps the place of what it stands for. */
function swap(m, find, write) {
  return swapHits(m, m.text.matchAll(find), write)
}

function swapHits(m, hits, write) {
  let text = ''
  const from = []
  const to = []
  let last = 0
  const keep = (end) => {
    text += m.text.slice(last, end)
    for (let i = last; i < end; i++) {
      from.push(m.from[i])
      to.push(m.to[i])
    }
  }
  for (const hit of hits) {
    const put = typeof write === 'string' ? write : write(...hit)
    if (put === hit[0]) continue
    const end = hit.index + hit[0].length
    keep(hit.index)
    text += put
    const same = put.length === hit[0].length
    for (let i = 0; i < put.length; i++) {
      from.push(m.from[same ? hit.index + i : hit.index])
      to.push(m.to[same ? hit.index + i : end - 1])
    }
    last = end
  }
  if (!last) return m
  keep(m.text.length)
  return { text, from, to }
}

const swapAll = (m, pairs) => pairs.reduce((now, [find, write]) => swap(now, find, write), m)
const countOf = (word) => String(COUNT_WORDS.indexOf(word.toLowerCase()) + 1)

/** "3½ miles", "5 1/2 miles", "six and a half miles", "10,000 m", "Week one": as plain numbers. */
const NUMBERS = [
  [/(?:½|(?<![\d/])1\/2)(?= ?-?marathon)/gi, () => 'half '],
  [/(\d{1,3})? ?([½¼¾⅓⅔⅛⅜⅝⅞])/g, (_, whole, part) => `${whole === undefined ? ' ' : ''}${Number(whole ?? 0) + FRACTIONS[part]}`],
  [COUNTED, countOf],
  [WEEK_WORD, (_, week, word) => `${week}${countOf(word)}`],
  [/(?<!\p{L})(\p{L}{3,9}) and a half(?!\p{L})/giu, (all, word) => (COUNT_WORDS.includes(word.toLowerCase()) ? `${countOf(word)} and a half` : all)],
  [AND_A_HALF, (_, whole) => `${whole}.5`],
  [WHOLE_AND, (all, whole, a, b) => (Number(a) < Number(b) ? String(Number(whole) + Math.round((a / b) * 1000) / 1000) : all)],
  [PART_ONLY, (all, a, b) => (Number(a) < Number(b) ? String(Math.round((a / b) * 1000) / 1000) : all)],
  [/(?<![\d,.])(\d{1,2}),(\d{3})(?= ?(?:m|met(?:re|er)s?)(?!\p{L}))/giu, (_, a, b) => `${a}${b}`],
]
// The words that place a run, in the languages plans are most often written in. Without them "Semaine 1" and
// "Semaine 2" would be one week. Only words that mean nothing else in an English plan.
const ABROAD = {
  'next week': 'nächste woche|semaine prochaine|próxima semana|settimana prossima|prossima settimana|volgende week|nästa vecka|næste uge|neste uke|ensi viikko',
  week: 'viikko|woche|semaine|semana|settimana|vecka|u[gk]e(?= ?\\d| ?[\\t|;])|tydzień|hafta|hapta|haftha|hafte|saptah|hét(?= ?\\d)|týden|týždeň|săptămâna|nädal|savaitė|nedelja|semaines|semanas|wochen|неделя|тиждень|हफ़?्ता|हफ़?्ते|सप्ताह|आठवडा|সপ্তাহ|வாரம்|వారం|ವಾರ',
  Monday: 'maanantai|montag|lundi|lunes|lunedì|maandag|måndag|mandag|segunda-feira|segunda(?= ?(?::|\\d))|poniedziałek|somvaar|somvar|somwar|सोमवार',
  Tuesday: 'tiistai|dienstag|mardi(?! gras)|martes|martedì|dinsdag|tisdag|tirsdag|terça(?:-feira)?|wtorek|mangalvaar|mangalvar|mangalwar|मंगलवार',
  Wednesday: 'keskiviikko|mittwoch|mercredi|miércoles|miercoles|mercoledì|woensdag|onsdag|quarta-feira|quarta(?= ?(?::|\\d))|środa|budhvaar|budhvar|budhwar|बुधवार',
  Thursday: 'torstai|donnerstag|jeudi|jueves|giovedì|donderdag|torsdag|quinta-feira|quinta(?= ?(?::|\\d))|czwartek|guruvaar|guruvar|guruwar|गुरुवार|गुरूवार',
  Friday: 'perjantai|freitag|vendredi|viernes|venerdì|vrijdag|fredag|sexta-feira|sexta(?= ?(?::|\\d))|piątek|shukravaar|shukravar|shukrawar|shukrvar|शुक्रवार',
  Saturday: 'lauantai|samstag|sonnabend|samedi|sábado|sabado|sabato|zaterdag|lördag|lørdag|sobota|shanivaar|shanivar|shaniwar|शनिवार',
  Sunday: 'sunnuntai|sonntag|dimanche|domingo|domenica|zondag|söndag|søndag|niedziela|ravivaar|ravivar|raviwar|itvaar|itwar|रविवार|इतवार',
  rest: 'ruhetag|ruhe|repos|descanso|riposo|rustdag|vila|vilodag|hvile|hviledag|wolne',
  'half marathon': 'halbmarathon|semi-?marathon|halve marathon|media marat[oó]n|mezza maratona',
}
const WORDS = Object.entries(ABROAD).map(([word, others]) => [new RegExp(`(?<!\\p{L})(?:${others})(?!\\p{L})`, 'giu'), () => word])
// "1. Woche" and "2nd week" at the start of a line are week 1 and week 2. "2 weeks to go" is not.
const NTH_WEEK = [/(?<![^\n]) ?(?:[#>-]+ )?(\d{1,2})(?:\.|st|nd|rd|th|ère|ere|ème|eme|e|a|ª) ?week(?= ?(?:[:.)(;|-]|\n|$))/giu, (_, n) => `week ${n}`]
// "Week II: ..." is week 2. "Week I run 5 km" is not week 1.
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI']
const ROMAN_WEEK = [new RegExp(`(?<!\\p{L})(week|wk) ([IVX]{1,6})(?= ?(?:[:.,;)(|\\t\\n-]|$)| ${DAY_WORD}(?!\\p{L}))`, 'giu'), (all, week, n) => (ROMAN.includes(n.toUpperCase()) ? `${week} ${ROMAN.indexOf(n.toUpperCase()) + 1}` : all)]
// "Thrusday", "Tuesady", "thrs": a day that is mistyped would put its run on the day before it.
const NEAR_DAYS = { thrs: 'Thursday', thrus: 'Thursday', teu: 'Tuesday', teus: 'Tuesday', tus: 'Tuesday', snu: 'Sunday', wensday: 'Wednesday', wendsday: 'Wednesday' }
const isNear = (word, day) => {
  let i = 0
  while (i < word.length && word[i] === day[i]) i++
  const [one, two] = [word.slice(i), day.slice(i)]
  return one.slice(1) === two || one === two.slice(1) || one.slice(1) === two.slice(1) || (one.length > 1 && one[0] === two[1] && one[1] === two[0] && one.slice(2) === two.slice(2))
}
const daysNear = (low) => DAY_NAMES.filter((day) => isNear(low, day.toLowerCase()))
// "Tursday" may be a Tuesday or a Thursday.
const isHalfDay = (word) => /^[mtwfs]\p{L}{2,5}day$/u.test(word) && DAY_WORDS[word] === undefined && daysNear(word).length > 1
const nearDay = (word) => {
  const low = word.toLowerCase()
  // "On Tuesdays I run 6 km"
  if (low.endsWith('days') && DAY_WORDS[low.slice(0, -1)] !== undefined) return word.slice(0, -1)
  if (DAY_WORDS[low] !== undefined) return word
  const near = low.length > 4 && !low.endsWith('s') ? daysNear(low) : []
  return NEAR_DAYS[low] ?? (near.length === 1 ? near[0] : word)
}
const MISTYPED = [[/(?<!\p{L})[mtwfs]\p{L}{2,9}(?!\p{L})/giu, nearDay], [/(?<![^\n]) ?(?:wekk|weeek|weke|wek) ?(?=\d)/gi, () => 'week ']]
// "moved to Wed": that day gets no run of its own from it, and the run is listed as changed.
const MOVED_TO = [new RegExp(`(?<!\\p{L})(moved|postponed|shifted|swapped|rescheduled) (?:to|with|for|from|until) (?:the )?${DAY_WORD}(?!\\p{L}|[ :]{0,2}\\d)`, 'giu'), (_, word) => word]
const SIGNS = [
  // "T-minus 3: ..."
  [/(?<![^\n])t ?-? ?minus (\d{1,2})(?: (?:weeks?|wks?))?(?= ?[:.)-])/gi, (_, n) => `T-${n} weeks`],
  // One character at a time, with its accents, so that each keeps its own place.
  [/[^\n]\p{M}+|[\u0080-\u{10ffff}]/gu, (one) => one.normalize('NFKC')],
  // "Tue6kmThu8km", as it comes out of a PDF.
  [/(?<=\d ?(?:kms?|k|miles?|mi))(?=(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))/g, ' '],
  // "6 km ✅ 6.3 km": planned, and then done.
  [/(?<=\d ?(?:kms?|k|mi|miles?)? ?)[\u2705\u2714\u2611]\ufe0f? ?(?=\d)/giu, ' did '],
  // A digit in a box is a number in a list: "1."
  [/\ufe0f?\u20e3/g, '.'],
  [/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]|\ufe0e|\ufe0f/g, ''],
  // The digits of Hindi, Bengali and others: "हफ्ता १" is week 1.
  [/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0be6-\u0bef\u0c66-\u0c6f\u0ce6-\u0cef]/g, (one) => String((one.charCodeAt(0) - (one < '\u06f0' ? 0x660 : one < '\u0966' ? 0x6f0 : 0x966)) % 128)],
  [/[\u2010-\u2015\u2212]/g, '-'],
  [/[\u2018\u2019\u2032]/g, "'"],
  [/\u00d7|\u2715|\u2716/g, 'x'],
  [/\p{Extended_Pictographic}/gu, ' '],
  [/[*_`~]/g, ' '],
  [/\r\n?/g, '\n'],
  [/[^\S\n\t]+/g, ' '],
]

/** What fits the limit, up to the end of its last whole line: "Sun 1" of "Sun 18 km" would be a run nobody wrote. */
function withinLimit(text) {
  if (text.length < MAX_CHARS) return text
  const kept = text.slice(0, MAX_CHARS)
  const end = Math.max(kept.lastIndexOf('\n'), 0) || kept.lastIndexOf(' ')
  return end > 0 ? kept.slice(0, end) : kept
}

// The mark of a footnote behind a number or a word: "7¹" is 7, never 71.
const RAISED = [/(?<=[\p{L}\d).½¼¾⅓⅔⅛⅜⅝⅞] ?)[¹²³⁴-⁹⁰]+(?![¹²³⁴-⁹⁰⁄/])/gu, '']
// "10 ¹/₂" is ten and a half.
const RAISED_PART = [/ ?([¹²³⁴-⁹])[⁄/]([₀-₉²³⁴-⁹])(?![\d₀-₉])/gu, (_, a, b) => ` ${a.normalize('NFKC')}/${b.normalize('NFKC')}`]
const STRUCK_TAG = [/<\/?(?:s|del|strike)>/gi, () => '~~']
// "~~18 km~~ 14 km": what is struck out gives way to what stands beside it. Alone it may be a run that is done, and stays.
// Only when one distance takes its place: in "~~18 km~~ 8 km 10 km" it may be a run that is done, before two more.
const ONE_MORE = String.raw`\d{1,3}(?:[.,]\d{1,2})?(?: ?(?:kms?|k|miles?|mi)(?!\p{L})|(?! ?(?:kms?|k|miles?|mi)(?!\p{L}))(?![\p{L}\d]))(?![.,]\d)(?! ?[,;+&/-]? ?(?:and |then )?(?:~~)?\d)`
const STRUCK = [new RegExp(`~~([^~\\n|\\t\\d]{0,40})\\d[^~\\n|\\t]{0,40}~~(?=[ >→:=(-]{0,5}(?:[\\p{L}]{1,12} ){0,2}${ONE_MORE})`, 'giu'), (_, before) => before]
// Where one distance stands before it, and no more than that one since the day or the week was named.
const STRUCK_AFTER = [/(?<=(?:^|[\n|\t:;,]|\p{L}(?<!\d ?(?:kms?|k|mi|miles?))) ?\d{1,3}(?:[.,]\d{1,2})? ?(?:kms?|k|mi|miles?)? ?)~~ ?\d[\d.,]{0,6} ?(?:kms?|k|mi|miles?)? ?~~(?! ?[,;+&]? ?\d)/giu, '']
const STRUCK_ALL = /(?:~~|<(?:s|del|strike)>)([^~<\n|\t]{0,90})(?:~~|<\/(?:s|del|strike)>)/gi

const ONE_DIST = '\\d{1,3}(?:[.,]\\d{1,2})? ?(?:kms?|k|miles?|mi)?'
const DIST_DAY = `${ONE_DIST} ${DAY_WORD}(?!\\p{L})`
// "Mon 5 km - 8 km Wed": two runs with their days outside, and no range.
const DAYS_OUTSIDE = [new RegExp(`(?<=(?<!\\p{L})${DAY_WORD}[ :]{1,2}${ONE_DIST}(?: ?[-,] ?${DIST_DAY}){0,5}) ?- ?(?=${DIST_DAY}(?: ?- ?${DIST_DAY}){0,5} ?(?:$|\\n|[,;.](?! ?${DAY_WORD}(?!\\p{L}))))`, 'giu'), '; ']
// "Mon 5 km - 8 km Wed, Fri 6 km": the Wednesday has a run before it and one after it, and nobody knows which is its own.
const DAY_BETWEEN = new RegExp(`^${DAY_WORD}[ :]{1,2}${ONE_DIST} ?- ?${DIST_DAY} ?[,;.-] ?${DAY_WORD}[ :]{1,2}\\d`, 'iu')
/** The text as we read it: one kind of space, one kind of dash, no pictures, never longer than the limits. */
const clean = (given) => swapAll(given, [[/[\u00a0\u2000-\u200a\u202f]/g, ' '], STRUCK_TAG, STRUCK, STRUCK_AFTER, RAISED_PART, RAISED, ...NUMBERS, ...SIGNS, ...WORDS, ...MISTYPED, MOVED_TO, NTH_WEEK, ROMAN_WEEK, DAYS_OUTSIDE])

// "Blok 1", "S1:", "Etapa 2 - 5 km" at the start of a line, and "1. Blok" alone on it.
const HEAD_MARK = '(?<=^|\\n)( ?(?:[-•·‣▪◦>#]+ |\\[[ x]?\\] ?)*)'
const HEAD_WORDS = "\\p{L}[\\p{L}\\p{M}'-]{0,19}(?: \\p{L}[\\p{L}\\p{M}'-]{0,19})?"
const COUNTED_HEAD = new RegExp(`${HEAD_MARK}(${HEAD_WORDS})( ?[#.-]? ?)(\\d{1,2})(?= ?(?:[:.)(|;,\\t-](?!\\d)|\\n|$)| \\d| ${DAY_WORD}(?!\\p{L}))`, 'giu')
const COUNTED_FIRST = new RegExp(`${HEAD_MARK}(\\d{1,2})((?:[.ºª]|st|nd|rd|th)? ?)(${HEAD_WORDS})(?= ?(?::|\\n|$))`, 'giu')
// Words for a group of runners in other languages.
const GROUP_ABROAD = set('niveau nivel livello nivå equipo squadra équipe equipe ryhmä variante opción opzione')
// "Run 1: Mon 5 km": here the number is no distance, though these words often stand before one.
const RUN_LIKE = set('run footing easy long jog')
const ONE_WEEK = /(?:^|\n)[^\p{L}\d\n]*(?:week|wk|w) ?#?\d/iu

/**
 * A word we do not know with 1, 2, 3 behind it, line after line, is a heading, and its number is never a distance. When the same
 * days come back under each of them, they are weeks ("Semn 1: Tue 5 km", "Semn 2: Tue 6 km"). Else only the number is taken out.
 */
function countedHeads(m) {
  const isKnown = (word) => KNOWN.has(word) || RUN_WORDS.has(word) || PLAN_WORDS.has(word) || BEFORE_BARE.has(word) || UNITS[word] !== undefined || METRES.has(word) || TIMES.has(word) || DAY_WORDS[word] !== undefined || TOTAL.has(word) || LAP.has(word) || PARTS.has(word) ||
    MOVES.has(word) || STILL.has(word) || REST.has(word) || SETS.has(word) || PART_OF.has(word) || ADDING.has(word) || /^(?:week|weeks|wk|w|did|ran|done|max|min|about|approx|around|only|just)$/.test(word)
  const found = new Map()
  const list = (form, at, words) => {
    for (const hit of m.text.matchAll(form)) {
      const key = hit[words].toLowerCase()
      // "S1", but not "s 1".
      const isOver = new RegExp(`^ ?: ?${DAY_WORD}(?!\\p{L})`, 'iu').test(m.text.slice(hit.index + hit[0].length, hit.index + hit[0].length + 14))
      if (!(isOver && RUN_LIKE.has(key)) && (key.length < 2 ? hit[3] || /[a-hkmw]/.test(key) : key.split(' ').some(isKnown))) continue
      const one = { key, text: hit[words], n: Number(hit[at]), from: hit.index + hit[1].length, to: hit.index + hit[0].length, isFirst: at === 2 }
      found.set(`${at}${key}`, [...(found.get(`${at}${key}`) ?? []), one])
    }
  }
  list(COUNTED_HEAD, 4, 2)
  list(COUNTED_FIRST, 2, 4)
  const edits = []
  const hasWeeks = ONE_WEEK.test(m.text)
  for (const heads of found.values()) {
    const isRow = heads.length > 1 && heads.every(({ n }, i) => !i || n === heads[i - 1].n + 1 || n === 1)
    // "Blok 3: Tue 5 km" once.
    const isOpen = new RegExp(`^ ?[:-] ?${DAY_WORD}(?!\\p{L})`, 'iu').test(m.text.slice(heads[0].to, heads[0].to + 20))
    if (!isRow && !isOpen) continue
    const days = heads.map(({ to }, i) => (m.text.slice(to, heads[i + 1]?.from).match(EACH_DAY) ?? []).map((day) => DAY_WORDS[day.toLowerCase()]))
    // With a day twice under one heading it may be a month.
    const isWeeks = isRow && !hasWeeks && days.every((one) => new Set(one).size === one.length) && days.some((one, i) => i && one.some((day) => days[i - 1].includes(day)))
    if (!isWeeks && !isOpen && heads[0].n !== 1) continue
    const [first] = heads
    const word = GROUP_ABROAD.has(first.key) ? 'group' : isWeeks ? 'week' : null
    for (const { from, to, n, text } of heads) edits.push({ from, to, put: word ? `${word} ${n}` : text.length < 2 ? '-' : text })
  }
  edits.sort((one, two) => one.from - two.from)
  // A heading may be found in both ways.
  const hits = edits.filter(({ from }, i) => !i || from >= edits[i - 1].to).map(({ from, to, put }) => Object.assign([m.text.slice(from, to), put], { index: from }))
  return swapHits(m, hits, (_, put) => put)
}

const NUMBER = /\d+/y
const LETTERS = /\p{L}+/uy
const DOUBTFUL = /[\doOlI]{2,4}(?= ?(?:kms?|k|mi|miles?)(?!\p{L}))|\d{1,2}[oO]{1,2}(?![\p{L}\d])/uy
const isDigit = (c) => c >= '0' && c <= '9'

/**
 * Numbers, words, clock times and single signs, in order. A comma is the decimal point in "8,5", and a separator in
 * "5,8,12": three numbers in a row with nothing but commas between them are a list. `a` and `b` are where each one
 * stands in its line.
 */
function tokens(text, base = 0, inCell = false) {
  const out = []
  let i = 0
  let listComma = -2
  while (i < text.length) {
    const c = text[i]
    DOUBTFUL.lastIndex = i
    const doubt = 'oOlI'.includes(c) || isDigit(c) ? (!i || !/[\p{L}\d.,]/u.test(text[i - 1]) ? DOUBTFUL.exec(text)?.[0] : null) : null
    if (doubt && /\d/.test(doubt) && /\D/.test(doubt)) {
      // "2O km", "l8 km"
      out.push({ t: 'num', v: 0, a: base + i, b: base + i + doubt.length, typo: true })
      i += doubt.length
    } else if (c === ' ') {
      i++
    } else if (c === '.' && isDigit(text[i + 1] ?? '') && (!i || text[i - 1] === ' ' || text[i - 1] === '(')) {
      // ".5 mile"
      NUMBER.lastIndex = i + 1
      const j = i + 1 + NUMBER.exec(text)[0].length
      out.push({ t: 'num', v: Number(text.slice(i, j)), a: base + i, b: base + j })
      i = j
    } else if (isDigit(c)) {
      NUMBER.lastIndex = i
      let j = i + NUMBER.exec(text)[0].length
      if (text[j] === ':' && isDigit(text[j + 1] ?? '')) {
        while (isDigit(text[j] ?? '') || (text[j] === ':' && isDigit(text[j + 1] ?? ''))) j++
        out.push({ t: 'time', a: base + i, b: base + j })
        i = j
        continue
      }
      const mark = text[j]
      let unsure = false
      let clock = false
      if ((mark === '.' || mark === ',') && isDigit(text[j + 1] ?? '')) {
        NUMBER.lastIndex = j + 1
        const k = j + 1 + NUMBER.exec(text)[0].length
        const inList = mark === ',' && (listComma === i - 1 || (/[,:]/.test(text[k] ?? '') && isDigit(text[k + 1] ?? '')) || k - j > 3)
        if (inList) listComma = j
        else {
          // "5,12" and "8,14" may be two runs with no space between them. In a cell, or as in "5,02" and "10,50", not.
          const [one, two] = [Number(text.slice(i, j)), Number(text.slice(j + 1, k))]
          unsure = !inCell && mark === ',' && k - j === 3 && text[j + 1] !== '0' && two > one && two <= 3 * one
          clock = !inCell && mark === '.' && one >= 5 && one <= 22 && /^[0-5]0$/.test(text.slice(j + 1, k))
          j = k
        }
      }
      out.push({ t: 'num', v: Number(text.slice(i, j).replace(',', '.')), a: base + i, b: base + j, unsure, clock })
      i = j
    } else {
      LETTERS.lastIndex = i
      const word = LETTERS.exec(text)
      if (word) {
        out.push({ t: 'word', w: word[0].toLowerCase(), cap: c !== c.toLowerCase(), a: base + i, b: base + i + word[0].length })
        i += word[0].length
      } else {
        out.push({ t: 'sep', c, a: base + i, b: base + i + 1 })
        i++
      }
    }
  }
  return out
}

const wordAt = (toks, k) => (toks[k]?.t === 'word' ? toks[k].w : null)
const sepAt = (toks, k) => (toks[k]?.t === 'sep' ? toks[k].c : null)
const isRace = (toks, k) => {
  const last = wordAt(toks, k - 1) === 'the' || sepAt(toks, k - 1) === '-' ? wordAt(toks, k - 2) : wordAt(toks, k - 1)
  const next = sepAt(toks, k + 1) === '-' ? wordAt(toks, k + 2) : wordAt(toks, k + 1)
  return wordAt(toks, k) === 'race' && !NO_RACE_NEXT.has(next) && !NO_RACE_LAST.has(last)
}

/** Whether the word at `k` is another sport. "run/walk", "walk breaks", "cross country" and "days in a row" are not. */
function isMove(toks, k) {
  const w = wordAt(toks, k)
  if (!w || !MOVES.has(w)) return false
  const near = (step) => wordAt(toks, sepAt(toks, k + step) || wordAt(toks, k + step) === 'and' ? k + 2 * step : k + step)
  if (w === 'cross') return near(1) !== 'country'
  if (w === 'row') return wordAt(toks, k - 1) !== 'a'
  return !((w === 'walk' || w === 'walked' || w === 'walking') && (RUNNING.has(near(-1)) || RUNNING.has(near(1)) || /^breaks?$/.test(wordAt(toks, k + 1))))
}

/** "run/walk" and "bike/run" are said in one breath. */
const isPairOfSports = (toks, k) => [k - 1, k + 1].every((i) => MOVES.has(wordAt(toks, i)) || RUNNING.has(wordAt(toks, i)))
const PIECE_SEPS = set('+ & , ; .')
const PIECE_WORDS = set('and then plus')
const ADDS = set('+ & and then plus')

/**
 * What is left of a day when the other sports are taken out: "5 km easy + swim 1 km" is a run of 5 km. Null when it
 * does not say that there is a run: "30 km, on the bike" is none, so a distance counts only when its own piece says
 * run or when the other sport is added to it.
 */
function runsOnly(toks) {
  if (!toks.some((_, k) => isMove(toks, k))) return toks
  const pieces = []
  let from = 0
  let depth = 0
  for (let k = 0; k <= toks.length; k++) {
    const c = sepAt(toks, k)
    if (c === '(') depth++
    if (c === ')') depth = Math.max(0, depth - 1)
    // "bike / after work 10 km" are two things. "bike 20 km / 12 mi" is one.
    const slash = c === '/' && toks[k + 1]?.t === 'word' && !isPairOfSports(toks, k)
    if (k < toks.length && (depth || !(slash || PIECE_SEPS.has(c) || PIECE_WORDS.has(wordAt(toks, k))))) continue
    // "5 km easy, then a ride": the comma before "then" ends no piece of its own.
    if (k === from && pieces.length) {
      const last = pieces.at(-1)
      last.adds ||= k < toks.length && ADDS.has(c ?? wordAt(toks, k))
      last.to = Math.min(k, toks.length - 1)
      from = k + 1
      continue
    }
    const at = Array.from({ length: k - from }, (_, i) => from + i)
    pieces.push({
      from,
      to: k,
      adds: k < toks.length && ADDS.has(c ?? wordAt(toks, k)),
      move: at.some((i) => isMove(toks, i)),
      number: at.some((i) => toks[i].t === 'num' || toks[i].t === 'time'),
      run: at.some((i) => RUNNING.has(wordAt(toks, i))),
    })
    from = k + 1
  }
  const first = pieces.findIndex((piece) => piece.move)
  const isRun = pieces.some((piece, i) => !piece.move && piece.number && (piece.run || (i < first && pieces.slice(i, first).every((one) => one.adds))))
  return isRun ? pieces.flatMap((piece) => (piece.move ? [] : toks.slice(piece.from, piece.to + 1))) : null
}

/** "easy", "long", "run" beside a distance. "4 runs", "Runs: 4", "recovery week" and "you will run" say nothing of one run. */
const isRunWord = (toks, k) => {
  const w = wordAt(toks, k)
  if (w === 'runs' && (toks[k - 1]?.t === 'num' || (sepAt(toks, k + 1) === ':' && toks[k + 2]?.t === 'num'))) return false
  return RUN_WORDS.has(w) && !A_WEEK.has(wordAt(toks, k + 1)) && !/^(?:you|will|we|i|to)$/.test(wordAt(toks, k - 1))
}

const YEAR = (v) => v >= 1990 && v <= 2099
const inKm = ({ dist, unit }) => (unit === 'mi' ? dist * KM_PER_MILE : dist)

/** "A group 14, B group 10", "Option 1: 8 km", "beginners 6 km": how many groups these words name. */
function groupsIn(toks) {
  const found = new Set()
  toks.forEach((tok, k) => {
    if (tok.t !== 'word') return
    if (LEVELS.has(tok.w)) {
      found.add(tok.w)
      // "(beginners 10 km)": then the run beside it is another group's.
      if (toks[k + 1]?.t === 'num') found.add('others')
    }
    // "Loop A", "Route B" are places.
    const isLetter = (at) => /^[a-d]$/.test(wordAt(toks, at)) && !OF_PLACE.has(wordAt(toks, at - 1))
    if (SETS.has(tok.w)) {
      // "Group 1: 8 km" and "Group 1 8 km", but not "group 8 km".
      if (isLetter(k + 1)) found.add(wordAt(toks, k + 1))
      else if (isLetter(k - 1)) found.add(wordAt(toks, k - 1))
      else if (toks[k + 1]?.t === 'num' && !UNITS[wordAt(toks, k + 2)]) found.add(toks[k + 1].v)
    }
    const next = sepAt(toks, k + 1) === ':' ? k + 2 : k + 1
    // "A 10 km / B 7 km", "10 km (A), 7 km (B)", "10/7 km (A/B)"
    if (isLetter(k) && ((tok.w !== 'a' || tok.cap) && toks[next]?.t === 'num' || (/[(/]/.test(sepAt(toks, k - 1) ?? '') && /[)/]/.test(sepAt(toks, k + 1) ?? '')) || (sepAt(toks, k + 1) === '/' && isLetter(k + 2)) || (sepAt(toks, k - 1) === '/' && isLetter(k - 2)))) found.add(tok.w)
  })
  // "2k w/u, 4 x 1k, 2k c/d": a cool-down.
  return found.size === 2 && found.has('c') && found.has('d') ? 0 : found.size
}

/**
 * Whether the distances of one day are for different people: each has a name of its own that is no kind of run ("Anna 12 km,
 * Ben 18 km", "10 km (half) / 16 km (full)"), or they stand before as many names ("12/16 km (HM/M)").
 */
function areNamed(toks, runs) {
  const isName = (k) => toks[k]?.t === 'word' && !KNOWN.has(toks[k].w) && !UNITS[toks[k].w]
  const before = new Set()
  const behind = new Set()
  for (const run of runs) {
    const from = toks.findIndex((tok) => tok.a === run.a)
    const k = sepAt(toks, from - 1) === ':' ? from - 2 : from - 1
    if (isName(k) && toks[k].cap) before.add(toks[k].w)
    const to = toks.findIndex((tok) => tok.a >= run.b)
    if (to > 0 && sepAt(toks, to) === '(' && isName(to + 1) && sepAt(toks, to + 2) === ')') behind.add(toks[to + 1].w)
  }
  if (runs.length > 1 && (before.size === runs.length || behind.size === runs.length)) return true
  const open = toks.findIndex((tok) => tok.c === '(')
  const shut = toks.findIndex((tok) => tok.c === ')')
  const inside = toks.slice(open + 1, shut)
  return runs.length > 1 && open > 0 && inside.length === 2 * runs.length - 1 && inside.every((tok, k) => (k % 2 ? tok.c === '/' : tok.t === 'word' && !TWICE.has(tok.w)))
}

/** What one day, or one piece of a week with no days, says: its runs, or why it has none. */
function readScope(given, kind, named) {
  // "1 8 km" may be 18 km that lost its middle.
  const isSplit = given[1]?.t === 'num' && given[0].t === 'num' && given[0].b - given[0].a === 1 && given[1].b - given[1].a === 1 && given[1].a === given[0].b + 1 && UNITS[given[2]?.w]
  if (isSplit || given.some((tok) => tok.typo)) return { runs: [], why: WHY.typo }
  const firstRun = given.findIndex((tok) => tok.t === 'num')
  // "18 km -> 15 km"
  const isArrow = (tok, k) => tok.t === 'sep' && (tok.c === '→' || (tok.c === '>' && '-='.includes(sepAt(given, k - 1) ?? '?'))) && given[k + 1]?.t === 'num' && given.slice(0, k).some((one) => one.t === 'num')
  // "Thu skip, was 9 km"
  const isNot = (tok, k) => tok.w === 'not' && k > firstRun && given[k + 1]?.t === 'num' && !TIMES.has(wordAt(given, k + 2))
  const isGone = given[firstRun - 1]?.w === 'was' || given.slice(0, Math.max(0, firstRun)).some((tok) => tok.w === 'skip' || MOVED.has(tok.w))
  if (firstRun >= 0 && (isGone || given.some(isArrow) || given.some(isNot))) return { runs: [], why: WHY.changed }
  if (given.some((tok) => tok.t === 'word' && isHalfDay(tok.w)) && firstRun >= 0) return { runs: [], why: WHY.day }
  const isChanged = (tok, k) => tok.t === 'word' && firstRun >= 0 && k > firstRun && (MOVED.has(tok.w) || (MENDED.has(tok.w) && given.slice(k).some((one) => one.t === 'num')))
  if (given.some(isChanged)) return { runs: [], why: WHY.changed }
  // "If missed, 6 km", and the distance of another run with none of its own: "same loop as 11 miles".
  const opens = given.findIndex((tok) => tok.t === 'word' && !BEFORE_IF.has(tok.w))
  // "Travelling, run if you can, 5 km max" too. The "om" of "om 9 uur" is an hour.
  const isIf = (tok, k) => IFS.has(tok.w) && !(tok.w === 'om' && given[k + 1]?.t !== 'word')
  // "If possible 14 km" is a run, but "run if you can, 5 km max" is only a limit.
  const isSoft = (k) => SOFT.has(wordAt(given, k + 1)) || SOFT.has(wordAt(given, k + 2)) || SOFT.has(wordAt(given, k + 3))
  const isLimit = given.some((tok, k) => tok.w === 'max' || tok.w === 'maximum' || (tok.w === 'most' && wordAt(given, k - 1) === 'at') || (tok.w === 'than' && wordAt(given, k - 2) === 'no'))
  if (firstRun >= 0 && given.slice(0, firstRun).some((tok, k) => isIf(tok, k) && (isSoft(k) ? isLimit : k === opens))) return { runs: [], why: WHY.remark }
  const toks = runsOnly(given)
  if (!toks) return { runs: [], why: WHY.notRun }
  let M = []
  const T = []
  const B = []
  // Distances that are parts of a run: "last 5 km".
  const inside = []
  let interval = false
  let time = false
  let still = false
  let parts = false
  let nested = false
  let race = false
  let rest = false
  let unclear = false
  let weekly = false
  let noTotal = false
  let nestedTop = 0
  let nestedSides = 0
  let wholeRuns = false
  let lasts = false
  let big = false
  // Kilometres in the repeats alone.
  let repeated = 0
  let chain = -1
  let twice = false
  let comma = false
  let words = 0
  let depth = 0
  let inner = false
  // Distances that say nothing about a run of this day.
  let aside = false
  let also = false
  let turned = false
  let doubled = false
  const word = (k) => wordAt(toks, k)
  const sep = (k) => sepAt(toks, k)
  const saysRun = toks.some((_, k) => isRunWord(toks, k))
  /** Whether the "total" at `k` stands behind its own distance: "9 km total", "9 km in total", "9 km of running in total". */
  const ofBefore = (k) => {
    const at = word(k - 1) === 'in' || word(k - 1) === 'as' ? k - 2 : k - 1
    return toks[at]?.t === 'num' || (Boolean(UNITS[word(at)]) && toks[at - 1]?.t === 'num')
  }
  /** 'week' for the distance of a whole week, 'total' for a total of whatever it stands with, or null. */
  const totalOf = (from, to) => {
    let k = sep(to) === '+' ? to + 1 : to
    if (IN_TOTAL.has(word(k)) && (TOTAL.has(word(k + 1)) || TOTAL_ABROAD.has(word(k + 1)))) k++
    if (word(k) === 'of' && word(k + 1) === 'running') k += 2
    if (word(k) === 'in' && word(k + 1) === 'all') return 'total'
    if (kind === 'day') {
      if (word(k) === 'all' && (word(k + 1) === 'together' || word(k + 1) === 'told' || (word(k + 1) === 'in' && toks[k + 2]?.t !== 'word' && toks[k + 2]?.t !== 'num'))) return 'whole'
      if (TOTAL_ABROAD.has(word(k)) && !(toks[k + 1]?.t === 'num' && UNITS[word(k + 2)])) return 'whole'
      if (TOTAL_ABROAD.has(word(from - 1)) || (sep(from - 1) === ':' && TOTAL_ABROAD.has(word(from - 2)))) return 'whole'
      // "5 km tempo, 9 km incl. warm up", "5 km tempo, 9 km with warm up and cool down"
      const part = sep(k + 1) === '.' ? k + 2 : k + 1
      if ((M.length || B.length) && /^(?:incl|inc|including|includes|inkl|with|w|mit)$/.test(word(k)) && (isPart(part) || (word(part) === 'the' && isPart(part + 1)))) return 'sure'
    }
    if (word(k) === 'p' && sep(k + 1) === '/' && word(k + 2) === 'w') return 'week'
    const named = (at) => A_WEEK.has(word(at)) && toks[at + 1]?.t !== 'num'
    const ofWeek = (at) => named(at) || (word(at) === 'the' && named(at + 1))
    if (PER_WEEK.has(word(k)) || named(k)) return 'week'
    if ((sep(k) === '/' || word(k) === 'per' || word(k) === 'a' || word(k) === 'for') && ofWeek(k + 1)) return 'week'
    // "30 km over 4 runs", "run 30 km this week"
    if (/^(?:over|across|in|on)$/.test(word(k)) && toks[k + 1]?.t === 'num' && /^(?:runs|days|sessions|outings)$/.test(word(k + 2))) return 'week'
    if (word(k) === 'this' && named(k + 1) && !toks.some((tok) => LONG.has(tok.w))) return 'week'
    // "5 km, total 10 km": the word belongs to what follows it.
    // "3 km easy (10 km total today)", "10 km race (15 km total with WU and CD)"
    if (kind === 'day' && TOTAL.has(word(k)) && (M.length || B.length) && (/^(?:today|tonight)$/.test(word(k + 1)) || (/^(?:incl|inc|including|with|w)$/.test(word(k + 1)) && isPart(k + 2) && toks.some((tok) => HARD.has(tok.w) || tok.w === 'race')))) return 'sure'
    if (TOTAL.has(word(k)) && !(kind === 'day' && toks[k + 1]?.t === 'num' && UNITS[word(k + 2)])) return named(k + 1) || (word(k + 1) === 'for' && ofWeek(k + 2)) ? 'week' : 'total'
    // "all in all 30 km"
    if (word(from - 1) === 'all' && word(from - 2) === 'in' && word(from - 3) === 'all') return 'total'
    // "8 km = 2 km + 4 km + 2 km": there the whole stands first.
    if (sep(from - 1) === '=') return M.length === 1 && M[0].to === from - 1 && toks.slice(to).some((tok, k, all) => tok.t === 'num' && UNITS[all[k + 1]?.w]) ? null : 'total'
    let week = false
    for (k = from - 1; k >= 0 && k > from - 8; k--) {
      const w = word(k)
      if (w && PER_WEEK.has(w)) return 'week'
      // "9 km total: 2 km easy, 5 km tempo": the word belongs to the 9.
      if (w && TOTAL.has(w) && sep(k + 1) && ofBefore(k)) break
      if (w && TOTAL.has(w)) return week || PER_WEEK.has(word(k - 1)) || A_WEEK.has(word(k - 1)) ? 'week' : 'total'
      if (w ? !JOINS.has(w) : !sep(k) || !':~=-.()'.includes(sep(k))) break
      week ||= A_WEEK.has(w)
    }
    // "Recovery week: 40 km" beside a week, and no word about a run.
    return week && kind === 'part' && !saysRun ? 'week' : null
  }
  // "10 km / 6 mi" and "10 km (6 mi)": one distance, said twice.
  const sameAs = (one, two) => one.unit !== two.unit && Math.abs(inKm(one) - inKm(two)) <= 0.05 * Math.max(inKm(one), inKm(two))
  // "25 mi (long run 9 mi)": the long run is named inside the brackets.
  const isLongAt = (from) => {
    let k = from - 1
    while (/^(?:run|of|is)$/.test(word(k)) || sep(k) === ':') k--
    return LONG.has(word(k)) && !MEDIUM.has(word(k - 1))
  }
  const isPart = (k) => PARTS.has(word(k)) || ((word(k) === 'w' || word(k) === 'c') && sep(k + 1) === '/' && /^[ud]$/.test(word(k + 2)))
  // "2 km warm up", "2 km easy warm up", "cool down: 2 km"
  const isSide = (from, to) => {
    const last = sep(from - 1) === ':' ? from - 2 : from - 1
    // "10 km as warm up 2 km, 7 km steady": the 10 km are all of it.
    if (word(to) === 'as' && isPart(to + 1) && toks.slice(to + 2, to + 5).find((tok) => tok.t !== 'word' || !/^(?:up|down)$/.test(tok.w))?.t === 'num') return false
    return isPart(to) || (/^(?:easy|jog|of|as)$/.test(word(to)) && isPart(to + 1)) || isPart(last) || (/^(?:up|down)$/.test(word(last)) && isPart(last - 1))
  }
  const add = (mention, from, to) => {
    const said = { ...mention, a: toks[from].a, b: toks[to - 1].b, line: toks[from].line }
    const last = M.at(-1)
    let joint = last && last.to === from - 1 ? (sep(from - 1) ?? word(from - 1)) : null
    // "14 km, or 10 km if tired", "14 km / 10 km if tired"
    if (last && ((OR.has(word(from - 1)) && (IFS.has(word(to)) || last.to === from - 1 || (last.to === from - 2 && sep(from - 2) === ','))) || (/^[,/]$/.test(sep(from - 1)) && IFS.has(word(to))))) joint = 'or'
    const total = totalOf(from, to)
    // "14 km - 16 km" is a range. "8 km, down to 6 km" is a run that is changed.
    if (!total && last && !inner && !nested && word(from - 1) === 'to' && last.to < from - 1) turned = true
    if (total === 'week') weekly = true
    else if (total) T.push({ ...said, to, side: false, isSoft: total === 'whole' || total === 'sure', isSure: total === 'sure', isSum: sep(from - 1) === '=', isWhole: sep(from - 1) !== '=' && !M.length && !B.length })
    else if (last && (joint === '/' || joint === '=' || joint === '(' || joint === 'or') && sameAs(last, said)) {
      const closes = joint === '(' && sep(to) === ')'
      last.b = closes ? toks[to].b : joint === '(' ? last.b : said.b
      last.to = to
    } else if ((joint === 'or' || ((joint === '-' || joint === 'to') && last.unit === said.unit && said.dist > last.dist && said.dist < 2 * last.dist)) && !inner && !nested) {
      const longer = inKm(said) > inKm(last) ? said : last
      M[M.length - 1] = { ...longer, a: last.a, b: said.b, to, note: joint === 'or' ? NOTE.choice : NOTE.range }
    } else if (last && (said.named || last.named) && Math.abs(inKm(said) - inKm(last)) <= 0.03 * inKm(last)) {
      // "21.1 km half marathon"
      last.race ||= said.race
    } else if (last && said.named && said.race && joint !== '/' && joint !== '+') {
      // "30 km, marathon rhythm": beside a distance the name only says what the run is for.
      inside.push(said)
    } else if (inner || nested) {
      if (isSide(from, to) && !inner && !/^incl|^inkl/.test(toks.find((tok) => tok.t === 'word' && NESTERS.has(tok.w))?.w)) nestedSides++
      inside.push({ ...said, isLong: isLongAt(from) || LONG.has(word(to)), alone: /^[([]$/.test(sep(from - 1)) && /^[)\]]$/.test(sep(to)) })
      if (!inner) nestedTop = Math.max(nestedTop, inKm(said))
    }
    // Inside brackets after a distance, or after "with": a part of the run that was named first.
    else M.push({ ...said, to, side: isSide(from, to) })
  }

  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]
    if (tok.t === 'sep') {
      if (tok.c === '(' || tok.c === '[') {
        if (depth === 0 && (M.length || B.length || word(i - 1) === 'x')) inner = true
        depth++
      } else if (tok.c === ')' || tok.c === ']') {
        depth = Math.max(0, depth - 1)
        if (!depth) inner = false
      }
    } else if (tok.t === 'time') {
      time = true
    } else if (tok.t === 'word') {
      const w = tok.w
      words++
      // "6 km (x2)"
      if (w === 'x' && sep(i - 1) === '(' && M.at(-1)?.to === i - 1 && toks[i + 1]?.t === 'num' && sep(i + 2) === ')') doubled = true
      const ran = DID.has(w) && (M.length || B.length) ? (sep(i + 1) === ':' ? i + 2 : i + 1) : 0
      if (ran && toks[ran]?.t === 'num' && !TIMES.has(word(ran + 1))) {
        // What was run is close to what was planned. Anything else may be the larger part of the day, and is not to be lost.
        const planned = Math.max(...(M.length ? M.map(inKm) : B.map((run) => run.dist)))
        const was = inKm({ dist: toks[ran].v, unit: M.length ? (UNITS[word(ran + 1)] ?? M[0].unit) : null })
        const more = toks.slice(ran + 1).some((one, k, all) => one.t === 'num' && UNITS[all[k + 1]?.w])
        if (LATER.has(word(i - 1)) || more || was > 1.3 * planned) return { runs: [], why: WHY.parts }
        break
      }
      if (REST.has(w)) rest = true
      else if (STILL.has(w)) still = true
      else if (isPart(i)) {
        parts ||= !nested && !inner
        if (!PARTS.has(w)) i += 2
      } else if ((NESTERS.has(w) || IFS.has(w)) && (M.length || B.length || lasts)) nested = true
      else if (TWICE.has(w)) {
        twice = true
        nested = false
      } else if (w === 'race') race ||= isRace(toks, i)
      else if (w === 'parkrun' && /^(?:is|are|was|starts|has|will|needs|costs|takes|opens)$/.test(word(i + 1)) && !toks.some((one) => one.t === 'num')) aside = true
      else if (w === 'parkrun') add({ dist: 5, unit: 'km', named: 'parkrun', note: NOTE.parkrun }, i, i + 1)
      else if (SHORT_NAMES[w] && named && kind === 'day' && !toks.some((tok) => tok.t === 'num') && (!toks[i + 1] || /^[)!.,(]$/.test(sep(i + 1)) || word(i + 1) === 'race') && (i ? toks[i - 1].t === 'word' && (toks[i - 1].cap || word(i - 1) === 'tmm') && !KNOWN.has(word(i - 1)) && !REST.has(word(i - 1)) : w !== 'full')) {
        add({ dist: w === 'half' ? 21.1 : 42.2, unit: 'km', named: SHORT_NAMES[w], race: true, isShort: word(i - 1) !== 'tmm' }, i, i + 1)
      } else if (w === 'marathon' || w === 'hm' || w === 'halfmarathon') {
        const start = w !== 'marathon' ? i : word(i - 1) === 'half' ? i - 1 : sep(i - 1) === '-' && word(i - 2) === 'half' ? i - 2 : i
        const half = w !== 'marathon' || start < i
        const next = word(i + 1) === 'race' ? word(i + 2) : word(i + 1)
        if (named && !AFTER_NAME.has(next) && !BEFORE_NAME.has(word(start - 1)) && sep(start - 1) !== '@') {
          add({ dist: half ? 21.1 : 42.2, unit: 'km', named: half ? 'half' : 'marathon', race: true }, start, i + 1)
        }
      }
    } else {
      let v = tok.v
      let j = i + 1
      let range = false
      let choice = false
      // "5-6-12" is a list, "5-6" a range.
      if (i > chain && sep(j) === '-' && toks[j + 1]?.t === 'num' && sep(j + 2) === '-' && toks[j + 3]?.t === 'num') {
        chain = j + 3
        while (sep(chain + 1) === '-' && toks[chain + 2]?.t === 'num') chain += 2
      }
      // "Session 3 - 6 km": the 3 is no distance.
      const isNumbered = sep(j) === '-' && toks[j].a > tok.b && BEFORE_BARE.has(word(i - 1)) && word(i - 1) !== 'km'
      if (i > chain && !isNumbered && (sep(j) === '-' || word(j) === 'to' || OR.has(word(j)) || (word(j) === 'and' && word(i - 1) === 'between')) && toks[j + 1]?.t === 'num') {
        choice = OR.has(word(j))
        v = Math.max(v, toks[j + 1].v)
        range = !choice
        j += 2
      }
      const isNumber = (k) => toks[k]?.t === 'num' || toks[k]?.t === 'time'
      if ((word(j) === 'x' && (isNumber(j + 1) || sep(j + 1) === '(')) || (word(j) === 'by' && isNumber(j + 1))) {
        interval = true
        const times = sep(j - 2) === '-' ? 0 : tok.v
        // "4 x 7 km" in a week are four runs, not repeats.
        let size = 0
        while ((word(j) === 'x' || word(j) === 'by') && isNumber(j + 1)) j += 2
        if (sep(j) === '-' && isNumber(j + 1)) j += 2
        if (UNITS[word(j)]) size = toks[j - 1]?.v ?? 0
        if (toks[j - 1]?.t === 'num') repeated += times * (size ? inKm({ dist: size, unit: UNITS[word(j)] }) : METRES.has(word(j)) ? toks[j - 1].v / 1000 : 0)
        if (UNITS[word(j)] || METRES.has(word(j)) || TIMES.has(word(j))) j++
        wholeRuns ||= size >= 5
        i = j - 1
        continue
      }
      const note = choice ? NOTE.choice : undefined
      const unitAt = (sep(j) === '-' || sep(j) === '+') && UNITS[word(j + 1)] ? j + 1 : j
      const next = word(unitAt + 1)
      // "2 km longer than last time", "2 km more", but not "14 km less if tired".
      const isMore = MORE.has(next) && (!toks[unitAt + 2] || /^(?:than|as)$/.test(word(unitAt + 2)))
      const likened = LIKENED.has(word(i - 1)) || (/^(?:the|our|your|my|die|der|den|les|los|as|i|de)$/.test(word(i - 1)) && LIKENED.has(word(i - 2)))
      // "Parking 2 km away", but not "14 km away from traffic".
      const isAway = next === 'away' && (M.length || word(unitAt + 2) !== 'from')
      // "+ 2 km on last week", but not "8 km easy + 4 km on hills".
      const isCompared = (k) => /^(?:vs|than)$/.test(word(k)) || (/^(?:from|on|over)$/.test(word(k)) && [1, 2, 3].some((more) => /^(?:last|previous|weeks?|months?|time|usual)$/.test(word(k + more))))
      // "Sun +2 km" and "Sun 14 km, +2 km": a sign at the number, and no run right before it. "5 km +2 km" are two.
      const isPlus = !inner && ((sep(i - 1) === '+' && toks[i - 1].b === tok.a && !/^[\p{L}\d)]$/u.test(toks[i - 2]?.t === 'sep' ? toks[i - 2].c : toks[i - 2] ? 'x' : '')) || (i === 1 && word(0) === 'plus'))
      if (isPlus && !METRES.has(word(j)) && !TIMES.has(word(j)) && sep(j) !== '%') {
        aside = true
        also = also || !/^(?:from|than|on|vs|over|compared|since)$/.test(word(unitAt + 1))
        i = UNITS[word(unitAt)] ? unitAt : j - 1
        continue
      }
      if (UNITS[word(unitAt)] && (likened || isMore || isAway || ADDING.has(word(i - 1)) || (word(i - 1) === 'by' && word(i - 2) !== 'followed') || ((sep(i - 1) === '+' || /^(?:up|down)$/.test(word(i - 1))) && isCompared(unitAt + 1)) || (next === 'so' && word(unitAt + 2) === 'far') || (word(i - 1) === 'was' && /^(?:last|previous)$/.test(next)) || (word(i - 1) === 'week' && word(i - 2) === 'next' && M.length))) {
        aside = true
        // "6 km, add 2 km if it feels good" is listed.
        also ||= ADDING.has(word(i - 1))
        i = unitAt
        continue
      }
      if (likened) {
        aside ||= !BEFORE_BARE.has(word(i - 1))
        i = j - 1
        continue
      }
      // "Make it 11 miles": a second thought about a run that has its distance.
      if ((M.length || B.length) && word(i - 1) === 'it' && word(i - 2) === 'make') {
        also = true
        i = UNITS[word(unitAt)] ? unitAt : j - 1
        continue
      }
      // "a 10-mile run", "40+ km"
      if ((sep(j) === '-' || sep(j) === '+') && UNITS[word(j + 1)]) j++
      const w = word(j)
      const at = word(i - 1) === 'at' || sep(i - 1) === '@'
      // "6 reps of 1 km", "1 km x 6"
      const again = (word(i - 1) === 'of' && (REPEATS.has(word(i - 2)) || /^(?:sets?|times)$/.test(word(i - 2)))) || word(i - 1) === 'x' ||
        REPEATS.has(word(j + 1)) || (EACH.has(word(j + 1)) && word(j + 2) !== 'side' && (word(j + 2) === 'way' || toks.some((one, k) => (one.t === 'num' && k < i) || LAP.has(one.w)))) || ((sep(j + 1) === '/' || /^(?:per|a)$/.test(word(j + 1))) && LAP.has(word(j + 2))) || (/^intervals?$/.test(word(j + 1)) && v < 3) || (word(j + 1) === 'x' && isNumber(j + 2))
      if (w && UNITS[w]) {
        // "16 km pace 6:00" is a run, and then its pace.
        const timed = !at && (toks[j + 2]?.t === 'time' || (sep(j + 2) === ':' && toks[j + 3]?.t === 'time'))
        // "4 mi pace" alone in the cell of a day is a run at race pace. "10 mile pace" may be the pace of a race.
        const isPaceRun = kind === 'day' && !i && toks.length === j + 2 && UNITS[w] === 'mi' && v !== 10
        const isPace = (PACE.has(word(j + 1)) && !timed && !isPaceRun) || (PACE_IF_AT.has(word(j + 1)) && at) || (sep(j + 1) === '/' && /^(?:h|hr|hour)$/.test(word(j + 2)))
        const mention = { dist: v, unit: UNITS[w], range, note }
        const beside = word(i - 1) === 'and' && inside.at(-1)?.end === i - 1
        if (isPace || (PLAN_WORDS.has(word(j + 1)) && !timed) || /^shoes?$/.test(word(i - 1))) words++
        else if (again) interval = true
        // "gel at 6 km and 12 km", "5 x 1 km @ 5k": a place on the way or a pace, once there is a run it belongs to.
        else if ((M.length || interval || (at && B.length)) && (at || (PART_OF.has(word(i - 1)) && !(word(i - 1) === 'for' && totalOf(i, j + 1))) || (word(i - 1) === 'the' && PART_OF.has(word(i - 2))) || (M.length && THESE.has(word(i - 1)) && !/^(?:and|then|plus)$/.test(word(i - 2)) && sep(i - 2) !== '+') || (M.length && word(j + 1) === 'of' && /^(?:it|that|this|them|those|which)$/.test(word(j + 2))) || beside)) {
          inside.push({ ...mention, end: j + 1 })
          // "shoes at 412 km" says nothing about the run.
          if (!inner && M.length && !(at && v >= 100)) nestedTop = Math.max(nestedTop, inKm(mention))
        }
        else if (NO_TOTAL.has(word(i - 1))) noTotal = true
        else {
          comma ||= Boolean(tok.unsure)
          add(mention, i, j + 1)
        }
        i = j
      } else if (w && METRES.has(w)) {
        const climbed = CLIMB.has(word(j + 1)) || CLIMB.has(word(i - 1)) || (word(j + 1) === 'of' && CLIMB.has(word(j + 2))) || (sep(i - 1) === ':' && CLIMB.has(word(i - 2))) ||
          (word(j + 1) === 'd' && (sep(j + 2) === '+' || sep(j + 2) === '-')) || (sep(i - 1) === '+' && toks[i - 1].b === tok.a && toks[i - 2]?.b !== toks[i - 1].a)
        if (climbed) words++
        else if (again) interval = true
        else if (v >= 1000 && M.length) inside.push({ dist: v / 1000, unit: 'km' })
        else if (v >= 1000) add({ dist: v / 1000, unit: 'km', range, note }, i, j + 1)
        else if (v <= 100) unclear = true
        else interval = true
        i = j
      } else if ((w && TIMES.has(w)) || sep(j) === "'" || sep(j) === '"' || (sep(j) === '/' && UNITS[word(j + 1)])) {
        // "45 min", "45'", and the pace "5.30/km"
        time = true
        lasts ||= Boolean(w)
        // The minutes of "1h30" and "1 h 30".
        i = w === 'h' && toks[j + 1]?.t === 'num' && (toks[j + 1].a === toks[j].b || (toks[j + 1].v >= 10 && toks[j + 1].v < 60 && !UNITS[word(j + 2)] && !METRES.has(word(j + 2)))) ? j + 1 : j
      } else {
        // "20 + 15 km", "20/15 km": the unit at the end of a list is that of every number in it.
        let end = j
        while (end < j + 14 && (/^[/+,&>]$/.test(sep(end) ?? '') || word(end) === 'and') && toks[end + 1]?.t === 'num') end += 2
        const unit = end > j && end < j + 14 ? UNITS[word(end)] : undefined
        const total = totalOf(i, j)
        const known = sep(j) !== '%' && sep(i - 1) !== '<' && (sep(i - 1) !== '>' || toks[i - 2]?.t === 'num' || /^[=-]$/.test(sep(i - 2))) && !(AFTER_BARE.has(w) && !(ORDINAL.has(w) && toks[j].a !== tok.b)) && !(BEFORE_BARE.has(word(i - 1)) && !(i === 1 && kind === 'day' && word(0) === 'km')) && !(sep(i - 1) === ':' && COUNTED_BY.has(word(i - 2))) && sep(i - 1) !== '@' && sep(i - 1) !== '#' && !YEAR(v) && !(word(i - 1) === 'of' && toks[i - 2]?.t === 'num')
        // No run is written as a bare 100 or more: that is a heart rate, a cadence or metres.
        big ||= known && v >= 100
        // "easy with Tom 18.30" is half past six. "easy 18.3" is a distance.
        const clock = tok.clock && i > 0 && toks[i - 1].t === 'word' && !RUN_WORDS.has(word(i - 1)) && !JOINS.has(word(i - 1))
        if (total === 'week') weekly = true
        else if (clock && known && !total) time = true
        else if (total && known && v < 100 && !M.length) T.push({ dist: v, unit: null, isSoft: total === 'whole', isWhole: !B.length, a: tok.a, b: toks[j - 1].b, line: tok.line })
        else if (again) interval = true
        else if (NO_TOTAL.has(word(i - 1)) && !B.length) noTotal = true
        // "35 km (long run 14)": without its unit it is the long run as well.
        else if (known && inner && M.length && isLongAt(i)) inside.push({ dist: v, unit: M[0].unit, isLong: true, a: tok.a, b: toks[j - 1].b, line: tok.line })
        else if (known && nested && !inner && B.length && v > Math.max(...B.map((run) => run.dist))) noTotal = true
        else if (known && v < 100 && !total && unit && (!word(i - 1) || RUN_WORDS.has(word(i - 1))) && (kind === 'day' || sep(end - 2) === '>')) {
          comma ||= Boolean(tok.unsure)
          add({ dist: v, unit, range, note }, i, j)
        } else if (known && v < 100 && !total && !inner && !nested && !(PART_OF.has(word(i - 1)) && (B.length || !AFTER_RUN.has(word(i - 1))))) {
          comma ||= Boolean(tok.unsure)
          // Not a date, a price or the number of a day.
          const lone = sep(i - 1) !== '/' && sep(j) !== '/' && sep(j) !== ':' && !/^[$€£]$/.test(sep(i - 1))
          B.push({ dist: v, unit: null, range, note, lone, a: tok.a, b: toks[j - 1].b, line: tok.line })
        }
        i = j - 1
      }
    }
  }

  const skip = (why) => ({ runs: [], why: WHY[why] })
  const inBrackets = kind === 'part' && M.length === 1 && !M[0].named && nestedTop <= inKm(M[0]) ? inside.find((run) => run.isLong && inKm(run) < inKm(M[0])) : null
  if (inBrackets) M = [inBrackets]
  // "W rest, S 14k": what looked like "with" was not. A part is never longer than its run.
  else if (nestedTop > 1.02 * Math.max(0, ...M.map(inKm))) return M.length ? skip('parts') : skip(time ? 'time' : 'none')
  const isLong = toks.some((tok, k) => tok.t === 'word' && LONG.has(tok.w) && word(k + 1) !== 'runs' && !MEDIUM.has(word(k - 1)) && !(sep(k - 1) === '-' && MEDIUM.has(word(k - 2))))
  const plain = !saysRun && !toks.some((tok) => tok.t === 'word' && TWICE.has(tok.w))
  const give = (runs, notes = [], total = false, rival = null) => {
    if (comma) return skip('comma')
    const doubt = kind === 'day' && !total && !rival ? doubtOf(toks, runs, { interval, repeated, twice, race: race || runs.some((run) => run.race) }) : null
    if (doubt) return skip(doubt)
    if (runs.some((run) => !(run.dist >= 0.1 && run.dist <= 500))) return skip('size')
    const longest = runs.reduce((best, run) => (run.dist > best.dist ? run : best), runs[0])
    return {
      runs: runs.map((run) => ({
        dist: run.dist,
        unit: run.unit,
        span: [run.a, run.b],
        ...(run.line ? { line: run.line } : {}),
        named: run.named ?? null,
        ...(run.isShort ? { short: true } : {}),
        race: Boolean(run.race) || (race && run === longest),
        plain,
        side: Boolean(run.side),
        long: isLong,
        ...(!run.race && !race && toks.some((tok) => TRAINING.has(tok.w)) ? { training: true } : {}),
        total,
        ...(rival ? { rival } : {}),
        notes: [...(run.range ? [NOTE.range] : []), ...(run.note ? [run.note] : []), ...notes],
      })),
      why: null,
      also,
    }
  }
  // "Week 1: 40 km (14 km)": the week and its longest run, most likely, but nothing says so.
  if (kind === 'part' && M.length === 1 && !M[0].named && plain && !isLong && inside.some((run) => run.alone && inKm(run) < inKm(M[0]))) return skip('looseTotal')
  // "London Marathon 25/4": the day of the race, not two runs.
  if (!M.length && B.length === 2 && kind !== 'day' && toks.some((tok) => tok.t === 'word' && EVENT.test(tok.w)) && toks.some((tok, k) => tok.a === B[0].a && sep(k + 1) === '/' && toks[k + 2]?.a === B[1].a)) return skip('none')
  // "Week 1: 40/14 km" the same.
  if (kind === 'part' && B.length && M.length + B.length === 2 && B[0].dist > 1.5 * (M[0] ?? B[1]).dist && toks.some((tok, k) => tok.a === B[0].a && sep(k + 1) === '/' && toks[k + 2]?.a === (M[0] ?? B[1]).a)) return skip('looseTotal')
  if (still && !M.length) return skip('notRun')
  if (turned) return skip('changed')
  if (aside && !M.length && !B.length) return skip('remark')
  // Two distances and a name for each, or one and a word for a group: nobody knows which of them is theirs.
  const isOpen = M.length + B.length > 1 || (M[0] ?? B[0])?.range
  const groups = groupsIn(toks)
  if (M.length + B.length > 1 && toks.some((tok) => OFFERS.has(tok.w))) return skip('choices')
  if ((groups > 1 && M.length + B.length + T.length + inside.length > 1) || (isOpen && ((groups && (M.length > 1 || !M.length || M[0].range)) || (M[0]?.range && toks.some((tok) => SETS.has(tok.w)))))) return skip('choices')
  if (kind === 'day' && !twice && M.length + B.length < 9 && areNamed(toks, M.length ? M : B)) return skip('choices')
  // "4 km out, 4 km back", "5 km twice"
  const said = (run, form) => run.to && form.test(word(run.to))
  if (M.length > 1 && M.some((run) => said(run, /^(?:out|there)$/)) && M.some((run) => said(run, /^(?:back|home)$/))) return skip('parts')
  if (M.length === 1 && said(M[0], /^out$/) && word(M[0].to + 2) === 'back' && inside.some((run) => inKm(run) > 1.5 * inKm(M[0]))) return skip('parts')
  if (doubled) return skip('interval')
  // "14 km twice round the lake" says where, not how often.
  if (M.length === 1 && toks.some((tok, k) => TWO_TIMES.has(tok.w) && !/^(?:round|around|along|up|over|through|past|um|durch)$/.test(word(k + 1))) && !toks.slice(...[M[0].to, toks.findIndex((tok) => TWO_TIMES.has(tok.w))].sort((a, b) => a - b)).some((tok) => tok.t === 'sep')) return skip('interval')
  // No day has this many runs. It is some other list of numbers.
  if (M.length + B.length > 40) return skip('parts')
  if (T.length && wholeRuns && kind === 'part') return skip('weekTotal')
  // "9 km insgesamt" alone on its day is the run. So is "5 km tempo, 9 km all in", but there the 5 km must not be taken for it.
  if (T.length && T.every((run) => run.isSoft) && !M.length && !B.length) (T[0].unit ? M : B).push(...T.splice(0))
  const isHard = toks.some((tok) => tok.t === 'word' && tok.w !== 'steady' && HARD.has(tok.w))
  // Another total beside one distance: "5 km threshold, total 7 km". Which of the two is the day only its week can tell.
  const only = M[0] ?? B[0]
  // "Relay: each runner does 6 km, team total 24 km"
  const isShared = toks.some((tok, k) => tok.t === 'word' && (/^(?:relay|relays|runner|leg|legs|staffel|relais|relevos|estafette)$/.test(tok.w) || (tok.w === 'team' && TOTAL.has(word(k + 1)))))
  const rival = kind === 'day' && !isShared && !weekly && !rest && T.length === 1 && M.length + B.length === 1 && !only.named && inKm({ ...T[0], unit: T[0].unit ?? only.unit }) > 1.02 * inKm(only)
    ? { dist: T[0].dist, unit: T[0].unit ?? only.unit, span: [T[0].a, T[0].b], ...(T[0].line ? { line: T[0].line } : {}), isSure: Boolean(T[0].isSure), isWeekly: toks.some((tok) => /^(?:volume|mileage|vol)$/.test(tok.w)), isFirst: T[0].a < only.a, isHard: isHard || Boolean(only.side) }
    : null
  // "9 km total: 2 km easy, 5 km tempo": a total that stands before its parts is that of the day, whatever they come to.
  const opened = toks.findIndex((tok, k) => TOTAL.has(tok.w) && ofBefore(k))
  const isOpened = T.length && T[0].isWhole && ((opened >= 0 && toks[opened].a > T[0].a) || (TOTAL.has(word(0)) && /^[:(]$/.test(toks.find((tok) => tok.a >= T[0].b && tok.t !== 'word')?.c)))
  if (kind === 'day' && !weekly && !rest && isOpened && M.every((run) => run.a > T[0].a && inKm(run) <= inKm({ ...T[0], unit: T[0].unit ?? run.unit }))) return give([T[0]], [NOTE.total], true)
  // "3 loops = 12 km", "3 loops of 4 km, 12 km total": the day's own sum. "3 loops, 12 km" the same, most likely.
  const lap = toks.find((tok, k) => LAP.has(wordAt(toks, k + 1)) && tok.t === 'num' && tok.v > 1)
  // "3 laps of 4 km", "two laps of the 2 km park circuit", "3 times the 4 km loop", "4 km loop x 3"
  const isTold = !repeated && toks.filter((tok) => tok.t === 'num').length === 2 && LAP.has(word(toks.findIndex((tok) => tok.w === 'x') - 1))
  const round = kind === 'day' && !weekly && !rest && !aside && !time && !parts && (!interval || isTold) && B.length < 2 && !T.length && M.length && M.length + inside.length < 3 ? roundsOf(toks, [...M, ...inside]) : null
  if (round === 'unclear') return skip('interval')
  if (round) return give([round], [NOTE.total], true)
  if (kind === 'day' && !weekly && !rest && T.length === 1 && M.length + B.length < 2 && (lap || (T[0].isSum && !M.length && !B.length)) && !(M[0] && inKm(M[0]) > inKm({ ...T[0], unit: T[0].unit ?? M[0].unit }))) return give([T[0]], [NOTE.total], true)
  const lapped = lap && !T.length && M.length === 1 && M[0].a > lap.a && !M[0].named && !/^[([]$/.test(sep(toks.findIndex((tok) => tok.a === M[0].a) - 1))
  // "2 loops of 6 km", "2 loops, 6 km loop"
  if (lapped && (LAP.has(word(M[0].to)) || word(toks.findIndex((tok) => tok.a === M[0].a) - 1) === 'of')) return skip('interval')
  if (T.length && (interval || parts || (kind === 'day' && M.length !== 1 && (M.length || B.length !== 1)))) return give([T[0]], [NOTE.total], true)
  if ((T.length || weekly) && !M.length && !B.length) return skip('weekTotal')
  // "2 km warm up, 6 x 800 m": the distance that is written is only the warm-up.
  if (M.length && M.every((run) => run.side) && (interval || time)) return skip('parts')
  const notes = lapped ? [NOTE.laps] : []
  // Bare numbers are read the same way: "2 up, 5 tempo, 2 down".
  if (!M.length && kind === 'day' && !twice && B.length > 2) {
    if (B[0].dist < 0.98 * B.slice(1).reduce((sum, run) => sum + run.dist, 0)) return skip('parts')
    B.length = 1
    notes.push(NOTE.parts)
  }
  // "2 km warm up, 5 km tempo, 2 km cool down": a sum would be a guess, as a line may hold the whole and its parts, or the week.
  if (M.length > 1 && parts && kind === 'day' && M[0].side) return skip('parts')
  // "5 km tempo with 2 km warm up and 2 km cool down"
  if (kind === 'day' && M.length === 1 && !T.length && nestedSides) notes.push(NOTE.parts)
  // "10 km tempo: 2 km warm up"
  if (kind === 'day' && M.length === 2 && !inside.length && !M[0].side && M[1].side && inKm(M[0]) >= inKm(M[1]) && toks.slice(M[0].to).find((tok) => tok.t === 'num' || tok.c === ':')?.c === ':') {
    return give([M[0]], [...notes, NOTE.parts], true)
  }
  if (kind === 'day' && !twice && M.length > 1 && M.length + inside.length > 2) {
    // "18 km: 10 km easy, 8 km steady" is one run. Three distances with none that holds the others are its parts.
    const others = [...M.slice(1), ...inside].reduce((sum, run) => sum + inKm(run), 0)
    if (inKm(M[0]) >= 0.98 * others) {
      M = [M[0]]
      notes.push(NOTE.parts)
    } else if (M.length > 2) return skip('parts')
  }
  if (M.length) {
    // "14 easy + 5 km steady": the longer one has no unit, and it is not to be lost without a word.
    if (kind === 'day' && !M[0].named && B.some((run) => run.lone && run.a < M[0].a && run.dist > Math.max(...M.map((one) => one.dist)))) return skip('parts')
    // "16 km, 230 km in these shoes": nobody runs both on one day.
    if (M.length > 1 && M.some((run) => run.dist >= 100) && M.some((run) => run.dist < 100)) return skip('parts')
    if (M.length > 1 && parts) return skip('parts')
    if (M.length > 1 && interval) return skip('interval')
    // "3 km easy, 5 x 1000 m": the repeats are longer than what is written, so that is not the whole run.
    if (interval && M.length === 1 && repeated > inKm(M[0])) return skip('interval')
    if (parts && time) notes.push(NOTE.timed)
    return give(M, [...notes, ...(interval ? [NOTE.repeats] : []), ...(M.length > 1 && kind === 'day' ? [NOTE.several] : [])], false, rival)
  }
  if (unclear) return skip('metres')
  if (noTotal) return kind === 'day' ? skip('parts') : skip('none')
  // "8 w/ 5 x 600 @ 5K": the repeats are inside the 8.
  const isTimed = time || toks.some((tok, k) => tok.t === 'time' || TIMES.has(tok.w) || sep(k) === "'" || sep(k) === '"')
  if (interval && nested && !isTimed && (repeated ? repeated <= 1.7 * B[0]?.dist : toks.some((tok) => tok.c === '@' || tok.w === 'at')) && !parts && !comma && kind === 'day' && B.length === 1 && B[0].a === toks[0].a && /^(?:w|with|incl|inc|including)$/.test(word(1)) && B[0].dist >= 3) return give(B, [NOTE.repeats])
  if (interval) return skip('interval')
  if (time) return skip('time')
  if (B.length) return parts ? skip('parts') : give(B, B.length > 1 && kind === 'day' ? [NOTE.several] : notes, false, rival)
  if (rest) return { runs: [], why: null, rest: true }
  if (big) return skip('size')
  return words ? skip('none') : { runs: [], why: null, empty: true }
}

const DRIVEN = set('drive driving flight ride')
const JOINED = set('plus then into und dann puis luego poi sedan')
const INCLUDED = /^(?:incl|inc|including|includes|included|inkl|inklusive)$/
/**
 * Why the distances that were found on a day may not be all of it, or null. It only ever takes a distance away: a part of a
 * run that is read as the run makes the plan look easier than it is.
 */
function doubtOf(toks, runs, { interval, repeated, twice, race }) {
  const word = (k) => wordAt(toks, k)
  const sep = (k) => sepAt(toks, k)
  const isPart = (k) => PARTS.has(word(k)) || (/^[wc]$/.test(word(k)) && sep(k + 1) === '/' && /^[ud]$/.test(word(k + 2)))
  const isDist = (k) => toks[k]?.t === 'num' && Boolean(UNITS[word(k + 1)])
  const [run] = runs
  const from = toks.findIndex((tok) => tok.a === run.a)
  const to = toks.findIndex((tok) => tok.a >= run.b)
  const rest = to < 0 ? [] : toks.slice(to)
  const isHard = toks.some((tok, k) => tok.t === 'word' && (HARD.has(tok.w) || tok.w === 'race' || (tok.w === 'at' && toks[k + 1]?.t === 'time') || (tok.w === 'marathon' && PACE.has(word(k + 1)))))
  const isPlus = (k) => sep(k) === '+' || JOINED.has(word(k))
  // "300 km drive", "drive to Pune, 150 km"
  if (runs.length === 1 && ((to > 0 && DRIVEN.has(word(to)) && sep(to + 1) !== '-') || (run.dist >= 60 && toks.some((tok) => DRIVEN.has(tok.w))))) return 'notRun'
  // "6 km tempo after 20 min jog"
  if (toks.some((tok, k) => /^(?:after|before)$/.test(tok.w) && (toks[k + 1]?.t === 'num' || toks[k + 1]?.t === 'time') && TIMES.has(word(k + 2)) && /^(?:jog|easy|warm|running|run)$/.test(word(k + 3)))) return 'parts'
  // "Cut down to 20 km"
  if (word(from - 1) === 'to' && word(from - 2) === 'down') return 'changed'
  // "80% of last week's 20 km"
  if (toks.some((tok, k) => k < from && tok.c === '%' && word(k + 1) === 'of')) return 'remark'
  // "5 rounds of the lake, each round 2.2 km"
  if (LAP.has(word(sep(from - 1) ? from - 2 : from - 1)) && /^(?:each|every|per|one)$/.test(word(sep(from - 1) ? from - 3 : from - 2))) return 'interval'
  // "2 km @ 5:30/km x 3"
  const times = toks.findIndex((tok, k) => k >= to && to > 0 && tok.w === 'x' && toks[k + 1]?.t === 'num')
  if (times > 0 && !isDist(times + 1) && toks.slice(to, times).some((tok) => tok.t === 'time') && toks.slice(to, times).every((tok) => tok.t === 'time' || /^[@/]$/.test(tok.c) || tok.w === 'at' || PACE.has(tok.w) || UNITS[tok.w])) return 'interval'
  // "400 m, 800 m, 1200 m, 800 m"
  if (interval && toks.some((tok) => tok.a === run.a) && METRES.has(word(from + 1))) return 'interval'
  // "2 mi + 4 x (1 mi, 1 min rest) + 2 mi", "3 km easy + 4 x 600 m". Strides after a run are too short to matter.
  if (interval && toks.some((tok, k) => tok.w === 'x' && isPlus(k - 2) && toks[k - 1]?.t === 'num' && (sep(k + 1) === '(' ? toks.slice(k).some((_, more) => isDist(k + more)) : repeated > 0.15 * inKm(run)))) return 'interval'
  // "First 3 km easy, next 5 km steady", and "16 km easy, then 8 km at marathon pace"
  if (runs.length > 1 && !twice) {
    if (/^(?:first|next|last)$/.test(word(from - 1))) return 'parts'
    const second = toks.findIndex((tok) => tok.a === runs[1].a)
    // "18/20 km" is one run or the other, and nobody knows which.
    if (runs.length === 2 && sep(from + 1) === '/' && second === from + 2 && run.dist < runs[1].dist && runs[1].dist <= 1.5 * run.dist) return 'choices'
    // "16 km easy, 6 km at pace", "6 km tempo followed by 2 km jog". Not "5 km + 8 km", nor a run on a hill.
    if (isHard && !toks.some((tok) => CLIMB.has(tok.w) || /^hill/.test(tok.w))) return 'parts'
  }
  if (runs.length > 1 || run.side) return null
  // "5 km tempo, 2 km warm up", "5 km tempo + 15 min warm up", "5 km threshold (3 km up, 2 km down)". Not "10 km, first 2 km as warm up",
  // "7 km incl. warm up", "10 km tempo: 2 km warm up" and "12 km with 2 km warm up", where the first distance is all of it.
  const sides = toks.flatMap((tok, k) => (isPart(k) || (/^(?:up|down)$/.test(word(k)) && isDist(k - 2) && !/^(?:from|on|hill|hills)$/.test(word(k + 1))) ? [k] : []))
  if (!sides.length || toks.some((tok) => INCLUDED.test(tok.w ?? '')) || toks.some((tok, k) => /^(?:first|last)$/.test(tok.w) && toks[k + 1]?.t === 'num')) return null
  // A race is as long as it is, and the note says that its parts were not added.
  if (race) return null
  // "9 km = 2 km warm up + 6 km tempo + 1 km cool down", "10 km tempo: 2 km warm up", "10 km (2 WU + 6 T + 2 CD)"
  const opener = rest.find((tok) => tok.t === 'num' || (tok.t === 'sep' && /^[:.•=,;(+-]$/.test(tok.c)))?.c ?? ''
  const figures = (isBare) => rest.filter((tok, k) => tok.t === 'num' && (isBare ? !/^(?:x|m|min|mins|sec|secs|h|hrs?)$/.test(rest[k + 1]?.w) : UNITS[rest[k + 1]?.w]) && rest[k - 1]?.c !== '@' && rest[k - 1]?.w !== 'at')
  const sum = (list) => list.reduce((all, tok) => all + tok.v, 0)
  const named = sides.filter((k) => toks[k - 1]?.t === 'num' || toks[k - 2]?.t === 'num' || toks[k + 1]?.t === 'num' || toks[k + 2]?.t === 'num').length
  const isWhole = (list) => list.length > named && sum(list) >= 0.7 * run.dist
  if (/^[:.•=-]$/.test(opener) || (opener === '(' && isWhole(figures(true)))) return null
  // What is measured of a side stands right before or behind its name.
  const isMeasured = sides.some((k) => [k - 1, k - 2, k - 3, k + 1, k + 2, k + 3].some((at) => at !== from && at !== from + 1 && (toks[at]?.t === 'num' || toks[at]?.t === 'time')))
  const isAdded = sides.some((k) => [1, 2, 3, 4].some((back) => k - back >= to && isPlus(k - back)))
  if (isAdded || (isMeasured && sides[0] < from)) return 'parts'
  if (!isMeasured || isWhole(figures(false))) return null
  return isHard ? 'parts' : null
}

/**
 * "3 laps of the 4 km loop, 12 km": the distance of all its laps where the line says it, 'unclear' where it does not, or null
 * when there are no laps. They are not multiplied: nothing says that the laps are the whole run.
 */
function roundsOf(toks, runs) {
  const word = (k) => wordAt(toks, k)
  const sep = (k) => sepAt(toks, k)
  const run = runs[0]
  const at = toks.findIndex((tok) => tok.a === run.a)
  const countAt = (k) => (toks[k]?.t === 'num' ? toks[k].v : COUNTS[word(k)])
  const isLapAfter = [0, 1, 2].some((more) => LAP.has(word(run.to + more)) && toks.slice(run.to, run.to + more).every((tok) => tok.t === 'word'))
  let first
  // "3 laps of 4 km", "3 laps of the 4 km loop", "3 times the 4 km loop"
  const before = word(at - 1) === 'the' || word(at - 1) === 'a' || word(at - 1) === 'our' ? at - 2 : at - 1
  const head = word(before) === 'of' ? before - 1 : before
  if ((LAP.has(word(head)) && word(before) === 'of') || (/^(?:times|x)$/.test(word(head)) && isLapAfter)) first = head - 1
  else if (isLapAfter) {
    // "3 laps, 4 km loop", "4 km loop x 3", "4 km loop, 3 times"
    const lap = toks.findIndex((tok, k) => k >= run.to && LAP.has(tok.w))
    const next = sep(lap + 1) ? lap + 2 : lap + 1
    if (LAP.has(word(at - 2)) && sep(at - 1)) first = at - 3
    else if (word(next) === 'x' && countAt(next + 1)) first = next + 1
    else if (countAt(next) && /^(?:times|x)$/.test(word(next + 1))) first = next
    else return null
  } else return null
  const count = countAt(first)
  if (!count) return first >= 0 && /^(?:some|few|several|many)$/.test(word(first)) ? 'unclear' : null
  // "2-3 laps of 4 km"
  const isRange = /^[-/]$/.test(sep(first - 1)) && toks[first - 2]?.t === 'num'
  if (isRange || word(first - 1) === 'to' || word(first - 1) === 'or' || !Number.isInteger(count) || count < 2 || count > 30 || run.range || run.note || run.named) return 'unclear'
  const dist = count * run.dist
  return runs[1]?.unit === run.unit && Math.abs(runs[1].dist - dist) <= 0.05 * dist ? runs[1] : 'unclear'
}

// "The 13 miles end at the station", "13 miles takes two hours": a distance that is spoken of.
const THESE = set('the these those this that your our')
const SAYS = set('ends starts finishes takes feels means sounds seems gets goes leaves includes')
// "Bring water for anything over 12 km", "the bus leaves from 11 km", "every 10 km": a place or a limit, not a run.
const PLACES = set('after over under above below from at every until till past beyond within than beyond nach über ab alle bei après dès tous chaque sobre desde cada dopo oltre ogni')
/** Whether a line with no day of its own, under runs that have theirs, is a sentence about something else. Any other distance there is a run. */
const isRemark = (toks) => {
  const figure = toks.findIndex((tok) => tok.t === 'num')
  if (figure < 0) return false
  const unit = UNITS[wordAt(toks, figure + 1)] ? figure + 1 : figure
  const next = wordAt(toks, unit + 1)
  const before = wordAt(toks, figure - 1)
  // "Busy on Sunday? 12 km on Monday"
  if (toks.slice(0, figure).some((tok) => tok.c === '?')) return true
  // "The 32 km you did in December", "well done on the 14 km"
  if (/^(?:you|we|i)$/.test(next) && /^(?:did|ran|have|managed|covered|went)$/.test(wordAt(toks, unit + 2))) return true
  // "Long run on the 14 km loop" and "long run at 14 km" are runs.
  const saysRun = toks.slice(0, figure).some((_, k) => isRunWord(toks, k))
  if (before === 'the' && !saysRun && /^(?:on|with|about|of)$/.test(wordAt(toks, figure - 2))) return true
  if (figure && !(saysRun && before === 'at') && (PLACES.has(before) || (/^(?:the|der|die|das|den|la|le|el)$/.test(before) && PLACES.has(wordAt(toks, figure - 2))))) return true
  // "The 13 miles end at the station", "13 miles takes two hours", "3 km of Sunday at marathon pace", "16 km is your longest yet"
  if (SAYS.has(next) || (/^(?:end|finish|start)$/.test(next) && (THESE.has(before) || wordAt(toks, unit + 2) === 'at'))) return true
  if (next === 'of' && DAY_WORDS[wordAt(toks, unit + 2)] !== undefined) return true
  return /^(?:is|was|will)$/.test(next) && /^(?:your|you|my|plenty|enough|fine|ok|okay|too|a|not|be|more|far|what)$/.test(wordAt(toks, unit + 2))
}

const EVENT = /^(?:marathon|race|hm|event)$/
// A date or a column places a run where no weekday does.
const NO_DAY = { days: [null], note: null }
const WEEK_SPLIT = set(', ; + / &')
const WEEK_WORDS = set('and then plus')
const DAY_JOINTS = set(', / & + -')
const DAY_JOINT_WORDS = set('and or to')

/**
 * Days that share one run. "Mon, Wed, Fri", "Tue/Thu" and "Mon to Thu" are each of those days. "Sat or Sun", and two days
 * that touch as in "Sat/Sun", are one run on either day; it counts for the later one.
 */
function sharedDays(days, joints) {
  if (days.length === 1) return { days, note: null }
  const last = days.at(-1)
  if (joints.includes('or') || (days.length === 2 && (joints[0] === '/' || joints[0] === '-') && (last - days[0] + 7) % 7 === 1)) return { days: [last], note: NOTE.either }
  const out = [days[0]]
  joints.forEach((joint, i) => {
    if (joint === '-' || joint === 'to') for (let day = (days[i] + 1) % 7; day !== days[i + 1]; day = (day + 1) % 7) out.push(day)
    out.push(days[i + 1])
  })
  return { days: [...new Set(out)], note: NOTE.each }
}

/** Days joined by single signs or words, from token `i`: where they end, and which days they are. */
function daysAt(toks, i) {
  const days = [DAY_WORDS[toks[i].w]]
  const joints = []
  let to = i + 1
  for (;;) {
    const joint = toks[to]
    const next = toks[to + 1]
    const joins = joint && ((joint.t === 'sep' && DAY_JOINTS.has(joint.c)) || (joint.t === 'word' && DAY_JOINT_WORDS.has(joint.w)))
    if (!joins || next?.t !== 'word' || DAY_WORDS[next.w] === undefined) break
    joints.push(joint.c ?? joint.w)
    days.push(DAY_WORDS[next.w])
    to += 2
  }
  return { ...sharedDays(days, joints), all: joints.some((joint) => joint === 'to' || joint === 'or') ? null : days, to }
}

/** The pieces of a line: one for each day it names, or one for each run of a week that names no days. */
function scopesOf(all, given) {
  const out = []
  // "Week 1: 24 km (Tue 8, Sun 16)": the days stand in brackets.
  const isDay = (tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined
  let open = 0
  const outside = all.some((tok) => {
    if (tok.t === 'sep') open = Math.max(0, open + (tok.c === '(' ? 1 : tok.c === ')' ? -1 : 0))
    return !open && isDay(tok)
  })
  const wrapped = !given && !outside && all.filter(isDay).length > 1
  const toks = wrapped ? all.map((tok) => (tok.c === '(' || tok.c === ')' ? { ...tok, c: ';' } : tok)) : all
  // Where the line names days, outside brackets.
  const named = []
  let depth = 0
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]
    if (tok.t === 'sep' && tok.c === '(') depth++
    if (tok.t === 'sep' && tok.c === ')') depth = Math.max(0, depth - 1)
    if (tok.t !== 'word' || depth || DAY_WORDS[tok.w] === undefined) continue
    const group = daysAt(toks, i)
    named.push({ ...group, from: i })
    i = group.to - 1
  }
  // "Sat 14 km or Sun 16 km": one of them, and nobody knows which.
  const isEither = (k) => k > 0 && OR.has(wordAt(toks, named[k].from - 1)) && hasNumber(named[k - 1].to, named[k].from) && hasNumber(named[k].to, named[k + 1]?.from ?? toks.length)
  const hasNumber = (from, to) => toks.slice(from, to).some((tok) => tok.t === 'num' || tok.t === 'time')
  // "6 km on Tuesday, 15 km on Sunday. Take Friday off. Next week 17 km.": the days of that sentence stand after their
  // runs, and say nothing about the next one. A distance there with no day is not one of this week's runs.
  const stop = given || !named.length || !hasNumber(0, named[0].from) ? -1 : toks.findIndex((tok, i) => i >= named[0].to && tok.c === '.')
  if (stop > 0 && hasNumber(stop, toks.length) && !hasNumber(named.findLast((group) => group.to <= stop).to, stop)) {
    return [...scopesOf(toks.slice(0, stop), given), ...scopesOf(toks.slice(stop + 1), given).map((scope) => (scope.dow === null && scope.toks.some((tok) => tok.t === 'num') ? { ...scope, why: WHY.remark } : scope))]
  }
  const isEvent = toks.some((tok) => tok.t === 'word' && EVENT.test(tok.w))
  const close = (from, to, group) => {
    const piece = toks.slice(from, to)
    if (!piece.length) return
    if (group) {
      // "Thu 5 km, long run 12 km": the long run has no day of its own. It is not on Thursday.
      const at = given ? -1 : piece.findIndex((tok, i) => (LONG.has(tok.w) || (tok.w === 'weekend' && LONG.has(wordAt(piece, i + 1)))) && ',;.'.includes(sepAt(piece, i - 1) ?? '?') && piece.slice(0, i).some((one) => one.t === 'num') && piece.slice(i).some((one) => one.t === 'num'))
      if (at > 0) {
        close(from, from + at - 1, group)
        out.push({ dow: null, toks: piece.slice(at), kind: 'part', note: null })
        return
      }
      for (const dow of group.days) out.push({ dow, toks: piece, kind: 'day', note: group.note, all: group.all })
      return
    }
    let start = 0
    let inside = 0
    for (let i = 0; i <= piece.length; i++) {
      const tok = piece[i]
      if (tok?.t === 'sep' && tok.c === '(') inside++
      if (tok?.t === 'sep' && tok.c === ')') inside = Math.max(0, inside - 1)
      // "10 km / 6 mi" stays in one piece: it may be one distance in two units.
      const units = tok?.c === '/' && piece[i + 1]?.t === 'num' && UNITS[piece[i - 1]?.w] && UNITS[piece[i + 2]?.w]
      const twice = units && UNITS[piece[i - 1].w] !== UNITS[piece[i + 2].w]
      // So does "40/14 km", a week and its longest run, and the day in "London Marathon 25/4".
      const pair = tok?.c === '/' && piece[i - 1]?.t === 'num' && piece[i + 1]?.t === 'num' && piece[i - 2]?.c !== '/' && piece[i + 2]?.c !== '/' && (isEvent || piece[i - 1].v > 1.5 * piece[i + 1].v)
      // "40 km/week", "40+ km total", "9 mi w/ 4 @ MP"
      const of = tok?.t === 'sep' && ((tok.c === '/' && (piece[i - 1]?.w === 'w' || A_WEEK.has(piece[i + 1]?.w) || (piece[i - 1]?.w === 'p' && piece[i + 1]?.w === 'w'))) || (tok.c === '+' && piece[i - 1]?.t === 'num' && UNITS[piece[i + 1]?.w]))
      // "Week 2: +2 km" keeps its sign.
      const isSign = tok?.c === '+' && i === start && piece[i + 1]?.a === tok.b
      const cut = !tok || (!inside && !isSign && !twice && !pair && !of && ((tok.t === 'sep' && WEEK_SPLIT.has(tok.c)) || (tok.t === 'word' && WEEK_WORDS.has(tok.w))))
      if (!cut) continue
      if (i > start) out.push({ dow: null, toks: piece.slice(start, i), kind: 'part', note: null })
      start = i + 1
    }
  }
  // "5 km Mon, 8 km Wed": the day stands after its run.
  if (!given && named.length && hasNumber(0, named[0].from) && !hasNumber(named.at(-1).to, toks.length)) {
    let from = 0
    named.forEach((group, i) => {
      const to = i === named.length - 1 ? toks.length : group.from
      const piece = toks.slice(from, to).filter((_, k) => from + k < group.from || from + k >= group.to)
      for (const dow of group.days) out.push({ dow, toks: piece, kind: 'day', note: group.note, all: group.all })
      from = group.to
    })
    return out
  }
  // "6k Tuesday, 8k Thursday, long run Sunday 16k": some days stand before their run and some after it. Each piece
  // between commas then has one day, and a number on one side of it only.
  if (!given && named.length > 1 && !wrapped && (hasNumber(0, named[0].from) || !hasNumber(named.at(-1).to, toks.length))) {
    const pieces = []
    let from = 0
    let at = 0
    for (let i = 0; i <= toks.length; i++) {
      if (at < named.length && i === named[at].from) i = named[at++].to
      if (i < toks.length && !(toks[i].t === 'sep' && ',;.'.includes(toks[i].c)) && toks[i].w !== 'and') continue
      const days = named.filter((group) => group.from >= from && group.to <= i)
      if (days.length || hasNumber(from, i)) pieces.push({ from, to: i, days })
      else if (pieces.length) pieces.at(-1).to = i
      from = i + 1
    }
    if (pieces.every(({ from: a, to: b, days }) => days.length === 1 && hasNumber(a, days[0].from) !== hasNumber(days[0].to, b))) {
      for (const { from: a, to: b, days: [group] } of pieces) {
        const piece = toks.slice(a, b).filter((_, k) => a + k < group.from || a + k >= group.to)
        for (const dow of group.days) out.push({ dow, toks: piece, kind: 'day', note: group.note, all: group.all })
      }
      return out
    }
  }
  close(0, named[0]?.from ?? toks.length, given)
  named.forEach((group, i) => {
    const before = out.length
    close(group.to, named[i + 1]?.from ?? toks.length, group)
    if (!given && (isEither(i) || (i + 1 < named.length && isEither(i + 1)))) for (const scope of out.slice(before)) scope.why = WHY.choices
  })
  return out
}

const full = (year) => (year === undefined ? null : Number(year) < 100 ? 2000 + Number(year) : Number(year))
const monthOf = (name) => MONTH_NAMES.findIndex((month) => month.toLowerCase().startsWith(name.slice(0, 3).toLowerCase())) + 1

/** A date at the start of a line. `a/b` stays open until the whole plan has been read: 12/03 is two different days. */
function dateAt(text) {
  let m
  if ((m = ISO.exec(text))) return { len: m[0].length, date: { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } }
  if ((m = DAY_MONTH.exec(text))) return { len: m[0].length, date: { y: full(m[3]), m: monthOf(m[2]), d: Number(m[1]) } }
  if ((m = MONTH_DAY.exec(text))) return { len: m[0].length, date: { y: full(m[3]), m: monthOf(m[1]), d: Number(m[2]) } }
  m = SLASH.exec(text) ?? DOTTED.exec(text)
  if (!m || /^(?:marathon|(?:km|k|mi|miles?)(?!\p{L}))/iu.test(text.slice(m[0].length))) return null
  return { len: m[0].length, date: { y: full(m[3]), a: Number(m[1]), b: Number(m[2]) } }
}

const realDay = ({ m, d }) => m >= 1 && m <= 12 && d >= 1 && d <= 31

/** Day numbers for dates in the order they stand, or null when they do not run forward as a plan does. */
function dayNumbers(dates, order) {
  const out = []
  let year = null
  let before = null
  for (const date of dates) {
    const { m, d } = date.a === undefined ? date : order === 'dmy' ? { m: date.b, d: date.a } : { m: date.a, d: date.b }
    if (!realDay({ m, d })) return null
    year = date.y ?? year ?? 2001
    let n = Date.UTC(year, m - 1, d) / 86400000
    // No year is written, and December is followed by January.
    if (date.y === null && before !== null && n < before - 180) n = Date.UTC(++year, m - 1, d) / 86400000
    if (before !== null && (n < before || n - before > 62)) return null
    out.push({ n, m, d })
    before = n
  }
  return out
}

const DATES = [ISO, DAY_MONTH, MONTH_DAY, SLASH, DOTTED]
const DAY_LEAD = new RegExp(`^${DAY_WORD}(?!\\p{L})[.,]? ?`, 'iu')
const DAYS_IN_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? ?(?:-|to) ?(\\d{1,2})(?:st|nd|rd|th)? (${MONTH})(?!\\p{L})\\.?(?:,? (\\d{4}))?(?!\\d)${END}`, 'iu')
const MONTH_DAYS = new RegExp(`^(${MONTH})(?!\\p{L})\\.? (\\d{1,2})(?:st|nd|rd|th)? ?(?:-|to) ?(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?:,? (\\d{4}))?(?!\\d)${END}`, 'iu')

/** The days a week runs over, at the start of a line: "4-10 Jan", "Jan 4 - Jan 10", "Mon 4/1 - Sun 10/1". Its first day. */
function weekDates(text) {
  let m
  if ((m = DAYS_IN_MONTH.exec(text)) && Number(m[2]) - Number(m[1]) <= 6 && Number(m[2]) - Number(m[1]) >= 4) return { len: m[0].length, date: { y: full(m[4]), m: monthOf(m[3]), d: Number(m[1]) } }
  if ((m = MONTH_DAYS.exec(text)) && Number(m[3]) - Number(m[2]) <= 6 && Number(m[3]) - Number(m[2]) >= 4) return { len: m[0].length, date: { y: full(m[4]), m: monthOf(m[1]), d: Number(m[2]) } }
  const lead = (rest) => DAY_LEAD.exec(rest)?.[0].length ?? 0
  const at = lead(text)
  // The end of a date takes the dash after it with it.
  const first = DATES.some((form) => form.test(text.slice(at))) ? dateAt(text.slice(at)) : null
  if (!first) return null
  let len = at + first.len
  const joint = /-\s?$/.test(text.slice(0, len)) ? { 0: '' } : /^(?:-|to) ?/i.exec(text.slice(len))
  if (!joint) return null
  len += joint[0].length
  len += lead(text.slice(len))
  const second = dateAt(text.slice(len))
  if (!second) return null
  const apart = ['dmy', 'mdy'].some((order) => {
    const days = dayNumbers([first.date, second.date], order)
    return days && days[1].n - days[0].n >= 4 && days[1].n - days[0].n <= 7
  })
  return apart ? { len: len + second.len, date: first.date } : null
}

/** How many weeks lie between two first days of weeks. One, unless the dates say for sure that it is more. */
function weeksApart(one, two) {
  const found = ['dmy', 'mdy'].map((order) => {
    const days = dayNumbers([one, two], order)
    return days ? days[1].n - days[0].n : 0
  }).filter((days) => days > 0 && (one.a === undefined ? true : days % 7 === 0))
  return new Set(found).size === 1 ? Math.max(1, Math.round(found[0] / 7)) : 1
}

/** "Week of 4 Jan", "w/c Mon 11/01": the first day of the week it names, or its last (`end`) after "week ending". */
function weekOf(text) {
  const [said] = WEEK_OF.exec(text)
  let len = said.length
  len += DAY_LEAD.exec(text.slice(len))?.[0].length ?? 0
  const read = dateAt(text.slice(len))
  return read ? { len: len + read.len, date: read.date, end: /ending/i.test(said) } : null
}

// ---- Tables ----------------------------------------------------------------------------------------------------

const label = (cell) => cell.toLowerCase().replace(/[.:]/g, '').trim()
const UNIT_WORDS = 'km|kms|kilomet(?:re|er)s?|mi|miles?|m|metres|meters'
const DIST_WORDS = 'dist(?:ance)?\\.?|distanz|distancia|distanza|afstand|strecke|mileage'
const UNIT_HEAD = new RegExp(`^(?:[a-z]+ )?\\(?(${UNIT_WORDS})\\)?$`, 'i')
const UNIT_WORD = new RegExp(`(?:^|[ ([])(${UNIT_WORDS})(?=$|[ )\\]])`, 'i')
const COLUMN_UNIT = new RegExp(` ?[([](${UNIT_WORDS})[)\\]]$`, 'i')
const DIST_HEAD = new RegExp(`^(?:(?:planned|target|total|run|actual|completed|scheduled) )?(?:${DIST_WORDS}|${UNIT_WORDS}|(?:run|running|session|workout)(?= ?[([]))(?: (?:planned|target))?(?: ?(?:in |[([])?(${UNIT_WORDS})[)\\]]?)?$`, 'i')
// "Planned" and "Done" side by side are distances. The plan is what is planned.
const PLANNED = /^(?:planned|plan|target|scheduled)(?: |$)/i
const DONE = /^(?:actual|actually|done|completed|real)(?: |$)/i
// Columns that are each a run, or a part of one, of the same runner.
const EACH_RUN = /\b(?:am|pm|morning|evening|noon|lunch|runs?|session|workout|warm|cool|main|first|second|1st|2nd|extra|double)\b/i
// A heading under a plan: what follows is no run.
const ASIDE_LINE = /\b(?:paces?|splits?|fuel\w*|nutrition|hydration|predict\w*|equivalent\w*|conver\w+)\b/i
// "Beginner | Intermediate | Advanced", "Novice long run": a plan for each, side by side.
const LEVEL = /(?<!\p{L})(?:beginners?|novices?|starters?|first[- ]timers?|improvers?|intermediates?|advanced|experienced|elites?|(?:group|level|plan|option) (?:[a-d]|\d))(?!\p{L})/iu
// "A | B", "Half | Marathon" the same, where nothing else in the header says what a column is.
const RACE_HEAD = /^(?:half|full|(?:half[ -]?|full )?marathon|hm|ultra|5 ?k|10 ?k|10 ?miles?)(?: (?:plan|group))?$/i
const isLevelHead = (text) => LEVEL.test(text) || /^[a-d]$/i.test(text) || RACE_HEAD.test(text)
// "Group: A", "Level: 2": a column that says for whom its row is.
const GROUP_HEAD = /^(?:group|level|squad|team|plan|option|runner|athlete|name|gruppe|groupe|grupo|gruppo|groep)$/i
const WEEK_HEAD = /^(?:week|wk|viikko|woche|semaine|semana|settimana|vecka|uge)(?: ?(?:no|nr|number|#))?$/i
const DAY_HEAD = /^(?:day|weekday|tag|wochentag|jour|día|dia|giorno|dag|day of (?:the )?week)$/i
const DATE_HEAD = /^(?:date|datum|fecha|data|when|start(?: date| time)?|(?:workout|activity|planned) ?(?:date|day))$/i
// What a date in the column of the weeks is, by its heading: the last day of its week, or the first. Under "Date" or "Week" nobody says.
const ENDS_HEAD = /(?<!\p{L})(?:end|ends|ending|end(?= ?date))(?!\p{L})|^w\/e(?!\p{L})/iu
const STARTS_HEAD = /(?<!\p{L})(?:of|commencing|beginning|begins?|starting|starts?|from)(?!\p{L})|^w\/?[cb](?!\p{L})/iu
const datesUnder = (heading) => (ENDS_HEAD.test(heading) ? 'end' : STARTS_HEAD.test(heading) ? undefined : 'bare')
const TEXT_HEAD = /^(?:workout|session|run|activity|description|title|details?|plan|training|what|summary|name)$/i
const TIME_HEAD = /^(?:.*\b(?:duration|time|pace|speed|hr|heart rate|bpm|calories|elev|elevation|ascent|zone|rpe|power|cadence|steps|tss|shoes?|weekly|cumulative)\b.*)$/i
// A column that is one run of the week, with no day: "Long run", "Easy", "Run 1".
const RUN_HEAD = /^(?:(?:long(?:est)?|easy|tempo|steady|recovery|speed|quality|medium(?: long)?|mid ?week|weekend|interval|hill|threshold|fartlek|second)s?(?: (?:runs?|day|session))?(?: ?#?\d)?|(?:run|session|workout|day) ?#?\d{1,2}|lr|race|parkrun)$/i
const SPORT_HEAD = /^(?:(?:workout |activity )?type|sport|activity|discipline)$/i
// "Running total": every run so far, never one run.
const SO_FAR = /\b(?:running total|cumulative|[wmy]td|to date|so far)\b/i
// "Phase: Base 1", "%: 80": numbers that are no runs.
const NO_RUN_HEAD = /^(?:%|percent(?:age)?|effort|intensity|phase|block|cycle|feeling|sleep|weight|temp(?:erature)?|week total|weekly .*)$/i
const TOTAL_HEAD = /^(?:total|overall|gesamt|summe|totaal)$/i
const bareHead = (text) => text.replace(new RegExp(` ?[([]?(?:${UNIT_WORDS})[)\\]]?$`, 'i'), '').trim()
// The seven days as they are cut short in other languages too. Only all seven, in order, are taken for days.
const SEVENS = ['m t w t f s s', 'mo tu we th fr sa su', 'mo di mi do fr sa so', 'ma di wo do vr za zo', 'lun mar mer jeu ven sam dim', 'lun mar mié jue vie sáb dom', 'lun mar mie jue vie sab dom', 'lun mar mer gio ven sab dom', 'seg ter qua qui sex sáb dom', 'mån tis ons tor fre lör sön', 'man tir ons tor fre lør søn', 'pon wt śr czw pt sob n',
  'm t o t f l s', 'ma ti ke to pe la su', 'm d m d f s s', 'm d w d v z z', 'l m m j v s d', 'l m x j v s d', 'l m m g v s d'].map((week) => week.split(' '))
// "Sum" is no Sunday.
const isDayOf = (text, day) => (day.length === 1 ? text === day : text.startsWith(day) && !ASIDE.test(text))

/** Seven cells in a row that are the days of a week, from Monday or from Sunday: which cell is which day. */
function sevenDays(texts) {
  if (texts.length < 7) return null
  const low = texts.map(label)
  for (let from = 0; from + 7 <= low.length; from++) {
    if (!/^\p{L}/u.test(low[from])) continue
    for (const week of SEVENS) {
      for (const first of [0, 6]) {
        if (week.every((_, i) => isDayOf(low[from + i], week[(first + i) % 7]))) return low.map((_, i) => (i >= from && i < from + 7 ? { days: [(first + i - from) % 7], note: null } : null))
      }
    }
  }
  return null
}
const headUnit = (word) => (word ? (METRES.has(word.toLowerCase()) ? 'm' : UNITS[word.toLowerCase()]) : null)

/** The cells of a line and where each begins. A cell in quotes keeps its commas. */
function cellsOf(line, sign) {
  const out = []
  let at = 0
  for (;;) {
    let from = at
    while (line[from] === ' ') from++
    let end
    let next
    if (line[from] === '"') {
      let close = from + 1
      while (close < line.length && (line[close] !== '"' || line[close + 1] === '"')) close += line[close] === '"' ? 2 : 1
      next = line.indexOf(sign, close)
      out.push({ text: line.slice(from + 1, close).trimEnd(), at: from + 1 })
    } else {
      next = line.indexOf(sign, from)
      end = next < 0 ? line.length : next
      out.push({ text: line.slice(from, end).trimEnd(), at: from })
    }
    if (next < 0) return out
    at = next + 1
  }
}

/** A cell of a header that is a day: "Mon", "Mon 4", "Sat/Sun", "Sunday (long run)". Null when it is anything else. */
function dayCell(text) {
  const toks = tokens(text.replace(/[.:]/g, ''))
  if (toks[0]?.t !== 'word' || DAY_WORDS[toks[0].w] === undefined) return null
  const group = daysAt(toks, 0)
  const rest = toks.slice(group.to)
  const numbers = rest.filter((tok) => tok.t !== 'word' && tok.t !== 'sep')
  return !numbers.length || (rest.length === 1 && rest[0].t === 'num' && rest[0].v <= 31) ? { days: group.days, note: group.note } : null
}

/**
 * "Mon 4, Tue 5, Wed 6" across the top are dates: the numbers go up as the days do. "Tue 5, Thu 6, Sun 12" are runs,
 * and a line of them must never be taken for a header, or the whole week is lost.
 */
function areRuns(texts) {
  const cells = texts.map((text) => tokens(text.replace(/[.:]/g, ''))).filter((toks) => toks[0]?.t === 'word' && DAY_WORDS[toks[0].w] !== undefined && toks.at(-1).t === 'num')
  return cells.some((toks, i) => {
    if (!i) return false
    const before = cells[i - 1]
    const days = (DAY_WORDS[toks[0].w] - DAY_WORDS[before[0].w] + 7) % 7
    const apart = toks.at(-1).v - before.at(-1).v
    return apart !== days && !(apart < 0 && [28, 29, 30, 31].includes(days - apart))
  })
}

/** A cell that is a date and nothing else but its day: "4 Jan", "Mon 4 Jan", "2027-01-04", "04/01 Mon". */
function dateCell(text) {
  let rest = text
  const day = DAY_AT.exec(rest)
  if (day) rest = rest.slice(day[0].length)
  const read = dateAt(rest)
  if (!read) return null
  rest = rest.slice(read.len).trim()
  return !rest || DAY_WORDS[label(rest)] !== undefined || /^t?\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2}| ?[ap]m)?$/i.test(rest) ? read.date : null
}

// A column the header does not place. What stands in it is shown as not checked, unless it is a total or a remark.
const ASIDE = /total|totaal|gesamt|summe|suma|somme|umfang|sum|volume|mileage|note|comment|remark|focus|phase/i
const looseOf = (texts, known) => texts.map((text, i) => !known(i) && !ASIDE.test(text) && !UNIT_HEAD.test(text) && !DIST_HEAD.test(text) && !TIME_HEAD.test(text))

const DAY_RUN = new RegExp(`(?<!\\p{L})${DAY_WORD}\\.? ?[:-]? ?\\d{1,3}$`, 'iu')

/** What the columns of a header mean, or null when the line is no header. `under` are the cells of the next line. */
function headerOf(cells, under = null) {
  // "PlannedDistanceInMeters" is three words and a unit.
  const texts = cells.map((cell) => cell.text.replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 '))
  // "Week 1 | Tue 5 km | Sat rest | Sun 12 km" is a week. Taken for a header, it would be lost without a word.
  const says = (text) => {
    const toks = tokens(text)
    return toks.some((tok, k) => (tok.t === 'num' && UNITS[wordAt(toks, k + 1)]) || (k && REST.has(tok.w)) || tok.t === 'time')
  }
  const isPlace = (text) => WEEK_HEAD.test(text) || DAY_HEAD.test(text) || DATE_HEAD.test(text)
  if (texts.some((text, i) => says(text) && !(i && RACE_HEAD.test(text) && isPlace(texts[0]))) || /^(?:week|wk|w) ?\d{1,2} ?[:-] ?\p{L}+.? ?\d/iu.test(texts[0])) return null
  // "Tue 5 | Thu 7 | Sun 10" could be dates. With another such line under it, or with nothing, they are runs.
  const isDayRun = (text) => /\p{L}[^\p{L}]{1,8}$/u.test(text) && DAY_RUN.test(text)
  if (texts.some(isDayRun) && (!under || under.some((cell) => isDayRun(cell.text)))) return null
  const dates = texts.map(dateCell)
  // "Session 1 (Tue)", beside a column of weeks.
  const dayBehind = (text) => (WEEK_HEAD.test(texts[0]) && /^[^()]{1,30}\([^()\d]{1,20}\)$/.test(text) ? dayCell(text.slice(text.indexOf('(') + 1, -1)) : null)
  const days = sevenDays(texts) ?? texts.map(areRuns(texts) ? () => null : (text) => dayCell(text) ?? dayBehind(text))
  const weeks = texts.map((text) => WEEK_CELL.exec(text)?.[1])
  const count = (list) => list.filter(Boolean).length
  if (count(dates) >= 3) return { kind: 'dates', cols: dates }
  // "Week 1 | Plan | Actual", with the days of that week under it.
  if (weeks[0] && texts.length > 2 && texts.slice(1).some((text) => DONE.test(text))) {
    const dist = texts.findIndex((text, i) => i && PLANNED.test(text))
    if (dist > 0) return { kind: 'list', dist, sum: -1, weekly: false, sport: -1, units: -1, week: -1, day: 0, date: -1, words: texts.map(() => false), unit: headUnit(UNIT_WORD.exec(texts[dist])?.[1]), at: Number(weeks[0]) }
  }
  // "Week, 1, 2, 3": the weeks across the top.
  if (/^(?:weeks?|wk)$/i.test(texts[0]) && texts.length > 2 && texts.slice(1).every((text, i) => /^\d{1,2}$/.test(text) && Number(text) === Number(texts[1]) + i)) {
    return { kind: 'weeks', cols: texts.map((text, i) => (i ? Number(text) : null)), loose: texts.map(() => false) }
  }
  let weekCol = texts.findIndex((text) => WEEK_HEAD.test(text) || (/^(?:week(?!ly)|w\/?c\b)/i.test(text) && !ASIDE.test(text) && !UNIT_HEAD.test(text.replace(/^week /i, ''))))
  // "Week, Tue, Sun, Km": the runs stand under the days, and Km is the week.
  const hasRun = days.some((day, i) => day && /\d/.test(under?.[i]?.text ?? ''))
  if (count(days) >= 3 || (count(days) > 1 && GROUP_HEAD.test(texts[0])) || (count(days) >= 1 && weekCol >= 0 && !texts.some((text) => DAY_HEAD.test(text)) && (count(days) > 1 || hasRun || !texts.some((text) => DIST_HEAD.test(text))))) {
    if (weekCol < 0) weekCol = texts.findIndex((text) => DATE_HEAD.test(text))
    // "Tue A | Tue B"
    const forWhom = texts.map((text, i) => (days[i] && isLevelHead(text.replace(DAY_LEAD, '').replace(/[()]/g, '').trim()) ? days[i].days[0] : null))
    const split = forWhom.map((day) => day !== null && forWhom.filter((one) => one === day).length > 1)
    return { kind: 'days', split, named: Number(WEEK_CELL.exec(texts[weekCol] ?? '')?.[1] ?? 0), dates: datesUnder(texts[Math.max(0, weekCol)]), cols: days, weekCol: weekCol >= 0 ? weekCol : days[0] ? -1 : 0, timed: texts.map((text) => /[([ ](?:min|mins|minutes)[)\]]?$/i.test(text)), unit: headUnit(texts.map((text, i) => (days[i] ? COLUMN_UNIT : UNIT_HEAD).exec(text)?.[1]).find(Boolean)), loose: looseOf(texts, (i) => days[i] || i === weekCol || (!i && weekCol < 0)) }
  }
  if (count(weeks) >= 2) return { kind: 'weeks', cols: weeks.map((week) => (week ? Number(week) : null)), loose: looseOf(texts, (i) => weeks[i] || !i) }
  const place = { week: texts.findIndex((text) => WEEK_HEAD.test(text)), day: texts.findIndex((text) => DAY_HEAD.test(text)), date: texts.findIndex((text) => DATE_HEAD.test(text)) }
  const isPlaced = (i) => Object.values(place).includes(i)
  // "Short | Long" beside a date are two ways to run one day. Beside a week they are two runs.
  const isShort = place.week < 0 && texts.some((text) => /^short(?: |$)/i.test(text))
  const levels = texts.map((text, i) => !isPlaced(i) && (isLevelHead(text) || (isShort && /^(?:short|medium|long)(?: |$)/i.test(text))))
  const isAnyPlaced = Object.values(place).some((col) => col >= 0)
  // "Day | Nina | Omar": words we do not know, each over a distance of its own.
  const isPerson = (text, i) => !isPlaced(i) && /^\p{Lu}[\p{L}'-]+(?: \p{Lu}\p{L}*\.?)?$/u.test(text) && !text.toLowerCase().split(' ').some((one) => KNOWN.has(one) || SHORT_DAYS.some((week) => week.has(one)) || MOVES.has(one) || STILL.has(one) || PARTS.has(one)) &&
    ![UNIT_HEAD, DIST_HEAD, RUN_HEAD, TEXT_HEAD, TIME_HEAD, SPORT_HEAD, NO_RUN_HEAD, TOTAL_HEAD, ASIDE, PLANNED, DONE, EACH_RUN].some((form) => form.test(text)) && (!under?.[i] || /^(?:\d{1,3}(?:[.,]\d{1,2})? ?(?:kms?|k|mi|miles?)?(?: \D*)?|rest|off|-)?$/iu.test(under[i].text))
  const people = texts.length < 7 ? texts.map(isPerson) : []
  if (isAnyPlaced && count(levels) < 2 && count(people) > 1 && under && people.some((one, i) => one && /\d/.test(under[i]?.text ?? '')) && !texts.some((text, i) => !isPlaced(i) && (DIST_HEAD.test(text) || RUN_HEAD.test(bareHead(text))))) people.forEach((one, i) => { levels[i] = one })
  if (count(levels) > 1 && isAnyPlaced) return { kind: 'list', isLevels: !isShort, heads: texts, dist: -1, sum: -1, weekly: false, sport: -1, units: -1, ...place, words: levels, unit: headUnit(texts.map((text, i) => (levels[i] ? UNIT_WORD.exec(text)?.[1] : null)).find(Boolean)) }
  // "Week, Long run, Total" and "Week, Run 1, Run 2": every column is a run of its week. The distance beside them is
  // the week's. A column that only says yes or no is not one.
  const runs = texts.map((text, i) => !isPlaced(i) && RUN_HEAD.test(bareHead(text)) && (!under || under.length <= i || !under[i].text || /\d|^(?:rest|off|-|x)$/i.test(under[i].text)))
  const firstCol = place.week >= 0 ? place.week : weekCol >= 0 ? weekCol : place.date
  const byRun = place.day < 0 && firstCol >= 0 && !weeks[firstCol] && count(runs) >= 1 && (count(runs) > 1 || firstCol !== place.date)
  if (byRun) {
    const unit = texts.map((text, i) => (runs[i] ? UNIT_WORD.exec(text)?.[1] : (UNIT_HEAD.exec(text)?.[1] ?? null))).find(Boolean)
    return { kind: 'days', dates: datesUnder(texts[firstCol]), cols: runs.map((run) => (run ? { days: [null], note: null } : null)), weekCol: firstCol, unit: headUnit(unit), loose: looseOf(texts, (i) => runs[i] || isPlaced(i)) }
  }
  const planned = texts.some((text) => DONE.test(text)) || texts.some((text) => PLANNED.test(text) && COLUMN_UNIT.test(text)) ? texts.map((text) => PLANNED.test(text) && !TIME_HEAD.test(text)) : texts.map(() => false)
  const isDist = (text, i) => DIST_HEAD.test(text) || (planned[i] && /^(?:planned|plan|target|scheduled)$/i.test(bareHead(text)))
  const long = runs.findIndex((run, i) => run && under?.[i]?.text && /\d/.test(under[i].text))
  const choices = texts.map((text, i) => (isDist(text, i) ? i : -1)).filter((i) => i >= 0)
  const total = (i) => /total|mileage/i.test(texts[i])
  let dist = choices.find((i) => PLANNED.test(texts[i])) ?? choices.find((i) => !DONE.test(texts[i]) && !total(i)) ?? choices.find((i) => !DONE.test(texts[i])) ?? choices[0] ?? -1
  // "Date, Total distance, Long run"
  if (long >= 0 && place.day < 0 && (dist < 0 || total(dist))) dist = long
  const placed = Object.values(place).filter((col) => col >= 0).length
  const sum = dist < 0 && (place.day >= 0 || place.date >= 0) ? texts.findIndex((text) => TOTAL_HEAD.test(bareHead(text))) : -1
  const isHead = (text) => !/\d/.test(text) || (/^\p{L}[\p{L} ]*\d{1,2}(?: ?\p{L}[\p{L} ]*)?$/u.test(text) && !/\d ?(?:km|k|mi|miles?|m|min|h)$/i.test(text))
  if (!placed || (dist < 0 && sum < 0 && placed < 2 && !texts.some((text) => TEXT_HEAD.test(text))) || !texts.every(isHead)) return null
  const words = texts.map((text, i) => i !== dist && i !== sum && !isPlaced(i) && !choices.includes(i) && !TIME_HEAD.test(text) && !DONE.test(text) && !/^units?$/i.test(text) && !(dist >= 0 && TOTAL_HEAD.test(text)) && !SO_FAR.test(text) && !NO_RUN_HEAD.test(text))
  const unit = dist < 0 ? null : headUnit(UNIT_WORD.exec(texts[dist])?.[1])
  // "Week, Mileage" with nothing else says how long the weeks are, not the runs.
  const weekly = dist >= 0 && place.day < 0 && place.date < 0 && /mileage/i.test(texts[dist])
  return { kind: 'list', heads: texts, dist, sum, weekly, sport: texts.findIndex((text) => SPORT_HEAD.test(text)), units: texts.findIndex((text) => /^units?$/i.test(text)), ...place, words, unit }
}

/** A cell in quotes may hold several lines, as spreadsheets copy them. They become one. */
function joinQuoted(lines) {
  const out = []
  const isOpen = (text) => (text.match(/"/g)?.length ?? 0) % 2 === 1
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
    // Only a quote that opens a cell counts: 5'10" in a sentence does not. One that is never closed joins nothing.
    if (/(?:^|[\t,;])"/.test(line.text) && isOpen(line.text)) {
      const more = lines.slice(i + 1, i + 40).findIndex((next) => isOpen(next.text))
      for (let k = 0; k <= more; k++) line = join(line, ', ', lines[++i])
    }
    out.push(line)
  }
  return out
}

const ENDS_OPEN = /\d ?(?:kms?|k|mi|miles?)(?!\p{L})[^\d\t|]{0,60}(?<!\p{L})(?:last|final|first|middle|next|closing|opening)$/iu
const ENDS_DAY = new RegExp(`(?:^|[.,;] ?|(?<!\\p{L})and )(?:and )?(?:on )?${DAY_WORD}$`, 'iu')
const EACH_DIST = /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/giu
const GOES_ON = /^(?:(?:run|jog|do|go) )?\d{1,3}(?:[.,]\d{1,2})? ?(?:kms?|k|mi|miles?)(?!\p{L})/iu

/** A sentence that a narrow page broke in two: "18 km, the last", "5 km at race pace", and "... 5 km and Sunday", "10 km". */
function joinWrapped(lines) {
  const out = []
  const isOpen = (text) => {
    if (ENDS_OPEN.test(text.slice(-120))) return true
    // Every distance before the last day has a day of its own. In "5 km on Tue, 12 km on Sun" nothing is missing.
    const far = text.match(EACH_DIST)?.length ?? 0
    return ENDS_DAY.test(text.slice(-60)) && (far ? (text.match(EACH_DAY)?.length ?? 0) > far && !/[\t|]/.test(text) : /^on /i.test(text))
  }
  for (const line of lines) {
    const before = out.at(-1)
    if (before && before.text.length < 2000 && GOES_ON.test(line.text) && isOpen(before.text.trimEnd())) out[out.length - 1] = join(before, ' ', line)
    else out.push(line)
  }
  return out
}

function splitLines(m) {
  const out = []
  let from = 0
  for (;;) {
    const at = m.text.indexOf('\n', from)
    out.push(part(m, from, at < 0 ? m.text.length : at))
    if (at < 0) return out
    from = at + 1
  }
}

const WEEKS_ONLY = /^(?:(?:week|wk) ?#?\d{1,2}:? ?){2,6}$/i

// The days cut short, as they stand at the start of a line: from Monday to Sunday. "Di" is a Tuesday in Germany and a
// Sunday in France, so a plan is read with one list only, and only when no other list would say another day.
const SHORT_DAYS = ['lu ma mi ju vi sa do', 'lu ma me gi ve sa do', 'ma ti ke to pe la su', 'mo tu we th fr sa su', 'mo di mi do fr sa so', 'ma di wo do vr za zo', 'lu ma me je ve sa di', 'lun mar mer jeu ven sam dim', 'lun mar mié jue vie sáb dom', 'lun mar mie jue vie sab dom',
  'lun mar mer gio ven sab dom', 'seg ter qua qui sex sáb dom', 'seg ter qua qui sex sab dom', 'mån tis ons tor fre lör sön', 'mån tis ons tors fre lör sön', 'man tir ons tor fre lør søn', 'man tirs ons tors fre lør søn', 'ma ti on to fr lø sø', 'må ti on to fr lö sö', 'pon wt śr czw pt sob nd', 'pon wt śr czw pt sob ndz'].map((week) => new Map(week.split(' ').map((day, i) => [day, i])))
const SHORT_AT = /^((?:[-•·#>]+ |\[[ x]?\] ?)*)(\p{L}{2,4})(?=\.? ?(?:[:,;\t|-] ?|\d|rest(?!\p{L})|off(?!\p{L})|-))/iu
const SHORT_EACH = new RegExp(SHORT_AT, 'giu')

// The same further on in a line: "Di 8 km, Do 10 km", "Woche 1: Di 8 km". Not "8 mi 10", nor "5 mar 2027".
const SHORT_IN = /(?<=[,;:/+&(] ?|\d ?(?:kms?|k|mi|miles?) |(?:rest|off) )(\p{L}{2,4})(?=[.:]{0,2} ?\d|[.:]{0,2} (?:rest|off)(?!\p{L}))/giu
const ENGLISH = set('to la ma on do so we me man mar ven sat fit for')

// The word for a week says which of those lists it can be: "Do" is a Thursday in a "Woche" and a Sunday in a "Semana".
const SPOKEN = [[/(?<!\p{L})(?:woche|kw)(?!\p{L})/iu, ['mo di mi do fr sa so']], [/(?<!\p{L})semaine(?!\p{L})/iu, ['lu ma me je ve sa di', 'lun mar mer jeu ven sam dim']], [/(?<!\p{L})settimana(?!\p{L})/iu, ['lu ma me gi ve sa do', 'lun mar mer gio ven sab dom']],
  [/(?<!\p{L})semana(?!\p{L})/iu, ['lu ma mi ju vi sa do', 'lun mar mié jue vie sáb dom', 'lun mar mie jue vie sab dom', 'seg ter qua qui sex sáb dom', 'seg ter qua qui sex sab dom']], [/(?<!\p{L})viikko(?!\p{L})/iu, ['ma ti ke to pe la su']]]
  .map(([word, weeks]) => [word, weeks.map((week) => SHORT_DAYS.find((days) => [...days.keys()].join(' ') === week))])

/** Lines with "Di:" or "Tu 5 km" in them, with the day written out. At least two different days must stand so. */
function shortDays(lines, source) {
  const spoken = SPOKEN.filter(([word]) => word.test(source))
  const lists = spoken.length === 1 ? spoken[0][1] : SHORT_DAYS
  const isShort = (word) => DAY_WORDS[word] === undefined && SHORT_DAYS.some((week) => week.has(word))
  const first = lines.map((line) => SHORT_AT.exec(line.text)?.[2].toLowerCase()).map((word) => (word && SHORT_DAYS.some((week) => week.has(word)) ? word : null))
  const said = new Set(first.filter((word) => word && isShort(word)))
  const inside = new Set(lines.flatMap((line) => [...line.text.matchAll(SHORT_IN)].map(([word]) => word.toLowerCase())).filter((word) => isShort(word) && word !== 'mi'))
  const all = new Set([...said, ...inside])
  // "..., do 5 km, so 12 km" are two words that are no days in English.
  const deep = all.size > 1 && [...all].some((word) => !ENGLISH.has(word))
  if (!deep && said.size < 2) return lines
  const agreed = (words) => {
    const fits = lists.filter((week) => [...words].every((word) => week.has(word)))
    return fits.length && [...words].every((word) => fits.every((week) => week.get(word) === fits[0].get(word))) ? fits[0] : null
  }
  const whole = deep ? agreed(all) : null
  const week = whole ?? (said.size > 1 ? agreed(said) : null)
  if (!week) return lines
  const name = (word) => DAY_NAMES[week.get(word.toLowerCase())]
  return lines.map((line, i) => {
    const now = first[i] && (said.has(first[i]) || (whole && week.has(first[i]))) ? swap(line, SHORT_EACH, (_, lead, word) => `${lead}${name(word)}`) : line
    return whole ? swap(now, SHORT_IN, (word) => (week.has(word.toLowerCase()) && DAY_WORDS[word.toLowerCase()] === undefined ? name(word) : word)) : now
  })
}

// "T 3, W 5, Th 3, Sat 8": days by their first letters. Only capitals, and not where T and E are kinds of runs.
const LETTER_DAYS = { M: [0], Tu: [1], T: [1, 3], W: [2], Th: [3], F: [4], Fr: [4], Sa: [5], Su: [6], S: [5, 6] }
const LETTER_IN = new RegExp(`(?<=^|[,;:/|+&(-] ?|\\d ?(?:kms?|k|mi|miles?) |\\d |(?:rest|off) )(?:(Tu|Th|Sa|Su|Fr|[MTWFS])(?=[:.] ?\\d| \\d|[:.]? (?:rest|off)(?!\\p{L}))(?! \\d{1,2} ?:)|\\p{L}{3,9}(?!\\p{L}))`, 'gu')
const WEEK_LETTER = new RegExp(`^(W) (?=\\d{1,2}(?: ?:| ${DAY_WORD}(?!\\p{L})))`, 'giu')
const RUN_LETTER = /(?<![\p{L}\d])(?:[EIRCLH]|MP|WU|CD)[ :]{1,2}\d/u

/** `single`: only lines with a letter on its own. "Fr 5 km, Sa 8 km, So 12 km" is for `shortDays`. */
function letterDays(lines, single = false) {
  if (lines.some((line) => RUN_LETTER.test(line.text))) return lines
  const text = lines.map((line) => line.text).join('\n')
  const has = (word) => new RegExp(`(?<![\\p{L}\\d])${word}[:.]? ?\\d`, 'u').test(text)
  const [th, tu, su, sa] = [has('Th'), has('Tu'), has('Su'), has('Sa')]
  return lines.map((given) => {
    if (given.text.length > 2000) return given
    const line = swap(given, WEEK_LETTER, (_, letter) => letter)
    // "W 5 Thu 6 km" is week 5.
    const hits = [...line.text.matchAll(LETTER_IN)].filter((hit) => (hit[1] ? hit[1] !== 'W' || hit.index || /^W(?:[:.]| \d+(?:[.,]\d+)? ?(?:km|k|mi))/.test(line.text) : DAY_WORDS[hit[0].toLowerCase()] !== undefined))
    const short = hits.filter((hit) => hit[1])
    if (hits.length < 2 || (single && !short.some((hit) => hit[1].length === 1)) || short.every((hit) => /^[MTS]$/.test(hit[1]))) return line
    const can = hits.map((hit) => {
      if (!hit[1]) return [DAY_WORDS[hit[0].toLowerCase()]]
      if (hit[1] === 'T' && th !== tu) return [th ? 1 : 3]
      if (hit[1] === 'S' && su !== sa) return [su ? 5 : 6]
      return LETTER_DAYS[hit[1]]
    })
    // The days go up along the line, and only one way of reading them does.
    const ways = []
    const walk = (i, last, days) => {
      if (ways.length > 1) return
      if (i === can.length) return void ways.push(days)
      for (const day of can[i]) if (day > last || (i === 1 && last === 6)) walk(i + 1, day, [...days, day])
    }
    walk(0, -1, [])
    if (ways.length !== 1) return line
    const days = new Map(hits.map((hit, i) => [hit, ways[0][i]]))
    return swapHits(line, short.map((hit) => Object.assign([hit[0], DAY_NAMES[days.get(hit)]], { index: hit.index })), (_, name) => name)
  })
}

// "https://example.org/r/15km" is no run.
const LINK = /(?:https?:\/\/|(?<![\p{L}\d])www\.)(?:[^\s()<>|,;"']|(?<=[=@]-?\d+\.\d+),(?=-?\d+\.\d))+/giu
const LINK_ALONE = new RegExp(`(?<![^\\n])( ?)(?:${LINK.source})(?= ?(?:\\r?\\n|$))`, 'giu')

// ---- Plans copied out of a chat or a mail -----------------------------------------------------------------------
// The stamp before a message says when it was sent and by whom. Its date is no day of a run, its time no distance, and
// its name or phone number is nobody's business: it is taken out before anything is read.
const SENT_DAY = `(?:(?:mon|tue|wed|thu|fri|sat|sun)\\p{L}{0,6}\\.?,? )?(?:\\d{1,4}[./-]\\d{1,2}(?:[./-]\\d{2,4})?\\.?|\\d{1,2}(?:st|nd|rd|th)?\\.? (?:${MONTH})(?!\\p{L})\\.?,?(?: \\d{2,4})?|(?:${MONTH})(?!\\p{L})\\.? \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?)`
const SENT_TIME = '(?:[01]?\\d|2[0-3])[:.][0-5]\\d(?:[:.][0-5]\\d)?(?: ?[ap]\\.? ?m\\.?| ?uhr)?'
const SENT_AT = `\\[ ?(?:${SENT_DAY},?(?: at| um| à)? ${SENT_TIME}|${SENT_TIME},? ${SENT_DAY}) ?\\]`
// Marks for the direction of the text, which a phone puts around its stamps, and its narrow spaces.
const UNSEEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
const SPACES = /[\u00a0\u2000-\u200a\u202f\r]/g
// "[09:12, 04/01/2027] Coach: ...", "04/01/2027, 09:12 - Coach: ..."
const STAMP = new RegExp(`^ ?(?:${SENT_AT}|\\[${SENT_TIME}\\](?= [^:\\n\\d]{1,40}: )) ?`, 'iu')
const STAMP_PLAIN = /^ ?\d{1,4}[./-]\d{1,2}[./-]\d{2,4},?(?: à| at| um| a las| alle)? (?:[01]?\d|2[0-3])[:.][0-5]\d(?:[:.][0-5]\d)?(?: ?[ap]\.? ?m\.?)? ?[-–—] /i
// The same further on, where a message lost its line break.
const STAMP_INSIDE = new RegExp(`(?<=\\S ?)(?=${SENT_AT} ?[^\\s\\d])`, 'giu')
const STAMP_PLAIN_INSIDE = /(?<=\S )(?=\d{1,4}[./-]\d{1,2}[./-]\d{2,4}, (?:[01]?\d|2[0-3]):[0-5]\d(?: ?[ap]\.? ?m\.?)? [-–—] [^:\n]{1,40}: )/gi
// "Coach Olga, [04.01.2027 09:12]" above the message.
const STAMP_BEHIND = new RegExp(`^([^\\[\\]]{1,60}?),? ?${SENT_AT} ?:? ?`, 'iu')
// "09:12", "Coach Tim 9:12 AM", "Coach Tim — Today at 09:12"
const SENT_LINE = new RegExp(`^(?:([^\\d\\n]{1,40}?|[^\\n]{1,40}?(?= {2}| ?[–—] ))(?: ?[,·•–—-])? {1,3})??(today|yesterday|${SENT_DAY})?(?:,| at)? {0,2}\\[?(${SENT_TIME})\\]?(?: \\((?:read|delivered)[^()]*\\))?$`, 'iu')
const CHATTY = new RegExp(`${SENT_AT}|\\((?:${SENT_DAY}),? ${SENT_TIME}\\) ?:|${SENT_TIME}\\]? ?(?::|$|\\((?:read|delivered))|\\[(?:${DAY_WORD}|today|yesterday)[^\\d\\n\\]]{0,8}${SENT_TIME}\\]|^ ?${SENT_TIME}\\t|^ ?\\[${SENT_TIME}\\]|^ ?\\d{1,4}[./-]\\d{1,2}[./-]\\d{2,4},?(?: \\p{L}{1,4}(?: las)?)? \\d{1,2}[:.]\\d{2}|^ ?>|^[^\\n]{0,40}?(?:(?:today|yesterday|${SENT_DAY})[^\\d\\n]{0,4})?${SENT_TIME} ?$|forwarded|weitergeleitet|(?:wrote|schrieb.{0,80}|écrit|escribió|scritto|schreef.{0,80}|escreveu|skrev.{0,80}) ?:|^(?:from|von|de) ?:`, 'imu')
const ABROAD_DAYS = set('di mi fr mo lu je ve vi wo vr zo za tu we th')
const RUNS_IN = /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/giu
const HAS_RUN = /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu
const WIDE = / {2}\S+(?: [ap]\.?m\.?\]?)?$/i
const SENDER_TWO = /^ ?~? ?([^:\n]{1,40}: [^:\n]{1,40}):(?!\d) ?/
// "Inga (5/1/2027 7:31 AM): Tue 4 miles", "INGA 7:31 AM: Tue 4 miles"
const STAMP_AFTER = new RegExp(`^ ?([^\\n\\t]{1,60}?(?= \\()|[^:\\n\\t]{1,60}?) (?:\\((?:${SENT_DAY}),? ${SENT_TIME}\\)|${SENT_TIME}) ?: `, 'iu')
// "[Tuesday 07:31] Inga Berg". With a run behind it, it is the day and the hour of that run.
const STAMP_WEEKDAY = new RegExp(`^ ?\\[(?:${DAY_WORD}|today|yesterday)[^\\d\\n\\]]{0,8}${SENT_TIME}\\] ?`, 'iu')
// "2027/01/05(Tue)" over "07:31", the name and the message, with tabs between them.
const DATE_ALONE = /^\d{4}[./-]\d{1,2}[./-]\d{1,2}[. ]{0,2}\(?\p{L}{2,9}\.?\)?$/u
const TABBED = new RegExp(`^ ?${SENT_TIME}\\t([^\\t\\n]{1,60})\\t`, 'iu')
// "Morning all", "Next block", "Your plan:": what a message begins with, and no run.
const GREETING = /(?<!\p{L})(?:hi|hello|hey|hallo|moin|hola|bonjour|salut|ciao|welcome|morning|evening|all|everyone|everybody|team|folks|guys|plan|block|promised|here|hier|this is)(?!\p{L})/iu
const ONLY_HELLO = /^\W*(?:hi|hello|hey|hallo|hola|bonjour|salut|ciao|moin|good (?:morning|evening)|morning|evening)(?: (?:all|everyone|everybody|team|folks|guys|there))?\W*$/iu
const PHONE = /(?<![\d.:/-])(?!\d{1,2}[/-]\d{1,2}[/-])(?:\+|\(?0)[\d ()/-]{7,20}\d(?![\d:.])/g
// "Sunday 14 km is too much for me", "only 8 km for me on Sunday", "18 km is for later", "Sunday might be 12 km"
const ABOUT = new RegExp(`\\d ?(?:kms?|k|mi|miles?)?(?!\\p{L}).{0,20}(?<!\\p{L})(?:is|are|was|sounds?|seems?|looks?|feels?|ist|klingt|wäre)(?: (?:way|far|a bit|much|really|maybe|just|still|etwas|viel))*(?: a)? (?:too|not|beyond|enough|plenty|lot|for (?:later|next|another|now|${MONTH})|zu|genug|nicht)(?!\\p{L})|(?<!\\p{L})(?:might|may|could|would) be (?:\\p{L}+ ){0,2}\\d|\\d ?(?:kms?|k|mi|miles?) (?:for me|für mich)(?!\\p{L})`, 'iu')
// "Saturday I can only do 5 km", "5k on Saturday was a PB": what somebody can do or has done, beside the plan of another.
const TOLD = /(?<!\p{L})(?:i|we) (?:can only|could only|can't|can’t|cannot|can not|only) (?:do|run|manage|make|fit)(?!\p{L})|\d ?(?:kms?|k|mi|miles?)(?!\p{L}).{0,20}(?<!\p{L})(?:was|were) (?:a|an|my|our|the)(?!\p{L})|\?\W*$/iu
const SENDER = /^ ?~? ?([^:\n]{1,60}):(?!\d) ?/
const HAS_DATE = new RegExp(`(?<!\\p{L})(?:\\d{1,2}(?:st|nd|rd|th)?[ .-]?(?:${MONTH})|(?:${MONTH})\\.? \\d{1,2})(?!\\p{L})`, 'iu')
// A day or a date, and an hour with a point: nothing else on the line.
const HOUR = /^[^\d]{0,20}(?:\d{1,2}(?:st|nd|rd|th)?\.?[^\d]{0,14}|\d{1,2}[./]\d{1,2}\.?,? )?(?:[5-9]|1\d|2[01])\.(?:00|15|30|45)$/i
const HAS_MONTH = new RegExp(`(?<!\\p{L})(?:${MONTH})(?!\\p{L})|(?<![\\d.,/])(?:(?:0?[1-9]|[12]\\d|3[01])[./](?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])[./](?:1[3-9]|2\\d|3[01]))(?!\\d)\\.?,? (?!(?:kms?|k|mi|miles?)(?!\\p{L}))`, 'iu')
const ONLY_MONTH = new RegExp(`^(?:${MONTH})$`, 'i')
// What the app itself puts between the messages.
const BY_APP = /end-to-end encrypted|(?:^|\s)(?:created (?:this |the )?group|added|removed|left|joined using|changed (?:the|this|their|to)|pinned a message|turned (?:on|off)|started a (?:video |voice )?call)(?!\p{L})|security code|disappearing messages/iu
const NO_WORDS = /^(?:<[^<>]{3,60}>|(?:you deleted this message|(?:this|the) message was deleted(?: by .{1,40})?|(?:image|video|audio|sticker|gif|document|photo|voice message|contact card) omitted|(?:missed )?(?:group )?(?:voice|video) (?:call|message).*|(?:live )?location(?: shared)?:? ?(?:https?:.*)?|waiting for this message.*|poll:.*|option: .*|null|.{0,200}\.(?:pdf|jpe?g|png|webp|heic|mp4|mov|opus|m4a|docx?|xlsx?|csv|vcf)(?: ?\([^()]*\)| ?[•·].*)?))[.]?$/i
const EDITED = / ?<(?:this message was |)edited> ?$/i
const FORWARDED = /^\W{0,20}(?:begin )?(?:forwarded(?: many times| message| from .{1,60})?|weitergeleitet(?:e nachricht)?|transféré|reenviado|inoltrato|doorgestuurd|original message|ursprüngliche nachricht)\W{0,20}$/iu
// "Sent: Mon, 4 Jan 2027 18:02:11 +0100"
const HEAD_TIME = new RegExp(`\\d{4}.{0,5} ${SENT_TIME}`, 'iu')
const isMail = (head) => HEAD_TIME.test(head) || /@|\+\d[\d ()-]{6,}/.test(head) || (/^\*?(?:subject|betreff|objet|asunto|assunto|oggetto|onderwerp) ?:/im.test(head) && /(?<!\d)20\d\d(?!\d)/.test(head))
const WROTE = /^(?:on|am|le|el|il|op|em|den) .{4,240}(?:wrote|schrieb.{0,80}|écrit|escribió|scritto|schreef.{0,80}|escreveu|skrev.{0,80}) ?:$/iu
const WROTE_FIRST = /^(?:on|am|le|el|il|op|em|den) .{0,30}\d{4}/iu
const MAIL_HEAD = /^\*?(?:from|sent|to|cc|bcc|date|subject|reply-to|von|gesendet|an|betreff|datum|de|envoyé|à|objet|para|asunto|fecha|enviado|assunto|da|inviato|a|oggetto|van|verzonden|aan|onderwerp|received|type) ?:/iu
// An answer, not a plan: "Did 5 km today", "Can I do 10 km instead?"
const ANSWER = /^(?:(?:i|we|just|already|yes|yep|ok|okay|hi|hey|so|coach)[,!.]? ){0,3}(?:did|ran|done|finished|completed|managed|skipped|missed|only did)(?!\p{L})(?! ?:)|^(?:(?:hi|hey|ok|okay|so|and|but|coach)[,!.]? ){0,3}(?:can|could|should|shall|may|is|was|what|why|how|do|does|will|would)(?!\p{L}).*\?\W*$/iu

// "6.2 km done!!", "Great, did 9 km today", "I ran 12 km yesterday"
const WAS_DONE = /(?<!\p{L})(?:did|ran|managed|completed|finished|covered)(?!\p{L}).{0,12}\d|\d ?(?:kms?|k|mi|miles)? ?(?:is |was |are )?(?:done|finished|completed|in the bag)(?!\p{L})/iu

/**
 * The text without the stamps, names and notices of a chat and without the heads and ">" of a mail. `said` are the
 * places of messages that answer a plan. Any other text comes back as it is.
 */
function fromChat(given) {
  if (!CHATTY.test(given.text.replace(UNSEEN, '').replace(SPACES, ' '))) return { text: given, said: [] }
  const whole = swapAll(given, [[UNSEEN, ''], [SPACES, ' ']])
  const isPlanWord = (word) => KNOWN.has(word) || RUN_WORDS.has(word) || REST.has(word) || MOVES.has(word) || STILL.has(word) || TOTAL.has(word) || PARTS.has(word) || UNITS[word] !== undefined || DAY_WORDS[word] !== undefined || /^(?:week|wk|w|weeks|phase|block|month)$/.test(word)
  const wordsOf = (text) => swapAll(asPasted(text), WORDS).text.toLowerCase().match(/\p{L}+/gu) ?? []
  // "Me: ..." is a sender, and no French Wednesday.
  const isDay = (word) => DAY_WORDS[word] !== undefined || ABROAD_DAYS.has(word)
  const hasDay = (text) => HAS_DAY.test(text) || wordsOf(text.slice(0, 200)).some((word) => DAY_WORDS[word] !== undefined)
  const lead = (text) => wordsOf(text.slice(0, 40))[0]
  const isWeek = (text) => /^\W*(?:week|wk|w)s? ?\d/i.test(swapAll(asPasted(text.slice(0, 40)), WORDS).text)
  /** "Tue: 5 km", "Week 1: ...", "Long run: 14 km" under a stamp may belong to a plan with no names beside its stamps. */
  const isPlan = (name, rest) => {
    const words = wordsOf(name)
    if (!words.length) return false
    if (/^(?:week|wk|weeks|w)$/.test(words[0]) && /\d/.test(name)) return words.slice(1).every(isPlanWord) && !isWeek(rest)
    const first = lead(rest) ?? ''
    if (isWeek(rest) || isDay(first)) return false
    if (ANSWER.test(rest) || FORWARDED.test(rest) || NO_WORDS.test(rest.trim()) || BY_APP.test(rest)) return false
    // "Sunday Long Run: Hi all"
    if (rest.trim() && !/\d/.test(rest) && !isPlanWord(first)) return false
    return REMARK.test(`${name}:`) || isDay(words[0]) || words.every(isPlanWord)
  }
  // Every line, and every message that lost its line break.
  const lines = []
  for (const line of splitLines(whole)) {
    const isBehind = STAMP_BEHIND.exec(line.text)?.[0].length >= line.text.trimEnd().length
    const cuts = line.text.length > 30 && /\d[\])]|\d, ?\d/.test(line.text) ? [...new Set([...line.text.matchAll(STAMP_INSIDE), ...line.text.matchAll(STAMP_PLAIN_INSIDE)].map((hit) => hit.index).filter((at) => /\d/.test(line.text.slice(0, at)) && !isBehind))].sort((a, b) => a - b) : []
    ;[0, ...cuts].forEach((from, i) => lines.push({ line: part(line, from, cuts[i] ?? line.text.length), depth: 0, sent: false }))
  }
  const textOf = (one) => one?.line.text.trim() ?? ''
  const drop = (one, length) => { one.line = part(one.line, length, one.line.text.length) }
  const quoted = lines.filter((one) => /^ ?>/.test(one.line.text)).length
  for (const one of lines) {
    const marks = /^(?: ?>)+ ?/.exec(one.line.text)?.[0]
    // "> 10 km" may be more than 10 km.
    if (!marks || (/^ ?> ?$/.test(marks) && /^\d/.test(one.line.text.slice(marks.length)) && quoted < 2)) continue
    one.depth = marks.replaceAll(' ', '').length
    drop(one, marks.length)
  }
  // "Coach: Anna: Tue 6 km" has a name with a colon in it when the same stands before other messages.
  const doubles = new Map()
  const stamped = (text) => (STAMP.exec(text) ?? STAMP_PLAIN.exec(text))?.[0].length
  for (const { line: { text } } of lines) {
    const double = text.includes(': ') && stamped(text) ? SENDER_TWO.exec(text.slice(stamped(text)))?.[1] : null
    if (double) doubles.set(double, (doubles.get(double) ?? 0) + 1)
  }
  const senderOf = (rest) => {
    const two = SENDER_TWO.exec(rest)
    const second = two && two[1].slice(two[1].indexOf(':') + 1)
    return two && doubles.get(two[1]) > 1 && !isPlan(second, rest.slice(two[0].length)) && !isWeek(second) && !isDay(lead(second) ?? '') ? two : SENDER.exec(rest)
  }
  // Which of the lines begin a message. "04/01/2027, 18:00 - Hyde Park: 8 km" may be a calendar, so there the rest of the text has to say that it is a chat.
  const names = new Set()
  for (const one of lines) {
    const { text } = one.line
    const own = STAMP.exec(text)
    const plain = own ? null : STAMP_PLAIN.exec(text)
    if (!own && !plain) continue
    one.stamp = (own ?? plain)[0].length
    one.isPlain = !own
    const rest = text.slice(one.stamp)
    const name = senderOf(rest)
    one.sender = name
    one.isName = Boolean(name) && !isPlan(name[1], rest.slice(name[0].length))
    // What is said, without the name: "Week 5 Crew: see you" is about no week.
    const body = one.isName ? rest.slice(name[0].length) : rest
    if (one.isName) names.add(name[1])
    one.hasRun = HAS_RUN.test(body)
    // "Mon club: 5 km" and "Mon: 5 km" may be an event of a calendar, and then its day stays.
    one.isSure = own || NO_WORDS.test(body.trim()) || BY_APP.test(rest) || FORWARDED.test(body) || ((one.isName || !name || isWeek(rest)) && (hasDay(body) || isWeek(body))) || (one.isName && /^[+\d]/.test(name[1].trim()))
  }
  // Where the same words stand before every message, they are its sender, even if they could be a plan: "Week 3: Tue
  // 5 km, Thu 7 km", "Fri: Next block". A day stays where it has a run of its own, and a week where the next one follows.
  const own = lines.filter((one) => one.stamp)
  const only = own[0]?.sender?.[1]
  if (!names.size && only && own.every((one) => one.sender?.[1] === only) && own.some((one) => !one.isPlain || one.isSure || one.sender) && !REMARK.test(`${only}:`)) {
    const number = isWeek(only) ? Number(/\d+/.exec(only)[0]) : null
    const bodies = own.map((one) => one.line.text.slice(one.stamp + one.sender[0].length))
    const isHello = (body) => GREETING.test(body) && !HAS_RUN.test(body)
    const isWeekly = number !== null && lines.some((one) => !one.stamp && isWeek(textOf(one)) && Number(/\d+/.exec(textOf(one))[0]) === number + 1)
    const fits = number !== null
      ? !isWeekly && bodies.some((body) => hasDay(body) || isHello(body))
      : bodies.every((body) => hasDay(body) || !/\d/.test(body)) && bodies.some((body) => hasDay(body) || isHello(body))
    if (fits && (bodies.some(hasDay) || lines.some((one) => !one.stamp && hasDay(one.line.text)))) {
      names.add(only)
      for (const one of own) one.isName = true
    }
  }
  // "Petra: here is the plan" over days and runs is no event.
  const isUnder = lines.some((one) => !one.stamp && (hasDay(one.line.text) || isWeek(one.line.text)))
  const isChat = lines.some((one) => one.stamp && one.isSure) || (isUnder && names.size > 0 && lines.some((one) => one.sender && !one.hasRun))
  const isNamed = names.size > 0
  // Where one message has a name before it, all have: "Sunday Long Run: 8 km" is then a message as well.
  for (const one of lines) one.name = one.sender && (one.isName || isNamed) ? one.sender : null
  const said = []
  let isAnswer = false
  let begins = false
  let who = null
  const kept = []
  const keep = (one) => { if (one.line.text.trim() || !one.sent) kept.push(one) }
  const nextOf = (i) => lines.slice(i + 1, i + 4).find((one) => textOf(one))
  const senders = new Map()
  // "Saturday 15 km — 05/01/2027 16:05" is a name over the days of a plan, and a run where that date is a Saturday.
  const isNameOver = (one, name, all) => {
    if (senders.get(name) > 1) return true
    const at = lines.indexOf(one)
    const next = nextOf(at)
    if (!next || next.sentLine || STAMP_BEHIND.test(textOf(next)) || SENT_LINE.test(textOf(next)) || !lines.slice(at + 1, at + 8).some((line) => hasDay(line.line.text) && /\d/.test(line.line.text))) return false
    if (GREETING.test(textOf(next)) && !/\d/.test(textOf(next))) return true
    const date = /(\d{1,4})[./-](\d{1,2})[./-](\d{2,4})/.exec(all.slice(name.length))
    const day = DAY_WORDS[lead(name) ?? '']
    if (day === undefined) return true
    if (!date) return !/^\D*\d ?(?:kms?|k|mi|miles?)/i.test(name) || /\[|yesterday|today/i.test(all)
    const [a, b, c] = date.slice(1).map(Number)
    const dates = a > 31 ? [[a, b, c]] : [[c, b, a], [c, a, b]]
    return dates.every(([y, m, d]) => (new Date(Date.UTC(y < 100 ? 2000 + y : y, m - 1, d)).getUTCDay() + 6) % 7 !== day)
  }
  const spoken = new Map()
  const behinds = new Map()
  let wide = 0
  for (const one of lines) {
    const behind = STAMP_BEHIND.exec(one.line.text)
    if (behind && behind[0].length >= one.line.text.trimEnd().length) behinds.set(behind[1], (behinds.get(behind[1]) ?? 0) + 1)
    const name = one.line.text.length < 90 ? SENT_LINE.exec(textOf(one))?.[1]?.trim() : null
    if (name) spoken.set(name, (spoken.get(name) ?? 0) + 1)
    if (name && WIDE.test(textOf(one))) wide++
  }
  for (const one of lines) {
    const hit = one.line.text.length < 90 ? SENT_LINE.exec(textOf(one)) : null
    if (!hit) continue
    const name = hit[1]?.trim()
    const words = wordsOf(name ?? '')
    // "Week 5 Crew — 04/01/2027 15:29" and, where the same stands again, "Sunday Long Run  9:32 AM". "Tue 6 km  9:32 AM" is a run.
    const after = nextOf(lines.indexOf(one))
    const isWide = WIDE.test(textOf(one)) && words.length > 1 && wide > 1 && after && (!HAS_RUN.test(textOf(after)) || hasDay(textOf(after)))
    const isPost = Boolean(hit[2]) && / ?[–—] /.test(textOf(one)) && (spoken.get(name) > 1 || !HAS_RUN.test(name ?? '') || isNameOver(one, name, textOf(one)))
    if (isPost || isWide || !(name && (words.every(isPlanWord) || isDay(words[0]) || (/\d/.test(name) && (/^\W*\d/.test(name) || isPlanWord(words[0] ?? '')))))) {
      one.sentLine = hit
      if (hit[1]) senders.set(hit[1], (senders.get(hit[1]) ?? 0) + 1)
    }
  }
  // A name and nothing else: "Inga Berg", "Berg, Inga".
  const isOnlyName = (text) => {
    const words = wordsOf(text)
    return /^[^\d:;!?|]{2,60}$/u.test(text) && words.length > 0 && words.length < 6 && !hasDay(text) && !GREETING.test(text) && !words.some((word) => isPlanWord(word) || isDay(word) || PLAN_WORDS.has(word))
  }
  const isAfter = lines.some((one) => {
    const hit = one.line.text.length < 2000 ? STAMP_AFTER.exec(one.line.text) : null
    return hit && isOnlyName(hit[1].replace(':', '')) && hasDay(one.line.text.slice(hit[0].length))
  })
  const isTabbed = lines.some((one) => DATE_ALONE.test(textOf(one))) && lines.some((one) => hasDay(one.line.text.slice(TABBED.exec(one.line.text)?.[0].length ?? one.line.text.length)))
  // Some apps write the time under a message, and its name above it: then the last line of all is a time.
  const full = lines.filter(textOf)
  const isTime = (one) => Boolean(one && one.line.text.length < 90 && / ?\d{4}(?:,| at)? {1,2}\d/.test(textOf(one)) && SENT_LINE.exec(textOf(one)) && !SENT_LINE.exec(textOf(one))[1])
  const isBelow = full.length > 2 && isTime(full.at(-1)) && isOnlyName(textOf(full[0])) && lines.some((one) => hasDay(one.line.text) && HAS_RUN.test(one.line.text))
  let isTop = isBelow
  let isLetter = quoted > 1
  const isHead = (one) => Boolean(one && ((one.stamp && isChat) || one.sentLine || STAMP_BEHIND.test(textOf(one))))
  for (let i = 0; i < lines.length; i++) {
    const one = lines[i]
    const text = textOf(one)
    if (!text) {
      kept.push(one)
      continue
    }
    // The head of a mail, on one line or broken over two or three.
    if (WROTE_FIRST.test(text) || /(?:wrote|schrieb|écrit|escribió|scritto|schreef|escreveu|skrev)/iu.test(text)) {
      const ends = [0, 1, 2].find((more) => WROTE.test(lines.slice(i, i + more + 1).map(textOf).join(' ')))
      if (ends !== undefined) {
        isLetter = true
        i += ends
        continue
      }
    }
    if (MAIL_HEAD.test(text)) {
      let end = i
      while (MAIL_HEAD.test(textOf(lines[end]))) end++
      if (end - i > 1 && /^\*?(?:from|von|de|da|van) ?:/i.test(text) && isMail(lines.slice(i, end).map(textOf).join('\n'))) {
        i = end - 1
        isLetter = true
        continue
      }
    }
    if (FORWARDED.test(text)) continue
    if (isBelow && isTime(one)) {
      isTop = true
      continue
    }
    if (isTop) {
      isTop = false
      begins = true
      who = isOnlyName(text) ? text : null
      if (who) continue
    }
    if (/\((?:read|delivered)[^()]*\)$/i.test(text) && SENT_LINE.test(text)) {
      isLetter = true
      continue
    }
    if (isTabbed && DATE_ALONE.test(text)) continue
    const weekday = STAMP_WEEKDAY.exec(one.line.text)?.[0]
    if (weekday && isOnlyName(one.line.text.slice(weekday.length).trim()) && nextOf(i)) {
      who = one.line.text.slice(weekday.length).trim()
      begins = true
      continue
    }
    const front = isAfter ? STAMP_AFTER.exec(one.line.text) : isTabbed ? TABBED.exec(one.line.text) : null
    if (front && !HAS_RUN.test(front[1]) && !isDay(lead(front[1]) ?? '')) {
      who = front[1]
      drop(one, front[0].length)
      one.sent = true
      begins = true
    } else if (one.stamp && isChat) {
      drop(one, one.stamp)
      one.sent = true
      who = one.name?.[1] ?? null
      if (one.name) drop(one, one.name[0].length)
      // "[05/01 07:31] Berg, Inga": the message is below.
      else if (!isNamed && nextOf(i) && !nextOf(i).stamp && isOnlyName(textOf(one))) {
        who = textOf(one)
        begins = true
        continue
      } else if (BY_APP.test(one.line.text) || (isNamed && !/\d/.test(one.line.text) && !hasDay(one.line.text))) continue
      begins = true
    } else {
      const behind = STAMP_BEHIND.exec(one.line.text)
      // Alone on its line it is a name, whatever it holds: "Team 5 km, [04.01.2027 09:12]".
      const isAlone = behind && behind[0].length >= one.line.text.trimEnd().length && (!(isDay(lead(behind[1]) ?? '') && /\d/.test(behind[1])) || behinds.get(behind[1]) > 1 || isNameOver(one, behind[1], text))
      if (behind && (isAlone || (!/\d/.test(behind[1]) && !hasDay(behind[1])))) {
        who = behind[1]
        drop(one, behind[0].length)
        one.sent = true
        begins = true
      } else if (one.sentLine) {
        const [, name, day] = one.sentLine
        // "Olga", "09:12": the name stands on the line above.
        const above = kept.at(-1)
        const isName = !name && above && above === lines[i - 1] && !/\d/.test(textOf(above)) && textOf(above).length <= 40 && !wordsOf(textOf(above)).every(isPlanWord) && !isDay(lead(textOf(above)) ?? '')
        // "Hyde Park", "10 Jan, 09:00", "14 km" is a run with its day.
        const next = textOf(nextOf(i))
        const isEvent = isName && HAS_RUN.test(next) && !hasDay(next) && !isWeek(next)
        if ((name || isName) && !isEvent && (nextOf(i) || (day && / [–—] /.test(text))) && (day || isChat || /m\.?\]?$/i.test(text) || senders.get(name) > 1 || isName)) {
          who = name ?? textOf(above)
          if (isName) kept.pop()
          begins = true
          continue
        }
      } else if (/^(?:today|yesterday)$/i.test(text) && isHead(nextOf(i))) continue
    }
    const edited = EDITED.exec(one.line.text)
    if (edited) one.line = part(one.line, 0, edited.index)
    if (isChat && NO_WORDS.test(textOf(one))) continue
    if (FORWARDED.test(textOf(one)) && textOf(one)) continue
    const isFirst = begins && Boolean(textOf(one))
    if (isFirst) {
      begins = false
      isAnswer = ANSWER.test(textOf(one)) || (!hasDay(textOf(one)) && !isWeek(textOf(one)) && WAS_DONE.test(textOf(one)))
    }
    // What is asked or told ends where the plan begins: "Can you do this?", "Tue 5 km".
    if (isAnswer && !isFirst && hasDay(one.line.text)) isAnswer = false
    // A message with only a number in it answers a question.
    // A message with only a day in it stands before its distance: "Tue", "6".
    const last = kept.findLast((line) => textOf(line))
    const isOfDay = last && last.who === who && hasDay(last.line.text) && !/\d/.test(last.line.text) && wordsOf(last.line.text).length === 1
    const isCount = isChat && isFirst && !isOfDay && /^\W*\d{1,3}(?:[.,]\d+)?\W*$/.test(one.line.text)
    // "Sunday 14 km is too much for me" speaks about a run.
    const isAbout = (isChat || isLetter || who !== null) && ABOUT.test(one.line.text) && (one.line.text.match(RUNS_IN) ?? []).length < 2
    one.isSaid = isAnswer || isCount
    one.isAbout = isAbout && !one.isSaid
    if (one.isSaid && one.line.text.trim()) said.push([one.line.from[0], one.line.to.at(-1)])
    // "Hi" needs no row of its own.
    if (isFirst && (isChat || who !== null) && ONLY_HELLO.test(textOf(one))) continue
    one.who = who
    keep(one)
  }
  // Who sends the plan names its days. A number from anybody else in the chat is no run of it: "me too, 7 km".
  // "Tue 6 km is enough" is the plan, unless somebody else has given that day before, or it has no day at all.
  const dayOf = (one) => wordsOf(one.line.text.slice(0, 200)).map((word) => DAY_WORDS[word]).find((day) => day !== undefined)
  kept.forEach((one, i) => {
    if (!one.isAbout) return
    const day = dayOf(one)
    const isPlanned = day === undefined ? !hasDay(kept[i - 1] ? textOf(kept[i - 1]) : '') || HAS_RUN.test(textOf(kept[i - 1])) : kept.some((other) => other !== one && !other.isSaid && (other.who !== one.who || other.depth !== one.depth) && /\d/.test(other.line.text) && dayOf(other) !== undefined && wordsOf(other.line.text).some((word) => DAY_WORDS[word] === day))
    if (!isPlanned) return
    one.isSaid = true
    said.push([one.line.from[0], one.line.to.at(-1)])
  })
  // "Away 12-15 Jan" has a date and no run. "10 Jan" may have its run on the next line.
  const isRunOn = (one, i) => HAS_RUN.test(one.line.text) || !wordsOf(one.line.text).some((word) => !isPlanWord(word) && !ONLY_MONTH.test(word)) || (kept[i + 1]?.who === one.who && HAS_RUN.test(kept[i + 1].line.text))
  const isDated = (one, i) => hasDay(one.line.text) || isWeek(one.line.text) || (HAS_MONTH.test(one.line.text) && isRunOn(one, i))
  const isOfPlan = (one, i) => Boolean(one.who) && !one.isSaid && /\d/.test(one.line.text) && isDated(one, i)
  const isTold = (one) => TOLD.test(one.line.text) && (one.line.text.match(RUNS_IN) ?? []).length < 2
  const plans = kept.filter((one, i) => isOfPlan(one, i) && !isTold(one))
  for (const one of kept) if (one.who && !one.isSaid && isTold(one) && plans.some((other) => other.who !== one.who)) {
    one.isSaid = true
    said.push([one.line.from[0], one.line.to.at(-1)])
  }
  const planners = new Set(kept.filter(isOfPlan).map((one) => one.who))
  if (planners.size) for (const one of kept) if (one.who && !one.isSaid && !planners.has(one.who) && /\d/.test(one.line.text)) said.push([one.line.from[0], one.line.to.at(-1)])
  // A phone number under a mail or in a chat is nobody's business.
  if (isChat || isLetter || who !== null) for (const one of kept) {
    const { text } = one.line
    if (!/\d{2}/.test(text) || HAS_RUN.test(text) || hasDay(text) || text.length > 200 || !text.match(PHONE)?.some((phone) => phone.replace(/\D/g, '').length > 8)) continue
    const left = text.replace(PHONE, '')
    one.line = /[|·•]/.test(text) || !/\p{L}{3}/u.test(left.replace(/(?<!\p{L})(?:tel|phone|mobile?|mobil|handy|cell|office)(?!\p{L})/giu, '')) ? part(one.line, 0, 0) : swap(one.line, PHONE, '')
  }
  // The same plan quoted once more, in the mail before this one.
  const plain = kept.map(textOf)
  const gone = new Set()
  for (let i = 0; i < kept.length; i++) {
    if (!kept[i].depth || kept[i].depth === (kept[i - 1]?.depth ?? 0)) continue
    let end = i
    while (end < kept.length && kept[end].depth === kept[i].depth) end++
    const block = plain.slice(i, end).filter(Boolean)
    const before = plain.slice(0, i).filter(Boolean)
    const at = before.indexOf(block[0])
    if (block.some((line) => /\d/.test(line)) && at >= 0 && block.every((line, k) => before[at + k] === line)) for (let k = i; k < end; k++) gone.add(k)
  }
  const out = { text: '', from: [], to: [] }
  kept.forEach((one, i) => {
    if (gone.has(i)) return
    const { text, from, to } = out.text ? join({ text: '', from: [], to: [out.to.at(-1) ?? 0] }, '\n', one.line) : one.line
    out.text += text
    for (const at of from) out.from.push(at)
    for (const at of out.text === text ? to : to.slice(1)) out.to.push(at)
  })
  return { text: out, said }
}

/**
 * The lines under a plan that explain its marks: "* 3 km of it at tempo" after "7 km*". Only a line that begins with a
 * mark which stands behind a word or a number further up, so a list with stars for its bullets is none.
 */
function footnotes(lines, source) {
  const out = new Set()
  const seen = new Set()
  lines.forEach((line, i) => {
    if (!line.from.length) return
    // A mark at the end of the line is no longer in the cleaned text.
    const end = source.indexOf('\n', line.to.at(-1))
    const raw = source.slice(line.from[0] && source.lastIndexOf('\n', line.from[0] - 1) + 1, end < 0 ? source.length : end).trim()
    const [, mark, rest] = /^(\*{1,3}|[†‡§]{1,2}|[¹²³⁴-⁹]|\(\d\)|\[\d\]) ?([^*]*)$/u.exec(raw) ?? []
    const letter = /^\(?([a-h])[):.] /i.exec(raw)?.[1].toLowerCase()
    if (letter && seen.has(letter)) out.add(i)
    for (const m of raw.matchAll(/(?<=\d(?: ?(?:km|k|mi|miles))? ?)([a-h])(?=[\s|,;)]|$)|\(([a-h])\)/giu)) seen.add((m[1] ?? m[2]).toLowerCase())
    if (mark && seen.has(mark) && !DAYS_AT.test(rest) && !WEEK_AT.test(rest)) out.add(i)
    // "**bold**" has its stars twice, a mark once.
    for (const cell of raw.split(/[|\t]/)) {
      const [, stars] = /^[^*]*[^*\s] ?(\*{1,3})\s*$/.exec(cell) ?? []
      if (stars) seen.add(stars)
    }
    for (const [one] of raw.matchAll(/(?<=[\p{L}\d)] ?)(?:[†‡§]{1,2}|[¹²³⁴-⁹]|\(\d\)|\[\d\])(?![\p{L}\d])/gu)) seen.add(one)
  })
  return out
}

const CELL_WORDS = `rest(?: day)?|off|xt|cross[ -]?train(?:ing)?|strength|parkrun|half marathon|marathon|-+|x(?! ?[\\p{L}\\d])`
const SPACED_CELL = new RegExp(`(?:${CELL_WORDS}|\\d{1,3}(?:[.,]\\d{1,2})?(?:-\\d{1,3}(?:[.,]\\d{1,2})?)? ?(?:kms?|k|miles?|mi|min|mins)?)(?! ?x ?\\d)(?![\\p{L}\\d])(?: |$)`, 'iuy')
const SPACED_NAMED = /^(?:week|wk|w) ?\d/i
const SPACED_WEEK = /(?:(?:week|wk|w) ?)?\d{1,2}(?: |$)/iy

/**
 * A table of weeks and days whose columns are held apart by spaces only, as a PDF gives it: "Week Mon Tue Wed ..." and
 * then "1 Rest 5 km Rest ...". Its columns get a tab when every cell of a row can be told from the next: by wide gaps,
 * or because each is a rest day or a number. The rows that do not fit are `broken`: a run in the wrong day is worse
 * than none.
 */
function spacedTables(lines, source) {
  const broken = new Set()
  const tabs = (line, at) => {
    const cut = new Set(at)
    return { ...line, text: [...Array(line.text.length).keys()].map((i) => (cut.has(i) ? '\t' : line.text[i])).join('') }
  }
  const gaps = (line) => [...line.text.matchAll(/ /g)].map(({ index }) => index).filter((i) => line.to[i] - line.from[i] > 1)
  /** Where the cells stood in the pasted text, counted from the start of their line. */
  const columnsOf = (line, at) => [0, ...at.map((i) => i + 1)].map((i) => line.from[i] - (line.from[0] && source.lastIndexOf('\n', line.from[0] - 1) + 1))
  // All gaps as wide, or every cell under its own name: an empty cell leaves a wider gap and moves the rest.
  const isAligned = (line, wide) => {
    const widths = new Set(wide.map((i) => line.to[i] - line.from[i]))
    const isUnder = head.columns && columnsOf(line, wide).every((col, k) => head.columns.every((other, n) => n === k || Math.abs(col - head.columns[k]) < Math.abs(col - other)))
    if (widths.size !== 1 || isUnder) return Boolean(isUnder)
    // "5 km  easy  Rest": the word may belong to the cell before it, and then a day is missing.
    const isWord = new RegExp(`^(?:${CELL_WORDS})$`, 'iu')
    return [...wide, line.text.length].slice(1).every((end, k) => /\d/.test(line.text.slice(wide[k] + 1, end)) || isWord.test(line.text.slice(wide[k] + 1, end).trim()))
  }
  // The last cell may be as long as the others together. In every row, that is a total that the header does not name.
  const noteSum = (line, at) => {
    const { text } = line
    const values = [...at, text.length].slice(1).map((end, k) => Number(/^\d+(?:[.,]\d+)?/.exec(text.slice(at[k] + 1, end))?.[0].replace(',', '.') ?? 0))
    const sum = values.slice(0, -1).reduce((all, one) => all + one, 0)
    const count = values.filter(Boolean).length
    head.rows.push({ i: line.index, count, isSum: !head.total && count > 2 && Math.abs(values.at(-1) - sum) <= 0.02 * sum })
  }
  const heads = []
  let head = null
  const out = lines.map((line, i) => {
    const text = line.text
    if (!text.trim()) return line
    if (/[\t|;]/.test(text)) {
      head = null
      return line
    }
    if (text.length < 120 && !/\d/.test(text)) {
      const words = text.split(' ')
      const from = WEEK_HEAD.test(words[0]) || /^(?:weeks|wks)$/i.test(words[0]) ? 1 : 0
      const days = words.slice(from).findIndex((word) => DAY_WORDS[label(word)] === undefined)
      const count = days < 0 ? words.length - from : days
      const rest = words.slice(from + count)
      const first = DAY_WORDS[label(words[from] ?? '')]
      if (from && count >= 3 && rest.length <= 1 && rest.every((word) => ASIDE.test(word) || UNIT_HEAD.test(word)) && words.slice(from, from + count).every((word, k) => !k || DAY_WORDS[label(word)] !== first)) {
        const at = [...text.matchAll(/ /g)].map(({ index }) => index)
        head = { width: words.length, total: rest.length > 0, rows: [], columns: gaps(line).length === at.length ? columnsOf(line, at) : null }
        heads.push(head)
        return tabs(line, at)
      }
      // "Week    Long run    Focus", and "Tue    Sun" above "Week 1    6 km    14 km": wide gaps and nothing else.
      const wide = gaps(line)
      const cells = [-1, ...wide].map((at, k) => text.slice(at + 1, wide[k] ?? text.length))
      const isCorner = cells.length > 1 && cells.every(dayCell) && SPACED_NAMED.test(lines.slice(i + 1).find((one) => one.text.trim())?.text ?? '')
      if (wide.length && (isCorner || WEEK_HEAD.test(cells[0]))) {
        const columns = columnsOf(line, wide)
        head = { width: cells.length + (isCorner ? 1 : 0), total: true, rows: [], columns: isCorner ? [0, ...columns] : columns, isWide: true, isCorner }
        const named = tabs(line, wide)
        return isCorner ? { text: `\t${named.text}`, from: [line.from[0], ...line.from], to: [line.from[0], ...line.to] } : named
      }
    }
    if (!head) return line
    SPACED_WEEK.lastIndex = 0
    const week = SPACED_WEEK.exec(text)
    if (!week) {
      head = null
      return line
    }
    const wide = gaps(line)
    if (head.isWide) {
      if (wide.length === head.width - 1 && isAligned(line, wide)) return tabs(line, wide)
      if (!wide.length) head = null
      else if (!head.isCorner) broken.add(i)
      return line
    }
    if (wide.length === head.width - 1 && isAligned(line, wide)) {
      noteSum({ text, index: i }, wide)
      return tabs(line, wide)
    }
    const at = [week[0].length - 1]
    let to = week[0].length
    while (to < text.length) {
      SPACED_CELL.lastIndex = to
      const cell = SPACED_CELL.exec(text)
      if (!cell) break
      to += cell[0].length
      if (to < text.length) at.push(to - 1)
    }
    // "rest 45 min 7 km rest": one day with its time and its distance, or two days? Then another day would be blank.
    const isTwice = /\d ?mins? \d|\d ?(?:kms?|k|miles?|mi) \d{1,3} ?mins?(?!\p{L})/iu.test(text)
    if (to === text.length && at.length === head.width - 1 && !isTwice) {
      noteSum({ text, index: i }, at)
      return tabs(line, at)
    }
    broken.add(i)
    return line
  })
  for (const { rows } of heads) {
    // One short row alone, "6 8 14", says too little.
    if (rows.length && rows.every((row) => row.isSum) && (rows.length > 1 || rows[0].count > 3)) for (const { i } of rows) broken.add(i)
  }
  return { lines: out.map((line, i) => (broken.has(i) ? lines[i] : line)), broken }
}

/** Without a space at its start and end. */
const trimmed = (line) => part(line, line.text.startsWith(' ') ? 1 : 0, line.text.length > 1 && line.text.endsWith(' ') ? line.text.length - 1 : line.text.length)

// "Next week we'll go up to 17 km", further on in a line: a sentence about another week.
const TALK = /[.;!?] ?(?:and |then )?(?:next|last) week,? (?:we|you|i|it|will|is|was)(?!\p{L})/iu
/** Where in a line the plan gives way to what to do if it cannot be followed, and where it goes on: "if tired, 5 km on Friday. Sun 14 km". */
function plannedTo(line, start) {
  const talk = line.slice(start).search(TALK)
  if (talk > 0) {
    const cut = plannedTo(line.slice(0, start + talk), start)
    return cut.end < start + talk ? cut : { end: start + talk, next: line.length }
  }
  for (const hit of line.matchAll(IF_AT)) {
    if (hit.index <= start) continue
    const before = line.slice(start, hit.index)
    // Behind so many words there is no plan any more.
    if (hit.index - start > 2000) break
    if (before.split('(').length !== before.split(')').length || !/\d/.test(before)) continue
    const from = hit.index + hit[0].length
    const rest = line.slice(from, from + 400)
    if (!/\d/.test(rest)) break
    // The condition and what follows from it: "if missed, 10 km on Sunday". "If tired rest; Wed 8 km" has none with a distance.
    const close = rest.search(/[.;!](?!\d)/)
    const sentence = close < 0 ? rest : rest.slice(0, close)
    const comma = sentence.search(/[?,:](?!\d)/)
    const clause = comma < 0 ? sentence : sentence.slice(0, comma)
    const after = comma < 0 ? '' : sentence.slice(comma + 1).trimStart()
    // "if tired rest, Wed 8 km"
    const isNext = IS_DAY.test(after) && (!/^[.!?]/.test(hit[0]) || RESTS.test(clause))
    if (/\d/.test(clause) ? !HAS_DAY.test(clause) : !/\d/.test(after) || isNext) continue
    const next = close < 0 ? '' : rest.slice(close + 1)
    const gap = /^ */.exec(next)[0].length
    return { end: hit.index, next: IS_DAY.test(next.slice(gap)) ? from + close + 1 + gap : line.length }
  }
  return { end: line.length, next: line.length }
}

/** The number of a note, with its dot or bracket: only words may follow it, all the way to the end. */
const NOTE_NUMBER = /^\d{1,2}[.)] ?(?=\p{L}[^\d|\t]*$)/u

/**
 * Lines that begin with 1, 2, 3 and so on: `weeks` when each of them is a week ("1: 5k, 8k, 12k", or a 1 on a line of
 * its own above its runs), or else a list, whose numbers are no distances. Null when they do not count from 1.
 */
function countedLines(lines) {
  if (lines.some((line) => WEEK_AT.test(line.replace(BULLET, '')) || WEEKS_LEFT.test(line) || line.includes('\t') || line.includes('|'))) return null
  const all = lines.map((line, i) => ({ i, m: NUMBERED.exec(line.replace(BULLET, '')), line: line.replace(BULLET, '') })).filter(({ line }) => line.trim())
  const found = all.filter(({ m }) => m)
  if (found.length < 2 || !found.every(({ m }, k) => Number(m[1]) === k + 1)) return null
  const rest = found.map(({ m, line }) => tokens(line.slice(m[0].length)))
  const alone = rest.every((toks) => !toks.length)
  // A number alone on its line is a week only when the runs under it say their unit.
  const under = all.filter(({ m }) => !m).map(({ line }) => tokens(line)).filter((toks) => toks.some((tok) => tok.t === 'num'))
  const weeks = alone
    ? all[0].m && under.length >= found.length && under.every((toks) => toks.some((tok) => tok.t === 'word' && UNITS[tok.w]))
    : rest.filter((toks) => toks.filter((tok) => tok.t === 'num').length > 1 && toks.some((tok) => (tok.t === 'sep' && WEEK_SPLIT.has(tok.c)) || (tok.t === 'word' && DAY_WORDS[tok.w] !== undefined))).length * 2 >= found.length
  if (alone && !weeks) return null
  return { weeks: Boolean(weeks), at: new Map(found.map(({ i }, k) => [i, k + 1])), single: !weeks && !rest.some((toks) => toks.some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)) }
}

/** Where the next week begins inside a line: "Week 1: ..., Week 2: ...". */
function weekCuts(line) {
  const cuts = []
  const first = WEEK_AT.exec(line.replace(BULLET, ''))
  // Null until the first week is found, in a line that begins with other words.
  let last = first ? Number(first[1]) : null
  for (const m of line.matchAll(/(?:(?:week|wk) ?#?|w(?=\d{1,2}(?: ?[:)]| \d)))(\d{1,2})(?!\d)/gi)) {
    if ((last !== null && Number(m[1]) !== last + 1) || !m.index || /[\p{L}(]/u.test(line[m.index - 1]) || OTHER_WEEK.test(line.slice(Math.max(0, m.index - 8), m.index))) continue
    last = Number(m[1])
    cuts.push(m.index)
  }
  const more = [...line.matchAll(WEEK_ON_CUT)].map((m) => m.index)
  return [...(first || cuts.length > 1 ? cuts : []), ...more].sort((a, b) => a - b)
}

// "Plan starts Mon 4 Jan", "Start date: 2027-01-04", "From 4th January". Group 1 is there for "from", which says it only when nothing follows the date.
const START_AT = /(?<!\p{L})(?:(?:starting|commencing|beginning|start(?:s|ed)?|begins?|kicks? off|commences)(?: (?:date|day))?(?: (?:is|on|from))?|(from))(?: the)?(?: week (?:of|commencing|beginning)| w\/?[cb])?\s*[:|=-]?\s*/giu
// Whose start it is: the plan's, or that of a week with its number. Not a race's, a group's or a month's.
const STARTER = /(?:^|(?<![\p{L}-]))(?:plan|programme?|schedule|(?:^|(?:the|your|our|my|this) |(?:marathon|running|race) )training|(?<![\d,&+-] ?)(?:week|wk|w) ?(\d{1,2}))(?: (?:will|to|is|runs?))?[ :]*$/iu
const PLAN_WORD = /(?<!\p{L})(?:plan|programme?|schedule|training|weeks?|wks?)(?!\p{L})/iu
// What else has a day on which it starts.
const OTHER_START = /(?<!\p{L})(?:race|event|marathon|parkrun|10k|5k|trail|expo|competition)(?!\p{L})/iu
// What makes a start unsure, or that of somebody or something else.
const NO_START = /(?<!\p{L})(?:if|or|not|no|don'?t|was|moved?|now|instead|next|last|previous|old|again|maybe|about|around|injur\p{L}*|ill(?:ness)?|sick|pain|hurts?|physio|doctor|rehab|medic\p{L}*|tablets?|flu|fever|surgery|pregnan\p{L}*|job|work|holidays?)(?!\p{L})|\?/iu
const NEW_DAY = /(?<!\p{L})(?:moved?|postponed|pushed|delayed|instead|sorry|correction|changed?|actually)(?!\p{L})/iu
// A line that gives the start holds these words and no other, so nothing about a person, a job or another event is taken for it.
const AT_START = set('hi hello hey dear thanks thank cheers namaste welcome regards enjoy good great morning evening luck well done all everyone everybody team folks guys runners coach you your our my we the a to for of is are here s and have fun very much so soon see there any questions question just shout ask me know let ' +
  'plan programme program schedule training half full marathon run runs running easy beginner beginners novice intermediate advanced couch sub hour hours start starts starting begin begins beginning date commencing commences kick kicks off race day on from until till end ends finish finishes with week weeks wk wks w km k at am pm will in it')
const SOME_DATE = new RegExp(`\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?|\\d{1,2}(?:st|nd|rd|th)?(?: of)?[ -](?:${MONTH})(?!\\p{L})|(?<!\\p{L})(?:${MONTH})\\.? \\d{1,2}(?:st|nd|rd|th)?`, 'giu')
const SOME_DATE_IN = new RegExp(SOME_DATE.source, 'iu')
// The day of the race, or the last day of the plan.
const END_DAY = new RegExp(`(?<!\\p{L})(?:race|marathon|half|ends?|ending|finish(?:es)?|to|until|till)(?!\\p{L})[^\\p{L}\\d]*(?:(?:day|date|is|on|the|${DAY_WORD})(?!\\p{L})[^\\p{L}\\d]*){0,3}$`, 'iu')
const NAMED_RACE = /(?<!\p{L})(?:\p{Lu}[\p{L}\u2019']+ ){1,3}(?=(?:[Hh]alf )?[Mm]arathon(?!\p{L}))/gu
const NAME_MET = /(?<!\p{L})(hi|hello|hey|dear|thanks|cheers|regards),? \p{L}{2,}(?= *(?:[,.!:]|-|$))/giu

/** Whether the words of `text` are all among those a start stands with. Another day in it must be that of the race or the end. */
function isOnlyStart(text, anyDay = false) {
  const plain = text.replace(NAME_MET, '$1').replace(NAMED_RACE, '')
  for (const m of anyDay ? [] : plain.matchAll(SOME_DATE)) if (!END_DAY.test(plain.slice(0, m.index))) return false
  return [...plain.replace(SOME_DATE, ' ').toLowerCase().matchAll(/\p{L}+/gu)].every(([word]) => AT_START.has(word) || ORDINAL.has(word) || DAY_WORDS[word] !== undefined)
}
// "HM BATCH - 16 WEEK PLAN", "JAYANAGAR JAGUARS HM GROUP": a heading that names the plan or those who follow it.
const HEADED = /(?<!\p{L})(?:plan|programme?|schedule|training|batch|group)(?!\p{L})/iu
const HEADING_WORDS = set('batch group hm fm runner below')
const HEAD_RUNS = /(?<!\p{L})(?:hm|fm|half|marathon|(?:5|10|21|42)(?:\.\d)? ?k|runn(?:ers?|ing))(?![\p{L}\d])/iu
// A batch of another kind, or the plan of somebody else.
const NOT_RUNNING = /(?<!\p{L})(?:yoga|zumba|pilates|gym|strength|swim\p{L}*|cycl\p{L}*|bike|triathlon|walk\p{L}*|meals?|diet|food|nutrition|keto|fast(?:ing)?|ramadan|weight|payments?|fees?|fund\p{L}*|travel|trip|tour|hotel|expo|dinner|party|recovery|post|after|her|his|their|son|daughter|wife|husband|kids?|school|college|office|volunteers?|pacers?|crew|support|registrations?|sale|race|event|trail|competition|parkrun)(?!\p{L})|(?<!runner|beginner)['\u2019]s(?!\p{L})|(?<!\p{L})group [a-z](?!\p{L})/iu
// What a new sentence behind the day must not hold: another start, another batch, or a doubt about the day.
const NOT_BEHIND = /(?<!\p{L})(?:start\p{L}*|begin(?:s|ning)?|commenc\p{L}*|from|join\p{L}*|batch(?:es)?|groups?|later|earlier|following|tentative\p{L}*|tb[acd]|confirm\p{L}*|subject|depend\p{L}*|unless|but|except|only|cancel\p{L}*|shift\p{L}*|resched\p{L}*|wait|update|first|after|exact|when|(?<!race )(?:date|day)|nahin?|shayad|hr|office|interview|exams?|school|college)(?!\p{L})|(?<![\d:.])\d{1,2}(?:st|nd|rd|th)(?!\p{L})/iu
// "Monday 11", "Tuesday for beginners"
const DAY_NUMBER = new RegExp(`(?<!\\p{L})${DAY_WORD}(?: for(?!\\p{L})| ?\\d{1,2})(?![\\d:.]| ?(?:k|kms?|am|pm|mi|miles?|mins?)(?!\\p{L}))`, 'iu')
// What such a sentence begins with when it is about the runs: where, when, what to bring.
const ABOUT_RUNS = new RegExp(`^[^\\p{L}\\d]*(?:reporting|report at|timings?|time|venue|place|location|meet(?:ing point)?|assembl[ey]|parking|carry|bring|wear|hydrate|drink|sleep|stretch|warm ?up|shoes|contact|call|long runs?|easy runs?|all runs|strength|please (?:be|come|carry|bring|reach)|any doubts?|let.?s go|${DAY_WORD})(?!\\p{L})`, 'iu')
// "Half 11 Jan" under the name of a batch may be when those of the half start.
const HALF_ON = new RegExp(`(?<!\\p{L})(?:half|full|marathon)[ :-]*(?:${DAY_WORD}[ ,]*)?\\d`, 'iu')
const RACE_ON = new RegExp(`(?<!\\p{L})(?:race|ends?|finish(?:es)?)(?: day| date)?(?: is)?(?: on)?[ :-]*(?:${DAY_WORD}[ ,]*)?$`, 'iu')

function isPlanHead(text) {
  if (text.length > 120 || !HEADED.test(text) || NO_START.test(text) || NOT_RUNNING.test(text) || SOME_DATE_IN.test(text)) return false
  const isKnown = (part) => [...part.toLowerCase().matchAll(/\p{L}+/gu)].every(([word]) => AT_START.has(word) || HEADING_WORDS.has(word) || DAY_WORDS[word] !== undefined)
  if (isKnown(text)) return /\p{L}[^\p{L}]+\p{L}/u.test(text)
  // The name of a club or a town stands before what they run for.
  const run = HEAD_RUNS.exec(text)
  return run !== null && isKnown(text.slice(run.index + run[0].length))
}

/** Whether `after`, which stands behind the day of a plan with a name, goes on about the plan: "Reporting 5:15 AM Cubbon Park. Carry water." */
function goesOn(after) {
  const [, same, behind] = /^([^.!;|]*?)(?:[.!;|]|(?:^|,? )(?=(?:reporting|report at|timings?|venue|assembl[ey]|meet)(?!\p{L}))|$)(.*)$/isu.exec(after)
  // "5.30 AM" is no day.
  const more = behind.replace(/(?<!\d)\d{1,2}[.:]\d{2} ?[ap]m(?!\p{L})/giu, ' ')
  if (!isOnlyStart(same) || NOT_BEHIND.test(more) || NEW_DAY.test(more) || DAY_NUMBER.test(more.replace(SOME_DATE, ',')) || ![...more.matchAll(SOME_DATE)].every((m) => RACE_ON.test(more.slice(0, m.index)))) return false
  return more.split(/[.!;|]/).every((part) => isOnlyStart(part) || ABOUT_RUNS.test(part))
}
// The weekday behind the date: "4 January (Monday)", and not that of the first run, as in "Week 3 starts 18 Jan: Tue 5 km".
const DAY_BEHIND = new RegExp(`^\\(?(${DAY_WORD})(?!\\p{L})(?:\\)|[.;]|\\s*$)`, 'iu')

/**
 * The day on which the plan says that it starts, outside its weeks: `{ week, y, m, d, dow }`, `dow` being the weekday beside it. It is
 * given as `said`, with the `line` it stands on. Null
 * when it gives two days, when the day could be 4 January and 1 April, or when the weekday beside it is another one. `on` has
 * the lines its runs and days stand on, `run` the line of the first distance.
 */
function startSaid(lines, on, run) {
  const found = []
  const unsure = []
  const [first, last] = [Math.min(...on), Math.max(...on)]
  // The week of the last heading, and its line.
  let under = null
  let head = 0
  let above = ''
  lines.forEach((line, i) => {
    const named = /^\W*(?:week|wk|w) ?(\d{1,2})(?![\d-])/iu.exec(line)
    if (named) [under, head] = [Number(named[1]), i + 1]
    // A line this long says more than when the plan starts.
    for (const m of line.length > 600 ? [] : line.matchAll(START_AT)) {
      const behind = line.slice(m.index + m[0].length, m.index + m[0].length + 100)
      let rest = behind
      const lead = DAY_LEAD.exec(rest)
      if (lead) rest = rest.slice(lead[0].length).replace(/^the /i, '')
      const form = DATES.find((one) => one.test(rest))
      const at = form && dateAt(rest)
      if (!at) continue
      const tail = rest.slice(0, at.len)
      rest = rest.slice(at.len)
      // "Start 5/10 easy" is no date.
      if (at.date.a !== undefined && at.date.y === null && !lead && /^[\p{L}\d]/u.test(rest)) continue
      if (m[1] && /^[\p{L}\d]/u.test(rest) && !/^(?:to|until|till)(?!\p{L})/iu.test(rest)) continue
      const before = line.slice(Math.max(0, m.index - 200), m.index)
      const clause = before.slice(before.search(/[^.;,()[\]|\t!?:*#_>\u2022]*$/)).replace(/^[\s-]+|[\s-]+$/g, '')
      const whose = STARTER.exec(clause) ?? PLAN_ONLY.exec(clause)
      const isWeek = Boolean(whose?.[1]) || (named && !whose)
      const after = line.slice(m.index + m[0].length + behind.length - rest.length)
      // Under the runs a heading is that of the next plan.
      const isAbove = i < run
      const headed = isAbove && (before.trim() ? before.split(/[.!:|]/).some(isPlanHead) : isPlanHead(above))
      const isBefore = isOnlyStart(before) || (isAbove && before.split(/[.!:|]/).every((part) => isOnlyStart(part) || isPlanHead(part)))
      // "Week 3 starts 18 Jan: Tue 5 km easy": what stands behind it are the runs of the week.
      const isAfter = isWeek ? !SOME_DATE_IN.test(after) : (isOnlyStart(after) && !(headed && HALF_ON.test(after)) && !DAY_NUMBER.test(after.replace(SOME_DATE, ','))) || (isAbove && (whose || headed) && goesOn((/\.\s*$/.test(tail) ? '.' : '') + after))
      const isSure = !NO_START.test(line) && isBefore && isAfter && !(/ed/i.test(m[0]) && (!whose || /training$/i.test(clause)))
      if (!isSure) {
        // "Plan starts 4 Jan", and "Actually the plan starts 11 Jan" on another line.
        if ((whose || headed || (isAbove && !before.trim() && HEADED.test(above) && HEAD_RUNS.test(above))) && !/(?<!\p{L})(?:next|then|after)(?!\p{L})/iu.test(line)) unsure.push(at.date)
        continue
      }
      if (!whose && !/^(?:(?:we|you|will)(?: |$))*$/i.test(clause)) continue
      if (!whose && !headed && OTHER_START.test(before) && !PLAN_WORD.test(before)) continue
      // "Pune Half Marathon" on a line of its own, and "Starts 25 April" under it. "New job" or "Injured" above it.
      if (!whose && !headed && !before.trim() && !on.includes(i) && ((!/date/i.test(m[0]) && OTHER_START.test(above) && !PLAN_WORD.test(above)) || NO_START.test(above) || !isOnlyStart(above, true))) continue
      // Under the last week a plan of another kind is the next one.
      if (i + 1 > last && !/^(?:(?:the|this|your|our|my) )?(?:plan|programme?|schedule)?$/i.test(clause) && !isWeek) continue
      let week = whose?.[1] ? Number(whose[1]) : 1
      if (!whose) {
        if (named || (under !== null && !on.some((row) => row >= head && row <= i))) week = under
        else if (i + 1 > first && !(i + 1 > last && /date/i.test(m[0]))) {
          // "FM BATCH" and its own start, above the first week.
          if (isAbove) unsure.push(at.date)
          continue
        }
      }
      if (/^(?:or|and)(?!\p{L})|^\//iu.test(rest) || (!/[,.] ?$/.test(tail) && OTHER_START.test(rest.split(/[,.;|\t]/, 1)[0]))) continue
      const day = lead?.[0] ?? DAY_BEHIND.exec(rest)?.[1]
      found.push({ line: i + 1, week, date: at.date, dow: day ? DAY_WORDS[day.toLowerCase().replace(/[^\p{L}]/gu, '')] : undefined })
    }
    if (line.trim()) above = line
  })
  if (!found.length || unsure.some((date) => JSON.stringify(date) !== JSON.stringify(found[0].date))) return { said: null }
  // "Sorry, moved to 11 Jan"
  if (lines.some((line, i) => NEW_DAY.test(line) && SOME_DATE_IN.test(line) && !on.includes(i + 1))) return { said: null }
  const { week, date, dow, line } = found[0]
  const dayIn = (one) => Date.UTC(2001, one.m - 1, one.d) / 86400000
  // "Plan starts 4 Jan" and "Week 2 starts 18 Jan" do not go together.
  const isOther = (one) => {
    if (one.date.a !== undefined || date.a !== undefined) return one.week !== week || JSON.stringify(one.date) !== JSON.stringify(date)
    const off = (((dayIn(one.date) - dayIn(date) - 7 * (one.week - week)) % 365) + 365) % 365
    return one.week === week ? off > 0 : off > 6 && off < 359
  }
  if (found.some((one, i) => i && isOther(one))) return { said: null }
  const { y } = date
  const days = (date.a === undefined ? [date] : date.a === date.b ? [{ m: date.a, d: date.b }] : [{ m: date.b, d: date.a }, { m: date.a, d: date.b }]).filter(({ m, d }) => {
    if (!realDay({ m, d })) return false
    // With no year, 29 February may be a day.
    const on = new Date(Date.UTC(y ?? 2000, m - 1, d))
    return on.getUTCDate() === d && (y === null || dow === undefined || (on.getUTCDay() + 6) % 7 === dow)
  })
  const said = days.length === 1 ? { week, y, m: days[0].m, d: days[0].d, ...(dow !== undefined && { dow }) } : null
  return { said, line }
}

/** How many days `date` is after the day a plan starts, for each way to read the two. None when no year makes them fit. */
function daysAfter(said, date) {
  const days = date.a === undefined ? [date] : [{ m: date.b, d: date.a }, { m: date.a, d: date.b }]
  const pairs = said.y !== null ? (date.y !== null ? [[said.y, date.y]] : [[said.y, said.y], [said.y, said.y + 1]])
    : date.y !== null ? [[date.y, date.y], [date.y - 1, date.y]]
      // No year anywhere: one of 365 days and one of 366, and the plan may run into the next.
      : [[2001, 2001], [2004, 2004], [2001, 2002], [2003, 2004]]
  return days.flatMap(({ m, d }) => (realDay({ m, d }) ? pairs : []).flatMap(([from, to]) => {
    const begin = new Date(Date.UTC(from, said.m - 1, said.d))
    if (said.dow !== undefined && (said.y !== null || date.y !== null) && (begin.getUTCDay() + 6) % 7 !== said.dow) return []
    const after = (Date.UTC(to, m - 1, d) - begin) / 86400000
    return after > 366 ? [] : [after]
  }))
}

// Lines that hold no run and need no word about it. Every word must be one of these, so "Good luck, run easy" is still shown.
const CIVIL = set('hi hello hey dear thanks thank cheers namaste welcome regards enjoy congrats congratulations morning evening afternoon luck done shout questions question fun happy')
const POLITE = set('hi hello hey dear thanks thank cheers namaste welcome regards enjoy congrats congratulations good great morning evening afternoon luck well done all everyone everybody team folks guys runners runner coach you your yours ' +
  'my our we me i and the a to for of is are here s plan new year happy have fun best kind warm wishes many very much so soon see any question questions just shout ask let know if need anything')
const ACTIVITY = /(?<!\p{L})(?:strength(?: and conditioning)?|s&c|gym|yoga|pilates|core|mobility|stretch(?:es|ing)?|swim(?:ming)?|cycling|weights|massage|foam rolling|rest(?:ing)?|cross[ -]?training)(?!\p{L})/giu
const BESIDE_ACTIVITY = set('training session class work day day’s days off and or full body upper lower light easy gentle optional at home the in only')
const PLAN_STARTS = set('plan programme program schedule training half marathon beginner beginners starts start begins date')
const EACH_WORD = /\p{L}+/gu

/** Each row by where it stands in the plan, so that a correction kept for it is never that of another line, day or week (planedits.js). */
function nameRows(rows) {
  const places = new Map()
  for (const [order, row] of rows.entries()) {
    row.order = order
    const place = `l${row.line}w${row.week}d${row.pos ?? '-'}`
    places.set(place, [...(places.get(place) ?? []), row])
  }
  for (const [place, list] of places) list.forEach((row, i) => Object.assign(row, { was: row.id, id: `${place}n${i + 1}of${list.length}` }))
}

/** What stands behind the date of a match of START_AT, or null when there is no date. */
function dayBehind(text, m) {
  const rest = text.slice(m.index + m[0].length).replace(DAY_LEAD, '').replace(/^the /i, '')
  const at = DATES.some((form) => form.test(rest)) ? dateAt(rest) : null
  return at && (rest.slice(at.len).trim() || ' ')
}

/** Whether an unread line is surely no run. `startLine` is the line that says when the plan starts. */
function isQuiet(row, startLine, lines) {
  // Of "Tue 5 km, Thu strength" only what stands beside the Thursday.
  let text = row.own && row.line !== startLine ? lines[row.line - 1].slice(...row.own) : row.text
  if (row.line === startLine) {
    // What is left without the day itself.
    const [hit] = [...text.matchAll(START_AT)].filter((m) => dayBehind(text, m))
    if (!hit) return false
    text = `${text.slice(0, hit.index)} ${dayBehind(text, hit)}`
    if (/[\p{N}…]/u.test(text)) return false
    return [...text.toLowerCase().matchAll(EACH_WORD)].every(([word]) => POLITE.has(word) || PLAN_STARTS.has(word) || DAY_WORDS[word] !== undefined) || isPolite(text)
  }
  if (![WHY.none, WHY.notRun, WHY.heading, WHY.time].includes(row.why)) return false
  // "Strength 30 min": the time is that of the strength work.
  const left = text.replace(ACTIVITY, ' ')
  const bare = left === text ? text : text.replace(/(?<![\p{L}\p{N}.,:/-])\d{1,3} ?(?:min|mins|minutes)(?!\p{L})/giu, ' ')
  if (/[\p{N}…]/u.test(bare)) return false
  if (left !== text) return [...bare.replace(ACTIVITY, ' ').toLowerCase().matchAll(EACH_WORD)].every(([word]) => BESIDE_ACTIVITY.has(word) || DAY_WORDS[word] !== undefined)
  // "Sun: Good luck!" is the day of the race.
  return row.dow === null && !row.date && isPolite(text)
}
/** "Hi Sam, here is your plan!" The name after a greeting may be any word with a capital. */
function isPolite(text) {
  const words = [...text.replace(/(?<!\p{L})(?:hi|hello|hey|dear|thanks|cheers|regards),? \p{Lu}\p{Ll}+(?= *(?:[,.!:]|-|$))/giu, (said) => (KNOWN.has(said.split(' ').at(-1).toLowerCase()) ? said : ' hi ')).toLowerCase().matchAll(EACH_WORD)].map(([word]) => word)
  return words.some((word) => CIVIL.has(word)) && words.every((word) => POLITE.has(word))
}
// "Half plan (12 weeks) from 4 Jan", "16 week plan for beginners starting 4 Jan".
const PLAN_ONLY = /(?<!\p{L})(?:plan|programme?|schedule)(?: for [\p{L} ]{1,30})?$/iu

/**
 * readPlan(text, { unit, dateOrder, beside, m }) -> { text, rows, quiet, lines, unit, needsUnit, needsM, m, needsDateOrder, needsWeeks, needsBeside, beside, dateOrder, starts, countdown, restarts, missing, twice, cut, rests }
 *
 * `rows` are in the order of the text. A row with `dist` is a run: `week` (as written, or counted), `pos` (0 to 6,
 * its place in the week, or null when the plan names no day), `dow` (the weekday it names, or null), `when` (its date
 * as words, when the plan is dated), `dist` in `unit`, `named` ('half' or 'marathon'), `race`, and `notes` on how it
 * was read. `line` and `span` are where its distance stands in `lines`, the text as it was read, and `at` where it
 * stands in `text`, the text as it was pasted. A row with
 * `dist: null` was not checked, and `why` says why. `unit` of a row is null when the plan gave a bare number; then
 * `needsUnit` is true until the caller passes `unit`. The top-level `unit` is the one most of the plan is written in.
 *
 * `needsBeside`: "Week 1: 40 km, Week 2: 44 km" and no word that says whether that is the longest run of the week or all
 * of it. The two give opposite answers, so the caller asks, and passes `beside` as 'longest' or 'total'.
 * `needsM`: "2.5 m run" may be miles, so the caller asks, and passes `m` as 'miles', 'minutes' or 'metres'.
 * `needsWeeks`: many runs and nothing that says when they are. `countdown`: the plan counts its weeks down ("12 weeks
 * to go"), and the number is what its first week is called; here that week is week 1. `restarts`: the plan starts
 * again at week 1, as after "Month 2", and here the weeks count on. `starts`: `{ week, y, m, d }`, the day a week of a
 * plan with dates begins on, `y` being null when no year is written. `is: 'end'` is there when
 * it is the last day of that week ("Week ending"), and `is: 'bare'` when nothing says which of the two it is. `dow` is there when the
 * day comes from words ("Plan starts Mon 4 Jan") that name its weekday too. Null when the plan does not say, or says it in two ways.
 * `missing`: why no run at all was read, where one reason holds for most lines: 'times' or 'groups'. `twice`: one of the two halves
 * of a text that holds the same plan two times. `training` of a row is there when its words say that it is no race.
 */
export function readPlan(text, { unit: askedUnit = null, dateOrder: askedOrder = null, beside: askedBeside = null, m = null } = {}) {
  const source = String(text ?? '')
  const { text: sent, said } = fromChat(swapAll(asPasted(withinLimit(source)), [[LINK_ALONE, 'link'], [LINK, '']]))
  const cleaned = countedHeads(clean(sent))
  const all = splitLines(m === 'miles' ? swap(cleaned, SMALL_M, (found, figure, space) => (Number(figure.replace(',', '.')) <= MOST_MILES ? `${figure}${space}mi` : found)) : cleaned)
  const joined = joinWrapped(joinQuoted(all.slice(0, MAX_LINES).map((line) => (CALENDAR_LINE.test(line.text) ? part(line, 0, 0) : line))))
  const notes = footnotes(joined, source)
  // "Did 5 km today", "Can I do 10 km instead?"
  for (const [from, to] of said) joined.forEach((line, i) => { if (line.from[0] >= from && line.from[0] < to) notes.add(i) })
  const { lines: pasted, broken } = spacedTables(letterDays(shortDays(letterDays(joined.map(trimmed), true), source)), source)
  const lines = pasted.map((line) => line.text)
  const counted = countedLines(lines)
  // "1. Run this one slowly" under a plan is a note: its number stands before words only, and is no distance.
  if (!counted) lines.forEach((line, i) => { if (NOTE_NUMBER.test(line)) lines[i] = line.replace(NOTE_NUMBER, (mark) => '-'.padEnd(mark.length)) })
  let rows = []
  // `given` and `givenDate`: a day or a date on a line of its own names the lines under it. `fresh`: the week was named
  // on the line above, so a table that starts here is of that week. `anchor`: the last week named by its first day.
  const ctx = { week: 1, weekSeen: false, given: null, givenDate: null, lastDow: null, marked: false, fresh: false, anchor: null, unplaced: false, full: false, totals: false, placed: false, sides: false, groups: [] }
  // The first week that is named with its first day.
  let starts = null
  const begun = []
  const begins = (week, date, is) => {
    if (!date) return
    begun.push({ week, date, is })
    starts ??= begun[0]
  }
  // Every place where the text itself names a week, in order.
  const marks = []
  let head = null
  let table = null
  let rests = 0
  let hint = null

  const put = (lineNo, text, week, scopes, date, more = {}) => {
    const made = []
    let rested = false
    if (text.length > MAX_SHOWN) text = `${text.slice(0, MAX_SHOWN).trimEnd()}…`
    for (const scope of scopes) {
      if (rows.length + made.length >= MAX_RUNS) {
        ctx.full = true
        break
      }
      const whole = readScope(scope.toks, scope.kind, ctx.marked || scope.kind === 'day')
      const read = scope.why ? { runs: [], why: scope.why } : ctx.sides && scope.kind === 'day' && whole.runs.length > 1 ? { runs: [], why: WHY.choices } : whole
      rested ||= Boolean(read.rest)
      if (read.why) made.push({ week, dow: scope.dow, dist: null, why: read.why, own: scope.dow !== null && scope.toks.length ? [scope.toks[0].a, scope.toks.at(-1).b] : null })
      // "Sat + Sun: 20 km + 15 km": as many runs as days are one for each day, in order.
      const each = scope.all?.length > 1 && read.runs.length === scope.all.length
      for (const [i, run] of read.runs.entries()) {
        if (each && scope.note === NOTE.each && scope.all[i] !== scope.dow) continue
        made.push({ week, dow: each ? scope.all[i] : scope.dow, ...run, notes: scope.note && !each ? [...run.notes, scope.note] : run.notes.filter((note) => !each || note !== NOTE.several), why: null })
      }
      // "10 miles, make it 11 if it feels good": the run stands, and what was said about it is listed.
      if (read.also) made.push({ week, dow: scope.dow, dist: null, why: WHY.remark })
    }
    let runs = made.filter((row) => row.dist !== null)
    const drop = (row, why) => Object.assign(row, { dist: null, why, race: false, notes: [] })
    const last = runs.at(-1)
    const others = runs.slice(0, -1)
    const sum = others.reduce((all, row) => all + inKm(row), 0)
    // "Tue 5 km, Thu 6 km, Sun 12 km, 23 km" and "..., Sun 6 x 800 m, 30 km total": the last one is the week's.
    if (new Set(others.map((row) => row.dow)).size > 1 && last.dow !== null) {
      if ((last.total && inKm(last) >= sum) || (last.dow === others.at(-1).dow && last.plain && inKm(last) >= 0.98 * sum)) drop(last, WHY.weekTotal)
    }
    // "WU 2 km, 5 km @ 4:40, CD 2 km": what stands between the two is a part as well.
    const sides = runs.map((row, k) => (row.dist !== null && row.side && row.dow === null ? k : -1)).filter((k) => k >= 0)
    if (sides.length > 1) for (const row of runs.slice(sides[0], sides.at(-1) + 1)) if (row.dist !== null && row.dow === null && !row.long) drop(row, WHY.parts)
    // "Week 1: 3 km warm up, 5 km tempo": the warm-up is no run of the week.
    for (const row of runs) if (row.dist !== null && row.side && row.dow === null && scopes.length > 1) drop(row, WHY.parts)
    runs = made.filter((row) => row.dist !== null)
    // A day that is named is never left out without a word. Of the rest, a piece with no distance in it ("relaxed") is
    // only a remark beside a run.
    const kept = made.filter((row, k) => row.dist !== null || row.dow !== null || (runs.length ? row.why !== WHY.none : k === 0))
    if (!kept.length && rested) rests++
    if (kept.some((row) => row.dist !== null && row.dow !== null)) ctx.placed = true
    const mark = ctx.marked && marks.length ? marks.length - 1 : null
    kept.forEach((row, k) => rows.push({ id: `${lineNo}.${rows.length}.${k}`, line: lineNo, text, pos: row.dow, when: null, date, mark, early: !ctx.marked, ...row, ...more }))
    return kept
  }
  const name = (week) => {
    marks.push(week)
    ctx.marked = true
  }

  const readCell = (lineNo, cell, week, group, date = null, note = null) => {
    if (RESTING.test(cell.text)) return void (cell.text && rests++)
    if (cell.why) return void rows.push({ id: `${cell.line ?? lineNo}.${rows.length}.0`, line: cell.line ?? lineNo, text: cell.text.slice(0, MAX_SHOWN), pos: group?.days[0] ?? null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week, dow: group?.days[0] ?? null, dist: null, why: cell.why })
    const before = rows.length
    put(cell.line ?? lineNo, cell.text, week, scopesOf(tokens(cell.text, cell.at, true), group ?? (date ? NO_DAY : null)), date)
    if (note) for (const row of rows.slice(before)) if (row.dist !== null) row.notes.push(note)
  }

  // Dates across the top: a run stands under its date, so the table is read down its columns once it is whole.
  const finish = () => {
    if (table?.kind === 'dates') {
      const byDay = table.held.length > 0 && table.held.every(({ cells }) => dayCell(cells[0].text))
      table.cols.forEach((date, i) => {
        if (!date) return
        if (byDay) name(table.cols.slice(0, i + 1).filter(Boolean).length)
        for (const { lineNo, cells } of table.held) if (cells[i]) readCell(lineNo, cells[i], byDay ? marks.at(-1) : 1, byDay ? dayCell(cells[0].text) : null, byDay ? null : date)
      })
    }
    table = null
  }

  /** The week that starts on `date`. */
  const weekFrom = (date, next) => {
    const week = ctx.anchor ? ctx.anchor.week + weeksApart(ctx.anchor.date, date) : next
    ctx.anchor = { week, date }
    return week
  }

  /** A line with runs in it that we cannot place: shown whole, and not checked. */
  const notPlaced = (lineNo, cells, week, why) => {
    if (!cells.slice(1).some((cell) => /\d/.test(cell.text))) return
    rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: cells.map((cell) => cell.text).filter(Boolean).join(', ').slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week, dow: null, dist: null, why })
  }

  const readRow = (lineNo, cells) => {
    if (TOTAL_ROW.test(cells.find((cell) => cell.text)?.text ?? '')) return
    // "Week 2" alone in a row of a list names the week of the rows under it.
    const alone = cells.filter((cell) => cell.text)
    const heading = table.kind === 'list' && alone.length === 1 ? WEEK_AT.exec(alone[0].text) : null
    if (heading && !/\d/.test(alone[0].text.slice(heading[0].length).replace(/\([^()]*\)/, ''))) {
      table.at = Number(heading[1])
      table.lastDow = null
      name(table.at)
      return
    }
    const whose = table.whose < 0 ? '' : cells[table.whose]?.text
    // "Plan: Easy" says what the run is, "Plan: B" whose it is.
    if (whose && (!table.ofPlan || isLevelHead(whose) || /^\d$/.test(whose))) ctx.groups.push({ line: lineNo, mark: marks.length, name: label(whose), inWeek: true, isRow: table.kind === 'days' && (table.weekCol < 0 || table.weekCol === table.whose) })
    // The days of the month in the first row of a calendar.
    if (table.kind === 'days') {
      const nums = table.cols.map((group, i) => (group ? cells[i]?.text : null)).filter(Boolean)
      if (nums.length >= 4 && nums.every((one, i) => /^\d{1,2}$/.test(one) && (!i || Number(one) === Number(nums[i - 1]) + 1 || (one === '1' && Number(nums[i - 1]) >= 28)))) return
    }
    if (table.kind === 'dates') return void table.held.push({ lineNo, cells })
    const outside = (week) => cells.forEach((cell, i) => {
      if (!table.loose?.[i] || !tokens(cell.text).some((tok) => tok.t === 'num')) return
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: cell.text, pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week, dow: null, dist: null, why: WHY.column })
    })
    if (table.kind === 'weeks') {
      const group = dayCell(cells[0].text)
      const twoWide = Boolean(table.cols[0]) && table.cols.every((week, i) => Boolean(week) === (i % 2 === 0)) && table.cols.every((week, i) => !week || !cells[i]?.text || dayCell(cells[i].text))
      table.cols.forEach((week, i) => {
        if (!week || !cells[i]) return
        const before = rows.length
        // "Tue | 5 km | Tue | 6 km" under "Week 1 | | Week 2 |": each week has a column for its days.
        const own = twoWide && dayCell(cells[i].text)
        const isLevel = LEVEL.test(cells[0].text) && /\d/.test(cells[i].text)
        readCell(lineNo, isLevel ? { ...cells[i], why: WHY.choices } : own && cells[i + 1] ? cells[i + 1] : cells[i], week, own || group)
        for (const row of rows.slice(before)) row.mark = table.marks[i]
      })
      if (!twoWide) outside(marks[0])
      return
    }
    if (table.kind === 'days') {
      const first = table.weekCol >= 0 ? (cells[table.weekCol]?.text ?? '') : ''
      const span = weekDates(first)?.date
      const start = span ?? dateCell(first)
      // The race week of weeks that count down is week 0.
      let race = false
      // "1-4 | 5 km | 8 km": the same runs in several weeks, which we do not place.
      if (!start && WEEKS_CELL.test(first)) {
        notPlaced(lineNo, cells, Number(/\d+/.exec(first)[0]), WHY.weeks)
        table.week = Number(/\d+(?=\D*$)/.exec(first)[0])
        table.labelled = true
        ctx.week = table.week
        return
      }
      const written = start ? null : /^(?:week|wk|w)? ?#? ?(\d{1,2})(?![\d/.])/i.exec(first)
      // A row "km" under the row of the week: what its numbers are.
      if (table.labelled && UNIT_HEAD.test(first)) hint ??= headUnit(UNIT_HEAD.exec(first)[1]) === 'm' ? null : headUnit(UNIT_HEAD.exec(first)[1])
      if (!start && !written && table.labelled && (LAST_WEEK.test(`${first}:`) || NAMED_WEEK.test(first))) {
        table.week = marks.length > 1 && marks.at(-1) < marks.at(-2) ? Math.max(0, marks.at(-1) - 1) : table.week + 1
        name(table.week)
        race = table.week === 0
      } else if (written) {
        table.week = Number(written[1])
        table.labelled = true
        name(table.week)
      } else if (start || !table.labelled) {
        // No number for the week. A row with a number in it is the next one; "Easy, Steady, Long" belongs to the week it stands by.
        if (start) begins((table.week = weekFrom(start, table.week + 1)), start, span ? undefined : table.dates)
        else if (!table.week || cells.some((cell, i) => i !== table.weekCol && /\d/.test(cell.text))) table.week++
        name(table.week)
      }
      ctx.week = table.week || 1
      ctx.weekSeen = true
      table.cols.forEach((group, i) => group && cells[i] && readCell(lineNo, table.split?.[i] && /\d/.test(cells[i].text) ? { ...cells[i], why: WHY.choices } : table.timed?.[i] && /^\d+(?: ?- ?\d+)?$/.test(cells[i].text) ? { ...cells[i], why: WHY.time } : cells[i], race ? 0 : table.week || 1, group))
      outside(table.week || 1)
      return
    }
    // One run on each line, with a column for what it is and when.
    const cell = (col) => (col >= 0 ? (cells[col] ?? { text: '', at: 0 }) : { text: '', at: 0 })
    const inWeek = cell(table.week).text
    if (WEEKS_CELL.test(inWeek)) table.several = Number(/\d+/.exec(inWeek)[0])
    else if (inWeek) table.several = null
    if (table.several) return void notPlaced(lineNo, cells, table.several, WHY.weeks)
    const written = /^(?:week|wk|w)? ?#? ?(\d{1,2})$/i.exec(inWeek)
    if (written && Number(written[1]) !== table.at) {
      table.at = Number(written[1])
      name(table.at)
    }
    ctx.marked = true
    const when = cell(table.day).text
    // "Week 1, 17" under a column of dates, or a row whose workout is "Total".
    if (table.date >= 0 && WEEK_CELL.test(cell(table.date).text)) return
    if (cells.some((one, i) => (table.words[i] || i === table.day || i === table.date) && TOTAL_ROW.test(one.text) && one.text.length < 16)) return
    const group = dayCell(when) ?? (/^(?:day ?)?\d{1,3}$/i.test(when) && Number(when.replace(/\D/g, '')) ? { days: [(Number(when.replace(/\D/g, '')) - 1) % 7], note: null } : null)
    const date = dateCell(cell(table.date).text) ?? dateCell(when)
    let week = table.at
    if (table.at === null) {
      const n = /^(?:day ?)?(\d{1,3})$/i.exec(when)
      if (n) week = Math.ceil(Number(n[1]) / 7)
      else if (group) {
        if (table.lastDow !== null && group.days[0] < table.lastDow) table.count++
        table.lastDow = group.days.at(-1)
        week = table.count
      }
    }
    const about = cells.filter((one, i) => table.words[i] && one.text)
    const whole = cells.map((one) => one.text).filter(Boolean).join(', ')
    // "Beginner | Improver" with a distance under each: two plans, and only one of them is theirs.
    const choices = cells.filter((one, i) => table.words[i] && (table.isLevels ? /\d/.test(one.text) : /^\d{1,3}(?:[.,]\d{1,2})? ?(?:kms?|k|mi|miles?)?$/i.test(one.text) && !EACH_RUN.test(table.heads?.[i] ?? '')))
    const dist = cell(table.dist)
    const sum = cell(table.sum)
    const said = tokens(about.map((one) => one.text).join(' ; '))
    const isWord = (list) => said.some((tok) => tok.t === 'word' && list.has(tok.w))
    // A column that says which sport it is decides. Else a word for another sport does, unless its cell also says run.
    const sport = tokens(cell(table.sport).text)
    const otherSport = (toks) => toks.some((tok, k) => isMove(toks, k)) && !toks.some((tok) => tok.t === 'word' && RUNNING.has(tok.w))
    const isRun = sport.some((tok) => tok.t === 'word' && RUNNING.has(tok.w))
    const notRun = !isRun && (about.some((one) => otherSport(tokens(one.text))) || (isWord(STILL) && !isWord(RUN_WORDS)))
    const value = tokens(dist.text, dist.at, true)
    const given = value.length && !RESTING.test(dist.text) && !(value.length === 1 && value[0].v === 0)
    if (!given && about.length === 1 && RESTING.test(about[0].text)) return void rests++
    if (!whole || (!given && !about.length && !sum.text)) return
    const lineOf = (one) => one.line ?? lineNo
    if (dist.text === '' && (choices.length > 1 || (table.isLevels && choices.length))) return void rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: whole.slice(0, MAX_SHOWN), pos: group?.days[0] ?? null, when: null, date, mark: marks.length ? marks.length - 1 : null, week: week ?? 1, dow: group?.days[0] ?? null, dist: null, why: WHY.choices })
    const kind = { ...(group ?? NO_DAY) }
    if (table.date >= 0 && !date && !group && !written && cell(table.date).text) {
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineOf(cell(table.date)), text: whole.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: null, week: week ?? 1, dow: null, dist: null, why: WHY.date })
      return
    }
    if (given && (notRun || table.weekly)) {
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineOf(dist), text: whole, pos: kind.days[0], when: null, date, mark: marks.length ? marks.length - 1 : null, week: week ?? 1, dow: kind.days[0], dist: null, why: notRun ? WHY.notRun : WHY.weekTotal })
      return
    }
    if (given) {
      // The column says what a bare number is.
      const plain = value.length === 1 && value[0].t === 'num'
      const own = label(cell(table.units).text)
      const unit = UNITS[own] ?? (METRES.has(own) ? 'm' : table.unit)
      const toks = plain && unit ? [...value, { t: 'word', w: unit, a: value[0].b, b: value[0].b }] : value
      const kept = put(lineOf(dist), whole, week ?? 1, kind.days.map((dow) => ({ dow, toks, kind: 'day', note: kind.note })), date)
      if (said.some((_, k) => isRace(said, k))) for (const row of rows.slice(-kept.length)) if (row.dist !== null) row.race = true
      return
    }
    const from = (one) => tokens(one.text, one.at, true).map((tok) => (one.line ? { ...tok, line: one.line } : tok))
    // "Swim" above a column says what the distance under it is.
    const headed = (one) => tokens(table.heads?.[cells.indexOf(one)] ?? '').filter((tok) => tok.t === 'word' && MOVES.has(tok.w)).slice(0, 1).map((tok) => ({ ...tok, a: one.at, b: one.at }))
    const toks = about.flatMap((one, i) => [...(i ? [{ t: 'sep', c: ';', a: one.at, b: one.at }] : []), ...headed(one), ...from(one)])
    // A total at the end of the row is that of its parts. Beside one run it may be the total so far, and is not used.
    if (sum.text) toks.push({ t: 'sep', c: ';', a: sum.at, b: sum.at }, { t: 'word', w: 'total', a: sum.at, b: sum.at }, ...from(sum))
    put(lineNo, whole, week ?? 1, kind.days.map((dow) => ({ dow, toks, kind: 'day', note: kind.note })), date)
  }

  const startTable = (header, sign, heads = []) => {
    const old = table
    finish()
    // The header may be written again for every week. Then the weeks count on.
    const again = old && old.kind === header.kind && !ctx.fresh
    const week = header.kind === 'list' ? header.week : header.named ? header.named - 1 : ctx.fresh ? ctx.week - 1 : again || (header.kind === 'days' && ctx.weekSeen) ? ctx.week : 0
    table = { ...header, sign, whose: heads.findIndex((text) => GROUP_HEAD.test(text)), ofPlan: /^(?:plan|option|level)$/i.test(heads.find((text) => GROUP_HEAD.test(text)) ?? ''), held: [], labelled: false, at: header.at ?? null, count: again ? old.count : ctx.fresh ? ctx.week : 1, lastDow: again ? old.lastDow : null, week }
    ctx.fresh = false
    hint ??= header.unit === 'm' ? null : header.unit
    if (header.kind === 'weeks') {
      table.marks = header.cols.map((n) => {
        if (n) marks.push(n)
        return marks.length - 1
      })
    }
    if (header.at) name(header.at)
    ctx.marked = true
  }

  /**
   * A table copied from a web page or a PDF may come with each cell on a line of its own. It is put together again only
   * when every row then fits its header; else its numbers are listed as not checked. Returns how many lines it took.
   */
  const readColumn = (index) => {
    const isHead = (cell) => DAYS_AT.test(cell) ? dayCell(cell) && !/\d/.test(cell) : [WEEK_HEAD, DAY_HEAD, DATE_HEAD, TEXT_HEAD, DIST_HEAD, TIME_HEAD, SPORT_HEAD, TOTAL_HEAD, ASIDE].some((form) => form.test(cell)) || RUN_HEAD.test(bareHead(cell))
    const at = []
    // "Week", some words we may not know ("Goal"), and then the first week or date: every line above it is a header.
    if (WEEK_HEAD.test(lines[index].trim()) || DATE_HEAD.test(lines[index].trim())) {
      for (let i = index; i < lines.length && at.length < 14; i++) {
        const cell = lines[i].trim()
        if (!cell) continue
        if (at.length > 1 && (/^(?:(?:week|wk|w) ?#?)? ?\d{1,2}$/i.test(cell) || dateCell(cell))) break
        if (cell.length > 24 || /\d|:./.test(cell) || i === lines.length - 1) at.length = 0
        if (!at.length && i > index) break
        at.push(i)
      }
      if (at.length < 2 || at.length > 13) at.length = 0
    }
    const known = at.length
    for (let i = index; !known && i < lines.length && at.length < 14; i++) {
      const cell = lines[i].trim()
      if (!cell) continue
      // "Mon: Rest" and "Sun: 22 km (HR 145)" are days with their runs, not the names of columns.
      if (cell.length > 24 || /:./.test(cell) || !isHead(cell)) break
      at.push(i)
    }
    const heads = at.map((i) => ({ text: lines[i].trim(), at: 0 }))
    const days = heads.filter((cell) => dayCell(cell.text)).length
    if (heads.length < 2 || !(known || days >= 3 || (days && WEEK_HEAD.test(heads[0].text)) || ((WEEK_HEAD.test(heads[0].text) || DATE_HEAD.test(heads[0].text) || DAY_HEAD.test(heads[0].text)) && !days))) return 0
    // Up to where the same header stands again.
    let end = at.at(-1) + 1
    const rest = []
    const isAgain = (i) => heads.length > 2 && heads.slice(0, 3).every((cell, k) => lines[i + k]?.trim() === cell.text)
    for (; end < lines.length && !isAgain(end) && !(lines[end].includes('\t') || lines[end].includes('|')); end++) rest.push(end)
    // Days that are named again below stand above their own runs.
    if (days && rest.some((i) => DAYS_AT.test(lines[i]))) return 0
    const first = dayCell(heads[0].text)
    if (first && first.days[0] !== 0 && first.days[0] !== 6) return 0
    const cellAt = (i) => ({ text: lines[i].trim(), at: 0, line: i + 1 })
    const isWeek = (cell) => /^(?:(?:week|wk|w) ?#?)? ?\d{1,2}$/i.test(cell.text)
    const isBare = (cell) => /^\d{1,3}$/.test(cell.text)
    const hasUnit = (cell) => tokens(cell.text).some((tok) => tok.t === 'word' && UNITS[tok.w])
    const fits = (header, row, k, all) => {
      // "WEEK 1" is the cell of no day.
      if (header.kind === 'days' && header.weekCol < 0 && row.some((cell) => WEEK_CELL.test(cell.text))) return false
      if (header.kind === 'days') {
        // Empty cells leave no line behind, and then the next week's number slides into this one's days.
        const cells = row.filter((_, i) => header.cols[i])
        if (cells.some(isBare) && cells.some(hasUnit)) return false
        const week = (one) => Number(/\d{1,2}$/.exec(one[header.weekCol].text)?.[0])
        if (header.weekCol >= 0 && isWeek(row[header.weekCol])) {
          if (k ? Math.abs(week(row) - week(all[k - 1])) !== 1 : all.length === 1 && !cells.some((cell) => cell.text && RESTING.test(cell.text))) return false
        }
      }
      if (header.kind === 'days') return header.weekCol < 0 || isWeek(row[header.weekCol]) || Boolean(dateCell(row[header.weekCol].text) ?? weekDates(row[header.weekCol].text))
      return (header.week < 0 || isWeek(row[header.week])) && (header.date < 0 || Boolean(dateCell(row[header.date].text))) && (header.day < 0 || Boolean(dayCell(row[header.day].text)) || isWeek(row[header.day]))
    }
    // "MONDAY" to "SUNDAY", and then each cell in a paragraph of its own under "WEEK 1": "6km" and below it "6km Easy Run".
    const weeks = days === heads.length && days >= 5 ? paragraphs(rest, days) : null
    if (weeks) {
      startTable({ kind: 'days', named: 0, dates: datesUnder(heads[0].text), cols: [null, ...heads.map((cell) => dayCell(cell.text))], weekCol: 0, unit: null, loose: [] }, '\n')
      for (const row of weeks) readRow(row[0].line, row)
      finish()
      return end - index
    }
    for (let width = heads.length; width >= 2; width--) {
      const more = at.slice(width)
      for (const blanks of [false, true]) {
        const cells = [...more, ...rest].filter((i) => blanks || lines[i].trim()).map(cellAt)
        // "Good luck!" under the table.
        for (let n = 0; n < 4 && cells.length % width && !/\d/.test(cells.at(-1).text) && !(cells.at(-1).text && RESTING.test(cells.at(-1).text)); n++) cells.pop()
        if (!cells.length || cells.length % width) continue
        const grid = Array.from({ length: cells.length / width }, (_, n) => cells.slice(n * width, (n + 1) * width))
        const header = headerOf(heads.slice(0, width), grid[0])
        if (!header || (header.kind !== 'days' && header.kind !== 'list') || !grid.every((row, k) => fits(header, row, k, grid))) continue
        if (header.kind === 'days' && header.weekCol < 0 && width < 5) continue
        startTable(header, '\n')
        for (const row of grid) readRow(row[0].line, row)
        finish()
        return end - index
      }
    }
    // A list with a day or a date in each row still reads line by line, unless it has a column of totals.
    if (!days && !WEEK_HEAD.test(heads[0].text) && !heads.some((cell) => ASIDE.test(cell.text))) return at.length
    for (const i of rest) if (tokens(lines[i]).some((tok) => tok.t === 'num')) rows.push({ id: `${i + 1}.${rows.length}.0`, line: i + 1, text: lines[i].slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: null, week: ctx.week, dow: null, dist: null, why: WHY.cells })
    ctx.marked = true
    return end - index
  }

  /** The paragraphs of those lines as rows of a week and `width` cells. Null when one week has more or fewer. */
  const paragraphs = (at, width) => {
    const blocks = []
    let open = null
    for (const i of at) {
      const text = lines[i].trim()
      if (!text) open = null
      else if (WEEK_CELL.test(text)) {
        blocks.push({ week: { text, at: 0, line: i + 1 }, cells: [] })
        open = null
      } else if (open) open.push(i)
      else if (!blocks.length) return null
      else blocks.at(-1).cells.push((open = [i]))
    }
    // The foot of the page.
    const last = blocks.at(-1)
    while (last?.cells.length > width && last.cells.at(-1).every((i) => !/\d/.test(lines[i]))) last.cells.pop()
    if (!blocks.length || blocks.some(({ cells }) => cells.length !== width)) return null
    const isDist = (i) => /^\d{1,3}(?:[.,]\d{1,2})? ?(?:km|k|mi|miles?)$/i.test(lines[i].trim())
    const out = []
    for (const { week, cells } of blocks) {
      const row = [week]
      for (const cell of cells) {
        // A distance alone on the first line is that of the whole run, unless a longer one or another run stands under it.
        const withNumber = cell.filter((i) => /\d/.test(lines[i]))
        const top = isDist(cell[0]) ? tokens(lines[cell[0]])[0].v : 0
        const isOther = (i) => tokens(lines[i].trim()).some((tok, k, all) => tok.t === 'num' && (UNITS[wordAt(all, k + 1)] ? tok.v > top || (!k && tok.v !== top) : tok.v > top && !TIMES.has(wordAt(all, k + 1)) && !METRES.has(wordAt(all, k + 1)) && !AFTER_BARE.has(wordAt(all, k + 1)) && !BEFORE_BARE.has(wordAt(all, k - 1))))
        const why = top ? withNumber.slice(1).some(isOther) : withNumber.length > 1
        const i = top ? cell[0] : (withNumber[0] ?? cell[0])
        row.push(why ? { text: cell.map((one) => lines[one].trim()).join(', '), at: 0, line: i + 1, why: WHY.parts } : { text: lines[i].trim(), at: lines[i].startsWith(' ') ? 1 : 0, line: i + 1 })
      }
      out.push(row)
    }
    return out
  }

  const readTable = (lineNo, line, index) => {
    const signs = line.includes('\t') ? ['\t'] : line.includes('|') ? ['|'] : table ? [table.sign] : [';', ',']
    for (const sign of signs) {
      if (!line.includes(sign)) continue
      let cells = cellsOf(line, sign)
      if (sign === '|') cells = cells.slice(cells[0].text ? 0 : 1, cells.at(-1).text ? undefined : -1)
      if (!cells.length || cells.every((cell) => /^:?-*:?$/.test(cell.text))) return true
      let below = index + 1
      while (below < lines.length && (!lines[below].trim() || /^[|:\- ]+$/.test(lines[below]))) below++
      const under = lines[below]?.includes(sign) ? cellsOf(lines[below], sign) : null
      const header = headerOf(cells, sign === '|' && under && !under[0].text ? under.slice(1) : under)
      // A comma is also just a comma. It makes a table only when the next line has as many cells as the header.
      const next = sign === ',' || sign === ';' ? lines[below] : null
      if (header && (next === null || table || (next !== undefined && Math.abs(cellsOf(next, sign).length - cells.length) <= 1))) {
        startTable(header, sign, cells.map((cell) => cell.text))
        return true
      }
      if (table) {
        if (table.sign !== sign) finish()
        else {
          readRow(lineNo, cells)
          return true
        }
      }
      if (sign === ',' || sign === ';') continue
      if (TOTAL_ROW.test(cells[0].text)) return true
      // No header. A week and seven cells are the seven days; anything else is read as one line.
      const lead = WEEK_CELL.exec(cells[0].text) ?? /^(\d{1,2})$/.exec(cells[0].text)
      if (lead && cells.length === 8) {
        name(Number(lead[1]))
        cells.slice(1).forEach((cell, dow) => readCell(lineNo, cell, Number(lead[1]), { days: [dow], note: null }, null, NOTE.seven))
        return true
      }
      return false
    }
    return false
  }

  /** One line of words, or the part of it from `start` to `end` that belongs to one week. */
  const readText = (lineNo, whole, start, listed, known = null) => {
    for (let from = start; from < whole.length || from === start; ) {
      const { end, next } = plannedTo(whole, from)
      readPart(lineNo, whole.slice(0, end), from, from === start ? listed : null, from === start ? known : null)
      if (end < whole.length) asideRow(lineNo, whole.slice(end, next).replace(/^[ .;!?:,]+/, ''))
      if (next <= from) break
      from = next
    }
  }
  /** "Next week: 20 km" under runs with their days is a word about the week to come, above all when that week follows. "Last week you ran 12 km" is one about the past. */
  const isNoWeek = (after, lineNo, next) => {
    if (/^(?:(?:you|we|i) )?(?:ran|did|was|were|had|went|managed|covered|logged)(?!\p{L})/iu.test(after)) return true
    if (next !== null && lines.slice(lineNo).some((line) => Number(WEEK_AT.exec(line.replace(BULLET, ''))?.[1]) === next)) return true
    const toks = tokens(after)
    return ctx.placed && toks.filter((tok) => tok.t === 'num').length === 1 && !toks.some((tok, k) => tok.t === 'word' && (DAY_WORDS[tok.w] !== undefined || isRunWord(toks, k)))
  }

  /** "Marathon group", "Beginners", "Week 1 (advanced)": whose runs stand under it. True when the line says nothing else. */
  const isForSome = (line, index) => {
    if (line.length > 90) return false
    const text = line.replace(/^[#>*\s-]+/, '').trim()
    const week = WEEK_AT.exec(text)
    // "Week 5: club run" is for everybody.
    const said = (week ? LEVEL : FOR_SOME).exec(text)?.[0] ?? ''
    const race = FOR_RACE.exec(text)?.[0] ?? ''
    if (!said && !race) return false
    const more = text.slice(week?.[0].length ?? 0).replace(FOR_SOME, '').replace(FOR_RACE, '')
    if (week) {
      if (said) ctx.groups.push({ line: index + 1, mark: marks.length, name: label(said), inWeek: true })
      return false
    }
    // Only words of groups, races and plans: "10K group", "Group 1 (sub 50)", "Half marathon plan". Not "5 km with the group",
    // "Group run Tuesday", "Long run group" or "Beginner phase".
    // "Tuesday" above "5 km (group A)" makes it that day's run.
    if (ctx.given && /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu.test(text)) return false
    const rest = more.replace(/\((?![^()]*(?:week|wk))[^()|\t]*\)/gi, ' ')
    const words = rest.toLowerCase().match(/[\p{L}\d|]+/gu) ?? []
    if (/\t/.test(rest) || !words.every((word) => OF_GROUP.has(word))) return false
    const isPlan = words.some((word) => /^(?:plan|training|programme?|schedule)$/.test(word))
    if (!said && !isPlan) {
      // "Marathon" alone is a race, but not above a plan that starts again.
      const next = lines.slice(index + 1).find((one) => one.trim())
      if (/\d/.test(race) || !(Number(WEEK_AT.exec(next ?? '')?.[1]) <= (marks.at(-1) ?? 1))) return false
    }
    ctx.groups.push({ line: index + 1, mark: marks.length, name: label(text) })
    return /\d/.test(text) || !said
  }

  const asideRow = (lineNo, text, why = WHY.remark, dow = null) =>
    rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: text.slice(0, MAX_SHOWN), pos: dow, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow, dist: null, why })

  const readPart = (lineNo, line, start, listed, known) => {
    let rest = line.slice(start).replace(/^[ ;]+/, '').replace(BULLET, '')
    // "Correction: week 2 Sunday should be 15 km, not 16 km" changes a run that stands elsewhere.
    if (/\d/.test(rest) && (/^correct(?:ion|ed) ?[:,-]/i.test(rest) || (/^(?:update|erratum|edit|sorry|oops|ps) ?[:,!-]/i.test(rest) && /\b(?:should|not|instead|make (?:it|that))\b/i.test(rest)))) {
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: rest.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow: null, dist: null, why: WHY.changed })
      return
    }
    // "If the calf plays up, drop Thursday to 5 km"
    if (IF_FIRST.test(rest) && /\d/.test(rest)) {
      asideRow(lineNo, rest)
      return
    }
    const shown = rest.replace(/ *;[ ;]*/g, '; ')
    // The same columns with only spaces between them: "Week Beginner Advanced", and then "1 8 km 12 km".
    if (!/\d/.test(rest)) {
      if (/^(?:weeks?|wk)(?!\p{L})/iu.test(rest)) ctx.levels = rest.split(LEVEL).length > 2
    } else if (ctx.levels && /^(?:(?:week|wk) ?)?\d{1,2} /i.test(rest) && !tokens(rest).some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)) {
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: rest.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: Number(/\d+/.exec(rest)[0]), dow: null, dist: null, why: WHY.choices })
      return
    }
    let week = known
    let group = null
    let date = null
    let counts = false
    // The line from its first day on.
    let fromDay = null
    // The date stands behind the week: "Week 1, 4 Jan: ..." is the day the week starts on.
    let isStart = false
    if (listed) {
      rest = rest.replace(NUMBERED, '')
      if (counted.weeks) week = listed
      else if (counted.single && counted.at.size > 2) ctx.unplaced = true
    }
    rest = rest.replace(BLOCK_WEEK, '').replace(BLOCK, '').replace(/^(?:in|during) (?=(?:week|wk) ?\d)/i, '')
    const later = WEEK_LATER.exec(rest)
    if (later && !OTHER_WEEK.test(later[1]) && !DAYS_AT.test(rest)) rest = rest.slice(later[1].length)
    for (let n = 0; n < 4; n++) {
      let m
      if (week === null && (m = WEEKS_LEFT.exec(rest))) {
        week = Number(m[1])
        head = 'left'
        rest = rest.slice(m[0].length)
      } else if (week === null && (m = LAST_WEEK.exec(rest)) && !(/^last/i.test(rest) && isNoWeek(rest.slice(m[0].length), lineNo, null))) {
        week = head === 'left' || marks.at(-1) < marks.at(-2) ? 0 : !marks.length && !rows.some((row) => row.dist !== null) ? 1 : (marks.at(-1) ?? ctx.week) + 1
        rest = rest.slice(m[0].length)
      } else if (week === null && (m = WEEK_ON.exec(rest))) {
        if (!m[1] && isNoWeek(rest.slice(m[0].length), lineNo, (marks.at(-1) ?? ctx.week) + 1)) {
          asideRow(lineNo, shown, WHY.otherWeek)
          return
        }
        week = m[1] || !(marks.length || rows.length) ? (marks.at(-1) ?? 1) : (marks.at(-1) ?? ctx.week) + 1
        rest = rest.slice(m[0].length)
      } else if (week === null && (m = WEEK_AT.exec(rest))) {
        const after = rest.slice(m[0].length)
        // "Week 1 - 14" above "Week 2 - 16" are weeks and their distances.
        const isBesideWeeks = /^w(?:ee)?k? ?\d/i.test(rest) && [-1, 1].some((step) => {
          const other = lines[lineNo - 1 + step]?.replace(BULLET, '') ?? ''
          const at = WEEK_AT.exec(other)
          return at && Number(at[1]) === Number(m[1]) + step && WEEK_RANGE.test(other.slice(at[0].length))
        })
        const range = (isBesideWeeks ? null : WEEK_RANGE.exec(after)) ?? (/^weeks|^wks/i.test(rest) ? WEEKS_LIST.exec(after) : null)
        if (range) {
          // "Weeks 1-4: base" is a heading. With a number after it, there are runs in it that nobody can place.
          if (/\d/.test(after.slice(range[0].length))) rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: shown, pos: null, when: null, date: null, mark: null, week: Number(m[1]), dow: null, dist: null, why: WHY.weeks })
          // With days under it, the first of those weeks is the one that they are.
          const under = lines.slice(lineNo, lineNo + 3).find((one) => one.trim())
          if (/\d/.test(after.slice(range[0].length)) || !under || !DAYS_AT.test(under.trim())) return
        }
        week = Number(m[1])
        rest = range ? '' : after.replace(WEEK_END, '')
        // "Week 1 (4-10 Jan): ..."
        const aside = range ? null : /^ ?\(([^()]{0,60})\)/.exec(after)?.[1]
        const dates = aside && weekDates(aside)
        if (aside) begins(week, (dates ?? dateAt(aside))?.date, dates ? undefined : 'bare')
      } else if (!date && (m = weekDates(rest) ?? (WEEK_OF.test(rest) ? weekOf(rest) : null))) {
        // "4-10 Jan: ...", "Week of 4 Jan: ..."
        week ??= weekFrom(m.date, marks.length ? marks.at(-1) + 1 : 1)
        if (!m.end) begins(week, m.date)
        rest = rest.slice(m.len)
      } else if (!date && (m = dateAt(rest))) {
        date = m.date
        isStart = week !== null
        rest = rest.slice(m.len)
      } else if (group === null && (m = DAYS_AT.exec(rest)) && (m = { len: m[0].length, ...daysAt(tokens(m[0]), 0) })) {
        group = { days: m.days, note: m.note, all: m.all }
        fromDay = rest
        rest = rest.slice(m.len)
      } else if (group === null && (m = DAY_N.exec(rest))) {
        const n1 = Number(m[1])
        if (!n1) break
        group = { days: [(n1 - 1) % 7], note: null }
        if (!ctx.weekSeen && week === null) {
          week = Math.ceil(n1 / 7)
          counts = true
        }
        rest = rest.slice(m[0].length)
      } else break
    }
    // "4 Jan: Tue 5 km, Sun 12 km": the date is the week's, not that of its runs.
    const named = date ? tokens(rest).filter((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined).length + (group ? 1 : 0) : 0
    if (date && (named > 1 || (isStart && (group || tokens(rest).filter((tok) => tok.t === 'num').length > 1)))) {
      week ??= weekFrom(date, marks.length ? marks.at(-1) + 1 : 1)
      begins(week, date, 'bare')
      date = null
    }
    const isBetween = fromDay !== null && DAY_BETWEEN.test(fromDay)
    if (week !== null) {
      if (!counts) ctx.weekSeen = true
      if (!counts || marks.at(-1) !== week) name(week)
      ctx.week = week
      ctx.given = null
      ctx.givenDate = null
      ctx.lastDow = null
      ctx.marked = true
      ctx.fresh = !counts
    }
    if (isBetween) {
      asideRow(lineNo, shown, WHY.choices)
      return
    }
    if (date) {
      ctx.marked = true
      ctx.given = null
      ctx.givenDate = null
    }
    if (group) {
      // "Mon PM 6 km" under "Mon AM 5 km" is the same day.
      const same = group.days[0] === ctx.lastDow && PM.test(rest)
      if (week === null && !ctx.weekSeen && ctx.lastDow !== null && (group.days[0] <= ctx.lastDow || (group.all?.length > 1 && String(group.all) === ctx.lastDays)) && !same) ctx.week++
      // The first of them: after "Mon, Fri rest" a line for Tuesday is still in the same week.
      ctx.lastDow = group.days[0]
      // "Sat + Sun" and then "Sat/Sun" are two weekends.
      ctx.lastDays = String(group.all)
      ctx.given = null
      ctx.givenDate = null
      ctx.marked = true
    }
    rest = rest.trimStart()
    const base = line.length - rest.length
    if (RESTING.test(rest)) {
      // A day on a line of its own names the lines under it. "Thu -" is a rest day.
      if ((group || date) && !rest && !/-$/.test(shown.trim())) {
        ctx.given = group
        ctx.givenDate = date
        ctx.givenLine = lineNo
      } else if (rest || group) rests++
      return
    }
    const under = !group && week === null && !date
    if (under) {
      group = ctx.given
      date = ctx.givenDate
    }
    const toks = tokens(rest, base)
    // Alone in its week it is the run of that week: "Week 12", "Goal race: marathon".
    if (under && GOAL.test(rest) && (AWAY.test(rest) || rows.some((row) => row.week === ctx.week) || !ctx.marked)) {
      const goal = [...readScope(toks, 'part', true).runs].map(inKm)
      if (toks.some((tok, k) => tok.t === 'num' || isRace(toks, k))) rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: shown.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow: null, dist: null, why: WHY.goal, goal: Math.max(0, ...goal) })
      return
    }
    // "Improvers / Advanced" above "Sun 12/16 km"
    if (!/\d/.test(rest) && rest.length < 120 && groupsIn(toks) > 1) ctx.sides = true
    // "Two routes every week, one short and one long."
    if (under && OFFERED.test(rest) && !/\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu.test(rest)) ctx.sides = true
    if (under && ctx.marked && (REMARK.test(rest) || SECOND_THOUGHT.test(rest) || CONVERTS.test(rest) || (SENTENCE.test(rest.slice(0, Math.max(0, rest.search(/\d/)))) && !toks.some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)))) {
      if (toks.some((tok) => tok.t === 'num')) rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: shown.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow: null, dist: null, why: WHY.remark })
      return
    }
    // Below a plan with a day for each run stands a table of paces or of food: "5 km  28:26", "10 km: gel".
    if (!under || group) ctx.aside = false
    else if (ctx.marked && !toks.some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)) {
      const read = rows.filter((row) => row.dist !== null)
      const hasDist = /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu.test(rest)
      const isHeading = lineNo > 1 && !lines[lineNo - 2].trim() && !hasDist && (ASIDE_LINE.test(rest) || !toks.some((tok, k) => tok.t === 'num' || isRace(toks, k)))
      if (isHeading && read.length > 1 && read.every((row) => row.dow !== null)) ctx.aside = true
      if (ctx.aside) {
        const hasRun = /\d/.test(rest) || toks.some((tok, k) => tok.t === 'num' || isRace(toks, k))
        if (hasRun) rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: shown.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow: null, dist: null, why: WHY.remark })
        // A heading may still say what the bare numbers are.
        if (!isHeading || hasRun) return
      }
    }
    if (under && TOTAL_ROW.test(rest) && !toks.some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined) && toks.some((tok) => tok.t === 'num')) {
      rows.push({ id: `${lineNo}.${rows.length}.0`, line: lineNo, text: shown.slice(0, MAX_SHOWN), pos: null, when: null, date: null, mark: marks.length ? marks.length - 1 : null, week: ctx.week, dow: null, dist: null, why: WHY.weekTotal })
      return
    }
    // "All distances in miles": a line with no number that names one unit settles the bare numbers.
    if (!toks.some((tok) => tok.t === 'num')) {
      const said = new Set(toks.map((tok) => tok.t === 'word' && tok.w !== 'k' && UNITS[tok.w]).filter(Boolean))
      if (said.size === 1) hint ??= [...said][0]
      // "Minutes of running per day" above the plan.
      if (!said.size && !ctx.marked && !rows.some((row) => row.dist !== null) && toks.length < 12 && toks.some((tok) => MINUTES.has(tok.w)) && !/\b(?:few|between|rest)\b/i.test(rest)) ctx.minutes = true
    }
    // "Long runs: 14, 16, 18, 20 km" is one run for each week, and no week is named.
    const isList = /^(?:long|weekend) runs?\b/i.test(rest) && week === null && toks.filter((tok) => tok.t === 'num').length > 2
    if (isList) ctx.unplaced = true
    // A line that names more days than its first is taken apart as a whole: a day may stand behind its run.
    const several = fromDay !== null && toks.some((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)
    const scopes = several ? scopesOf(tokens(fromDay, line.length - fromDay.length), null) : scopesOf(toks, group ?? (date ? NO_DAY : null))
    const wasPlaced = ctx.given ? rows.at(-1)?.line > ctx.givenLine && rows.at(-1).dist !== null : ctx.placed
    const kept = put(lineNo, shown, ctx.week, scopes, date)
    // "Bring water for anything over 12 km", under runs that have their days: a distance behind words that name no run.
    // "Busy on Sunday? Do 12 km on Monday" the same.
    if (under && wasPlaced && isRemark(toks)) {
      for (const row of rows.slice(rows.length - kept.length)) if (row.dist !== null && !row.named) Object.assign(row, { dist: null, why: WHY.remark, race: false, notes: [] })
    }
    // "30 km, 4 runs": so far over all of them.
    const [only, ...more] = kept.filter((row) => row.dist !== null)
    if (only && !more.length && only.dow === null && only.plain && !only.named && !date && /(?:^|[^\d.])[2-9] (?:runs|days|sessions)(?! of)(?!\p{L})/iu.test(rest)) {
      Object.assign(rows.findLast((row) => row.dist !== null), { dist: null, why: WHY.weekTotal, race: false, notes: [] })
    }
    // "Weekly mileage" above the weeks says what the number beside each of them is.
    if (!ctx.marked && toks.every((tok) => tok.t !== 'num') && /\bweekly (?:mileage|totals?|volume|distance|km|miles|kilomet(?:re|er)s)\b/i.test(rest)) ctx.totals = true
    if (isList) for (const row of rows.slice(-kept.length)) row.long = false
    if (under && ctx.given && kept.length) for (const row of rows.slice(-kept.length)) row.under = true
    // "Week 3: 34 km" with its days on the lines below is a total. It must never count as one long run.
    const before = kept.filter((row) => row.dow === null)
    const alone = before.length === 1 && before[0] === kept[0] && before[0].dist !== null && !before[0].named
    const upTo = toks.findIndex((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)
    if (week !== null && !group && !date && alone && !toks.slice(0, upTo < 0 ? undefined : upTo).some((_, k) => isRunWord(toks, k))) {
      rows[rows.length - kept.length].head = true
    }
  }

  /**
   * A table whose header says nothing we know, or that has none: rows of as many cells, each beginning with a date or
   * with the number of its week. Bare numbers in it may be anything, a heart rate too, so they are not checked.
   */
  let loose = null
  const readLoose = (index, raw) => {
    if (loose && index < loose.end) return loose
    loose = null
    const sign = ['\t', '|', ';', ','].find((one) => raw.includes(one))
    if (!sign) return null
    const row = (i) => {
      const cells = cellsOf(lines[i], sign)
      return sign === '|' ? cells.slice(cells[0].text ? 0 : 1, cells.at(-1).text ? undefined : -1) : cells
    }
    const top = row(index)
    const width = top.length
    const weekIn = ({ cells }) => Number((WEEK_CELL.exec(cells[0].text) ?? /^(\d{1,2})$/.exec(cells[0].text))?.[1] ?? NaN)
    const hasHead = !/\d/.test(raw)
    if (width < 3 && !(hasHead && width > 1 && /[\t|]/.test(sign))) return null
    // A line of runs is none of its rows, so the lines under it need not be looked at.
    if (!hasHead && Number.isNaN(weekIn({ cells: top }))) return null
    const block = []
    let end = index
    for (; end < lines.length; end++) {
      if (!lines[end].trim() || /^[|:\- ]+$/.test(lines[end])) continue
      const cells = lines[end].includes(sign) ? row(end) : []
      if (Math.abs(cells.length - width) > (sign === '\t' ? 1 : 0)) break
      block.push({ i: end, cells })
    }
    const data = hasHead ? block.slice(1) : block
    const hasUnits = () => data.every(({ cells }) => cells.slice(1).some((cell) => tokens(cell.text).some((tok) => tok.t === 'word' && UNITS[tok.w])))
    // "Nr | Long" above "1 | 10 km": a number for the row, and a run.
    const isFirst = () => hasHead && /[\t|]/.test(sign) && weekIn(data[0]) === 1 && hasUnits()
    if (data.length < (data.length === 1 && isFirst() ? 1 : 2) || (width < 3 && !isFirst())) return null
    const isDated = hasHead && data.every(({ cells }) => dateCell(cells[0].text))
    const named = data.every(({ cells }) => WEEK_CELL.test(cells[0].text))
    const counts = data.every((one, k) => weekIn(one) === weekIn(data[0]) + k) && (hasHead || named || hasUnits() || (sign === '\t' && data.length > 2 && weekIn(data[0]) === 1))
    if (!isDated && !counts) return null
    // The last column is a total when it is one in every row.
    const km = (cell) => {
      const read = readScope(tokens(cell?.text ?? '', 0, true), 'day', false).runs ?? []
      return read.length === 1 ? inKm(read[0]) : 0
    }
    const isSum = data.every(({ cells }) => {
      const sum = cells.slice(1, width - 1).reduce((all, cell) => all + km(cell), 0)
      const last = km(cells[width - 1])
      // With three runs or more beside it, one that is longer than all of them together is no run either.
      return sum > 0 && (Math.abs(sum - last) <= 0.02 * sum || (last > sum && cells.slice(1, width - 1).filter(km).length > 2))
    })
    loose = { end, counts, weekIn, bare: named && !hasHead, isSum: isSum || (hasHead && ASIDE.test(block[0].cells[width - 1]?.text ?? '')), width, rows: new Map(data.map(({ i, cells }) => [i, cells])) }
    return loose
  }

  // "Week 1  Week 2" on one line, and then "Tue 5 km  Tue 6 km": two columns of a page, pasted line by line.
  let columns = null
  const readBeside = (lineNo, line) => {
    if (WEEKS_ONLY.test(line)) {
      const weeks = [...line.matchAll(/\d+/g)].map(([n]) => Number(n))
      columns = null
      if (!weeks.every((week, i) => !i || week === weeks[i - 1] + 1)) return false
      finish()
      columns = weeks.map((week) => {
        name(week)
        return { week, mark: marks.length - 1 }
      })
      ctx.week = weeks.at(-1)
      ctx.weekSeen = true
      ctx.given = null
      ctx.givenDate = null
      return true
    }
    if (!columns) return false
    if (WEEK_AT.test(line.replace(BULLET, '')) || /[\t|]/.test(line)) {
      columns = null
      return false
    }
    const starts = tokens(line).filter((tok) => tok.t === 'word' && DAY_WORDS[tok.w] !== undefined)
    if (starts.length !== columns.length || starts[0].a > 2 || !starts.every((tok) => DAY_WORDS[tok.w] === DAY_WORDS[starts[0].w])) {
      notPlaced(lineNo, [{ text: '' }, { text: line.trim() }], columns[0].week, WHY.spaces)
      return true
    }
    starts.forEach((tok, i) => {
      const end = starts[i + 1]?.a ?? line.length
      const before = rows.length
      const rest = line.slice(tok.b, end).replace(/^[ :.,-]+/, '')
      readCell(lineNo, { text: rest.trimEnd(), at: end - rest.length }, columns[i].week, { days: [DAY_WORDS[tok.w]], note: null })
      for (const row of rows.slice(before)) row.mark = columns[i].mark
    })
    return true
  }

  let skipTo = 0
  lines.forEach((raw, index) => {
    const lineNo = index + 1
    if (!raw.trim() || index < skipTo) return
    if (notes.has(index) || broken.has(index)) {
      if (/\d/.test(raw)) notPlaced(lineNo, [{ text: '' }, { text: raw.trim() }], ctx.week, notes.has(index) ? WHY.remark : WHY.spaces)
      if (broken.has(index)) ctx.marked = true
      return
    }
    if (readBeside(lineNo, raw)) return
    if (/[\t|,;]/.test(raw) && readTable(lineNo, raw, index)) return
    finish()
    if (raw.length <= 24) {
      const took = readColumn(index)
      if (took) {
        skipTo = index + took
        return
      }
    }
    // The same length as before, so that every place in it still holds.
    const line = raw.replace(/[\t|]/g, ';').trimEnd()
    const block = readLoose(index, raw)
    const cells = block?.rows.get(index)
    if (cells) {
      const before = rows.length
      if (block.counts) readText(lineNo, line, cells[1].at, null, block.weekIn({ cells }))
      else readText(lineNo, line, 0, null)
      const last = rows.length > before ? rows.at(-1) : null
      if (block.isSum && last && last.dist !== null) Object.assign(last, { dist: null, why: WHY.weekTotal, race: false, notes: [] })
      for (const row of rows.slice(before)) if (row.dist !== null && row.unit === null && !block.bare) Object.assign(row, { dist: null, why: WHY.header, race: false, notes: [] })
      return
    }
    if (isForSome(line, index)) {
      asideRow(lineNo, line.trim(), WHY.none)
      return
    }
    const cuts = [0, ...weekCuts(line)]
    cuts.forEach((from, i) => readText(lineNo, line.slice(0, cuts[i + 1]), from, i ? null : counted?.at.get(index)))
  })
  finish()

  // What is struck out: left out and listed, or still there beside a run of the same day, and then nobody knows.
  if (/~~|<(?:s|del|strike)>/i.test(source)) {
    const spanOf = (line) => [line.from[0], line.to.at(-1)]
    for (const hit of source.slice(0, MAX_CHARS).matchAll(STRUCK_ALL)) {
      const figure = hit[1].search(/\d/)
      if (figure < 0) continue
      const place = hit.index + hit[0].indexOf(hit[1]) + figure
      const at = pasted.findIndex((line) => line.from.length && spanOf(line)[0] <= place && spanOf(line)[1] > place)
      const line = at < 0 ? pasted.findLastIndex((one) => one.from.length && one.from[0] <= place) : at
      if (line < 0) continue
      if (!pasted[line].from.includes(place)) {
        const next = rows.findLastIndex((row) => row.line <= line + 1) + 1
        const near = rows[next - 1]
        const after = rows.find((row) => row.line === line + 1 && row.dist !== null && pasted[line].from[row.span?.[0]] > place) ?? near
        rows.splice(next, 0, { id: `${line + 1}.${rows.length}.s`, line: line + 1, text: hit[1].trim().slice(0, MAX_SHOWN), pos: after?.pos ?? null, when: null, date: after?.date ?? null, mark: after?.mark ?? null, week: after?.week ?? 1, dow: after?.dow ?? null, dist: null, why: WHY.struck })
      } else {
        const own = rows.find((row) => row.line === line + 1 && row.dist !== null && row.dow !== null && pasted[line].from[row.span?.[0]] === place)
        const same = own ? rows.filter((row) => row.line === own.line && row.dist !== null && row.dow === own.dow && row.week === own.week) : []
        if (same.length > 1 || (own && /^ {0,3}\d/.test(source.slice(hit.index + hit[0].length, hit.index + hit[0].length + 5)))) for (const row of same) Object.assign(row, { dist: null, why: WHY.strikes, race: false, notes: [] })
      }
    }
  }

  // "Half group" and "Marathon group", each with its own weeks or its own days: two plans, and nobody is in both.
  const isOther = ctx.groups.some((group, i) => {
    if (!i || group.name === ctx.groups[i - 1].name) return false
    // "Month 2" above the second one: what comes next, for the same runner.
    if (!group.inWeek && lines.slice(ctx.groups[i - 1].line, group.line - 1).some((line) => /^[#>* -]*(?:month|phase|block|part|stage) ?(?:[2-9]|two|three|four)(?!\d)/i.test(line))) return false
    if (group.isRow) return true
    const until = ctx.groups[i + 1]?.line ?? Infinity
    const since = ctx.groups[i - 1].line
    const own = rows.filter((row) => row.dist !== null && row.line >= group.line && row.line < until)
    const others = rows.filter((row) => row.dist !== null && row.line >= since && row.line < group.line)
    if (!own.length || !others.length) return false
    const last = ctx.groups[i + 1]?.mark ?? marks.length
    if (group.mark < last) return group.mark > 0 && marks[group.mark] <= marks[group.mark - 1]
    return own.some((row) => row.dow !== null && others.some((one) => one.dow === row.dow))
  })
  if (isOther) for (const row of rows) if (row.dist !== null) Object.assign(row, { dist: null, why: WHY.groups, race: false, notes: [] })

  // "Pune Half Marathon 2027" at the top of each page, "HM batch" between two weeks: a heading. Taken for a race it would hide
  // every jump after it.
  const named = rows.filter((row) => row.dist !== null && (row.named === 'half' || row.named === 'marathon'))
  for (const row of named) {
    const line = lines[row.line - 1]
    // "07/02 Ladakh half" is a race. "Wed core half" is not.
    if (row.short && !row.date) {
      Object.assign(row, { dist: null, why: WHY.none, race: false, notes: [] })
      continue
    }
    // Of several runs on one line none is a heading.
    if (line.length > 300) continue
    const isAgain = named.some((one) => one !== row && one.line !== row.line && lines[one.line - 1] === line && (!row.date || one.date?.d === row.date.d))
    const isAlone = !rows.some((one) => one !== row && one.line === row.line && one.dist !== null)
    // A day or a date on this line or on the one above, not one that stands further up over other runs.
    const above = lines[row.line - 2] ?? ''
    const isOwn = HAS_DAY.test(line) || HAS_DATE.test(line) || /\d[/.-]\d/.test(line) || (!rows.some((one) => one.line === row.line - 1 && one.dist !== null) && /\p{L}|\d/u.test(above) && !WEEK_AT.test(above))
    const isPlaced = isOwn && (row.dow !== null || row.date) && !(row.date && isAgain)
    const saysRace = (text) => tokens(text).some((_, k, toks) => isRace(toks, k))
    const isLast = row === rows.findLast((one) => one.dist !== null) && /^\W*(?:(?:the|my) )?(?:half[ -]?marathon|marathon|hm)\W*$/i.test(line)
    if (isPlaced || !isAlone || isLast || (/[\t|]/.test(line) && (row.dow !== null || row.date || /(?:^|[\t|]) *(?:week|wk|w)? ?\d{1,2} *[\t|]/i.test(line))) || /\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu.test(line) || /^\W*(?:(?:race|final|last|race day) )?(?:week|wk|w) ?\d{0,2}\W/i.test(line) || saysRace(line) || (!isAgain && saysRace(above))) continue
    Object.assign(row, { dist: null, why: WHY.raceName, race: false, notes: [] })
  }

  // The goal is another race than the last run of the plan, so that run is training.
  const goal = rows.findLast((row) => row.goal)
  const final = rows.findLast((row) => row.dist !== null)
  if (goal && final && !final.race && !final.named && Math.abs(inKm(final) - goal.goal) > 0.03 * goal.goal) final.training = true

  // "Long Run" on the line above its distance.
  for (const row of rows) {
    const above = lines[row.line - 2] ?? ''
    if (row.dist === null || row.race || above.length > 200 || lines[row.line - 1].length > 200 || /\d/.test(above) || /\p{L}/u.test(lines[row.line - 1].replace(/\d[\d.,:]{0,9} ?(?:kms?|k|mi|miles?|min|h)(?!\p{L})/giu, ''))) continue
    const words = tokens(above).map((tok) => tok.w)
    if (words.some((word) => TRAINING.has(word)) && !words.some((word) => word === 'race' || word === 'marathon')) row.training = true
    if (words.some((word, k) => LONG.has(word) && !MEDIUM.has(words[k - 1]))) row.long = true
  }

  // The parts of a run on lines of their own.
  // Once for each line: a long line can hold a thousand runs.
  const daysIn = []
  const hasOwnDay = (row) => (daysIn[row.line] ??= HAS_DAY.test(lines[row.line - 1])) || row.date
  const drop = (list) => { for (const row of list) if (row.dist !== null) Object.assign(row, { dist: null, why: WHY.inside, race: false, notes: [] }) }
  const split = (list) => { for (const row of list) if (row.dist !== null) Object.assign(row, { dist: null, why: WHY.parts, race: false, notes: [] }) }
  for (let i = 0; i < rows.length; i++) {
    const day = rows[i]
    // "Tue: Run - Tempo", "Warm up 3 km easy", "Main set 6 km", "Cool down 2 km"
    if (day.dow === null && !hasOwnDay(day)) {
      let end = i + 1
      while (rows[end] && rows[end].dow === null && !hasOwnDay(rows[end]) && rows[end].mark === day.mark && rows[end].line - rows[end - 1].line === 1) end++
      split(partsIn(rows.slice(i, end), lines))
      i = end - 1
      continue
    }
    if (day.dist === null || day.dow === null) continue
    if (hasOwnDay(day)) {
      // "Wed 10 km", "- 3 km easy", "- 4 km tempo", "- 3 km easy"
      let end = i + 1
      while (rows[end] && rows[end].dow === null && !hasOwnDay(rows[end]) && rows[end].mark === day.mark && rows[end].line - rows[end - 1].line < 2 && (rows[end].dist !== null || rows[end].why === WHY.parts)) end++
      const under = rows.slice(i + 1, end)
      const sum = under.reduce((all, row) => all + (row.dist === null ? 0 : inKm(row)), 0)
      // All of them together are the day. Or some are parts of it, and a long run under them is not.
      drop(under.length > 1 && Math.abs(sum - inKm(day)) <= 0.03 * sum ? under : partsIn(under, lines, day))
      continue
    }
    // "Tuesday", "2 km easy", "4 km tempo", "2 km easy", "Total: 8 km"
    let end = i + 1
    while (rows[end] && rows[end].dist !== null && rows[end].dow === day.dow && rows[end].mark === day.mark && rows[end].line - rows[end - 1].line === 1 && !hasOwnDay(rows[end])) end++
    const group = rows.slice(i, end)
    const text = group.map((row) => lines[row.line - 1].toLowerCase())
    if (group.length < 2 || text.some((line) => /(?<!\p{L})(?:am|pm|morning|evening|lunch|noon)(?!\p{L})/u.test(line))) continue
    const sum = group.reduce((all, row) => all + row.dist, 0)
    const total = rows[end]
    const figure = total?.why === WHY.weekTotal && total.line - rows[end - 1].line === 1 ? /(\d+(?:[.,]\d+)?) ?(?:kms?|k|mi|miles?)?(?!\p{L}|[\d.,])/iu.exec(lines[total.line - 1]) : null
    const isSession = group.length > 2 || group.some((row) => row.side) || text.some((line) => line.split(/[^\p{L}]+/u).some((word) => HARD.has(word)))
    if (figure && isSession && group.every((row) => row.unit === day.unit && !row.named) && Math.abs(Number(figure[1].replace(',', '.')) - sum) <= 0.03 * sum) {
      Object.assign(total, { ...day, id: total.id, line: total.line, text: total.text, dist: Number(figure[1].replace(',', '.')), span: [figure.index, figure.index + figure[0].trimEnd().length], side: false, total: true, notes: [NOTE.total], why: null })
      drop(group)
    } else if (group.some((row) => row.side)) split(partsIn(group, lines))
    else if ((isSession && text.some((line) => line.split(/[^\p{L}]+/u).some((word) => word !== 'steady' && HARD.has(word))) && group.every((row) => !row.named))) split(group)
    i = end - 1
  }
  // "Thursday", "Intervals", "Warm up 2 km", "6 x 400 m", "Cool down 2 km"
  split(rows.filter((row) => row.side && !row.total && SIDE_FIRST.test(lines[row.line - 1])))

  // "Tue 5 km threshold, total 7 km" is a run of 7 km, and "Sun 12 km, total 23 km" a run of 12 km in a week of 23.
  for (const row of rows) {
    const { rival } = row
    delete row.rival
    if (!rival || row.dist === null) continue
    const week = rows.filter((one) => one.mark === row.mark && one.week === row.week && one.dow !== null)
    const before = week.slice(0, week.indexOf(row)).filter((one) => one.dist !== null)
    const others = week.filter((one) => one !== row && one.dist !== null)
    const isLast = week.at(-1) === row
    const [whole, km] = [inKm(rival), inKm(row)]
    const sumOf = (list) => list.reduce((sum, one) => sum + inKm(one), 0)
    const planned = sumOf(others) + km
    // "Thu 4 km at pace, 10 km altogether" after 6 km on Tuesday may have been 10 km.
    const larger = others.reduce((sum, one) => sum + Math.max(inKm(one), one.other ?? 0), km)
    const isClose = (sum) => Math.abs(whole - sum) <= Math.max(0.5, 0.03 * whole)
    const isClosed = whole >= planned || planned - whole <= Math.max(1.05 * inKm({ dist: 1, unit: row.unit }), 0.05 * planned)
    const isOnHead = /^\W*(?:week|wk|w) ?\d/i.test(lines[row.line - 1])
    const isUnread = week.some((one) => one.dist === null && UNREAD.has(one.why))
    const take = () => Object.assign(row, { dist: rival.dist, unit: rival.unit, span: rival.span, side: false, total: true, notes: [NOTE.total] }, rival.line ? { line: rival.line } : {})
    const refuse = () => Object.assign(row, { dist: null, why: WHY.parts, race: false, notes: [] })
    const keep = () => Object.assign(row, { notes: [...row.notes, NOTE.weekTotal], other: whole })
    // "9 km incl. warm up" is no week.
    if (rival.isSure) take()
    else if (rival.isWeekly) keep()
    // The week's own sum, or what has been run since it began.
    else if ((isLast && others.length && (isClose(planned) || isClose(larger))) || (before.length && isClose(sumOf(before) + km))) keep()
    else if (rival.isFirst || (others.length && whole <= 0.8 * planned)) take()
    else if (!isLast) (rival.isHard ? take : isClosed ? keep : refuse)()
    // No part of a run is named, so nothing of that day explains the larger distance.
    else if (!rival.isHard || (!others.length && isOnHead)) keep()
    // One run a week, on its last days, may have the distance of the week beside it.
    else if (!others.length) (whole > 4 * km ? keep : isUnread || row.mark !== null ? refuse : take)()
    // As much as the runs of the week, or more: the week's. Less than them, it may be either.
    else (whole > 3 * km || isClosed ? keep : refuse)()
  }

  // What only the whole week can tell: how far its runs are together, and the longest of those with a day.
  const weekly = new Map()
  const weekOfRow = (row) => `${row.mark}:${row.week}`
  for (const row of rows) {
    if (row.dist === null || row.head) continue
    const km = inKm(row)
    const all = weekly.get(weekOfRow(row)) ?? { count: 0, sum: 0, days: 0, top: 0, long: Infinity, last: null }
    all.count++
    all.sum += km
    if (row.dow !== null) {
      all.days++
      all.top = Math.max(all.top, km)
    }
    if (row.long) all.long = Math.min(all.long, km)
    row.above = all.last
    all.last = row
    weekly.set(weekOfRow(row), all)
  }
  rows.forEach((row, i) => {
    const drop = (why) => Object.assign(row, { dist: null, why, race: false, notes: [] })
    if (row.dist === null) return
    if (row.head && rows[i + 1]?.mark === row.mark) return drop(WHY.headTotal)
    if (row.head && ctx.totals) return drop(WHY.weekTotal)
    const week = weekly.get(weekOfRow(row))
    const km = inKm(row)
    const plain = row.plain && !row.named && !row.race && !row.date
    // "Week 1: 40 km, long run 16 km": no run of a week is longer than its long run, so 40 km is the week.
    if (plain && row.dow === null && week && week.long < km && !row.long) return drop(WHY.weekTotal)
    const isSum = week && !row.head && Math.abs(week.sum - 2 * km) <= 0.02 * km
    // "24 km" on a line of its own, under "Tue 8 km" and "Sun 16 km".
    if (plain && row.dow === null && week?.days > 1 && week.top < km) return drop(isSum ? WHY.weekTotal : WHY.looseTotal)
    // The same under a day on a line of its own: "Sun", "12 km", "24 km".
    if (row.under && plain && km >= 0.98 * (week.sum - km) && week.count > 2 && week.last === row && row.above.dow === row.dow) return drop(isSum ? WHY.weekTotal : WHY.looseTotal)
    // "10k in 12 weeks", "Longest so far: 11 km": above the first week or day it is no run of the plan.
    if (row.early && ctx.marked) drop(WHY.heading)
  })

  // "Long run every Sunday" above weeks with one distance each.
  const everyLine = lines.findIndex((line) => EVERY.test(line))
  if (everyLine >= 0 && !rows.some((row) => row.dist !== null && (row.line <= everyLine || row.dow !== null || row.date))) {
    const dow = DAY_WORDS[EVERY.exec(lines[everyLine])[1].toLowerCase()]
    const runs = rows.filter((row) => row.dist !== null)
    if (ctx.marked && new Set(runs.map(weekOfRow)).size === runs.length) {
      for (const row of runs) Object.assign(row, { dow, pos: dow, long: true })
      rows = rows.filter((row) => row.line !== everyLine + 1)
    }
  }

  // One distance for each week, with no day and no word about a run: its longest run, or all of it.
  const perWeek = new Map()
  for (const row of rows) {
    if (row.dist === null) continue
    if (!perWeek.has(weekOfRow(row))) perWeek.set(weekOfRow(row), [])
    perWeek.get(weekOfRow(row)).push(row)
  }
  const single = [...perWeek.values()].filter((list) => list.length === 1 && ctx.marked && list[0].dow === null && !list[0].date && list[0].plain && !list[0].named && !list[0].race && !list[0].long).map(([row]) => row)
  const isBeside = single.length > 1 && single.length * 2 >= perWeek.size
  const beside = isBeside && (askedBeside === 'longest' || askedBeside === 'total') ? askedBeside : null
  if (beside === 'total') for (const row of single) Object.assign(row, { dist: null, why: WHY.weekTotal, race: false, notes: [] })

  // A plan may count its weeks down, or start again at 1 for its second month.
  const turns = marks.filter((week, i) => week !== marks[i - 1])
  const down = turns.length >= (head === 'left' ? 2 : 3) && turns.every((week, i) => !i || week < turns[i - 1])
  let restarts = false
  if (down || head === 'left') {
    const top = Math.max(...marks)
    for (const row of rows) row.week = Math.max(1, top - row.week + 1)
  } else if (table === null && turns.length > 2) {
    let add = 0
    const shift = marks.map((week, i) => {
      if (i && week === 1 && marks[i - 1] > 1) add += marks[i - 1]
      return add
    })
    restarts = add > 0
    for (const row of rows) if (row.mark !== null) row.week += shift[row.mark]
  }

  // Dates place the runs only when every run has one.
  let runs = rows.filter((row) => row.dist !== null)
  // Some runs have a date and some have neither a date nor a day. Without a week to hold on to, those cannot be placed.
  if (!marks.length && runs.filter((row) => row.date).length > 1 && runs.some((row) => !row.date && row.dow === null)) {
    for (const row of runs) if (!row.date) Object.assign(row, { dist: null, why: WHY.noDate, race: false, notes: [] })
    runs = rows.filter((row) => row.dist !== null)
  }
  const dated = runs.length > 0 && runs.every((row) => row.date)
  let dateOrder = null
  let needsDateOrder = false
  let lost = false
  // Weeks that count down were given other numbers, and 04/01 can be two days.
  let from = starts && !down && head !== 'left' && starts.date.a === undefined ? { week: starts.week, ...starts.date, ...(starts.is && { is: starts.is }) } : null
  if (dated) {
    from = null
    const open = runs.some((row) => row.date.a !== undefined)
    const fit = () => {
      const dates = runs.map((row) => row.date)
      return { dmy: dayNumbers(dates, 'dmy'), mdy: open ? dayNumbers(dates, 'mdy') : null }
    }
    let fits = fit()
    if (!fits.dmy && !fits.mdy) {
      // A list of the newest first.
      rows = rows.toReversed()
      runs = rows.filter((row) => row.dist !== null)
      fits = fit()
      if (!fits.dmy && !fits.mdy) {
        rows = rows.toReversed()
        runs = rows.filter((row) => row.dist !== null)
      }
    }
    if (!open) dateOrder = 'dmy'
    else if (askedOrder === 'dmy' || askedOrder === 'mdy') dateOrder = askedOrder
    else if (fits.dmy && !fits.mdy) dateOrder = 'dmy'
    else if (fits.mdy && !fits.dmy) dateOrder = 'mdy'
    else if (fits.dmy && fits.mdy) needsDateOrder = true
    const days = dateOrder ? fits[dateOrder] : null
    lost = !days && !needsDateOrder
    if (days) {
      from = { week: 1, y: runs[0].date.y, m: days[0].m, d: days[0].d }
      runs.forEach((row, i) => {
        const offset = days[i].n - days[0].n
        row.week = Math.floor(offset / 7) + 1
        row.pos = offset % 7
        row.when = `${days[i].d} ${MONTH_NAMES[days[i].m - 1]}`
      })
      let week = 1
      for (const row of rows) if (row.dist === null) row.week = week
      else week = row.week
    }
  }
  // Days for every run or every week go first. Where only some have one, the day the plan says it starts must agree with each of them.
  const isDown = down || head === 'left'
  const allBegun = begun.length > 0 && new Set(begun.map((one) => one.week)).size >= new Set(marks).size
  let startLine = null
  if (!dated && !allBegun && !(isDown && starts) && rows.length) {
    const on = rows.filter((row) => row.pos !== null || row.dist !== null).map((row) => row.line)
    const { said, line } = startSaid(lines, on, Math.min(...rows.filter((row) => row.dist !== null).map((row) => row.line)))
    // Weeks that count down or start again have other numbers here than in the plan.
    if (said && (said.week === 1 || !(isDown || restarts))) {
      const isOn = (row) => {
        // Above the first week stands the race of the whole plan. 3 January is no race of a plan that starts on 4 January.
        if (marks.length && row.mark === null && row.dist === null) return daysAfter(said, row.date).some((days) => days >= 0 && days < 300)
        return daysAfter(said, row.date).some((days) => Math.floor(days / 7) === row.week - said.week)
      }
      const isBegun = ({ week, date, is }) => daysAfter(said, date).some((days) => days === 7 * (week - said.week) || (is && days === 7 * (week - said.week) + 6))
      if (rows.every((row) => !row.date || isOn(row)) && (restarts ? begun.slice(0, 1) : begun).every(isBegun)) {
        if (!from) startLine = line
        from ??= said
      } else from = null
    }
  }
  const quiet = new Set(rows.filter((row) => row.dist === null && isQuiet(row, startLine, lines)))
  const needsM = !m && rows.some((row) => (row.why === WHY.metres && [...row.text.matchAll(SMALL_M)].some(([, figure]) => isSmall(figure))) || (row.why === WHY.notRun && M_RUN.test(row.text)))
  if (m === 'minutes' || m === 'metres') for (const row of rows) if (row.why === WHY.metres) row.why = m === 'minutes' ? WHY.time : WHY.short
  for (const row of rows) {
    for (const key of ['goal', 'short', 'date', 'mark', 'early', 'head', 'plain', 'long', 'side', 'total', 'under', 'above', 'other', 'own']) delete row[key]
    if (row.dist === null || !row.span) continue
    // Where the distance stands in the text as it was pasted.
    const { from, to } = pasted[row.line - 1]
    let [a, b] = [from[row.span[0]], to[row.span[1] - 1]]
    while (a < b && /\s/.test(source[a])) a++
    while (a < b && /\s/.test(source[b - 1])) b--
    row.at = [a, b]
  }

  if (ctx.minutes && !hint) {
    for (const row of runs) if (!row.unit) Object.assign(row, { dist: null, why: WHY.time, race: false, notes: [] })
    runs = runs.filter((row) => row.dist !== null)
  }

  // "Tue 45 easy" in a plan in kilometres is 45 minutes, or at least nothing to be sure of.
  if (!askedUnit && !hint) {
    const top = Math.max(0, ...runs.filter((row) => row.unit && !row.named).map((row) => row.dist))
    for (const row of runs) if (top && !row.unit && row.dist >= 30 && row.dist > 2 * top) Object.assign(row, { dist: null, why: WHY.minutes, race: false, notes: [] })
    runs = runs.filter((row) => row.dist !== null)
  }

  // "35 tempo" in a table with no units and no other run above 14 is 35 minutes, whatever unit the plan is in.
  const low = Math.max(0, ...runs.filter((row) => !row.named && row.dist < 30).map((row) => row.dist))
  for (const row of runs) if (low && row.span && !/\d ?(?:kms?|k|mi|miles?)(?!\p{L})/iu.test(lines[row.line - 1].slice(row.span[0], row.span[1] + 6)) && row.dist >= 30 && row.dist > 2 * low && /(?<!\p{L})(?:tempo|easy|steady|recovery|threshold|jog)(?!\p{L})/iu.test(row.text)) Object.assign(row, { dist: null, why: WHY.minutes, race: false, notes: [] })
  runs = runs.filter((row) => row.dist !== null)

  // "Sat 9 Jan, 9.00" among distances with units, or alone: a date and the hour the run starts.
  const bares = runs.filter((row) => !row.unit && !row.named)
  const hasUnits = runs.some((row) => row.unit && !row.named)
  if (!askedUnit && bares.length && bares.every((row) => HOUR.test(row.text) && HAS_MONTH.test(row.text)) && (hasUnits || (!hint && bares.length === 1))) {
    for (const row of bares) Object.assign(row, { dist: null, why: WHY.time, race: false, notes: [] })
    runs = runs.filter((row) => row.dist !== null)
  }

  const count = (unit) => runs.filter((row) => row.unit === unit && !row.named).length
  const bare = count(null)
  const written = count('km') && count('mi') ? null : count('km') ? 'km' : count('mi') ? 'mi' : null
  const bareUnit = askedUnit === 'km' || askedUnit === 'mi' ? askedUnit : (hint ?? written)
  const unit = count('mi') > count('km') ? 'mi' : count('km') ? 'km' : (bareUnit ?? 'km')
  if (bareUnit) for (const row of runs) row.unit ??= bareUnit
  const missing = runs.length ? null : missingOf(rows)
  nameRows(rows)
  let hidden = []
  if (runs.length) {
    // A week of strength alone is still a week of the plan.
    const weeks = new Set(rows.filter((row) => !quiet.has(row)).map((row) => row.week))
    hidden = rows.filter((row) => quiet.has(row) && (row.dow === null || weeks.has(row.week)))
    rows = rows.filter((row) => !hidden.includes(row))
  }
  return {
    text: source,
    rows,
    quiet: hidden,
    lines,
    unit,
    needsUnit: bare > 0 && !bareUnit,
    needsM,
    m,
    needsDateOrder,
    // Two totals of a week, and nothing that says which week is which.
    needsWeeks: lost || (!ctx.marked && runs.length > 1 && runs.every((row) => row.dow === null && !row.date) && rows.filter((row) => row.why === WHY.weekTotal).length > 1) || (!ctx.marked && runs.length > MAX_LOOSE) || (ctx.unplaced && !ctx.marked && runs.length > 2),
    needsBeside: isBeside && !beside,
    beside,
    dateOrder,
    // "Week ending | Distance": the date names the week and not the day of its run.
    starts: dated && lines.some((line) => !/\d/.test(line) && line.split(/[\t|,;]/).some((cell) => ENDS_HEAD.test(cell.trim()))) ? null : from,
    countdown: down || head === 'left' ? Math.max(...marks) : null,
    restarts,
    missing,
    twice: halfOf(source),
    cut: source.length > MAX_CHARS || all.length > MAX_LINES || ctx.full,
    rests,
  }
}

const WARM = /(?<!\p{L})(?:warm(?:ing)?[ -]?up|warmup|wu|einlaufen|échauffement|calentamiento|riscaldamento|inlopen|uppvärmning|aquecimento)(?!\p{L})|(?<!\p{L})w\/u(?!\p{L})/iu
const COOL = /(?<!\p{L})(?:cool(?:ing)?[ -]?down|cooldown|warm[ -]?down|cd|auslaufen|enfriamiento|defaticamento|uitlopen|nedvarvning)(?!\p{L})|(?<!\p{L})c\/d(?!\p{L})/iu
const EVERY = new RegExp(`^[^\\d]{0,20}(?<!\\p{L})long runs?(?!\\p{L})[^\\d]{0,30}(?:every|each|all on|always on|on) (${DAY_WORD})s?[^\\p{L}\\d]*$`, 'iu')
const SIDE_FIRST = new RegExp(`^[^\\p{L}\\d]*(?:\\d+(?:[.,]\\d+)? ?(?:kms?|k|mi|miles?) (?:easy |jog )?)?(?:${WARM.source}|${COOL.source})`, 'iu')
// A long run, or one that says it is a run of its own.
const OWN_RUN = /(?<!\p{L})(?:long|longest|lsd|race|marathon)(?!\p{L}| (?:pace|effort|intensity|speed|rhythm)(?!\p{L}))/iu
const MAIN = /(?<!\p{L})(?:main|set|reps?)(?!\p{L})|@/iu

/**
 * Of runs on lines of their own, those that are parts of one session: a warm-up or a cool-down, what stands between the two, and the
 * hard run right beside one. "Run 11 km", "Cool down 2 km", "Run 14 km" has one part. `day` is the run above that they may belong to.
 */
function partsIn(list, lines, day = null) {
  const of = list.map((row) => lines[row.line - 1])
  const isOwn = (i) => OWN_RUN.test(of[i]) || (day && list[i].dist !== null && inKm(list[i]) > inKm(day))
  const isHard = (i) => MAIN.test(of[i]) || of[i].toLowerCase().split(/[^\p{L}]+/u).some((word) => HARD.has(word))
  const isSide = (i) => list[i].side || (list[i].why === WHY.parts && (WARM.test(of[i]) || COOL.test(of[i])))
  const out = new Set()
  for (let i = 0; i < list.length; i++) {
    if (!isSide(i)) continue
    out.add(list[i])
    const [warm, cool] = [WARM.test(of[i]), COOL.test(of[i])]
    if (warm && !cool) {
      let end = i + 1
      while (end < list.length && !isOwn(end) && !isSide(end)) end++
      const isClosed = end < list.length && isSide(end) && COOL.test(of[end]) && !WARM.test(of[end])
      if (isClosed) for (let k = i + 1; k < end; k++) out.add(list[k])
      else if (i + 1 < list.length && !isOwn(i + 1) && !isSide(i + 1) && (day || isHard(i + 1))) out.add(list[i + 1])
    } else if (cool && !warm && i && !isOwn(i - 1) && isHard(i - 1)) out.add(list[i - 1])
  }
  return [...out]
}

const missingOf = (rows) => {
  const count = (...whys) => rows.filter((row) => whys.includes(row.why)).length
  const [times, groups] = [count(WHY.time), count(WHY.groups, WHY.choices)]
  if (groups > 1 && groups >= times) return 'groups'
  return times > 1 && times * 2 >= rows.filter((row) => row.why !== WHY.none && row.why !== WHY.notRun).length ? 'times' : null
}

/**
 * The plan that was pasted two times, once, or null. Only where its lines name their weeks or their dates: two weeks with no number
 * may really be the same.
 */
function halfOf(source) {
  const text = source.trim()
  const first = text.split('\n', 1)[0].trim()
  if (first.length < 3 || !/\d/.test(text) || text.length < 40) return null
  const same = (one) => one.replace(/\s+/g, ' ').trim()
  let at = text.indexOf(first, 1)
  // The halves are as long as each other, give or take the blanks between them.
  for (let tries = 0; at > 0 && tries < 200; tries++, at = text.indexOf(first, at + 1)) {
    const half = text.slice(0, at)
    if (Math.abs(2 * at - text.length) > 20 + 0.05 * text.length || same(half) !== same(text.slice(at))) continue
    const lines = half.split('\n')
    return lines.some((line) => WEEK_AT.test(clean(asPasted(line)).text.replace(BULLET, '').trim()) || /\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}/.test(line) || HAS_DATE.test(line)) ? half.trimEnd() : null
  }
  return null
}
