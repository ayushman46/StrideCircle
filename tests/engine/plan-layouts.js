// Training plans in the layouts people really have them in: a charity's PDF, a club's sheet, a coach's spreadsheet, an
// app's export, a table written in a chat. The layouts are real. Every plan in them is invented for this file: the
// distances are made up, and none is copied from a book, an app, a site or a person.
//
// Each one: a name, the text as it would be pasted, and the runs that a careful person reads in it, as 'w1 Tue 5km'.
// '?' is a number whose unit the plan does not say. `options` are the answers to what the page asks.
// `missed` are the runs we do not read: each is either listed on the page as not checked, or the page asks about it.

export const LAYOUTS = [
  // ---- Tables from spreadsheets ---------------------------------------------------------------------------------
  ['a club sheet with codes in its cells', `Week\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tTotal
1\tRest\tE 5 mi\tMLR 8 mi\tRec 4 mi\tRest\tE 5 mi\tLR 12 mi\t34
2\tRest\tE 5 mi\tMLR 9 mi\tRec 4 mi\tRest\tE 5 mi\tLR 13 mi\t36
3\tRest\tE 5 mi\tT 6 mi\tRec 4 mi\tRest\tE 4 mi\tLR 10 mi\t29`,
  'w1 Tue 5mi, w1 Wed 8mi, w1 Thu 4mi, w1 Sat 5mi, w1 Sun 12mi, w2 Tue 5mi, w2 Wed 9mi, w2 Thu 4mi, w2 Sat 5mi, w2 Sun 13mi, w3 Tue 5mi, w3 Wed 6mi, w3 Thu 4mi, w3 Sat 4mi, w3 Sun 10mi'],

  ['the same codes behind bare numbers', `Wk\tMon\tTue\tWed\tThu\tFri\tSat\tSun
1\tOff\t6 E\t9 MLR\t5 R\tOff\t4 E\t13 LR
2\tOff\t6 E\t10 MLR\t5 R\tOff\t4 E\t14 LR`,
  'w1 Tue 6?, w1 Wed 9?, w1 Thu 5?, w1 Sat 4?, w1 Sun 13?, w2 Tue 6?, w2 Wed 10?, w2 Thu 5?, w2 Sat 4?, w2 Sun 14?'],

  ['"10 w/ 6 @ MP" and "8 w/ 4 @ LT"', `Week\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tMiles
6\tRest\t8 w/ 4 @ LT\t11\t5\tRest\t5\t16 w/ 8 @ MP\t45
7\tRest\t9 w/ 5 @ 15K-HM pace\t12\t5\tRest\t5\t17\t48
8\tRest\t8 w/ 5x600 @ 5K\t10\t4\tRest\t4\t13\t39`,
  'w6 Tue 8mi, w6 Wed 11mi, w6 Thu 5mi, w6 Sat 5mi, w6 Sun 16mi, w7 Tue 9mi, w7 Wed 12mi, w7 Thu 5mi, w7 Sat 5mi, w7 Sun 17mi, w8 Tue 8mi, w8 Wed 10mi, w8 Thu 4mi, w8 Sat 4mi, w8 Sun 13mi'],

  ['weeks to goal, with a total of miles and "miles total" in a cell', `Weeks to goal\tMonday\tTuesday\tWednesday\tThursday\tFriday\tSaturday\tSunday\tWeekly total
5\tRest\tLactate threshold 9 miles w/ 4 miles @ LT pace\tRest\tEndurance 11 miles\tRecovery 5 miles\tRest\tLong run 15 miles\t40
4\tRest\tRecovery 6 miles\tVO2max 8 miles w/ 5 x 800 m @ 5K pace\tRest\tRecovery 5 miles\tRest\tLong run 17 miles\t36
3\tRest\tRecovery 5 miles\tRest\tEndurance 9 miles\tRest\tRecovery 4 miles\tLong run 13 miles\t31`,
  'w1 Tue 9mi, w1 Thu 11mi, w1 Fri 5mi, w1 Sun 15mi, w2 Tue 6mi, w2 Wed 8mi, w2 Fri 5mi, w2 Sun 17mi, w3 Tue 5mi, w3 Thu 9mi, w3 Sat 4mi, w3 Sun 13mi'],

  ['two cells for a day: morning and evening rows', `Week\tSession\tMon\tTue\tWed\tThu\tFri\tSat\tSun
1\tAM\t6 km\t10 km\t12 km\t8 km\trest\t10 km\t22 km
\tPM\t\t6 km\t\t6 km\t\t\t
2\tAM\t6 km\t11 km\t12 km\t8 km\trest\t10 km\t24 km
\tPM\t\t6 km\t\t7 km\t\t\t`,
  'w1 Mon 6km, w1 Tue 10km, w1 Tue 6km, w1 Wed 12km, w1 Thu 8km, w1 Thu 6km, w1 Sat 10km, w1 Sun 22km, w2 Mon 6km, w2 Tue 11km, w2 Tue 6km, w2 Wed 12km, w2 Thu 8km, w2 Thu 7km, w2 Sat 10km, w2 Sun 24km'],

  ['a merged cell for the phase before the week', `Phase\tWeek\tMon\tTue\tWed\tThu\tFri\tSat\tSun
Base\t1\t-\t6 km\t-\t8 km\t-\t5 km\t13 km
\t2\t-\t6 km\t-\t8 km\t-\t5 km\t14 km
Build\t3\t-\t7 km\t-\t9 km\t-\t5 km\t16 km
\t4\t-\t5 km\t-\t7 km\t-\t4 km\t11 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sat 5km, w2 Sun 14km, w3 Tue 7km, w3 Thu 9km, w3 Sat 5km, w3 Sun 16km, w4 Tue 5km, w4 Thu 7km, w4 Sat 4km, w4 Sun 11km'],

  ['the week in a merged cell over the rows of its days', `Week\tDay\tSession\tKm
1\tMonday\tRest\t
\tTuesday\tEasy\t6
\tThursday\tTempo\t8
\tSunday\tLong\t14
2\tTuesday\tEasy\t6
\tThursday\tHills\t7
\tSunday\tLong\t16`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 7km, w2 Sun 16km'],

  ['a distance row and a workout row for each week', `\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tTotal
Week 1\tRest\tEasy\tTempo\tRest\tEasy\tRest\tLong\t
km\t0\t6\t8\t0\t5\t0\t13\t32
Week 2\tRest\tEasy\tHills\tRest\tEasy\tRest\tLong\t
km\t0\t6\t8\t0\t6\t0\t15\t35`,
  'w1 Tue 6km, w1 Wed 8km, w1 Fri 5km, w1 Sun 13km, w2 Tue 6km, w2 Wed 8km, w2 Fri 6km, w2 Sun 15km'],

  ['a week number, its first day and the seven days', `Week\tDate\tMon\tTue\tWed\tThu\tFri\tSat\tSun\tKM
1\t04/01/2027\tRest\t6\t8\tRest\t6\tRest\t14\t34
2\t11/01/2027\tRest\t6\t9\tRest\t6\tRest\t15\t36
3\t18/01/2027\tRest\t6\t6\tRest\t5\tRest\t11\t28`,
  'w1 Tue 6km, w1 Wed 8km, w1 Fri 6km, w1 Sun 14km, w2 Tue 6km, w2 Wed 9km, w2 Fri 6km, w2 Sun 15km, w3 Tue 6km, w3 Wed 6km, w3 Fri 5km, w3 Sun 11km'],

  ['total, longest and percent at the end of the row', `Week\tMon\tWed\tFri\tSun\tTotal km\tLong run %\t+/- %
1\t5\t8\t6\t12\t31\t39%\t
2\t5\t8\t7\t14\t34\t41%\t10%
3\t5\t6\t5\t10\t26\t38%\t-24%`,
  'w1 Mon 5km, w1 Wed 8km, w1 Fri 6km, w1 Sun 12km, w2 Mon 5km, w2 Wed 8km, w2 Fri 7km, w2 Sun 14km, w3 Mon 5km, w3 Wed 6km, w3 Fri 5km, w3 Sun 10km'],

  ['"5-6" in every cell, and a footnote under the table', `Week\tTue\tThu\tSat\tSun
1\t5-6\t7-8\t4-5\t12-13
2\t5-6\t8-9\t4-5\t14-15
* all runs at easy pace unless marked. 1 mile = 1.6 km
All distances in km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 13km, w2 Tue 6km, w2 Thu 9km, w2 Sat 5km, w2 Sun 15km'],

  ['footnote marks on the numbers', `Week | Tue | Thu | Sun
1 | 5 km | 7 km* | 12 km
2 | 5 km | 7 km* | 14 km†
3 | 5 km | 8 km** | 10 km (1)
* 3 km of it at tempo pace
** hills
† practise your race breakfast
(1) cutback week`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sun 14km, w3 Tue 5km, w3 Thu 8km, w3 Sun 10km'],

  ['a raised figure pasted as a digit beside the distance', `Week\tTue\tThu\tSun
1\t5 km\t7 km¹\t12 km²
2\t5 km\t8 km¹\t14 km²
¹ with 4 strides
² flat route`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 12km, w2 Tue 5km, w2 Thu 8km, w2 Sun 14km'],

  ['cells with the run on one line and its pace on the next', `Week\tTue\tThu\tSun
1\t"Easy 6 km
6:10/km"\t"Tempo 8 km
5:05/km"\t"Long 14 km
6:20/km"
2\t"Easy 6 km
6:10/km"\t"Tempo 9 km
5:05/km"\t"Long 16 km
6:20/km"`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 9km, w2 Sun 16km'],

  ['a column of paces beside the distance', `Day,Workout,Distance,Pace
Tue,Easy,6 km,6:10
Thu,Tempo,8 km,5:05
Sun,Long,14 km,6:20
Tue,Easy,6 km,6:10
Thu,Tempo,9 km,5:05
Sun,Long,16 km,6:20`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 9km, w2 Sun 16km'],

  ['the same plan in miles and in kilometres side by side', `Week\tDay\tWorkout\tMiles\tKm
1\tTue\tEasy\t4\t6.4
1\tSun\tLong\t8\t12.9
2\tTue\tEasy\t4\t6.4
2\tSun\tLong\t9\t14.5`,
  'w1 Tue 4mi, w1 Sun 8mi, w2 Tue 4mi, w2 Sun 9mi'],

  ['two weeks side by side', `Week 1\t\tWeek 2\t
Tue\t5 km\tTue\t6 km
Thu\t7 km\tThu\t7 km
Sun\t12 km\tSun\t13 km`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 12km, w2 Tue 6km, w2 Thu 7km, w2 Sun 13km'],

  ['a calendar with the day of the month above each run', `Mon\tTue\tWed\tThu\tFri\tSat\tSun
4\t5\t6\t7\t8\t9\t10
Rest\t6 km\tRest\t8 km\tRest\t5 km\t13 km
11\t12\t13\t14\t15\t16\t17
Rest\t6 km\tRest\t9 km\tRest\t5 km\t14 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 13km, w2 Tue 6km, w2 Thu 9km, w2 Sat 5km, w2 Sun 14km'],

  ['a calendar from Sunday to Saturday', `Sun\tMon\tTue\tWed\tThu\tFri\tSat
10 mi\tRest\t4 mi\t6 mi\t4 mi\tRest\t3 mi
11 mi\tRest\t4 mi\t6 mi\t5 mi\tRest\t3 mi`,
  'w1 Sun 10mi, w1 Tue 4mi, w1 Wed 6mi, w1 Thu 4mi, w1 Sat 3mi, w2 Sun 11mi, w2 Tue 4mi, w2 Wed 6mi, w2 Thu 5mi, w2 Sat 3mi'],

  ['a CSV from a spreadsheet with a title above it', `Spring half 2027,,,,,,,
Week,Mon,Tue,Wed,Thu,Fri,Sat,Sun
1,Rest,6km easy,Rest,7km steady,Rest,5km,12km long
2,Rest,6km easy,Rest,8km steady,Rest,5km,13km long`,
  'w1 Tue 6km, w1 Thu 7km, w1 Sat 5km, w1 Sun 12km, w2 Tue 6km, w2 Thu 8km, w2 Sat 5km, w2 Sun 13km'],

  // ---- Tables written in a chat ---------------------------------------------------------------------------------
  ['a markdown table with bold weeks and words in the cells', `Here's a 3-week starter block for you:

| Week | Monday | Tuesday | Wednesday | Thursday | Friday | Saturday | Sunday | Weekly Total |
|:----:|--------|---------|-----------|----------|--------|----------|--------|:------------:|
| **1** | Rest | Easy 5 km | Strength | Tempo 6 km (2 km WU, 3 km @ T, 1 km CD) | Rest | Easy 4 km | **Long 12 km** | **27 km** |
| **2** | Rest | Easy 5 km | Strength | Intervals 7 km (6 × 400 m) | Rest | Easy 4 km | **Long 13 km** | **29 km** |
| **3** *(cutback)* | Rest | Easy 4 km | Strength | Easy 5 km + 4 strides | Rest | Easy 3 km | **Long 9 km** | **21 km** |

Let me know if you'd like me to adjust the paces!`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sat 4km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sat 4km, w2 Sun 13km, w3 Tue 4km, w3 Thu 5km, w3 Sat 3km, w3 Sun 9km'],

  ['headings, bold days and a total under each week', `### Week 1 (Base) — 25 km total
- **Tue:** 6 km easy (Zone 2, 6:15–6:30/km)
- **Thu:** 7 km with 3 km at tempo
- **Sun:** 12 km long run

**Total: 25 km**

### Week 2 (Base) — 28 km total
- **Tue:** 6 km easy (Zone 2, 6:15–6:30/km)
- **Thu:** 8 km with 4 km at tempo
- **Sun:** 14 km long run

**Total: 28 km**`,
  'w1 Tue 6km, w1 Thu 7km, w1 Sun 12km, w2 Tue 6km, w2 Thu 8km, w2 Sun 14km'],

  ['a markdown table of days for each week', `## Week 1
| Day | Workout | Distance | Pace |
|---|---|---|---|
| Mon | Rest | – | – |
| Tue | Easy run | 5 km | 6:30/km |
| Thu | Intervals: 5 × 800 m | 8 km | 4:50/km |
| Sun | Long run | 13 km | 6:45/km |

## Week 2
| Day | Workout | Distance | Pace |
|---|---|---|---|
| Mon | Rest | – | – |
| Tue | Easy run | 6 km | 6:30/km |
| Thu | Tempo | 8 km | 5:20/km |
| Sun | Long run | 15 km | 6:45/km |`,
  'w1 Tue 5km, w1 Thu 8km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sun 15km'],

  ['a table of key runs: easy, quality and long', `| Week | Easy runs | Quality | Long run | Total |
|---|---|---|---|---|
| 1 | 2 × 6 km | 8 km tempo | 14 km | 34 km |
| 2 | 2 × 6 km | 8 km hills | 16 km | 36 km |
| 3 | 2 × 5 km | 6 km easy | 11 km | 27 km |`,
  'w1 6km, w1 6km, w1 8km, w1 14km, w2 6km, w2 6km, w2 8km, w2 16km, w3 5km, w3 5km, w3 6km, w3 11km',
  { missed: 'w1 6km, w1 6km, w2 6km, w2 6km, w3 5km, w3 5km' }],

  ['weeks in a range in the first column', `| Weeks | Tue | Thu | Sun |
|---|---|---|---|
| 1-2 | 5 km | 6 km | 12 km |
| 3-4 | 6 km | 7 km | 14 km |
| 5 | 5 km | 5 km | 10 km |`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sun 12km, w2 Tue 5km, w2 Thu 6km, w2 Sun 12km, w3 Tue 6km, w3 Thu 7km, w3 Sun 14km, w4 Tue 6km, w4 Thu 7km, w4 Sun 14km, w5 Tue 5km, w5 Thu 5km, w5 Sun 10km',
  { missed: 'w1 Tue 5km, w1 Thu 6km, w1 Sun 12km, w2 Tue 5km, w2 Thu 6km, w2 Sun 12km, w3 Tue 6km, w3 Thu 7km, w3 Sun 14km, w4 Tue 6km, w4 Thu 7km, w4 Sun 14km' }],

  ['a plan in phases with a taper', `**Phase 1: Base (Weeks 1–2)**

Week 1: Tue 8 km E, Thu 9 km E, Sun 18 km L
Week 2: Tue 8 km E, Thu 10 km w/ 5 km @ T, Sun 20 km L

**Phase 2: Taper (Weeks 3–4)**

Week 3: Tue 6 km E, Thu 8 km w/ 3 km @ M, Sun 13 km L
Week 4: Tue 5 km E, Thu 3 km shakeout, Sun 🏁 Half marathon (21.1 km)`,
  'w1 Tue 8km, w1 Thu 9km, w1 Sun 18km, w2 Tue 8km, w2 Thu 10km, w2 Sun 20km, w3 Tue 6km, w3 Thu 8km, w3 Sun 13km, w4 Tue 5km, w4 Thu 3km, w4 Sun 21.1km race'],

  // ---- A table that lost its shape in a PDF ---------------------------------------------------------------------
  ['a charity PDF: every cell on lines of its own, the distance twice', `SAMPLE 2 WEEK PLAN

MONDAY

TUESDAY

WEDNESDAY

THURSDAY

FRIDAY

SATURDAY

SUNDAY

WEEK 1

6km
6km Easy Run

7km
Over and Under

Rest

8km
Hills

Rest

14km
14km Long Run

Rest

WEEK 2

6km
6km Easy Run

7km
Tempo Blocks

Rest

7.5km
Broken Kms

Rest

16km
16km Long Run

Rest`,
  'w1 Mon 6km, w1 Tue 7km, w1 Thu 8km, w1 Sat 14km, w2 Mon 6km, w2 Tue 7km, w2 Thu 7.5km, w2 Sat 16km'],

  ['a PDF list: day, workout and distance on three lines', `Week 1

Day

Workout

Distance

Tue

Easy run

3-4 mi

Thu

Easy run

4 mi

Sun

Long run

8 mi

Week 2

Day

Workout

Distance

Tue

Easy run

4 mi

Thu

Tempo

5 mi

Sun

Long run

9 mi`,
  'w1 Tue 4mi, w1 Thu 4mi, w1 Sun 8mi, w2 Tue 4mi, w2 Thu 5mi, w2 Sun 9mi'],

  ['a PDF line broken inside a run', `Week 1
Tue: 6 km easy with
4 strides at the end
Thu: 8 km with the last 3
km at tempo
Sun: 14 km long run, slow
and flat
Week 2
Tue: 6 km easy
Sun: 15 km long run`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Sun 15km'],

  ['a distance and its unit broken over two lines', `Week 1
Tue: easy run of 6
km
Sun: long run of 14
km
Week 2
Tue: easy run of 7
km
Sun: long run of 15
km`,
  'w1 Tue 6km, w1 Sun 14km, w2 Tue 7km, w2 Sun 15km'],

  ['two columns of a PDF pasted line by line', `Week 1                      Week 2
Tue 5 km easy               Tue 6 km easy
Thu 7 km steady             Thu 7 km steady
Sun 12 km long              Sun 13 km long`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 12km, w2 Tue 6km, w2 Thu 7km, w2 Sun 13km'],

  ['a table from a PDF with only spaces between its columns', `Week  Mon   Tue   Wed   Thu   Fri   Sat   Sun
1     Rest  5 km  Rest  6 km  Rest  4 km  12 km
2     Rest  5 km  Rest  7 km  Rest  4 km  13 km
3     Rest  4 km  Rest  5 km  Rest  4 km  9 km`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sat 4km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sat 4km, w2 Sun 13km, w3 Tue 4km, w3 Thu 5km, w3 Sat 4km, w3 Sun 9km'],

  ['the same with bare numbers and a total', `Week Mon Tue Wed Thu Fri Sat Sun Total
1 Rest 3 Rest 4 Rest 3 8 18
2 Rest 3 Rest 4 Rest 3 9 19
3 Rest 3 Rest 5 Rest 3 10 21`,
  'w1 Tue 3?, w1 Thu 4?, w1 Sat 3?, w1 Sun 8?, w2 Tue 3?, w2 Thu 4?, w2 Sat 3?, w2 Sun 9?, w3 Tue 3?, w3 Thu 5?, w3 Sat 3?, w3 Sun 10?'],

  ['the same with the week written as a word, and a mileage column', `Weeks Monday Tuesday Wednesday Thursday Friday Saturday Sunday Mileage
Week 1 Rest 3 miles Rest 4 miles Rest 3 miles 8 miles 18
Week 2 Rest 3 miles Rest 4 miles Rest 3 miles 9 miles 19`,
  'w1 Tue 3mi, w1 Thu 4mi, w1 Sat 3mi, w1 Sun 8mi, w2 Tue 3mi, w2 Thu 4mi, w2 Sat 3mi, w2 Sun 9mi'],

  // ---- Lines and lists --------------------------------------------------------------------------------------------
  ['a beginner plan in time with a distance now and then', `Week 1: Tue run 20 mins, Thu run 20 mins, Sat 3 km
Week 2: Tue run 25 mins, Thu run 25 mins, Sat 4 km
Week 3: Tue run 25 mins, Thu run/walk 30 mins, Sat 5 km (parkrun)`,
  'w1 Sat 3km, w2 Sat 4km, w3 Sat 5km'],

  ['a long plan: 18 weeks with cutback weeks and a race', Array.from({ length: 18 }, (_, i) => {
    const long = [13, 14, 16, 12, 17, 19, 21, 15, 23, 25, 27, 20, 29, 30, 32, 24, 16, 0][i]
    return `Week ${i + 1}${i % 4 === 3 ? ' (cutback)' : ''}: Tue 8 km easy; Thu ${i % 2 ? '10 km incl. 5 km @ MP' : '9 km steady'}; ${long ? `Sun ${long} km long` : 'Sun MARATHON'}`
  }).join('\n'),
  Array.from({ length: 18 }, (_, i) => `w${i + 1} Tue 8km, w${i + 1} Thu ${i % 2 ? 10 : 9}km, w${i + 1} Sun ${[13, 14, 16, 12, 17, 19, 21, 15, 23, 25, 27, 20, 29, 30, 32, 24, 16, '42.2km race'][i]}${i < 17 ? 'km' : ''}`).join(', ')],

  ['"M" after a number is marathon pace when miles are written out', `Week 1
Tue 8 miles w/ 4 M
Thu 6 miles E
Sun 15 miles w/ 8 @ M
Week 2
Tue 9 miles w/ 5 M
Sun 16 miles, last 6 at M`,
  'w1 Tue 8mi, w1 Thu 6mi, w1 Sun 15mi, w2 Tue 9mi, w2 Sun 16mi'],

  ['"M" is miles: 8M, 12M', `Week 1: Tue 6M easy, Thu 8M inc 4M tempo, Sun 13M long
Week 2: Tue 6M easy, Thu 9M inc 5M tempo, Sun 14M long`,
  'w1 Tue 6mi, w1 Thu 8mi, w1 Sun 13mi, w2 Tue 6mi, w2 Thu 9mi, w2 Sun 14mi', { options: { m: 'miles' } }],

  ['Daniels codes with the amount first: 2E + 3T + 2E', `Week 1
Tue 2E + 3 x 1T + 2E
Thu 7 km E
Sun 16 km L
Week 2
Tue 3E + 5T + 2E
Thu 7 km E
Sun 18 km L`,
  'w1 Tue 7km, w1 Thu 7km, w1 Sun 16km, w2 Tue 10km, w2 Thu 7km, w2 Sun 18km',
  { missed: 'w1 Tue 7km, w2 Tue 10km', summed: true }],

  ['letters for days in a line', `W1: M rest, T 5 km, W rest, T 6 km, F rest, S 5 km, S 11 km
W2: M rest, T 5 km, W rest, T 7 km, F rest, S 5 km, S 12 km`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sat 5km, w1 Sun 11km, w2 Tue 5km, w2 Thu 7km, w2 Sat 5km, w2 Sun 12km'],

  ['two-letter days', `Week 1
Mo rest
Tu 5 km
We 7 km
Th rest
Fr 5 km
Sa rest
Su 13 km
Week 2
Tu 5 km
We 8 km
Su 14 km`,
  'w1 Tue 5km, w1 Wed 7km, w1 Fri 5km, w1 Sun 13km, w2 Tue 5km, w2 Wed 8km, w2 Sun 14km'],

  ['two-letter days and no weeks', `Tu 5 km
Th 7 km
Su 13 km
Tu 5 km
Th 8 km
Su 14 km`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 13km, w2 Tue 5km, w2 Thu 8km, w2 Sun 14km'],

  ['a run and cross-training on one day', `Week 1
Mon: Swim 1500 m or rest
Tue: 6 km + 20 min core
Wed: Cycle 25 km easy
Thu: 8 km, then 30 min bike
Fri: Yoga
Sun: 14 km
Week 2
Tue: 6 km + 20 min core
Wed: Spin class 45 min
Sun: 15 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Sun 15km'],

  ['double days with AM and PM in one cell', `Week 1
Tue: AM 10 km easy / PM 6 km easy
Thu: am: 12 km with 6 km T; pm: 5 km
Sun: 24 km
Week 2
Tue: AM 10 km easy / PM 8 km easy
Sun: 26 km`,
  'w1 Tue 10km, w1 Tue 6km, w1 Thu 12km, w1 Thu 5km, w1 Sun 24km, w2 Tue 10km, w2 Tue 8km, w2 Sun 26km'],

  ['double days as "6/4"', `All runs in miles
Week 1: Tue 6/4, Wed 10, Thu 6/4, Sun 16
Week 2: Tue 7/4, Wed 10, Thu 6/4, Sun 17`,
  'w1 Tue 6mi, w1 Tue 4mi, w1 Wed 10mi, w1 Thu 6mi, w1 Thu 4mi, w1 Sun 16mi, w2 Tue 7mi, w2 Tue 4mi, w2 Wed 10mi, w2 Thu 6mi, w2 Thu 4mi, w2 Sun 17mi'],

  ['a coach’s message', `Hi! This week I want you to do:
Tues - 6k easy
Thurs - 2k w/u, 4 x 1k @ 10k pace (90s rec), 2k c/d
Sat - parkrun (easy!)
Sun - 15k, keep it slow
See you at the track, 7pm. Any niggles let me know.`,
  'w1 Tue 6km, w1 Sat 5km, w1 Sun 15km'],

  ['warm-up, main set and cool-down, with the whole in front', `Week 1
Tue 9 km: 2 km WU, 5 x 1 km @ I w/ 400 m jog, 2 km CD
Sun 15 km: 10 km E, 5 km @ MP
Week 2
Tue 10 km (2 WU + 6 T + 2 CD)
Sun 17 km`,
  'w1 Tue 9km, w1 Sun 15km, w2 Tue 10km, w2 Sun 17km'],

  ['pyramids and ladders', `Week 1: Tue 400/800/1200/800/400 m, Thu 8 km, Sun 14 km
Week 2: Tue 1-2-3-2-1 min hard, Thu 8 km, Sun 15 km
Week 3: Tue 10-8-6-4-2 min, Thu 8 km, Sun 16 km`,
  'w1 Thu 8km, w1 Sun 14km, w2 Thu 8km, w2 Sun 15km, w3 Thu 8km, w3 Sun 16km'],

  ['a target time and a heart rate on every line', `Week 1
Tue 6 km @ 6:00-6:20 HR<145
Thu 10 km @ 5:30 HR 150-160
Sun 16 km in 1:40-1:45, HR under 145
Week 2
Tue 6 km @ 6:00-6:20 HR<145
Sun 18 km in 1:52-1:58, HR under 145`,
  'w1 Tue 6km, w1 Thu 10km, w1 Sun 16km, w2 Tue 6km, w2 Sun 18km'],

  ['the days as dates with a weekday before them', `Tue 5 Jan – 6 km easy
Thu 7 Jan – 8 km tempo
Sun 10 Jan – 14 km long
Tue 12 Jan – 6 km easy
Sun 17 Jan – 15 km long`,
  'w1 5 January 6km, w1 7 January 8km, w1 10 January 14km, w2 12 January 6km, w2 17 January 15km'],

  ['American dates: month first', `1/12 - 4 mi easy
1/14 - 5 mi tempo
1/17 - 9 mi long
1/19 - 4 mi easy
1/24 - 10 mi long`,
  'w1 12 January 4mi, w1 14 January 5mi, w1 17 January 9mi, w2 19 January 4mi, w2 24 January 10mi'],

  ['German dates with points', `Di, 12.01.: 6 km locker
Do, 14.01.: 8 km zügig
So, 17.01.: 14 km lang
Di, 19.01.: 6 km locker
So, 24.01.: 15 km lang`,
  'w1 12 January 6km, w1 14 January 8km, w1 17 January 14km, w2 19 January 6km, w2 24 January 15km'],

  ['weeks by their dates', `Jan 4 - Jan 10: Tue 5 mi, Thu 6 mi, Sun 10 mi
Jan 11 - Jan 17: Tue 5 mi, Thu 6 mi, Sun 11 mi
Jan 18 - Jan 24: Tue 4 mi, Thu 5 mi, Sun 8 mi`,
  'w1 Tue 5mi, w1 Thu 6mi, w1 Sun 10mi, w2 Tue 5mi, w2 Thu 6mi, w2 Sun 11mi, w3 Tue 4mi, w3 Thu 5mi, w3 Sun 8mi'],

  ['a list of long runs only', `Long runs
Wk 1 12 km
Wk 2 14 km
Wk 3 16 km
Wk 4 12 km (cutback)
Wk 5 18 km`,
  'w1 12km, w2 14km, w3 16km, w4 12km, w5 18km', { options: { beside: 'longest' } }],

  ['the run described before its distance, with a colon for each', `Week 1
Easy Run: 5 km
Interval Run: 6 km
Long Run: 12 km
Week 2
Easy Run: 5 km
Tempo Run: 7 km
Long Run: 13 km`,
  'w1 5km, w1 6km, w1 12km, w2 5km, w2 7km, w2 13km'],

  ['run 1, run 2 and run 3', `Week 1
Run 1: 5 km easy
Run 2: 6 km with 4 x 30 sec fast
Run 3: 11 km long
Week 2
Run 1: 5 km easy
Run 2: 7 km with 5 x 30 sec fast
Run 3: 12 km long`,
  'w1 5km, w1 6km, w1 11km, w2 5km, w2 7km, w2 12km'],

  ['session 1 of 3, and minutes with the distance beside them', `Week 1
Session 1 (40 min, approx 6 km)
Session 2 (45 min / 7 km)
Session 3 (90 min / 13 km)
Week 2
Session 1 (40 min, approx 6 km)
Session 2 (50 min / 8 km)
Session 3 (95 min / 14 km)`,
  'w1 6km, w1 7km, w1 13km, w2 6km, w2 8km, w2 14km'],

  ['optional runs and "or rest"', `Week 1: Mon rest or 3 km, Tue 6 km, Thu 7 km, Sat optional 4 km, Sun 13 km
Week 2: Mon rest or 3 km, Tue 6 km, Thu 8 km, Sat optional 4 km, Sun 14 km`,
  'w1 Mon 3km, w1 Tue 6km, w1 Thu 7km, w1 Sat 4km, w1 Sun 13km, w2 Mon 3km, w2 Tue 6km, w2 Thu 8km, w2 Sat 4km, w2 Sun 14km'],

  ['a race inside the plan', `Week 3: Tue 6 km, Thu 5 km, Sun 10K race (+ 2 km WU and CD)
Week 4: Tue 6 km, Thu 8 km, Sun 15 km
Week 5: Tue 5 km, Thu 4 km, Sun HM race`,
  'w3 Tue 6km, w3 Thu 5km, w3 Sun 10km race, w4 Tue 6km, w4 Thu 8km, w4 Sun 15km, w5 Tue 5km, w5 Thu 4km, w5 Sun 21.1km race'],

  ['back-to-back long runs of an ultra plan', `Week 1: Tue 10 km, Thu 12 km, Sat 24 km trail (800 m+), Sun 16 km
Week 2: Tue 10 km, Thu 12 km, Sat 28 km trail (1,100 m+), Sun 18 km
Week 3: Tue 8 km, Thu 10 km, Sat 50K race (2000 m D+), Sun rest`,
  'w1 Tue 10km, w1 Thu 12km, w1 Sat 24km, w1 Sun 16km, w2 Tue 10km, w2 Thu 12km, w2 Sat 28km, w2 Sun 18km, w3 Tue 8km, w3 Thu 10km, w3 Sat 50km race'],

  ['the year and a version in the title', `Autumn Marathon 2027 - Plan v3 - 42.2 km
Prepared 12/12/2026
Week 1
Tue 7 km
Sun 16 km
Week 2
Tue 7 km
Sun 18 km`,
  'w1 Tue 7km, w1 Sun 16km, w2 Tue 7km, w2 Sun 18km'],

  ['checkboxes and what was done behind the arrow', `Week 1
[x] Tue 6 km -> did 6.2 km
[x] Thu 8 km -> did 7.5 km
[ ] Sun 14 km
Week 2
[ ] Tue 6 km
[ ] Sun 15 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Sun 15km'],

  // ---- Exports ----------------------------------------------------------------------------------------------------
  ['an app’s export with a start time and seconds', `Date,Name,Sport,Distance (km),Duration (s),Notes
2027-01-05 18:00,Easy run,Running,6.0,2200,
2027-01-07 18:00,Ride,Cycling,30.0,4000,
2027-01-10 09:00,Long run,Running,14.0,5300,bring 2 gels
2027-01-17 09:00,Long run,Running,15.0,5700,`,
  'w1 5 January 6km, w1 10 January 14km, w2 17 January 15km'],

  ['a calendar file as text', `Tue, Jan 5, 2027: Easy Run 4 mi
Wed, Jan 6, 2027: Rest
Sat, Jan 9, 2027: Long Run 8 mi
Tue, Jan 12, 2027: Easy Run 4 mi
Sat, Jan 16, 2027: Long Run 9 mi`,
  'w1 5 January 4mi, w1 9 January 8mi, w2 12 January 4mi, w2 16 January 9mi'],

  ['a distance with its unit in a column of its own, and the week as W1', `Week;Day;Type;Distance;Unit
W1;Tue;E;6;km
W1;Sun;L;14;km
W2;Tue;E;6;km
W2;Sun;L;16;km`,
  'w1 Tue 6km, w1 Sun 14km, w2 Tue 6km, w2 Sun 16km'],

  // ---- Other countries ----------------------------------------------------------------------------------------------
  ['Germany: a table with two-letter days', `Woche\tMo\tDi\tMi\tDo\tFr\tSa\tSo\tGesamt
1\tRuhe\t6 km DL\t-\t8 km TDL\t-\t5 km\t14 km LDL\t33 km
2\tRuhe\t6 km DL\t-\t9 km TDL\t-\t5 km\t16 km LDL\t36 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 14km, w2 Tue 6km, w2 Thu 9km, w2 Sat 5km, w2 Sun 16km'],

  ['Germany: lines with "Std." and decimal commas', `1. Woche
Di: 7,5 km ruhiger Dauerlauf
Do: 6 x 800 m, 2 km Ein- und Auslaufen
So: 15 km langer Dauerlauf
2. Woche
Di: 7,5 km ruhiger Dauerlauf
Do: 45 min Fahrtspiel
So: 1:45 Std. langer Lauf, ca. 17 km`,
  'w1 Tue 7.5km, w1 Sun 15km, w2 Tue 7.5km, w2 Sun 17km'],

  ['France: sessions named with their day', `Semaine\tSéance 1 (mardi)\tSéance 2 (jeudi)\tSortie longue (dimanche)
1\tEF 6 km\t3 x 1000 m (r = 2 min)\t12 km
2\tEF 7 km\t4 x 1000 m (r = 2 min)\t14 km
3 (allègement)\tEF 5 km\tEF 6 km\t10 km`,
  'w1 Tue 6km, w1 Sun 12km, w2 Tue 7km, w2 Sun 14km, w3 Tue 5km, w3 Thu 6km, w3 Sun 10km'],

  ['France: three-letter days', `Semaine 1
Mar : footing 6 km
Jeu : 8 km dont 3 km allure semi
Dim : sortie longue 14 km
Semaine 2
Mar : footing 6 km
Jeu : 8 km dont 4 km allure semi
Dim : sortie longue 15 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sun 15km'],

  ['Spain: rodaje and tirada larga', `SEMANA 1
Martes: 7 km rodaje suave
Jueves: 8 km, con 4 km a ritmo de media maratón
Domingo: tirada larga 15 km
SEMANA 2
Martes: 7 km rodaje suave
Jueves: 5 x 1000 m
Domingo: tirada larga 17 km`,
  'w1 Tue 7km, w1 Thu 8km, w1 Sun 15km, w2 Tue 7km, w2 Sun 17km'],

  ['Spain: a table with the days cut short', `Semana\tLun\tMar\tMié\tJue\tVie\tSáb\tDom\tTotal
1\tDescanso\t6 km\tDescanso\t8 km\tDescanso\t5 km\t14 km\t33 km
2\tDescanso\t6 km\tDescanso\t8 km\tDescanso\t5 km\t16 km\t35 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sat 5km, w2 Sun 16km'],

  ['Italy: lento, medio and lungo', `Settimana 1
Martedì: 8 km lento
Giovedì: 10 km medio
Domenica: lungo 18 km
Settimana 2
Martedì: 8 km lento
Giovedì: 6x1000
Domenica: lungo 20 km`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 18km, w2 Tue 8km, w2 Sun 20km'],

  ['the Netherlands: a table with two-letter days', `Week | Ma | Di | Wo | Do | Vr | Za | Zo
1 | rust | 6 km | rust | 8 km | rust | rust | 13 km
2 | rust | 6 km | rust | 8 km | rust | rust | 15 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sun 15km'],

  ['Sweden: Vecka with its days', `Vecka 1
Tisdag: 6 km lugnt
Torsdag: 8 km med 3 km tempo
Söndag: långpass 14 km
Vecka 2
Tisdag: 6 km lugnt
Torsdag: 8 km
Söndag: långpass 16 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sun 16km'],

  ['Portugal and Brazil: segunda to domingo', `Semana 1
Terça: 6 km leve
Quinta: 8 km moderado
Domingo: longão 14 km
Semana 2
Terça-feira: 6 km leve
Quinta-feira: 8 km moderado
Domingo: longão 16 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sun 16km'],

  ['Poland: a table with its own words', `Tydzień\tPon\tWt\tŚr\tCzw\tPt\tSob\tNdz
1\twolne\t6 km\twolne\t8 km\twolne\t5 km\t14 km
2\twolne\t6 km\twolne\t8 km\twolne\t5 km\t16 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sat 5km, w2 Sun 16km'],

  // ---- Written later, to see whether the reader had learned the layouts or only the plans above ------------------------
  ['a ten-mile plan in a chat, with a total in brackets beside the week', `**Week 1 (18 miles)**
Mon: Rest
Tue: 3 miles easy
Wed: 4 miles w/ 6 x 20 sec strides
Fri: 3 miles easy
Sun: 8 miles long

**Week 2 (20 miles)**
Tue: 4 miles easy
Wed: 4 miles w/ 2 @ tempo
Fri: 3 miles easy
Sun: 9 miles long`,
  'w1 Tue 3mi, w1 Wed 4mi, w1 Fri 3mi, w1 Sun 8mi, w2 Tue 4mi, w2 Wed 4mi, w2 Fri 3mi, w2 Sun 9mi'],

  ['a table with the long run in its own column and a note', `Week | Midweek 1 | Midweek 2 | Long run | Notes
1 | 6 km | 7 km | 12 km | start slow
2 | 6 km | 8 km | 14 km | take 1 gel at 8 km
3 | 5 km | 6 km | 10 km | easier week`,
  'w1 6km, w1 7km, w1 12km, w2 6km, w2 8km, w2 14km, w3 5km, w3 6km, w3 10km'],

  ['bare numbers with a multiplier and a pace behind "@"', `Miles for every run
Wk\tTue\tThu\tSat\tSun
9\t7 w/ 3 @ 10K\t10\t8 w/ 6x800 @ 5K\t18
10\t6\t11 w/ 7 @ HMP\t5\t14 w/ 10 @ MP
11\t6 + strides\t8\t5\t12`,
  'w9 Tue 7mi, w9 Thu 10mi, w9 Sat 8mi, w9 Sun 18mi, w10 Tue 6mi, w10 Thu 11mi, w10 Sat 5mi, w10 Sun 14mi, w11 Tue 6mi, w11 Thu 8mi, w11 Sat 5mi, w11 Sun 12mi'],

  ['weeks down with "17 weeks out" in a table', `Weeks out\tTue\tThu\tSun
3\t8 km\t10 km\t18 km
2\t8 km\t8 km\t14 km
1\t6 km\t5 km\t10 km
Race week\t5 km\t3 km\tHalf marathon`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 18km, w2 Tue 8km, w2 Thu 8km, w2 Sun 14km, w3 Tue 6km, w3 Thu 5km, w3 Sun 10km, w4 Tue 5km, w4 Thu 3km, w4 Sun 21.1km race'],

  ['a sheet with planned and actual for each day', `Week 1\tPlan\tActual
Mon\tRest\t
Tue\t6 km\t6.3 km
Thu\t7 km\t5 km
Sun\t13 km\t13.1 km
Week 2\tPlan\tActual
Tue\t6 km\t
Thu\t8 km\t
Sun\t14 km\t`,
  'w1 Tue 6km, w1 Thu 7km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sun 14km'],

  ['a plan with what was run in brackets', `Week 1
Tue 6 km (actual: 7 km)
Sun 12 km (ran 11 km)
Week 2
Tue 6 km
Sun 13 km`,
  'w1 Tue 6km, w1 Sun 12km, w2 Tue 6km, w2 Sun 13km'],

  ['a table from a PDF with "3-4 mi" and only spaces', `Week Mon Tue Wed Thu Fri Sat Sun
1 Rest 3-4 mi Rest 4 mi Rest 3 mi 7-8 mi
2 Rest 3-4 mi Rest 5 mi Rest 3 mi 9 mi
3 Rest 4 mi XT 5 mi Rest 3 mi 10 mi`,
  'w1 Tue 4mi, w1 Thu 4mi, w1 Sat 3mi, w1 Sun 8mi, w2 Tue 4mi, w2 Thu 5mi, w2 Sat 3mi, w2 Sun 9mi, w3 Tue 4mi, w3 Thu 5mi, w3 Sat 3mi, w3 Sun 10mi'],

  ['a table with only spaces whose cells have words in them', `Week Mon Tue Wed Thu Fri Sat Sun
1 Rest 5 km easy Rest 6 km tempo Rest 4 km easy 12 km long
2 Rest 5 km easy Rest 7 km hills Rest 4 km easy 14 km long`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sat 4km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sat 4km, w2 Sun 14km',
  { missed: 'w1 Tue 5km, w1 Thu 6km, w1 Sat 4km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sat 4km, w2 Sun 14km' }],

  ['a table with only spaces where an empty cell left nothing', `Week Mon Tue Wed Thu Fri Sat Sun
1 5 km 6 km 4 km 12 km
2 5 km 7 km 4 km 13 km`,
  'w1 5km, w1 6km, w1 4km, w1 12km, w2 5km, w2 7km, w2 4km, w2 13km',
  { missed: 'w1 5km, w1 6km, w1 4km, w1 12km, w2 5km, w2 7km, w2 4km, w2 13km' }],

  ['three columns of weeks from a PDF', `Week 4 Week 5 Week 6
Tue 6 km Tue 6 km Tue 5 km
Thu 8 km Thu 9 km Thu 6 km
Sat Rest Sat parkrun Sat Rest
Sun 16 km Sun 18 km Sun 12 km`,
  'w4 Tue 6km, w4 Thu 8km, w4 Sun 16km, w5 Tue 6km, w5 Thu 9km, w5 Sat 5km, w5 Sun 18km, w6 Tue 5km, w6 Thu 6km, w6 Sun 12km'],

  ['superscript marks on bare numbers', `Week\tTue\tThu\tSun (km)
1\t5\t7¹\t12²
2\t5\t8¹\t14²
¹ 4 x 20 sec strides at the end
² last 3 km faster`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sun 12km, w2 Tue 5km, w2 Thu 8km, w2 Sun 14km'],

  ['notes with letters and numbers under a list', `Week 1
Tue 5 km
Sun 11 km*
Week 2
Tue 5 km
Sun 12 km*
*take water with you if it is over 20 degrees, and turn round after 6 km`,
  'w1 Tue 5km, w1 Sun 11km, w2 Tue 5km, w2 Sun 12km'],

  ['a bulleted list with stars is no list of notes', `*Week 1*
* 5 km easy
* 7 km steady
* 12 km long
*Week 2*
* 5 km easy
* 13 km long`,
  'w1 5km, w1 7km, w1 12km, w2 5km, w2 13km'],

  ['blocks of weeks in a list', `Week,Day,Workout,Distance (km)
1-2,Tue,Easy,5
1-2,Sun,Long,11
3,Tue,Easy,6
3,Sun,Long,13`,
  'w1 Tue 5km, w1 Sun 11km, w2 Tue 5km, w2 Sun 11km, w3 Tue 6km, w3 Sun 13km',
  { missed: 'w1 Tue 5km, w1 Sun 11km, w2 Tue 5km, w2 Sun 11km' }],

  ['repeats without their total beside a warm-up', `Week 1
Tue 3 km easy, 5 x 1000 m fast
Thu 8 km + 6 x 80 m strides
Sun 15 km
Week 2
Tue 2 km, 8 x 400 m, 2 km
Sun 16 km`,
  'w1 Thu 8km, w1 Sun 15km, w2 Sun 16km'],

  ['a taper with the race on a date', `Week 1 (22 Feb): Tue 8 km, Thu 10 km, Sun 20 km
Week 2 (1 Mar): Tue 7 km, Thu 8 km, Sun 14 km
Week 3 (8 Mar): Tue 5 km, Thu 4 km, Sun 14 Mar: Half Marathon Race`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 20km, w2 Tue 7km, w2 Thu 8km, w2 Sun 14km, w3 Tue 5km, w3 Thu 4km, w3 Sun 21.1km race'],

  ['Germany: words for warming up and a half marathon', `Woche 1
Mo: Pause
Di: 2 km Einlaufen, 5 x 1000 m, 2 km Auslaufen
Do: 8 km locker mit 4 km im HM-Tempo
So: 15 km
Woche 2
Di: 7 km locker
So: Halbmarathon`,
  'w1 Thu 8km, w1 Sun 15km, w2 Tue 7km, w2 Sun 21.1km race'],

  ['France: two-letter days in a list', `Semaine 1
Lu repos
Ma 6 km
Je 7 km
Di 13 km
Semaine 2
Ma 6 km
Je 8 km
Di 14 km`,
  'w1 Tue 6km, w1 Thu 7km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sun 14km'],

  ['the Netherlands: lines with the days cut short', `Week 1
di: 6 km rustig
do: 8 km waarvan 3 km tempo
zo: 13 km duurloop
Week 2
di: 6 km rustig
do: 8 km
zo: 15 km duurloop`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 13km, w2 Tue 6km, w2 Thu 8km, w2 Sun 15km'],

  ['Italy: a table with one letter for each day', `Settimana\tL\tM\tM\tG\tV\tS\tD
1\triposo\t8 km\triposo\t10 km\triposo\triposo\t16 km
2\triposo\t8 km\triposo\t10 km\triposo\triposo\t18 km`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 16km, w2 Tue 8km, w2 Thu 10km, w2 Sun 18km'],

  ['Spain: the days cut short at the start of each line', `Semana 1
Mar: 7 km suave
Jue: 8 km con 3 km fuertes
Dom: 14 km
Semana 2
Mar: 7 km suave
Jue: 9 km
Dom: 16 km`,
  'w1 Tue 7km, w1 Thu 8km, w1 Sun 14km, w2 Tue 7km, w2 Thu 9km, w2 Sun 16km'],

  ['Denmark: uge and its days', `Uge 1
Tirsdag: 6 km
Torsdag: 7 km
Søndag: 13 km
Uge 2
Tirsdag: 6 km
Søndag: 15 km`,
  'w1 Tue 6km, w1 Thu 7km, w1 Sun 13km, w2 Tue 6km, w2 Sun 15km'],

  ['the second of March is no Tuesday', `Mar 2: 5 km
Mar 4: 7 km
Mar 7: 12 km
Mar 9: 5 km`,
  'w1 2 March 5km, w1 4 March 7km, w1 7 March 12km, w2 9 March 5km'],

  ['sentences that begin with "so", "we" and "do"', `Week 1
Tue 5 km
Sun 11 km
So 12 km is next, do not rush.
Week 2
Tue 5 km
Sun 12 km
We run at 9 on the day.`,
  'w1 Tue 5km, w1 Sun 11km, w2 Tue 5km, w2 Sun 12km'],

  // ---- And a third time, to break what was added ----------------------------------------------------------------------
  ['two-letter days in a plan with Di and Do in German, double days', `Woche 1\nDi 6 km\nDo 8 km + 4 Steigerungen\nSa 5 km\nSo 15 km\nWoche 2\nDi 6 km\nSo 17 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sat 5km, w1 Sun 15km, w2 Tue 6km, w2 Sun 17km'],

  ['a run that was done and a longer one still to come on the same day', `Week 1
Tue 6 km done, 3 km with the club in the evening
Sun 12 km
Week 2
Tue 7 km
Sun 13 km`,
  'w1 Tue 6km, w1 Tue 3km, w1 Sun 12km, w2 Tue 7km, w2 Sun 13km'],

  ['a total with "=" behind repeats', `Week 1: Tue 3 km + 4 x 1 km + 2 km = 9 km, Sun 14 km
Week 2: Tue 2 km easy, 5 x 1 km, 2 km easy (10 km), Sun 15 km`,
  'w1 Tue 9km, w1 Sun 14km, w2 Tue 10km, w2 Sun 15km', { missed: 'w2 Tue 10km' }],

  ['a table in miles with pace bands and a range for the week', `Week | Mon | Tue | Wed | Thu | Fri | Sat | Sun | Miles
1 | Rest | 5 mi @ 8:30-9:00 | 6 mi | 5 mi (4 x 1 mi @ 7:10) | Rest | 4 mi | 12 mi | 30-34
2 | Rest | 5 mi @ 8:30-9:00 | 7 mi | 6 mi (3 mi @ T) | Rest | 4 mi | 13 mi | 33-37`,
  'w1 Tue 5mi, w1 Wed 6mi, w1 Thu 5mi, w1 Sat 4mi, w1 Sun 12mi, w2 Tue 5mi, w2 Wed 7mi, w2 Thu 6mi, w2 Sat 4mi, w2 Sun 13mi'],

  ['numbers of days and a distance in a row of a PDF', `Day Distance Notes
Mon 5 km easy
Wed 6 km hills
Sun 13 km long
Mon 5 km easy
Wed 7 km hills
Sun 14 km long`,
  'w1 Mon 5km, w1 Wed 6km, w1 Sun 13km, w2 Mon 5km, w2 Wed 7km, w2 Sun 14km'],

  ['a spaced table with a name for the week', `Week    Mon    Tue     Wed    Thu     Fri    Sat      Sun       Total
1       Rest   5 km easy    XT     7 km tempo     Rest   5 km easy   13 km long   30 km
2       Rest   5 km easy    XT     8 km tempo     Rest   5 km easy   15 km long   33 km`,
  'w1 Tue 5km, w1 Thu 7km, w1 Sat 5km, w1 Sun 13km, w2 Tue 5km, w2 Thu 8km, w2 Sat 5km, w2 Sun 15km',
  // Its cells do not stand under their days, so a day could be missing.
  { missed: 'w1 Tue 5km, w1 Thu 7km, w1 Sat 5km, w1 Sun 13km, w2 Tue 5km, w2 Thu 8km, w2 Sat 5km, w2 Sun 15km' }],

  ['phases as rows between the weeks', `Week\tTue\tThu\tSun
BASE\t\t\t
1\t6 km\t8 km\t14 km
2\t6 km\t8 km\t16 km
BUILD\t\t\t
3\t7 km\t9 km\t18 km
TAPER\t\t\t
4\t5 km\t6 km\t12 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sun 16km, w3 Tue 7km, w3 Thu 9km, w3 Sun 18km, w4 Tue 5km, w4 Thu 6km, w4 Sun 12km'],

  ['the cutback week as a word in the week column', `Week\tTue\tThu\tSun
1\t6 km\t8 km\t14 km
2\t6 km\t8 km\t16 km
Cutback\t5 km\t6 km\t11 km
4\t7 km\t9 km\t18 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 8km, w2 Sun 16km, w3 Tue 5km, w3 Thu 6km, w3 Sun 11km, w4 Tue 7km, w4 Thu 9km, w4 Sun 18km'],

  ['kilometres with a colon and pace with a slash', `Week 1
Tue: Easy: 6 km @ 5:50/km
Thu: Tempo: 9 km (incl. 2 x 10 min @ 4:45/km)
Sun: Long: 16 km @ 6:00/km
Week 2
Tue: Easy: 6 km @ 5:50/km
Sun: Long: 18 km, 12 km @ 6:00/km + 6 km @ 5:15/km`,
  'w1 Tue 6km, w1 Thu 9km, w1 Sun 16km, w2 Tue 6km, w2 Sun 18km'],

  ['time first and the distance behind a slash', `Wk 1: Tue 35 min/6 km, Sun 80 min/13 km
Wk 2: Tue 35 min/6 km, Sun 90 min/15 km`,
  'w1 Tue 6km, w1 Sun 13km, w2 Tue 6km, w2 Sun 15km'],

  ['a walk beside a run, and a hike', `Week 1: Tue 5 km run, 1 km walk, Thu hike 12 km, Sun 10 km
Week 2: Tue 5 km run + 2 km walk, Sun 11 km`,
  'w1 Tue 5km, w1 Sun 10km, w2 Tue 5km, w2 Sun 11km'],

  ['a footnote with a mark before it in brackets', `Week 1: Tue 6 km, Sun 14 km (a)
Week 2: Tue 6 km, Sun 15 km (b)
(a) carry 500 ml
(b) last 4 km at race pace`,
  'w1 Tue 6km, w1 Sun 14km, w2 Tue 6km, w2 Sun 15km'],

  ['a longest run so far and a next race in the head', `Current longest run: 12 km
Race: 10 October 2027, 21.1 km
Week 1: Tue 6 km, Sun 13 km
Week 2: Tue 6 km, Sun 14 km`,
  'w1 Tue 6km, w1 Sun 13km, w2 Tue 6km, w2 Sun 14km'],

  ['the total in front of the days in a table', `Week\tTotal\tMon\tTue\tWed\tThu\tFri\tSat\tSun
1\t40\t0\t8\t8\t0\t6\t0\t18
2\t43\t0\t8\t9\t0\t6\t0\t20`,
  'w1 Tue 8?, w1 Wed 8?, w1 Fri 6?, w1 Sun 18?, w2 Tue 8?, w2 Wed 9?, w2 Fri 6?, w2 Sun 20?'],

  ['a week across two lines of a table: morning and evening with "AM" in the cell', `Week\tTue\tThu\tSun
1\tAM 8 km, PM 5 km\t12 km\t22 km
2\tAM 9 km, PM 5 km\t12 km\t24 km`,
  'w1 Tue 8km, w1 Tue 5km, w1 Thu 12km, w1 Sun 22km, w2 Tue 9km, w2 Tue 5km, w2 Thu 12km, w2 Sun 24km'],

  ['strides and drills counted beside bare miles', `Miles
Week 1: Tue 5 + 6 strides, Thu 6 w/ 2x1 @ T, Sun 11
Week 2: Tue 5 + 6 strides, Thu 7 w/ 3x1 @ T, Sun 12`,
  'w1 Tue 5mi, w1 Thu 6mi, w1 Sun 11mi, w2 Tue 5mi, w2 Thu 7mi, w2 Sun 12mi'],

  ['a plan in French with the distance before the session', `Semaine 1 : 32 km
mardi : 8 km en endurance
jeudi : 10 km avec 3 km au seuil
dimanche : 14 km
Semaine 2 : 35 km
mardi : 8 km en endurance
jeudi : 11 km avec 4 km au seuil
dimanche : 16 km`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 14km, w2 Tue 8km, w2 Thu 11km, w2 Sun 16km'],

  ['hours with the distance in words', `Week 1
Sat: 2 hours steady (about 20 km)
Sun: 1 hour easy
Week 2
Sat: 2 h 15 steady (about 22 km)`,
  'w1 Sat 20km, w2 Sat 22km'],

  ['dates as 2027/1/5 and a column with the weekday', `Date\tDay\tPlan
2027/1/5\tTue\t6 km easy
2027/1/7\tThu\t8 km tempo
2027/1/10\tSun\t14 km long
2027/1/12\tTue\t6 km easy
2027/1/17\tSun\t15 km long`,
  'w1 5 January 6km, w1 7 January 8km, w1 10 January 14km, w2 12 January 6km, w2 17 January 15km'],

  ['weeks in Roman order of blocks: "Block 1 Week 1"', `Block 1 Week 1: Tue 8 km, Sun 14 km
Block 1 Week 2: Tue 8 km, Sun 16 km
Block 2 Week 1: Tue 9 km, Sun 17 km
Block 2 Week 2: Tue 9 km, Sun 18 km`,
  'w1 Tue 8km, w1 Sun 14km, w2 Tue 8km, w2 Sun 16km, w3 Tue 9km, w3 Sun 17km, w4 Tue 9km, w4 Sun 18km'],

  ['two columns of a PDF whose rows do not match', `Week 1 Week 2
Tue 5 km easy Wed 6 km easy
Sun 12 km long Sun 13 km long`,
  'w1 Tue 5km, w1 Sun 12km, w2 Wed 6km, w2 Sun 13km', { missed: 'w1 Tue 5km, w2 Wed 6km' }],

  ['raised ordinals and powers', `Week 1: Tue 5 km, Sun 12 km²
Week 2: Tue 5 km, Sun 13 km
² or parkrun + 7 km`,
  'w1 Tue 5km, w1 Sun 12km, w2 Tue 5km, w2 Sun 13km'],

  ['a table of sessions by number in Spanish', `Semana\tSesión 1\tSesión 2\tTirada larga
1\t6 km\t7 km\t13 km
2\t6 km\t8 km\t15 km`,
  'w1 6km, w1 7km, w1 13km, w2 6km, w2 8km, w2 15km'],

  ['a whole-week line in words', `In week 1 you run 5 km on Tuesday, 6 km on Thursday and 12 km on Sunday.
In week 2 you run 5 km on Tuesday, 7 km on Thursday and 13 km on Sunday.`,
  'w1 Tue 5km, w1 Thu 6km, w1 Sun 12km, w2 Tue 5km, w2 Thu 7km, w2 Sun 13km'],

  ['Austria: a mail with the days cut short inside each line', `Servus! Hier der Plan, alles locker ausser Do.
Woche 1: Di 7 km, Do 9 km mit 3 km zügig, Sa 5 km, So 15 km
Woche 2: Di 7 km, Do 9 km mit 4 km zügig, So 17 km`,
  'w1 Tue 7km, w1 Thu 9km, w1 Sat 5km, w1 Sun 15km, w2 Tue 7km, w2 Thu 9km, w2 Sun 17km'],
  ['a scanned plan with letters for figures', `Week 1: Tue 8 km, Thu 1O km, Sun l6 km
Week 2: Tue 8 km, Thu 11 km, Sun I8 km`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 16km, w2 Tue 8km, w2 Thu 11km, w2 Sun 18km', { missed: 'w1 Thu 10km, w1 Sun 16km, w2 Sun 18km', summed: true }],
  ['a voice note written down', `next week do 6k on tuesday, 8k on thursday and 15k on sunday
the week after that: 6k on tuesday, 9k on thursday and 17k on sunday`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 15km, w2 Tue 6km, w2 Thu 9km, w2 Sun 17km'],
  ['a run put off to another day', `Week 1
Tue 6 km
Thu 8 km -> moved to Fri
Sun 14 km
Week 2
Tue 6 km
Sun 16 km`,
  'w1 Tue 6km, w1 Fri 8km, w1 Sun 14km, w2 Tue 6km, w2 Sun 16km', { missed: 'w1 Fri 8km' }],
  ['a fuel table under the plan', `Week 1: Tue 8 km, Sun 20 km
Week 2: Tue 8 km, Sun 22 km

Fuel for the long runs
5 km: water
10 km: gel
15 km: gel and water`,
  'w1 Tue 8km, w1 Sun 20km, w2 Tue 8km, w2 Sun 22km'],
  ['a pace table under the plan', `Week 1: Tue 5 mi, Sat 11 mi
Week 2: Tue 5 mi, Sat 12 mi

Race pace for a 4:00 marathon
5 km  28:26
10 km  56:53
Half  2:00:00`,
  'w1 Tue 5mi, w1 Sat 11mi, w2 Tue 5mi, w2 Sat 12mi'],
  ['weeks by letter of the block', `A1: Tue 8 km, Sun 16 km
A2: Tue 8 km, Sun 18 km
A3: Tue 7 km, Sun 13 km`,
  'w1 Tue 8km, w1 Sun 16km, w2 Tue 8km, w2 Sun 18km, w3 Tue 7km, w3 Sun 13km'],
  ['a table that says "Same as week 1"', `Week\tTue\tThu\tSun
1\t6 km\t8 km\t14 km
2\tSame as week 1
3\t7 km\t9 km\t17 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w3 Tue 7km, w3 Thu 9km, w3 Sun 17km'],
  ['laps of a track and of a park', `Week 1
Tue 20 laps of the track (8 km)
Sun 3 x 5 km loop = 15 km
Week 2
Tue 22 laps of the track (8.8 km)
Sun 16 km`,
  'w1 Tue 8km, w1 Sun 15km, w2 Tue 8.8km, w2 Sun 16km'],
  ['a run to a race and back', `Week 1: Tue 6 km, Sun 5 km jog to the start, 10 km race, 3 km home
Week 2: Tue 6 km, Sun 18 km`,
  'w1 Tue 6km, w2 Tue 6km, w2 Sun 18km'],
  ['a beginner and an improver column', `Week\tDay\tBeginner\tImprover
1\tTue\t4 km\t6 km
1\tSun\t8 km\t12 km
2\tTue\t4 km\t7 km
2\tSun\t9 km\t14 km`,
  'w1 Tue 4km, w1 Sun 8km, w2 Tue 4km, w2 Sun 9km', { missed: 'w1 Tue 4km, w1 Sun 8km, w2 Tue 4km, w2 Sun 9km' }],
  ['Finland: viikko and its days', `Viikko 1
ti 6 km
to 8 km
su 14 km
Viikko 2
ti 6 km
to 9 km
su 16 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 9km, w2 Sun 16km'],
  ['Canada: both units and a holiday', `Week 1 (Jan 4-10): Tues 8 km (5 mi), Thurs 10 km (6.2 mi), Sun 19 km (12 mi)
Week 2 (Jan 11-17): Tues 8 km (5 mi), Thurs off - holiday, Sun 21 km (13 mi)`,
  'w1 Tue 8km, w1 Thu 10km, w1 Sun 19km, w2 Tue 8km, w2 Sun 21km'],
  ['South Africa: hours on one day, distance on the next', `Week 1
Sat: 2 hrs easy
Sun: 24 km incl 10 km at 5:40
Week 2
Sat: 2 hrs 15 easy
Sun: 28 km incl 12 km at 5:40`,
  'w1 Sun 24km, w2 Sun 28km'],
  ['a table with ticks for what was done', `| Week | Tue | Done | Sun | Done |
|---|---|---|---|---|
| 1 | 6 km | ✅ 6.1 | 14 km | ✅ 20.2 |
| 2 | 6 km | | 16 km | |`,
  'w1 Tue 6km, w1 Sun 14km, w2 Tue 6km, w2 Sun 16km'],
  ['a long run in two parts on one day', `Week 1: Sun 10 km am + 12 km pm
Week 2: Sun 24 km in one go`,
  'w1 Sun 10km, w1 Sun 12km, w2 Sun 24km'],
  ['a cutback written as a percentage', `Week 1: Tue 10 km, Sun 20 km
Week 2: Tue 10 km, Sun 22 km
Week 3: 70% of week 2: Tue 7 km, Sun 15 km`,
  'w1 Tue 10km, w1 Sun 20km, w2 Tue 10km, w2 Sun 22km, w3 Tue 7km, w3 Sun 15km'],
  ['Norway: a table with its days cut short', `Uke\tMan\tTir\tOns\tTor\tFre\tLør\tSøn
1\thvile\t6 km\thvile\t8 km\thvile\thvile\t14 km
2\thvile\t6 km\thvile\t9 km\thvile\thvile\t16 km`,
  'w1 Tue 6km, w1 Thu 8km, w1 Sun 14km, w2 Tue 6km, w2 Thu 9km, w2 Sun 16km'],
  ['corrections by the coach behind the run', `Week 1: Tue 6 km, Sun 18 km (sorry, 14 km!)
Week 2: Tue 6 km, Sun 16 km`,
  'w1 Tue 6km, w1 Sun 14km, w2 Tue 6km, w2 Sun 16km', { missed: 'w1 Sun 14km' }],
  ['a table of spaces with a repeat session in it', `Week Tue Thu Sat Sun
1 6 km 5 x 1 km 5 km 15 km
2 6 km 8 km 5 km 17 km`,
  'w1 Tue 6km, w1 Sat 5km, w1 Sun 15km, w2 Tue 6km, w2 Thu 8km, w2 Sat 5km, w2 Sun 17km', { missed: 'w1 Tue 6km, w1 Sat 5km, w1 Sun 15km' }],
  ['numbered notes under a plan of weeks',
    'Week 1: Tue 5 km, Sun 7 km\nWeek 2: Tue 5 km, Sun 8 km\nNotes:\n1. Run the long ones slowly\n2) Sleep well',
    'w1 Tue 5km, w1 Sun 7km, w2 Tue 5km, w2 Sun 8km'],
]
