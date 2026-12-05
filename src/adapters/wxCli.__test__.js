import assert from 'assert'
import { fileURLToPath } from 'url'

// config/env.js 在 import 时快照 process.env，所以必须先设置 WX_CLI_BINARY 再动态 import
const fixture = fileURLToPath(new URL('./fixtures/fake-wx.js', import.meta.url))
process.env.WX_CLI_BINARY = `node ${fixture}`

const {
  WX_CLI_RECOMMENDED_KEY_EXTRACT,
  appendKeyExtractHint,
  buildWxRecordsArgs,
  findExecutable,
  loadWxRecords,
  mapWxMessageToRecord,
  parseWxJsonOutput,
  pickWxCommand,
  resolveWxCommand,
  runWxCli,
  runWxJson,
  toWxDateString,
  wxMetaWarnings,
} = await import('./wxCli.js')
const { analyzeWechatMessages, buildWechatStats } = await import('../analysis/wechatAnalyzer.js')

// 1. 二进制解析：env 显式配置 > PATH 中的 wx > npx 兜底
assert.deepEqual(resolveWxCommand(), { command: 'node', args: [fixture], source: 'env' })
assert.deepEqual(pickWxCommand({ bin: '"node" ./wx.js --flag', npmPackage: 'x' }), { command: 'node', args: ['./wx.js', '--flag'], source: 'env' })
assert.deepEqual(pickWxCommand({ bin: '', npmPackage: 'x' }, { findExecutable: () => '/usr/local/bin/wx' }), {
  command: '/usr/local/bin/wx',
  args: [],
  source: 'path',
})
const warnings = []
assert.deepEqual(pickWxCommand({ bin: '', npmPackage: '@jackwener/wx-cli' }, { findExecutable: () => '', warn: (m) => warnings.push(m) }), {
  command: 'npx',
  args: ['--yes', '@jackwener/wx-cli'],
  source: 'npx',
})
assert.equal(warnings.length, 1)
assert.match(warnings[0], /@jackwener\/wx-cli/)
assert.ok(findExecutable('node'), 'node 应能在 PATH 中找到')
assert.equal(findExecutable('definitely-not-a-real-binary-xyz'), '')

// 2. 透传调用
const passthrough = await runWxCli(['--version'], { stdio: ['ignore', 'pipe', 'pipe'] })
assert.equal(passthrough.code, 0)
assert.match(passthrough.stdout, /wx 0\.6\.3/)

// 3. 结构化调用：自动追加 --json，参数顺序保持
const echoed = await runWxJson(['echoargs', '张三', '-n', '7'])
assert.equal(echoed.data.args.at(-1), '--json')
assert.deepEqual(echoed.data.args.slice(0, -1), ['echoargs', '张三', '-n', '7'])
assert.equal(echoed.meta.status, 'ok')

const doctor = await runWxJson(['doctor'])
assert.equal(doctor.data.checks.length, 2)
assert.equal(doctor.data.checks[1].ok, false)

// 4. analyze 参数 -> wx 参数
const localDate = new Date('2026-05-01T00:00:00+08:00')
const pad = (n) => String(n).padStart(2, '0')
const expectedSince = `${localDate.getFullYear()}-${pad(localDate.getMonth() + 1)}-${pad(localDate.getDate())} ${pad(localDate.getHours())}:${pad(localDate.getMinutes())}:${pad(localDate.getSeconds())}`
assert.equal(toWxDateString('2026-05-01'), '2026-05-01')
assert.equal(toWxDateString('2026-05-01T00:00:00+08:00'), expectedSince)
assert.equal(toWxDateString('not-a-date'), 'not-a-date')
assert.equal(toWxDateString(''), '')
assert.deepEqual(buildWxRecordsArgs({ friend: '张三', limit: 10, start: '2026-05-01', end: '2026-05-02' }), [
  'history',
  '张三',
  '-n',
  '10',
  '--since',
  '2026-05-01',
  '--until',
  '2026-05-02',
])
assert.deepEqual(buildWxRecordsArgs({ room: 'AI群' }), ['history', 'AI群', '-n', '500'])
assert.deepEqual(buildWxRecordsArgs({ limit: 0 }), ['timeline', '-n', '500'])
assert.deepEqual(buildWxRecordsArgs({ limit: -3 }), ['timeline', '-n', '500'])
assert.deepEqual(buildWxRecordsArgs({ limit: 'abc' }), ['timeline', '-n', '500'])
assert.deepEqual(buildWxRecordsArgs({ limit: 10.7 }), ['timeline', '-n', '10'])

// 5. 消息映射：私聊
const friendRecord = mapWxMessageToRecord(
  { timestamp: 1775001600, sender: '', content: 'hello', type: '文本', type_code: 1, type_id: 'text', local_id: 1 },
  { chat: '张三', username: 'wxid_zhang', chatType: 'private' },
)
assert.equal(friendRecord.talkerName, '张三')
assert.equal(friendRecord.self, false)
assert.equal(friendRecord.receiverName, 'me')
assert.equal(friendRecord.isRoom, false)
assert.equal(friendRecord.isText, true)
assert.equal(friendRecord.text, 'hello')
assert.equal(friendRecord.timestamp, new Date(1775001600 * 1000).toISOString())

const selfRecord = mapWxMessageToRecord(
  { timestamp: 1775001600, sender: '我', content: '收到', type_id: 'text', type_code: 1 },
  { chat: '张三', chatType: 'private' },
)
assert.equal(selfRecord.talkerName, '我')
assert.equal(selfRecord.self, true)
assert.equal(selfRecord.receiverName, '')

// 6. 消息映射：群聊（sender_username 与自己的 wxid 比对；非文本消息 text 为空）
const aliceRecord = mapWxMessageToRecord(
  {
    timestamp: 1775001600,
    sender: '群名片甲',
    sender_username: 'wxid_alice',
    sender_group_nickname: '群名片甲',
    sender_contact_display: '备注甲',
    type_id: 'image',
    type_code: 3,
    content: '[图片] local_id=13',
  },
  { chat: 'AI群', username: '123@chatroom', chatType: 'group', ownWxid: 'wxid_me' },
)
assert.equal(aliceRecord.isRoom, true)
assert.equal(aliceRecord.roomName, 'AI群')
assert.equal(aliceRecord.talkerName, '群名片甲')
assert.equal(aliceRecord.talkerAlias, '群名片甲')
assert.equal(aliceRecord.self, false)
assert.equal(aliceRecord.isText, false)
assert.equal(aliceRecord.text, '')
assert.equal(aliceRecord.typeName, 'image')

const meRecord = mapWxMessageToRecord(
  { timestamp: 1775001600, sender: '我', sender_username: 'wxid_me', type_id: 'text', type_code: 1, content: 'x' },
  { chat: 'AI群', chatType: 'group', ownWxid: 'wxid_me' },
)
assert.equal(meRecord.self, true)

// 7. loadWxRecords：history / timeline
const historyRecords = await loadWxRecords({ friend: '张三', limit: 10 })
assert.equal(historyRecords.length, 2)
const historyStats = buildWechatStats(historyRecords)
assert.equal(historyStats.totalMessages, 2)
assert.equal(historyStats.textMessages, 2)
assert.deepEqual(historyStats.topSpeakers.map((item) => item.name).sort(), ['张三', '我'].sort())

const groupRecords = await loadWxRecords({ room: 'AI群', limit: 10, ownWxid: 'wxid_me' })
assert.equal(groupRecords.length, 3)
assert.equal(groupRecords.filter((record) => record.self).length, 1)
assert.equal(buildWechatStats(groupRecords).textMessages, 2)

const timelineRecords = await loadWxRecords({ limit: 5 })
assert.equal(timelineRecords.length, 1)
assert.equal(timelineRecords[0].roomName, '研发群')
assert.equal(timelineRecords[0].talkerName, 'Bob')

// 8. meta 警告
assert.deepEqual(wxMetaWarnings(undefined), [])
assert.deepEqual(wxMetaWarnings({ status: 'ok', unknown_shards: [] }), [])
const shardWarnings = wxMetaWarnings({
  status: 'possibly_stale_unknown_shards',
  unknown_shards: ['message/message_0.db'],
  session_last_timestamp: 1775001660,
  chat_latest_timestamp: 1775001600,
})
assert.equal(shardWarnings.length, 2)
assert.ok(shardWarnings[0].includes(WX_CLI_RECOMMENDED_KEY_EXTRACT))
assert.match(shardWarnings[1], /漏消息/)
const staleOnly = wxMetaWarnings({
  status: 'possibly_stale',
  unknown_shards: [],
  session_last_timestamp: 1775001660,
  chat_latest_timestamp: 1775001600,
})
assert.equal(staleOnly.length, 1)

// 9. 错误路径：非零退出 / 非法 JSON / 超时 / 空输出
await assert.rejects(() => runWxJson(['history', '不存在的人']), /找不到联系人/)
await assert.rejects(() => runWxJson(['garbage']), /不是合法 JSON/)
await assert.rejects(() => runWxJson(['hang'], { timeout: 300 }), /timed out/)
await assert.rejects(() => runWxJson(['nope-subcommand']), /exit 2/)
assert.throws(() => parseWxJsonOutput(''), /stdout 为空/)
assert.match(
  appendKeyExtractHint('错误: wx-daemon 启动超时（>15s）'),
  new RegExp(WX_CLI_RECOMMENDED_KEY_EXTRACT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
)
assert.equal(appendKeyExtractHint('错误: 找不到联系人: 张三'), '错误: 找不到联系人: 张三')
assert.equal(appendKeyExtractHint(`已经提示 ${WX_CLI_RECOMMENDED_KEY_EXTRACT}`), `已经提示 ${WX_CLI_RECOMMENDED_KEY_EXTRACT}`)

// 10. parseWxJsonOutput 容忍 JSON 前的提示行
assert.deepEqual(parseWxJsonOutput('提示行\n{"a":1}'), { a: 1 })
assert.deepEqual(parseWxJsonOutput('[1,2]'), [1, 2])

// 11. analyze --source wx 端到端（走假 wx），captured 路径不受影响
const wxAnalysis = await analyzeWechatMessages({ source: 'wx', friend: '张三', statsOnly: true })
assert.equal(wxAnalysis.target, '好友「张三」')
assert.equal(wxAnalysis.source, 'wx')
assert.equal(wxAnalysis.stats.totalMessages, 2)

const wxTimelineAnalysis = await analyzeWechatMessages({ source: 'wx', statsOnly: true, limit: 5 })
assert.match(wxTimelineAnalysis.target, /跨会话/)
assert.equal(wxTimelineAnalysis.source, 'wx')
assert.equal(wxTimelineAnalysis.stats.totalMessages, 1)

const wxFiltered = await analyzeWechatMessages({ source: 'wx', friend: '张三', query: '排查', statsOnly: true })
assert.equal(wxFiltered.stats.totalMessages, 1)

const capturedAnalysis = await analyzeWechatMessages({ dataDir: '.data/does-not-exist', statsOnly: true })
assert.equal(capturedAnalysis.source, 'captured')
assert.equal(capturedAnalysis.stats.totalMessages, 0)
assert.match(capturedAnalysis.analysis, /没有匹配到/)

console.log('wx-cli adapter tests passed')
