# 更新记录

## 0.4.0

- 去掉组合包：`package.json` 不再声明 `dependencies` / `bundleDependencies`，`cordis.patch.yml` 只插入 `dsh-deck-bridge` 自身。
- `dsh-deck-touch` 与 `dsh-deck-phone` 改由 Deck 应用作为独立插件分别安装、分别升级，不再随本包发布。
- 插件更新项的显示名从「Deck 插件组合包」改成「Deck 插件」，并兼容旧宿主分开发送的 touch/phone 行。
