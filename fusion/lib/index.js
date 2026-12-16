/**
 * dsh-fusion —— 融合路由（V4-Pro + V4-Flash → 一条 deepseek-fusion）。
 *
 * 一条 `deepseek-fusion` 路由，同时具备两边的能力。分流顺序：
 *   1. 视觉降级 —— 含图像时强制 Flash（Pro 是纯文本模型，传图会直接报错）；
 *   2. 特征扫描 —— 正则识别重构/架构/根因/并发/证明类请求，零成本；
 *   3. 推理档位 —— reasoningEffort 为 high/max 时用户已明确要深推理；
 *   4. 语义分类 —— 都没命中且输入够长时，让 Flash 花 16 token 做一次性判定。
 * 探针失败一律回退 Pro（宁可多花钱，不可把难题交给弱模型）。
 *
 * 架构：LLM 适配器代理。本插件不实现 HTTP、不持有密钥——ctx.llm.stream()
 * 把请求转发给宿主已注册的 upstreamProvider 适配器，只把 provider 换回路由 id。
 */
export const name = 'dsh-fusion'
export const inject = ['llm']

const ROUTE = 'deepseek-fusion'

const FEATURE_RE = /(重构|架构|根因|并发|证明|死锁|竞态|性能优化|算法|数学|推理|设计模式|refactor|architecture|root[\s-]?cause|concurren|race[\s-]?condition|deadlock|proof|prove|optimi[sz]|algorit|theorem|complexity)/i

const PROBE_SYSTEM = '你是请求路由器。判断下面的任务是否需要强推理模型（复杂推理、系统设计、数学、算法、疑难排障、架构权衡）。只输出一个大写字母：P 需要，F 不需要。不要解释。'

function hasImage(options) {
  for (const m of options?.messages ?? []) {
    if (Array.isArray(m?.content)) {
      for (const b of m.content) if (b && b.type === 'image') return true
    }
  }
  return false
}

function textOf(options) {
  let text = ''
  if (typeof options?.system === 'string') text += options.system + '\n'
  for (const m of options?.messages ?? []) {
    const content = m?.content
    if (typeof content === 'string') { text += content + '\n'; continue }
    if (Array.isArray(content)) {
      for (const b of content) if (b && b.type === 'text' && typeof b.text === 'string') text += b.text + '\n'
    }
  }
  return text
}

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: true,
    upstreamProvider: 'deepseek-official',
    flashModel: 'deepseek-flash',
    proModel: 'deepseek-v4-pro',
    probeMinChars: 120,
    probeTimeoutMs: 4000,
    debug: false,
    ...(config || {}),
  }
  if (!cfg.enabled) return

  const log = (msg) => { if (cfg.debug) try { console.error('[fusion] ' + msg) } catch {} }

  async function probe(text, outerSignal) {
    const snippet = text.length > 4000 ? '…' + text.slice(-4000) : text
    const timeout = AbortSignal.timeout(cfg.probeTimeoutMs)
    const signal = outerSignal ? AbortSignal.any([outerSignal, timeout]) : timeout
    let out = ''
    for await (const chunk of ctx.llm.stream({
      provider: cfg.upstreamProvider,
      model: cfg.flashModel,
      system: PROBE_SYSTEM,
      messages: [{ role: 'user', content: [{ type: 'text', text: snippet }] }],
      maxTokens: 16,
      reasoningEffort: 'off',
      signal,
      purpose: 'fusion-probe',
    })) {
      if (chunk?.type === 'text-delta') out += chunk.text || ''
    }
    const verdict = out.trim().toUpperCase().replace(/[^PF]/g, '')
    return verdict.startsWith('P') ? 'P' : 'F'
  }

  async function decide(options) {
    if (hasImage(options)) return { model: cfg.flashModel, why: 'image' }
    const text = textOf(options)
    if (FEATURE_RE.test(text)) return { model: cfg.proModel, why: 'feature' }
    const effort = String(options?.reasoningEffort ?? '').toLowerCase()
    if (effort === 'high' || effort === 'max') return { model: cfg.proModel, why: 'effort' }
    if (text.length >= cfg.probeMinChars && !options?.signal?.aborted) {
      try {
        const verdict = await probe(text, options?.signal)
        return verdict === 'P'
          ? { model: cfg.proModel, why: 'probe-P' }
          : { model: cfg.flashModel, why: 'probe-F' }
      } catch (err) {
        log('probe failed → pro: ' + (err?.message ?? err))
        return { model: cfg.proModel, why: 'probe-fallback' }
      }
    }
    return { model: cfg.flashModel, why: 'default' }
  }

  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: 'DeepSeek-Fusion' }
    },
    providerRetryPolicy() {
      return undefined
    },
    async listModels() {
      return [{
        provider: ROUTE,
        id: ROUTE,
        name: 'DeepSeek-Fusion',
        description: '自动分流：简单任务走 Flash，难任务走 Pro',
        inputModalities: ['text', 'image'],
      }]
    },
    async resolveModel(provider, model, signal) {
      let up = undefined
      try {
        up = await ctx.llm.resolveModelInfo(cfg.upstreamProvider, cfg.flashModel, signal)
      } catch { /* 兜底用静态元数据 */ }
      return {
        provider: ROUTE,
        id: model || ROUTE,
        name: 'DeepSeek-Fusion',
        description: '自动分流：简单任务走 Flash，难任务走 Pro',
        inputModalities: ['text', 'image'],
        context: up?.context ?? { contextWindow: 1000000 },
        defaultMaxTokens: up?.defaultMaxTokens,
        reasoning: up?.reasoning,
        systemPromptUpdate: up?.systemPromptUpdate,
        toolUpdate: up?.toolUpdate,
      }
    },
    async *stream(options) {
      let picked
      try {
        picked = await decide(options)
      } catch (err) {
        log('decide failed → pro: ' + (err?.message ?? err))
        picked = { model: cfg.proModel, why: 'decide-fallback' }
      }
      log('route → ' + picked.model + ' (' + picked.why + ')')
      yield* ctx.llm.stream({
        ...options,
        provider: cfg.upstreamProvider,
        model: picked.model,
      })
    },
  }

  ctx.effect(() => ctx.llm.registerAdapter([ROUTE], adapter))
  log('ready')
}
