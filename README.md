# DSH Deck 设置插件

`dsh-deck-bridge` 是 Deck 的 DSH 设置插件：在 DSH 插件页显示为「DSH Deck」，提供 APP 设置入口，以及运行环境、通道和手机连接的设置行。

它只负责设置界面，不再内嵌其他插件。Deck 的三个插件各自独立维护、独立发版：

| 包 | 职责 |
|---|---|
| `dsh-deck-bridge` | Deck 设置页 |
| `dsh-deck-touch` | WebShell 触控导航 |
| `dsh-deck-phone` | 手机控制工具 |

0.4.0 起发布包里不再带 `dsh-deck-touch` / `dsh-deck-phone`：`package.json` 不声明子插件依赖，`cordis.patch.yml` 只插入 `dsh-deck-bridge` 自身。Deck 应用会分别安装这三个包，所以在 `package.json` 里加回依赖或 `bundleDependencies` 都会让三个插件重新耦合。

## 开发与发布

```sh
npm ci --omit=peer --ignore-scripts
npm test
```

推送与 `package.json` 版本一致的 `v` 标签，GitHub Actions 会先测试，再通过 npm Trusted Publishing 发布到 npm `latest` 并创建 GitHub Release。
