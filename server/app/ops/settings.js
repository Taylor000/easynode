// 系统设置（非秘密）。默认值见项目文档 §11.1
import { get, run, all } from './db.js'

export const DEFAULTS = {
  'password.minLength': 8,
  'login.maxFailures': 5,
  'login.failureWindowMin': 15,
  'login.lockMin': 15,
  'session.idleMin': 120,
  'session.absoluteHours': 24,
  'reauth.validMin': 5,
  'terminal.maxSessions': 10,
  'terminal.idleMin': 30,
  'terminal.maxHours': 12,
  'sftp.maxUploadMiB': 1024,
  'ssh.connectTimeoutSec': 10,
  'ssh.authTimeoutSec': 20,
  'ssh.keepaliveSec': 30,
  'task.defaultTimeoutSec': 600,
  'task.installTimeoutSec': 1800,
  'task.maxTimeoutSec': 7200,
  'task.defaultConcurrency': 3,
  'task.maxConcurrency': 10,
  'task.outputLimitBytes': 1024 * 1024,
  'task.unknownAlertMin': 60,
  'sshPort.rollbackSec': 300,
  'komari.syncIntervalMin': 5,
  'komari.requestTimeoutSec': 15,
  'komari.staleAfterFailures': 3,
  'logs.retentionDays': 30,
  'backup.keep': 7
}

const RANGES = {
  'session.idleMin': [15, 480],
  'task.defaultTimeoutSec': [60, 7200],
  'task.installTimeoutSec': [60, 7200],
  'task.defaultConcurrency': [1, 10],
  'task.maxConcurrency': [1, 10],
  'komari.syncIntervalMin': [1, 60],
  'backup.keep': [1, 60]
}

// 项目约束：不可在后台修改
const LOCKED = new Set(['password.minLength', 'logs.retentionDays'])

export function getSetting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key)
  if (row) {
    try { return JSON.parse(row.value) } catch { /* fallthrough */ }
  }
  return DEFAULTS[key]
}

export function getAllSettings() {
  const out = { ...DEFAULTS }
  for (const row of all('SELECT key, value FROM settings')) {
    try { out[row.key] = JSON.parse(row.value) } catch { /* ignore */ }
  }
  return out
}

export function setSettings(patch) {
  const changed = {}
  for (const [key, raw] of Object.entries(patch || {})) {
    if (!(key in DEFAULTS)) throw new Error(`未知设置项: ${ key }`)
    if (LOCKED.has(key)) throw new Error(`${ key } 为项目约束，不能修改`)
    const value = Number(raw)
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${ key } 必须为正数`)
    const range = RANGES[key]
    if (range && (value < range[0] || value > range[1])) throw new Error(`${ key } 允许范围 ${ range[0] }-${ range[1] }`)
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value))
    changed[key] = value
  }
  return changed
}
