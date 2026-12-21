// 受控处理器：修改 SSH 端口（文档 §8.1）
// 阶段一（任务）：新旧端口并存 + 限时回滚 → 从工作台登录新端口验证 → 撤销回滚 → 记录"待关闭旧端口"
// 阶段二（管理员再次确认）：只保留新端口 + 限时回滚 → 新连接验证 → 撤销回滚 → 更新本地主连接端口
import crypto from 'node:crypto'
import { get, run } from '../db.js'
import { getSetting } from '../settings.js'
import { connectHost, execScript } from '../ssh-exec.js'
import { getHostKey, fingerprintOf, trustSameKeyOnPort } from '../host-keys.js'
import { audit } from '../audit.js'
import { HostListDB } from '../../utils/db-class.js'
const hostListDB = new HostListDB().getInstance()

const DROPIN = '/etc/ssh/sshd_config.d/00-server-ops-port.conf'

// 远端：备份 + 回滚脚本 + 定时器 + 写入端口配置 + 语法与生效检查 + reload
const applyScript = (ports, rollbackSec, mode) => `
set -u
PORTS="${ ports.join(' ') }"
[ "$(id -u)" = "0" ] || { echo "ERR 需要 root"; exit 3; }
command -v systemd-run >/dev/null || { echo "ERR 缺少 systemd-run，无法设置可靠回滚，拒绝自动修改"; exit 4; }
SVC=ssh; systemctl cat ssh.service >/dev/null 2>&1 || SVC=sshd
systemctl cat "$SVC.service" >/dev/null 2>&1 || { echo "ERR 未找到 sshd 服务"; exit 4; }
# socket 激活的 sshd（Ubuntu 22.10+）端口由 ssh.socket 决定，本处理器不处理
if systemctl is-active --quiet ssh.socket 2>/dev/null; then echo "ERR 检测到 ssh.socket 激活模式，请人工修改"; exit 4; fi
TS=$(date +%Y%m%d%H%M%S)
BK=/root/.server-ops-backup/sshd-$TS
install -d -m 700 /root/.server-ops-backup "$BK"
cp -a /etc/ssh/sshd_config "$BK/sshd_config"
[ -d /etc/ssh/sshd_config.d ] && cp -a /etc/ssh/sshd_config.d "$BK/sshd_config.d"
cat > "$BK/rollback.sh" <<RB
#!/bin/bash
cp -a "$BK/sshd_config" /etc/ssh/sshd_config
if [ -d "$BK/sshd_config.d" ]; then rm -rf /etc/ssh/sshd_config.d; cp -a "$BK/sshd_config.d" /etc/ssh/sshd_config.d; else rm -f ${ DROPIN }; fi
sshd -t && systemctl reload $SVC
echo "rolled back \\$(date)" >> "$BK/rollback.log"
RB
chmod 700 "$BK/rollback.sh"
UNIT=server-ops-ssh-rollback-$TS
systemd-run --quiet --unit="$UNIT" --on-active=${ rollbackSec } /bin/bash "$BK/rollback.sh" || { echo "ERR 无法设置回滚定时器"; exit 4; }
echo "BACKUP_DIR=$BK"
echo "ROLLBACK_UNIT=$UNIT"
rollback_now() { systemctl stop "$UNIT.timer" 2>/dev/null; /bin/bash "$BK/rollback.sh"; }
# 注释掉所有已有 Port 行（主配置与 Include 文件）
sed -i -E 's/^[[:space:]]*[Pp]ort[[:space:]]+/#server-ops-disabled Port /' /etc/ssh/sshd_config
for f in /etc/ssh/sshd_config.d/*.conf; do [ -f "$f" ] && [ "$f" != "${ DROPIN }" ] && sed -i -E 's/^[[:space:]]*[Pp]ort[[:space:]]+/#server-ops-disabled Port /' "$f"; done
if grep -Eiq '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\\.d/' /etc/ssh/sshd_config; then
  { echo "# managed by Server Ops Center ${ mode }"; for p in $PORTS; do echo "Port $p"; done; } > ${ DROPIN }
  chmod 644 ${ DROPIN }
else
  tmp=$(mktemp); { echo "# managed by Server Ops Center ${ mode }"; for p in $PORTS; do echo "Port $p"; done; cat /etc/ssh/sshd_config; } > "$tmp"
  cat "$tmp" > /etc/ssh/sshd_config; rm -f "$tmp"
fi
if ! sshd -t 2>&1; then echo "ERR sshd 配置语法检查失败，已回滚"; rollback_now; exit 5; fi
EFF=$(sshd -T 2>/dev/null | awk '/^port /{print $2}' | sort -n | tr '\\n' ' ')
echo "EFFECTIVE_PORTS=$EFF"
for p in $PORTS; do echo " $EFF " | grep -q " $p " || { echo "ERR 有效配置中缺少端口 $p，已回滚"; rollback_now; exit 5; }; done
# 本机防火墙（仅处理 ufw / firewalld；云厂商安全组需人工放行）
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then for p in $PORTS; do ufw allow "$p/tcp" >/dev/null && echo "ufw 已放行 $p"; done; fi
if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then for p in $PORTS; do firewall-cmd --quiet --add-port="$p/tcp" && firewall-cmd --quiet --permanent --add-port="$p/tcp" && echo "firewalld 已放行 $p"; done; fi
pol=$(iptables -S INPUT 2>/dev/null | awk '/^-P INPUT/{print $3}')
[ "$pol" = "DROP" ] && echo "WARN iptables INPUT 默认策略为 DROP，请确认已放行新端口"
systemctl reload "$SVC" || { echo "ERR reload 失败，已回滚"; rollback_now; exit 6; }
for i in 1 2 3 4 5 6 7 8 9 10; do
  ok=1; for p in $PORTS; do ss -ltnH "sport = :$p" | grep -q . || ok=0; done
  [ $ok = 1 ] && break; sleep 1
done
[ $ok = 1 ] || { echo "ERR 新配置未生效监听，已回滚"; rollback_now; exit 6; }
echo "APPLIED_OK"
`

const parseKv = (text) => Object.fromEntries(String(text).split('\n').map(l => l.match(/^([A-Z_]+)=(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]))

// 用新端口建立"真实认证会话"，并要求呈现与原端口相同的已信任主机密钥
async function verifyLoginOnPort(hostId, host, oldPort, newPort) {
  const trusted = getHostKey(host, oldPort)
  if (!trusted || trusted.status !== 'trusted') throw new Error('原端口没有已信任的主机指纹')
  let presented = null
  const { client } = await connectHost(hostId, {
    override: {
      port: newPort,
      hostVerifier: (keyBuf) => { presented = fingerprintOf(keyBuf); return presented === trusted.fingerprint }
    }
  }).catch((err) => {
    if (presented && presented !== trusted.fingerprint) throw new Error(`新端口呈现的主机指纹 ${ presented } 与原端口不一致，已拒绝`)
    throw err
  })
  try {
    const r = await execScript(client, { script: 'echo SERVER_OPS_LOGIN_OK; id -u', timeoutSec: 20 })
    if (!/SERVER_OPS_LOGIN_OK/.test(r.output)) throw new Error('新端口登录后命令执行异常')
    return true
  } finally {
    client.end()
  }
}

export async function sshPortChangeHandler(ctx) {
  const { task, target, params, conn, append, exec, markSubmitted } = ctx
  const newPort = Number(params.NEW_PORT)
  if (params.RECOVERY_CONFIRMED !== '1' || params.SECURITY_GROUP_CONFIRMED !== '1') {
    return { status: 'failed', error: '必须确认恢复通道与安全组放行' }
  }
  const host = conn.authInfo.host
  const oldPort = Number(conn.authInfo.port)
  if (newPort === oldPort) return { status: 'failed', error: '新端口与当前端口相同' }
  const pending = get("SELECT * FROM ssh_port_changes WHERE host_id = ? AND phase = 'dual_active'", target.host_id)
  if (pending) return { status: 'failed', error: `该服务器已有待完成的端口变更（${ pending.old_port } → ${ pending.new_port }），请先完成或撤销` }

  // 预检：当前监听、端口占用、认证设置
  const pre = await exec(`
SVC=ssh; systemctl cat ssh.service >/dev/null 2>&1 || SVC=sshd
echo "SSHD_SERVICE=$SVC"
echo "EFFECTIVE_PORTS=$(sshd -T 2>/dev/null | awk '/^port /{print $2}' | tr '\\n' ' ')"
echo "INCLUDES=$(grep -Ei '^[[:space:]]*Include' /etc/ssh/sshd_config | tr '\\n' ';')"
echo "PASSWORD_AUTH=$(sshd -T 2>/dev/null | awk '/^passwordauthentication/{print $2}')"
echo "PUBKEY_AUTH=$(sshd -T 2>/dev/null | awk '/^pubkeyauthentication/{print $2}')"
if ss -ltnH "sport = :${ newPort }" | grep -q .; then echo "NEW_PORT_IN_USE=1"; ss -ltnpH "sport = :${ newPort }"; else echo "NEW_PORT_IN_USE=0"; fi
command -v systemd-run >/dev/null && echo "SYSTEMD_RUN=1" || echo "SYSTEMD_RUN=0"
`, { timeoutSec: 30 })
  const kv = parseKv(pre.output)
  append(`[检测]\n${ pre.output }\n`)
  if (kv.NEW_PORT_IN_USE === '1') return { status: 'failed', error: `端口 ${ newPort } 已被占用（未修改）` }
  if (kv.SYSTEMD_RUN !== '1') return { status: 'failed', error: '缺少 systemd-run，不具备可靠回滚条件，禁止自动修改' }
  if (!String(kv.EFFECTIVE_PORTS || '').split(/\s+/).includes(String(oldPort))) {
    return { status: 'failed', error: `sshd 有效端口（${ kv.EFFECTIVE_PORTS }）不包含当前连接端口 ${ oldPort }，请人工核实` }
  }

  const rollbackSec = Number(getSetting('sshPort.rollbackSec')) || 300
  append(`[应用] 新旧端口并存：${ oldPort } + ${ newPort }，${ rollbackSec } 秒后自动回滚（验证成功后撤销）\n`)
  markSubmitted()
  const applied = await exec(applyScript([oldPort, newPort], rollbackSec, 'dual'), { timeoutSec: 120 })
  const akv = parseKv(applied.output)
  if (!/APPLIED_OK/.test(applied.output)) {
    return { status: 'failed', exitCode: applied.exitCode, error: '应用新旧端口并存配置失败，已回滚（详见输出）' }
  }
  const changeId = 'P' + crypto.randomBytes(6).toString('hex')
  run(`INSERT INTO ssh_port_changes (id, host_id, task_id, old_port, new_port, phase, backup_dir, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'applying', ?, ?, ?)`, changeId, target.host_id, task.id, oldPort, newPort, akv.BACKUP_DIR || '', Date.now(), Date.now())

  append(`[验证] 从工作台对新端口 ${ newPort } 建立认证会话并校验主机身份……\n`)
  try {
    await verifyLoginOnPort(target.host_id, host, oldPort, newPort)
  } catch (err) {
    append(`新端口验证失败：${ err.message }\n[回滚] 立即恢复原配置\n`)
    const rb = await exec(`systemctl stop ${ akv.ROLLBACK_UNIT }.timer 2>/dev/null; /bin/bash ${ akv.BACKUP_DIR }/rollback.sh; sshd -T | awk '/^port /{print "PORT="$2}'`, { timeoutSec: 60 }).catch(e => ({ output: `回滚命令出错: ${ e.message }` }))
    run("UPDATE ssh_port_changes SET phase = 'rolled_back', message = ?, updated_at = ? WHERE id = ?", err.message, Date.now(), changeId)
    // 验证旧连接
    try {
      const { client } = await connectHost(target.host_id)
      client.end()
      append('旧端口连接验证正常\n')
    } catch (e) {
      append(`警告：旧端口验证失败（${ e.message }）。回滚定时器仍会在 ${ rollbackSec } 秒内恢复配置，请通过控制台核实\n`)
    }
    audit({ actor: task.operator, action: 'ssh_port.rollback', target: target.host_id, result: 'failed', meta: { oldPort, newPort, reason: err.message } })
    return { status: 'failed', error: `新端口未能通过真实登录验证（${ err.message }），已恢复原配置。常见原因：云厂商安全组未放行 ${ newPort }`, verifyStatus: 'failed', verifyOutput: rb.output }
  }

  // 新端口验证通过：撤销回滚（此时新旧端口均可用，属安全状态）
  const cancel = await exec(`systemctl stop ${ akv.ROLLBACK_UNIT }.timer 2>/dev/null; systemctl reset-failed ${ akv.ROLLBACK_UNIT } 2>/dev/null; echo CANCELLED`, { timeoutSec: 30 })
  trustSameKeyOnPort(host, oldPort, newPort, task.operator)
  run("UPDATE ssh_port_changes SET phase = 'dual_active', message = ?, updated_at = ? WHERE id = ?", '新旧端口并存，等待管理员确认关闭旧端口', Date.now(), changeId)
  audit({ actor: task.operator, action: 'ssh_port.dual_active', target: target.host_id, meta: { oldPort, newPort } })
  append(`新端口登录验证通过，回滚已撤销（${ cancel.output.trim() }）。\n当前新旧端口同时可用。请在「服务器详情 → SSH 端口变更」中确认关闭旧端口 ${ oldPort }。\n`)
  return { status: 'success', exitCode: 0, verifyStatus: 'passed', verifyOutput: `新端口 ${ newPort } 登录验证通过；待关闭旧端口 ${ oldPort }`, remoteId: changeId }
}

// 阶段二：管理员确认后关闭旧端口
export async function closeOldPort(changeId, actor) {
  const ch = get('SELECT * FROM ssh_port_changes WHERE id = ?', changeId)
  if (!ch) throw new Error('变更记录不存在')
  if (ch.phase !== 'dual_active') throw new Error(`当前状态 ${ ch.phase } 不能关闭旧端口`)
  const host = await hostListDB.findOneAsync({ _id: ch.host_id })
  if (!host) throw new Error('服务器不存在')
  const rollbackSec = Number(getSetting('sshPort.rollbackSec')) || 300
  let log = ''
  // 通过新端口操作
  const { client } = await connectHost(ch.host_id, { override: { port: ch.new_port, hostVerifier: undefined } })
  let akv
  try {
    const r = await execScript(client, { script: applyScript([ch.new_port], rollbackSec, 'final'), timeoutSec: 120 })
    log += r.output
    akv = parseKv(r.output)
    if (!/APPLIED_OK/.test(r.output)) {
      run("UPDATE ssh_port_changes SET message = ?, updated_at = ? WHERE id = ?", '关闭旧端口失败，已回滚为新旧并存', Date.now(), changeId)
      throw new Error('关闭旧端口失败，已回滚为新旧端口并存：' + (r.output.match(/ERR .*/)?.[0] || ''))
    }
  } finally {
    client.end()
  }
  // 再次以新连接验证
  try {
    await verifyLoginOnPort(ch.host_id, host.host, ch.new_port, ch.new_port)
  } catch (err) {
    // 回滚定时器会自动恢复为新旧端口并存；这里尽量立即回滚
    try {
      const { client: c2 } = await connectHost(ch.host_id, { override: { port: ch.new_port } })
      await execScript(c2, { script: `systemctl stop ${ akv.ROLLBACK_UNIT }.timer; /bin/bash ${ akv.BACKUP_DIR }/rollback.sh`, timeoutSec: 60 })
      c2.end()
    } catch { /* 定时器兜底 */ }
    run("UPDATE ssh_port_changes SET message = ?, updated_at = ? WHERE id = ?", `关闭旧端口后验证失败：${ err.message }；已回滚/将在 ${ rollbackSec } 秒内自动回滚`, Date.now(), changeId)
    throw new Error(`关闭旧端口后验证失败（${ err.message }），已回滚为新旧端口并存`)
  }
  // 撤销回滚
  const { client: c3 } = await connectHost(ch.host_id, { override: { port: ch.new_port } })
  try {
    await execScript(c3, { script: `systemctl stop ${ akv.ROLLBACK_UNIT }.timer 2>/dev/null; echo ok`, timeoutSec: 30 })
  } finally {
    c3.end()
  }
  // 仅在确认成功后更新本地主连接端口
  await hostListDB.updateAsync({ _id: ch.host_id }, { $set: { port: ch.new_port } })
  run("UPDATE ssh_port_changes SET phase = 'completed', message = ?, updated_at = ? WHERE id = ?", `已关闭旧端口 ${ ch.old_port }，主连接端口已更新为 ${ ch.new_port }`, Date.now(), changeId)
  audit({ actor, action: 'ssh_port.completed', target: ch.host_id, meta: { oldPort: ch.old_port, newPort: ch.new_port } })
  return { ok: true, log }
}

// 放弃变更：恢复为仅旧端口
export async function abandonPortChange(changeId, actor) {
  const ch = get('SELECT * FROM ssh_port_changes WHERE id = ?', changeId)
  if (!ch || ch.phase !== 'dual_active') throw new Error('只有"新旧并存"状态可以撤销')
  const rollbackSec = Number(getSetting('sshPort.rollbackSec')) || 300
  const { client } = await connectHost(ch.host_id)
  try {
    const r = await execScript(client, { script: applyScript([ch.old_port], rollbackSec, 'revert'), timeoutSec: 120 })
    const akv = parseKv(r.output)
    if (!/APPLIED_OK/.test(r.output)) throw new Error('恢复失败：' + (r.output.match(/ERR .*/)?.[0] || ''))
    client.end()
    const { client: c2 } = await connectHost(ch.host_id)
    await execScript(c2, { script: `systemctl stop ${ akv.ROLLBACK_UNIT }.timer 2>/dev/null; echo ok`, timeoutSec: 30 })
    c2.end()
  } finally {
    try { client.end() } catch { /* ignore */ }
  }
  run("UPDATE ssh_port_changes SET phase = 'rolled_back', message = '管理员撤销，已恢复为仅旧端口', updated_at = ? WHERE id = ?", Date.now(), changeId)
  audit({ actor, action: 'ssh_port.abandon', target: ch.host_id, meta: { oldPort: ch.old_port, newPort: ch.new_port } })
}
