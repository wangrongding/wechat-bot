import OpenAI from 'openai'
import { env } from '../config/env.js'

const DEFAULT_BASE_URL = 'https://gateway.voight.xyz/v1'
const DEFAULT_MODEL = 'qwen/qwen4-35b-a3b'

let client

function getClient() {
  client ??= new OpenAI({
    apiKey: env.VOIGHT_API_KEY,
    baseURL: env.VOIGHT_URL || DEFAULT_BASE_URL,
  })
  return client
}

export async function getVoightReply(prompt) {
  const messages = [{ role: 'user', content: prompt }]
  if (env.VOIGHT_SYSTEM_MESSAGE) {
    messages.unshift({ role: 'system', content: env.VOIGHT_SYSTEM_MESSAGE })
  }

  const response = await getClient().chat.completions.create({
    model: env.VOIGHT_MODEL || DEFAULT_MODEL,
    messages,
  })
  return response.choices[0].message.content
}
