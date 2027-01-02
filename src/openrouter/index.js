import OpenAI from 'openai'
import { env } from '../config/env.js'

// OpenRouter 提供 OpenAI 兼容接口，模型列表：https://openrouter.ai/models
const openai = new OpenAI({
  apiKey: env.OPENROUTER_API_KEY,
  baseURL: 'https://openrouter.ai/api/v1',
  // 可选的应用标识，参考 https://openrouter.ai/docs/app-attribution
  defaultHeaders: {
    'HTTP-Referer': 'https://github.com/wangrongding/wechat-bot',
    'X-Title': 'wechat-bot',
  },
})
const chosen_model = env.OPENROUTER_MODEL || 'deepseek/deepseek-v4.1-flash'

export async function getOpenRouterReply(prompt) {
  console.log('🚀🚀🚀 / prompt', prompt)
  const response = await openai.chat.completions.create({
    messages: [
      { role: 'system', content: env.OPENROUTER_SYSTEM_MESSAGE || 'You are a personal assistant.' },
      { role: 'user', content: prompt },
    ],
    model: chosen_model,
  })
  const reply = response.choices[0].message.content
  console.log('🚀🚀🚀 / reply', reply)
  return `${reply}`
}
