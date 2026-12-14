# DSH Deck 组合包

`dsh-deck-bridge` 是 Deck 的 DSH 组合包（bundle）。DSH 插件页只显示一个「DSH Deck」条目，详情里是三个独立插件行：

| 组件包 | 职责 |
|---|---|
| `dsh-deck-bridge` | Deck 设置页 |
| `dsh-deck-touch` | WebShell 触控导航 |
| `dsh-deck-phone` | 手机控制工具 |

三个组件仍是独立仓库、独立版本、独立发版。组合包只做组装，不复制它们的源码。

## 组合方式

照 DSH 官方组合包（例如 `@deepseek-ai/dsh-web-app`）的做法：

- `package.json` 的 `dependencies` 写上组件包：DSH 据此把 `cordis.patch.yml` 里 `insert` 的行重绑到本包目录解析；
- `bundleDependencies` 也写上组件包：npm 发布时把组件打进本包的 `node_modules/`，离线安装也能解析；
- `cordis.patch.yml` 用 `insert` 列出三行，插件页就能在一个组合包详情里逐行启停；
- 组件包不要再作为 profile 的顶层依赖安装，否则插件列表会多出同名条目。

发新版本时：先发组件包，再把这里的 `dependencies` 与 `bundleDependencies` 版本对齐，最后发组合包。

## 开发与发布

```sh
npm ci --omit=peer --ignore-scripts
npm test
```

推送与 `package.json` 版本一致的 `v` 标签，GitHub Actions 会先测试，再通过 npm Trusted Publishing 发布到 npm `latest` 并创建 GitHub Release。
