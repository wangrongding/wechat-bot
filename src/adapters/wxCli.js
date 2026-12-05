import fs from 'fs'
import os from 'os'
import path from 'path'
import { getWxCliRuntimeConfig } from '../config/env.js'
import { runCommand, splitCommand, streamCommand } from '../utils/process.js'

const IS_WINDOWS = process.platform === 'win32'

export const WX_CLI_RECOMMENDED_KEY_EXTRACT = 'sudo wx key extract --hook-seconds 90'

export const WX_CLI_INSTALL_HINT = [
  '未找到 wx-cli 可执行文件（wx）。wx-cli 0.6.x 是独立的 Rust 二进制，不再通过 OpenCLI 调用。安装方式：',
  '  npm install -g @jackwener/wx-cli',
  '  或从源码构建：cargo build --release && mkdir -p ~/.local/bin && cp target/release/wx ~/.local/bin/wx',
  '安装后在本机终端执行 sudo wx init 完成初始化；也可以用 WX_CLI_BINARY / WX_BIN 指定二进制路径。',
].join('\n')

const WX_CLI_NPX_FALLBACK_WARNING =
  '[wx] PATH 中未找到 wx，回退到 npx @jackwener/wx-cli。公开 npm 版本可能落后于源码（当前 registry 为 0.3.0），' +
  '建议安装 wx 0.6.x 到 PATH，或用 WX_CLI_BINARY 指定路径。'

function pathEntries() {
  return (process.env.PATH || '')
    .split(IS_WINDOWS ? ';' : ':')
    .map((item) => item.trim())
    .filter(Boolean)
}

function isExecutableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false
    fs.accessSync(file, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** 在 PATH 中查找可执行文件，返回绝对路径；找不到返回空串。 */
export function findExecutable(name) {
  const candidates = IS_WINDOWS ? [name, `${name}.exe`, `${name}.cmd`, `${name}.bat`] : [name]
  for (const dir of pathEntries()) {
    for (const candidate of candidates) {
      const file = path.join(dir, candidate)
      if (isExecutableFile(file)) return file
    }
  }
  return ''
}

/**
 * 决定如何调用 wx-cli，顺序：
 * 1. WX_CLI_BINARY / WX_BIN 显式指定（与 @jackwener/wx-cli 自带的 bin/wx.js 约定一致，可带参数，如 "node /path/wx.js"）
 * 2. PATH 中的 wx
 * 3. npx --yes @jackwener/wx-cli 兜底（公开 npm 版本可能滞后，会向 stderr 打一次警告）
 *
 * 纯函数形式方便测试；resolveWxCommand 是读取运行时配置的入口。
 */
export function pickWxCommand(config, options = {}) {
  const find = options.findExecutable || findExecutable
  const warn = options.warn || ((message) => console.warn(message))

  const configured = splitCommand(config.bin)
  if (configured.length) {
    return { command: configured[0], args: configured.slice(1), source: 'env' }
  }

  const found = find('wx')
  if (found) {
    return { command: found, args: [], source: 'path' }
  }

  warn(WX_CLI_NPX_FALLBACK_WARNING)
  return { command: 'npx', args: ['--yes', config.npmPackage], source: 'npx' }
}

export function resolveWxCommand() {
  return pickWxCommand(getWxCliRuntimeConfig())
}

function isSpawnNotFound(error) {
  return Boolean(error && (error.code === 'ENOENT' || /ENOENT|not found|command not found/i.test(error.message || '')))
}

function describe(base, args) {
  return [base.command, ...base.args, ...args].filter(Boolean).join(' ')
}

/** wx-daemon 没有 all_keys.json 时启动超时，错误信息里不会直接说“缺密钥”，这里补上推荐命令。 */
export function appendKeyExtractHint(message) {
  const text = String(message || '')
  if (!/all_keys\.json|启动超时|没有密钥|密钥文件|unknown_shards/i.test(text)) return text
  if (text.includes(WX_CLI_RECOMMENDED_KEY_EXTRACT)) return text
  return `${text}\n提示：本机可能尚未提取微信数据库密钥。请在本机 GUI 终端运行 ${WX_CLI_RECOMMENDED_KEY_EXTRACT}（等待期间在微信里打开相关聊天），完成后重试。`
}

/** 透传调用 wx（继承 stdio），供 `wb wx ...` 使用。 */
export async function runWxCli(args = [], options = {}) {
  const base = resolveWxCommand()
  try {
    return await streamCommand(base.command, [...base.args, ...args], options)
  } catch (error) {
    if (isSpawnNotFound(error)) {
      throw new Error(`${WX_CLI_INSTALL_HINT}\n\n原始错误：${error.message}`)
    }
    if (error?.result?.code != null) {
      throw new Error(appendKeyExtractHint(`${describe(base, args)} 执行失败（exit code ${error.result.code}），详情见上方输出`))
    }
    throw error
  }
}

/** 从 `wx ... --json` 的 stdout 中解析 JSON；容忍 JSON 之外的少量提示行。 */
export function parseWxJsonOutput(stdout) {
  const text = String(stdout || '').trim()
  if (!text) throw new Error('wx 没有输出任何内容（stdout 为空）')

  const candidates = [text]
  const firstJsonChar = text.search(/[[{]/)
  if (firstJsonChar > 0) candidates.push(text.slice(firstJsonChar))

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate)
    } catch {
      // 尝试下一个候选
    }
  }
  throw new Error(`wx 输出不是合法 JSON：${text.slice(0, 200)}`)
}

function formatMetaTimestamp(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return '未知'
  const date = new Date(value * 1000)
  if (Number.isNaN(date.getTime())) return String(seconds)
  const pad = (number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 把 wx wrapper 里 meta 的 freshness 信息转成可读警告，和 wx 自身 stderr 的提示语义对齐：
 * - unknown_shards 非空：磁盘上有 daemon 没有密钥的 message_N.db 分片，结果可能不完整
 * - status = possibly_stale / possibly_stale_unknown_shards：session.db 的最新时间领先于本次查到的最新消息
 */
export function wxMetaWarnings(meta) {
  if (!meta || typeof meta !== 'object') return []
  const warnings = []

  const unknownShards = Array.isArray(meta.unknown_shards) ? meta.unknown_shards.filter(Boolean) : []
  if (unknownShards.length) {
    warnings.push(`磁盘上存在 daemon 没有密钥的分片：${unknownShards.join(', ')}，结果可能不完整；请在本机终端运行 ${WX_CLI_RECOMMENDED_KEY_EXTRACT}`)
  }

  if (meta.status === 'possibly_stale' || meta.status === 'possibly_stale_unknown_shards') {
    warnings.push(
      `session.db 记录的最新时间（${formatMetaTimestamp(meta.session_last_timestamp)}）领先于本次查到的最新消息（${formatMetaTimestamp(meta.chat_latest_timestamp)}），结果可能漏消息`,
    )
  }

  return warnings
}

/**
 * 结构化调用：自动追加 --json，解析 `{ ..., meta }` wrapper。
 * wx 把 daemon 启动等提示写到 stderr，stdout 只有 JSON；stderr 里的 `[wx] 警告` 会原样转发给调用方。
 */
export async function runWxJson(args = [], options = {}) {
  const base = resolveWxCommand()
  const config = getWxCliRuntimeConfig()
  const result = await runCommand(base.command, [...base.args, ...args, '--json'], {
    env: options.env || process.env,
    timeout: options.timeout ?? config.jsonTimeoutMs,
  })

  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || '').trim()
    const error = new Error(appendKeyExtractHint(`wx ${args.join(' ')} 失败（exit ${result.code}）${detail ? `\n${detail}` : ''}`))
    error.result = result
    throw error
  }

  // 成功时把 wx 自己的 `[wx] 警告`（stderr）原样转发给调用方；失败时已并入上面的错误信息
  if (result.stderr && result.stderr.trim()) {
    process.stderr.write(result.stderr.endsWith('\n') ? result.stderr : `${result.stderr}\n`)
  }

  const data = parseWxJsonOutput(result.stdout)
  return { data, meta: data && typeof data === 'object' ? data.meta : undefined, stderr: result.stderr }
}

/** 从 ~/.wx-cli/config.json 的 db_dir（xwechat_files/<wxid>/...）推断自己的 wxid；拿不到返回空串。 */
export function readOwnWxid() {
  try {
    const configPath = path.join(os.homedir(), '.wx-cli', 'config.json')
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    const match = String(raw.db_dir || '').match(/xwechat_files[\\/](wxid_[^\\/]+)/)
    return match ? match[1] : ''
  } catch {
    return ''
  }
}

function toIsoTimestamp(seconds) {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return ''
  return new Date(value * 1000).toISOString()
}

/**
 * 把 wx history / timeline / search 的单条消息转成本项目 analyze 使用的 record，
 * 字段与 platforms/wechat/messageStore.js 捕获的记录对齐（roomName / talkerName / talkerAlias / text / self ...）。
 *
 * wx 的 sender 语义：
 * - 群聊：sender 是群名片/备注/昵称；自己发的消息可用 sender_username 与 ownWxid 比对
 * - 私聊：wx 只在“我发出的消息”上填 sender，对方消息 sender 为空串
 */
export function mapWxMessageToRecord(message = {}, context = {}) {
  const chat = context.chat || message.chat || ''
  const username = context.username || message.username || ''
  const chatType = context.chatType || message.chat_type || (username.includes('@chatroom') ? 'group' : 'private')
  const isRoom = chatType === 'group'

  const typeId = String(message.type_id || '')
  const isText = typeId === 'text' || message.type_code === 1
  const sender = String(message.sender || '')
  const senderUsername = String(message.sender_username || '')
  const self = isRoom ? Boolean(context.ownWxid && senderUsername === context.ownWxid) : Boolean(sender)

  return {
    id: `wx:${username}:${message.local_id ?? message.timestamp}`,
    timestamp: toIsoTimestamp(message.timestamp),
    type: Number(message.type_code ?? 0),
    typeName: typeId || String(message.type || 'unknown'),
    isText,
    isRoom,
    roomName: isRoom ? chat : '',
    talkerName: sender || senderUsername || (isRoom ? '' : chat),
    talkerAlias: String(message.sender_group_nickname || message.sender_contact_display || ''),
    receiverName: isRoom || self ? '' : 'me',
    text: isText ? String(message.content || '') : '',
    self,
    username,
    chatType,
  }
}

/** analyze 的 ISO 时间 -> wx 接受的本地时间（YYYY-MM-DD[ HH:MM:SS]）；已是日期串则原样透传。 */
export function toWxDateString(value) {
  if (!value) return ''
  const text = String(value).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text

  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return text
  const pad = (number) => String(number).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** 根据 analyze 参数拼出 wx 子命令参数（不含 --json）。 */
export function buildWxRecordsArgs(options = {}) {
  const parsedLimit = Number(options.limit)
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 500
  const target = options.room || options.friend || ''
  const args = [...(target ? ['history', target] : ['timeline']), '-n', String(limit)]

  const since = toWxDateString(options.start)
  const until = toWxDateString(options.end)
  if (since) args.push('--since', since)
  if (until) args.push('--until', until)

  return args
}

/**
 * 通过 wx-cli 读取本地微信库里的消息，转成 analyze 用的 record 列表。
 * - 指定 room / friend：`wx history <target>`
 * - 未指定：`wx timeline`（跨会话时间线）
 */
export async function loadWxRecords(options = {}) {
  const { data } = await runWxJson(buildWxRecordsArgs(options))
  const messages = Array.isArray(data?.messages) ? data.messages : []
  const context = {
    chat: data?.chat || '',
    username: data?.username || '',
    chatType: data?.chat_type || '',
    ownWxid: options.ownWxid ?? readOwnWxid(),
  }

  return messages.map((message) => mapWxMessageToRecord(message, context))
}
