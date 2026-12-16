/**
 * dsh-file-upload — Host 半区。
 *
 * 职责：
 *  1. 注册 `/file` 命令（输入框输入 /file 时出现「从设备选择文件…」提示）；
 *  2. 在回环 webServer 上注册 `/dsh-file-upload` 路由：
 *       POST { name, dataBase64 } → 解码并写入 /tmp/dsh-file-uploads/<会话ID>/
 *       GET  → 返回该会话的 manifest.json 内容；
 *  3. 注册 `session_files` 工具：模型可列出本会话已上传文件，或读取文本内容。
 *
 * 依赖：commands / webServer / tools（宿主注册表单例）。
 * 只用 Node 内置模块，不 import 任何 @deepseek-ai/* 包。
 *
 * @module @dsh-local/dsh-file-upload
 */
import { open, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'

/** Cordis 插件名（仅作诊断元数据，row id 由 cordis.patch.yml 决定）。 */
export const name = 'dsh-file-upload'

/** 硬依赖：命令注册表、Web 路由载体、工具注册表。 */
export const inject = ['commands', 'webServer', 'tools']

/** 上传根目录（设备/容器 tmp）。 */
const BASE_DIR = '/tmp/dsh-file-uploads'
/** 会话清单文件名。 */
const MANIFEST_NAME = 'manifest.json'
/** 单个文件上限：64 MiB。 */
const MAX_FILE_BYTES = 64 * 1024 * 1024
/** 请求体上限：64 MiB 文件对应的 base64 长度再加少量 JSON 余量。 */
const MAX_BODY_BYTES = Math.ceil(MAX_FILE_BYTES / 3) * 4 + 64 * 1024
/** session_files 工具单次读取文本上限：约 100 KiB。 */
const MAX_READ_BYTES = 100 * 1024

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 构造带 HTTP 状态码的错误。 */
function httpError(statusCode, message) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

/**
 * 会话 ID → 可用作目录名的安全片段。
 * 只保留字母、数字、`.`、`_`、`-`；其他字符替换为 `_`，避免路径穿越。
 */
function sanitizeSessionId(raw) {
  let id = String(raw ?? '').trim()
  if (id.length === 0) return 'default'
  id = id.replace(/[^A-Za-z0-9._-]/gu, '_')
  id = id.replace(/\.{2,}/gu, '_')
  id = id.replace(/^\.+/u, '_')
  if (id.length === 0 || id === '.' || id === '..') return 'default'
  return id.slice(0, 128)
}

/** 会话目录的绝对路径。 */
function sessionDir(sessionId) {
  return join(BASE_DIR, sanitizeSessionId(sessionId))
}

/**
 * 文件名安全处理：去掉路径分隔符（取最后一段）、控制字符，拒绝 `.`/`..`，
 * 超长时截断并尽量保留扩展名。非法时返回空字符串。
 */
function sanitizeFileName(raw) {
  let value = String(raw ?? '').replace(/\\/gu, '/')
  const slash = value.lastIndexOf('/')
  value = slash >= 0 ? value.slice(slash + 1) : value
  value = value.replace(/[\u0000-\u001f\u007f]/gu, '').trim()
  if (value.length === 0 || value === '.' || value === '..') return ''
  if (value.length > 200) {
    const dot = value.lastIndexOf('.')
    const ext = dot > 0 && value.length - dot <= 20 ? value.slice(dot) : ''
    value = value.slice(0, 200 - ext.length) + ext
  }
  return value
}

/** 把 payload.dataBase64（可带 data: 前缀 / 空白换行）解码成 Buffer。 */
function decodeBase64Field(value) {
  let text = String(value ?? '')
  if (text.startsWith('data:')) {
    const comma = text.indexOf(',')
    if (comma >= 0) text = text.slice(comma + 1)
  }
  text = text.replace(/\s+/gu, '')
  return Buffer.from(text, 'base64')
}

/** manifest 归一化：只保留纯 JSON 字段。 */
function normalizeManifest(raw, sessionId) {
  const parsed = raw && typeof raw === 'object' ? raw : {}
  const files = []
  if (Array.isArray(parsed.files)) {
    for (const entry of parsed.files) {
      if (!entry || typeof entry !== 'object') continue
      const fileName = typeof entry.name === 'string' ? entry.name : ''
      const storedAs = typeof entry.storedAs === 'string' ? entry.storedAs : fileName
      if (fileName.length === 0 || storedAs.length === 0) continue
      const size = Number(entry.size)
      files.push({
        name: fileName,
        size: Number.isFinite(size) ? size : 0,
        storedAs,
        uploadedAt: typeof entry.uploadedAt === 'string' ? entry.uploadedAt : null,
      })
    }
  }
  return {
    sessionId: typeof parsed.sessionId === 'string' && parsed.sessionId.length > 0 ? parsed.sessionId : sessionId,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    files,
  }
}

/** 读取会话 manifest；目录/文件不存在或损坏时返回空清单。 */
async function readManifest(sessionId) {
  const dir = sessionDir(sessionId)
  let raw
  try {
    raw = await readFile(join(dir, MANIFEST_NAME), 'utf8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return normalizeManifest({}, sessionId)
    throw err
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    // 清单损坏时按空清单处理，后续上传会重建它（避免永久卡死上传）。
    return normalizeManifest({}, sessionId)
  }
  return normalizeManifest(parsed, sessionId)
}

/** 原子程度有限的清单写入：先 mkdir，再写 manifest.json。 */
async function writeManifest(sessionId, manifest) {
  const dir = sessionDir(sessionId)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, MANIFEST_NAME), JSON.stringify(manifest, null, 2) + '\n', 'utf8')
}

/**
 * 为新上传文件挑选 storedAs：避开 manifest.json 和清单中其他入口已占用的名字。
 * 冲突时用 `name (1).ext` 形式递增。
 */
function pickStoredAs(desired, files) {
  const taken = new Set([MANIFEST_NAME.toLowerCase()])
  for (const entry of files) {
    if (entry && typeof entry.storedAs === 'string') taken.add(entry.storedAs.toLowerCase())
  }
  if (!taken.has(desired.toLowerCase())) return desired
  const dot = desired.lastIndexOf('.')
  const stem = dot > 0 ? desired.slice(0, dot) : desired
  const ext = dot > 0 ? desired.slice(dot) : ''
  let index = 1
  let candidate = stem + ' (' + index + ')' + ext
  while (taken.has(candidate.toLowerCase())) {
    index += 1
    candidate = stem + ' (' + index + ')' + ext
  }
  return candidate
}

/** 同一会话的上传/清单更新串行化，避免并发写坏 manifest。 */
const sessionLocks = new Map()
function withSessionLock(sessionId, task) {
  const key = sanitizeSessionId(sessionId)
  const previous = sessionLocks.get(key) ?? Promise.resolve()
  const run = previous.then(task, task)
  const settled = run.then(() => {}, () => {})
  sessionLocks.set(key, settled)
  settled.then(() => {
    if (sessionLocks.get(key) === settled) sessionLocks.delete(key)
  })
  return run
}

/** 把文件名限制在 dir 内（basename 化 + 前缀校验），非法返回 undefined。 */
function resolveInside(dir, fileName) {
  const base = String(fileName ?? '').replace(/\\/gu, '/').split('/').pop() ?? ''
  if (base.length === 0 || base === '.' || base === '..') return undefined
  const target = join(dir, base)
  if (target !== dir && !target.startsWith(dir + sep)) return undefined
  return target
}

/** 读取文件头部最多 maxBytes 字节；返回实际大小与读到的内容。 */
async function readHead(path, maxBytes) {
  const handle = await open(path, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile()) throw new Error('目标不是普通文件')
    const want = Math.min(info.size, maxBytes)
    const buffer = Buffer.alloc(want)
    let offset = 0
    while (offset < want) {
      const { bytesRead } = await handle.read(buffer, offset, want - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    return { size: info.size, buf: buffer.subarray(0, offset) }
  } finally {
    await handle.close()
  }
}

/** 粗略判断二进制：头部出现 NUL，或控制字符占比过高。 */
function looksBinary(buf) {
  const n = Math.min(buf.length, 8192)
  if (n === 0) return false
  let suspicious = 0
  for (let i = 0; i < n; i += 1) {
    const byte = buf[i]
    if (byte === 0) return true
    if (byte < 7 || (byte > 13 && byte < 32) || byte === 127) suspicious += 1
  }
  return suspicious / n > 0.1
}

// ---------------------------------------------------------------------------
// 路由处理
// ---------------------------------------------------------------------------

/** 按上限读取请求体；超限时返回 400 错误并继续排空。 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let done = false
    let size = 0
    const chunks = []
    const fail = (err) => {
      if (done) return
      done = true
      reject(err)
    }
    req.on('data', (chunk) => {
      if (done) return
      size += chunk.length
      if (size > limit) {
        fail(httpError(400, '请求体超过上限（文件最大 ' + Math.round(MAX_FILE_BYTES / 1048576) + 'MB）'))
        req.removeAllListeners('data')
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      resolve(Buffer.concat(chunks))
    })
    req.on('error', (err) => fail(err))
    req.on('aborted', () => fail(new Error('请求已中断')))
  })
}

/** 序列化 JSON 响应（幂等，响应已结束则忽略）。 */
function sendJson(res, status, value) {
  if (!res || res.writableEnded || res.destroyed) return
  const body = JSON.stringify(value)
  try {
    if (res.headersSent) {
      res.end()
      return
    }
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  } catch {
    // 连接已被对端关闭，丢弃这次响应。
  }
}

/** 解析本次请求的会话 ID：query 优先，其次最近活跃会话，最后 default。 */
function resolveSessionId(queryValue, getLastActive) {
  if (typeof queryValue === 'string' && queryValue.trim().length > 0) return queryValue.trim()
  const last = getLastActive()
  if (typeof last === 'string' && last.trim().length > 0) return last.trim()
  return 'default'
}

/**
 * 处理一次上传，返回 { name, size, dir }。
 * 先落盘文件，再更新 manifest（同名覆盖档案）。
 */
async function handleUpload(sessionId, payload) {
  if (!payload || typeof payload !== 'object') throw httpError(400, '请求体必须是 JSON 对象')
  const displayName = sanitizeFileName(payload.name)
  if (displayName.length === 0) throw httpError(400, '缺少有效的文件名（name）')
  if (typeof payload.dataBase64 !== 'string' || payload.dataBase64.length === 0) {
    throw httpError(400, '缺少 dataBase64')
  }
  const buffer = decodeBase64Field(payload.dataBase64)
  if (buffer.length > MAX_FILE_BYTES) {
    throw httpError(400, '文件超过 ' + Math.round(MAX_FILE_BYTES / 1048576) + 'MB 上限')
  }

  return withSessionLock(sessionId, async () => {
    const dir = sessionDir(sessionId)
    await mkdir(dir, { recursive: true })
    const manifest = await readManifest(sessionId)
    const existing = manifest.files.find((entry) => entry.name === displayName)

    let storedAs = ''
    if (existing && existing.storedAs && existing.storedAs.toLowerCase() !== MANIFEST_NAME.toLowerCase()) {
      storedAs = sanitizeFileName(existing.storedAs) || ''
    }
    if (storedAs.length === 0) {
      const others = manifest.files.filter((entry) => entry.name !== displayName)
      storedAs = pickStoredAs(displayName, others)
    }

    const uploadedAt = new Date().toISOString()
    const target = resolveInside(dir, storedAs)
    if (!target) throw httpError(400, '文件名非法')
    await writeFile(target, buffer)

    const files = manifest.files.filter((entry) => entry.name !== displayName)
    files.push({ name: displayName, size: buffer.length, storedAs, uploadedAt })
    const next = { sessionId, updatedAt: uploadedAt, files }
    await writeManifest(sessionId, next)

    return { name: displayName, storedAs, size: buffer.length, dir }
  })
}

/** 构建 /dsh-file-upload 的路由处理器。 */
function createRouteHandler(ctx, getLastActive) {
  return async function handle(req, res) {
    try {
      const url = new URL(req.url ?? '/dsh-file-upload', 'http://127.0.0.1')
      const sessionId = resolveSessionId(url.searchParams.get('sessionId'), getLastActive)

      if (req.method === 'GET' || req.method === 'HEAD') {
        const manifest = await readManifest(sessionId)
        sendJson(res, 200, {
          ok: true,
          sessionId: manifest.sessionId,
          updatedAt: manifest.updatedAt,
          files: manifest.files,
          dir: sessionDir(sessionId),
        })
        return
      }

      if (req.method === 'POST') {
        const raw = await readBody(req, MAX_BODY_BYTES)
        let payload
        try {
          payload = JSON.parse(raw.toString('utf8'))
        } catch {
          sendJson(res, 400, { ok: false, error: '请求体不是合法的 JSON' })
          return
        }
        const result = await handleUpload(sessionId, payload)
        sendJson(res, 200, { ok: true, name: result.name, size: result.size, dir: result.dir })
        return
      }

      sendJson(res, 405, { ok: false, error: '仅支持 GET / POST' })
    } catch (err) {
      const status = err && Number.isInteger(err.statusCode) ? err.statusCode : 500
      if (status >= 500) {
        try {
          ctx.logger?.warn?.('[dsh-file-upload] ' + (err && err.stack ? err.stack : String(err)))
        } catch { /* 日志失败不影响回复 */ }
      }
      sendJson(res, status, { ok: false, error: err && err.message ? err.message : String(err) })
    }
  }
}

// ---------------------------------------------------------------------------
// session_files 工具
// ---------------------------------------------------------------------------

/** 构建 session_files 工具定义。exec.agent.id 与 session id 相同（dsh-agent 校验）。 */
function createSessionFilesTool(getLastActive) {
  return {
    name: 'session_files',
    description:
      '列出或读取本会话通过 /file 上传的文件。action=list 返回清单；' +
      'action=read 读取指定 name 的文本内容（最多约 100KB，二进制文件只返回提示）。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'read'],
          description: 'list：列出本会话已上传文件；read：读取 name 对应的文件内容',
        },
        name: {
          type: 'string',
          description: 'action=read 时要读取的文件名（取自 list 结果中的 name）',
        },
      },
      required: ['action'],
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render(args, value) {
        return [{ type: 'text', text: JSON.stringify(value) }]
      },
    },
    async execute(args, exec) {
      const agentId = exec && exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
      const sessionId = agentId.length > 0 ? agentId : (getLastActive() || 'default')
      const action = args && typeof args.action === 'string' ? args.action : ''

      if (action === 'list') {
        const manifest = await readManifest(sessionId)
        return {
          sessionId: manifest.sessionId,
          dir: sessionDir(sessionId),
          updatedAt: manifest.updatedAt,
          files: manifest.files.map((entry) => ({
            name: entry.name,
            size: entry.size,
            uploadedAt: entry.uploadedAt,
          })),
        }
      }

      if (action === 'read') {
        const wanted = args && typeof args.name === 'string' ? args.name : ''
        if (wanted.length === 0) throw new Error('action=read 需要 name 参数（文件名）')
        const manifest = await readManifest(sessionId)
        const entry =
          manifest.files.find((item) => item.name === wanted) ||
          manifest.files.find((item) => item.name === sanitizeFileName(wanted))
        if (!entry) {
          const names = manifest.files.map((item) => item.name)
          throw new Error(
            '本会话没有名为 "' + wanted + '" 的上传文件' +
              (names.length > 0 ? '；可用文件：' + names.join(', ') : '；当前还没有上传任何文件'),
          )
        }
        const dir = sessionDir(sessionId)
        const target = resolveInside(dir, entry.storedAs)
        if (!target) throw new Error('文件名非法，拒绝读取：' + entry.storedAs)

        let head
        try {
          head = await readHead(target, MAX_READ_BYTES)
        } catch (err) {
          if (err && err.code === 'ENOENT') {
            throw new Error('文件已不存在：' + entry.name + '（manifest 有记录，但磁盘文件缺失）')
          }
          throw err
        }

        if (looksBinary(head.buf)) {
          return {
            name: entry.name,
            size: head.size,
            storedAs: entry.storedAs,
            uploadedAt: entry.uploadedAt,
            binary: true,
            path: target,
            message: '这是二进制文件（' + head.size + ' 字节），未作为文本返回。',
          }
        }

        return {
          name: entry.name,
          size: head.size,
          storedAs: entry.storedAs,
          uploadedAt: entry.uploadedAt,
          truncated: head.size > head.buf.length,
          path: target,
          content: head.buf.toString('utf8'),
        }
      }

      throw new Error('未知 action：' + String(action) + '（仅支持 list / read）')
    },
  }
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

/** 插件主体：记录最近活跃会话，注册命令、路由与工具。 */
export function apply(ctx) {
  let lastActive = ''

  // 记录最近活跃会话 ID，供路由/工具在没有显式会话时兜底。
  ctx.on('session/event', (session) => {
    try {
      const id = session && (session.id ?? session.sessionId)
      if (typeof id === 'string' && id.trim().length > 0) lastActive = id.trim()
    } catch {
      // 事件回调里抛异常会影响 agent 主链路，一律吞掉。
    }
  })

  // /file 命令：命令执行后由 Client 半区的卡片提供「选择文件」按钮。
  ctx.effect(() =>
    ctx.commands.register({
      name: 'file',
      description: '上传本会话文件（从设备选择）',
      input: { hint: '从设备选择文件…' },
      handler: async () => ({
        kind: 'success',
        text: '请在下方卡片点击「选择文件」，从设备选择要上传到本会话的文件。',
      }),
    }),
  )

  // 同源上传/清单路由。
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'exact',
      path: '/dsh-file-upload',
      handler: createRouteHandler(ctx, () => lastActive),
    }),
  )

  // 模型侧工具：列出/读取本会话已上传文件。
  ctx.effect(() => ctx.tools.register(createSessionFilesTool(() => lastActive)))
}
