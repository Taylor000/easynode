// 紧急恢复：清空访问白名单（关闭 IP 限制）。必须在应用停止时运行，见 deploy/scripts/allowlist-disable.sh
import Datastore from '@seald-io/nedb'
import path from 'node:path'
const db = new Datastore({ filename: path.join(process.cwd(), 'app/db/key.db'), autoload: true })
await db.loadDatabaseAsync()
const rec = await db.findOneAsync({})
if (!rec) { console.log('未初始化，无需处理'); process.exit(0) }
const before = (rec.ipWhiteList || []).length
await db.updateAsync({ _id: rec._id }, { $set: { ipWhiteList: [], ipAccessLegacyRules: [] } })
await db.compactDatafileAsync()
console.log(`已清空访问白名单（原有 ${ before } 条规则）。启动后请在后台重新设置，并检查审计日志。`)
