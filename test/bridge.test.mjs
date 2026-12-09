// dsh-deck-bridge 的单测：Deck 设置、原生权限调用和运行时通道切换。
//   npm test
// 界面全部由 DSH 原生 primitives 组合（DisclosureRow/Tag/Button/Switch/SegmentedControl/
// StateDot/ImagePreview/Modal），所以替身只比对原生契约，不再比对自建样式。
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

function setup(options = {}) {
  const state = { registrations: [], elements: [], calls: [], requires: [], effects: [] }
  const hooks = []
  let hook = 0
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      const flat = children.flat()
      const element = { type, props: props ?? {}, children: flat }
      if (flat.length > 0) element.props = { ...element.props, children: flat.length === 1 ? flat[0] : flat }
      state.elements.push(element)
      return element
    },
    useRef(initial) {
      const index = hook++
      if (index === hooks.length) hooks.push({ current: initial })
      return hooks[index]
    },
    useState(initial) {
      const index = hook++
      if (index === hooks.length) hooks.push(typeof initial === 'function' ? initial() : initial)
      return [hooks[index], (next) => { hooks[index] = next }]
    },
    useEffect(effect) {
      // 默认不执行副作用（避免真定时器）；需要验证副作用时显式开 effects。
      if (options.effects === true || options.documentBridge !== undefined) {
        const cleanup = effect()
        if (typeof cleanup === 'function') state.effects.push(cleanup)
      }
    },
  }
  // 原生组件库的替身：形状与真实 primitives 一致，只记录收到的 props。
  const primitives = {
    Button: (props) => React.createElement('button', {
      type: 'button', 'data-ui': 'button', variant: props.variant, size: props.size,
      disabled: props.disabled, onClick: props.onClick,
    }, props.children),
    Modal: (props) => props.open ? React.createElement('div', {
      'data-ui': 'modal', onClose: props.onClose, description: props.description,
    }, props.title, props.description, props.children, props.footer) : null,
    Switch: (props) => React.createElement('button', {
      type: 'button', 'data-ui': 'switch', role: 'switch', 'aria-checked': props.checked,
      'aria-label': props.label, onClick: () => { props.onChange(!props.checked); },
    }),
    StateDot: (props) => React.createElement('span', {
      'aria-hidden': 'true', 'data-ui': 'state-dot', 'data-state': props.state,
    }),
    SegmentedControl: (props) => React.createElement('div', {
      'data-ui': 'segmented', 'data-value': props.value, disabled: props.disabled,
    }, props.options.map(option => React.createElement('button', {
      type: 'button', key: option.value, 'data-option': option.value,
      'aria-checked': option.value === props.value,
      onClick: () => { if (!props.disabled && option.value !== props.value) props.onChange(option.value); },
    }, option.label))),
    Tag: (props) => React.createElement('span', { 'data-ui': 'tag', 'data-tone': props.tone || 'outline' }, props.children),
    DisclosureRow: (props) => React.createElement('div', {
      'data-ui': 'disclosure-row', 'data-title': props.title, 'data-running': props.running === true ? '' : undefined,
    },
      props.icon,
      React.createElement('span', { 'data-ui': 'disclosure-title' }, props.title),
      props.collapsedContent,
      props.headerAccessory,
      props.open ? props.children : null),
    ImageLightbox: (props) => React.createElement('div', {
      'data-ui': 'lightbox', src: props.src, alt: props.alt, onClose: props.onClose,
      labels: props.labels,
    }),
  }
  const window = {
    __ModuleLoader__: { load(module) { state.factory = module.factory } },
    console: { log() {}, warn() {} },
    location: { reload() { state.reloaded = true } },
    addEventListener() {},
    removeEventListener() {},
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    setInterval: options.setInterval ?? (() => 0),
    clearInterval: options.clearInterval ?? (() => {}),
    DeckSettingsDocumentBridge: options.documentBridge,
    DeckPhoneHandoffBridge: options.handoffBridge,
  }
  if (options.settings !== undefined || options.bridge) {
    window.DeckShellBridge = {
      getAppSettings: () => JSON.stringify(options.settings),
      ...options.bridge,
    }
  }
  const sandbox = {
    window, document: options.document, File, CustomEvent, atob,
    require(name) {
      state.requires.push(name)
      if (name === 'react') return React
      if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
      throw new Error('unknown module ' + name)
    },
    Object, Array, JSON, console,
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    setInterval: options.setInterval ?? (() => 0),
    clearInterval: options.clearInterval ?? (() => {}),
  }
  vm.runInNewContext(source, sandbox, { filename: 'dsh-deck-bridge/lib/client.js' })
  const module = state.factory(sandbox.require)
  const ctx = {
    slots: {
      inject(name, callback) { state.injected = name; callback() },
      register(spec, component) { state.registrations.push({ spec, component }) },
    },
    ...options.context,
  }
  module.apply(ctx)
  const renderSettings = (index = 0) => {
    hook = 0
    return render(state.registrations[index].component())
  }
  const resetView = () => { hook = 0; hooks.length = 0 }
  const resetHooks = () => { hook = 0 }
  return { module, state, window, renderSettings, resetView, resetHooks }
}

function walk(node, parent, visit) {
  if (node === null || node === undefined || typeof node !== 'object') return
  visit(node, parent)
  for (const child of node.children ?? []) walk(child, node, visit)
}

/** 递归展开函数组件（原生 primitives 替身等），让断言看到真实 DOM 结构。 */
function render(element) {
  if (element === null || typeof element !== 'object') return element
  if (typeof element.type === 'function') return render(element.type(element.props))
  return { ...element, children: (element.children ?? []).map(render) }
}

function texts(node) {
  const out = []
  walk(node, null, (element) => {
    for (const child of element.children ?? []) if (typeof child === 'string') out.push(child)
  })
  return out
}

function find(tree, predicate) {
  let hit
  walk(tree, null, (element) => { if (hit === undefined && predicate(element)) hit = element })
  return hit
}

const ui = (name) => (element) => element.props['data-ui'] === name
const rowWith = (label) => (element) => element.props['data-deck-row'] === '' && texts(element).includes(label)
const button = (node, label) => find(node, (element) => ui('button')(element)
  && (label === undefined || texts(element).includes(label)))

const results = []
function test(name, fn) {
  results.push((async () => {
    try { await fn(); return { ok: true, name } }
    catch (error) { return { ok: false, name, reason: error instanceof Error ? error.message : String(error) } }
  })())
}

test('只注册一个 settings.section，nav 叫 Deck 设置', () => {
  const { state } = setup()
  assert.equal(state.injected, 'settings.section')
  assert.equal(state.registrations.length, 1)
  assert.equal(state.registrations[0].spec.name, 'settings.section')
  assert.equal(state.registrations[0].spec.id, 'app')
  assert.equal(state.registrations[0].spec.order, -100)
  assert.equal(state.registrations[0].spec.label(), 'Deck 设置')
})

test('不安装 DeckShellNav（导航归 dsh-deck-touch）', () => {
  const { window } = setup()
  assert.equal('DeckShellNav' in window, false)
  assert.equal('DeckDeckTouch' in window, false)
})

test('界面只用 DSH 原生 primitives，没有自建样式', () => {
  const { state } = setup()
  assert.ok(state.requires.includes('@deepseek-ai/dsh-client-ui-primitives'))
  for (const banned of ['cssText', 'className', 'SHARE_STYLE', 'rgba(']) {
    assert.equal(source.includes(banned), false, `不该再手写 ${banned}`)
  }
  assert.ok(source.includes("@deepseek-ai/dsh-client-ui-primitives"), '仍应依赖原生 primitives')
  // 设置页几何照抄设备上 DSH 原生设置页（真机 CSSOM 量到的值），不是自拟数字。
  for (const native of [
    "gap: '28px'",
    "fontSize: '13px'",
    'var(--dsw-alias-settings-card-fill, transparent)',
    'var(--dsw-radius-xl)',
    "borderBottom: '0.5px solid var(--dsw-alias-border-l2)'",
    "padding: '16px 0'",
  ]) assert.ok(source.includes(native), `缺少原生几何：${native}`)
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'), '仍应声明设置页插件')
})

test('没有 DeckShellBridge 也能渲染成 Deck 设置', () => {
  const { state } = setup()
  const tree = render(state.registrations[0].component())
  assert.equal(tree.type, 'div')
  assert.equal(tree.props['aria-label'], 'Deck 设置')
  assert.equal(tree.props['data-deck-settings'], 'app')
  assert.equal(tree.props.style.display, 'flex')
  assert.equal(tree.props.style.gap, '28px', '与原生设置分区一致的 28px 间距')
})

const permissionGroups = [
  { title: '通知与后台任务', rows: [
    { key: 'notifications', title: '通知', detail: '接收任务进度', status: '已开启', enabled: true },
    { key: 'battery', title: '不限制电池用量', detail: '后台运行', status: '去开启', enabled: false },
  ] },
  { title: '手机预览与操控', rows: [
    { key: 'overlay', title: '悬浮窗', detail: '显示预览', status: '去开启', enabled: false },
    { key: 'accessibility', title: '无障碍', detail: '操作手机', status: '去开启', enabled: false },
    { key: 'phoneHelper', title: '手机助手', detail: '配置连接', status: '去设置', enabled: false },
  ] },
  { title: '按需权限', rows: [
    { key: 'microphone', title: '麦克风', detail: '语音输入', status: '去开启', enabled: false },
    { key: 'camera', title: '相机', detail: '拍照与扫码', status: '去开启', enabled: false },
    { key: 'notificationListener', title: '通知使用权', detail: '读取通知', status: '去开启', enabled: false },
  ] },
]

test('设置内容从连接分组开始，侧栏保留 Deck 设置名称', () => {
  const { state } = setup({ settings: { host: { alive: true }, permissionGroups } })
  const tree = render(state.registrations[0].component())
  const labels = texts(tree)
  assert.equal(tree.children[0].children[0].type, 'h3')
  assert.equal(labels.includes('Deck 设置'), false)
  assert.equal(labels.includes('本机权限、连接状态与 Deck 能力'), false)
  for (const label of ['连接', '通知与后台任务', '手机预览与操控', '按需权限', '能力', '诊断与关于']) {
    assert.ok(labels.includes(label), `缺少 ${label}`)
  }
  assert.equal(labels.includes('版本通道'), false)
  assert.ok(labels.includes('运行中'), 'host.alive 应显示运行中')
  assert.equal(labels.includes('任务面板'), false, '任务面板入口应已移除')
  assert.equal(source.includes("'openJobs'"), false, '不该再调用快捷面板')
})

test('每一行都是原生设置行：左标题/说明、右侧值与控件', () => {
  const { state } = setup({ settings: { host: { alive: true }, permissionGroups } })
  const tree = render(state.registrations[0].component())
  const rows = []
  walk(tree, null, element => { if (element.props['data-deck-row'] === '') rows.push(element) })
  assert.ok(rows.length >= 10, `设置行太少：${rows.length}`)
  for (const item of rows) {
    assert.equal(item.props.style.padding, '16px 0', '行上下 16px')
    assert.equal(item.props.style.display, 'flex')
    assert.ok(String(item.props.style.borderBottom).includes('0.5px') || item.props.style.borderBottom === 'none', '行间 0.5px 分隔线，末行去掉')
    assert.ok(item.children[0].props.style.flex === '1 1 0%', '行首是左右布局的文本块')
  }
  const group = tree.children[0]
  assert.equal(group.type, 'section')
  assert.equal(group.props['data-deck-group'], '')
  assert.equal(group.children[0].type, 'h3')
  assert.equal(group.children[0].props.style.fontSize, '13px', '组标题 13/22/500')
  assert.ok(String(group.children[1].props.style.border).includes('settings-card-stroke'), '组内容在原生卡片里')
  assert.equal(group.children[1].props.style.padding, '0 16px')
})

test('连接行用文案表达状态，不再给每行画状态点', () => {
  const { state } = setup({ settings: { host: { alive: true } } })
  const tree = render(state.registrations[0].component())
  const row = find(tree, rowWith('DSH 连接'))
  assert.ok(row, '缺少 DSH 连接行')
  assert.equal(find(row, ui('state-dot')), undefined, '设置行没有状态点')
  assert.ok(texts(row).includes('运行中'), '状态用文案')
})

test('在 DSH 设置直接显示原生权限清单，整行可点', () => {
  const opened = []
  const { state } = setup({
    settings: { permissionGroups },
    bridge: {
      openPermissionTarget: (key) => { opened.push(key); return true },
    },
  })
  const tree = render(state.registrations[0].component())
  // overlay 行走自己的悬浮窗弹窗，phoneHelper 没有可跳的系统页。
  const permissions = permissionGroups.flatMap(group => group.rows)
    .filter(row => row.key !== 'overlay' && row.key !== 'phoneHelper')
  for (const permission of permissions) {
    const row = find(tree, rowWith(permission.title))
    assert.ok(row, `缺少 ${permission.title}`)
    assert.equal(row.type, 'button', '权限行整行可点')
    assert.ok(texts(row).includes(permission.status))
    row.props.onClick()
  }
  assert.deepEqual(opened, permissions.map(permission => permission.key))
  const helper = find(tree, rowWith('手机助手'))
  assert.equal(helper.type, 'div', '手机助手行不跳转（原生返回 false）')
  assert.ok(texts(helper).some(text => text.includes('无障碍') && text.includes('Shizuku')), '助手说明就地展开')
  assert.equal(find(tree, rowWith('权限设置')), undefined)
})

test('悬浮窗设置集中四项，沿用自动消失值并保留系统权限入口', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { permissionGroups, floatingVisible: true, previewVisible: true, previewOutside: true, previewAutoHide: true },
    bridge: {
      setFloatingPreference(key, value) { calls.push([key, value]); return true },
      setPreviewAutoHide(value) { calls.push(['previewAutoHide', value]) },
      openPermissionTarget(key) { calls.push(key); return true },
    },
  })
  assert.equal(find(renderSettings(), rowWith('小窗自动消失')), undefined)
  assert.equal(find(renderSettings(), rowWith('副屏自动消失')), undefined)
  find(renderSettings(), rowWith('悬浮窗设置')).props.onClick()
  const modal = () => find(renderSettings(), ui('modal'))
  const labels = ['悬浮窗是否显示', '副屏是否显示', 'APP外副屏是否显示', '副屏自动消失']
  assert.deepEqual(texts(modal()).filter(text => labels.includes(text)), labels)
  for (const title of labels) {
    const toggle = () => find(find(modal(), rowWith(title)), ui('switch'))
    assert.equal(toggle().props['aria-checked'], true)
    toggle().props.onClick()
    assert.equal(toggle().props['aria-checked'], false)
  }
  button(modal(), '系统悬浮窗权限').props.onClick()
  assert.deepEqual(calls, [['floatingVisible', false], ['previewVisible', false], ['previewOutside', false], ['previewAutoHide', false], 'overlay'])
})

test('音量键熄屏读取原生开关，原生确认写入后才更新', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { volumeKeyDarkScreen: false },
    bridge: {
      setVolumeKeyDarkScreen(value) {
        calls.push(value)
        return calls.length > 1
      },
    },
  })
  const entry = find(renderSettings(), rowWith('音量键熄屏'))
  assert.equal(find(entry, ui('switch')), undefined)
  entry.props.onClick()
  const toggle = () => find(find(renderSettings(), ui('modal')), ui('switch'))
  assert.equal(toggle().props['aria-checked'], false)
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], false)
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], true)
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], false)
  assert.deepEqual(calls, [true, true, false])

  const older = setup({ settings: {} })
  assert.equal(find(older.renderSettings(), rowWith('音量键熄屏')), undefined)
})

test('音量键方案可在熄屏与遮罩间来回切换', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { volumeKeyDarkScreen: true, darkScreenMode: 'ScreenOff' },
    bridge: { setDarkScreenMode(value) { calls.push(value); return true } },
  })
  find(renderSettings(), rowWith('音量键熄屏')).props.onClick()
  const modal = () => find(renderSettings(), ui('modal'))
  assert.ok(find(modal(), ui('switch')))
  const mode = () => find(find(modal(), rowWith('音量键方案')), ui('segmented'))
  for (const value of ['Overlay', 'ScreenOff']) {
    find(mode(), element => element.props['data-option'] === value).props.onClick()
    assert.equal(mode().props['data-value'], value)
  }
  assert.deepEqual(calls, ['Overlay', 'ScreenOff'])
})

test('诊断与关于的更新按钮自动检查，依赖插件为一个更新项', () => {
  const calls = []
  const rows = Object.fromEntries(['bridge', 'touch', 'runtime', 'apk'].map(key => [
    key, { current: '0.4.2', version: '0.4.3', phase: 'available' },
  ]))
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.4.2', runtimeChannel: 'latest', deckUpdates: { channel: 'latest', rows } },
    bridge: {
      checkDeckUpdates(channel) { calls.push(['check', channel]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
    },
  })
  const about = find(renderSettings(), element => element.children[0]?.type === 'h3' && texts(element.children[0]).includes('诊断与关于'))
  const labels = texts(about)
  assert.ok(labels.indexOf('APP 版本') < labels.indexOf('DSH 运行时'))
  const row = find(about, rowWith('DSH 运行时'))
  assert.ok(texts(row).includes('0.4.2'))
  assert.ok(find(row, ui('segmented')))
  button(row, '检查更新').props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(modal.props.description, undefined)
  for (const name of ['DSH 运行时', 'Deck 插件组合包', 'APP 版本']) {
    assert.ok(find(modal, rowWith(name)))
  }
  assert.equal(find(modal, rowWith('Bridge 插件')), undefined)
  assert.equal(find(modal, rowWith('Touch 插件')), undefined)
  button(find(modal, rowWith('Deck 插件组合包')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'latest'], ['download', 'plugins'], ['download', 'all']])
})

test('整组更新显示组合包的当前和目标版本', () => {
  const calls = []
  const rows = Object.fromEntries(['plugins', 'runtime', 'apk'].map(key => [
    key, { current: '0.4.2', version: '0.4.3', phase: 'available' },
  ]))
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.4.2', runtimeChannel: 'latest', deckUpdates: { channel: 'latest', rows } },
    bridge: {
      checkDeckUpdates(channel) { calls.push(['check', channel]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
    },
  })
  const about = find(renderSettings(), element => element.children[0]?.type === 'h3' && texts(element.children[0]).includes('诊断与关于'))
  button(find(about, rowWith('DSH 运行时')), '检查更新').props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.ok(texts(find(modal, rowWith('Deck 插件组合包'))).some(text => text.includes('0.4.2 → 0.4.3')))
  button(find(modal, rowWith('Deck 插件组合包')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'latest'], ['download', 'plugins'], ['download', 'all']])
})

test('点运行时通道立即检查目标版本，关闭弹窗仍显示已安装通道', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { runtimeChannel: 'latest', runtimeVersion: '0.2.3', updateChannel: 'alpha', update: { phase: 'idle' } },
    bridge: {
      checkDeckUpdates(tag) { calls.push(['check', tag]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
      setUpdateChannel(tag) { calls.push(['legacy download', tag]); },
    },
  })
  const choice = () => find(renderSettings(), (element) => element.props['data-option'] === 'alpha')
  const dialog = () => find(renderSettings(), ui('modal'))
  assert.equal(find(renderSettings(), ui('segmented')).props['data-value'], 'latest')
  choice().props.onClick()
  assert.ok(texts(dialog()).includes('检查更新'))
  assert.ok(find(dialog(), rowWith('DSH 运行时')))
  assert.equal(find(renderSettings(), ui('segmented')).props['data-value'], 'alpha')
  assert.deepEqual(calls, [['check', 'alpha']])
  dialog().props.onClose()
  assert.equal(dialog(), undefined)
  assert.equal(find(renderSettings(), ui('segmented')).props['data-value'], 'latest')
})

test('旧版 Deck 根据已装版本识别通道，避免显示中断的目标通道', () => {
  for (const [runtimeVersion, updateChannel, expected] of [
    ['0.2.3-alpha.3', 'latest', 'alpha'],
    ['0.2.3-rc.3', 'alpha', 'latest'],
  ]) {
    const { renderSettings } = setup({ settings: { runtimeVersion, updateChannel } })
    assert.equal(find(renderSettings(), ui('segmented')).props['data-value'], expected)
  }
})

test('下载中显示进度且控件禁用', () => {
  const { state } = setup({
    settings: { runtimeChannel: 'latest', update: { phase: 'downloading', channel: 'alpha', received: 50, total: 100, version: '0.2.3-alpha.3' } },
  })
  const tree = render(state.registrations[0].component())
  const labels = texts(tree)
  assert.ok(labels.some(text => text.includes('正在下载') && text.includes('50%')), `缺少进度文案：${labels.filter(text => text.includes('下载'))}`)
  assert.equal(find(tree, ui('segmented')).props.disabled, true)
  assert.equal(find(tree, ui('segmented')).props['data-value'], 'latest')
})

const phoneGrants = (patch = {}) => ({
  enabled: true,
  groups: [
    { key: 'OBSERVE', title: '观察屏幕', on: true },
    { key: 'INPUT', title: '点击与输入', on: false },
    { key: 'LAUNCH_APP', title: '按名字启动应用', on: false },
    { key: 'SYSTEM_COMMAND', title: '系统操作', on: false },
  ],
  apps: [
    { package: 'com.miui.calculator', user: 0, label: '计算器', grants: [
      { key: 'OBSERVE', title: '观察屏幕', decision: 'allow' },
      { key: 'INPUT', title: '点击与输入', decision: 'ask' },
      { key: 'LAUNCH_APP', title: '按名字启动应用', decision: 'deny' },
      { key: 'SYSTEM_COMMAND', title: '系统操作', decision: 'ask' },
    ] },
  ],
  ...patch,
})

/** 设置页/面板里的原生分组（section > h3 + 卡片），按组标题定位。 */
function blockWith(node, label) {
  let hit
  walk(node, null, (element) => {
    if (hit !== undefined) return
    const head = (element.children ?? [])[0]
    if (element.type === 'section' && element.props['data-deck-group'] === ''
      && head && head.type === 'h3' && head.props.children === label) hit = element
  })
  return hit
}

/** 点开「手机连接」行，返回取当前面板的函数。 */
const openPhonePanel = (renderSettings) => {
  const entry = find(renderSettings(), rowWith('手机连接'))
  assert.equal(entry.type, 'button', '手机连接行整行可点')
  entry.props.onClick()
  return () => find(renderSettings(), ui('modal'))
}

test('手机连接行打开原生面板：总开关、能力、权限状态、应用授权', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [
        { key: 'accessibility', title: '无障碍', status: '已开启', on: true },
        { key: 'battery', title: '不限制电池用量', status: '已开启', on: true },
      ] }),
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(modal, '打开后应出现原生 Modal')
  const labels = texts(modal)
  for (const label of ['手机控制', '能力', '观察屏幕', '点击与输入', '应用授权', '计算器', 'com.miui.calculator', '撤销这个应用']) {
    assert.ok(labels.includes(label), `面板缺少 ${label}`)
  }
  // 总开关来自 phoneGrants().enabled，能力开关来自 groups[].on。
  assert.equal(find(blockWith(modal, '手机控制'), ui('switch')).props['aria-checked'], true)
  assert.equal(find(find(blockWith(modal, '能力'), rowWith('点击与输入')), ui('switch')).props['aria-checked'], false)
  // 权限状态沿用 phoneStatus() 的行，「去开启」走系统页。
  assert.equal(find(modal, rowWith('无障碍')).type, 'button')
  // 每个应用一块：包名 + 四个能力行（SegmentedControl 反映 decision）+ 撤销按钮。
  const app = blockWith(modal, '计算器')
  assert.ok(app, '每个应用一块')
  const decisions = []
  walk(app, null, (element) => { if (ui('segmented')(element)) decisions.push(element.props['data-value']) })
  assert.deepEqual(decisions, ['allow', 'ask', 'deny', 'ask'])
})

test('面板写入都走原生桥，成功后再读 phoneGrants', () => {
  const calls = []
  const bridge = {
    phoneGrants: () => JSON.stringify(phoneGrants()),
    phoneStatus: () => JSON.stringify({ rows: [] }),
    setPhoneControlEnabled: (on) => { calls.push(['control', on]); return true },
    setPhoneGroupEnabled: (group, on) => { calls.push(['group', group, on]); return true },
    setPhoneGrant: (pkg, user, group, decision) => { calls.push(['grant', pkg, user, group, decision]); return true },
    revokePhoneGrants: (pkg, user) => { calls.push(['revoke', pkg, user]); return true },
  }
  const { renderSettings } = setup({ settings: {}, bridge })
  const modal = openPhonePanel(renderSettings)
  find(blockWith(modal(), '手机控制'), ui('switch')).props.onClick()
  find(find(blockWith(modal(), '能力'), rowWith('点击与输入')), ui('switch')).props.onClick()
  const app = () => blockWith(modal(), '计算器')
  const deny = find(find(app(), rowWith('观察屏幕')), (element) => element.type === 'button' && texts(element).includes('拒绝'))
  deny.props.onClick()
  button(app(), '撤销').props.onClick()
  assert.deepEqual(calls, [
    ['control', false],
    ['group', 'INPUT', true],
    ['grant', 'com.miui.calculator', 0, 'OBSERVE', 'deny'],
    ['revoke', 'com.miui.calculator', 0],
  ])
})

test('写入失败就地提示，不弹 alert', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      setPhoneControlEnabled: () => false,
    },
  })
  const modal = openPhonePanel(renderSettings)
  find(blockWith(modal(), '手机控制'), ui('switch')).props.onClick()
  assert.ok(find(modal(), (element) => element.props.role === 'status'
    && texts(element).some(text => text.includes('没有写入成功'))), '失败要有就地提示')
})

test('没有应用时给一行空态说明', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants({ apps: [] })),
      phoneStatus: () => JSON.stringify({ rows: [] }),
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(texts(modal).includes('还没有使用手机控制的应用'))
})

test('旧版 APK 没有 phoneGrants 时面板说明不支持，而不是留空壳', () => {
  const { renderSettings } = setup({ settings: {}, bridge: { phoneStatus: () => JSON.stringify({ rows: [] }) } })
  const modal = openPhonePanel(renderSettings)()
  const labels = texts(modal)
  assert.ok(labels.includes('当前 Deck 客户端不支持应用授权'))
  assert.ok(labels.includes('当前 Deck 客户端不支持能力授权'))
  assert.equal(find(blockWith(modal, '手机控制'), ui('switch')).props['aria-checked'], false)
})

test('手机权限行优先读原生 phoneStatus()，按 key 分成原生分组', () => {
  const rows = [
    { key: 'notifications', title: '通知', status: '已开启', on: true },
    { key: 'battery', title: '不限制电池用量', status: '去开启', on: false },
    { key: 'overlay', title: '悬浮窗', status: '去开启', on: false },
    { key: 'phoneHelper', title: '手机助手', status: '未连接', on: false },
    { key: 'installedApps', title: '应用列表', status: '已开启', on: true },
    { key: 'camera', title: '相机', status: '去开启', on: false },
  ]
  const { state } = setup({ settings: {}, bridge: { phoneStatus: () => JSON.stringify({ rows }) } })
  const tree = render(state.registrations[0].component())
  const labels = texts(tree)
  for (const item of rows.filter(row => row.key !== 'overlay')) assert.ok(labels.includes(item.title), `缺少 ${item.title}`)
  // overlay 行本身就是打开悬浮窗设置的那一行。
  assert.ok(labels.includes('悬浮窗设置'))
  assert.ok(labels.includes('通知与后台任务') && labels.includes('按需权限'), '按 key 分成原生分组')
  const camera = find(tree, rowWith('相机'))
  assert.equal(camera.type, 'button', '有系统页的权限行可点')
  assert.equal(find(tree, rowWith('应用列表')).type, 'button', 'installedApps 也要显示')
  assert.equal(find(tree, rowWith('手机助手')).type, 'div', '手机助手行不跳转')
})

test('配置文件通过 Bridge 弹窗读取，用原版本保存修改', async () => {
  const requests = []
  const listeners = new Set()
  const documentBridge = {
    addEventListener(_, listener) { listeners.add(listener) },
    removeEventListener(_, listener) { listeners.delete(listener) },
    postMessage(raw) {
      const request = JSON.parse(raw)
      requests.push(request)
      const answer = request.action === 'read' ? { text: '- merge: {}', revision: 'first' } : {}
      for (const listener of listeners) listener({ data: JSON.stringify({ id: request.id, ok: true, ...answer }) })
    },
  }
  const { state, window, renderSettings } = setup({ documentBridge, document: { documentElement: { lang: 'zh-CN' } } })
  assert.equal(state.registrations[1].spec.name, 'settings.action')
  assert.equal(renderSettings(1), null)
  assert.equal(window.DeckSettingsDocument.open(), true)
  await new Promise(resolve => setTimeout(resolve, 0))
  const field = find(renderSettings(1), element => element.type === 'textarea')
  assert.equal(field.props.value, '- merge: {}')
  assert.equal(field.props.style, undefined, '文本框不该自带内联样式')
  field.props.onChange({ target: { value: '- merge: {enabled: true}' } })
  const save = button(renderSettings(1), '保存')
  await save.props.onClick()
  assert.deepEqual(requests, [
    { id: 1, action: 'read' },
    { id: 2, action: 'save', revision: 'first', text: '- merge: {enabled: true}' },
  ])
  assert.ok(texts(renderSettings(1)).includes('已保存。重启 DSH 后生效。'))
  const exportFile = button(renderSettings(1), '导出')
  await exportFile.props.onClick()
  assert.deepEqual(requests[2], { id: 3, action: 'export' })
  assert.ok(texts(renderSettings(1)).includes('已导出配置文件'))
  assert.equal(listeners.size, 0)
})

test('分享导入走原生 Modal，导入到目标会话', async () => {
  const fixtures = [
    { name: 'notes.md', mime: 'text/markdown', buffer: Buffer.from('# Deck') },
    { name: 'migration.tar.gz', mime: 'application/gzip', buffer: Buffer.alloc(360_000).map((_, index) => index % 251) },
  ]
  const pending = {
    token: 'batch',
    text: '原分享备注',
    files: fixtures.map(({ name, mime, buffer }) => ({ name, mime, bytes: buffer.length })),
  }
  const sessions = Array.from({ length: 7 }, (_, index) => ({
    sessionId: 'session-' + index, title: '会话 ' + index, updatedAt: index,
  }))
  sessions.push({ sessionId: 'child', title: '子会话', updatedAt: 100, origin: 'subagent' })
  const events = []
  const drafts = []
  let active
  let canAttach = false
  let finished = false
  const box = setup({
    effects: true,
    setTimeout(callback) { queueMicrotask(callback) },
    bridge: {
      pendingShare: () => (finished ? null : JSON.stringify(pending)),
      readShareFile: (token, index, offset, length) => {
        assert.equal(token, 'batch')
        assert.ok(length <= 256 * 1024)
        return fixtures[index].buffer.subarray(offset, offset + length).toString('base64')
      },
      finishShare: (token, done) => { finished = true; events.push(['finish', token, done]) },
    },
    document: {
      documentElement: { lang: 'zh-CN' },
      dispatchEvent(event) {
        assert.equal(event.type, 'deck-composer-share')
        const detail = event.detail
        if (!canAttach || active !== detail.sessionId) return
        drafts.push({ sessionId: detail.sessionId, files: detail.files, text: detail.text })
        detail.result = null
      },
    },
    context: {
      uiWorkspace: { openSession(sessionId) { events.push(['open', sessionId]); active = sessionId } },
      workspaces: { list: { getSnapshot: () => ({ items: [
        { workspaceId: 'older', sessionIds: ['session-1'] },
        { workspaceId: 'current', sessionIds: ['session-6'] },
      ] }) } },
      sessions: {
        list: { getSnapshot: () => ({ byId: Object.fromEntries(sessions.map(item => [item.sessionId, item])) }) },
        async create(options) {
          assert.equal(options.workspaceId, 'current')
          events.push(['create'])
          return 'new-session'
        },
      },
      remote: { session: { list: async () => ({ ok: true, value: sessions }) } },
    },
  })
  const layer = box.state.registrations.find(({ spec }) => spec.name === 'conversation.hero.frame')
  assert.ok(layer, '分享层应挂在 conversation.hero.frame 上')
  const mount = () => { box.resetHooks(); return render(layer.component({ children: null })) }
  mount()
  await new Promise(resolve => setTimeout(resolve, 0))
  let tree = mount()
  const modal = () => find(mount(), ui('modal'))
  assert.ok(modal(), '有批次时应弹出原生 Modal')
  assert.ok(texts(modal()).includes('导入到 Deck'))
  assert.ok(find(mount(), element => element.props['data-deck-share'] === ''))
  const targets = find(tree, element => element.props['data-deck-share-targets'] === '')
  assert.deepEqual(texts(targets), ['新建会话', '会话 6', '会话 5', '会话 4', '会话 3', '会话 2'])

  // 目标还没绑定好：保留批次、给出提示，不丢数据。
  const firstImport = button(modal(), '导入')
  assert.ok(firstImport, `弹窗里应有导入按钮：${texts(modal()).join(' / ')}`)
  await firstImport.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.ok(texts(modal()).some(text => text.includes('目标会话暂时无法接收分享')), texts(modal()).join(' / '))
  assert.deepEqual(events, [['create'], ['open', 'new-session']])

  // 换目标会话后重试：文件按块读出来交给 composer，然后关闭批次。
  tree = mount()
  const target = find(tree, element => ui('button')(element) && texts(element).includes('会话 6'))
  assert.ok(target, `目标会话应可点：${texts(tree).join(' / ')}`)
  target.props.onClick()
  canAttach = true
  const secondImport = button(modal(), '导入')
  assert.ok(secondImport, '第二次导入按钮应在')
  await secondImport.props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(events, [
    ['create'], ['open', 'new-session'], ['open', 'session-6'], ['finish', 'batch', true],
  ])
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].sessionId, 'session-6')
  assert.equal(drafts[0].text, '')
  for (const [index, file] of drafts[0].files.entries()) {
    assert.ok(file instanceof File)
    assert.equal(file.name, fixtures[index].name)
    assert.equal(file.type, fixtures[index].mime)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), fixtures[index].buffer)
  }
  assert.equal(modal(), undefined, '导入完成后弹窗关闭')
})

test('正在等待的 hand_to_user 按钮只打开所属会话和调用', () => {
  const messages = []
  const { state } = setup({
    document: { documentElement: { lang: 'zh-CN' } },
    handoffBridge: { postMessage: value => messages.push(JSON.parse(value)) },
  })
  const registration = state.registrations.find(({ spec }) => spec.name === 'tool.call.toolview')
  assert.equal(registration.spec.key, 'mcp__deck_phone__hand_to_user')
  const props = {
    callId: 'call-first',
    block: { argsRaw: '{"message":"请在副屏登录"}' },
    ...registration.spec.inject('session-one'),
  }
  const pending = render(registration.component({ ...props, phase: 'start' }))
  assert.ok(texts(pending).includes('请在副屏登录'))
  assert.ok(find(pending, ui('disclosure-row')), '手机行也走原生 DisclosureRow')
  button(pending, '我来操作').props.onClick()
  assert.deepEqual(messages, [{ sessionId: 'session-one', callId: 'call-first' }])
  assert.equal(button(render(registration.component({ ...props, phase: 'result' }))), undefined)
  const withoutBridge = setup()
  assert.equal(withoutBridge.state.registrations.some(({ spec }) => spec.name === 'tool.call.toolview'), false)
})

// 手机占用/授权卡片：错误码来自手机工具结果里的统一 JSON，卡片交给原生审批卡工厂。
function phoneResult(props, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return {
    callId: 'call-phone', toolName: 'mcp__deck_phone__phone_tap', phase: 'result',
    block: { isError: true, content: [{ type: 'text', text }] },
    ...props,
  }
}

function phoneSetup(bridge) {
  const calls = []
  const box = setup({ bridge, document: { documentElement: { lang: 'zh-CN' } } })
  const registration = box.state.registrations.find(({ spec }) => spec.name === 'tool.call.toolview'
    && spec.key === 'mcp__deck_phone__phone_tap')
  const cards = []
  const renderFactorySlot = (name, input) => {
    cards.push({ name, input })
    const children = [input.title, input.description].filter(value => typeof value === 'string')
    return { type: 'div', props: { 'data-ui': 'approval-card', 'data-slot': name, children }, children }
  }
  const propsFor = payload => ({
    ...phoneResult(registration.spec.inject('session-one'), payload),
    renderFactorySlot,
  })
  // mount 重来一份（重置 hook 值），rerender 保留组件状态（例如卡片是否收起）。
  const mount = payload => { box.resetView(); return render(registration.component(propsFor(payload))) }
  const rerender = payload => { box.resetHooks(); return render(registration.component(propsFor(payload))) }
  return { box, registration, cards, calls, mount, rerender, renderFactorySlot }
}

test('手机占用和授权错误码渲染成原生审批卡', () => {
  const { cards, mount } = phoneSetup({
    requestPhoneTakeover: (sessionId) => { cards.calls?.push?.(sessionId); return true },
    approvePhoneRequest: () => true,
    declinePhoneRequest: () => true,
  })
  for (const code of ['phone_in_use', 'phone_awaiting_takeover']) {
    const tree = mount({ ok: false, error: code })
    const card = find(tree, element => element.props['data-deck-phone-takeover'] === '')
    assert.ok(card, `${code} 应显示接管卡片`)
    for (const text of ['另一个会话正在使用手机', '这个会话要操作手机，需要先取得控制权。']) {
      assert.ok(texts(card).includes(text), `${code} 缺少 ${text}`)
    }
  }
  const takeover = cards.at(-1)
  assert.equal(takeover.name, 'conversation.approval.card', '接管卡片用原生审批卡工厂')
  assert.equal(takeover.input.title, '另一个会话正在使用手机')
  assert.equal(takeover.input.allowLabel, '强行接管')

  const permission = mount({
    ok: false, error: 'phone_permission_required',
    title: '允许操作微信？', detail: '这一步要点击发送', requestKey: 42, rememberable: true,
  })
  const card = find(permission, element => element.props['data-deck-phone-permission'] === '')
  assert.ok(card, '授权错误码应显示授权卡片')
  assert.ok(texts(card).includes('允许操作微信？'))
  assert.ok(texts(card).includes('这一步要点击发送'))
  const answer = cards.at(-1)
  assert.equal(answer.name, 'conversation.approval.card')
  assert.equal(answer.input.allowLabel, '允许一次')
  assert.equal(typeof answer.input.onAlways, 'function', 'rememberable 时提供本会话允许')

  mount({ ok: false, error: 'phone_permission_required', requestKey: 7 })
  assert.equal(cards.at(-1).input.onAlways, undefined, '不可记住时没有本会话允许')
})

test('手机卡片按钮调用对应原生桥方法', async () => {
  const { mount, rerender, cards, calls } = phoneSetup({
    requestPhoneTakeover: (sessionId) => { calls.push(['takeover', sessionId]); return true },
    approvePhoneRequest: (...args) => { calls.push(['approve', ...args]); return true },
    declinePhoneRequest: (...args) => { calls.push(['decline', ...args]); return true },
  })
  const takeover = { ok: false, error: 'phone_awaiting_takeover' }
  const permission = { ok: false, error: 'phone_permission_required', requestKey: 42, rememberable: true }

  mount(takeover)
  await cards.at(-1).input.onAllow()
  assert.deepEqual(calls, [['takeover', 'session-one']])
  assert.equal(rerender(takeover), null, '接管成功后卡片自己收起')

  calls.length = 0
  mount(takeover)
  await cards.at(-1).input.onReject()
  assert.deepEqual(calls, [], '继续等待不发请求')
  assert.equal(rerender(takeover), null, '继续等待只关掉卡片')

  mount(permission)
  await cards.at(-1).input.onAllow()
  await cards.at(-1).input.onAlways()
  await cards.at(-1).input.onReject()
  assert.deepEqual(calls, [['approve', 42], ['approve', 42, true], ['decline', 42]])
})

test('原生桥拒绝时卡片保持可重试', async () => {
  const { mount, rerender, cards } = phoneSetup({
    requestPhoneTakeover: () => false,
    approvePhoneRequest: () => false,
    declinePhoneRequest: () => false,
  })
  mount({ ok: false, error: 'phone_awaiting_takeover' })
  await assert.rejects(() => cards.at(-1).input.onAllow(), /takeover rejected/)
  const retried = find(rerender({ ok: false, error: 'phone_awaiting_takeover' }), element => element.props['data-deck-phone-takeover'] === '')
  assert.ok(texts(retried).some(text => text.includes('这次接管没有成功')), '失败后给出可重试说明')

  mount({ ok: false, error: 'phone_permission_required', requestKey: 5 })
  await assert.rejects(() => cards.at(-1).input.onAllow(), /phone answer rejected/)
  const again = find(rerender({ ok: false, error: 'phone_permission_required', requestKey: 5 }), element => element.props['data-deck-phone-permission'] === '')
  assert.ok(texts(again).some(text => text.includes('这次确认已经失效')))
})

test('旧版 App 缺少接管/授权方法时只显示说明', () => {
  const { mount, cards } = phoneSetup({})
  const takeover = mount({ ok: false, error: 'phone_in_use' })
  const takeoverCard = find(takeover, element => element.props['data-deck-phone-takeover'] === '')
  assert.ok(takeoverCard, '说明照常显示')
  assert.equal(cards.length, 0, '没有接管方法时不画卡片')
  assert.ok(texts(takeoverCard).includes('另一个会话正在使用手机'))
  assert.equal(button(takeoverCard), undefined, '不放点不动的按钮')

  const permission = mount({
    ok: false, error: 'phone_permission_required', requestKey: 7, rememberable: true,
  })
  const permissionCard = find(permission, element => element.props['data-deck-phone-permission'] === '')
  assert.ok(permissionCard, '说明照常显示')
  assert.ok(texts(permissionCard).includes('需要确认手机操作'), '没有 title 时用默认标题')
  assert.equal(button(permissionCard), undefined)
})

test('手机截图用原生灯箱查看', () => {
  const { box, registration, renderFactorySlot } = phoneSetup({})
  const props = () => ({
    ...registration.spec.inject('session-one'),
    toolName: 'mcp__deck_phone__phone_screenshot',
    callId: 'call-shot',
    phase: 'result',
    block: {
      isError: false,
      content: [
        { type: 'text', text: '已截图' },
        { type: 'image', mimeType: 'image/png', data: 'QUJD' },
      ],
    },
    renderFactorySlot,
  })
  box.resetView()
  const tree = render(registration.component(props()))
  assert.ok(texts(tree).includes('已截图'))
  const open = button(tree, '查看截图')
  assert.ok(open, '截图应给一个原生按钮')
  open.props.onClick()
  box.resetHooks()
  const lightbox = find(render(registration.component(props())), ui('lightbox'))
  assert.ok(lightbox, '点开后是原生 ImageLightbox')
  assert.ok(String(lightbox.props.src).startsWith('data:image/png;base64,'))
  assert.equal(lightbox.props.labels.dialog, '手机截图')
})

const completed = await Promise.all(results)
const failed = completed.filter(result => !result.ok)
console.log(JSON.stringify({ total: completed.length, failed: failed.length, results: completed }, null, 2))
if (failed.length > 0) process.exit(1)