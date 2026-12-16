# DSH Deck 组合包

`dsh-deck-bridge` 是 Deck 的 DSH 组合包（bundle）。DSH 插件页只显示一个「DSH Deck」条目，详情里是三个独立插件行：

| 组件包 | 职责 |
|---|---|
| `dsh-deck-bridge` | Deck 设置页 |
| `dsh-deck-touch` | WebShell 触控导航 |
| `dsh-deck-phone` | 手机控制工具 |

三个组件仍是独立仓库、独立版本、独立发版。组合包只做组装，不复制它们的源码。

## 设置页

使用 DSH 导出的控件与设置主题变量。分组和行沿用 DSH 通用设置布局，禁止新增自定义类名、独立配色、图标和样式表，也不依赖宿主构建时生成的私有类名。

## 手机连接与授权

「手机连接」管理控制开关、能力和应用授权。「手机操作」在用户打开手机控制后才连接助手，也可展开「连接方式」选择 Shizuku 或无线调试。每次连接前重读授权，状态未知或已关闭时只显示设置面板。旧客户端没有提供的操作不会显示为可用按钮。

无线调试首次配对时，在系统中选择「使用配对码配对设备」，保持弹窗打开。若没有自动识别，请在 Deck 通知中输入六位码。配对端口和之后的连接端口由 Deck 分别查找，插件不收集配对码、IP 或端口。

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
