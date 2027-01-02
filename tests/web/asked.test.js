import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askedFor } from '../e2e/support/asked.js'

const HOME = 'http://127.0.0.1:4000'
const ID = 'd711d023-55b5-4c28-a873-bd38e265f3c0'
const ask = (url, method = 'GET', body = null) => askedFor({ url: () => url, method: () => method, postData: () => body }, HOME)

test('a file read in the browser is no request, and everything else is', () => {
  assert.equal(ask(`blob:${HOME}/${ID}`), null)
  for (const [request, line] of [
    [[`${HOME}/${ID}`], `GET /${ID}`],
    [[`${HOME}/assets/fit.js`], 'GET /assets/fit.js'],
    [[`${HOME}/api/runs?km=5`, 'POST', '{}'], 'POST /api/runs?km=5 with a body'],
    [[`blob:${HOME}/${ID}`, 'POST', 'x'], `POST blob:${HOME}/${ID} with a body`],
    [[`blob:${HOME}/${ID}?km=5`], `GET blob:${HOME}/${ID}?km=5`],
    [[`blob:${HOME}1/${ID}`], `GET blob:${HOME}1/${ID}`],
    [[`blob:https://other.example/${ID}`], `GET blob:https://other.example/${ID}`],
    [[`blob:null/${ID}`], `GET blob:null/${ID}`],
    [['https://other.example/assets/fit.js'], 'GET https://other.example/assets/fit.js'],
    [[`${HOME}1/assets/fit.js`], `GET ${HOME}1/assets/fit.js`],
  ]) assert.equal(ask(...request), line)
})
