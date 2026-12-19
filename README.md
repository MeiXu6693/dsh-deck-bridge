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

「手机连接」管理设备开关，「已保存的应用权限」直接读取官方 cuaAccess 接口。DSH 负责首次使用提示和按应用授权。未记住的拒绝只影响本次请求。对已保存的决定点「再次询问」会恢复询问，不会自动授权，也不会打断已获准的会话。「手机操作」在用户打开手机控制后才连接助手，也可展开「连接方式」选择 Shizuku 或无线调试。每次连接前重读授权，状态未知或已关闭时只显示设置面板。旧客户端没有提供的操作不会显示为可用按钮。`hand_to_user` 接管卡片沿用原来的独立取消与用户等待。

无线调试首次配对时，在系统中选择「使用配对码配对设备」，保持弹窗打开。若没有自动识别，请在 Deck 通知中输入六位码。配对端口和之后的连接端口由 Deck 分别查找，插件不收集配对码、IP 或端口。

官方 `ui-cua` 宿主入口在 Android 上只保留配置与授权逻辑，不再加载桌面客户端。Bridge 在 `remote.cuaAccess` 尚未挂载时通过公开的 `ctx.remote.$mount` 挂载与宿主同版本的 `@deepseek-ai/dsh-cua/remote`，在 Deck 设置中提供「自动电脑操作」profile 开关，并通过 `conversation.composer` 呈现官方首次使用说明和应用授权问题。回答仍提交到原提问的选项标签，授权存储和超时由 DSH 宿主负责。

### 客户端 Remote 构建

`lib/client.js` 中 `<deck:cua-remote>` 标记之间的内容由脚本从官方导出的 Remote 定义生成，不手抄 Typert schema，也不修改生成文件。恢复或升级宿主 `@deepseek-ai/dsh-cua` 后，用该宿主版本的 Remote 入口重新生成：

```sh
DSH_CUA_REMOTE=/path/to/node_modules/@deepseek-ai/dsh-cua/lib/typert.remote-client.js \
ESBUILD_BIN=/path/to/esbuild npm run build:client
```

生成时保持 `zod` 为外部依赖以复用浏览器共享模块表；其余只引入官方导出。`npm test` 会检查生成块存在且没有旧的占位实现。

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

## 悬浮窗按住说话

在 DSH 插件页安装并启用官方语音输入插件 `@deepseek-ai/dsh-experimental-voice-input-bundle`，按其设置选择并准备语音识别服务。长按 Deck 悬浮胶囊或运行中的副屏气泡，按提示授权麦克风。授权后请再次长按，看到录音提示后再说话。

Deck 0.1.108 起，松手后显示文字和目标。点击「发送」才会将这段文字加入目标会话的队列，点卡片外部则取消。副屏始终绑定对应的运行会话。胶囊优先当前运行会话，其次是唯一运行会话。多个目标时需选择，若没有运行会话则在确认发送时新建。目标结束不会改投别处，发送结果不明确时请先检查会话。既有草稿和附件不会随之发出。

Deck 0.1.107 仍使用旧的草稿插入流程。更新组合包后请重启 Deck。
