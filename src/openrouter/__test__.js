import { getOpenRouterReply } from './index.js'

// 测试 OpenRouter api
async function testMessage() {
  const message = await getOpenRouterReply('用一句话介绍一下你自己')
  console.log('🌸🌸🌸 / message: ', message)
}

testMessage()
