// An invented plan whose race is 0.8 km past the guide when its runs are brought down to it: a small step. The example on the page is one that can be put right.
export const FAR_RACE_PLAN = `An invented plan: 10 weeks to a half marathon
Week 1: Tue 5 km easy, Thu 6 km, Sun 12 km long
Week 2: Tue 5 km easy, Thu 6 x 400 m, Sun 13 km long
Week 3: Tue 6 km easy, Thu 7 km, Sun 14 km long
Week 4: Tue 5 km easy, Thu 40 min easy, Sun 10 km
Week 5: Tue 6 km easy, Thu 8 km, Sun 12 km
Week 6: Tue 6 km easy, Thu 8 km, Sun 16 km long
Week 7: Tue 6 km easy, Thu 8-10 km, Sun 17 km long
Week 8: Tue 6 km easy, Thu 8 km, Sun 20 km long
Week 9: Tue 5 km easy, Thu 6 km, Sun 12 km
Week 10: Tue 5 km easy, Thu rest, Sun half marathon race`

// The same with a longer race, which smaller runs do not reach.
export const TOO_FAR_PLAN = FAR_RACE_PLAN.replace('half marathon race', '24 km race')
