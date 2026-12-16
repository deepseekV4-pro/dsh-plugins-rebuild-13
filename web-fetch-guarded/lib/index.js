/**
 * dsh-web-fetch-guarded —— 带 SSRF 防护的 web fetch provider。
 *
 * 背景：dsh-base 有意不挂 fetch provider（"that provider defers SSRF protection
 * and the model would choose the request target"），ctx.web.fetch 一律抛
 * WEB_PROVIDER_UNAVAILABLE。本插件恢复下载能力，同时把缺失的管控补回来：
 *  - 仅 http(s)；（默认仅 https，allowHttp 可放开明文）
 *  - 无凭据（URL 里带 user:pass@ 直接拒绝）
 *  - 端口白名单（默认 80/443）
 *  - DNS 解析后逐一校验地址，拒绝内网/回环/链路本地/云元数据
 *  - dial 时钉住已校验地址（保留 SNI 与 Host）
 *  - 每个跳转重新校验
 *  - 体积与超时上限
 */
import { request as httpsRequest } from 'node:https'
import { request as httpRequest } from 'node:http'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export const name = 'dsh-web-fetch-guarded'
export const inject = ['web']

const PROVIDER_ID = 'guarded'

export const Config = undefined

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map((p) => Number(p))
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true
  const [a, b] = parts
  if (a === 0) return true                       // 0.0.0.0/8
  if (a === 10) return true                      // 10/8
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64/10 CGNAT
  if (a === 127) return true                     // loopback
  if (a === 169 && b === 254) return true        // link-local / 云元数据
  if (a === 172 && b >= 16 && b <= 31) return true  // 172.16/12
  if (a === 192 && b === 168) return true        // 192.168/16
  if (a === 192 && b === 0 && parts[2] === 0) return true
  if (a === 192 && b === 0 && parts[2] === 2) return true
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18/15
  if (a === 198 && b === 51 && parts[2] === 100) return true
  if (a === 203 && b === 0 && parts[2] === 113) return true
  if (a >= 224) return true                      // multicast + reserved
  return false
}

function isPrivateIPv6(raw) {
  let ip = String(raw || '').toLowerCase()
  const zone = ip.indexOf('%')
  if (zone >= 0) ip = ip.slice(0, zone)
  if (ip === '::' || ip === '::1') return true
  // IPv4-mapped / -compatible
  const v4 = ip.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (v4) return isPrivateIPv4(v4[1])
  const first = ip.split(':')[0]
  if (!first) return false
  const n = parseInt(first, 16)
  if (!Number.isFinite(n)) return true
  if ((n & 0xfe00) === 0xfc00) return true  // fc00::/7 ULA
  if ((n & 0xffc0) === 0xfe80) return true  // fe80::/10 link-local
  if ((n & 0xffc0) === 0xfec0) return true  // fec0::/10 site-local
  return false
}

function isPrivateAddress(address) {
  const ip = String(address || '').replace(/^\[|\]$/g, '')
  const v = isIP(ip)
  if (v === 4) return isPrivateIPv4(ip)
  if (v === 6) return isPrivateIPv6(ip)
  return true // 解析不出地址类型 → 一律拒绝
}

/**
 * Validate one target URL: scheme, credentials, port whitelist, DNS + address check.
 * Returns { url, address, family } — the pinned address to dial.
 */
async function validateTarget(urlString, cfg) {
  let u
  try {
    u = new URL(urlString)
  } catch {
    throw new Error('无效的 URL：' + urlString)
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error('只允许 http(s) URL，收到 ' + u.protocol)
  }
  if (u.protocol === 'http:' && !cfg.allowHttp) {
    throw new Error('出于安全考虑仅允许 https（如需放开明文 http，把 allowHttp 改为 true）')
  }
  if (u.username || u.password) {
    throw new Error('URL 不允许携带凭据（user:pass@）')
  }
  const port = u.port ? Number(u.port) : (u.protocol === 'https:' ? 443 : 80)
  if (!cfg.allowedPorts.includes(port)) {
    throw new Error('端口 ' + port + ' 不在白名单内')
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const literal = isIP(host)
  if (literal) {
    if (isPrivateAddress(host)) throw new Error('拒绝访问内网/回环/保留地址：' + host)
    return { url: u, address: host, family: literal }
  }
  let records
  try {
    records = await lookup(host, { all: true, verbatim: true })
  } catch (err) {
    throw new Error('DNS 解析失败：' + host + '（' + (err?.code || err?.message || err) + '）')
  }
  if (!records || !records.length) throw new Error('DNS 解析为空：' + host)
  for (const r of records) {
    if (isPrivateAddress(r.address)) {
      throw new Error('拒绝访问内网/回环/保留地址：' + host + ' → ' + r.address)
    }
  }
  const pick = records[0]
  return { url: u, address: pick.address, family: pick.family || (isIP(pick.address) || 4) }
}

/** One HTTP request to an already-validated target, following nothing. */
function requestOnce(target, cfg, deadline) {
  return new Promise((resolve, reject) => {
    const { url, address, family } = target
    const isHttps = url.protocol === 'https:'
    const remaining = Math.max(1, deadline - Date.now())
    const attemptMs = Math.max(200, Math.min(cfg.attemptTimeoutMs, remaining))
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(new Error('timeout')), attemptMs)

    const options = {
      method: 'GET',
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port || (isHttps ? 443 : 80),
      path: url.pathname + url.search,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; dsh-web-fetch-guarded/1.0)',
        accept: 'text/html,application/json,application/xml,text/plain;q=0.9,*/*;q=0.5',
        'accept-encoding': 'identity',
      },
      signal: ac.signal,
      timeout: attemptMs,
    }
    if (!isIP(options.hostname)) {
      // 钉住已校验的地址：不重新做 DNS
      options.lookup = (hostname, opts, cb) => {
        if (typeof opts === 'function') { cb = opts; opts = {} }
        if (opts && opts.all) cb(null, [{ address, family }])
        else cb(null, address, family)
      }
    }
    if (isHttps) options.servername = options.hostname

    const req = (isHttps ? httpsRequest : httpRequest)(options, (res) => {
      const status = res.statusCode || 0
      const headers = res.headers || {}
      if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
        res.resume()
        clearTimeout(timer)
        resolve({ type: 'redirect', status, location: String(headers.location) })
        return
      }
      const chunks = []
      let total = 0
      let truncated = false
      const finish = () => {
        clearTimeout(timer)
        const buf = Buffer.concat(chunks)
        resolve({
          type: 'body', status, url: target.url.href, headers, truncated,
          body: { kind: /html/i.test(String(headers['content-type'] || '')) ? 'html' : 'text', content: buf.toString('utf8') },
        })
      }
      res.on('data', (chunk) => {
        if (total >= cfg.maxBytes) { truncated = true; res.destroy(); return }
        const take = Math.min(chunk.length, cfg.maxBytes - total)
        if (take < chunk.length) truncated = true
        chunks.push(Buffer.from(chunk.subarray(0, take)))
        total += take
        if (total >= cfg.maxBytes) { truncated = true; res.destroy() }
      })
      res.on('end', finish)
      res.on('close', () => { if (truncated) finish() })
      res.on('error', (err) => {
        if (truncated) finish()
        else { clearTimeout(timer); reject(err) }
      })
    })
    req.on('timeout', () => { try { req.destroy(new Error('timeout')) } catch {} })
    req.on('error', (err) => {
      clearTimeout(timer)
      if (err?.name === 'AbortError' || /timeout/i.test(String(err?.message))) {
        reject(new Error('请求超时（' + attemptMs + 'ms）'))
      } else {
        reject(err)
      }
    })
    req.end()
  })
}

export function apply(ctx, config = {}) {
  const cfg = {
    maxBytes: 5242880,
    timeoutMs: 20000,
    attemptTimeoutMs: 3000,
    maxRedirects: 3,
    allowedPorts: [80, 443],
    allowHttp: false,
    ...(config || {}),
  }
  if (!Array.isArray(cfg.allowedPorts) || !cfg.allowedPorts.length) cfg.allowedPorts = [80, 443]

  ctx.effect(() => ctx.web.registerFetchProvider({
    id: PROVIDER_ID,
    available() { return true },
    async fetch(request, signal) {
      const first = String(request?.url ?? '').trim()
      if (!first) throw new Error('缺少 url')
      const deadline = Date.now() + cfg.timeoutMs
      let current = first
      for (let hop = 0; hop <= cfg.maxRedirects; hop++) {
        if (signal?.aborted) throw new Error('已取消')
        const remaining = deadline - Date.now()
        if (remaining <= 0) throw new Error('整次请求超时（' + cfg.timeoutMs + 'ms）')

        const target = await validateTarget(current, cfg)
        const out = await Promise.race([
          requestOnce(target, cfg, deadline),
          new Promise((_, reject) => {
            const t = setTimeout(() => reject(new Error('整次请求超时（' + cfg.timeoutMs + 'ms）')), Math.max(1, remaining))
            if (signal) signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('已取消')) }, { once: true })
          }),
        ])
        if (out.type === 'redirect') {
          if (hop === cfg.maxRedirects) throw new Error('跳转次数超过上限（' + cfg.maxRedirects + '）')
          let next
          try { next = new URL(out.location, target.url.href).href } catch { throw new Error('无效的跳转地址：' + out.location) }
          current = next
          continue
        }
        return { url: out.url, statusCode: out.status, body: out.body, truncated: out.truncated }
      }
      throw new Error('跳转次数超过上限（' + cfg.maxRedirects + '）')
    },
  }))
}
