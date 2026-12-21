import { sensitive } from '../middlewares/sensitive.js'
import { getSSHList, addSSH, updateSSH, removeSSH, getCommand, decryptPrivateKey } from '../controller/ssh.js'
import { getSftpFavorites, addSftpFavorite, removeSftpFavorite } from '../controller/sftp.js'
import { addHost, updateHost, batchUpdateHost, removeHost, importHost, updateLastConnectTime } from '../controller/host.js'
import { getProfile, login, getpublicKey, updatePwd, getEasynodeVersion, getMFA2Status, getMFA2Code, enableMFA2, disableMFA2 } from '../controller/user.js'
import { getNotifyConfig, updateNotifyConfig, getNotifyList, updateNotifyList } from '../controller/notify.js'
import { addGroupList, updateGroupList, removeGroup } from '../controller/group.js'
import { getLocalScriptList, addScript, updateScriptList, removeScript, batchRemoveScript, importScript } from '../controller/scripts.js'
import { addScriptGroup, removeScriptGroup, updateScriptGroup } from '../controller/script-group.js'
import { getHostCatalog, getScriptCatalog, putHostOrder, putScriptOrder } from '../controller/catalog.js'
import { getLog, revokeAllLoginSessions, revokeLoginSid } from '../controller/sessionLog.js'
import { getIpAccessRules, rejectLegacyIpAccessApi, saveIpAccessRules } from '../controller/ipAccess.js'
import { getProxyList, addProxy, updateProxy, removeProxy } from '../controller/proxy.js'
import { getServerListConfig, saveServerListConfig } from '../controller/server-list-config.js'
import { getSuspendedSessions, getTerminalSessionConfig, updateTerminalSessionConfig } from '../controller/terminal.js'
import terminalSettingsRoutes from './modules/terminal-settings.js'
import opsRoutes from '../ops/routes.js'

const ssh = [
  {
    method: 'get',
    path: '/get-ssh-list',
    controller: getSSHList
  },
  {
    method: 'post',
    path: '/add-ssh',
    middlewares: [sensitive('credential.add')],
    controller: addSSH
  },
  {
    method: 'post',
    path: '/update-ssh',
    middlewares: [sensitive('credential.update')],
    controller: updateSSH
  },
  {
    method: 'delete',
    path: '/remove-ssh/:id',
    middlewares: [sensitive('credential.remove')],
    controller: removeSSH
  },
  {
    method: 'get',
    path: '/command',
    controller: getCommand
  },
  {
    method: 'post',
    path: '/decrypt-private-key',
    controller: decryptPrivateKey
  }
]
const host = [
  {
    method: 'get',
    path: '/host-catalog',
    controller: getHostCatalog
  },
  {
    method: 'put',
    path: '/host-order',
    controller: putHostOrder
  },
  {
    method: 'post',
    path: '/host-save',
    controller: addHost
  },
  {
    method: 'put',
    path: '/host-save',
    controller: updateHost
  },
  {
    method: 'put',
    path: '/batch-update-host',
    controller: batchUpdateHost
  },
  {
    method: 'post',
    path: '/host-remove',
    middlewares: [sensitive('host.remove')],
    controller: removeHost
  },
  {
    method: 'post',
    path: '/import-host',
    controller: importHost
  },
  {
    method: 'post',
    path: '/host-last-connect',
    controller: updateLastConnectTime
  }
]
const user = [
  {
    method: 'get',
    path: '/get-pub-pem',
    controller: getpublicKey
  },
  {
    method: 'post',
    path: '/login',
    controller: login
  },
  {
    method: 'put',
    path: '/pwd',
    controller: updatePwd
  },
  {
    method: 'get',
    path: '/version',
    controller: getEasynodeVersion
  },
  {
    method: 'get',
    path: '/mfa2-status',
    controller: getMFA2Status
  },
  {
    method: 'post',
    path: '/mfa2-code',
    controller: getMFA2Code
  },
  {
    method: 'post',
    path: '/mfa2-enable',
    middlewares: [sensitive('mfa.enable')],
    controller: enableMFA2
  },
  {
    method: 'post',
    path: '/mfa2-disable',
    controller: disableMFA2
  },
]
const notify = [
  {
    method: 'get',
    path: '/notify-config',
    controller: getNotifyConfig
  },
  {
    method: 'put',
    path: '/notify-config',
    middlewares: [sensitive('notify.config_update')],
    controller: updateNotifyConfig
  },
  {
    method: 'get',
    path: '/notify',
    controller: getNotifyList
  },
  {
    method: 'put',
    path: '/notify',
    controller: updateNotifyList
  }
]

const group = [
  {
    method: 'post',
    path: '/group',
    controller: addGroupList
  },
  {
    method: 'delete',
    path: '/group/:id',
    controller: removeGroup
  },
  {
    method: 'put',
    path: '/group/:id',
    controller: updateGroupList
  }
]

const scripts = [
  {
    method: 'get',
    path: '/script-catalog',
    controller: getScriptCatalog
  },
  {
    method: 'put',
    path: '/script-order',
    controller: putScriptOrder
  },
  {
    method: 'get',
    path: '/local-script',
    controller: getLocalScriptList
  },
  {
    method: 'post',
    path: '/script',
    controller: addScript
  },
  {
    method: 'delete',
    path: '/script/:id',
    controller: removeScript
  },
  {
    method: 'post',
    path: '/batch-remove-script',
    controller: batchRemoveScript
  },
  {
    method: 'put',
    path: '/script/:id',
    controller: updateScriptList
  },
  {
    method: 'post',
    path: '/import-script',
    controller: importScript
  }
]

const scriptGroup = [
  {
    method: 'post',
    path: '/script-group',
    controller: addScriptGroup
  },
  {
    method: 'delete',
    path: '/script-group/:id',
    controller: removeScriptGroup
  },
  {
    method: 'put',
    path: '/script-group/:id',
    controller: updateScriptGroup
  }
]

const log = [
  {
    method: 'get',
    path: '/log',
    controller: getLog
  },
  {
    method: 'delete',
    path: '/revoke-all-sessions',
    controller: revokeAllLoginSessions
  },
  {
    method: 'delete',
    path: '/revoke-login/:id',
    controller: revokeLoginSid
  }
]

const ipAccess = [
  {
    method: 'get',
    path: '/ip-access-rules',
    controller: getIpAccessRules
  },
  {
    method: 'post',
    path: '/ip-access-rules',
    controller: saveIpAccessRules
  },
  {
    method: 'post',
    path: '/ip-white-list',
    controller: rejectLegacyIpAccessApi
  }
]

const proxy = [
  {
    method: 'get',
    path: '/proxy',
    controller: getProxyList
  },
  {
    method: 'post',
    path: '/proxy',
    middlewares: [sensitive('proxy.add')],
    controller: addProxy
  },
  {
    method: 'put',
    path: '/proxy/:id',
    middlewares: [sensitive('proxy.update')],
    controller: updateProxy
  },
  {
    method: 'delete',
    path: '/proxy/:id',
    middlewares: [sensitive('proxy.remove')],
    controller: removeProxy
  }
]

const serverListConfig = [
  {
    method: 'get',
    path: '/server-list-config',
    controller: getServerListConfig
  },
  {
    method: 'post',
    path: '/server-list-config',
    controller: saveServerListConfig
  }
]

const terminal = [
  {
    method: 'get',
    path: '/suspended-sessions',
    controller: getSuspendedSessions
  },
  {
    method: 'get',
    path: '/terminal-session-config',
    controller: getTerminalSessionConfig
  },
  {
    method: 'post',
    path: '/terminal-session-config',
    controller: updateTerminalSessionConfig
  }
]

const sftp = [
  {
    method: 'get',
    path: '/sftp/favorites/:hostId',
    controller: getSftpFavorites
  },
  { method: 'post', path: '/sftp/favorites/:hostId', controller: addSftpFavorite },
  { method: 'delete', path: '/sftp/favorites/:hostId', controller: removeSftpFavorite }
]

// Server Ops Center: 已移除 EasyNode 的 AI 助手、MCP、RDP、定时任务、原生 App、旧版一键指令与 Plus 授权体系
const extraRoutes = [
  { method: 'get', path: '/user/profile', controller: getProfile }
]

const enabledRoutes = [].concat(
  ssh,
  host,
  user,
  notify,
  group,
  scripts,
  scriptGroup,
  log,
  ipAccess,
  proxy,
  terminalSettingsRoutes,
  serverListConfig,
  terminal,
  sftp
)

export default [].concat(enabledRoutes, extraRoutes, opsRoutes)
