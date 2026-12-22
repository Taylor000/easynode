// Server Ops Center 模块启动
import schedule from 'node-schedule'
import { getDb, run } from './db.js'
import { getSetting } from './settings.js'
import { seedBuiltinTemplates } from './templates.js'
import { registerHandler, recoverOnStartup, pruneOldTasks } from './task-engine.js'
import { sshPortChangeHandler } from './handlers/ssh-port.js'
import { rootPasswordHandler } from './handlers/root-password.js'
import { komariAgentInstallHandler } from './handlers/komari-agent.js'
import * as komari from './komari.js'
import { createBackup } from './backup.js'
import { scheduleRouteProbe } from './route-probe.js'

function pruneLogs() {
  const days = Number(getSetting('logs.retentionDays')) || 30
  const cutoff = Date.now() - days * 86400000
  const removed = {
    tasks: pruneOldTasks(days),
    audit: run('DELETE FROM audit_logs WHERE ts < ?', cutoff).changes,
    login: run('DELETE FROM login_logs WHERE ts < ?', cutoff).changes,
    sync: run('DELETE FROM sync_logs WHERE ts < ?', cutoff).changes,
    init: run("DELETE FROM init_runs WHERE created_at < ? AND status != 'running'", cutoff).changes
  }
  logger.info(`日志清理（${ days } 天）:`, JSON.stringify(removed))
  return removed
}

export async function initOps() {
  getDb()
  seedBuiltinTemplates()
  registerHandler('ssh_port_change', sshPortChangeHandler)
  registerHandler('root_password_change', rootPasswordHandler)
  registerHandler('komari_agent_install', komariAgentInstallHandler)
  // 进行中的初始化在重启后无法继续追踪
  run("UPDATE init_runs SET status = 'failed', summary = COALESCE(summary, '{\"manual\":[\"工作台重启时初始化未完成，请检查后点击继续\"]}'), updated_at = ? WHERE status = 'running'", Date.now())
  run("UPDATE ssh_port_changes SET phase = 'unknown', message = '工作台重启时处于应用阶段，请人工核实 sshd 配置（回滚定时器仍会生效）', updated_at = ? WHERE phase = 'applying'", Date.now())
  recoverOnStartup()

  await komari.importFromSecretFile().catch(err => logger.warn('导入 Komari 配置失败:', err.message))
  komari.restartSyncTimer()
  komari.syncNow().catch(() => {})

  schedule.scheduleJob('0 0 4 * * *', pruneLogs)
  schedule.scheduleJob('0 30 3 * * *', () => {
    try { createBackup('system') } catch (err) { logger.error('自动备份失败:', err.message) }
  })
  scheduleRouteProbe()
  pruneLogs()
  logger.info('Server Ops Center 模块已启动')
}
