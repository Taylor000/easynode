// V1 内置快捷操作（文档 §6.3）。适用系统：Debian 11/12、Ubuntu 20.04/22.04/24.04（amd64/arm64）
// 前置检测约定：exit 0 = 继续；exit 10 = 已满足（跳过）；其它 = 前置条件不满足（失败，不执行）
// 后置验证：exit 0 = 验证通过

const OS = ['debian', 'ubuntu']
const ARCH = ['amd64', 'arm64']

const requireAptOs = `
. /etc/os-release 2>/dev/null
case "$ID" in debian|ubuntu) ;; *) echo "不支持的系统: $ID"; exit 3;; esac
command -v apt-get >/dev/null || { echo "缺少 apt-get"; exit 3; }
[ "$(id -u)" = "0" ] || { echo "需要 root 权限（当前 UID $(id -u)）"; exit 3; }
apt_update() {
  # 与本次安装无关的软件源失效（如已归档的 bullseye-backports）不应阻断安装；真正缺包会在 install 阶段失败
  if ! apt_out=$(apt-get update -qq 2>&1); then
    echo "$apt_out" | tail -8
    echo "[警告] apt-get update 存在失效的软件源，继续尝试安装；建议之后检查 /etc/apt/sources.list"
  fi
}
`

const checkDiskMiB = (min) => `
avail=$(df -Pm / | awk 'NR==2{print $4}')
[ "\${avail:-0}" -ge ${ min } ] || { echo "根分区可用空间不足 ${ min } MiB（当前 \${avail} MiB）"; exit 4; }
`

export const BUILTIN_TEMPLATES = [
  // ---------------- 环境检测 ----------------
  {
    id: 'env.sysinfo', name: '系统信息检测', category: '环境检测', sort: 10, risk: 'low', kind: 'script',
    description: '系统版本、内核、架构、CPU、内存、磁盘、当前用户权限（只读）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: `
. /etc/os-release 2>/dev/null
echo "系统: \${PRETTY_NAME:-unknown}"
echo "内核: $(uname -r)"
echo "架构: $(uname -m)"
echo "CPU: $(nproc) 核 $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | sed 's/^ //')"
free -m | awk 'NR==2{printf "内存: 总 %s MiB / 已用 %s MiB / 可用 %s MiB\\n",$2,$3,$7} NR==3{printf "Swap: 总 %s MiB / 已用 %s MiB\\n",$2,$3}'
df -hP -x tmpfs -x devtmpfs -x overlay 2>/dev/null | awk 'NR==1||/^\\//'
echo "当前用户: $(id -un) (UID $(id -u))"
echo "运行时间: $(uptime -p 2>/dev/null || uptime)"
echo "时区: $(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone 2>/dev/null)"
`
  },
  {
    id: 'env.stack', name: '宝塔 / Docker / Compose 检测', category: '环境检测', sort: 20, risk: 'low', kind: 'script',
    description: '检测宝塔面板运行状态、Docker 引擎与 Compose 插件版本（只读）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: `
if [ -x /usr/bin/bt ] || [ -d /www/server/panel ]; then
  echo "宝塔面板: 已安装"
  if pgrep -f 'BT-Panel' >/dev/null 2>&1 || pgrep -f 'runserver' >/dev/null 2>&1 || systemctl is-active --quiet bt 2>/dev/null; then echo "  状态: 运行中"; else echo "  状态: 未运行"; fi
  [ -f /www/server/panel/class/common.py ] && grep -m1 -o "g.version = '[0-9.]*'" /www/server/panel/class/common.py | sed "s/g.version = /  版本: /"
else
  echo "宝塔面板: 未安装"
fi
if command -v docker >/dev/null 2>&1; then
  echo "Docker: $(docker --version 2>/dev/null)"
  systemctl is-active --quiet docker && echo "  服务: 运行中" || echo "  服务: 未运行"
else
  echo "Docker: 未安装"
fi
if docker compose version >/dev/null 2>&1; then echo "Compose 插件: $(docker compose version --short 2>/dev/null)"; else echo "Compose 插件: 未安装"; fi
command -v docker-compose >/dev/null 2>&1 && echo "独立 docker-compose: $(docker-compose version --short 2>/dev/null)"
true
`
  },
  // ---------------- 环境部署 ----------------
  {
    id: 'deploy.docker', name: '安装 Docker 引擎', category: '环境部署', sort: 30, risk: 'medium', kind: 'script',
    description: '使用 Docker 官方 APT 仓库（download.docker.com，GPG 签名校验）安装 docker-ce；已安装则跳过',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 1800, max_concurrency: 3, params: [],
    precheck: requireAptOs + checkDiskMiB(2048) + `
if command -v docker >/dev/null 2>&1; then echo "已安装: $(docker --version)"; exit 10; fi
curl -fsS -o /dev/null --max-time 15 https://download.docker.com/linux/ || { echo "无法访问 download.docker.com"; exit 5; }
echo "未安装 Docker，可以安装"
`,
    script: requireAptOs + `
set -e
apt_update
apt-get install -y -qq ca-certificates curl gnupg >/dev/null
install -m 0755 -d /etc/apt/keyrings
curl -fsSL "https://download.docker.com/linux/$ID/gpg" -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
# 校验 Docker 官方 GPG 指纹
fp=$(gpg --show-keys --with-colons /etc/apt/keyrings/docker.asc 2>/dev/null | awk -F: '/^fpr/{print $10; exit}')
[ "$fp" = "9DC858229FC7DD38854AE2D88D81803C0EBFCD88" ] || { echo "Docker GPG 指纹不符: $fp"; exit 6; }
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
apt_update
apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker
docker --version
`,
    postcheck: `
docker --version && systemctl is-active --quiet docker && docker info >/dev/null 2>&1 && echo "Docker 运行正常"
`
  },
  {
    id: 'deploy.compose', name: '安装 Docker Compose 插件', category: '环境部署', sort: 40, risk: 'medium', kind: 'script',
    description: '优先检测 docker compose 插件；已可用直接跳过；否则从 Docker 官方 APT 仓库安装 docker-compose-plugin',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 900, max_concurrency: 3, params: [],
    precheck: requireAptOs + `
if docker compose version >/dev/null 2>&1; then echo "已可用: $(docker compose version)"; exit 10; fi
command -v docker >/dev/null 2>&1 || { echo "未安装 Docker，请先执行「安装 Docker 引擎」"; exit 7; }
[ -f /etc/apt/sources.list.d/docker.list ] || { echo "未配置 Docker 官方仓库，请先执行「安装 Docker 引擎」"; exit 7; }
echo "可以安装"
`,
    script: requireAptOs + `
set -e
apt_update
apt-get install -y -qq docker-compose-plugin
docker compose version
`,
    postcheck: 'docker compose version'
  },
  {
    id: 'deploy.baota', name: '安装宝塔面板', category: '环境部署', sort: 50, risk: 'medium', kind: 'script',
    description: '从宝塔官方下载安装脚本并执行；会记录脚本 SHA256，填写「期望 SHA256」时强制校验；已安装则跳过。安装后请到宝塔查看面板地址与账号（输出中会自动脱敏）',
    os: OS, arch: ['amd64', 'arm64'], allow_batch: 0, timeout_sec: 3600, max_concurrency: 1,
    params: [
      { name: 'SCRIPT_URL', label: '安装脚本地址', type: 'select', required: true, default: 'https://download.bt.cn/install/install_panel.sh', options: ['https://download.bt.cn/install/install_panel.sh'] },
      { name: 'EXPECTED_SHA256', label: '期望 SHA256（可选，强制校验）', type: 'text', required: false, default: '', pattern: '^([a-f0-9]{64})?$' }
    ],
    precheck: requireAptOs + checkDiskMiB(5120) + `
if [ -x /usr/bin/bt ] || [ -f /www/server/panel/BT-Panel ] || [ -d /www/server/panel/class ]; then echo "宝塔已安装"; exit 10; fi
mem=$(free -m | awk 'NR==2{print $2}'); swap=$(free -m | awk 'NR==3{print $2}')
[ "$mem" -ge 512 ] || { echo "内存不足 512 MiB"; exit 4; }
[ $((mem+swap)) -ge 1024 ] || echo "提示: 内存+Swap 少于 1 GiB，安装过程可能较慢"
curl -fsS -o /dev/null --max-time 20 "$P_SCRIPT_URL" || { echo "无法下载安装脚本: $P_SCRIPT_URL"; exit 5; }
echo "未安装，可以安装"
`,
    script: requireAptOs + `
set -e
cd /tmp
curl -fsSL --max-time 120 -o bt_install_panel.sh "$P_SCRIPT_URL"
sum=$(sha256sum bt_install_panel.sh | awk '{print $1}')
echo "安装脚本 SHA256: $sum"
if [ -n "$P_EXPECTED_SHA256" ] && [ "$sum" != "$P_EXPECTED_SHA256" ]; then echo "SHA256 校验失败，已中止"; exit 6; fi
set +e
yes y | bash bt_install_panel.sh ed8484bec
rc=$?
rm -f bt_install_panel.sh
# 宝塔安装器会启用 ufw/firewalld，但只按 sshd_config 主文件里的 Port 放行（找不到时只放行 22），
# 自定义端口写在 sshd_config.d 时会把 SSH 锁死。这里按 sshd 实际生效端口补放行（已建立的连接不受防火墙启用影响）。
SSH_PORTS=$(sshd -T 2>/dev/null | awk '/^port /{print $2}' | sort -un)
[ -n "$SSH_PORTS" ] || SSH_PORTS=$(ss -ltnpH 2>/dev/null | awk '/sshd/{n=split($4,a,":"); print a[n]}' | sort -un)
for p in $SSH_PORTS; do
  if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then ufw allow "$p/tcp" >/dev/null && echo "ufw 已放行 SSH 端口 $p"; fi
  if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --quiet --permanent --add-port="$p/tcp"; firewall-cmd --quiet --add-port="$p/tcp" && echo "firewalld 已放行 SSH 端口 $p"; fi
done
# 宝塔安装日志含面板地址/账号/初始密码，收紧为仅 root 可读
[ -f /tmp/btpanel-install.log ] && chmod 600 /tmp/btpanel-install.log
exit $rc
`,
    postcheck: `
[ -d /www/server/panel/class ] || { echo "未发现宝塔目录"; exit 1; }
for i in $(seq 1 10); do
  if pgrep -f 'BT-Panel' >/dev/null; then
    port=$(cat /www/server/panel/data/port.pl 2>/dev/null)
    echo "宝塔面板运行中（端口 \${port:-未知}）"
    if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
      for p in $(sshd -T 2>/dev/null | awk '/^port /{print $2}'); do ufw status | grep -Eq "^$p(/tcp)?[[:space:]]+ALLOW" && echo "ufw 已放行 SSH 端口 $p" || { echo "警告：ufw 未放行 SSH 端口 $p，新连接将被拒绝"; exit 1; }; done
    fi
    echo "面板地址、账号与初始密码请登录服务器执行 bt default 查看（本系统不读取、不保存）；请同时在云厂商安全组放行该端口"
    exit 0
  fi
  sleep 3
done
echo "宝塔进程未运行"; exit 1
`
  },
  // ---------------- Komari ----------------
  {
    id: 'komari.agent.install', name: '安装 Komari Agent 并纳管', category: 'Komari', sort: 60, risk: 'medium', kind: 'handler', handler: 'komari_agent_install',
    description: '在 Komari 创建节点（或使用已有节点）、上传固定版本 Agent 并校验 SHA256、以 --disable-auto-update --disable-web-ssh 运行；Token 写入 600 权限的 EnvironmentFile。已安装则跳过，不覆盖、不升级',
    os: OS, arch: ARCH, allow_batch: 0, timeout_sec: 900, max_concurrency: 1,
    params: [
      { name: 'NODE_NAME', label: 'Komari 节点名称（留空用服务器名）', type: 'text', required: false, default: '', pattern: '^[^\\n\\r]{0,64}$' },
      { name: 'NODE_GROUP', label: 'Komari 分组（须已存在，可留空）', type: 'text', required: false, default: '', pattern: '^[^\\n\\r]{0,64}$' }
    ],
    precheck: `
[ "$(id -u)" = "0" ] || { echo "需要 root"; exit 3; }
if [ -x /opt/komari/agent ] || systemctl list-unit-files 2>/dev/null | grep -q '^komari-agent'; then
  echo "已安装 Komari Agent："; systemctl is-active komari-agent 2>/dev/null; exit 10
fi
command -v systemctl >/dev/null || { echo "需要 systemd"; exit 3; }
echo "未安装，可以安装"
`
  },
  {
    id: 'komari.agent.status', name: '查看 Komari Agent 状态', category: 'Komari', sort: 70, risk: 'low', kind: 'script',
    description: '服务状态、安装路径、启动参数（Token 自动脱敏）、最近日志',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: `
unit=$(systemctl list-unit-files 2>/dev/null | awk '/^komari-agent/{print $1; exit}')
[ -n "$unit" ] || { echo "未发现 komari-agent 服务"; exit 0; }
echo "服务: $unit  状态: $(systemctl is-active "$unit")"
systemctl show "$unit" -p ExecStart --value | sed -E 's/(-t|--token)[ =][^ ;]+/\\1 [已脱敏]/g' | head -3
journalctl -u "$unit" -n 20 --no-pager 2>/dev/null | sed -E 's/(token=|-t )[^ ]+/\\1[已脱敏]/g'
`
  },
  {
    id: 'komari.agent.restart', name: '重启 Komari Agent', category: 'Komari', sort: 80, risk: 'medium', kind: 'script',
    description: '按实际服务名重启 Agent 并确认运行',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 120, max_concurrency: 3, params: [],
    precheck: `systemctl list-unit-files 2>/dev/null | grep -q '^komari-agent' || { echo "未安装 komari-agent"; exit 7; }`,
    script: 'systemctl restart komari-agent && sleep 3 && systemctl is-active komari-agent',
    postcheck: 'systemctl is-active --quiet komari-agent && echo "运行中"'
  },
  // ---------------- SSH ----------------
  {
    id: 'ssh.port', name: '修改 SSH 端口', category: 'SSH', sort: 90, risk: 'high', kind: 'handler', handler: 'ssh_port_change',
    description: '受控处理器：新旧端口并存 → 限时自动回滚 → 实际登录新端口验证 → 管理员确认后关闭旧端口（文档 §8.1）',
    os: OS, arch: ARCH, allow_batch: 0, timeout_sec: 900, max_concurrency: 1,
    params: [
      { name: 'NEW_PORT', label: '新端口', type: 'int', required: true, min: 1024, max: 65535 },
      { name: 'RECOVERY_CONFIRMED', label: '我已确认可通过云厂商控制台 / VNC 恢复', type: 'bool', required: true, default: false },
      { name: 'SECURITY_GROUP_CONFIRMED', label: '我已在云厂商安全组放行新端口', type: 'bool', required: true, default: false }
    ]
  },
  {
    id: 'ssh.rootpass', name: '修改 root 密码', category: 'SSH', sort: 100, risk: 'high', kind: 'handler', handler: 'root_password_change',
    description: '受控处理器：密码只经 SSH 安全通道（stdin → chpasswd）传输，不进入命令行与日志；最少 8 位',
    os: OS, arch: ARCH, allow_batch: 0, timeout_sec: 120, max_concurrency: 1,
    params: [
      { name: 'NEW_PASSWORD', label: '新密码（至少 8 位，可点击「生成」随机生成）', type: 'secret', required: true, minLength: 8 }
    ]
  },
  {
    id: 'ssh.addkey', name: '添加管理公钥', category: 'SSH', sort: 110, risk: 'medium', kind: 'script',
    description: '向 root 的 authorized_keys 追加公钥：校验格式、避免重复、保留已有公钥',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 3,
    params: [
      { name: 'PUBKEY', label: 'OpenSSH 公钥', type: 'text', required: true, pattern: '^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\\.com) [A-Za-z0-9+/=]{40,}( [^\\n\\r]{0,200})?$' }
    ],
    precheck: `
echo "$P_PUBKEY" > /tmp/.ops_pk.$$; ssh-keygen -l -f /tmp/.ops_pk.$$ >/dev/null 2>&1; rc=$?; rm -f /tmp/.ops_pk.$$
[ $rc -eq 0 ] || { echo "公钥格式无效"; exit 8; }
key=$(echo "$P_PUBKEY" | awk '{print $2}')
if [ -f /root/.ssh/authorized_keys ] && grep -qF "$key" /root/.ssh/authorized_keys; then echo "公钥已存在"; exit 10; fi
echo "可以添加"
`,
    script: `
set -e
install -d -m 700 /root/.ssh
touch /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys
key=$(echo "$P_PUBKEY" | awk '{print $2}')
grep -qF "$key" /root/.ssh/authorized_keys || printf '%s\\n' "$P_PUBKEY" >> /root/.ssh/authorized_keys
echo "已添加。当前公钥数: $(grep -c . /root/.ssh/authorized_keys)"
pk=$(sshd -T 2>/dev/null | awk '/^pubkeyauthentication/{print $2}')
[ "$pk" = "yes" ] || echo "注意: sshd 当前 PubkeyAuthentication=$pk，公钥登录未启用（本操作不修改 sshd 配置）"
`,
    postcheck: 'key=$(echo "$P_PUBKEY" | awk \'{print $2}\'); grep -qF "$key" /root/.ssh/authorized_keys && echo "已验证存在"'
  },
  // ---------------- 系统 ----------------
  {
    id: 'sys.update', name: '软件包更新', category: '系统', sort: 120, risk: 'medium', kind: 'script',
    description: 'apt-get update && apt-get upgrade（不执行 dist-upgrade / 发行版升级）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 1800, max_concurrency: 3, params: [],
    precheck: requireAptOs + checkDiskMiB(500) + `
if fuser /var/lib/dpkg/lock-frontend >/dev/null 2>&1; then echo "dpkg 正被占用"; exit 9; fi
echo ok`,
    script: requireAptOs + `
set -e
apt_update
apt-get -y -o Dpkg::Options::="--force-confdef" -o Dpkg::Options::="--force-confold" upgrade
[ -f /var/run/reboot-required ] && echo "提示: 系统提示需要重启" || true
`,
    postcheck: 'dpkg --audit >/dev/null 2>&1 && echo "dpkg 状态正常"'
  },
  {
    id: 'sys.timezone', name: '设置时区', category: '系统', sort: 130, risk: 'medium', kind: 'script',
    description: '使用 timedatectl 设置时区',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 5,
    params: [
      { name: 'TZ', label: '时区', type: 'select', required: true, default: 'Asia/Shanghai', options: ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Tokyo', 'Asia/Singapore', 'UTC', 'America/Los_Angeles', 'America/New_York', 'Europe/London', 'Europe/Berlin'] }
    ],
    precheck: `cur=$(timedatectl show -p Timezone --value 2>/dev/null); [ "$cur" = "$P_TZ" ] && { echo "已是 $cur"; exit 10; }; echo "当前 $cur"`,
    script: 'timedatectl set-timezone "$P_TZ" && timedatectl | grep "Time zone"',
    postcheck: '[ "$(timedatectl show -p Timezone --value)" = "$P_TZ" ] && echo "已验证"'
  },
  {
    id: 'sys.reboot', name: '重启服务器', category: '系统', sort: 140, risk: 'high', kind: 'script',
    description: '1 分钟后重启（shutdown -r +1），期间可登录执行 shutdown -c 取消',
    os: OS, arch: ARCH, allow_batch: 0, timeout_sec: 60, max_concurrency: 1, params: [],
    script: 'shutdown -r +1 "Server Ops Center 计划重启" && echo "已计划 1 分钟后重启"'
  },
  // ---------------- Docker ----------------
  {
    id: 'docker.ps', name: '查看容器', category: 'Docker', sort: 150, risk: 'low', kind: 'script',
    description: 'docker ps -a 列出全部容器（只读）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: 'command -v docker >/dev/null || { echo "未安装 Docker"; exit 0; }; docker ps -a --format "table {{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}"'
  },
  {
    id: 'docker.container', name: '启动 / 停止 / 重启容器', category: 'Docker', sort: 160, risk: 'medium', kind: 'script',
    description: '对指定名称的容器执行操作，执行前展示其当前状态',
    os: OS, arch: ARCH, allow_batch: 0, timeout_sec: 180, max_concurrency: 1,
    params: [
      { name: 'CONTAINER', label: '容器名称', type: 'text', required: true, pattern: '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$' },
      { name: 'ACTION', label: '操作', type: 'select', required: true, default: 'restart', options: ['start', 'stop', 'restart'] }
    ],
    precheck: 'docker inspect -f "当前状态: {{.State.Status}}  镜像: {{.Config.Image}}" "$P_CONTAINER" || { echo "容器不存在"; exit 7; }',
    script: 'docker "$P_ACTION" "$P_CONTAINER" && docker inspect -f "执行后状态: {{.State.Status}}" "$P_CONTAINER"',
    postcheck: 's=$(docker inspect -f "{{.State.Status}}" "$P_CONTAINER"); case "$P_ACTION" in stop) [ "$s" = "exited" ];; *) [ "$s" = "running" ];; esac && echo "状态 $s 符合预期"'
  },
  // ---------------- 网络 ----------------
  {
    id: 'net.ports', name: '查看监听端口', category: '网络', sort: 170, risk: 'low', kind: 'script',
    description: 'ss -ltnup（只读）', os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: 'ss -ltnup 2>/dev/null || netstat -ltnup'
  },
  {
    id: 'net.check', name: '网络连通性检测', category: '网络', sort: 180, risk: 'low', kind: 'script',
    description: 'DNS 解析、TCP 端口连通、HTTPS 访问（只读）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 90, max_concurrency: 10,
    params: [
      { name: 'TARGET', label: '目标主机', type: 'text', required: true, default: 'www.cloudflare.com', pattern: '^[A-Za-z0-9.:-]{1,253}$' },
      { name: 'PORT', label: '端口', type: 'int', required: true, default: 443, min: 1, max: 65535 }
    ],
    script: `
echo "DNS: $(getent hosts "$P_TARGET" | head -3 | tr '\\n' ' ')"
if timeout 5 bash -c "echo > /dev/tcp/$P_TARGET/$P_PORT" 2>/dev/null; then echo "TCP $P_TARGET:$P_PORT 可达"; else echo "TCP $P_TARGET:$P_PORT 不可达"; fi
command -v curl >/dev/null && curl -s -o /dev/null -w "HTTPS: %{http_code} 耗时 %{time_total}s\\n" --max-time 10 "https://$P_TARGET/" || true
`
  },
  // ---------------- 磁盘 ----------------
  {
    id: 'disk.usage', name: '磁盘使用情况', category: '磁盘', sort: 190, risk: 'low', kind: 'script',
    description: 'df 与 inode 使用（只读）', os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 60, max_concurrency: 10, params: [],
    script: 'df -hP -x tmpfs -x devtmpfs -x overlay; echo; df -iP -x tmpfs -x devtmpfs -x overlay'
  },
  {
    id: 'disk.dir', name: '指定目录占用', category: '磁盘', sort: 200, risk: 'low', kind: 'script',
    description: '统计目录下 3 层以内的占用，最长 60 秒，排除 /proc /sys /dev /run（只读）',
    os: OS, arch: ARCH, allow_batch: 1, timeout_sec: 90, max_concurrency: 5,
    params: [
      { name: 'DIR', label: '目录', type: 'text', required: true, default: '/', pattern: '^/[A-Za-z0-9._/@+-]{0,255}$' },
      { name: 'TOP', label: '显示前 N 项', type: 'int', required: true, default: 20, min: 1, max: 100 }
    ],
    script: `
[ -d "$P_DIR" ] || { echo "目录不存在"; exit 1; }
timeout 60 du -xh --max-depth=3 --exclude=/proc --exclude=/sys --exclude=/dev --exclude=/run "$P_DIR" 2>/dev/null | sort -rh | head -n "$P_TOP"
[ \${PIPESTATUS[0]} -eq 124 ] && echo "（扫描超过 60 秒已停止，结果不完整）"
true
`
  }
]
