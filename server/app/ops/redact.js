// 输出与日志脱敏
const PATTERNS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[已脱敏: 私钥]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[已脱敏]'],
  [/((?:token|api[_-]?key|password|passwd|secret|AGENT_TOKEN)\s*[=:]\s*)("?)[^\s"'&]{4,}\2/gi, '$1$2[已脱敏]$2'],
  [/(-t\s+|--token[ =])[^\s]+/g, '$1[已脱敏]'],
  // 宝塔等面板安装输出：账号、密码、带安全入口的面板地址
  [/((?:username|user name|用户名|账号|账户)\s*[:：]\s*)\S+/gi, '$1[已脱敏]'],
  [/((?:密码|password)\s*[:：]\s*)\S+/gi, '$1[已脱敏]'],
  [/((?:面板地址|panel address|panel url)[^\n]*?https?:\/\/[^\s/]+(?::\d+)?\/)[A-Za-z0-9_-]+/gi, '$1[已脱敏]']
]

export function redactText(text, secrets = []) {
  if (text === null || text === undefined) return text
  let out = String(text)
  for (const s of secrets) {
    if (s && String(s).length >= 4) out = out.split(String(s)).join('[已脱敏]')
  }
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep)
  return out
}

// 截断：保留开头 1/4 与结尾 3/4
export function truncateOutput(text, limit) {
  const buf = Buffer.from(String(text || ''), 'utf8')
  if (buf.length <= limit) return { text: buf.toString('utf8'), truncated: false }
  const head = Math.floor(limit / 4)
  const tail = limit - head
  const out = buf.subarray(0, head).toString('utf8') +
    `\n\n…… [输出过大，已截断：原始 ${ buf.length } 字节，仅保留开头 ${ head } 与结尾 ${ tail } 字节] ……\n\n` +
    buf.subarray(buf.length - tail).toString('utf8')
  return { text: out, truncated: true }
}
