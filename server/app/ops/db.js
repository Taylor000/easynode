// Server Ops Center 业务数据（SQLite，单实例，支持事务）
// 与 EasyNode 原 NeDB 并存：主机/凭据/分组/脚本仍在 NeDB；新增模块全部在此。
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import fs from 'node:fs'

const DB_FILE = process.env.OPS_DB_FILE || path.join(process.cwd(), 'app/db/ops.sqlite')

const SCHEMA_VERSION = 3
const MIGRATIONS = {
  1: `
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE IF NOT EXISTS ssh_host_keys (
    host TEXT NOT NULL, port INTEGER NOT NULL,
    algo TEXT NOT NULL, fingerprint TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('trusted','pending','mismatch')),
    pending_fingerprint TEXT, pending_algo TEXT,
    first_seen INTEGER NOT NULL, confirmed_at INTEGER, confirmed_by TEXT,
    PRIMARY KEY (host, port)
  );

  CREATE TABLE IF NOT EXISTS komari_config (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    base_url TEXT, api_key_enc TEXT, instance_id TEXT,
    sync_interval_min INTEGER NOT NULL DEFAULT 5,
    capabilities TEXT, version TEXT,
    last_sync_at INTEGER, last_sync_ok INTEGER, last_error TEXT, fail_count INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS komari_nodes (
    instance_id TEXT NOT NULL, uuid TEXT NOT NULL,
    name TEXT, ipv4 TEXT, ipv6 TEXT, os TEXT, arch TEXT, version TEXT, region TEXT, group_name TEXT,
    removed INTEGER NOT NULL DEFAULT 0, first_seen INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    PRIMARY KEY (instance_id, uuid)
  );

  CREATE TABLE IF NOT EXISTS server_bindings (
    host_id TEXT PRIMARY KEY,
    instance_id TEXT NOT NULL, uuid TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'bound',
    bound_at INTEGER NOT NULL,
    UNIQUE (instance_id, uuid)
  );

  CREATE TABLE IF NOT EXISTS server_health_cache (
    instance_id TEXT NOT NULL, uuid TEXT NOT NULL,
    data TEXT NOT NULL, source TEXT NOT NULL, collected_at INTEGER, synced_at INTEGER NOT NULL,
    PRIMARY KEY (instance_id, uuid)
  );

  CREATE TABLE IF NOT EXISTS server_meta (
    host_id TEXT PRIMARY KEY,
    provider TEXT, region TEXT, tags TEXT,
    os_info TEXT, os_checked_at INTEGER,
    ssh_test_ok INTEGER, ssh_test_at INTEGER, ssh_test_msg TEXT
  );

  CREATE TABLE IF NOT EXISTS action_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL, category TEXT NOT NULL, description TEXT,
    sort INTEGER NOT NULL DEFAULT 100, enabled INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL CHECK (kind IN ('script','handler')),
    handler TEXT, os TEXT NOT NULL, arch TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'ssh',
    params TEXT NOT NULL DEFAULT '[]',
    script TEXT, precheck TEXT, postcheck TEXT,
    risk TEXT NOT NULL CHECK (risk IN ('low','medium','high')),
    allow_batch INTEGER NOT NULL DEFAULT 1,
    timeout_sec INTEGER NOT NULL DEFAULT 600,
    max_concurrency INTEGER NOT NULL DEFAULT 3,
    builtin INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL, updated_by TEXT
  );

  CREATE TABLE IF NOT EXISTS action_template_versions (
    template_id TEXT NOT NULL, version INTEGER NOT NULL,
    snapshot TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (template_id, version)
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    operator TEXT NOT NULL,
    template_id TEXT, template_version INTEGER, template_name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'action',
    risk TEXT NOT NULL,
    params TEXT NOT NULL DEFAULT '{}',
    channel TEXT NOT NULL DEFAULT 'ssh',
    concurrency INTEGER NOT NULL,
    timeout_sec INTEGER NOT NULL,
    status TEXT NOT NULL,
    cancel_requested INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER,
    retry_of TEXT, init_run_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(created_at);

  CREATE TABLE IF NOT EXISTS task_targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    host_id TEXT NOT NULL, host_name TEXT,
    channel TEXT NOT NULL DEFAULT 'ssh', remote_task_id TEXT,
    status TEXT NOT NULL,
    exclusive INTEGER NOT NULL DEFAULT 0,
    started_at INTEGER, finished_at INTEGER,
    exit_code INTEGER, output TEXT, truncated INTEGER NOT NULL DEFAULT 0,
    precheck_output TEXT,
    verify_status TEXT, verify_output TEXT,
    error TEXT, retry_of INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_targets_task ON task_targets(task_id);
  CREATE INDEX IF NOT EXISTS idx_targets_status ON task_targets(status);

  CREATE TABLE IF NOT EXISTS init_runs (
    id TEXT PRIMARY KEY,
    host_id TEXT NOT NULL, host_name TEXT,
    operator TEXT NOT NULL,
    plan TEXT NOT NULL,
    status TEXT NOT NULL,
    current_step INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ssh_port_changes (
    id TEXT PRIMARY KEY,
    host_id TEXT NOT NULL, task_id TEXT,
    old_port INTEGER NOT NULL, new_port INTEGER NOT NULL,
    phase TEXT NOT NULL,
    backup_dir TEXT, message TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, actor TEXT, ip TEXT,
    action TEXT NOT NULL, target TEXT, result TEXT NOT NULL,
    meta TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts);

  CREATE TABLE IF NOT EXISTS login_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, username TEXT, ip TEXT, ok INTEGER NOT NULL, reason TEXT, ua TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_login_ts ON login_logs(ts);

  CREATE TABLE IF NOT EXISTS sync_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL, ok INTEGER NOT NULL, nodes INTEGER, message TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sync_ts ON sync_logs(ts);
  `,
  // v2：Komari 节点「忽略」标记（不提醒导入）
  2: `
  ALTER TABLE komari_nodes ADD COLUMN ignored INTEGER NOT NULL DEFAULT 0;
  `,
  // v3：三网回程线路探测结果；失败时保留上次成功的 routes
  3: `
  CREATE TABLE IF NOT EXISTS route_probes (
    host_id TEXT PRIMARY KEY,
    ok INTEGER NOT NULL, error TEXT,
    routes TEXT, detail TEXT,
    checked_at INTEGER NOT NULL, success_at INTEGER
  );
  `
}

let db = null

export function getDb() {
  if (db) return db
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true })
  db = new DatabaseSync(DB_FILE)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;')
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)')
  const row = db.prepare('SELECT version FROM schema_version').get()
  let current = row ? row.version : 0
  while (current < SCHEMA_VERSION) {
    const next = current + 1
    tx(() => {
      db.exec(MIGRATIONS[next])
      if (current === 0) db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(next)
      else db.prepare('UPDATE schema_version SET version = ?').run(next)
    })
    current = next
  }
  return db
}

export function tx(fn) {
  const d = db || getDb()
  d.exec('BEGIN IMMEDIATE')
  try {
    const result = fn(d)
    d.exec('COMMIT')
    return result
  } catch (err) {
    try { d.exec('ROLLBACK') } catch { /* ignore */ }
    throw err
  }
}

export const all = (sql, ...args) => getDb().prepare(sql).all(...args)
export const get = (sql, ...args) => getDb().prepare(sql).get(...args)
export const run = (sql, ...args) => getDb().prepare(sql).run(...args)

export const dbFile = DB_FILE

// 在线一致性备份（SQLite VACUUM INTO）
export function backupTo(file) {
  getDb().exec(`VACUUM INTO '${ file.replace(/'/g, "''") }'`)
}
