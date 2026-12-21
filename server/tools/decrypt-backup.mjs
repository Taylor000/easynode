// 解密 Server Ops Center 备份：node tools/decrypt-backup.mjs <输入.enc> <输出.tar.gz>
import fs from 'node:fs'
import { decryptBackup } from '../app/ops/backup.js'
const [input, output] = process.argv.slice(2)
if (!input || !output) { console.error('用法: node tools/decrypt-backup.mjs <输入.enc> <输出.tar.gz>'); process.exit(2) }
fs.writeFileSync(output, decryptBackup(input))
console.log('解密完成（GCM 认证通过）:', output)
