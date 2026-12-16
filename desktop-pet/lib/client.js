/**
 * dsh-desktop-pet — 浏览器半身（角落橘猫桌宠）。
 *
 * 模块格式：window.__ModuleLoader__.load({ id: 包名, factory(require) {...} })
 * 只 require('react')（浏览器模块表里的 seed），不 import 任何 @deepseek-ai/*。
 *
 * 位置：左下角偏上（left:18px / bottom:118px）——鲸鱼桌宠占着右下角
 *   (right:20px / bottom:20px)，橘猫放左边避开它，也避开侧栏底部的按钮区。
 * 行为：
 *   - 一直播的 idle 动画：呼吸（整只 svg 轻微 scaleY）、眨眼、尾巴左右摇；
 *   - 可拖动（pointer 事件 + setPointerCapture），松手后位置留在视口内；
 *   - 点一下（不是拖）：跳一下 + 弹气泡，气泡 2.7s 自动消失；
 *   - 右上角 hover 出「—」收起成一枚 🐱 小圆钮，点小圆钮展开；
 *   - 宿主 apply 里的 setInterval 每 48s 广播一次「自言自语」，
 *     组件订阅后随机弹一句 idle 气泡（最小化/页面隐藏时不弹）。
 *
 * 气泡、工具的底色用 host 主题 token（--dsw-alias-*），橘猫本身是图画色，
 * 浅色/深色主题下都成立。所有定时器/监听都在 effect 或 apply 的 ctx.effect 里清理。
 */
window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-desktop-pet",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");

		/* ---------------------------------------------------------------- */
		/* 文案 & 内部广播                                                   */
		/* ---------------------------------------------------------------- */

		var PHRASES = [
			"喵~",
			"喵呜～",
			"摸摸我，喵",
			"要不要休息一下？",
			"我在这儿陪你",
			"尾巴给你玩",
		];

		var IDLE_PHRASES = [
			"喵～",
			"（打哈欠）…",
			"在发呆…",
			"舔舔爪子",
			"今天也要顺毛",
		];

		// 气泡 key 计数器（factory 闭包内，不污染 window）。
		var bubbleSeq = 0;

		// apply 里的 setInterval → 组件：一个极小的订阅表，apply 的 effect 清理后
		// 定时器就停了，组件卸载时也会退订。
		var idleListeners = [];
		function subscribeIdle(listener) {
			idleListeners.push(listener);
			return function () {
				var index = idleListeners.indexOf(listener);
				if (index !== -1) idleListeners.splice(index, 1);
			};
		}
		function broadcastIdle() {
			var snapshot = idleListeners.slice();
			for (var i = 0; i < snapshot.length; i += 1) {
				try { snapshot[i](); } catch (err) { /* 单个订阅者出错不影响其它人 */ }
			}
		}

		/* ---------------------------------------------------------------- */
		/* 橘猫 SVG（viewBox 64x64）                                         */
		/* ---------------------------------------------------------------- */

		var ORANGE = "#F0A352";
		var ORANGE_DARK = "#D9832F";
		var ORANGE_TAIL = "#E58F3F";
		var CREAM = "#FCEBD2";
		var CREAM_PAW = "#FBE5C8";
		var PINK = "#E89A8A";
		var CHEEK = "#F2A68E";
		var INK = "#2E2A26";
		var LINE = "#8C5A3C";
		var NOSE = "#E27A6B";

		function CatSvg() {
			return React.createElement("svg", {
				className: "dsh-orangecat-svg",
				viewBox: "0 0 64 64",
				width: 96,
				height: 96,
				role: "img",
				"aria-label": "橘猫桌宠",
				focusable: "false",
				style: { display: "block", overflow: "visible", pointerEvents: "none" },
			},
				// 尾巴：贴在身体后面，CSS 让它在根部左右摇
				React.createElement("path", {
					className: "dsh-orangecat-tail",
					d: "M47 51 C58 53 61 43 55 36",
					fill: "none",
					stroke: ORANGE_TAIL,
					strokeWidth: 5,
					strokeLinecap: "round",
				}),
				// 耳朵（外 + 内）
				React.createElement("path", { d: "M21 23 L21 9 L32 17 Z", fill: ORANGE }),
				React.createElement("path", { d: "M43 23 L43 9 L32 17 Z", fill: ORANGE }),
				React.createElement("path", { d: "M23.6 20 L23.6 13 L29 17.6 Z", fill: PINK }),
				React.createElement("path", { d: "M40.4 20 L40.4 13 L35 17.6 Z", fill: PINK }),
				// 身体 + 肚皮 + 两侧虎斑
				React.createElement("ellipse", { cx: 32, cy: 46, rx: 16, ry: 13, fill: ORANGE }),
				React.createElement("ellipse", { cx: 32, cy: 50, rx: 9, ry: 7.5, fill: CREAM }),
				React.createElement("ellipse", { cx: 21, cy: 41, rx: 3.2, ry: 1.4, fill: ORANGE_DARK, transform: "rotate(-14 21 41)" }),
				React.createElement("ellipse", { cx: 43, cy: 41, rx: 3.2, ry: 1.4, fill: ORANGE_DARK, transform: "rotate(14 43 41)" }),
				// 头
				React.createElement("circle", { cx: 32, cy: 27, r: 14, fill: ORANGE }),
				// 额头三道虎斑
				React.createElement("rect", { x: 27, y: 15.1, width: 1.9, height: 4.6, rx: 0.95, fill: ORANGE_DARK }),
				React.createElement("rect", { x: 31.05, y: 14.4, width: 1.9, height: 5, rx: 0.95, fill: ORANGE_DARK }),
				React.createElement("rect", { x: 35.1, y: 15.1, width: 1.9, height: 4.6, rx: 0.95, fill: ORANGE_DARK }),
				// 腮红
				React.createElement("circle", { cx: 22.6, cy: 31.6, r: 2.2, fill: CHEEK, opacity: 0.55 }),
				React.createElement("circle", { cx: 41.4, cy: 31.6, r: 2.2, fill: CHEEK, opacity: 0.55 }),
				// 眼睛（整组眨眼：scaleY 到 0.12）
				React.createElement("g", { className: "dsh-orangecat-eyes" },
					React.createElement("ellipse", { cx: 26.4, cy: 27.1, rx: 2.4, ry: 3.1, fill: INK }),
					React.createElement("ellipse", { cx: 37.6, cy: 27.1, rx: 2.4, ry: 3.1, fill: INK }),
					React.createElement("circle", { cx: 25.7, cy: 26.1, r: 0.85, fill: "#FFFFFF", opacity: 0.85 }),
					React.createElement("circle", { cx: 36.9, cy: 26.1, r: 0.85, fill: "#FFFFFF", opacity: 0.85 }),
				),
				// 鼻子 + 嘴
				React.createElement("path", { d: "M30.6 31.3 L33.4 31.3 L32 32.8 Z", fill: NOSE }),
				React.createElement("path", { d: "M32 32.8 q-1.8 2 -3.8 .7", fill: "none", stroke: LINE, strokeWidth: 0.9, strokeLinecap: "round" }),
				React.createElement("path", { d: "M32 32.8 q1.8 2 3.8 .7", fill: "none", stroke: LINE, strokeWidth: 0.9, strokeLinecap: "round" }),
				// 胡须
				React.createElement("path", { d: "M17 28.4 L24.8 29.5", fill: "none", stroke: LINE, strokeWidth: 0.8, strokeLinecap: "round", opacity: 0.55 }),
				React.createElement("path", { d: "M17 32 L24.8 31.2", fill: "none", stroke: LINE, strokeWidth: 0.8, strokeLinecap: "round", opacity: 0.55 }),
				React.createElement("path", { d: "M47 28.4 L39.2 29.5", fill: "none", stroke: LINE, strokeWidth: 0.8, strokeLinecap: "round", opacity: 0.55 }),
				React.createElement("path", { d: "M47 32 L39.2 31.2", fill: "none", stroke: LINE, strokeWidth: 0.8, strokeLinecap: "round", opacity: 0.55 }),
				// 前爪
				React.createElement("ellipse", { cx: 26, cy: 58.2, rx: 4.4, ry: 2.8, fill: CREAM_PAW }),
				React.createElement("ellipse", { cx: 38, cy: 58.2, rx: 4.4, ry: 2.8, fill: CREAM_PAW }),
			);
		}

		/* ---------------------------------------------------------------- */
		/* 组件                                                              */
		/* ---------------------------------------------------------------- */

		function OrangeCat() {
			var minimizedState = React.useState(false);
			var isMin = minimizedState[0];
			var setMin = minimizedState[1];
			var posState = React.useState(null);
			var pos = posState[0];
			var setPos = posState[1];
			var bubbleState = React.useState(null);
			var bubble = bubbleState[0];
			var setBubble = bubbleState[1];
			var hopState = React.useState(0);
			var hop = hopState[0];
			var setHop = hopState[1];
			var drag = React.useRef(null);
			var dragged = React.useRef(false);

			// 气泡自动消失（animationend 之后还会再触发一次也无害）
			React.useEffect(function () {
				if (!bubble) return undefined;
				var timer = setTimeout(function () { setBubble(null); }, 2700);
				return function () { clearTimeout(timer); };
			}, [bubble]);

			// 订阅 apply 里每 48s 的「自言自语」广播
			React.useEffect(function () {
				return subscribeIdle(function () {
					if (isMin) return;
					bubbleSeq += 1;
					setBubble({
						text: IDLE_PHRASES[Math.floor(Math.random() * IDLE_PHRASES.length)],
						key: bubbleSeq,
					});
				});
			}, [isMin]);

			function sayRandom() {
				bubbleSeq += 1;
				setHop(bubbleSeq);
				setBubble({
					text: PHRASES[Math.floor(Math.random() * PHRASES.length)],
					key: bubbleSeq,
				});
			}

			function onPointerDown(e) {
				var el = e.currentTarget;
				var rect = el.getBoundingClientRect();
				drag.current = {
					sx: e.clientX,
					sy: e.clientY,
					left: rect.left,
					top: rect.top,
					width: rect.width,
					height: rect.height,
					moved: false,
				};
				dragged.current = false;
				try { el.setPointerCapture(e.pointerId); } catch (err) { /* 老浏览器没有 capture 也能拖 */ }
			}

			function onPointerMove(e) {
				var d = drag.current;
				if (!d) return;
				var dx = e.clientX - d.sx;
				var dy = e.clientY - d.sy;
				if (dx * dx + dy * dy > 16) {
					d.moved = true;
					dragged.current = true;
				}
				if (!d.moved) return;
				var margin = 6;
				var left = d.left + dx;
				var top = d.top + dy;
				var maxLeft = margin;
				var maxTop = margin;
				if (typeof window !== "undefined") {
					maxLeft = Math.max(margin, window.innerWidth - d.width - margin);
					maxTop = Math.max(margin, window.innerHeight - d.height - margin);
				}
				if (left < margin) left = margin;
				if (left > maxLeft) left = maxLeft;
				if (top < margin) top = margin;
				if (top > maxTop) top = maxTop;
				setPos({ left: left, top: top });
			}

			function onPointerUp() { drag.current = null; }

			function onClickBody() {
				// 拖完松手浏览器仍会补一个 click；用 dragged 标记把它吃掉
				if (dragged.current) {
					dragged.current = false;
					return;
				}
				sayRandom();
			}

			function onMinimize(e) {
				e.stopPropagation();
				setMin(true);
			}

			function onExpand() { setMin(false); }

			var positioned = pos
				? { left: pos.left, top: pos.top, right: "auto", bottom: "auto" }
				: undefined;

			if (isMin) {
				return React.createElement("button", {
					type: "button",
					className: "dsh-orangecat-mini",
					style: positioned,
					title: "叫橘猫回来",
					"aria-label": "展开橘猫桌宠",
					onClick: onExpand,
				}, React.createElement("span", {
					className: "dsh-orangecat-mini-emoji",
					"aria-hidden": "true",
				}, "🐱"));
			}

			return React.createElement("div", {
				className: "dsh-orangecat-root",
				style: positioned,
				onPointerDown: onPointerDown,
				onPointerMove: onPointerMove,
				onPointerUp: onPointerUp,
				onPointerCancel: onPointerUp,
				onClick: onClickBody,
			},
				React.createElement("div", { className: "dsh-orangecat-tools" },
					React.createElement("button", {
						type: "button",
						className: "dsh-orangecat-tool",
						title: "把橘猫收起来",
						"aria-label": "收起橘猫桌宠",
						onClick: onMinimize,
					}, "—"),
				),
				bubble ? React.createElement("div", {
					className: "dsh-orangecat-bubble",
					key: bubble.key,
					"aria-hidden": "true",
					onAnimationEnd: function () { setBubble(null); },
				}, bubble.text) : null,
				React.createElement("div", {
					className: "dsh-orangecat-stage",
					key: "cat-stage-" + hop,
					"data-hop": hop > 0 ? "true" : undefined,
				}, React.createElement(CatSvg, null)),
			);
		}

		/* ---------------------------------------------------------------- */
		/* 样式                                                              */
		/* ---------------------------------------------------------------- */

		var CSS = [
			// ---- 容器（左下角偏上，避开右下角的鲸鱼）----
			".dsh-orangecat-root{position:fixed;left:18px;bottom:118px;z-index:3000;width:96px;user-select:none;-webkit-user-select:none;touch-action:none;cursor:grab;pointer-events:auto;}",
			".dsh-orangecat-root:active{cursor:grabbing;}",

			// ---- SVG idle 动画：呼吸 / 尾巴 / 眨眼 ----
			".dsh-orangecat-svg{display:block;width:96px;height:auto;overflow:visible;pointer-events:none;filter:drop-shadow(0 6px 10px rgba(0,0,0,.22));transform-origin:50% 100%;animation:dsh-orangecat-breathe 3.6s ease-in-out infinite;}",
			"@keyframes dsh-orangecat-breathe{0%,100%{transform:scale(1,1)}50%{transform:scale(1.018,1.035)}}",
			".dsh-orangecat-tail{transform-box:fill-box;transform-origin:0% 100%;animation:dsh-orangecat-tail 2.8s ease-in-out infinite;}",
			"@keyframes dsh-orangecat-tail{0%,100%{transform:rotate(-6deg)}50%{transform:rotate(8deg)}}",
			".dsh-orangecat-eyes{transform-box:fill-box;transform-origin:center;animation:dsh-orangecat-blink 5.4s ease-in-out infinite;}",
			"@keyframes dsh-orangecat-blink{0%,89%,100%{transform:scaleY(1)}93%,96%{transform:scaleY(.12)}}",

			// ---- 点击反应：整只跳一下 ----
			".dsh-orangecat-stage{position:relative;transform-origin:50% 100%;}",
			".dsh-orangecat-stage[data-hop=\"true\"]{animation:dsh-orangecat-hop .62s cubic-bezier(.34,1.56,.64,1);}",
			"@keyframes dsh-orangecat-hop{0%{transform:translateY(0) scale(1,1)}25%{transform:translateY(-14px) scale(.94,1.08)}50%{transform:translateY(-18px) scale(.98,1.04)}70%{transform:translateY(0) scale(1.06,.92)}82%{transform:translateY(-4px) scale(.99,1.02)}100%{transform:translateY(0) scale(1,1)}}",

			// ---- 气泡（贴着猫头向上，2.7s 自动消失）----
			".dsh-orangecat-bubble{position:absolute;left:50%;bottom:calc(100% - 2px);z-index:4;max-width:210px;padding:7px 11px;border-radius:12px;border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-family:var(--dsh-font-sans,system-ui,sans-serif);font-size:12.5px;line-height:18px;white-space:nowrap;box-shadow:0 8px 20px rgba(0,0,0,.16);pointer-events:none;transform:translateX(-50%);transform-origin:50% 100%;animation:dsh-orangecat-bubble 2.7s ease forwards;}",
			"@keyframes dsh-orangecat-bubble{0%{opacity:0;transform:translate(-50%,6px) scale(.82)}12%{opacity:1;transform:translate(-50%,0) scale(1)}82%{opacity:1;transform:translate(-50%,0) scale(1)}100%{opacity:0;transform:translate(-50%,-5px) scale(.96)}}",

			// ---- hover 出来的收起按钮 ----
			".dsh-orangecat-tools{position:absolute;top:-28px;right:0;display:flex;gap:6px;opacity:0;transition:opacity .16s ease;}",
			".dsh-orangecat-root:hover .dsh-orangecat-tools{opacity:1;}",
			".dsh-orangecat-tool{display:grid;place-items:center;width:24px;height:24px;padding:0;border:none;border-radius:50%;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-family:inherit;font-size:13px;line-height:1;cursor:pointer;box-shadow:0 4px 10px rgba(0,0,0,.18);}",
			".dsh-orangecat-tool:hover{background:var(--dsw-alias-interactive-bg-hover);}",

			// ---- 最小化后的 🐱 小圆钮 ----
			".dsh-orangecat-mini{position:fixed;left:18px;bottom:118px;z-index:3000;display:grid;place-items:center;width:44px;height:44px;padding:0;border:.5px solid var(--dsw-alias-border-l3);border-radius:50%;background:var(--dsw-alias-bg-layer-2);cursor:pointer;pointer-events:auto;box-shadow:0 8px 18px rgba(0,0,0,.18);transition:transform .15s ease;}",
			".dsh-orangecat-mini:hover{transform:scale(1.08);}",
			".dsh-orangecat-mini-emoji{font-size:22px;line-height:1;}",

			// ---- 减少动效偏好 ----
			"@media (prefers-reduced-motion:reduce){.dsh-orangecat-svg{animation:none}.dsh-orangecat-tail{animation:none}.dsh-orangecat-eyes{animation:none}.dsh-orangecat-stage[data-hop=\"true\"]{animation:none}.dsh-orangecat-bubble{animation:none}.dsh-orangecat-mini{transition:none}}",
		].join("\n");

		/* ---------------------------------------------------------------- */
		/* 插件入口                                                          */
		/* ---------------------------------------------------------------- */

		exports.inject = ["slots"];
		exports.apply = function apply(ctx) {
			ctx.effect(function () {
				var style = document.createElement("style");
				style.setAttribute("data-plugin", "dsh-desktop-pet");
				style.textContent = CSS;
				document.head.appendChild(style);
				return function () { style.remove(); };
			}, "desktop-pet: styles");

			// 每 48s 广播一次「自言自语」；卸载时清掉 interval
			ctx.effect(function () {
				var timer = setInterval(function () {
					if (typeof document !== "undefined" && document.visibilityState && document.visibilityState !== "visible") return;
					broadcastIdle();
				}, 48000);
				return function () { clearInterval(timer); };
			}, "desktop-pet: idle interval");

			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register(
					{ name: "shell.overlay", id: "desktop-pet", order: 10 },
					function () { return React.createElement(OrangeCat, null); },
				);
			});
		};

		return module.exports;
	},
});
