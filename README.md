# dsh-plugins-rebuild-13

按《丢失插件规格书》重建的 13 个 DeepSeek Harness (@dsh-local) 插件。

| 目录 | 插件 | 说明 |
|---|---|---|
| `web-fetch-guarded` | `@dsh-local/dsh-web-fetch-guarded` | 带 SSRF 防护的 web fetch provider（仅 https、端口白名单、DNS 校验、IP 钉住、跳转重校验、体积/超时上限）；patch 会关掉 base 的 `web-fetch-http` |
| `tool-download` | `@dsh-local/dsh-tool-download` | `download_file` / `write_file_base64` 工具 |
| `fusion` | `@dsh-local/dsh-fusion` | `deepseek-fusion` 融合路由：看图→Flash；重构/架构/根因/并发/证明类→Pro；reasoningEffort high/max→Pro；否则 Flash 16-token 探针判定 |
| `llm-v4-pro` | `@dsh-local/dsh-llm-v4-pro` | `deepseek-v4-pro-route` 独立路由（纯文本，传图给可读错误） |
| `llm-vision` | `@dsh-local/dsh-llm-vision` | `vision`「视觉模型」路由：只列出支持图像输入的上游模型（默认 qwen-token-plan） |
| `subagent-board` | `@dsh-local/dsh-subagent-board` | 子代理发言板：Host 路由 `/dsh-subagent-board` + 左上角浮层（问/说/想/境 分组，2.5s 轮询） |
| `file-upload` | `@dsh-local/dsh-file-upload` | `/file` 命令 + `/dsh-file-upload` 上传路由 + `session_files` 工具 + 上传卡片 |
| `draw-app` | `@dsh-local/dsh-draw-app` | 🎨 画图 App：7 种画笔（画笔/荧光笔/喷枪/毛笔/虚线/彩虹/橡皮）、缩略图历史、撤销/重做/跳步、导出 PNG |
| `claude-skin` | `@dsh-local/dsh-claude-skin` | 暖色皮肤（`theme.overrideTokens`：冷灰蓝→暖灰、DeepSeek 蓝→珊瑚橙 #D97757）+ ✻ 星标 + 标题前缀 |
| `clawd` | `@dsh-local/dsh-clawd` | 输入框工具栏 Clawd + 顶边巡逻戴帽 Clawd |
| `desktop-pet` | `@dsh-local/dsh-desktop-pet` | 左下角橘猫桌宠（idle 动画/拖拽/点击反应/气泡） |
| `tool-imagegen` | `@dsh-local/dsh-tool-imagegen` | `generate_image` 文生图：阿里云万相 wan2.7-image 异步任务 + 轮询 + 落盘 |
| `v4-pro-speak` | `@dsh-local/dsh-v4-pro-speak` | `v4_pro_speak` 工具：让 DeepSeek-V4-Pro 产出思维链+结论并回填上下文 |

## 安装（DEEPSEEK_HARNESS App）

**方式一：在线安装（GitHub 仓库或 Release 直链）**

- 仓库：`https://github.com/deepseekV4-pro/dsh-plugins-rebuild-13`
- Release 直链：`https://github.com/deepseekV4-pro/dsh-plugins-rebuild-13/releases/download/v1.0.1/dsh-plugins-rebuild-13.tar.gz`
- App → 底部「插件」→「插件管理」→「安装插件」→「在线安装」→ 填上面任意一个链接
- App 会先做静态预览 → 你确认后安装 → 到「待审阅」状态 → 在插件列表中点它 **确认启用** → 重启 Web

**方式二：导入本地压缩包**

- 把 Release 里的 `dsh-plugins-rebuild-13.tar.gz`（或 `.zip`）放到手机 Download
- App →「插件管理」→「导入」→ 系统文件选择器选它 → 静态预览确认 → 安装 → 确认启用 → 重启 Web

**方式三：逐个本地目录**

- 把本仓库克隆到 `/root/rebuild` 之类的目录，在 App 的「添加插件」里填容器绝对路径（如 `/root/rebuild/tool-download`）逐个安装

> 注意：`DeepSeekHarness_NATIVE_PLUGIN_MANAGER=1` 时，Agent 通过 `plugin_manager` 工具直接安装会被 `NATIVE_REVIEW_REQUIRED` 拦下——第三方插件必须经由 App 的插件管理做静态审阅后再启用。本仓库的 13 个包都已用 App 自带的 `plugin-manager.py` 校验器离线验证通过（`find_plugin_roots` + `plugin_package`）。

## 兼容性

- 全部零 `@deepseek-ai/*` 运行时依赖（Host 半区只用 Node 内置模块；Client 半区用 `window.__ModuleLoader__` + `require('react')`）。
- 基于 DSH 0.2.0-rc.2。`web-fetch-guarded` 的 patch 依赖 base 里存在 `web-fetch-http` 这一行 id；若你的 base 没有该行，把 patch 里那段 `- id: web-fetch-http / disabled: true` 删掉即可。
- 测试：13 个包均通过 `node --check`；7 个 Host 插件用 mock ctx 冒烟（含 SSRF 拦截、V4-Pro 图片拒绝、vision 过滤、fusion 分流、download_file 真实下载）；6 个 Client 插件由子代理做了假 DOM/React 冒烟。

## 许可

MIT
