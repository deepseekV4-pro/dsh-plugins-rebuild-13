/**
 * dsh-llm-vision —— 视觉模型专用路由（路由 id: vision）。
 *
 * 把所有声明支持图像输入的模型收拢成一条名为「视觉模型」的路由，
 * 于是「我要用视觉」变成一次不用思考的选择。
 *
 * 架构：与 dsh-llm-v4-pro / dsh-fusion 同一套适配器代理模式。
 * 本插件不实现 HTTP、不持有密钥、不复制连接配置——取宿主已注册的
 * 上游适配器转发，只把 provider 换成自己的路由 id。上游新增一个视觉模型，
 * 这条路由自动跟着多一个，无需改代码。
 *
 * 两个必须守住的细节（宿主会校验）：
 *   1. 每条模型元数据的 provider 必须重写成本路由 id；
 *   2. 模型 id 必须唯一。
 */
export const name = 'dsh-llm-vision'
export const inject = ['llm']

const ROUTE = 'vision'

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: true,
    displayName: '视觉模型',
    description: '只列出支持图像输入的模型（可挂图）',
    upstreamProvider: 'qwen-token-plan',
    extraModelIds: [],
    excludeModelIds: [],
    debug: false,
    ...(config || {}),
  }
  if (!cfg.enabled) return

  const log = (msg) => { if (cfg.debug) try { console.error('[llm-vision] ' + msg) } catch {} }
  const extra = new Set(cfg.extraModelIds || [])
  const exclude = new Set(cfg.excludeModelIds || [])

  /** 解析实际可用的上游 provider（延迟到调用时，避免依赖激活时序）。 */
  async function resolveUpstream() {
    const candidates = [
      cfg.upstreamProvider,
      'aliyun-token-plan',
      'qwen-token-plan',
      'qwen-token-plan-individual',
      'qwen-token-plan-cn',
    ].filter(Boolean)
    let registered = []
    try {
      registered = (ctx.llm.listProviders() || []).map((p) => p.id)
    } catch { /* 拿不到列表就按配置来 */ }
    if (!registered.length) return cfg.upstreamProvider
    for (const c of candidates) if (registered.includes(c)) return c
    throw new Error('视觉路由找不到可用的上游 provider（已注册：' + registered.join(', ') + '）')
  }

  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: cfg.displayName }
    },
    providerRetryPolicy() {
      return undefined
    },
    async listModels() {
      const upstream = await resolveUpstream()
      const all = await ctx.llm.listModels(upstream)
      const seen = new Set()
      const out = []
      for (const m of all || []) {
        if (!m || !m.id) continue
        if (exclude.has(m.id)) continue
        const image = Array.isArray(m.inputModalities) && m.inputModalities.includes('image')
        if (!image && !extra.has(m.id)) continue
        if (seen.has(m.id)) continue
        seen.add(m.id)
        out.push({
          ...m,
          provider: ROUTE, // 必须重写成本路由 id
          inputModalities: Array.isArray(m.inputModalities) ? m.inputModalities : ['text', 'image'],
        })
      }
      log('listModels upstream=' + upstream + ' → ' + out.map((m) => m.id).join(','))
      return out
    },
    async resolveModel(provider, model, signal) {
      const upstream = await resolveUpstream()
      const info = await ctx.llm.resolveModelInfo(upstream, model, signal)
      const modalities = Array.isArray(info?.inputModalities) ? info.inputModalities : ['text']
      return {
        ...info,
        provider: ROUTE,
        id: model,
        name: info?.name || model,
        inputModalities: modalities.includes('image') ? modalities : [...modalities, 'image'],
      }
    },
    async *stream(options) {
      const upstream = await resolveUpstream()
      log('stream → ' + upstream + '/' + options.model)
      yield* ctx.llm.stream({ ...options, provider: upstream })
    },
  }

  ctx.effect(() => ctx.llm.registerAdapter([ROUTE], adapter))
  log('ready')
}
