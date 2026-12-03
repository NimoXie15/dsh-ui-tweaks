/**
 * 「运行中会话置顶」的 Host 半边（空实现）。
 *
 * 这个条目存在的唯一目的：让插件页「包含的组件」里出现一个可独立启停的开关。
 * 真正的逻辑在客户端 bundle 里：客户端通过 remote.pluginInventory.list() 读本条目
 * （moduleName = @nimoxie/dsh-ui-tweaks/features/running-pin）的 enabled 状态，
 * 关闭时跳过置顶逻辑。
 */
export const name = "ui-tweaks-running-pin";

export function apply() {}
