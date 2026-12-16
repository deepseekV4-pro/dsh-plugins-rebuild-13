/**
 * dsh-tool-imagegen —— 文生图工具（generate_image）。
 *
 * 一句提示词 → 阿里云百炼万相 wan2.7-image 出图 → 字节落盘到会话工作区。
 * 协议要点（按丢失插件规格书）：
 *  · Token Plan 域名下，异步接口 = image-generation/generation + X-DashScope-Async: enable，
 *    轮询 GET /api/v1/tasks/{id}；同步接口（multimodal-generation/generation）配错会 AccessDenied。
 *  · 返回的是 24 小时过期的 OSS 直链而不是图片字节，所以生成后立即下载落盘。
 *
 * 凭据解析：环境变量 → $DSH_HOME/.credentials.yaml（refs: 段）→ 同文件里任一 *TOKEN_PLAN* 键兜底。
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, dirname } from 'node:path'

export const name = 'dsh-tool-imagegen'
export const inject = ['tools']

function parseRefs(text) {
  const out = {}
  let inRefs = false
  for (const line of String(text).split(/\r?\n/)) {
    if (/^refs\s*:/.test(line)) { inRefs = true; continue }
    if (inRefs) {
      if (/^\S/.test(line)) { inRefs = false; continue }
      const m = line.match(/^\s+([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/)
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
    }
  }
  return out
}

async function resolveApiKey(cfg) {
  if (process.env[cfg.apiKeyEnv]) return process.env[cfg.apiKeyEnv]
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  try {
    const text = await readFile(join(home, '.credentials.yaml'), 'utf8')
    const refs = parseRefs(text)
    if (refs[cfg.apiKeyEnv]) return refs[cfg.apiKeyEnv]
    // 兜底：同地域的 Token Plan 键（同一个阿里云账号）。
    for (const [k, v] of Object.entries(refs)) {
      if (/TOKEN_PLAN/i.test(k) && v) return v
    }
  } catch { /* 读不到就报下面的错 */ }
  throw new Error('找不到凭据 ' + cfg.apiKeyEnv + '：请设置环境变量，或写入 $DSH_HOME/.credentials.yaml 的 refs 段。')
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: true,
    model: 'wan2.7-image',
    baseURL: 'https://token-plan.cn-beijing.maas.aliyuncs.com',
    apiKeyEnv: 'ALIYUN_TOKEN_PLAN_KEY',
    pollTimeoutMs: 180000,
    pollIntervalMs: 3000,
    maxImageBytes: 12582912,
    promptExtend: true,
    watermark: false,
    ...(config || {}),
  }
  if (!cfg.enabled) return

  ctx.effect(() => ctx.tools.register({
    name: 'generate_image',
    description: '文生图：给一句中文/英文提示词，调用阿里云万相 ' + cfg.model + ' 生成图片并保存到工作区文件，返回文件路径。耗时约 15-30 秒。',
    parameters: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '图片内容描述（提示词）' },
        filename: { type: 'string', description: '可选：保存路径/文件名（相对工作区根目录），缺省为 generated/imagegen-<时间戳>.png' },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          bytes: { type: 'number' },
          model: { type: 'string' },
        },
      },
      render(args, value) {
        return [{ type: 'text', text: '已生成图片 → ' + String(value.path) + ' (' + String(value.bytes) + ' 字节, 模型 ' + String(value.model) + ')' }]
      },
    },
    timeoutMs: cfg.pollTimeoutMs + 30000,
    async execute(args, exec) {
      const prompt = String(args?.prompt ?? '').trim()
      if (!prompt) throw new Error('缺少 prompt')
      const apiKey = await resolveApiKey(cfg)
      const signal = exec?.signal ?? undefined
      const deadline = Date.now() + cfg.pollTimeoutMs

      const headers = {
        'content-type': 'application/json',
        authorization: 'Bearer ' + apiKey,
      }

      // 1) 提交异步任务
      let taskId
      try {
        const res = await fetch(cfg.baseURL + '/api/v1/services/aigc/image-generation/generation', {
          method: 'POST',
          headers: { ...headers, 'x-dashscope-async': 'enable' },
          body: JSON.stringify({
            model: cfg.model,
            input: { prompt },
            parameters: { prompt_extend: cfg.promptExtend, watermark: cfg.watermark, n: 1 },
          }),
          signal,
        })
        const body = await res.json().catch(() => ({}))
        if (!res.ok) {
          const msg = body?.message || body?.code || ('HTTP ' + res.status)
          throw new Error('提交生图任务失败：' + msg)
        }
        taskId = body?.output?.task_id || body?.task_id
        if (!taskId) {
          // 个别模型同步返回结果
          const url = body?.output?.results?.[0]?.url || body?.output?.choices?.[0]?.message?.content?.[0]?.image
          if (url) return await downloadAndSave(url, args, cfg, signal)
          throw new Error('上游没有返回 task_id：' + JSON.stringify(body).slice(0, 200))
        }
      } catch (err) {
        throw new Error(err?.message ?? String(err))
      }

      // 2) 轮询任务
      let imageUrl = null
      let failure = null
      while (Date.now() < deadline) {
        if (signal?.aborted) throw new Error('已取消')
        await sleep(Math.min(cfg.pollIntervalMs, Math.max(200, deadline - Date.now())))
        let body
        try {
          const res = await fetch(cfg.baseURL + '/api/v1/tasks/' + encodeURIComponent(taskId), {
            headers: { authorization: 'Bearer ' + apiKey },
            signal,
          })
          body = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error('查询任务失败：' + (body?.message || body?.code || ('HTTP ' + res.status)))
        } catch (err) {
          if (signal?.aborted) throw err
          // 瞬时网络错误：继续轮询
          continue
        }
        const out = body?.output || {}
        const status = String(out.task_status || '').toUpperCase()
        if (status === 'SUCCEEDED') {
          imageUrl = out?.results?.[0]?.url
            || out?.results?.[0]?.image_url
            || out?.choices?.[0]?.message?.content?.[0]?.image
            || out?.url
            || null
          if (imageUrl) break
          failure = '任务成功但没有返回图片地址'
          break
        }
        if (status === 'FAILED' || status === 'CANCELED' || status === 'UNKNOWN') {
          failure = '生图任务 ' + status + '：' + (out?.message || out?.code || '')
          break
        }
        // PENDING / RUNNING → 继续
      }
      if (!imageUrl) throw new Error(failure || ('生图超时（' + cfg.pollTimeoutMs + 'ms）'))

      // 3) 立即下载落盘（OSS 直链 24h 过期）
      return await downloadAndSave(imageUrl, args, cfg, signal)
    },
  }))
}

async function downloadAndSave(imageUrl, args, cfg, signal) {
  const res = await fetch(imageUrl, { signal })
  if (!res.ok) throw new Error('下载生成图片失败：HTTP ' + res.status)
  const declared = Number(res.headers.get('content-length') || 0)
  if (declared > cfg.maxImageBytes) throw new Error('图片超过 ' + cfg.maxImageBytes + ' 字节上限')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > cfg.maxImageBytes) throw new Error('图片超过 ' + cfg.maxImageBytes + ' 字节上限')

  let rel = String(args?.filename || '').trim()
  if (!rel) rel = 'generated/imagegen-' + Date.now() + '.png'
  if (!/\.[a-z0-9]{2,5}$/i.test(rel)) rel += '.png'
  const target = resolve(process.cwd(), rel)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, buf)
  return { path: target, bytes: buf.length, model: cfg.model }
}
