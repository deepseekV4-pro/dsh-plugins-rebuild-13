/**
 * dsh-llm-v4-pro —— V4-Pro 独立路由（deepseek-v4-pro-route）。
 *
 * 把宿主 deepseek-official 里那条 deepseek-v4-pro 单独拧成一条一等公民
 * 路由：模型选择器里可直接选中，附带 V4-Pro 特有的行为约束——
 * 声明为纯文本能力面（传图时给出可读错误而不是透传上游 400）、
 * 以及可选的强制推理档位。
 *
 * 与 deepseek-official / deepseek-fusion 三者并存，互不影响。
 * 架构：LLM 适配器代理，不实现 HTTP、不持有密钥；所有上游元数据与流都
 * 在调用时经 ctx.llm 延迟解析，因此不依赖激活时序。
 */
export const name = 'dsh-llm-v4-pro'
export const inject = ['llm']

const ROUTE = 'deepseek-v4-pro-route'
const UPSTREAM = 'deepseek-official'

function hasImage(options) {
  for (const m of options?.messages ?? []) {
    if (Array.isArray(m?.content)) {
      for (const b of m.content) if (b && b.type === 'image') return true
    }
  }
  return false
}

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: true,
    displayName: 'DeepSeek-V4-Pro',
    description: 'DeepSeek V4-Pro 独立路由（纯文本、强推理）',
    fallbackContextWindow: 1000000,
    forceReasoningEffort: null,
    debug: false,
    ...(config || {}),
  }
  if (!cfg.enabled) return

  const log = (msg) => { if (cfg.debug) try { console.error('[llm-v4-pro] ' + msg) } catch {} }
  const upstreamModel = 'deepseek-v4-pro'
  const declared = { inputModalities: ['text'] }

  const adapter = {
    providerInfo(provider) {
      return { id: provider, name: cfg.displayName }
    },
    providerRetryPolicy() {
      return undefined
    },
    async listModels() {
      return [{
        provider: ROUTE,
        id: upstreamModel,
        name: cfg.displayName,
        description: cfg.description,
        inputModalities: ['text'],
      }]
    },
    async resolveModel(provider, model, signal) {
      let up = undefined
      try {
        up = await ctx.llm.resolveModelInfo(UPSTREAM, model || upstreamModel, signal)
      } catch { /* 兜底用静态元数据 */ }
      return {
        provider: ROUTE,
        id: model || upstreamModel,
        name: cfg.displayName,
        description: cfg.description,
        inputModalities: ['text'],
        context: up?.context ?? { contextWindow: cfg.fallbackContextWindow },
        defaultMaxTokens: up?.defaultMaxTokens,
        reasoning: up?.reasoning,
        // 纯文本能力面：不继承上游的 image 声明
        systemPromptUpdate: up?.systemPromptUpdate,
        toolUpdate: up?.toolUpdate,
      }
    },
    async *stream(options) {
      if (hasImage(options)) {
        yield {
          type: 'finish',
          reason: {
            kind: 'error',
            failure: {
              code: 'UNSUPPORTED_CONTENT',
              message: cfg.displayName + ' 是纯文本模型，不接受图像输入；请切换到支持视觉的模型（如「视觉模型」路由）。',
            },
          },
        }
        return
      }
      const next = { ...options, provider: UPSTREAM, model: upstreamModel }
      if (cfg.forceReasoningEffort) next.reasoningEffort = cfg.forceReasoningEffort
      log('stream → ' + UPSTREAM + '/' + upstreamModel + (next.reasoningEffort ? ' effort=' + next.reasoningEffort : ''))
      yield* ctx.llm.stream(next)
    },
  }

  ctx.effect(() => ctx.llm.registerAdapter([ROUTE], adapter))
  log('ready')
}
