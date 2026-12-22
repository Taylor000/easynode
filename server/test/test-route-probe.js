import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.OPS_DB_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'route-probe-')), 'ops.sqlite')
globalThis.logger = console
const { parseProbeOutput, scheduleRouteProbe, getStatus } = await import('../app/ops/route-probe.js')

const route = (label, confident = true) => ({ label, confident })
const output = (routes) => `warning\n${ JSON.stringify({ routes }) }\n`

assert.deepEqual(
  parseProbeOutput(output({ telecom: route('CN2 GIA'), unicom: route('4837', false), mobile: route(null, false) })).routes,
  { telecom: 'CN2 GIA' }
)
assert.throws(() => parseProbeOutput(output({ telecom: route(null, false) })), /未能识别/)
assert.throws(() => parseProbeOutput('Traceback'), /无法解析/)

// 每周一 08:35（北京时间）= 周一 00:35 UTC
scheduleRouteProbe()
const next = new Date(getStatus().nextAt)
assert.equal(next.toISOString().slice(11, 16), '00:35')
assert.equal(next.getUTCDay(), 1)
assert.ok(next.getTime() - Date.now() <= 7 * 24 * 3600 * 1000)

const script = fileURLToPath(new URL('../app/ops/assets/route_probe.py', import.meta.url))
const py = spawnSync('python3', [script, '--selftest'], { encoding: 'utf8' })
if (py.error?.code === 'ENOENT') console.log('python3 不可用，跳过脚本自检')
else assert.equal(py.status, 0, py.stderr)

console.log('route probe tests passed')
process.exit(0)
