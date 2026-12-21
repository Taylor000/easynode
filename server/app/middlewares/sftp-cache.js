import koaStatic from 'koa-static'
import path from 'node:path'
import { sftpCacheDir } from '../config/index.js'
import { verifySessionCookie } from '../utils/verify-auth.js'

const useSftpCacheStatic = async (ctx, next) => {
  // 只处理 /sftp-cache 路径
  if (ctx.path.startsWith('/sftp-cache')) {
    // 缓存的是从服务器下载的文件：必须已登录（IP 白名单由前置 ipFilter 处理）
    if (!await verifySessionCookie(ctx.cookies.get('session'))) {
      ctx.status = 401
      ctx.body = '未登录'
      return
    }
    const relativePath = ctx.path.replace('/sftp-cache', '')
    ctx.path = relativePath

    ctx.set('Cache-Control', 'no-cache, no-store, must-revalidate')
    ctx.set('Pragma', 'no-cache')
    ctx.set('Expires', '0')

    const staticMiddleware = koaStatic(sftpCacheDir, {
      maxage: 0,
      gzip: true,
      setHeaders: (res, filePath) => {
        // 强制下载而不是在浏览器中打开
        const filename = path.basename(filePath)

        res.setHeader('Content-Disposition', `attachment; filename="${ encodeURIComponent(filename) }"`)
      }
    })

    await staticMiddleware(ctx, next)
  } else {
    await next()
  }
}

export default useSftpCacheStatic