/**
 * dsh-draw-app 宿主半区：空操作。
 *
 * 绘制是纯浏览器行为（canvas + pointer events），不需要宿主往返，
 * 这样笔迹才跟手。全部逻辑在 lib/client.js。
 *
 * @returns {void}
 */
export const name = 'dsh-draw-app'
export function apply() {}
