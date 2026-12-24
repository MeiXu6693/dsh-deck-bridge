# Android Use 组合包

Deck 把三个可独立启停的 DSH 插件装进一个 Android Use 组合包。DSH 插件页管理这个组合包，避免再把子包作为 profile 顶层依赖安装。

| 组件 | 职责 |
|---|---|
| `dsh-deck-bridge` | 设置、宿主连接、应用授权界面、分享与接管卡片 |
| `dsh-deck-touch` | 页内导航、手势与系统返回 |
| `dsh-cua-android` | 向 DSH 的 `computerUse` 注册 Android 提供方，在受权会话中访问手机 |

## 控制与授权

在 Deck 设置里打开手机控制，选择 Shizuku 或无线调试并完成系统授权。无线调试的配对码只在系统和 Deck 的配对界面处理。连接前会重读权限。打开连接和允许 Agent 操作某个应用是两项独立决定。

DSH 宿主提供 `cua-runtime` 和官方应用授权记录。Deck 关闭桌面客户端，Bridge 使用 `remote.cuaAccess` 和 `conversation.composer` 展示官方问题。回答交给原问题，存储和超时由宿主处理。「再次询问」清除已保存的选择。设备被占用时，可继续等待或指定一次排队请求接管。`hand_to_user` 只打开对应调用的人工操作界面。

## 分享与语音

系统分享先选择目标会话再导入。按住说话需要启用官方语音输入插件并按其设置准备识别服务。首次授权麦克风后请重新长按。松手检查文字和目标，点击「发送」才提交，点击卡片外部可取消。副屏绑定运行会话，胶囊允许选择目标。确认时会重新核对会话，目标结束不会改投其他会话。发送结果不明确时请先检查队列。已有草稿和附件保留。

## 开发

```sh
npm ci --omit=peer --ignore-scripts
npm test
```

使用 DSH 的设置控件、主题变量和公开插槽。浏览器通过共享模块加载 `zod`。升级官方 Remote 时更新开发依赖和锁文件，再执行 `npm run build:client`。测试会用已安装的官方导出重新生成内容并比对 [客户端](lib/client.js) 的标记区段。不要手改生成区。

[组合清单](cordis.patch.yml) 声明插件及注入顺序，[包清单](package.json) 的 `dependencies` 确定模块解析，`bundleDependencies` 确定随包交付的依赖。发布使用锁定的组件。检查尚未发布的修改时，将三个仓库按包名放在同一级目录，运行 `bash tools/pack-local.sh /path/to/new-candidate.tgz`。脚本只把相邻源码打到新的测试归档，保留仓库中的发布依赖。

### 组合包发布

用户只需在 DSH 中更新 Android Use。无需分别安装组件或更新 APK。

[组件同步](.github/workflows/components.yml)每半小时检查一次 npm。dev 取各组件的 dev 和 latest 中较新的版本，只升级，同一轮变更合并发布。同步会更新精确版本、锁文件和更新记录，检查通过后调用[发布工作流](.github/workflows/release.yml)。分支有待发布的运行时代码时，先完成该版本发布。

需要立即同步时，从 main 运行 Bundle component updates。默认更新 dev。正式发布需获得授权并手动选择 latest，只使用正式组件。若标签已推送而发布失败，在 release 工作流重试已有标签。
