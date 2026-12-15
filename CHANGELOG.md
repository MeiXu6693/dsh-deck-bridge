# 更新记录

## 0.5.1

- 修复「手机连接」长状态把标题挤成竖排：只带值文案的行尾最多占一半宽度，长文本在右侧换行。
- 在 Deck 设置里直接提供手机操作 / Shizuku / 无线调试入口：点击触发原生授权与连接动作，不再跳转原生「手机操作」页；手机连接面板也提供同一组入口。

## 0.5.0

- 恢复为组合包，但改用 DSH 官方 bundle 机制：`dependencies` + `bundleDependencies` 声明 `dsh-deck-touch` 0.2.5、`dsh-deck-phone` 0.2.0，`cordis.patch.yml` 插入三行。插件列表只出现一个「DSH Deck」，详情里可以逐行启停。
- 三个组件仍是独立仓库、独立版本：组合包只负责组装，不再把它们的源码当自己的代码维护。
- 0.4.0 是过渡版本（只发设置插件，靠 Deck 分别安装三包）；0.5.0 起由组合包统一带组件。
- 手机控制使用 `dsh-deck-phone` 0.2.0：peer 范围放宽到 `>=0.2.2-rc.5 <0.4.0`，避开 DSH 0.3.x 兼容性预检把 phone 行强制停用。

## 0.4.0

- 去掉组合包：`package.json` 不再声明 `dependencies` / `bundleDependencies`，`cordis.patch.yml` 只插入 `dsh-deck-bridge` 自身。
- `dsh-deck-touch` 与 `dsh-deck-phone` 改由 Deck 应用作为独立插件分别安装、分别升级，不再随本包发布。
- 插件更新项的显示名从「Deck 插件组合包」改成「Deck 插件」，并兼容旧宿主分开发送的 touch/phone 行。
