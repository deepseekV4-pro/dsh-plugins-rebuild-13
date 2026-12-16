/**
 * dsh-clawd — 浏览器半身（输入框工具栏 Clawd + 顶边巡逻戴帽 Clawd）。
 *
 * 模块格式：window.__ModuleLoader__.load({ id: 包名, factory(require) {...} })
 * 只 require('react')（浏览器模块表里的 seed），不 import 任何 @deepseek-ai/*。
 *
 * 两个位置：
 *   (a) shell.overlay 顶边的巡逻条：fixed 贴顶（有窗口 chrome 时用
 *       --dsh-frame-overlay-top 让开标题栏），Clawd 用 CSS animation 从
 *       -40px 走到 100vw 再走回来，走到一半时翻转朝向，走路时轻微上下颠。
 *       整条 pointer-events:none，绝不挡点击。
 *   (b) conversation.input.left（list slot）：输入框工具行左侧一个小 Clawd
 *       按钮，点击弹一个「Clawd 在呢」气泡（2.4s 自动消失，定时器在
 *       React effect 里清理）。
 *
 * Clawd 用内联 SVG 像素画（rect 网格，shape-rendering: crispEdges），
 * 橙/米色身体 + 一顶小帽子。颜色是图画自己的颜色，不依赖主题 token；
 * 气泡/按钮底色用 host 主题 token（--dsw-alias-*），浅色深色都好看。
 */
window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-clawd",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");

		/* ---------------------------------------------------------------- */
		/* 调色板 & 文案                                                     */
		/* ---------------------------------------------------------------- */

		var SHELL = "#D97757";
		var SHELL_DARK = "#B85F43";
		var BELLY = "#F6E8D2";
		var EYE = "#2B2723";
		var CHEEK = "#F2A68E";
		var HAT_CROWN = "#6B5E4B";
		var HAT_BAND = "#E9DAC0";
		var HAT_BRIM = "#55493A";

		var PHRASES = [
			"Clawd 在呢",
			"Clawd 巡逻中…",
			"需要帮忙就叫我，Clawd 在！",
			"今天也要好好干活呀",
			"我在这儿，随时待命",
			"咔哒咔哒，Clawd 走过来啦",
		];

		// 气泡 key 计数器（factory 闭包内，不污染 window）。
		var bubbleSeq = 0;

		/* ---------------------------------------------------------------- */
		/* Clawd 像素画                                                      */
		/* ---------------------------------------------------------------- */

		/**
		 * 内联 SVG 小生物。viewBox 22x19，一个单位一格像素。
		 * @param props.size 宽度像素（高度按 19/22 折算）
		 * @param props.hat 是否戴帽子（巡逻的那只用 true，工具栏的用 false）
		 * @param props.title 无障碍标签；装饰用时可传空串
		 */
		function ClawdSvg(props) {
			var opts = props || {};
			var size = typeof opts.size === "number" ? opts.size : 26;
			var hat = opts.hat !== false;
			var parts = [];

			function px(x, y, w, h, fill) {
				parts.push(React.createElement("rect", {
					key: "px" + parts.length,
					x: x, y: y, width: w, height: h, fill: fill,
				}));
			}

			// 身体（略圆）与手臂
			px(6, 5, 10, 1, SHELL);
			px(5, 6, 12, 8, SHELL);
			px(3, 8, 2, 3, SHELL);
			px(17, 8, 2, 3, SHELL);
			// 肚皮
			px(8, 9, 6, 4, BELLY);
			// 眼睛（带一点高光）
			px(7, 8, 2, 2, EYE);
			px(13, 8, 2, 2, EYE);
			px(7, 8, 1, 1, "#FFFFFF");
			px(13, 8, 1, 1, "#FFFFFF");
			// 嘴 + 腮红
			px(10, 11, 2, 1, SHELL_DARK);
			px(6, 10, 1, 1, CHEEK);
			px(15, 10, 1, 1, CHEEK);
			// 腿
			px(7, 14, 2, 3, SHELL_DARK);
			px(13, 14, 2, 3, SHELL_DARK);

			if (hat) {
				// 小帽子：帽檐 + 帽身 + 米色帽带
				px(5, 4, 12, 1, HAT_BRIM);
				px(8, 1, 6, 3, HAT_CROWN);
				px(8, 3, 6, 1, HAT_BAND);
			} else {
				// 不戴帽子时露出两只小角
				px(7, 4, 2, 1, SHELL);
				px(13, 4, 2, 1, SHELL);
			}

			var title = opts.title === undefined ? "Clawd" : opts.title;

			return React.createElement("svg", {
				className: "dsh-clawd-svg",
				viewBox: "0 0 22 19",
				width: size,
				height: Math.round(size * 19 / 22),
				role: title ? "img" : undefined,
				"aria-label": title || undefined,
				"aria-hidden": title ? undefined : "true",
				shapeRendering: "crispEdges",
				focusable: "false",
				style: { display: "block", pointerEvents: "none" },
			}, parts);
		}

		/* ---------------------------------------------------------------- */
		/* (a) 顶边巡逻                                                      */
		/* ---------------------------------------------------------------- */

		function Patrol() {
			return React.createElement("div", {
				className: "dsh-clawd-patrol",
				"aria-hidden": "true",
			},
				React.createElement("div", { className: "dsh-clawd-patrol-track" },
					React.createElement("div", { className: "dsh-clawd-patrol-flip" },
						React.createElement("div", { className: "dsh-clawd-patrol-bob" },
							React.createElement(ClawdSvg, { size: 34, hat: true, title: "" }),
						),
					),
				),
			);
		}

		/* ---------------------------------------------------------------- */
		/* (b) 输入框工具栏按钮                                              */
		/* ---------------------------------------------------------------- */

		function ClawdInput() {
			var bubbleState = React.useState(null);
			var bubble = bubbleState[0];
			var setBubble = bubbleState[1];
			var popState = React.useState(0);
			var pop = popState[0];
			var setPop = popState[1];

			// 气泡自动消失：定时器在 effect 里建、在 cleanup 里清。
			React.useEffect(function () {
				if (!bubble) return undefined;
				var timer = setTimeout(function () { setBubble(null); }, 2400);
				return function () { clearTimeout(timer); };
			}, [bubble]);

			function onClick(e) {
				if (e && typeof e.stopPropagation === "function") e.stopPropagation();
				bubbleSeq += 1;
				setPop(bubbleSeq);
				setBubble({
					text: PHRASES[Math.floor(Math.random() * PHRASES.length)],
					key: bubbleSeq,
				});
			}

			return React.createElement("span", { className: "dsh-clawd-input" },
				React.createElement("button", {
					type: "button",
					className: "dsh-clawd-button",
					title: "Clawd 在呢",
					"aria-label": "Clawd",
					onClick: onClick,
				},
					React.createElement("span", {
						className: "dsh-clawd-pop",
						key: "clawd-pop-" + pop,
						"data-hop": pop > 0 ? "true" : undefined,
					}, React.createElement(ClawdSvg, { size: 19, hat: false, title: "" })),
				),
				bubble ? React.createElement("span", {
					className: "dsh-clawd-bubble",
					key: bubble.key,
					"aria-hidden": "true",
					onAnimationEnd: function () { setBubble(null); },
				}, bubble.text) : null,
			);
		}

		/* ---------------------------------------------------------------- */
		/* 样式                                                              */
		/* ---------------------------------------------------------------- */

		var CSS = [
			// ---- (a) 顶边巡逻 ----
			".dsh-clawd-svg{display:block;pointer-events:none;overflow:visible;}",
			".dsh-clawd-patrol{position:fixed;left:0;right:0;top:var(--dsh-frame-overlay-top,0px);height:46px;overflow:hidden;pointer-events:none;z-index:2990;}",
			".dsh-clawd-patrol-track{position:absolute;left:0;top:2px;width:34px;height:34px;will-change:transform;animation:dsh-clawd-patrol 24s linear infinite;}",
			"@keyframes dsh-clawd-patrol{0%{transform:translateX(-40px)}50%{transform:translateX(100vw)}100%{transform:translateX(-40px)}}",
			".dsh-clawd-patrol-flip{width:34px;height:34px;transform-origin:50% 50%;animation:dsh-clawd-flip 24s linear infinite;}",
			"@keyframes dsh-clawd-flip{0%,49.99%{transform:scaleX(1)}50%,100%{transform:scaleX(-1)}}",
			".dsh-clawd-patrol-bob{width:34px;height:34px;animation:dsh-clawd-bob .44s ease-in-out infinite alternate;}",
			"@keyframes dsh-clawd-bob{0%{transform:translateY(0) rotate(-2deg)}100%{transform:translateY(-3px) rotate(2deg)}}",

			// ---- (b) 工具栏按钮 ----
			".dsh-clawd-input{position:relative;display:inline-flex;align-items:center;flex:none;margin-left:4px;}",
			".dsh-clawd-button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border:none;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;transition:background .15s ease,transform .15s ease;}",
			".dsh-clawd-button:hover{background:var(--dsw-alias-interactive-bg-hover);}",
			".dsh-clawd-button:active{transform:scale(.9);}",
			".dsh-clawd-button:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px;}",
			".dsh-clawd-pop{display:inline-flex;transform-origin:50% 100%;}",
			".dsh-clawd-pop[data-hop=\"true\"]{animation:dsh-clawd-hop .46s cubic-bezier(.34,1.56,.64,1);}",
			"@keyframes dsh-clawd-hop{0%{transform:translateY(0) scale(1)}35%{transform:translateY(-5px) scale(1.08,.94)}70%{transform:translateY(0) scale(.96,1.06)}100%{transform:translateY(0) scale(1)}}",

			// ---- 气泡（贴着按钮向上弹，左对齐避免被输入卡片圆角裁掉）----
			".dsh-clawd-bubble{position:absolute;left:0;bottom:calc(100% + 5px);z-index:30;padding:4px 9px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dsh-font-sans,system-ui,sans-serif);font-size:11.5px;line-height:15px;white-space:nowrap;box-shadow:0 6px 16px rgba(0,0,0,.16);pointer-events:none;transform-origin:0 100%;animation:dsh-clawd-bubble 2.4s ease forwards;}",
			"@keyframes dsh-clawd-bubble{0%{opacity:0;transform:translateY(4px) scale(.85)}12%{opacity:1;transform:translateY(0) scale(1)}80%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(-4px) scale(.96)}}",

			// ---- 减少动效偏好 ----
			"@media (prefers-reduced-motion:reduce){.dsh-clawd-patrol-track{animation:none;transform:translateX(18px)}.dsh-clawd-patrol-flip{animation:none;transform:none}.dsh-clawd-patrol-bob{animation:none}.dsh-clawd-pop[data-hop=\"true\"]{animation:none}.dsh-clawd-bubble{animation:none}}",
		].join("\n");

		/* ---------------------------------------------------------------- */
		/* 插件入口                                                          */
		/* ---------------------------------------------------------------- */

		exports.inject = ["slots"];
		exports.apply = function apply(ctx) {
			ctx.effect(function () {
				var style = document.createElement("style");
				style.setAttribute("data-plugin", "dsh-clawd");
				style.textContent = CSS;
				document.head.appendChild(style);
				return function () { style.remove(); };
			}, "clawd: styles");

			// (a) 顶边巡逻条
			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register(
					{ name: "shell.overlay", id: "clawd-patrol", order: 5 },
					function () { return React.createElement(Patrol, null); },
				);
			});

			// (b) 输入框工具栏按钮（list slot）
			ctx.slots.inject("conversation.input.left", function () {
				return ctx.slots.register(
					{ name: "conversation.input.left", id: "clawd-input", order: 100 },
					function () { return React.createElement(ClawdInput, null); },
				);
			});
		};

		return module.exports;
	},
});
