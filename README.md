# DSH Deck 插件组合包

Deck 安装 `dsh-deck-bridge@bundle`，DSH 的插件页将它显示为「DSH Deck」。组合包包含 Deck 设置、触控增强和手机控制。手机工具默认开启，可以在组合包详情中停用。

Touch 和 Phone 保持独立维护。更新子插件时，在这里调整 `package.json` 里的版本。新增子插件时，同时更新依赖、`bundleDependencies` 和 `cordis.patch.yml`。Deck 只查询组合包版本。

开发时运行 `npm ci --omit=peer --ignore-scripts` 和 `npm test`。推送与包版本一致的 `v` 标签，GitHub Actions 会测试组合包并通过 npm Trusted Publishing 发布到 `bundle` 标签。
