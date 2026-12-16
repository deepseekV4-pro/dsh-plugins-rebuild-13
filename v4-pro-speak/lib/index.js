/**
 * dsh-v4-pro-speak —— V4-Pro 发言工具。
 *
 * 给模型一个 `v4_pro_speak` 工具：不管当前会话跑在哪个模型上，都能在推理途中
 * 调它，让 DeepSeek-V4-Pro 就当前问题产出一段思维链 + 结论，并塞回调用方的
 * 上下文。rebuild 自丢失插件规格书。
 */
export const name = 'dsh-v4-pro-speak'
export const inject = ['tools', 'llm']

const SYSTEM = `你正在被另一个 AI 在推理途中咨询。请认真思考用户的问题，然后给出：
1. 简明的思考过程（关键判断步骤即可，不要漫无边际）；
2. 明确、可执行的结论。
用中文作答，直接给内容，不要客套。`

function truncate(text, max) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

export function apply(ctx, config = {}) {
  const cfg = {
    enabled: true,
    provider: 'deepseek-official',
    model: 'deepseek-v4-pro',
    reasoningEffort: 'high',
    maxTokens: 8192,
    maxThinkingChars: 2000,
    maxSpeechChars: 4000,
    timeoutMs: 180000,
    ...(config || {}),
  }
  if (!cfg.enabled) return

  ctx.effect(() => ctx.tools.register({
    name: 'v4_pro_speak',
    description: '向 DeepSeek-V4-Pro 咨询一个难题：它返回一段思考过程（thinking）和结论（speech），并会把你的问题一起放进上下文。适合需要强推理的疑难问题、设计取舍、根因分析。',
    parameters: {
      type: 'object',
      properties: {
        question: { type: 'string', description: '要问 V4-Pro 的问题（尽量把关键背景一起说清）' },
        context: { type: 'string', description: '可选的补充背景（代码片段、现象、约束等）' },
      },
      required: ['question'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          thinking: { type: 'string' },
          speech: { type: 'string' },
          model: { type: 'string' },
        },
      },
      render(args, value) {
        const parts = []
        if (value.thinking) parts.push('【思考】\n' + value.thinking)
        parts.push('【结论】\n' + value.speech)
        return [{ type: 'text', text: parts.join('\n\n') }]
      },
    },
    timeoutMs: cfg.timeoutMs + 15000,
    async execute(args, exec) {
      const question = String(args?.question ?? '').trim()
      const context = String(args?.context ?? '').trim()
      if (!question) throw new Error('缺少 question')
      const prompt = context ? `背景：\n${context}\n\n问题：\n${question}` : question

      const timeout = AbortSignal.timeout(cfg.timeoutMs)
      const signal = exec?.signal ? AbortSignal.any([exec.signal, timeout]) : timeout

      let thinking = ''
      let speech = ''
      try {
        const request = {
          provider: cfg.provider,
          model: cfg.model,
          system: SYSTEM,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          maxTokens: cfg.maxTokens,
          reasoningEffort: cfg.reasoningEffort,
          signal,
          purpose: 'v4-pro-speak',
        }
        for await (const chunk of ctx.llm.stream(request)) {
          if (!chunk || !chunk.type) continue
          if (chunk.type === 'text-delta') speech += chunk.text || ''
          else if (chunk.type === 'reasoning-delta') thinking += chunk.text || ''
          else if (chunk.type === 'finish') {
            const r = chunk.reason
            if (r && r.kind === 'error') {
              throw new Error('V4-Pro 调用失败：' + (r.failure?.message || r.failure?.code || '未知错误'))
            }
            if (r && r.kind === 'aborted') {
              throw new Error(signal.aborted && timeout.aborted ? `V4-Pro 超时（${cfg.timeoutMs}ms）` : 'V4-Pro 调用被取消')
            }
          }
        }
      } catch (err) {
        const msg = err?.message ?? String(err)
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          throw new Error(`V4-Pro 调用超时（${cfg.timeoutMs}ms）`)
        }
        throw new Error('V4-Pro 调用失败：' + msg)
      }
      if (!thinking && !speech) throw new Error('V4-Pro 没有返回内容')
      return {
        thinking: truncate(thinking, cfg.maxThinkingChars),
        speech: truncate(speech, cfg.maxSpeechChars),
        model: cfg.model,
      }
    },
  }))
}
