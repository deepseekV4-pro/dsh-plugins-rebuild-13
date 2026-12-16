/**
 * dsh-clawd — 宿主半区（空操作）。
 *
 * Clawd 是纯浏览器行为：输入框工具栏的按钮 + 顶边巡逻的浮层。
 * 没有宿主侧注册（无 commands / tools / webServer），所以这里只导出空的 apply；
 * 真正的逻辑在 lib/client.js，由 package.json 的 dsh.client 扫描自动注入。
 */
export const name = 'dsh-clawd'
export function apply() {}
