// 受控处理器：安装用户自维护的 Komari Agent（文档 §7.2）
// - 二进制来自工作台本地固定版本产物（artifacts），上传后校验 SHA256，不从公网下载
// - 固定参数 --disable-auto-update --disable-web-ssh；Token 写入 /etc/komari/agent.env（600）
// - 失败只清理本次创建的临时文件与本次新建且从未上线的 Komari 节点
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import * as komari from '../komari.js'
import { audit } from '../audit.js'

const ARTIFACTS_DIR = process.env.ARTIFACTS_DIR || '/artifacts'
const AGENT_VERSION = process.env.KOMARI_AGENT_VERSION || '1.1.93'
const AGENT_ENDPOINT = process.env.KOMARI_AGENT_ENDPOINT || process.env.KOMARI_BASE_URL || ''

export function agentArtifact(arch) {
  const dir = path.join(ARTIFACTS_DIR, 'komari-agent', AGENT_VERSION)
  const file = path.join(dir, `komari-agent-linux-${ arch }`)
  const sums = path.join(dir, 'SHA256SUMS')
  if (!fs.existsSync(file) || !fs.existsSync(sums)) throw new Error(`缺少 Agent 产物：${ file }`)
  const expected = fs.readFileSync(sums, 'utf8').split('\n').map(l => l.trim().split(/\s+/)).find(([, n]) => n && n.replace(/^\*/, '') === path.basename(file))?.[0]
  if (!/^[a-f0-9]{64}$/.test(expected || '')) throw new Error('SHA256SUMS 中没有该产物的校验值')
  const actual = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  if (actual !== expected) throw new Error('本地 Agent 产物 SHA256 与 SHA256SUMS 不一致，拒绝使用')
  return { file, sha256: expected, version: AGENT_VERSION }
}

const sftpPut = (client, local, remote) => new Promise((resolve, reject) => {
  client.sftp((err, sftp) => {
    if (err) return reject(err)
    sftp.fastPut(local, remote, { mode: 0o600 }, (e) => { sftp.end(); e ? reject(e) : resolve() })
  })
})

const sleep = (ms) => new Promise(r => setTimeout(r, ms))

export async function komariAgentInstallHandler(ctx) {
  const { task, target, params, conn, append, exec, markSubmitted } = ctx
  const cfg = komari.getPublicConfig()
  if (!cfg.configured) return { status: 'failed', error: 'Komari 未配置' }
  if (!AGENT_ENDPOINT) return { status: 'failed', error: '未配置 Agent 上报地址（KOMARI_AGENT_ENDPOINT）' }
  const archOut = await exec('dpkg --print-architecture 2>/dev/null || uname -m', { timeoutSec: 20 })
  const arch = ({ x86_64: 'amd64', aarch64: 'arm64' })[archOut.output.trim()] || archOut.output.trim()
  let artifact
  try { artifact = agentArtifact(arch) } catch (err) { return { status: 'failed', error: err.message } }
  append(`[产物] Komari Agent ${ artifact.version } linux-${ arch }  SHA256 ${ artifact.sha256 }\n`)

  const hostName = conn.hostInfo.name || conn.authInfo.host
  const nodeName = (params.NODE_NAME || hostName).slice(0, 64)
  let created = null
  let token
  let tmp = ''
  let installedByUs = false
  try {
    markSubmitted()
    created = await komari.createNode({ name: nodeName, group: params.NODE_GROUP || '' })
    token = created.token || await komari.getInstallToken(created.uuid)
    append(`[Komari] 已创建节点 ${ nodeName }  UUID ${ created.uuid }\n`)

    tmp = `/tmp/.server-ops-agent-${ crypto.randomBytes(6).toString('hex') }`
    await sftpPut(conn.client, artifact.file, tmp)
    const install = await exec(`
set -e
tmp=${ tmp }
trap 'rm -f "$tmp"' EXIT
sum=$(sha256sum "$tmp" | awk '{print $1}')
[ "$sum" = "${ artifact.sha256 }" ] || { echo "ERR 远端 SHA256 校验失败: $sum"; exit 6; }
echo "远端 SHA256 校验通过"
[ -e /opt/komari/agent ] && { echo "ERR /opt/komari/agent 已存在，拒绝覆盖"; exit 7; }
install -d -m 755 /opt/komari
install -m 755 "$tmp" /opt/komari/agent
install -d -m 700 /etc/komari
umask 077
printf 'AGENT_TOKEN=%s\\n' "$(secret TOKEN)" > /etc/komari/agent.env
chmod 600 /etc/komari/agent.env
cat > /etc/systemd/system/komari-agent.service <<'UNIT'
[Unit]
Description=Komari Agent Service (managed by Server Ops Center)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=/etc/komari/agent.env
ExecStart=/opt/komari/agent -e ${ AGENT_ENDPOINT } --disable-auto-update --disable-web-ssh
WorkingDirectory=/opt/komari
Restart=always
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now komari-agent
sleep 3
systemctl is-active komari-agent
`, { secrets: { TOKEN: token }, timeoutSec: 180 })
    append(install.output + '\n')
    if (install.exitCode !== 0) throw new Error('远端安装步骤失败')
    installedByUs = true

    // 验证节点上线
    append('[验证] 等待 Komari 收到上报……\n')
    let online = false
    for (let i = 0; i < 12 && !online; i++) {
      await sleep(5000)
      const st = await komari.getLatestStatus().catch(() => ({}))
      const rec = st[created.uuid]
      if (rec && rec.time && Date.now() - Date.parse(rec.time) < 120000) online = true
    }
    if (!online) {
      append('节点 60 秒内未上线\n')
      const svc = await exec('systemctl is-active komari-agent; journalctl -u komari-agent -n 20 --no-pager', { timeoutSec: 20 })
      append(svc.output)
      throw new Error('Agent 已安装但 60 秒内未在 Komari 上线')
    }
    await komari.syncNow(task.operator)
    komari.bindHost(target.host_id, created.uuid, task.operator)
    audit({ actor: task.operator, action: 'komari.agent_install', target: target.host_id, meta: { uuid: created.uuid, version: artifact.version } })
    return { status: 'success', exitCode: 0, verifyStatus: 'passed', verifyOutput: `节点 ${ created.uuid } 已上线并绑定`, remoteId: created.uuid }
  } catch (err) {
    // 清理：只清理本次创建的资源
    let cleanup = ''
    if (created?.uuid) {
      const st = await komari.getLatestStatus().catch(() => ({}))
      if (!st[created.uuid]) {
        await komari.removeNode(created.uuid).then(() => { cleanup += `已删除本次新建且未上线的节点 ${ created.uuid }；` }).catch(e => { cleanup += `删除节点失败：${ e.message }；` })
      } else {
        cleanup += `节点 ${ created.uuid } 曾上报数据，未删除；`
      }
    }
    if (tmp) await exec(`rm -f ${ tmp }`, { timeoutSec: 20 }).catch(() => {})
    if (installedByUs) {
      // 前置检测已确认安装前不存在 Agent，以下文件均为本次创建
      await exec('systemctl disable --now komari-agent 2>/dev/null; rm -f /etc/systemd/system/komari-agent.service /etc/komari/agent.env /opt/komari/agent; rmdir /etc/komari /opt/komari 2>/dev/null; systemctl daemon-reload', { timeoutSec: 60 })
        .then(() => { cleanup += '已移除本次安装的 Agent 文件；' }).catch(() => { cleanup += '移除本次安装的 Agent 文件失败，请人工处理；' })
    }
    append(`[失败] ${ err.message }\n[清理] ${ cleanup || '无' }\n`)
    return { status: 'failed', error: `${ err.message }。${ cleanup }` }
  } finally {
    token = null
  }
}
