#!/usr/bin/env bash
# Asks a running sample-only site, built with STORE=sample, a few things, the way a visitor would. The checks in GitHub run this against the
# Docker image (.github/workflows/ci.yml). By hand: bash tests/deploy/check-site.sh http://127.0.0.1:8080 https://ci.example
# The second address is the site's APP_BASE_URL, which a browser would send as Origin.
set -euo pipefail
site=${1:?the address the site listens on}
origin=${2:?the APP_BASE_URL the site was started with}
same() { [ "$2" = "$3" ] || { echo "FAILED: $1: expected '$3', got '$2'" >&2; exit 1; }; echo "ok: $1"; }
has() { case "$2" in *"$3"*) echo "ok: $1" ;; *) echo "FAILED: $1: '$3' is not in the answer" >&2; exit 1 ;; esac; }

# The server reads and packs every page before it listens.
curl -fsS --retry 30 --retry-delay 1 --retry-all-errors -o /dev/null "$site/health"
same 'the health check answers' "$(curl -fsS "$site/health")" '{"ok":true}'
has 'the front page is in the HTML for a visitor without a session' "$(curl -fsS "$site/")" 'Is that too far today?</span></h1>'
has 'a shared link to Plan check shows its own title' "$(curl -fsS "$site/plan-check")" '<title>Plan check | Stride Circle</title>'
has 'a shared link to the page for your own files shows its own title' "$(curl -fsS "$site/my-runs")" '<title>Your own runs | Stride Circle</title>'
has 'any other page address gets the empty page' "$(curl -fsS "$site/privacy")" '<div id="root"></div>'
same 'the browser icon is there' "$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$site/favicon.ico")" '200 image/x-icon'
same 'a file that does not exist is an error, not a page' "$(curl -s -o /dev/null -w '%{http_code}' "$site/assets/gone-12345678.js")" 404
has 'pages carry the security headers' "$(curl -fsS -D - -o /dev/null "$site/" | tr -d '\r')" "Content-Security-Policy: default-src 'self'"
has 'scripts are compressed' "$(curl -fsS -D - -o /dev/null -H 'Accept-Encoding: br' "$site/$(curl -fsS "$site/" | grep -o 'assets/index-[^"]*\.js' | head -1)" | tr -d '\r')" 'Content-Encoding: br'

# One answer: open a sample runner and ask what today looks like.
cookie=$(curl -fsS -D - -o /dev/null -X POST -H "Origin: $origin" "$site/api/demo" | tr -d '\r' | sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p' | head -1)
[ -n "$cookie" ] || { echo 'FAILED: the sample runner gave no session' >&2; exit 1; }
has 'the sample runner is signed in' "$(curl -fsS -H "Cookie: $cookie" "$site/api/me")" '"isDemo":true'
has 'somebody with a session gets the empty page at the front too' "$(curl -fsS -H "Cookie: $cookie" "$site/")" '<div id="root"></div>'
same 'the sample runner gets an answer for today' "$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $cookie" "$site/api/today")" 200
has 'no watch can be linked on the sample-only site' "$(curl -fsS "$site/api/me")" '"sampleOnly":true'
same 'the status address is closed without its secret' "$(curl -s -o /dev/null -w '%{http_code}' "$site/api/status")" 401
echo 'The site answers.'
