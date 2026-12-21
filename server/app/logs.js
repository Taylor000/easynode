import log4js from 'log4js'
import { logConfig } from './config/index.js'

const { outDir } = logConfig
log4js.configure({
  appenders: {
    console: {
      type: 'stdout',
      layout: {
        type: 'pattern',
        pattern: '%[%d{yyyy-MM-dd hh:mm:ss.SSS} [%p] -%] %m'
      }
    },
    file: {
      // Server Ops Center: 按天切分，保留 30 天（项目约束：所有日志 30 天）
      type: 'dateFile',
      filename: `${ outDir }/app.log`,
      pattern: 'yyyy-MM-dd',
      numBackups: 30,
      compress: true,
      keepFileExt: true
    }
  },
  categories: {
    default: {
      appenders: ['console', 'file'],
      level: process.env.LOG_LEVEL || 'info'
    }
  }
})
const logger = log4js.getLogger()
global.logger = logger
