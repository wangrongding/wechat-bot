import { getVoightReply } from './index.js'

// 测试 Voight api
async function testMessage() {
  const message = await getVoightReply('hello')
  console.log('🌸🌸🌸 / message: ', message)
}

testMessage()
