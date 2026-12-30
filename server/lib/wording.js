import { checkAiText, factsForAi } from '../../shared/engine/index.js'

const URL = 'https://api.groq.com/openai/v1/chat/completions'
const DEFAULT_MODEL = 'openai/gpt-oss-20b'
const MAX_TOKENS = 1000 // the model thinks before it writes, and that may count too
const TIMEOUT_MS = 8000

const SYSTEM_PROMPT = [
  'You reword finished facts about a run for the runner who ran it.',
  'Write at most 3 short plain sentences.',
  'Use only the facts given. Do not add, change or work out any number.',
  'Do not diagnose, do not give medical advice, and do not promise anything.',
  'Reply with the sentences only.',
].join(' ')

/**
 * These models think first. A little is enough here, and the thoughts must not come back as text.
 * Other models refuse these fields. https://console.groq.com/docs/reasoning
 */
const thinkingOptions = (model) =>
  model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low', include_reasoning: false } : {}

/** The finished sentences in a reply, or null when it is cut off, is not plain text, or shows its markup. */
const readReply = (body) => {
  const choice = body?.choices?.[0]
  const content = choice?.message?.content
  if (typeof content !== 'string' || (choice.finish_reason ?? 'stop') !== 'stop' || /<\/?\|?[a-z]/i.test(content)) return null
  // It likes thin spaces and special hyphens. With plain ones the check below reads the numbers right.
  return content.replace(/[\u00a0\u2009\u202f]/g, ' ').replace(/[\u2010\u2011]/g, '-').trim() || null
}

export const codeText = (answer) => [answer.headline, answer.detail].filter(Boolean).join(' ')

/**
 * Asks the model to reword a finished answer. Always resolves: whenever the model is off, slow,
 * or says something the facts do not support, the runner gets the text written by code.
 * reason: null | 'demo' | 'no_consent' | 'brand_rules' | 'not_set_up' | 'busy' | 'failed' | 'check_failed'
 */
export const wordAnswer = async (kind, answer, { isDemo, aiConsent, brandAllows, allowed, logError, env, fetchImpl }) => {
  const byCode = (reason) => ({ text: codeText(answer), source: 'code', reason })
  if (isDemo) return byCode('demo')
  if (!aiConsent) return byCode('no_consent')
  if (!brandAllows) return byCode('brand_rules')
  if (!env.GROQ_API_KEY) return byCode('not_set_up')
  try {
    if (!(await allowed())) return byCode('busy')
  } catch (error) {
    logError('limit wording', error)
    return byCode('failed')
  }

  const facts = factsForAi(kind, answer)
  const model = env.GROQ_MODEL || DEFAULT_MODEL
  let text
  try {
    const response = await fetchImpl(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_completion_tokens: MAX_TOKENS,
        ...thinkingOptions(model),
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return byCode('failed')
    text = readReply(await response.json())
  } catch {
    return byCode('failed')
  }
  if (!text) return byCode('failed')
  return checkAiText(text, facts).ok ? { text, source: 'ai', reason: null } : byCode('check_failed')
}
