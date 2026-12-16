/**
 * dsh-draw-app — 浏览器半身（全部 UI 逻辑）。
 *
 * 模块格式：window.__ModuleLoader__.load({ id: 包名, factory(require) {...} })
 * 只 require('react')（浏览器模块表里的 seed），不 import 任何 @deepseek-ai/*。
 *
 * 结构：
 *   - shell.overlay 浮层里放一枚固定定位的「🎨 画图」按钮（右上角偏下）；
 *   - 点开是固定居中的画布窗口（可拖动标题栏、点遮罩 / Esc / 再点按钮关闭）；
 *   - 画布逻辑尺寸 720x540，按 devicePixelRatio 放大 backing store，CSS 自适应缩放；
 *   - 白底由容器 CSS 提供，绘制层保持透明：橡皮用 destination-out 擦出白纸，
 *     导出 PNG 时再铺一层白底，这样导出的图不会带上透明背景；
 *   - 历史记录保存每一笔的「工具 + 颜色 + 粗细 + 全部采样点（含时间戳）+ 随机种子」，
 *     缩略图在每笔结束时从主画布截图（小 canvas -> dataURL）；
 *     撤销/重做/跳回任意一步都是「清空画布 + 按历史重放」，
 *     喷枪/彩虹/毛笔都按固定种子与采样点重放，结果与实时绘制一致。
 */
window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-draw-app",
	factory: (require) => {
		const React = require("react");
		const h = React.createElement;
		const useState = React.useState;
		const useEffect = React.useEffect;
		const useRef = React.useRef;

		/* ---------------------------------------------------------------- */
		/* 常量                                                              */
		/* ---------------------------------------------------------------- */

		const BW = 720; // 画布逻辑宽
		const BH = 540; // 画布逻辑高

		const BRUSHES = [
			{ id: "pen", label: "画笔", icon: "✏️" },
			{ id: "highlighter", label: "荧光笔", icon: "🖍️" },
			{ id: "spray", label: "喷枪", icon: "💨" },
			{ id: "brush", label: "毛笔", icon: "🖌️" },
			{ id: "dash", label: "虚线", icon: "┄" },
			{ id: "rainbow", label: "彩虹", icon: "🌈" },
			{ id: "eraser", label: "橡皮", icon: "🧽" },
		];

		const COLORS = [
			"#1a1a1a",
			"#e5484d",
			"#f5a524",
			"#30a46c",
			"#3e8eff",
			"#8e4ec6",
			"#d97757",
			"#ff6bcb",
		];

		const SIZES = [4, 8, 16];

		const ACCENT = "#d97757";

		const CSS = `
.draw-fab{position:fixed;top:64px;right:20px;z-index:4600;display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(28,28,30,.92);color:#f5f5f7;font-size:13px;font-weight:600;line-height:1;cursor:pointer;box-shadow:0 8px 20px rgba(0,0,0,.35);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);user-select:none;-webkit-user-select:none;transition:transform .15s ease,border-color .15s ease,background .15s ease;}
.draw-fab:hover{transform:translateY(-1px);border-color:#d97757;background:#26262a;}
.draw-fab:active{transform:scale(.97);}
.draw-layer{position:fixed;top:0;right:0;bottom:0;left:0;inset:0;z-index:4500;}
.draw-backdrop{position:absolute;top:0;right:0;bottom:0;left:0;inset:0;background:rgba(0,0,0,.55);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);}
.draw-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;width:min(920px,94vw);max-height:94vh;background:#1c1c1e;color:#f2f2f7;border:1px solid #34343a;border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.55);overflow:hidden;font-size:13px;line-height:1.4;animation:draw-fade .16s ease-out;}
@keyframes draw-fade{from{opacity:0}to{opacity:1}}
.draw-header{display:flex;align-items:center;gap:10px;padding:11px 14px;background:#242428;border-bottom:1px solid #34343a;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;}
.draw-header:active{cursor:grabbing;}
.draw-title{font-size:15px;font-weight:700;color:#f5f5f7;white-space:nowrap;}
.draw-subtitle{flex:1;font-size:11px;color:#8e8e93;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.draw-close{margin-left:auto;width:28px;height:28px;padding:0;border-radius:8px;border:1px solid transparent;background:transparent;color:#c7c7cc;font-size:14px;line-height:1;cursor:pointer;display:grid;place-items:center;}
.draw-close:hover{background:#34343a;color:#fff;}
.draw-body{display:flex;flex-direction:column;gap:10px;padding:12px 14px 14px;overflow:auto;min-height:0;}
.draw-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;}
.draw-group{display:flex;align-items:center;gap:5px;flex-wrap:wrap;}
.draw-actions{margin-left:auto;}
.draw-tool{display:inline-flex;align-items:center;gap:4px;padding:5px 9px;border-radius:9px;border:1px solid #3a3a40;background:#2a2a2e;color:#e5e5ea;font-size:12px;line-height:1;cursor:pointer;transition:background .12s ease,border-color .12s ease;}
.draw-tool:hover{background:#34343a;}
.draw-tool.active{background:rgba(217,119,87,.18);border-color:#d97757;color:#ffd7c7;}
.draw-tool-icon{font-size:13px;line-height:1;}
.draw-swatch{width:22px;height:22px;padding:0;border-radius:50%;border:2px solid #3a3a40;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(255,255,255,.14);transition:transform .12s ease;}
.draw-swatch:hover{transform:scale(1.12);}
.draw-swatch.active{border-color:#f5f5f7;box-shadow:0 0 0 2px #d97757;}
.draw-size{display:inline-flex;align-items:center;gap:5px;padding:5px 8px;border-radius:9px;border:1px solid #3a3a40;background:#2a2a2e;color:#e5e5ea;font-size:11px;line-height:1;cursor:pointer;}
.draw-size:hover{background:#34343a;}
.draw-size.active{border-color:#d97757;background:rgba(217,119,87,.18);color:#ffd7c7;}
.draw-size-dot{display:inline-block;border-radius:50%;background:currentColor;}
.draw-btn{padding:6px 10px;border-radius:9px;border:1px solid #3a3a40;background:#2a2a2e;color:#e5e5ea;font-size:12px;line-height:1;cursor:pointer;white-space:nowrap;transition:background .12s ease,border-color .12s ease;}
.draw-btn:hover:not(:disabled){background:#34343a;border-color:#4a4a52;}
.draw-btn:disabled{opacity:.38;cursor:default;}
.draw-btn-primary{background:#d97757;border-color:#d97757;color:#1c1c1e;font-weight:700;}
.draw-btn-primary:hover:not(:disabled){background:#e58a6c;border-color:#e58a6c;}
.draw-canvas-wrap{position:relative;width:100%;max-width:720px;max-width:min(720px,max(280px,calc((100vh - 320px) * 4 / 3)));margin:0 auto;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.35),0 0 0 1px rgba(255,255,255,.08);}
.draw-canvas{display:block;width:100%;height:auto;background:#fff;touch-action:none;cursor:crosshair;}
.draw-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);padding:4px 12px;border-radius:999px;background:rgba(28,28,30,.72);color:#fff;font-size:11px;pointer-events:none;white-space:nowrap;}
.draw-history-wrap{display:flex;flex-direction:column;gap:6px;}
.draw-history-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;}
.draw-history-title{font-size:11px;color:#8e8e93;letter-spacing:.04em;}
.draw-status{font-size:11px;color:#8e8e93;}
.draw-history{display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;padding:2px 2px 6px;}
.draw-thumb{flex:0 0 auto;display:flex;flex-direction:column;align-items:center;gap:3px;padding:3px;border-radius:9px;border:2px solid transparent;background:#2a2a2e;cursor:pointer;transition:border-color .12s ease,opacity .12s ease;}
.draw-thumb:hover{border-color:#4a4a52;}
.draw-thumb.active{border-color:#d97757;}
.draw-thumb.future{opacity:.42;}
.draw-thumb.future:hover{opacity:.72;}
.draw-thumb-img{display:block;width:64px;height:48px;object-fit:cover;border-radius:5px;background:#fff;pointer-events:none;}
.draw-thumb-empty{display:grid;place-items:center;width:64px;height:48px;border-radius:5px;background:#fff;color:#9a9aa0;font-size:10px;pointer-events:none;}
.draw-thumb-label{font-size:10px;line-height:1;color:#b8b8c0;white-space:nowrap;}
.draw-fab:focus-visible,.draw-tool:focus-visible,.draw-btn:focus-visible,.draw-size:focus-visible,.draw-swatch:focus-visible,.draw-thumb:focus-visible,.draw-close:focus-visible{outline:2px solid ${ACCENT};outline-offset:2px;}
`;

		/* ---------------------------------------------------------------- */
		/* 纯函数工具                                                        */
		/* ---------------------------------------------------------------- */

		function clamp(value, min, max) {
			return Math.max(min, Math.min(max, value));
		}

		function distance(a, b) {
			const dx = b.x - a.x;
			const dy = b.y - a.y;
			return Math.sqrt(dx * dx + dy * dy);
		}

		function hexToRgb(hex) {
			let value = String(hex || "#000").replace("#", "");
			if (value.length === 3) {
				value = value[0] + value[0] + value[1] + value[1] + value[2] + value[2];
			}
			const num = parseInt(value, 16);
			if (!isFinite(num)) return { r: 0, g: 0, b: 0 };
			return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
		}

		function rgba(hex, alpha) {
			const c = hexToRgb(hex);
			return "rgba(" + c.r + "," + c.g + "," + c.b + "," + alpha + ")";
		}

		/** 固定种子 PRNG（mulberry32）：同一个种子 + 同一串调用顺序 => 同样的散点。 */
		function makeRng(seed) {
			let state = (seed >>> 0) || 1;
			return function next() {
				state = (state + 0x6d2b79f5) >>> 0;
				let t = state;
				t = Math.imul(t ^ (t >>> 15), t | 1);
				t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
				return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
			};
		}

		function nowMs() {
			return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
		}

		function brushLabel(id) {
			for (let i = 0; i < BRUSHES.length; i += 1) {
				if (BRUSHES[i].id === id) return BRUSHES[i].label;
			}
			return id;
		}

		/* ---------------------------------------------------------------- */
		/* 绘制引擎：实时绘制与历史重放共用同一套逻辑                          */
		/* ---------------------------------------------------------------- */

		/**
		 * 为一条笔画创建「画笔」。ctx 必须仍带着设备像素比变换（dpr scale）。
		 * 返回 { begin(point), add(point) }：begin 画一个圆点，add 画上一采样点到
		 * 新采样点之间的一段。重放时用同样的 stroke.points 顺序调用，结果一致。
		 */
		function createPainter(ctx, stroke) {
			const tool = stroke.tool;
			const base = stroke.size;
			const color = stroke.color;
			const rng = makeRng(stroke.seed || 1);
			const hueBase = (stroke.seed || 1) % 360;
			let dist = 0; // 沿笔画的累计长度（虚线相位 / 彩虹色相用）
			let last = null;
			let lastWidth = 0; // 毛笔上一段的线宽，用来平滑过渡

			function drawDot(point) {
				ctx.save();
				ctx.lineCap = "round";
				ctx.lineJoin = "round";

				if (tool === "highlighter") {
					ctx.fillStyle = rgba(color, 0.35);
					ctx.beginPath();
					ctx.arc(point.x, point.y, (base * 3) / 2, 0, Math.PI * 2);
					ctx.fill();
				} else if (tool === "spray") {
					ctx.fillStyle = color;
					ctx.globalAlpha = 0.55;
					for (let i = 0; i < 16; i += 1) {
						const angle = rng() * Math.PI * 2;
						const radius = Math.sqrt(rng()) * base * 2.2;
						const dotSize = 0.5 + rng() * 1.1;
						ctx.beginPath();
						ctx.arc(
							point.x + Math.cos(angle) * radius,
							point.y + Math.sin(angle) * radius,
							dotSize,
							0,
							Math.PI * 2,
						);
						ctx.fill();
					}
				} else if (tool === "rainbow") {
					ctx.fillStyle = "hsl(" + hueBase + ", 88%, 56%)";
					ctx.beginPath();
					ctx.arc(point.x, point.y, base / 2, 0, Math.PI * 2);
					ctx.fill();
				} else if (tool === "brush") {
					ctx.fillStyle = color;
					ctx.beginPath();
					ctx.arc(point.x, point.y, base, 0, Math.PI * 2);
					ctx.fill();
					lastWidth = base * 2;
				} else if (tool === "eraser") {
					ctx.globalCompositeOperation = "destination-out";
					ctx.fillStyle = "rgba(0,0,0,1)";
					ctx.beginPath();
					ctx.arc(point.x, point.y, (base * 2.6) / 2, 0, Math.PI * 2);
					ctx.fill();
				} else if (tool === "dash") {
					ctx.fillStyle = color;
					ctx.beginPath();
					ctx.arc(point.x, point.y, Math.max(0.8, base * 0.45), 0, Math.PI * 2);
					ctx.fill();
				} else {
					// pen（以及未知工具的兜底）：圆点
					ctx.fillStyle = color;
					ctx.beginPath();
					ctx.arc(point.x, point.y, base / 2, 0, Math.PI * 2);
					ctx.fill();
				}
				ctx.restore();
			}

			function drawSegment(a, b, len) {
				ctx.save();
				ctx.lineCap = "round";
				ctx.lineJoin = "round";

				if (tool === "pen") {
					ctx.strokeStyle = color;
					ctx.lineWidth = base;
					ctx.beginPath();
					ctx.moveTo(a.x, a.y);
					ctx.lineTo(b.x, b.y);
					ctx.stroke();
				} else if (tool === "highlighter") {
					ctx.strokeStyle = rgba(color, 0.35);
					ctx.lineWidth = base * 3;
					ctx.beginPath();
					ctx.moveTo(a.x, a.y);
					ctx.lineTo(b.x, b.y);
					ctx.stroke();
				} else if (tool === "dash") {
					ctx.strokeStyle = color;
					ctx.lineWidth = base;
					ctx.setLineDash([base * 1.6, base * 1.9]);
					ctx.lineDashOffset = -dist;
					ctx.beginPath();
					ctx.moveTo(a.x, a.y);
					ctx.lineTo(b.x, b.y);
					ctx.stroke();
				} else if (tool === "rainbow") {
					ctx.lineWidth = base;
					const steps = Math.max(1, Math.ceil(len / 4));
					for (let i = 0; i < steps; i += 1) {
						const t0 = i / steps;
						const t1 = (i + 1) / steps;
						const hue = Math.round((hueBase + (dist + len * t1) * 1.1) % 360);
						ctx.strokeStyle = "hsl(" + hue + ", 88%, 56%)";
						ctx.beginPath();
						ctx.moveTo(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0);
						ctx.lineTo(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1);
						ctx.stroke();
					}
				} else if (tool === "spray") {
					ctx.fillStyle = color;
					ctx.globalAlpha = 0.55;
					const radius = base * 2.2;
					const count = Math.max(6, Math.round(len * 1.1) + 4);
					for (let i = 0; i < count; i += 1) {
						const angle = rng() * Math.PI * 2;
						const rad = Math.sqrt(rng()) * radius;
						const mid = rng();
						const cx = a.x + (b.x - a.x) * mid + Math.cos(angle) * rad;
						const cy = a.y + (b.y - a.y) * mid + Math.sin(angle) * rad;
						const dotSize = 0.5 + rng() * 1.1;
						ctx.beginPath();
						ctx.arc(cx, cy, dotSize, 0, Math.PI * 2);
						ctx.fill();
					}
				} else if (tool === "brush") {
					// 速度感：线宽随速度变化（越快越细），相邻两段之间按距离插值过渡
					const dt = Math.max(1, (b.t || 0) - (a.t || 0));
					const speed = len / dt;
					const factor = clamp(1.45 - speed * 0.42, 0.38, 1.45);
					const from = lastWidth > 0 ? lastWidth : base * 2 * factor;
					const to = base * 2 * factor;
					const steps = Math.max(1, Math.ceil(len / 2.5));
					ctx.fillStyle = color;
					for (let i = 1; i <= steps; i += 1) {
						const t = i / steps;
						const width = from + (to - from) * t;
						const px = a.x + (b.x - a.x) * t;
						const py = a.y + (b.y - a.y) * t;
						ctx.beginPath();
						ctx.arc(px, py, Math.max(0.4, width / 2), 0, Math.PI * 2);
						ctx.fill();
					}
					lastWidth = to;
				} else if (tool === "eraser") {
					ctx.globalCompositeOperation = "destination-out";
					ctx.strokeStyle = "rgba(0,0,0,1)";
					ctx.lineWidth = base * 2.6;
					ctx.beginPath();
					ctx.moveTo(a.x, a.y);
					ctx.lineTo(b.x, b.y);
					ctx.stroke();
				}
				ctx.restore();
			}

			function begin(point) {
				last = point;
				drawDot(point);
			}

			function add(point) {
				if (!last) {
					begin(point);
					return;
				}
				const len = distance(last, point);
				drawSegment(last, point, len);
				dist += len;
				last = point;
			}

			return { begin: begin, add: add };
		}

		/** 按采样点顺序重放一整条笔画。 */
		function paintStroke(ctx, stroke) {
			const points = stroke.points || [];
			if (!points.length) return;
			const painter = createPainter(ctx, stroke);
			painter.begin(points[0]);
			for (let i = 1; i < points.length; i += 1) {
				painter.add(points[i]);
			}
		}

		/* ---------------------------------------------------------------- */
		/* React 组件                                                        */
		/* ---------------------------------------------------------------- */

		function DrawApp() {
			const [open, setOpen] = useState(false);
			const [tool, setTool] = useState("pen");
			const [color, setColor] = useState(COLORS[0]);
			const [size, setSize] = useState(SIZES[1]);
			const [pos, setPos] = useState(null);
			const [ui, setUi] = useState({ steps: 0, pointer: 0, thumbs: [null] });

			const canvasRef = useRef(null);
			const ctxRef = useRef(null);
			const historyRef = useRef([]); // 每一步：{ tool, color, size, seed, points } 或 { kind: 'clear' }
			const pointerRef = useRef(0); // 当前已应用的步数（0 = 空白）
			const thumbsRef = useRef([null]); // thumbs[i] = 第 i 步的缩略 dataURL（0 为空白）
			const activeRef = useRef(null); // 正在画的那一笔 { stroke, painter, pointerId }
			const dragRef = useRef(null); // 标题栏拖动起始偏移
			const panelRef = useRef(null);
			const seedRef = useRef(20261127); // 每笔的随机种子来源

			/* ---------------- 生命周期 ---------------- */

			// 初始化画布 backing store（含 devicePixelRatio 缩放）。
			// 画布窗口一直挂载（关闭只是 display:none），所以重开窗口笔迹还在。
			useEffect(function () {
				const canvas = canvasRef.current;
				if (!canvas) return undefined;
				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				canvas.width = Math.round(BW * dpr);
				canvas.height = Math.round(BH * dpr);
				const context = canvas.getContext("2d");
				if (context) context.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctxRef.current = context;
				redrawTo(pointerRef.current);
				return function () {
					activeRef.current = null;
					ctxRef.current = null;
				};
			}, []);

			// Esc 关闭窗口（仅打开时监听）。
			useEffect(function () {
				if (!open) return undefined;
				function onKeyDown(event) {
					if (event.key === "Escape") closeModal();
				}
				window.addEventListener("keydown", onKeyDown);
				return function () {
					window.removeEventListener("keydown", onKeyDown);
				};
			}, [open]);

			/* ---------------- 画布与历史 ---------------- */

			function clearCanvas() {
				const canvas = canvasRef.current;
				const context = ctxRef.current;
				if (!canvas || !context) return;
				context.save();
				context.setTransform(1, 0, 0, 1, 0, 0);
				context.clearRect(0, 0, canvas.width, canvas.height);
				context.restore();
			}

			/** 清空画布并从历史重放到第 count 步。 */
			function redrawTo(count) {
				const context = ctxRef.current;
				if (!context) return;
				clearCanvas();
				const history = historyRef.current;
				const total = Math.max(0, Math.min(count, history.length));
				for (let i = 0; i < total; i += 1) {
					const step = history[i];
					if (step.kind === "clear") {
						clearCanvas();
						continue;
					}
					context.save();
					paintStroke(context, step);
					context.restore();
				}
			}

			function syncUi() {
				setUi({
					steps: historyRef.current.length,
					pointer: pointerRef.current,
					thumbs: thumbsRef.current.slice(),
				});
			}

			/** 从当前可见画布截一张 72x54 的白底缩略图（dataURL）。 */
			function makeThumb() {
				const source = canvasRef.current;
				const tiny = document.createElement("canvas");
				tiny.width = 72;
				tiny.height = 54;
				const tinyCtx = tiny.getContext("2d");
				if (!tinyCtx) return null;
				tinyCtx.fillStyle = "#ffffff";
				tinyCtx.fillRect(0, 0, 72, 54);
				if (source) {
					try {
						tinyCtx.drawImage(source, 0, 0, 72, 54);
					} catch (err) {
						/* 截图失败不影响绘制 */
					}
				}
				try {
					return tiny.toDataURL("image/png");
				} catch (err) {
					return null;
				}
			}

			/** 把一笔（或一次清空）写进历史：截断当前步之后的「未来」，再追加。 */
			function commitStep(step) {
				const history = historyRef.current.slice(0, pointerRef.current);
				const thumbs = thumbsRef.current.slice(0, pointerRef.current + 1);
				history.push(step);
				historyRef.current = history;
				pointerRef.current = history.length;
				thumbs.push(makeThumb());
				thumbsRef.current = thumbs;
				syncUi();
			}

			/** 结束进行中的那一笔（关窗口等场景兜底提交，避免卡住）。 */
			function flushActive() {
				const active = activeRef.current;
				if (!active) return;
				activeRef.current = null;
				commitStep(active.stroke);
			}

			function undo() {
				flushActive();
				if (pointerRef.current <= 0) return;
				pointerRef.current -= 1;
				redrawTo(pointerRef.current);
				syncUi();
			}

			function redo() {
				flushActive();
				if (pointerRef.current >= historyRef.current.length) return;
				pointerRef.current += 1;
				redrawTo(pointerRef.current);
				syncUi();
			}

			/** 跳回任意一步（也能跳到「未来」的某一步）。 */
			function jumpTo(index) {
				flushActive();
				const target = clamp(index, 0, historyRef.current.length);
				if (target === pointerRef.current) return;
				pointerRef.current = target;
				redrawTo(target);
				syncUi();
			}

			/** 清空：作为历史里的一步（可撤销），而不是直接抹掉历史。 */
			function clearAll() {
				flushActive();
				clearCanvas();
				commitStep({ kind: "clear" });
			}

			/** 导出 PNG：铺白底后把绘制层合进去，触发浏览器下载。 */
			function exportPng() {
				flushActive();
				const source = canvasRef.current;
				if (!source) return;
				const out = document.createElement("canvas");
				out.width = source.width;
				out.height = source.height;
				const outCtx = out.getContext("2d");
				if (!outCtx) return;
				outCtx.fillStyle = "#ffffff";
				outCtx.fillRect(0, 0, out.width, out.height);
				outCtx.drawImage(source, 0, 0);
				let url = "";
				try {
					url = out.toDataURL("image/png");
				} catch (err) {
					return;
				}
				const stamp = new Date();
				function pad(n) {
					return n < 10 ? "0" + n : "" + n;
				}
				const name =
					"dsh-draw-" +
					stamp.getFullYear() +
					pad(stamp.getMonth() + 1) +
					pad(stamp.getDate()) +
					"-" +
					pad(stamp.getHours()) +
					pad(stamp.getMinutes()) +
					pad(stamp.getSeconds()) +
					".png";
				const link = document.createElement("a");
				link.href = url;
				link.download = name;
				link.rel = "noopener";
				link.style.display = "none";
				document.body.appendChild(link);
				try {
					link.click();
				} finally {
					link.remove();
				}
			}

			/* ---------------- 指针绘制 ---------------- */

			function localPoint(clientX, clientY, timeStamp) {
				const canvas = canvasRef.current;
				if (!canvas) return null;
				const rect = canvas.getBoundingClientRect();
				const rectW = rect.width || BW;
				const rectH = rect.height || BH;
				let t = nowMs();
				// 事件时间戳与 performance.now 同一时基时才采用，拿不到就退回当前时间
				if (
					typeof timeStamp === "number" &&
					timeStamp > 0 &&
					Math.abs(timeStamp - t) < 1000
				) {
					t = timeStamp;
				}
				return {
					x: clamp(((clientX - rect.left) / rectW) * BW, 0, BW),
					y: clamp(((clientY - rect.top) / rectH) * BH, 0, BH),
					t: t,
				};
			}

			function onCanvasPointerDown(event) {
				if (event.pointerType === "mouse" && event.button !== 0) return;
				if (activeRef.current) return;
				const canvas = canvasRef.current;
				const context = ctxRef.current;
				if (!canvas || !context) return;
				const point = localPoint(event.clientX, event.clientY, event.timeStamp);
				if (!point) return;
				event.preventDefault();
				try {
					canvas.setPointerCapture(event.pointerId);
				} catch (err) {
					/* 某些环境不支持捕获，不影响绘制 */
				}
				seedRef.current = (Math.imul(seedRef.current, 1664525) + 1013904223) >>> 0;
				const stroke = {
					tool: tool,
					color: color,
					size: size,
					seed: seedRef.current || 1,
					points: [point],
				};
				const painter = createPainter(context, stroke);
				context.save();
				painter.begin(point);
				context.restore();
				activeRef.current = { stroke: stroke, painter: painter, pointerId: event.pointerId };
			}

			function onCanvasPointerMove(event) {
				const active = activeRef.current;
				if (!active || active.pointerId !== event.pointerId) return;
				const context = ctxRef.current;
				if (!context) return;
				event.preventDefault();
				const native = event.nativeEvent || event;
				let list = null;
				if (native && typeof native.getCoalescedEvents === "function") {
					try {
						list = native.getCoalescedEvents();
					} catch (err) {
						list = null;
					}
				}
				if (!list || !list.length) list = [native];
				context.save();
				for (let i = 0; i < list.length; i += 1) {
					const item = list[i];
					if (!item || typeof item.clientX !== "number" || typeof item.clientY !== "number") continue;
					const point = localPoint(
						item.clientX,
						item.clientY,
						typeof item.timeStamp === "number" ? item.timeStamp : event.timeStamp,
					);
					if (!point) continue;
					active.stroke.points.push(point);
					active.painter.add(point);
				}
				context.restore();
			}

			function onCanvasPointerUp(event) {
				const active = activeRef.current;
				if (!active || active.pointerId !== event.pointerId) return;
				event.preventDefault();
				activeRef.current = null;
				const canvas = canvasRef.current;
				if (canvas) {
					try {
						canvas.releasePointerCapture(event.pointerId);
					} catch (err) {
						/* 已释放则忽略 */
					}
				}
				commitStep(active.stroke);
			}

			/* ---------------- 窗口开关与拖动 ---------------- */

			function closeModal() {
				flushActive();
				setOpen(false);
			}

			function toggleOpen() {
				if (open) closeModal();
				else setOpen(true);
			}

			function onHeaderPointerDown(event) {
				if (event.pointerType === "mouse" && event.button !== 0) return;
				const target = event.target;
				if (target && typeof target.closest === "function" && target.closest("button")) return;
				const panel = panelRef.current;
				if (!panel) return;
				const rect = panel.getBoundingClientRect();
				dragRef.current = {
					offsetX: event.clientX - rect.left,
					offsetY: event.clientY - rect.top,
				};
				try {
					event.currentTarget.setPointerCapture(event.pointerId);
				} catch (err) {
					/* ignore */
				}
				event.preventDefault();
			}

			function onHeaderPointerMove(event) {
				const drag = dragRef.current;
				if (!drag) return;
				const panel = panelRef.current;
				if (!panel) return;
				event.preventDefault();
				const viewW = window.innerWidth || 1280;
				const viewH = window.innerHeight || 800;
				const panelW = panel.offsetWidth || 720;
				// 至少留 96px 在屏幕里，标题栏永远拖得回来
				const x = clamp(event.clientX - drag.offsetX, 96 - panelW, viewW - 96);
				const y = clamp(event.clientY - drag.offsetY, 0, Math.max(0, viewH - 56));
				setPos({ x: x, y: y });
			}

			function onHeaderPointerUp(event) {
				if (!dragRef.current) return;
				dragRef.current = null;
				try {
					event.currentTarget.releasePointerCapture(event.pointerId);
				} catch (err) {
					/* ignore */
				}
			}

			/* ---------------- 渲染 ---------------- */

			const panelStyle = pos
				? { left: pos.x + "px", top: pos.y + "px", transform: "none" }
				: undefined;

			let statusText = brushLabel(tool) + " · " + size + "px";
			if (ui.pointer < ui.steps) {
				statusText += " · 已回退到第 " + ui.pointer + " 步（可重做或点缩略图跳回）";
			} else {
				statusText += " · 共 " + ui.steps + " 步";
			}

			return h(
				"div",
				{ className: "draw-app" },
				// 浮动按钮：固定在右上角偏下；打开窗口后仍在遮罩上方，可再点一次关闭
				h(
					"button",
					{
						type: "button",
						className: "draw-fab",
						title: "打开 / 关闭画图窗口",
						"aria-label": "打开或关闭画图窗口",
						onClick: toggleOpen,
					},
					"🎨 画图",
				),
				// 画布窗口：始终挂载，关闭时 display:none，这样笔迹与历史不会丢
				h(
					"div",
					{
						className: "draw-layer",
						style: open ? undefined : { display: "none" },
					},
					h("div", {
						className: "draw-backdrop",
						onPointerDown: function (event) {
							if (event.target === event.currentTarget) closeModal();
						},
					}),
					h(
						"div",
						{
							ref: panelRef,
							className: "draw-panel",
							role: "dialog",
							"aria-modal": "true",
							"aria-label": "画图画布",
							style: panelStyle,
						},
						// 标题栏（可拖动移动窗口，双击复位居中）
						h(
							"div",
							{
								className: "draw-header",
								title: "拖动标题栏移动窗口，双击回到居中",
								onPointerDown: onHeaderPointerDown,
								onPointerMove: onHeaderPointerMove,
								onPointerUp: onHeaderPointerUp,
								onPointerCancel: onHeaderPointerUp,
								onDoubleClick: function () {
									setPos(null);
								},
							},
							h("span", { className: "draw-title" }, "🎨 画图"),
							h(
								"span",
								{ className: "draw-subtitle" },
								"7 种画笔 · 笔画历史 · 导出 PNG",
							),
							h(
								"button",
								{
									type: "button",
									className: "draw-close",
									title: "关闭画图窗口（画布内容保留）",
									"aria-label": "关闭画图窗口",
									onPointerDown: function (event) {
										event.stopPropagation();
									},
									onClick: function (event) {
										event.stopPropagation();
										closeModal();
									},
								},
								"✕",
							),
						),
						// 主体：工具栏 → 画布 → 历史缩略图
						h(
							"div",
							{ className: "draw-body" },
							h(
								"div",
								{ className: "draw-toolbar" },
								// 7 种画笔
								h(
									"div",
									{ className: "draw-group" },
									BRUSHES.map(function (brush) {
										const active = tool === brush.id;
										return h(
											"button",
											{
												key: brush.id,
												type: "button",
												className: "draw-tool" + (active ? " active" : ""),
												title: brush.label,
												"aria-pressed": active,
												onClick: function () {
													setTool(brush.id);
												},
											},
											h("span", { className: "draw-tool-icon" }, brush.icon),
											h("span", { className: "draw-tool-name" }, brush.label),
										);
									}),
								),
								// 颜色预设
								h(
									"div",
									{ className: "draw-group" },
									COLORS.map(function (value) {
										const active = color === value;
										return h("button", {
											key: value,
											type: "button",
											className: "draw-swatch" + (active ? " active" : ""),
											title: "颜色 " + value,
											"aria-label": "颜色 " + value,
											"aria-pressed": active,
											style: { background: value },
											onClick: function () {
												setColor(value);
											},
										});
									}),
								),
								// 3 档粗细
								h(
									"div",
									{ className: "draw-group" },
									SIZES.map(function (value) {
										const active = size === value;
										const dotSize = Math.max(4, Math.min(14, value / 2 + 3));
										return h(
											"button",
											{
												key: value,
												type: "button",
												className: "draw-size" + (active ? " active" : ""),
												title: "粗细 " + value + "px",
												"aria-pressed": active,
												onClick: function () {
													setSize(value);
												},
											},
											h("span", {
												className: "draw-size-dot",
												style: { width: dotSize + "px", height: dotSize + "px" },
											}),
											h("span", null, value + "px"),
										);
									}),
								),
								// 操作按钮
								h(
									"div",
									{ className: "draw-group draw-actions" },
									h(
										"button",
										{
											type: "button",
											className: "draw-btn",
											title: "撤销上一步",
											disabled: ui.pointer <= 0,
											onClick: undo,
										},
										"↶ 撤销",
									),
									h(
										"button",
										{
											type: "button",
											className: "draw-btn",
											title: "重做下一步",
											disabled: ui.pointer >= ui.steps,
											onClick: redo,
										},
										"↷ 重做",
									),
									h(
										"button",
										{
											type: "button",
											className: "draw-btn",
											title: "清空画布（算作一步，可撤销）",
											onClick: clearAll,
										},
										"🗑 清空",
									),
									h(
										"button",
										{
											type: "button",
											className: "draw-btn draw-btn-primary",
											title: "把当前画布导出为 PNG 图片",
											onClick: exportPng,
										},
										"⬇ 导出 PNG",
									),
								),
							),
							// 画布（白纸由容器提供，绘制层透明以支持橡皮）
							h(
								"div",
								{ className: "draw-canvas-wrap" },
								h("canvas", {
									ref: canvasRef,
									className: "draw-canvas",
									style: { cursor: tool === "eraser" ? "cell" : "crosshair" },
									onPointerDown: onCanvasPointerDown,
									onPointerMove: onCanvasPointerMove,
									onPointerUp: onCanvasPointerUp,
									onPointerCancel: onCanvasPointerUp,
									onLostPointerCapture: onCanvasPointerUp,
									onContextMenu: function (event) {
										event.preventDefault();
									},
								}),
								ui.steps === 0
									? h("div", { className: "draw-hint" }, "按住鼠标或手指拖动即可作画")
									: null,
							),
							// 笔画历史（缩略图条）
							h(
								"div",
								{ className: "draw-history-wrap" },
								h(
									"div",
									{ className: "draw-history-head" },
									h(
										"span",
										{ className: "draw-history-title" },
										"笔画历史 · 点击缩略图跳回该步",
									),
									h("span", { className: "draw-status" }, statusText),
								),
								h(
									"div",
									{ className: "draw-history" },
									ui.thumbs.map(function (src, index) {
										const isActive = index === ui.pointer;
										const isFuture = index > ui.pointer;
										return h(
											"button",
											{
												key: "step-" + index,
												type: "button",
												className:
													"draw-thumb" +
													(isActive ? " active" : "") +
													(isFuture ? " future" : ""),
												title:
													index === 0
														? "回到空白画布"
														: "跳回第 " + index + " 步",
												onClick: function () {
													jumpTo(index);
												},
											},
											src
												? h("img", {
														className: "draw-thumb-img",
														src: src,
														alt: "第 " + index + " 步缩略图",
														draggable: false,
													})
												: h(
														"span",
														{ className: "draw-thumb-empty" },
														"空白",
													),
											h(
												"span",
												{ className: "draw-thumb-label" },
												index === 0 ? "开始" : "第 " + index + " 步",
											),
										);
									}),
								),
							),
						),
					),
				),
			);
		}

		/* ---------------------------------------------------------------- */
		/* 插件注册                                                          */
		/* ---------------------------------------------------------------- */

		function apply(ctx) {
			// 样式表：只在插件生效期间存在，清理时移除
			ctx.effect(function () {
				const style = document.createElement("style");
				style.setAttribute("data-plugin", "dsh-draw-app");
				style.textContent = CSS;
				document.head.appendChild(style);
				return function () {
					style.remove();
				};
			}, "draw-app: styles");

			// shell.overlay 是 root 作用域的浮层；按钮和画布窗口都在这个固定定位的组件里
			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register(
					{ name: "shell.overlay", id: "dsh-draw-app", order: 20 },
					DrawApp,
				);
			});
		}

		return {
			inject: ["slots"],
			apply: apply,
		};
	},
});
