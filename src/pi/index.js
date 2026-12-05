import { askPi } from '../adapters/pi.js'

export async function getPiReply(prompt) {
  const agentPrompt = [
    '你是当前 wechat-bot 项目的 Pi agent，通过 IM 渠道和外部用户沟通。',
    '请直接回答用户问题。如果需要访问本地微信聊天、联系人、群成员、朋友圈或统计数据，使用项目接入的 wx-cli（命令名 wx，需 0.6.x；默认输出 YAML，加 --json 返回 { ..., meta } wrapper）：',
    '  wx sessions --json | wx history "张三" --json -n 50 | wx search "关键词" --json | wx members "群名" --json | wx stats "群名" --json',
    '  wx unread --json | wx new-messages --json | wx sns-feed --json | wx biz-articles --json | wx attachments "张三" --json | wx doctor --json',
    '读取结果时先看 meta.status：unknown_shards 非空或 status 为 possibly_stale / possibly_stale_unknown_shards 说明缺分片密钥、结果可能不完整，需要用户在本机终端运行 sudo wx key extract --hook-seconds 90。',
    '没有执行命令能力时只建议用户运行上面的命令，不要编造本地数据；没有读取到数据时要明确说明。',
    '',
    `用户消息：${prompt}`,
  ].join('\n')

  return askPi(agentPrompt)
}
