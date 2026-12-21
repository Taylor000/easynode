// 快捷操作模板：增删改、版本快照、参数校验
import crypto from 'node:crypto'
import { all, get, run, tx } from './db.js'
import { BUILTIN_TEMPLATES } from './builtin-templates.js'
import { audit } from './audit.js'
import { getSetting } from './settings.js'

const PARAM_TYPES = ['text', 'int', 'bool', 'select', 'secret']
const RISKS = ['low', 'medium', 'high']
const CHANNELS = ['auto', 'ssh', 'komari', 'ssh_only']
export const HANDLERS = ['ssh_port_change', 'root_password_change', 'komari_agent_install']
const MAX_TEXT = 4096
const MAX_SCRIPT = 256 * 1024

const rowToTemplate = (r) => r && ({
  id: r.id, name: r.name, category: r.category, description: r.description || '',
  sort: r.sort, enabled: Boolean(r.enabled), kind: r.kind, handler: r.handler || null,
  os: JSON.parse(r.os), arch: JSON.parse(r.arch), channel: r.channel,
  params: JSON.parse(r.params || '[]'),
  script: r.script || '', precheck: r.precheck || '', postcheck: r.postcheck || '',
  risk: r.risk, allowBatch: Boolean(r.allow_batch), timeoutSec: r.timeout_sec,
  maxConcurrency: r.max_concurrency, builtin: Boolean(r.builtin), version: r.version,
  updatedAt: r.updated_at, updatedBy: r.updated_by
})

export const listTemplates = ({ includeDisabled = true } = {}) =>
  all(`SELECT * FROM action_templates ${ includeDisabled ? '' : 'WHERE enabled = 1' } ORDER BY category, sort, name`).map(rowToTemplate)

export const getTemplate = (id) => rowToTemplate(get('SELECT * FROM action_templates WHERE id = ?', id))

export function getTemplateVersion(id, version) {
  const r = get('SELECT snapshot FROM action_template_versions WHERE template_id = ? AND version = ?', id, version)
  return r ? JSON.parse(r.snapshot) : null
}

function validateParamSpec(params) {
  if (!Array.isArray(params)) throw new Error('参数清单必须为数组')
  const names = new Set()
  return params.map((p) => {
    const name = String(p.name || '').trim().toUpperCase()
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) throw new Error(`参数名 ${ p.name } 无效（大写字母开头，仅 A-Z 0-9 _）`)
    if (names.has(name)) throw new Error(`参数名重复: ${ name }`)
    names.add(name)
    if (!PARAM_TYPES.includes(p.type)) throw new Error(`参数 ${ name } 类型无效`)
    const out = { name, label: String(p.label || name).slice(0, 100), type: p.type, required: Boolean(p.required) }
    if (p.default !== undefined && p.type !== 'secret') out.default = p.default
    if (p.type === 'secret' && p.minLength) out.minLength = Math.max(1, Math.min(256, Number(p.minLength) || 0))
    if (p.type === 'int') {
      if (p.min !== undefined && p.min !== '') out.min = Number(p.min)
      if (p.max !== undefined && p.max !== '') out.max = Number(p.max)
    }
    if (p.type === 'select') {
      const options = (Array.isArray(p.options) ? p.options : String(p.options || '').split(',')).map(s => String(s).trim()).filter(Boolean)
      if (!options.length) throw new Error(`选择项参数 ${ name } 需要至少一个选项`)
      out.options = options
    }
    if (p.type === 'text' && p.pattern) {
      try { new RegExp(p.pattern) } catch { throw new Error(`参数 ${ name } 的正则无效`) }
      out.pattern = String(p.pattern)
    }
    return out
  })
}

function normalizeTemplate(input, existing = null) {
  const t = { ...(existing || {}), ...input }
  const name = String(t.name || '').trim()
  if (!name) throw new Error('请填写名称')
  if (!RISKS.includes(t.risk)) throw new Error('风险等级无效')
  const kind = t.kind || 'script'
  if (!['script', 'handler'].includes(kind)) throw new Error('类型无效')
  if (kind === 'handler' && !HANDLERS.includes(t.handler)) throw new Error('内置处理器无效')
  if (kind === 'script' && !String(t.script || '').trim()) throw new Error('请填写脚本正文')
  for (const f of ['script', 'precheck', 'postcheck']) {
    if (String(t[f] || '').length > MAX_SCRIPT) throw new Error(`${ f } 超过 256 KiB`)
  }
  const os = (Array.isArray(t.os) ? t.os : []).map(String).filter(Boolean)
  const arch = (Array.isArray(t.arch) ? t.arch : []).map(String).filter(Boolean)
  if (!os.length || !arch.length) throw new Error('必须声明支持的系统与架构')
  const maxConc = Number(getSetting('task.maxConcurrency'))
  const maxTimeout = Number(getSetting('task.maxTimeoutSec'))
  const channel = CHANNELS.includes(t.channel) ? t.channel : 'ssh'
  return {
    name, category: String(t.category || '自定义').trim().slice(0, 50), description: String(t.description || '').slice(0, 1000),
    sort: Number(t.sort) || 100, enabled: t.enabled === false || t.enabled === 0 ? 0 : 1,
    kind, handler: kind === 'handler' ? t.handler : null,
    os, arch, channel,
    params: validateParamSpec(t.params || []),
    script: String(t.script || ''), precheck: String(t.precheck || ''), postcheck: String(t.postcheck || ''),
    risk: t.risk,
    // 高风险默认不允许批量
    allow_batch: t.risk === 'high' ? 0 : ((t.allowBatch ?? t.allow_batch) ? 1 : 0),
    timeout_sec: Math.min(maxTimeout, Math.max(10, Number(t.timeoutSec ?? t.timeout_sec) || Number(getSetting('task.defaultTimeoutSec')))),
    max_concurrency: t.risk === 'high' ? 1 : Math.min(maxConc, Math.max(1, Number(t.maxConcurrency ?? t.max_concurrency) || Number(getSetting('task.defaultConcurrency'))))
  }
}

const snapshotOf = (row) => JSON.stringify(rowToTemplate(row))
const contentHash = (n) => crypto.createHash('sha256').update(JSON.stringify(n)).digest('hex')

function writeTemplate(id, n, { builtin = 0, actor = 'system', bump = true } = {}) {
  const now = Date.now()
  const existing = get('SELECT version FROM action_templates WHERE id = ?', id)
  const version = existing ? (bump ? existing.version + 1 : existing.version) : 1
  run(`INSERT INTO action_templates (id, name, category, description, sort, enabled, kind, handler, os, arch, channel, params, script, precheck, postcheck, risk, allow_batch, timeout_sec, max_concurrency, builtin, version, updated_at, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, category = excluded.category, description = excluded.description, sort = excluded.sort,
       enabled = excluded.enabled, kind = excluded.kind, handler = excluded.handler, os = excluded.os, arch = excluded.arch, channel = excluded.channel,
       params = excluded.params, script = excluded.script, precheck = excluded.precheck, postcheck = excluded.postcheck, risk = excluded.risk,
       allow_batch = excluded.allow_batch, timeout_sec = excluded.timeout_sec, max_concurrency = excluded.max_concurrency,
       version = excluded.version, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  id, n.name, n.category, n.description, n.sort, n.enabled, n.kind, n.handler, JSON.stringify(n.os), JSON.stringify(n.arch), n.channel,
  JSON.stringify(n.params), n.script, n.precheck, n.postcheck, n.risk, n.allow_batch, n.timeout_sec, n.max_concurrency, builtin, version, now, actor)
  const row = get('SELECT * FROM action_templates WHERE id = ?', id)
  run('INSERT OR REPLACE INTO action_template_versions (template_id, version, snapshot, created_at) VALUES (?, ?, ?, ?)', id, version, snapshotOf(row), now)
  return rowToTemplate(row)
}

export function seedBuiltinTemplates() {
  tx(() => {
    for (const def of BUILTIN_TEMPLATES) {
      const n = normalizeTemplate({ ...def, allowBatch: def.allow_batch, timeoutSec: def.timeout_sec, maxConcurrency: def.max_concurrency })
      const existing = get('SELECT * FROM action_templates WHERE id = ?', def.id)
      if (!existing) { writeTemplate(def.id, n, { builtin: 1 }); continue }
      // 内置定义随版本发布更新：内容变化时生成新版本，保留管理员设置的启用状态与排序
      const current = rowToTemplate(existing)
      const merged = { ...n, enabled: existing.enabled, sort: existing.sort }
      const compare = (x) => contentHash({ ...x, enabled: 0, sort: 0, os: x.os, arch: x.arch, params: x.params })
      const currentN = normalizeTemplate({ ...current, allowBatch: current.allowBatch, timeoutSec: current.timeoutSec, maxConcurrency: current.maxConcurrency })
      if (compare(currentN) !== compare(merged)) writeTemplate(def.id, merged, { builtin: 1 })
    }
  })
}

export function createTemplate(input, actor) {
  const n = normalizeTemplate(input)
  const id = 'custom.' + crypto.randomBytes(6).toString('hex')
  const t = tx(() => writeTemplate(id, n, { actor }))
  audit({ actor, action: 'template.create', target: id, meta: { name: n.name, risk: n.risk } })
  return t
}

export function updateTemplate(id, input, actor) {
  const existing = getTemplate(id)
  if (!existing) throw new Error('模板不存在')
  if (existing.builtin) {
    // 内置模板只允许改启用状态、排序、超时与并发；脚本由版本发布维护
    const n = normalizeTemplate({ ...existing, enabled: input.enabled ?? existing.enabled, sort: input.sort ?? existing.sort, timeoutSec: input.timeoutSec ?? existing.timeoutSec, maxConcurrency: input.maxConcurrency ?? existing.maxConcurrency, allowBatch: existing.allowBatch })
    const t = tx(() => writeTemplate(id, n, { builtin: 1, actor }))
    audit({ actor, action: 'template.update_builtin', target: id, meta: { enabled: n.enabled, sort: n.sort } })
    return t
  }
  const n = normalizeTemplate(input, existing)
  const t = tx(() => writeTemplate(id, n, { actor }))
  audit({ actor, action: 'template.update', target: id, meta: { name: n.name, version: t.version } })
  return t
}

export function deleteTemplate(id, actor) {
  const t = getTemplate(id)
  if (!t) throw new Error('模板不存在')
  if (t.builtin) throw new Error('内置模板不能删除，可停用')
  run('DELETE FROM action_templates WHERE id = ?', id)
  audit({ actor, action: 'template.delete', target: id, meta: { name: t.name } })
}

// 参数校验：返回 { params（普通，已字符串化）, secrets, display（脱敏后用于展示/存储） }
export function validateParams(template, input = {}, secretInput = {}) {
  const params = {}
  const secrets = {}
  const display = {}
  for (const spec of template.params) {
    const isSecret = spec.type === 'secret'
    let v = isSecret ? secretInput?.[spec.name] : input?.[spec.name]
    if (v === undefined || v === null || v === '') v = isSecret ? '' : (spec.default ?? '')
    if (spec.required && (v === '' || (spec.type === 'bool' && v !== true && v !== 'true' && v !== '1' && v !== 1))) {
      throw new Error(`参数「${ spec.label }」为必填${ spec.type === 'bool' ? '（需勾选确认）' : '' }`)
    }
    switch (spec.type) {
      case 'int': {
        if (v === '') { params[spec.name] = ''; break }
        if (!/^-?\d+$/.test(String(v))) throw new Error(`参数「${ spec.label }」必须为整数`)
        const n = Number(v)
        if (spec.min !== undefined && n < spec.min) throw new Error(`参数「${ spec.label }」不能小于 ${ spec.min }`)
        if (spec.max !== undefined && n > spec.max) throw new Error(`参数「${ spec.label }」不能大于 ${ spec.max }`)
        params[spec.name] = String(n)
        break
      }
      case 'bool':
        params[spec.name] = (v === true || v === 'true' || v === '1' || v === 1) ? '1' : '0'
        break
      case 'select':
        if (v === '' && !spec.required) { params[spec.name] = ''; break }
        if (!spec.options.includes(String(v))) throw new Error(`参数「${ spec.label }」不在可选项中`)
        params[spec.name] = String(v)
        break
      case 'secret':
        if (String(v).length > MAX_TEXT) throw new Error(`参数「${ spec.label }」过长`)
        if (/[\0]/.test(String(v))) throw new Error(`参数「${ spec.label }」含非法字符`)
        if (v !== '' && spec.minLength && String(v).length < spec.minLength) throw new Error(`参数「${ spec.label }」至少 ${ spec.minLength } 位`)
        if (v !== '') secrets[spec.name] = String(v)
        display[spec.name] = v === '' ? '' : '[已脱敏]'
        continue
      default: {
        const s = String(v)
        if (s.length > MAX_TEXT) throw new Error(`参数「${ spec.label }」超过 4 KiB`)
        if (/[\0]/.test(s)) throw new Error(`参数「${ spec.label }」含非法字符`)
        if (spec.pattern && s !== '' && !new RegExp(spec.pattern).test(s)) throw new Error(`参数「${ spec.label }」格式不正确`)
        params[spec.name] = s
      }
    }
    display[spec.name] = params[spec.name]
  }
  return { params, secrets, display }
}
