import { checkAiText, factsForAi } from '../../shared/engine/index.js'

const URL = 'https://api.groq.com/openai/v1/chat/completions'
const DEFAULT_MODEL = 'llama-3.1-8b-instant'
const TIMEOUT_MS = 8000

const SYSTEM_PROMPT = [
  'You reword finished facts about a run for the runner who ran it.',
  'Write at most 3 short plain sentences.',
  'Use only the facts given. Do not add, change or work out any number.',
  'Do not diagnose, do not give medical advice, and do not promise anything.',
  'Reply with the sentences only.',
].join(' ')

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
  let text
  try {
    const response = await fetchImpl(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.GROQ_MODEL || DEFAULT_MODEL,
        temperature: 0.2,
        max_tokens: 200,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(facts) },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) return byCode('failed')
    text = (await response.json())?.choices?.[0]?.message?.content?.trim()
  } catch {
    return byCode('failed')
  }
  if (!text) return byCode('failed')
  return checkAiText(text, facts).ok ? { text, source: 'ai', reason: null } : byCode('check_failed')
}
