// 加密备份（文档 §13.1）：每日 03:30，保留 7 份；主密钥不进入备份包
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { backupTo, dbFile } from './db.js'
import { getSetting } from './settings.js'
import { audit } from './audit.js'
import { loadMasterKey } from '../utils/encrypt.js'

const BACKUP_DIR = process.env.BACKUP_DIR || '/backups'
const BACKUP_KEY_FILE = process.env.BACKUP_KEY_FILE || '/run/secrets/backup_key'
const DATA_DIR = path.dirname(dbFile)
const MAGIC = Buffer.from('SOCBK1') // 文件头：格式版本

function backupKey() {
  const key = Buffer.from(fs.readFileSync(BACKUP_KEY_FILE, 'utf8').trim(), 'base64')
  if (key.length !== 32) throw new Error('备份密钥必须为 32 字节 base64')
  return key
}

const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

export function createBackup(actor = 'system') {
  fs.mkdirSync(BACKUP_DIR, { recursive: true })
  const ts = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19)
  const work = fs.mkdtempSync(path.join('/tmp', 'soc-backup-'))
  try {
    const stage = path.join(work, 'data')
    fs.mkdirSync(stage)
    // SQLite 在线一致性备份
    backupTo(path.join(stage, 'ops.sqlite'))
    // EasyNode NeDB 数据文件（主机、凭据密文、分组、脚本等）
    for (const f of fs.readdirSync(DATA_DIR)) {
      if (f.endsWith('.db')) fs.copyFileSync(path.join(DATA_DIR, f), path.join(stage, f))
    }
    const files = fs.readdirSync(stage).map(f => ({ name: f, sha256: sha256File(path.join(stage, f)), size: fs.statSync(path.join(stage, f)).size }))
    const manifest = {
      format: 'server-ops-backup/1',
      createdAt: new Date().toISOString(),
      appVersion: process.env.APP_VERSION || 'unknown',
      sourceCommit: process.env.SOURCE_COMMIT || 'unknown',
      upstreamBaseline: 'EasyNode v3.8.5 (da58788)',
      masterKeyFingerprint: crypto.createHash('sha256').update(loadMasterKey()).digest('hex').slice(0, 16),
      files,
      restore: '在宿主机部署目录执行 sudo bash scripts/restore.sh <备份文件>；需要同一 master_key 与 backup_key'
    }
    fs.writeFileSync(path.join(stage, 'MANIFEST.json'), JSON.stringify(manifest, null, 2))
    const tarFile = path.join(work, 'backup.tar.gz')
    execFileSync('tar', ['-czf', tarFile, '-C', stage, '.'])
    const plain = fs.readFileSync(tarFile)
    const nonce = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', backupKey(), nonce)
    const ct = Buffer.concat([cipher.update(plain), cipher.final()])
    const out = Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), ct])
    const name = `server-ops-${ ts }.tar.gz.enc`
    const dest = path.join(BACKUP_DIR, name)
    fs.writeFileSync(dest, out, { mode: 0o600 })
    fs.writeFileSync(dest + '.sha256', `${ crypto.createHash('sha256').update(out).digest('hex') }  ${ name }\n`, { mode: 0o600 })
    fs.writeFileSync(path.join(BACKUP_DIR, `server-ops-${ ts }.manifest.json`), JSON.stringify(manifest, null, 2), { mode: 0o600 })
    pruneBackups()
    audit({ actor, action: 'backup.create', target: name, meta: { size: out.length } })
    logger.info(`备份完成: ${ name }`)
    return { name, size: out.length, manifest }
  } catch (err) {
    audit({ actor, action: 'backup.create', result: 'failed', meta: { error: err.message } })
    throw err
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

export function listBackups() {
  if (!fs.existsSync(BACKUP_DIR)) return []
  return fs.readdirSync(BACKUP_DIR).filter(f => f.endsWith('.tar.gz.enc'))
    .map(f => ({ name: f, size: fs.statSync(path.join(BACKUP_DIR, f)).size, mtime: fs.statSync(path.join(BACKUP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
}

function pruneBackups() {
  const keep = Number(getSetting('backup.keep')) || 7
  for (const b of listBackups().slice(keep)) {
    for (const suffix of ['', '.sha256']) fs.rmSync(path.join(BACKUP_DIR, b.name + suffix), { force: true })
    fs.rmSync(path.join(BACKUP_DIR, b.name.replace('.tar.gz.enc', '.manifest.json')), { force: true })
  }
}

export function lastBackupAge() {
  const b = listBackups()[0]
  return b ? Date.now() - b.mtime : null
}

export function decryptBackup(file, key = backupKey()) {
  const buf = fs.readFileSync(file)
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('不是 Server Ops Center 备份文件')
  const nonce = buf.subarray(MAGIC.length, MAGIC.length + 12)
  const tag = buf.subarray(MAGIC.length + 12, MAGIC.length + 28)
  const ct = buf.subarray(MAGIC.length + 28)
  const d = crypto.createDecipheriv('aes-256-gcm', key, nonce)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(ct), d.final()])
}
