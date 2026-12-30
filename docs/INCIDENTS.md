# If runners' data may have leaked

Start the clock the moment anyone suspects it. India's data protection rules expect a detailed report to the Data Protection Board
within 72 hours, and affected people told without delay. Other countries have their own rules. This page is a working plan, not legal advice.

## First hour: stop it

1. Write down the time and what was seen. Keep a running log from here on.
2. If tokens may be exposed: change `SUPABASE_SERVICE_ROLE_KEY`, then `TOKEN_ENCRYPTION_KEY` (every runner must link again), then the brand client secrets.
3. If sessions may be exposed: change `SESSION_SECRET`. This signs everybody out.
4. If the site itself is the problem: turn it off in Vercel.
5. Save database and hosting logs before they expire. Do not delete anything.

## First day: understand it

- Which tables, which people, which dates?
- Were tokens readable? They are encrypted, so this depends on whether the key was exposed too.
- Is it still happening?

## Within 72 hours: tell people

- The regulator: what happened, when, how many people, what was exposed, what has been done.
- Each affected runner, in plain words: what leaked, what it could mean, what to do, who to contact.
- Any brand whose agreement requires it. Check Garmin's and Google's terms.

## After

Fix the cause, add a test that would have caught it, and write down what changed.
