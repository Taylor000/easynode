// Server Ops Center: 存储加密改为 AES-256-GCM + 宿主机主密钥（不在数据库内）。
// 传输层（浏览器 -> 服务端的临时 key 包装）仍沿用 CryptoJS，以保持与前端协议兼容。
import CryptoJS from 'crypto-js'
import rawCrypto from 'node:crypto'
import fs from 'node:fs'
import NodeRSA from 'node-rsa'
import { KeyDB } from './db-class.js'
const keyDB = new KeyDB().getInstance()

const MASTER_KEY_FILE = process.env.MASTER_KEY_FILE || '/run/secrets/master_key'
const CIPHER_PREFIX = 'gcm1:' // 加密版本标识，密钥轮换时递增
let masterKey = null

function loadMasterKey() {
  if (masterKey) return masterKey
  let raw
  try {
    raw = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim()
  } catch (err) {
    throw new Error(`无法读取主密钥文件 ${ MASTER_KEY_FILE }: ${ err.code || err.message }`)
  }
  const key = Buffer.from(raw, 'base64')
  if (key.length !== 32) throw new Error('主密钥必须为 32 字节（base64 编码）')
  masterKey = key
  return masterKey
}

class InvalidCiphertextError extends Error {
  constructor() {
    super('invalid ciphertext')
    this.name = 'InvalidCiphertextError'
  }
}

function gcmEncrypt(text) {
  const key = loadMasterKey()
  const nonce = rawCrypto.randomBytes(12) // 每次独立 nonce
  const cipher = rawCrypto.createCipheriv('aes-256-gcm', key, nonce)
  const ct = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return CIPHER_PREFIX + Buffer.concat([nonce, tag, ct]).toString('base64')
}

function gcmDecrypt(ciphertext) {
  const key = loadMasterKey()
  const buf = Buffer.from(ciphertext.slice(CIPHER_PREFIX.length), 'base64')
  if (buf.length < 28) throw new InvalidCiphertextError()
  const nonce = buf.subarray(0, 12)
  const tag = buf.subarray(12, 28)
  const ct = buf.subarray(28)
  const decipher = rawCrypto.createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAuthTag(tag)
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    throw new InvalidCiphertextError()
  }
}

const isStorageCiphertext = (value) => typeof value === 'string' && value.startsWith(CIPHER_PREFIX)

// rsa非对称 私钥解密（登录/传输密钥包装）
const RSADecryptAsync = async (ciphertext) => {
  if (typeof ciphertext !== 'string' || !ciphertext) throw new InvalidCiphertextError()
  let { privateKey } = await keyDB.findOneAsync({})
  privateKey = await AESDecryptAsync(privateKey)
  const rsakey = new NodeRSA(privateKey)
  rsakey.setOptions({ encryptionScheme: 'pkcs1', environment: 'browser' })
  try {
    return rsakey.decrypt(ciphertext, 'utf8')
  } catch {
    throw new InvalidCiphertextError()
  }
}

// 不传 key：存储加密（AES-256-GCM，主密钥）。传 key：传输层兼容（CryptoJS）。
const AESEncryptAsync = async (text, key) => {
  if (!text) return Promise.reject(new Error('text is empty'))
  if (key) return CryptoJS.AES.encrypt(text, key).toString()
  return gcmEncrypt(text)
}

const AESDecryptAsync = async (ciphertext, key) => {
  if (!ciphertext) return Promise.reject(new Error('ciphertext is empty'))
  if (key) {
    const bytes = CryptoJS.AES.decrypt(ciphertext, key)
    return bytes.toString(CryptoJS.enc.Utf8)
  }
  if (isStorageCiphertext(ciphertext)) return gcmDecrypt(ciphertext)
  throw new InvalidCiphertextError() // 不接受未经认证加密的旧格式
}

// 密码哈希：scrypt（加盐）。格式 scrypt$N$r$p$salt$hash
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 }
const hashPassword = (password) => {
  const salt = rawCrypto.randomBytes(16)
  const hash = rawCrypto.scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p })
  return `scrypt$${ SCRYPT.N }$${ SCRYPT.r }$${ SCRYPT.p }$${ salt.toString('base64') }$${ hash.toString('base64') }`
}
const verifyPassword = (password, stored) => {
  if (typeof stored !== 'string' || !stored.startsWith('scrypt$')) return false
  const [, N, r, p, saltB64, hashB64] = stored.split('$')
  const expected = Buffer.from(hashB64, 'base64')
  const actual = rawCrypto.scryptSync(String(password), Buffer.from(saltB64, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p) })
  return expected.length === actual.length && rawCrypto.timingSafeEqual(expected, actual)
}

const SHA1Encrypt = (clearText) => rawCrypto.createHash('sha1').update(clearText).digest('hex')
const SHA256Encrypt = (clearText) => rawCrypto.createHash('sha256').update(clearText).digest('hex')

export {
  InvalidCiphertextError,
  RSADecryptAsync,
  AESEncryptAsync,
  AESDecryptAsync,
  isStorageCiphertext,
  loadMasterKey,
  hashPassword,
  verifyPassword,
  SHA1Encrypt,
  SHA256Encrypt
}
