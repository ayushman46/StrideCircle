import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const config = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
const [pages] = config.headers
const sent = Object.fromEntries(pages.headers.map(({ key, value }) => [key.toLowerCase(), value]))

test('every page is sent with security headers, and API answers keep their own', () => {
  const source = new RegExp(`^${pages.source}$`)
  for (const path of ['/', '/today', '/runs/1', '/assets/index.js']) assert.match(path, source)
  for (const path of ['/api/me', '/api/runs/1']) assert.doesNotMatch(path, source)
  assert.equal(sent['x-content-type-options'], 'nosniff')
  assert.match(sent['strict-transport-security'], /max-age=\d{7,}/)
})

test('the content policy allows only our own files, and no framing', () => {
  const policy = sent['content-security-policy']
  assert.match(policy, /default-src 'self'/)
  assert.match(policy, /frame-ancestors 'none'/)
  assert.doesNotMatch(policy, /unsafe|\*|https?:/)
})

test('the page needs nothing the content policy blocks', () => {
  const html = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>|<style|\sstyle=|\son[a-z]+=|(src|href)="https?:/i)
})
