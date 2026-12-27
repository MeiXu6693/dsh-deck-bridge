# Android Use 组合包

Deck 把三个可独立启停的 DSH 插件装进一个 Android Use 组合包。DSH 插件页管理这个组合包，避免再把子包作为 profile 顶层依赖安装。

| 组件 | 职责 |
|---|---|
| `dsh-deck-bridge` | 设置、宿主连接、应用授权界面、分享与接管卡片 |
| `dsh-deck-touch` | 页内导航、手势与系统返回 |
| `dsh-cua-android` | 向 DSH 的 `computerUse` 注册 Android 提供方，在受权会话中访问手机 |

## 控制与授权

在「自动电脑操作 → Android 设备与权限」分别开启或关闭无线调试、Shizuku 和 Root。允许同时开启。关闭无线调试保留配对。首次引导和设置页始终显示 Root，开启时才请求 su。连接与应用审批相互独立。

「Android 终端」需先在「插件 → 更多」启用「持久终端」。默认沿用当前连接的实际身份，Shizuku 可能已具备 Root。开启 Root 通道后才可选「优先使用 Root」，让新终端直接使用 su。完整访问模式下 Agent 可直接执行系统命令。

DSH 宿主提供 `cua-runtime` 和官方应用授权记录。官方 `ui-cua` 客户端负责 Computer Use 设置、已保存的应用权限和总开关。在「Android 设备与权限」中分别设置手机连接和 Android 终端。操作屏幕默认选择副屏，只有用户在此确认才能切到主屏。「悬浮窗」只控制任务结束后是否自动收起原生副屏预览，默认开启。Bridge 沿用官方待处理问题展示首次使用说明、应用审批、风险提示和「再次询问」。回答交给原问题，存储和超时由宿主处理。设备被占用时，可继续等待或指定一次排队请求接管。`hand_to_user` 只打开对应调用的人工操作界面。

## 远端主机

在电脑运行的 DSH 中安装本组合包和 ds-harness-remote，登录 Remote 后启用 Host、Computer Use。在 Remote 的「第三方插件授权」中允许本包的 `stream dsh-deck-bridge/phone`。仅授权自己信任的设备和插件。主机需要支持 [plugin.stream.v1](https://github.com/liguobao/ds-harness-remote/blob/main/docs/plugin-integration.md)。不需为 Deck 另开端口。

旧版点击更新提示「DSH 已重连」时，请在 DSH 自带的插件管理中更新 Android Use，再重新加载页面。

配合 Deck Dev.27 或更新版本，点击「手机操控 → 手机目录」可直接在 DSH 中管理本地目录和读写权限。切换到远程不会把手机目录挂给远端。变更已挂载目录的授权会重启本地 DSH。

「诊断与关于 → 问题反馈」默认不附会话。可以选择当前主机的一份会话日志，也能另外添加文件。只有提交时才会传给 Deck 开发者。会话使用上游导出的原始 JSONL，未经脱敏，可能包含敏感数据。不会自动上传子会话或会话引用的附件。单份反馈压缩后上限 25 MiB，Cloudflare 私有存储保留 30 天。提交成功后请保存反馈编号。

在 Deck 设置的「手机操控 → 其他权限」中可管理无障碍等系统权限。悬浮窗授权和自动收起预览共用一行。

在 Deck 中选择同账号的主机和会话。Deck Dev.25 起，手机通道自动跟随当前会话。在「插件 → 自动电脑操作 → Android 设备与权限」设置无线调试、Shizuku、Root 和操作屏幕。手机确定是否提供应用列表，并对具体应用单独授权。切换会话或断开连接会关闭原通道。没有该流时仍可在支持 Harness v3 的主机上聊天。电脑端不获得手机本机接口的地址或凭据。

启用 DSH 持久终端后，在同一设置页开启「Android 终端」。当前会话连接手机后可在 DSH 的完全访问模式下使用 Android 终端，权限取决于手机连接方式和「优先使用 Root」设置。命令可以访问对应系统身份可用的数据。关闭开关或断开手机会关闭终端。

主机页面由上游 Worker 分段加密转发，Worker 可读取网页内容。控制流使用上游的加密插件通道。首次安装需要在主机的 DSH 插件页完成，远程更新受主机版本及插件来源限制。打开「Deck 设置 → 诊断与关于 → 检查更新」可同时检查当前主机的 Android Use 和手机上的 Deck，可分别更新或一键更新。远程主机的 DSH 运行时仍由主机管理。

点击 DSH 运行通知，或进入「Deck 设置 → 运行位置」切换。要在已安装的本地 DSH 看到此设置，也需在本地更新组合包和 Deck 客户端。

## 分享与语音

系统分享提供「新建会话」和最近活跃的五个会话。空白占位、归档和子代理会话不占名额。未命名会话显示会话编号。插件更新后打开一次 Deck，待会话列表加载完成，系统分享会使用刷新后的列表。

按住说话需要启用官方语音输入插件并按其设置准备识别服务。首次授权麦克风后请重新长按。松手检查文字和目标，点击「发送」才提交，点击卡片外部可取消。副屏绑定运行会话，胶囊允许选择目标。确认时会重新核对会话，目标结束不会改投其他会话。发送结果不明确时请先检查队列。已有草稿和附件保留。

## 开发

```sh
npm ci --omit=peer --ignore-scripts
npm test
```

使用 DSH 的设置控件、主题变量和公开插槽。Bridge 不再内嵌 CUA Remote 兜底副本；Computer Use 的界面和 Remote 由官方 `ui-cua` 插件提供。测试会确保 [客户端](lib/client.js) 不包含该兜底区段。

[组合清单](cordis.patch.yml) 声明插件及注入顺序，[包清单](package.json) 的 `dependencies` 确定模块解析，`bundleDependencies` 确定随包交付的依赖。发布使用锁定的组件。检查尚未发布的修改时，将三个仓库按包名放在同一级目录，运行 `bash tools/pack-local.sh /path/to/new-candidate.tgz`。脚本只把相邻源码打到新的测试归档，保留仓库中的发布依赖。

### 组合包发布

用户只需在 DSH 中更新 Android Use。无需分别安装组件或更新 APK。

[组件同步](.github/workflows/components.yml)每半小时检查一次 npm。dev 取各组件的 dev 和 latest 中较新的版本，只升级，同一轮变更合并发布。同步会更新精确版本、锁文件和更新记录，检查通过后调用[发布工作流](.github/workflows/release.yml)。main 上有待发布的运行时代码时，先完成该版本发布。

开发和发版统一在 main，不再维护 dev 分支。需要立即同步时，从 main 运行 Bundle component updates，默认更新 dev；正式发布需获得授权并手动选择 latest，只使用正式组件。发布标签区分渠道：`vX.Y.Z-dev.N` 发布到 npm `dev` 和 GitHub pre-release，`vX.Y.Z` 发布到 npm `latest`。若标签已推送而发布失败，在 release 工作流重试已有标签。

使用新版 DSH 的 registry 更新方式时，Deck 在手机核对版本并征求确认，再通过已登录的 DSH Web 插件管理器更新 Android Use。主机未提供插件管理器、安装来源只读或版本已变时不会自动安装。

手机同意会话绑定后，插件以 phone/capabilities 检查手机端工具服务。此检查只读取协议版本和工具名称，不会列出已安装应用或采集屏幕。检查成功后才向该会话提供工具。
