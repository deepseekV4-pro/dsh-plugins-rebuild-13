/**
 * dsh-subagent-board — Host 半区。
 *
 * 职责：在回环 webServer 上注册只读端点
 *   GET /dsh-subagent-board?sessionId=<父会话>
 * 用 ctx.subagents.listDescendants 枚举整棵子代理树，再用
 * ctx.sessionQuery.readSession 逐个读取子会话日志，只抽出
 * user/message 与 assistant/message 里的叶子文本，重新构造一份纯 JSON
 * 给浏览器半区。
 *
 * 数据原则：会话事件是内部活数据，这里只读叶子标量，绝不整体序列化。
 *
 * 依赖：webServer（硬依赖，export const inject）；subagents / sessionQuery
 * 在请求时通过 ctx.get 取，可能未挂载，此时返回结构化错误。
 * 本文件是纯 JS，零外部依赖（不 import 任何 @deepseek-ai/* 包）。
 */

/** 插件名。 */
export const name = 'dsh-subagent-board';

/** 硬依赖：路由需要 webServer 服务。 */
export const inject = ['webServer'];

const DEFAULT_ROUTE_PATH = '/dsh-subagent-board';

/** 配置默认值（与 cordis.patch.yml 一致）。 */
const DEFAULTS = {
  routePath: DEFAULT_ROUTE_PATH,
  maxMessagesPerChild: 40,
  maxCharsPerMessage: 4000,
  maxChildren: 50,
  includeReasoning: true,
  includePrompts: true,
  includeContextPrompts: false,
  readConcurrency: 8,
  cacheMs: 2000,
};

/**
 * 把外部（YAML / JSON）配置收敛成可信的数值与布尔值。
 * 数值会被取整并夹到合理区间，避免 0 并发、负数条数之类把路由拖死。
 */
function normalizeConfig(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};

  const routePath = normalizeRoutePath(c.routePath);

  return {
    routePath,
    maxMessagesPerChild: toInt(c.maxMessagesPerChild, DEFAULTS.maxMessagesPerChild, 0, 2000),
    maxCharsPerMessage: toInt(c.maxCharsPerMessage, DEFAULTS.maxCharsPerMessage, 1, 200000),
    maxChildren: toInt(c.maxChildren, DEFAULTS.maxChildren, 0, 500),
    includeReasoning: toBool(c.includeReasoning, DEFAULTS.includeReasoning),
    includePrompts: toBool(c.includePrompts, DEFAULTS.includePrompts),
    includeContextPrompts: toBool(c.includeContextPrompts, DEFAULTS.includeContextPrompts),
    readConcurrency: toInt(c.readConcurrency, DEFAULTS.readConcurrency, 1, 64),
    cacheMs: toInt(c.cacheMs, DEFAULTS.cacheMs, 0, 600000),
  };
}

function normalizeRoutePath(value) {
  if (typeof value === 'string') {
    const path = value.trim();
    if (
      path.length > 0 &&
      path.charAt(0) === '/' &&
      path.indexOf('?') === -1 &&
      path.indexOf('#') === -1
    ) {
      return path;
    }
  }
  return DEFAULT_ROUTE_PATH;
}

function toInt(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.floor(n);
  if (i < min) return min;
  if (i > max) return max;
  return i;
}

function toBool(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
    if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
    return fallback;
  }
  if (value === 1 || value === 0) return value === 1;
  return fallback;
}

function errorText(error) {
  let text;
  if (error instanceof Error && error.message) text = error.message;
  else if (typeof error === 'string') text = error;
  else {
    try {
      const json = JSON.stringify(error);
      text = typeof json === 'string' && json.length > 0 ? json : String(error);
    } catch {
      text = String(error);
    }
  }
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

/** 统一的 JSON 响应；只写一次，避免异常路径重复 writeHead。 */
function sendJson(res, status, value, extraHeaders) {
  if (!res || res.writableEnded) return;
  if (res.headersSent) {
    try {
      res.end();
    } catch {
      // 连接已经断开，静默。
    }
    return;
  }
  let body;
  try {
    body = JSON.stringify(value);
  } catch {
    body = JSON.stringify({
      ok: false,
      error: 'failed to serialize response',
    });
  }
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  };
  if (extraHeaders) {
    for (const key of Object.keys(extraHeaders)) headers[key] = extraHeaders[key];
  }
  res.writeHead(status, headers);
  res.end(body);
}

/**
 * 记录最近活跃的「根会话」。session/event 的第一参数是 Session 实例。
 *
 * 子代理自己的会话（header.origin === 'subagent'）绝不能抢占活动会话：
 * 否则子代理一说话，面板就会切到子代理视角，看不到整棵树。
 * 但如果页面是在子代理运行中途才打开的（根会话还没发过新事件），
 * 就用子代理 header.parentSession 作为根会话兜底，并沿已知的
 * parentSession 链尽量往上走到根。这样「打开就能看到正在跑的子代理」。
 */
function createActiveSessionTracker() {
  let lastRootId = null;
  let fallbackRootId = null;
  const parentOf = new Map();

  function resolveRoot(id) {
    let current = id;
    const seen = new Set();
    while (parentOf.has(current) && !seen.has(current)) {
      seen.add(current);
      current = parentOf.get(current);
    }
    return current;
  }

  function rememberParent(id, header) {
    if (!header || typeof header !== 'object') return;
    const parent = header.parentSession;
    if (typeof parent !== 'string' || parent.length === 0) return;
    parentOf.set(id, parent);
    // 子代理 id 会不断新增；父链只是兜底，别让它无限增长。
    if (parentOf.size > 512) parentOf.clear();
  }

  return {
    observe(session) {
      try {
        if (!session || typeof session !== 'object') return;
        const id = session.id;
        if (typeof id !== 'string' || id.length === 0) return;
        const header = session.header;
        rememberParent(id, header);
        if (header && typeof header === 'object' && header.origin === 'subagent') {
          if (lastRootId === null) {
            const parent = header.parentSession;
            if (typeof parent === 'string' && parent.length > 0) {
              fallbackRootId = resolveRoot(parent);
            }
          }
          return;
        }
        lastRootId = id;
        fallbackRootId = null;
      } catch {
        // 监听器绝不能影响宿主事件分发。
      }
    },
    get() {
      return lastRootId || fallbackRootId;
    },
  };
}

/** 从请求 URL 里读 ?sessionId=；读不到返回 null。 */
function requestedSessionId(req) {
  try {
    const raw = req && typeof req.url === 'string' ? req.url : '';
    const url = new URL(raw || '/', 'http://127.0.0.1');
    const id = url.searchParams.get('sessionId');
    if (typeof id !== 'string') return null;
    const trimmed = id.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch {
    return null;
  }
}

/** 把内容块数组里真正的文本叶子抽出来；图片只留一个占位标记。 */
function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      if (block.text.length > 0) parts.push(block.text);
    } else if (block.type === 'image') {
      parts.push('[图片]');
    }
  }
  return parts.join('\n');
}

/** 单条发言超长时截断并留下可见标注（总长度不超过 max）。 */
function truncateMessage(text, max) {
  if (typeof text !== 'string') return { text: '', truncated: false };
  if (text.length <= max) return { text, truncated: false };
  let marker = `\n…（已截断，原文 ${text.length} 字符）`;
  // 极端小配置下保证标记不会把结果撑破上限。
  if (marker.length >= max) marker = '…';
  const room = Math.max(0, max - marker.length);
  return { text: text.slice(0, room) + marker, truncated: true };
}

function makeMessage(kind, who, text, time, cfg) {
  const cut = truncateMessage(text, cfg.maxCharsPerMessage);
  if (cut.text.length === 0) return null;
  return {
    kind,
    who,
    text: cut.text,
    time: typeof time === 'number' && Number.isFinite(time) ? time : null,
    truncated: cut.truncated,
  };
}

/**
 * user/message：data 就是 message 对象。
 * source.kind === 'user' 才是父代理真正发过去的提示词（ask）；
 * system-prompt / skill-catalog 等宿主注入上下文只有在
 * includeContextPrompts=true 时才以 context（「境」）列出。
 */
function collectUserMessages(ev, cfg) {
  const data = ev && ev.data;
  if (!data || typeof data !== 'object') return [];
  const source = data.source;
  const sourceKind = source && typeof source.kind === 'string' && source.kind.length > 0
    ? source.kind
    : 'context';
  const isUser = sourceKind === 'user';
  if (isUser) {
    if (!cfg.includePrompts) return [];
  } else if (!cfg.includeContextPrompts) {
    return [];
  }
  const text = textOfContent(data.content);
  if (text.length === 0) return [];
  if (isUser) {
    const ask = makeMessage('ask', 'user', text, ev.time, cfg);
    return ask ? [ask] : [];
  }
  const context = makeMessage('context', sourceKind, text, ev.time, cfg);
  return context ? [context] : [];
}

/**
 * assistant/message：data.message = { role:'assistant', content:[...] }。
 * text 块归为 say，reasoning 块归为 think（includeReasoning=true 才显示）。
 * 同一条消息里的同类块合并成一条发言，顺序按首次出现的位置保留。
 */
function collectAssistantMessages(ev, cfg) {
  const data = ev && ev.data;
  const message = data && data.message;
  if (!message || typeof message !== 'object') return [];

  if (typeof message.content === 'string') {
    const single = makeMessage('say', 'assistant', message.content, ev.time, cfg);
    return single ? [single] : [];
  }
  if (!Array.isArray(message.content)) return [];

  const says = [];
  const thinks = [];
  let firstSeen = null;
  for (const block of message.content) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
      says.push(block.text);
      if (firstSeen === null) firstSeen = 'say';
    } else if (
      block.type === 'reasoning' &&
      cfg.includeReasoning &&
      typeof block.text === 'string' &&
      block.text.length > 0
    ) {
      thinks.push(block.text);
      if (firstSeen === null) firstSeen = 'think';
    }
  }

  const out = [];
  const addThink = () => {
    if (thinks.length === 0) return;
    const msg = makeMessage('think', 'assistant', thinks.join('\n'), ev.time, cfg);
    if (msg) out.push(msg);
  };
  const addSay = () => {
    if (says.length === 0) return;
    const msg = makeMessage('say', 'assistant', says.join('\n'), ev.time, cfg);
    if (msg) out.push(msg);
  };
  if (firstSeen === 'think') {
    addThink();
    addSay();
  } else {
    addSay();
    addThink();
  }
  return out;
}

/**
 * 从会话日志尾部倒着取最多 maxMessagesPerChild 条发言。
 * 子会话如果继承了父会话前缀（fork 型 continuable 子代理），
 * readSession 会带回 inheritedEventCount，这里从该位置之后开始读，
 * 避免把父会话旧消息重复算到子代理头上。
 */
function buildChildMessages(result, cfg) {
  const events = result && Array.isArray(result.events) ? result.events : [];
  let startIndex = 0;
  if (
    result &&
    typeof result.inheritedEventCount === 'number' &&
    result.inheritedEventCount > 0 &&
    result.inheritedEventCount <= events.length
  ) {
    startIndex = result.inheritedEventCount;
  }

  const max = cfg.maxMessagesPerChild;
  const picked = [];
  if (max <= 0) return picked;

  for (let i = events.length - 1; i >= startIndex && picked.length < max; i -= 1) {
    const ev = events[i];
    if (!ev || typeof ev !== 'object') continue;
    let produced = null;
    if (ev.type === 'user/message') produced = collectUserMessages(ev, cfg);
    else if (ev.type === 'assistant/message') produced = collectAssistantMessages(ev, cfg);
    if (!produced || produced.length === 0) continue;
    // produced 是按时间顺序的，倒着 unshift 回同一个事件内保持顺序。
    for (let j = produced.length - 1; j >= 0 && picked.length < max; j -= 1) {
      picked.unshift(produced[j]);
    }
  }
  return picked;
}

/** 读取单个子会话的发言（按 sessionId 缓存；缓存只存发言，不存 activity）。 */
async function readChildMessages(sessionQuery, sessionId, cfg, cache) {
  if (cfg.cacheMs > 0) {
    const hit = cache.get(sessionId);
    if (hit && Date.now() - hit.at < cfg.cacheMs) return hit.messages;
  }

  const result = await sessionQuery.readSession(sessionId);
  const messages = buildChildMessages(result, cfg);

  if (cfg.cacheMs > 0) {
    cache.set(sessionId, { at: Date.now(), messages });
    // 子代理 id 会不断新增；限制缓存规模，过期项优先淘汰。
    if (cache.size > 400) {
      const now = Date.now();
      for (const [key, value] of cache) {
        if (now - value.at >= cfg.cacheMs) cache.delete(key);
      }
      if (cache.size > 800) cache.clear();
    }
  }
  return messages;
}

/** 把一个 listDescendants 的 child 条目变成响应里的子代理对象。 */
async function buildChild(sessionQuery, entry, cfg, cache) {
  const id = entry && typeof entry.id === 'string' ? entry.id : null;
  const child = {
    id,
    label: entry && typeof entry.label === 'string' && entry.label.length > 0 ? entry.label : null,
    parentId: entry && typeof entry.parentId === 'string' ? entry.parentId : null,
    depth: entry && typeof entry.depth === 'number' && Number.isFinite(entry.depth) ? entry.depth : null,
    mode: entry && typeof entry.mode === 'string' ? entry.mode : 'unknown',
    activity: entry && entry.activity === 'running' ? 'running' : 'inactive',
    hasChildren: !!(entry && entry.hasChildren === true),
    messages: [],
    error: null,
  };
  if (!id) {
    child.error = 'missing child session id';
    return child;
  }
  try {
    child.messages = await readChildMessages(sessionQuery, id, cfg, cache);
  } catch (error) {
    // 单个子会话读失败不影响整棵树，错误挂在对应子代理上。
    child.error = errorText(error);
  }
  return child;
}

/** 小并发池：并发上限 readConcurrency，结果保持输入顺序。 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const size = Math.min(Math.max(1, limit), items.length);
  const workers = [];
  for (let w = 0; w < size; w += 1) {
    workers.push((async () => {
      while (true) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        results[index] = await fn(items[index], index);
      }
    })());
  }
  await Promise.all(workers);
  return results;
}

/**
 * 插件主体：挂载 GET 路由，并记录最近活跃的根会话作为 ?sessionId= 的兜底。
 */
export function apply(ctx, rawConfig) {
  const cfg = normalizeConfig(rawConfig);
  const activeSession = createActiveSessionTracker();
  const cache = new Map();

  ctx.on('session/event', (session) => {
    activeSession.observe(session);
  });

  async function handler(req, res) {
    let sessionId = null;
    try {
      if (!req || req.method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'method not allowed (GET only)' }, { allow: 'GET' });
        return;
      }

      sessionId = requestedSessionId(req) || activeSession.get();
      if (!sessionId) {
        sendJson(res, 200, {
          ok: true,
          sessionId: null,
          generatedAt: Date.now(),
          children: [],
        });
        return;
      }

      const subagents = ctx.get ? ctx.get('subagents') : undefined;
      const sessionQuery = ctx.get ? ctx.get('sessionQuery') : undefined;

      if (!subagents || typeof subagents.listDescendants !== 'function') {
        sendJson(res, 500, {
          ok: false,
          sessionId,
          generatedAt: Date.now(),
          error: 'subagents service unavailable',
          children: [],
        });
        return;
      }
      if (!sessionQuery || typeof sessionQuery.readSession !== 'function') {
        sendJson(res, 500, {
          ok: false,
          sessionId,
          generatedAt: Date.now(),
          error: 'sessionQuery service unavailable',
          children: [],
        });
        return;
      }

      const listed = await subagents.listDescendants(sessionId);
      const entries = [];
      if (Array.isArray(listed)) {
        for (const item of listed) {
          if (entries.length >= cfg.maxChildren) break;
          if (item && item.kind === 'child') entries.push(item);
        }
      }

      const children = await mapLimit(entries, cfg.readConcurrency, (entry) =>
        buildChild(sessionQuery, entry, cfg, cache),
      );

      sendJson(res, 200, {
        ok: true,
        sessionId,
        generatedAt: Date.now(),
        children,
      });
    } catch (error) {
      try {
        sendJson(res, 500, {
          ok: false,
          sessionId,
          generatedAt: Date.now(),
          error: errorText(error),
          children: [],
        });
      } catch {
        try {
          if (res && !res.writableEnded) res.end();
        } catch {
          // 忽略断开连接。
        }
      }
    }
  }

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: cfg.routePath,
        handler,
      }),
    `dsh-subagent-board: GET ${cfg.routePath}`,
  );
}
