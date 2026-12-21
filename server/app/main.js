import './logs.js'
import { createServer } from './server.js'
import initDB from './db.js'
import { initOps } from './ops/index.js'
import scheduleJob from './schedule/index.js'

async function main() {
  await initDB()
  await initOps()
  await scheduleJob()
  createServer()
}

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info(`收到 ${ signal }，退出`)
  process.exit(0)
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

main()
