/**
 * dsh-file-upload — Client 半区（浏览器）。
 *
 * 在 conversation.chat.commandview 的 key='file' 处渲染 /file 命令卡片：
 *   「选择文件」按钮 → 隐藏的 <input type="file"> → 系统文件选择器 →
 *   FileReader.readAsDataURL 读成 base64 → 同源 POST /dsh-file-upload →
 *   显示「已上传：xxx (N 字节)」或错误；随后 GET 刷新本会话文件列表。
 *
 * 模块格式照 dsh-whale-pet：window.__ModuleLoader__.load({ id, factory })。
 * 不 import 任何 @deepseek-ai/* 包，React 从模块表 require('react') 获取。
 */
window.__ModuleLoader__.load({
	id: "@dsh-local/dsh-file-upload",
	factory: (require) => {
		const React = require("react");
		const h = React.createElement;
		const MAX_FILE_BYTES = 64 * 1024 * 1024;

		const CSS = `
.fu-card{display:flex;flex-direction:column;gap:8px;width:100%;box-sizing:border-box;padding:12px 14px;border:1px solid var(--dsw-alias-border-l2, rgba(128,128,128,.35));border-radius:var(--dsw-radius-md, 10px);background:var(--dsw-alias-bg-layer-1, rgba(127,127,127,.08));color:var(--dsw-alias-label-primary, inherit);font-size:13px;line-height:1.5;}
.fu-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}
.fu-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 180px;}
.fu-title{font-weight:600;font-size:13px;}
.fu-desc{color:var(--dsw-alias-label-secondary, inherit);font-size:12px;word-break:break-word;}
.fu-btn{flex:none;padding:6px 14px;border:none;border-radius:var(--dsw-radius-sm, 8px);background:var(--dsw-alias-state-business-primary, #4D6BFE);color:#fff;font-size:13px;font-weight:600;line-height:1.4;cursor:pointer;transition:filter .15s ease;}
.fu-btn:hover:not(:disabled){filter:brightness(1.1);}
.fu-btn:disabled{opacity:.55;cursor:default;}
.fu-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color, #4D6BFE);outline-offset:2px;}
.fu-status{font-size:12px;word-break:break-all;}
.fu-status[data-kind="ok"]{color:var(--dsw-alias-state-success-primary, #1f9d55);}
.fu-status[data-kind="error"]{color:var(--dsw-alias-state-error-primary, #d33);}
.fu-status[data-kind="uploading"]{color:var(--dsw-alias-label-secondary, inherit);}
.fu-files{display:flex;flex-direction:column;gap:4px;padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l2, rgba(128,128,128,.35));}
.fu-files-title{font-size:12px;color:var(--dsw-alias-label-secondary, inherit);}
.fu-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px;max-height:160px;overflow:auto;}
.fu-item{display:flex;align-items:baseline;gap:6px;font-size:12px;}
.fu-name{color:var(--dsw-alias-label-primary, inherit);word-break:break-all;}
.fu-meta{color:var(--dsw-alias-label-tertiary, inherit);white-space:nowrap;}
`;

		/** 上传/清单 URL；有 sessionId 时带上，Host 无参数时兜底最近活跃会话。 */
		function uploadUrl(sessionId) {
			return "/dsh-file-upload" + (sessionId ? "?sessionId=" + encodeURIComponent(sessionId) : "");
		}

		/** /file 命令卡片。props 含 slot 标准席（sessionId 等）与 ownerProps.node（命令数据）。 */
		function FileCard(props) {
			const node = props && props.node ? props.node : {};
			const outcome = node.outcome || null;
			const sessionId = props && typeof props.sessionId === "string" ? props.sessionId : "";
			const url = uploadUrl(sessionId);

			const [status, setStatus] = React.useState(null);
			const [files, setFiles] = React.useState(null);
			const [uploading, setUploading] = React.useState(false);
			const inputRef = React.useRef(null);

			// GET 清单，刷新「本会话已上传」列表；返回取消函数供 effect 清理。
			const refresh = React.useCallback(function () {
				let alive = true;
				fetch(url, { method: "GET", headers: { accept: "application/json" } })
					.then(function (res) {
						return res.json().catch(function () { return null; });
					})
					.then(function (data) {
						if (!alive) return;
						if (data && data.ok === true && Array.isArray(data.files)) setFiles(data.files);
					})
					.catch(function () {});
				return function () { alive = false; };
			}, [url]);

			React.useEffect(function () {
				return refresh();
			}, [refresh]);

			const onPick = React.useCallback(function () {
				if (inputRef.current) inputRef.current.click();
			}, []);

			const onFileChange = React.useCallback(function (event) {
				const input = event.currentTarget;
				const file = input.files && input.files[0];
				// 清空 value，保证下次选同一个文件也能触发 change。
				if (input.value !== undefined) input.value = "";
				if (!file) return;

				if (file.size > MAX_FILE_BYTES) {
					setStatus({ kind: "error", text: "文件超过 64MB 上限，无法上传：" + file.name });
					return;
				}

				setUploading(true);
				setStatus({ kind: "uploading", text: "正在上传：" + file.name + "…" });

				const reader = new FileReader();
				reader.onerror = function () {
					setUploading(false);
					setStatus({ kind: "error", text: "读取文件失败：" + file.name });
				};
				reader.onload = function () {
					const dataUrl = typeof reader.result === "string" ? reader.result : "";
					fetch(url, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ name: file.name, dataBase64: dataUrl }),
					})
						.then(function (res) {
							return res.json().catch(function () { return null; }).then(function (data) {
								return { res: res, data: data };
							});
						})
						.then(function (outcome2) {
							const data = outcome2.data;
							if (!outcome2.res.ok || !data || data.ok !== true) {
								const message = data && typeof data.error === "string" ? data.error : "HTTP " + outcome2.res.status;
								throw new Error(message);
							}
							const size = typeof data.size === "number" ? data.size : file.size;
							setUploading(false);
							setStatus({ kind: "ok", text: "已上传：" + (data.name || file.name) + " (" + size + " 字节)" });
							refresh();
						})
						.catch(function (err) {
							setUploading(false);
							setStatus({ kind: "error", text: "上传失败：" + (err && err.message ? err.message : String(err)) });
						});
				};
				reader.readAsDataURL(file);
			}, [url, refresh]);

			const description =
				outcome && typeof outcome.text === "string" && outcome.text.length > 0
					? outcome.text
					: "从设备选择文件，上传到本会话的临时目录。";
			const items = Array.isArray(files) ? files : [];

			return h("div", { className: "fu-card", "data-plugin": "dsh-file-upload" },
				h("div", { className: "fu-row" },
					h("div", { className: "fu-info" },
						h("div", { className: "fu-title" }, "上传文件"),
						h("div", { className: "fu-desc" }, description),
					),
					h("button", {
						type: "button",
						className: "fu-btn",
						disabled: uploading,
						onClick: onPick,
					}, uploading ? "上传中…" : "选择文件"),
					h("input", {
						type: "file",
						ref: inputRef,
						style: { display: "none" },
						onChange: onFileChange,
					}),
				),
				status
					? h("div", {
						className: "fu-status",
						"data-kind": status.kind,
						role: status.kind === "error" ? "alert" : "status",
					}, status.text)
					: null,
				items.length > 0
					? h("div", { className: "fu-files" },
						h("div", { className: "fu-files-title" }, "本会话已上传 " + items.length + " 个文件"),
						h("ul", { className: "fu-list" },
							items.map(function (entry, index) {
								return h("li", {
									key: String(entry && entry.name ? entry.name : "file") + ":" + index,
									className: "fu-item",
								},
									h("span", { className: "fu-name" }, entry && entry.name ? entry.name : "未命名"),
									h("span", { className: "fu-meta" }, "（" + String(entry && typeof entry.size === "number" ? entry.size : 0) + " 字节）"),
								);
							}),
						),
					)
					: null,
			);
		}

		return {
			inject: ["slots"],
			apply(ctx) {
				// 注入一次样式，卸载时移除。
				ctx.effect(function () {
					if (typeof document === "undefined") return;
					const style = document.createElement("style");
					style.setAttribute("data-plugin", "dsh-file-upload");
					style.textContent = CSS;
					document.head.appendChild(style);
					return function () { style.remove(); };
				}, "dsh-file-upload: styles");

				// keyed slot：按命令名 'file' 派发 /file 命令卡片。
				ctx.slots.inject("conversation.chat.commandview", function () {
					return ctx.slots.register({
						name: "conversation.chat.commandview",
						key: "file",
					}, FileCard);
				});
			},
		};
	},
});
