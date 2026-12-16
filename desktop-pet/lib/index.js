/**
 * dsh-desktop-pet — 宿主半区（空操作）。
 *
 * 橘猫桌宠是纯浏览器行为：SVG 动画、拖拽、气泡、定时咕哝。
 * 没有宿主侧注册（无 commands / tools / webServer），所以这里只导出空的 apply；
 * 真正的逻辑在 lib/client.js，由 package.json 的 dsh.client 扫描自动注入。
 */
export const name = 'dsh-desktop-pet'
export function apply() {}
