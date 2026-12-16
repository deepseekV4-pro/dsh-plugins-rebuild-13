import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'

/** Block-plugin name (row name stays tool-download). */
export const name = 'dsh-tool-download'
/** Hard dependency: the Host tool registry. */
export const inject = ['tools']

/**
 * download_file / write_file_base64 tools.
 * Rebuilt from the lost-plugin spec:
 *  - download_file: fetch an http(s) URL and write it to a workspace file.
 *  - write_file_base64: decode a base64 payload and write it to a workspace file.
 */
export function apply(ctx, config = {}) {
  const cfg = {
    enableDownload: true,
    enableBase64: true,
    maxBytes: 8388608,
    maxBase64Bytes: 8388608,
    ...(config || {}),
  }

  if (cfg.enableDownload) {
    ctx.effect(() => ctx.tools.register({
      name: 'download_file',
      description: '下载一个 http(s) URL 的内容并保存为工作区文件。适合把网页文本、JSON、图片等落盘复用；单次写入上限 ' + Math.round(cfg.maxBytes / 1048576) + ' MiB。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '要下载的 http(s) URL' },
          path: { type: 'string', description: '保存路径（相对工作区根目录；父目录自动创建）' },
        },
        required: ['url', 'path'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { path: { type: 'string' }, bytes: { type: 'number' } },
        },
        render(args, value) {
          return [{ type: 'text', text: '已下载 → ' + String(value.path) + ' (' + String(value.bytes) + ' 字节)' }]
        },
      },
      timeoutMs: 120000,
      async execute(args) {
        const url = String(args?.url ?? '')
        const rel = String(args?.path ?? '')
        if (!/^https?:\/\//i.test(url)) throw new Error('url 必须是 http:// 或 https:// 开头')
        if (!rel) throw new Error('缺少 path')
        const target = resolve(process.cwd(), rel)

        let res
        try {
          res = await fetch(url, { signal: AbortSignal.timeout(60000), redirect: 'follow' })
        } catch (err) {
          throw new Error('下载失败：' + (err?.message ?? String(err)))
        }
        if (!res.ok) throw new Error('下载失败：HTTP ' + res.status)
        const declared = Number(res.headers.get('content-length') || 0)
        if (declared > cfg.maxBytes) throw new Error('文件超过 ' + cfg.maxBytes + ' 字节上限')
        const buf = Buffer.from(await res.arrayBuffer())
        if (buf.length > cfg.maxBytes) throw new Error('文件超过 ' + cfg.maxBytes + ' 字节上限')
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, buf)
        return { path: target, bytes: buf.length }
      },
    }))
  }

  if (cfg.enableBase64) {
    ctx.effect(() => ctx.tools.register({
      name: 'write_file_base64',
      description: '把一段 base64 内容解码后写成工作区文件（文本或二进制均可）。maxBase64Bytes=' + cfg.maxBase64Bytes + '。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '保存路径（相对工作区根目录；父目录自动创建）' },
          data: { type: 'string', description: 'base64 编码的内容（可带 data:...;base64, 前缀）' },
        },
        required: ['path', 'data'],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: 'object',
          properties: { path: { type: 'string' }, bytes: { type: 'number' } },
        },
        render(args, value) {
          return [{ type: 'text', text: '已写入 → ' + String(value.path) + ' (' + String(value.bytes) + ' 字节)' }]
        },
      },
      timeoutMs: 60000,
      async execute(args) {
        const rel = String(args?.path ?? '')
        let data = String(args?.data ?? '')
        if (!rel) throw new Error('缺少 path')
        const comma = data.indexOf('base64,')
        if (data.startsWith('data:') && comma > 0) data = data.slice(comma + 7)
        if (data.length > cfg.maxBase64Bytes) throw new Error('base64 内容超过 ' + cfg.maxBase64Bytes + ' 字节上限')
        let buf
        try {
          buf = Buffer.from(data, 'base64')
        } catch (err) {
          throw new Error('base64 解码失败：' + (err?.message ?? String(err)))
        }
        if (buf.length > cfg.maxBase64Bytes) throw new Error('内容超过 ' + cfg.maxBase64Bytes + ' 字节上限')
        const target = resolve(process.cwd(), rel)
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, buf)
        return { path: target, bytes: buf.length }
      },
    }))
  }
}
