#!/usr/bin/env node
// 测试用的假 wx 二进制：按 argv 返回 wx-cli 0.6.x 风格的 `{ ..., meta }` wrapper。
// 用法：WX_CLI_BINARY="node src/adapters/fixtures/fake-wx.js"
const args = process.argv.slice(2)
const has = (flag) => args.includes(flag)

if (has('--version') || has('-V')) {
  console.log('wx 0.6.3-fake')
  process.exit(0)
}

const sub = args[0]

if (sub === 'echoargs') {
  console.log(JSON.stringify({ args, messages: [], meta: { status: 'ok', unknown_shards: [] } }, null, 2))
  process.exit(0)
}

if (!has('--json')) {
  console.error(`错误: 假 wx 要求 --json（收到: ${args.join(' ')}）`)
  process.exit(2)
}

const textMessage = (overrides = {}) => ({
  timestamp: 1775001600,
  time: '2026-04-01 10:00',
  sender: '张三',
  content: '今天排查登录问题',
  type: '文本',
  local_id: 1,
  type_code: 1,
  type_id: 'text',
  ...overrides,
})

const meta = (overrides = {}) => ({
  status: 'ok',
  unknown_shards: [],
  chat_latest_timestamp: 1775001600,
  chat_latest_db: 'message/message_0.db',
  session_last_timestamp: 1775001600,
  ...overrides,
})

switch (sub) {
  case 'doctor': {
    console.log(
      JSON.stringify(
        {
          checks: [
            { name: 'WeChat 进程', ok: true, detail: 'PID 1', fix: null },
            { name: '数据库密钥', ok: false, detail: '0 个密钥', fix: 'sudo wx key extract --hook-seconds 90' },
          ],
        },
        null,
        2,
      ),
    )
    break
  }
  case 'history': {
    const chat = args[1]
    if (chat === '不存在的人') {
      console.error('错误: 找不到联系人: 不存在的人')
      process.exit(1)
    }
    process.stderr.write('[wx] 警告：fixture stderr warning\n')
    const isGroup = chat === 'AI群'
    const messages = isGroup
      ? [
          textMessage({
            sender: '群名片甲',
            sender_username: 'wxid_alice',
            sender_contact_display: '备注甲',
            sender_group_nickname: '群名片甲',
            local_id: 11,
          }),
          textMessage({
            sender: '我',
            sender_username: 'wxid_me',
            sender_contact_display: '我',
            sender_group_nickname: '',
            content: '我来补日志',
            local_id: 12,
            timestamp: 1775001660,
          }),
          textMessage({
            sender: '群名片甲',
            sender_username: 'wxid_alice',
            content: '[图片] local_id=13',
            type: '图片',
            type_code: 3,
            type_id: 'image',
            local_id: 13,
          }),
        ]
      : [textMessage({ sender: '', local_id: 1 }), textMessage({ sender: '我', content: '收到', local_id: 2, timestamp: 1775001660 })]
    console.log(
      JSON.stringify(
        {
          chat,
          username: isGroup ? '123@chatroom' : 'wxid_zhang',
          is_group: isGroup,
          chat_type: isGroup ? 'group' : 'private',
          count: messages.length,
          messages,
          meta: meta(),
        },
        null,
        2,
      ),
    )
    break
  }
  case 'timeline': {
    console.log(
      JSON.stringify(
        {
          count: 1,
          messages: [
            {
              ...textMessage({ sender: 'Bob', local_id: 21 }),
              chat: '研发群',
              username: 'room1@chatroom',
              chat_type: 'group',
            },
          ],
          meta: { source: 'timeline', sessions_considered: 3, sessions_queried: 3 },
        },
        null,
        2,
      ),
    )
    break
  }
  case 'nokeys': {
    console.log(
      JSON.stringify(
        {
          sessions: [],
          meta: meta({ status: 'possibly_stale_unknown_shards', unknown_shards: ['message/message_0.db'], session_last_timestamp: 1775001660 }),
        },
        null,
        2,
      ),
    )
    break
  }
  case 'garbage': {
    console.log('这不是 JSON')
    break
  }
  case 'hang': {
    setTimeout(() => {
      console.log('{}')
      process.exit(0)
    }, 5000)
    break
  }
  default: {
    console.error(`错误: 无法识别的子命令 '${sub}'`)
    process.exit(2)
  }
}
