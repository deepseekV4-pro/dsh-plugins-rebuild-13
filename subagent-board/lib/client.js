window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-subagent-board",
	factory: function (require) {
		var React = require("react");
		var h = React.createElement;

		// 「问」= 父代理发过去的提示词（source.kind === 'user'）
		// 「说」= 子代理正文（text 块）
		// 「想」= 子代理推理（reasoning 块，includeReasoning=true 才有）
		// 「境」= 宿主注入上下文（默认关，includeContextPrompts=true 才有）
		var KIND_LABEL = { ask: "问", say: "说", think: "想", context: "境" };
		var POLL_MS = 2500;
		var FETCH_TIMEOUT_MS = 5000;

		var CSS = `
.sb-root,.sb-root *{box-sizing:border-box;}
.sb-root{position:fixed;left:16px;top:16px;z-index:2500;display:flex;flex-direction:column;align-items:flex-start;gap:8px;max-width:calc(100vw - 32px);font-family:inherit;line-height:1.45;pointer-events:none;}
.sb-root>*{pointer-events:auto;}
.sb-pill{display:inline-flex;align-items:center;gap:7px;height:30px;margin:0;padding:0 12px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.16));background:var(--dsw-alias-bg-layer-2,rgba(22,26,36,.92));color:var(--dsw-alias-label-primary,#e8ecf6);box-shadow:0 4px 14px rgba(0,0,0,.28);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);font-family:inherit;font-size:12px;font-weight:600;letter-spacing:.02em;line-height:1;cursor:pointer;transition:background .15s ease,transform .15s ease;}
.sb-pill:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.1));}
.sb-pill:active{transform:scale(.98);}
.sb-pill-count{display:inline-grid;place-items:center;min-width:17px;height:17px;padding:0 5px;border-radius:999px;background:rgba(127,127,127,.2);background:color-mix(in srgb,var(--dsw-alias-label-primary,#e8ecf6) 14%,transparent);color:var(--dsw-alias-label-secondary,var(--dsw-alias-label-primary,#e8ecf6));font-size:10.5px;font-weight:700;letter-spacing:0;font-variant-numeric:tabular-nums;}
.sb-dot{flex:0 0 auto;display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-label-tertiary,#7a8294);}
.sb-dot.is-running{background:var(--dsw-alias-state-success-primary,#3ecf8e);animation:sb-pulse 1.15s ease-out infinite;}
.sb-dot.is-error{background:var(--dsw-alias-state-error-primary,#ff6b6b);}
@keyframes sb-pulse{0%{box-shadow:0 0 0 0 rgba(62,207,142,.55)}70%{box-shadow:0 0 0 7px rgba(62,207,142,0)}100%{box-shadow:0 0 0 0 rgba(62,207,142,0)}}
.sb-panel{width:min(380px,calc(100vw - 32px));max-height:min(64vh,600px);display:flex;flex-direction:column;overflow:hidden;border-radius:14px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.14));background:var(--dsw-alias-bg-layer-2,rgba(20,24,34,.96));color:var(--dsw-alias-label-primary,#e8ecf6);box-shadow:0 16px 44px rgba(0,0,0,.45);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);}
.sb-head{flex:0 0 auto;display:flex;align-items:center;gap:7px;min-width:0;padding:10px 10px 9px 12px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));}
.sb-title-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px;font-weight:700;letter-spacing:.02em;}
.sb-spacer{flex:1 1 auto;min-width:0;}
.sb-close{flex:0 0 auto;display:grid;place-items:center;width:24px;height:24px;margin:0;padding:0;border:none;border-radius:7px;background:transparent;color:var(--dsw-alias-label-tertiary,#9aa4b8);font-family:inherit;font-size:15px;line-height:1;cursor:pointer;}
.sb-close:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.09));color:var(--dsw-alias-label-primary,#e8ecf6);}
.sb-pill:focus-visible,.sb-close:focus-visible{outline:2px solid var(--dsw-alias-accent,#4d6bfe);outline-offset:2px;}
.sb-error{flex:0 0 auto;padding:6px 12px;border-bottom:1px solid color-mix(in srgb,#ff6b6b 20%,transparent);background:color-mix(in srgb,#ff6b6b 9%,transparent);color:var(--dsw-alias-state-error-primary,#ff8b8b);font-size:10.5px;line-height:1.4;overflow-wrap:anywhere;}
.sb-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:9px 10px 11px;display:flex;flex-direction:column;gap:9px;scrollbar-width:thin;}
.sb-empty{padding:16px 8px;text-align:center;color:var(--dsw-alias-label-tertiary,#9aa4b8);font-size:11.5px;}
.sb-child{flex:0 0 auto;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.1));border-radius:10px;background:var(--dsw-alias-bg-layer-1,rgba(28,33,45,.72));padding:8px 8px 7px;}
.sb-child.is-running{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#3ecf8e) 30%,transparent);}
.sb-child-head{display:flex;align-items:center;gap:5px;min-width:0;margin-bottom:2px;}
.sb-child-label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;font-weight:700;}
.sb-badge{flex:0 0 auto;display:inline-block;padding:1px 6px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.12));background:rgba(127,127,127,.1);background:color-mix(in srgb,var(--dsw-alias-label-primary,#e8ecf6) 5%,transparent);color:var(--dsw-alias-label-tertiary,#a8b0c2);font-size:9.5px;font-weight:600;letter-spacing:.02em;line-height:1.5;white-space:nowrap;}
.sb-activity{flex:0 0 auto;margin-left:auto;color:var(--dsw-alias-label-tertiary,#a8b0c2);font-size:9.5px;white-space:nowrap;}
.sb-child-msgs{display:flex;flex-direction:column;gap:5px;margin-top:5px;}
.sb-msg{padding:5px 7px;border-radius:8px;background:rgba(127,127,127,.06);background:color-mix(in srgb,var(--dsw-alias-label-primary,#e8ecf6) 4%,transparent);border-left:2px solid transparent;}
.sb-msg-ask{border-left-color:rgba(77,141,255,.75);border-left-color:color-mix(in srgb,#4d8dff 70%,transparent);}
.sb-msg-say{border-left-color:rgba(34,197,139,.75);border-left-color:color-mix(in srgb,#22c58b 70%,transparent);}
.sb-msg-think{border-left-color:rgba(160,107,255,.75);border-left-color:color-mix(in srgb,#a06bff 70%,transparent);}
.sb-msg-context{border-left-color:rgba(139,147,167,.6);border-left-color:color-mix(in srgb,#8b93a7 60%,transparent);}
.sb-msg-head{display:flex;align-items:center;gap:5px;min-width:0;margin-bottom:3px;}
.sb-tag{flex:0 0 auto;display:inline-grid;place-items:center;width:18px;height:18px;border-radius:5px;background:rgba(127,127,127,.18);color:var(--dsw-alias-label-primary,#e8ecf6);font-size:10px;font-weight:800;line-height:1;}
.sb-tag-ask{background:rgba(77,141,255,.18);background:color-mix(in srgb,#4d8dff 16%,transparent);color:#8fb6ff;color:color-mix(in srgb,#4d8dff 68%,var(--dsw-alias-label-primary,#e8ecf6));}
.sb-tag-say{background:rgba(34,197,139,.16);background:color-mix(in srgb,#22c58b 14%,transparent);color:#5ed9a9;color:color-mix(in srgb,#22c58b 68%,var(--dsw-alias-label-primary,#e8ecf6));}
.sb-tag-think{background:rgba(160,107,255,.18);background:color-mix(in srgb,#a06bff 16%,transparent);color:#bda0ff;color:color-mix(in srgb,#a06bff 68%,var(--dsw-alias-label-primary,#e8ecf6));}
.sb-tag-context{background:rgba(139,147,167,.16);background:color-mix(in srgb,#8b93a7 16%,transparent);color:var(--dsw-alias-label-tertiary,#a8b0c2);}
.sb-who{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#9aa4b8);font-size:9.5px;}
.sb-trunc{flex:0 0 auto;color:var(--dsw-alias-state-warning-primary,#f0b45a);font-size:9px;}
.sb-time{flex:0 0 auto;color:var(--dsw-alias-label-tertiary,#9aa4b8);font-size:9.5px;font-variant-numeric:tabular-nums;white-space:nowrap;}
.sb-msg-text{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;color:var(--dsw-alias-label-primary,#e8ecf6);font-size:11.5px;line-height:1.5;}
.sb-msg-think .sb-msg-text{color:var(--dsw-alias-label-secondary,var(--dsw-alias-label-primary,#d3d8e6));font-style:italic;}
.sb-msg-context .sb-msg-text{color:var(--dsw-alias-label-tertiary,#b3bacc);}
.sb-msg-empty,.sb-msg-error{padding:2px 1px;font-size:10.5px;line-height:1.45;}
.sb-msg-empty{color:var(--dsw-alias-label-tertiary,#8d95a8);}
.sb-msg-error{color:var(--dsw-alias-state-error-primary,#ff8b8b);overflow-wrap:anywhere;}
.sb-foot{flex:0 0 auto;display:flex;align-items:center;gap:7px;min-width:0;padding:6px 12px;border-top:1px solid var(--dsw-alias-border-l1,rgba(255,255,255,.08));color:var(--dsw-alias-label-tertiary,#8d95a8);font-size:9.5px;line-height:1.4;white-space:nowrap;}
.sb-foot-id{min-width:0;overflow:hidden;text-overflow:ellipsis;}
@media (prefers-reduced-motion:reduce){.sb-dot.is-running{animation:none;}}
`;

		function pad2(n) {
			return n < 10 ? "0" + n : String(n);
		}

		function formatClock(ms) {
			if (typeof ms !== "number" || !isFinite(ms)) return "";
			try {
				var d = new Date(ms);
				if (isNaN(d.getTime())) return "";
				return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
			} catch (e) {
				return "";
			}
		}

		function shortId(id) {
			var s = typeof id === "string" ? id : id === null || id === undefined ? "" : String(id);
			if (s.length <= 12) return s;
			return s.slice(0, 6) + "…" + s.slice(-4);
		}

		function modeLabel(mode) {
			if (mode === "one-shot") return "一次性";
			if (mode === "continuable") return "可续";
			return mode ? String(mode) : "未知";
		}

		/** 5 秒超时信号：优先 AbortSignal.timeout，老浏览器退回 AbortController。 */
		function timeoutSignal() {
			try {
				if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
					return AbortSignal.timeout(FETCH_TIMEOUT_MS);
				}
			} catch (e) {
				// 退回 AbortController。
			}
			try {
				if (typeof AbortController === "function") {
					var controller = new AbortController();
					setTimeout(function () {
						try {
							controller.abort();
						} catch (e) {
							// 已经结束。
						}
					}, FETCH_TIMEOUT_MS);
					return controller.signal;
				}
			} catch (e) {
				// 没有取消能力时退化为无 signal。
			}
			return undefined;
		}

		/**
		 * 轮询结果的小型外部 store：ctx.effect 里的定时器写它，
		 * React 组件通过 subscribe 读它，避免把轮询塞进组件生命周期。
		 */
		function createStore() {
			var snapshot = { data: null, error: null, receivedAt: 0 };
			var listeners = new Set();
			return {
				getSnapshot: function () {
					return snapshot;
				},
				subscribe: function (listener) {
					listeners.add(listener);
					return function () {
						listeners.delete(listener);
					};
				},
				update: function (patch) {
					snapshot = Object.assign({}, snapshot, patch);
					listeners.forEach(function (listener) {
						try {
							listener();
						} catch (e) {
							// 组件回调异常不影响轮询。
						}
					});
				},
			};
		}

		function renderMessage(message, key) {
			var m = message && typeof message === "object" ? message : {};
			var kind = typeof m.kind === "string" ? m.kind : "say";
			var label = KIND_LABEL[kind] || kind;
			var who = typeof m.who === "string" ? m.who : "";
			// 问/说/想 的 who 是固定的 user/assistant，不用重复占地方；
			// 境的 who 是 system-prompt / skill-catalog 这类来源，值得显示。
			var whoVisible = who && who !== "user" && who !== "assistant" ? who : "";
			var time = typeof m.time === "number" ? formatClock(m.time) : "";
			return h(
				"div",
				{ className: "sb-msg sb-msg-" + kind, key: key },
				h(
					"div",
					{ className: "sb-msg-head" },
					h("span", { className: "sb-tag sb-tag-" + kind, title: kind }, label),
					whoVisible ? h("span", { className: "sb-who", title: who }, whoVisible) : null,
					h("span", { className: "sb-spacer" }),
					m.truncated
						? h("span", { className: "sb-trunc", title: "原文过长，已按 maxCharsPerMessage 截断" }, "已截断")
						: null,
					time ? h("span", { className: "sb-time" }, time) : null,
				),
				h("div", { className: "sb-msg-text" }, typeof m.text === "string" ? m.text : ""),
			);
		}

		function renderChild(child, key) {
			var c = child && typeof child === "object" ? child : {};
			var messages = Array.isArray(c.messages) ? c.messages : [];
			var label =
				typeof c.label === "string" && c.label.length > 0
					? c.label
					: "子代理 " + shortId(c.id);
			var mode = c.mode || "unknown";
			var activity = c.activity === "running" ? "running" : "inactive";
			var hasDepth = typeof c.depth === "number" && isFinite(c.depth);

			var msgNodes = [];
			if (c.error) {
				msgNodes.push(
					h("div", { className: "sb-msg-error", key: "error" }, "读取失败：" + String(c.error)),
				);
			}
			if (messages.length > 0) {
				for (var i = 0; i < messages.length; i += 1) {
					msgNodes.push(renderMessage(messages[i], "m" + i));
				}
			} else if (!c.error) {
				msgNodes.push(h("div", { className: "sb-msg-empty", key: "empty" }, "（还没有发言）"));
			}

			return h(
				"div",
				{ className: "sb-child" + (activity === "running" ? " is-running" : ""), key: key },
				h(
					"div",
					{ className: "sb-child-head" },
					h("span", {
						className: "sb-dot" + (activity === "running" ? " is-running" : ""),
						title: "activity: " + activity,
					}),
					h(
						"span",
						{ className: "sb-child-label", title: c.id ? String(c.id) : label },
						label,
					),
					h("span", { className: "sb-badge", title: "mode: " + mode }, modeLabel(mode)),
					hasDepth ? h("span", { className: "sb-badge", title: "层级 " + c.depth }, "L" + c.depth) : null,
					c.hasChildren ? h("span", { className: "sb-badge", title: "还有下级子代理" }, "＋") : null,
					h(
						"span",
						{ className: "sb-activity", title: "activity: " + activity },
						activity === "running" ? "运行中" : "已停止",
					),
				),
				h("div", { className: "sb-child-msgs" }, msgNodes),
			);
		}

		function makePanel(store) {
			return function SubagentBoardPanel() {
				var expandedState = React.useState(false);
				var expanded = expandedState[0];
				var setExpanded = expandedState[1];

				var snapState = React.useState(function () {
					return store.getSnapshot();
				});
				var snap = snapState[0];
				var setSnap = snapState[1];

				React.useEffect(function () {
					var alive = true;
					function sync() {
						if (alive) setSnap(store.getSnapshot());
					}
					sync();
					var unsubscribe = store.subscribe(sync);
					return function () {
						alive = false;
						if (typeof unsubscribe === "function") unsubscribe();
					};
				}, []);

				var data = snap && snap.data ? snap.data : null;
				var children = data && Array.isArray(data.children) ? data.children : [];
				var running = 0;
				for (var i = 0; i < children.length; i += 1) {
					if (children[i] && children[i].activity === "running") running += 1;
				}
				var hasError = !!(snap && snap.error);
				var dotClass = "sb-dot" + (running > 0 ? " is-running" : hasError ? " is-error" : "");
				var countText =
					children.length > 0
						? running > 0
							? running + "/" + children.length
							: String(children.length)
						: "";

				if (!expanded) {
					return h(
						"div",
						{ className: "sb-root" },
						h(
							"button",
							{
								type: "button",
								className: "sb-pill",
								title:
									running > 0
										? running + " 个子代理正在运行，点击展开子代理发言板"
										: "展开子代理发言板",
								"aria-label": "展开子代理发言板",
								"aria-expanded": false,
								onClick: function () {
									setExpanded(true);
								},
							},
							h("span", { className: dotClass }),
							h("span", { className: "sb-pill-label" }, "子代理"),
							countText ? h("span", { className: "sb-pill-count" }, countText) : null,
						),
					);
				}

				var bodyNodes = [];
				if (!data) {
					bodyNodes.push(
						h(
							"div",
							{ className: "sb-empty", key: "empty" },
							hasError ? "暂时读不到子代理数据，稍后会自动重试…" : "正在读取子代理…",
						),
					);
				} else if (!data.sessionId) {
					bodyNodes.push(h("div", { className: "sb-empty", key: "empty" }, "等待当前会话…"));
				} else if (children.length === 0) {
					bodyNodes.push(h("div", { className: "sb-empty", key: "empty" }, "当前会话没有子代理"));
				} else {
					for (var j = 0; j < children.length; j += 1) {
						bodyNodes.push(renderChild(children[j], "c" + j));
					}
				}

				return h(
					"div",
					{ className: "sb-root" },
					h(
						"div",
						{ className: "sb-panel", role: "region", "aria-label": "子代理发言板" },
						h(
							"div",
							{ className: "sb-head" },
							h("span", { className: dotClass }),
							h("span", { className: "sb-title-text" }, "子代理发言板"),
							children.length > 0
								? h(
										"span",
										{ className: "sb-badge" },
										running > 0 ? "运行 " + running + " / 共 " + children.length : "共 " + children.length,
									)
								: null,
							h("span", { className: "sb-spacer" }),
							h(
								"button",
								{
									type: "button",
									className: "sb-close",
									title: "收起子代理发言板",
									"aria-label": "收起子代理发言板",
									onClick: function () {
										setExpanded(false);
									},
								},
								"—",
							),
						),
						hasError
							? h(
									"div",
									{ className: "sb-error", title: String(snap.error) },
									"！" + String(snap.error),
								)
							: null,
						h("div", { className: "sb-body" }, bodyNodes),
						h(
							"div",
							{ className: "sb-foot" },
							h(
								"span",
								{
									className: "sb-foot-id",
									title: data && data.sessionId ? String(data.sessionId) : "",
								},
								data && data.sessionId ? "会话 " + shortId(data.sessionId) : "等待当前会话",
							),
							h("span", { className: "sb-spacer" }),
							h(
								"span",
								null,
								snap && snap.receivedAt ? "更新 " + formatClock(snap.receivedAt) : "",
							),
						),
					),
				);
			};
		}

		return {
			inject: ["slots"],
			apply: function apply(ctx) {
				var store = createStore();

				// 样式：CSS 字符串 + <style>，插件卸载时移除。
				ctx.effect(function () {
					var style = document.createElement("style");
					style.setAttribute("data-plugin", "dsh-subagent-board");
					style.textContent = CSS;
					document.head.appendChild(style);
					return function () {
						style.remove();
					};
				}, "dsh-subagent-board: styles");

				// 轮询：shell.overlay 没有 session props，不带 sessionId，
				// 由 Host 半区兜底到最近活跃的根会话。
				ctx.effect(function () {
					var disposed = false;
					var inFlight = false;

					function readError(body, status) {
						if (body && typeof body.error === "string" && body.error.length > 0) {
							return body.error;
						}
						return "HTTP " + status;
					}

					function poll() {
						if (disposed || inFlight) return;
						inFlight = true;
						var options = { method: "GET", cache: "no-store", credentials: "same-origin" };
						var signal = timeoutSignal();
						if (signal) options.signal = signal;
						fetch("/dsh-subagent-board", options)
							.then(function (response) {
								return response
									.json()
									.then(
										function (body) {
											return { response: response, body: body };
										},
										function () {
											return { response: response, body: null };
										},
									);
							})
							.then(function (result) {
								if (disposed) return;
								var response = result.response;
								var body = result.body;
								if (!response.ok) {
									store.update({
										error: readError(body, response.status),
										receivedAt: Date.now(),
									});
									return;
								}
								if (!body || typeof body !== "object") {
									store.update({ error: "响应格式错误", receivedAt: Date.now() });
									return;
								}
								if (body.ok === false) {
									store.update({
										data: body,
										error: readError(body, response.status),
										receivedAt: Date.now(),
									});
									return;
								}
								store.update({ data: body, error: null, receivedAt: Date.now() });
							})
							.catch(function (error) {
								if (disposed) return;
								var message =
									error && error.name === "TimeoutError" ? "请求超时" : "无法连接宿主";
								store.update({ error: message, receivedAt: Date.now() });
							})
							.then(function () {
								inFlight = false;
							});
					}

					poll();
					var timer = setInterval(poll, POLL_MS);
					return function () {
						disposed = true;
						clearInterval(timer);
					};
				}, "dsh-subagent-board: poll");

				// shell.overlay 左上角浮层；id 与包名保持一致，避免冲突。
				ctx.slots.inject("shell.overlay", function () {
					return ctx.slots.register(
						{ name: "shell.overlay", id: "dsh-subagent-board", order: 30 },
						makePanel(store),
					);
				});
			},
		};
	},
});
