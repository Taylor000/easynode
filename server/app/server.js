import Koa from 'koa'
import compose from 'koa-compose' // 组合中间件,简化写法
import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import { httpPort, httpsPort, enableHttps, sslCertPath, sslKeyPath } from './config/index.js'
import middlewares from './middlewares/index.js'
import wsTerminal from './socket/terminal.js'
import wsSftpV2 from './socket/sftp-v2.js'
import wsDocker from './socket/docker.js'
import wsServerStatus from './socket/server-status.js'
import wsFileTransfer from './socket/file-transfer.js'
import { throwError } from './utils/tools.js'
import { generateSelfSignedCert } from './utils/ssl-cert.js'


const createServer = () => {
  const app = new Koa()
  // 应用只监听 127.0.0.1，前面是宝塔 nginx（覆盖写入 X-Forwarded-Proto/For）。
  // 信任代理头，Koa 才能识别 HTTPS，否则 COOKIE_SECURE=true 时登录写 Cookie 会报 "Cannot send secure cookie over unencrypted connection"
  app.proxy = true
  app.maxIpsCount = 1

  // 创建HTTP服务器
  const httpServer = http.createServer(app.callback())
  httpServer.setMaxListeners(20)

  // 创建HTTPS服务器(如果启用)
  let httpsServer = null
  if (enableHttps === 1) {
    // 模式1: 自签证书
    try {
      const { cert, key } = generateSelfSignedCert()
      const httpsOptions = { cert, key }
      httpsServer = https.createServer(httpsOptions, app.callback())
      logger.info('🔒 HTTPS服务器已配置(自签名证书)')
    } catch (error) {
      logger.error('自签名证书生成失败:', error.message)
      process.exit(1)
    }
  } else if (enableHttps === 2) {
    // 模式2: 传入证书路径
    try {
      // 验证证书文件路径是否配置
      if (!sslCertPath || !sslKeyPath) {
        logger.error('ENABLE_HTTPS=2 时,必须配置 SSL_CERT_PATH 和 SSL_KEY_PATH 环境变量')
        process.exit(1)
      }

      // 验证证书文件是否存在
      if (!fs.existsSync(sslCertPath)) {
        logger.error(`SSL证书文件不存在: ${ sslCertPath }`)
        process.exit(1)
      }
      if (!fs.existsSync(sslKeyPath)) {
        logger.error(`SSL私钥文件不存在: ${ sslKeyPath }`)
        process.exit(1)
      }

      // 读取SSL证书
      const httpsOptions = {
        cert: fs.readFileSync(sslCertPath),
        key: fs.readFileSync(sslKeyPath)
      }

      httpsServer = https.createServer(httpsOptions, app.callback())
      logger.info('🔒 HTTPS服务器已配置(自定义证书)')
    } catch (error) {
      logger.error('HTTPS服务器配置失败:', error.message)
      process.exit(1)
    }
  } else {
    // 模式0: 关闭HTTPS
    logger.info('HTTPS已关闭')
  }

  serverHandler(app, httpServer, httpsServer)

  // ws一直报跨域的错误：参照官方文档使用createServer API创建服务
  httpServer.listen(httpPort, () => {
    logger.info(`Server(http) is running on: http://localhost:${ httpPort }`)
  })

  // 启动HTTPS服务器
  if (httpsServer) {
    httpsServer.listen(httpsPort, () => {
      logger.info(`Server(https) is running on: https://localhost:${ httpsPort }`)
    })
  }

}

function registServer(targetServer) {
  // 为HTTP服务器添加WebSocket支持
  wsTerminal(targetServer) // 终端
  wsSftpV2(targetServer) // sftp-v2
  wsDocker(targetServer) // docker
  wsServerStatus(targetServer) // 服务器状态监控
  wsFileTransfer(targetServer) // 文件传输
  // Server Ops Center: 已禁用 AI agent、RDP、EasyNode 一键指令（由新任务系统替代）
}
// 服务
function serverHandler(app, server, httpsServer) {
  // 客户端 IP 由 utils/tools.js#getClientIP 只从可信反代地址读取

  registServer(server)
  if (httpsServer) registServer(httpsServer)

  app.context.throwError = throwError // 常用方法挂载全局ctx上
  app.use(compose(middlewares))
  // 捕获error.js模块抛出的服务错误
  app.on('error', (err, ctx) => {
    ctx.status = 500
    ctx.body = {
      status: ctx.status,
      message: `Program Error：${ err.message }`
    }
  })
}

export {
  createServer
}
