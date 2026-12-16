/**
 * dsh-claude-skin — 浏览器半身（暖色调皮肤 + ✻ 星标 + 浏览器标题）。
 *
 * 模块格式：window.__ModuleLoader__.load({ id: 包名, factory(require) {...} })
 * 只 require('react')（浏览器模块表里的 seed），不 import 任何 @deepseek-ai/*。
 *
 * 三件事：
 *   1) 暖色调：ctx.theme.overrideTokens 叠一层 token，把
 *      --dsw-static-neutral-bluish-* 冷灰蓝阶换成 Anthropic 暖灰，
 *      把 --dsw-static-deepseek-* 蓝色强调换成珊瑚橙 #D97757。
 *      原始主题定义不动，这层是一个可撤销的 override 层（disposer 交给 ctx.effect）。
 *   2) 浏览器标题：document.title 前加 ✻ 前缀；ui-layout 的 DocumentTitle 会在
 *      会话切换时重写标题，所以挂一个 MutationObserver 持续补星标，卸载时还原。
 *   3) 视觉点缀：shell.overlay 里固定定位在左下角的一枚静态 ✻（pointer-events:none，
 *      不抢戏、不挡点击；侧栏底部留白区）。
 */
window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-claude-skin",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		var React = require("react");

		/* ---------------------------------------------------------------- */
		/* ✻ 星标                                                            */
		/* ---------------------------------------------------------------- */

		var STAR = "✻";
		var STAR_CLASS = "dsh-claude-skin-star";

		/* ---------------------------------------------------------------- */
		/* 暖色 token 层                                                     */
		/* ---------------------------------------------------------------- */

		// 每个值必须是 { light, dark } 二元组：theme.overrideTokens 的
		// validateOverrides 会拒绝裸字符串（单值在换配色方案后会看不清）。
		function both(hex) {
			return { light: hex, dark: hex };
		}

		// 名字逐个核对过 dsh-client-ui-theme/lib/client.js 里
		// design_platform_css_default 的 body 色阶定义：
		//   --dsw-static-neutral-bluish-* 共 19 个（00/50/60/75/100/150/200/300/
		//     400/500/600/700/750/800/850/875/900/950/1000），
		//   --dsw-static-deepseek-* 共 11 个（50/100/200/300/400/450/500/600/
		//     700-delete/800/900）。两组在浅色与深色下是同一套色阶值，
		//   所以除了 60（浅色 #f5f6f7 / 深色 #f9fafb）沿用两种取值外，
		//   其余都取同一个暖色值，明度梯队与原色阶对齐。
		var WARM_TOKENS = {
			// Anthropic 暖灰（替代冷灰蓝）
			"--dsw-static-neutral-bluish-00": both("#FFFFFF"),
			"--dsw-static-neutral-bluish-50": both("#FAF9F5"),
			"--dsw-static-neutral-bluish-60": { light: "#F5F4EC", dark: "#FAF9F5" },
			"--dsw-static-neutral-bluish-75": both("#F2F0E8"),
			"--dsw-static-neutral-bluish-100": both("#EEEBE3"),
			"--dsw-static-neutral-bluish-150": both("#E8E6DD"),
			"--dsw-static-neutral-bluish-200": both("#E2E0D6"),
			"--dsw-static-neutral-bluish-300": both("#D3D1C6"),
			"--dsw-static-neutral-bluish-400": both("#B4B1A5"),
			"--dsw-static-neutral-bluish-500": both("#98948A"),
			"--dsw-static-neutral-bluish-600": both("#827E74"),
			"--dsw-static-neutral-bluish-700": both("#645F56"),
			"--dsw-static-neutral-bluish-750": both("#454138"),
			"--dsw-static-neutral-bluish-800": both("#37342D"),
			"--dsw-static-neutral-bluish-850": both("#2C2A25"),
			"--dsw-static-neutral-bluish-875": both("#242320"),
			"--dsw-static-neutral-bluish-900": both("#1C1B17"),
			"--dsw-static-neutral-bluish-950": both("#161511"),
			"--dsw-static-neutral-bluish-1000": both("#0F0E0B"),

			// 蓝色强调 → 珊瑚橙 #D97757（Anthropic clay）
			"--dsw-static-deepseek-50": both("#FDF2ED"),
			"--dsw-static-deepseek-100": both("#FBE6DD"),
			"--dsw-static-deepseek-200": both("#F7D3C3"),
			"--dsw-static-deepseek-300": both("#F1BAA3"),
			"--dsw-static-deepseek-400": both("#E89C80"),
			"--dsw-static-deepseek-450": both("#E1896A"),
			"--dsw-static-deepseek-500": both("#D97757"),
			"--dsw-static-deepseek-600": both("#B85F43"),
			"--dsw-static-deepseek-700-delete": both("#9A4B31"),
			"--dsw-static-deepseek-800": both("#6F3A2A"),
			"--dsw-static-deepseek-900": both("#4C2B20"),
		};

		// 运行时核对：只覆盖当前确实存在的 token 名。静态色阶定义在 <body> 上，
		// 所以从 body 的 computed style 读。若一个都读不到（主题样式表还没就位），
		// 就整层照发——否则皮肤会静默失效。
		function pickExistingTokens() {
			var names = Object.keys(WARM_TOKENS);
			var present = [];
			var body = typeof document !== "undefined" ? document.body : null;
			if (body !== null && typeof getComputedStyle === "function") {
				try {
					var computed = getComputedStyle(body);
					for (var i = 0; i < names.length; i += 1) {
						if (computed.getPropertyValue(names[i]).trim().length > 0) present.push(names[i]);
					}
				} catch (err) {
					present = [];
				}
			}
			if (present.length === 0) return WARM_TOKENS;
			var picked = {};
			for (var j = 0; j < present.length; j += 1) picked[present[j]] = WARM_TOKENS[present[j]];
			if (present.length !== names.length && typeof console !== "undefined" && console.info) {
				var missing = [];
				for (var k = 0; k < names.length; k += 1) {
					if (present.indexOf(names[k]) === -1) missing.push(names[k]);
				}
				console.info("[claude-skin] 当前主题里没有这些 token，已跳过：" + missing.join(", "));
			}
			return picked;
		}

		/* ---------------------------------------------------------------- */
		/* 样式                                                              */
		/* ---------------------------------------------------------------- */

		var CSS = [
			// 左下角那枚静态 ✻：不抢戏的小点缀，呼吸式明暗。
			// 珊瑚橙来自 --dsw-static-deepseek-500（正好被上面那层 token 覆盖成 #D97757）。
			"." + STAR_CLASS + "{position:fixed;left:10px;bottom:4px;z-index:2900;display:block;font-family:var(--dsh-font-sans,system-ui,sans-serif);font-size:11px;line-height:1;color:var(--dsw-static-deepseek-500);opacity:.55;pointer-events:none;user-select:none;-webkit-user-select:none;}",
			"@keyframes dsh-claude-skin-breathe{0%,100%{opacity:.35;transform:scale(.94)}50%{opacity:.7;transform:scale(1.08)}}",
			"@media (prefers-reduced-motion:no-preference){." + STAR_CLASS + "{animation:dsh-claude-skin-breathe 6s ease-in-out infinite;transform-origin:50% 50%;}}",
		].join("\n");

		/* ---------------------------------------------------------------- */
		/* 组件                                                              */
		/* ---------------------------------------------------------------- */

		// shell.overlay 的占用者：左下角一枚静态 ✻（fixed + pointer-events:none）。
		function StarAccent() {
			return React.createElement("span", {
				className: STAR_CLASS,
				"aria-hidden": "true",
			}, STAR);
		}

		/* ---------------------------------------------------------------- */
		/* 浏览器标题星标                                                    */
		/* ---------------------------------------------------------------- */

		function decorateTitle() {
			var baseTitle = document.title;

			function sync() {
				var current = document.title;
				if (current.indexOf(STAR) === 0) return;
				baseTitle = current;
				document.title = STAR + " " + current;
			}

			sync();

			// ui-layout 的 DocumentTitle 在会话切换时重写 document.title，
			// 监听 <head> 把星标补回去（我们自己的写入会再次触发监听，
			// 但 sync 看到已有前缀直接返回，不会绕圈）。
			var target = document.head || document.documentElement;
			var observer = new MutationObserver(function () { sync(); });
			observer.observe(target, { childList: true, subtree: true, characterData: true });

			return function () {
				observer.disconnect();
				var current = document.title;
				if (current.indexOf(STAR) === 0) document.title = baseTitle;
			};
		}

		/* ---------------------------------------------------------------- */
		/* 插件入口                                                          */
		/* ---------------------------------------------------------------- */

		exports.inject = ["slots", "theme"];
		exports.apply = function apply(ctx) {
			// 1) token 层：disposer 交给 ctx.effect，卸载时自动撤掉这层覆盖，恢复原色。
			ctx.effect(function () {
				return ctx.theme.overrideTokens("claude-skin", pickExistingTokens());
			}, "claude-skin: warm token layer");

			// 2) 样式 <style>
			ctx.effect(function () {
				var style = document.createElement("style");
				style.setAttribute("data-plugin", "dsh-claude-skin");
				style.textContent = CSS;
				document.head.appendChild(style);
				return function () { style.remove(); };
			}, "claude-skin: styles");

			// 3) 浏览器标题 ✻（含 observer 清理与标题还原）
			ctx.effect(decorateTitle, "claude-skin: title star");

			// 4) 左下角小星标
			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register(
					{ name: "shell.overlay", id: "claude-skin-star", order: 2 },
					function () { return React.createElement(StarAccent, null); },
				);
			});
		};

		return module.exports;
	},
});
