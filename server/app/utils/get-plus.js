// Server Ops Center: Plus 授权与心跳已禁用（不连接任何外部授权服务器）
async function getLicenseInfo() {
  return { success: false, msg: 'Server Ops Center 已禁用 EasyNode Plus' }
}
function activateOrRetry() { /* 禁用 */ }
export default getLicenseInfo
export { activateOrRetry as startActivation }
