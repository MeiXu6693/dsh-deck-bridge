# Android Use 组合包

`dsh-deck-bridge` 是 Android Use 的 DSH 组合包（bundle）。DSH 插件页只显示一个「Android Use」条目，详情里是四个独立插件行（旧 Phone 默认停用）：

| 组件包 | 职责 |
|---|---|
| `dsh-deck-bridge` | Deck 设置页与接管/授权卡片 |
| `dsh-deck-touch` | WebShell 触控导航 |
| `dsh-cua-android` | Android Use 的 Computer Use 提供方与 Deck 手机工具桥接 |
| `dsh-deck-phone` | 可选旧手机工具；默认停用，供回退使用 |

四个组件仍是独立仓库、独立版本、独立发版。组合包只做组装，不复制它们的源码。Android Use 管理设备租约和接管入口，旧 Phone 同时启用会与它争用同一会话；因此旧 Phone 默认停用。需要回退时先停用 CUA，再启用旧 Phone 并重载。每一行都可以在 DSH 插件详情里单独启停。

## 设置页

使用 DSH 导出的控件与设置主题变量。分组和行沿用 DSH 通用设置布局，禁止新增自定义类名、独立配色、图标和样式表，也不依赖宿主构建时生成的私有类名。

## 手机连接与授权

「手机连接」管理控制开关、能力和应用授权。「手机操作」在用户打开手机控制后才连接助手，也可展开「连接方式」选择 Shizuku 或无线调试。每次连接前重读授权，状态未知或已关闭时只显示设置面板。旧客户端没有提供的操作不会显示为可用按钮。`hand_to_user` 接管卡片沿用原来的独立取消与用户等待。

无线调试首次配对时，在系统中选择「使用配对码配对设备」，保持弹窗打开。若没有自动识别，请在 Deck 通知中输入六位码。配对端口和之后的连接端口由 Deck 分别查找，插件不收集配对码、IP 或端口。

## 组合方式

照 DSH 官方组合包（例如 `@deepseek-ai/dsh-web-app`）的做法：

- `package.json` 的 `dependencies` 写上组件包：DSH 据此把 `cordis.patch.yml` 里 `insert` 的行重绑到本包目录解析；
- `bundleDependencies` 也写上组件包：npm 发布时把组件打进本包的 `node_modules/`，离线安装也能解析；
- `cordis.patch.yml` 用 `insert` 列出四行，插件页就能在一个组合包详情里逐行启停；
- 组件包不要再作为 profile 的顶层依赖安装，否则插件列表会多出同名条目。

## 本地暂存与发布

联调时锁定 `dsh-cua-android` 的 GitHub 提交，安装时由 npm 校验归档的 SHA-512。发布组合包前，将依赖改为 npm 上正式发布的精确版本，重新生成锁文件并复核打包内容。需要验证尚未发布的本地组件时，在独立暂存目录中使用本地 `npm pack` 产物和临时锁文件；仓库清单不得写入机器绝对路径。

## 开发与发布

```sh
npm ci --omit=peer --ignore-scripts
npm test
```

推送与 `package.json` 版本一致的 `v` 标签，GitHub Actions 会先测试，再通过 npm Trusted Publishing 发布到 npm `latest` 并创建 GitHub Release。
