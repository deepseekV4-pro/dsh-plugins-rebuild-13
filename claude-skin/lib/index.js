/**
 * dsh-claude-skin — 宿主半区（空操作）。
 *
 * 皮肤是纯浏览器行为：token 覆盖、document.title 星标、侧栏 ✻ 点缀。
 * 没有宿主侧注册（无 commands / tools / webServer），所以这里只导出空的 apply；
 * 真正的逻辑在 lib/client.js，由 package.json 的 dsh.client 扫描自动注入。
 */
export const name = 'dsh-claude-skin'
export function apply() {}
