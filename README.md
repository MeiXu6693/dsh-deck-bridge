# Android Use 组合包

Deck 把三个可独立启停的 DSH 插件装进一个 Android Use 组合包。DSH 插件页管理这个组合包，避免再把子包作为 profile 顶层依赖安装。

| 组件 | 职责 |
|---|---|
| `dsh-deck-bridge` | 设置、宿主连接、应用授权界面、分享与接管卡片 |
| `dsh-deck-touch` | 页内导航、手势与系统返回 |
| `dsh-cua-android` | 向 DSH 的 `computerUse` 注册 Android 提供方，在受权会话中访问手机 |

## 控制与授权

在「自动电脑操作 → Android 设备与权限」打开手机控制，选择 Shizuku、无线调试或已有的 Root 并完成系统授权。仅在 Deck 检测到 su 时显示 Root。用 Root 启动助手不会自动开放 Root 命令。无线调试的配对码只在系统和 Deck 的配对界面处理。连接前会重读权限。打开连接和允许 Agent 操作某个应用是两项独立决定。

DSH 宿主提供 `cua-runtime` 和官方应用授权记录。官方 `ui-cua` 客户端负责 Computer Use 设置、已保存的应用权限和总开关。Bridge 在官方插件详情页的扩展区直接显示可用的连接方式和手机控制开关。Android 终端默认关闭。启用 DSH 持久终端后，选择「当前连接」沿用 ADB 或 Shizuku 的实际身份，也可在有 su 的设备上选择「Root」。完整访问模式下 Agent 可以直接执行系统命令。Deck 设置不再重复显示连接入口。「悬浮窗」只控制任务结束后是否自动收起原生副屏预览，默认开启。Bridge 沿用官方待处理问题展示首次使用说明、应用审批、风险提示和「再次询问」。回答交给原问题，存储和超时由宿主处理。设备被占用时，可继续等待或指定一次排队请求接管。`hand_to_user` 只打开对应调用的人工操作界面。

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

[组件同步](.github/workflows/components.yml)每半小时检查一次 npm。dev 取各组件的 dev 和 latest 中较新的版本，只升级，同一轮变更合并发布。同步会更新精确版本、锁文件和更新记录，检查通过后调用[发布工作流](.github/workflows/release.yml)。分支有待发布的运行时代码时，先完成该版本发布。

需要立即同步时，从 main 运行 Bundle component updates。默认更新 dev。正式发布需获得授权并手动选择 latest，只使用正式组件。若标签已推送而发布失败，在 release 工作流重试已有标签。
