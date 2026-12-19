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
  const state = { registrations: [], elements: [], calls: [], requires: [], effects: [], listeners: {} }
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
    Menu: (props) => props.open
      ? React.createElement('div', { 'data-ui': 'menu', 'data-value': props['data-value'], 'data-side': props.side || 'bottom' },
        props.anchor,
        (props.items || []).map(item => React.createElement('button', {
          type: 'button', key: item.id, 'data-item': item.id,
          onClick: () => { props.onSelect(item.id); props.onClose(); },
        }, item.label)))
      : React.createElement('span', { 'data-ui': 'grant-menu', 'data-value': props['data-value'], 'data-side': props.side || 'bottom' }, props.anchor),
    Input: (props) => React.createElement('input', {
      'data-ui': 'input', type: props.type, value: props.value, placeholder: props.placeholder,
      'aria-label': props['aria-label'], onChange: props.onChange,
    }),
    DisclosureRow: (props) => React.createElement('div', {
      'data-ui': 'disclosure-row', 'data-title': props.title, onClick: props.onToggle, 'data-running': props.running === true ? '' : undefined,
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
    addEventListener(type, listener) {
      if (typeof listener !== 'function') return
      const list = state.listeners[type] || (state.listeners[type] = [])
      list.push(listener)
    },
    removeEventListener(type, listener) {
      const list = state.listeners[type]
      if (!list) return
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
    },
    setTimeout: options.setTimeout ?? setTimeout,
    clearTimeout: options.clearTimeout ?? clearTimeout,
    setInterval: options.setInterval ?? (() => 0),
    clearInterval: options.clearInterval ?? (() => {}),
    DeckSettingsDocumentBridge: options.documentBridge,
    DeckPhoneHandoffBridge: options.handoffBridge,
    DeckPreviewSessions: options.previewSessions,
    DeckPreviewVoiceStatus: options.previewVoice,
  }
  if (options.settings !== undefined || options.bridge) {
    window.DeckShellBridge = {
      getAppSettings: () => JSON.stringify(options.settings),
      ...options.bridge,
    }
  }
  const sandbox = {
    window, document: options.document, File, CustomEvent, atob, AbortController,
    require(name) {
      state.requires.push(name)
      if (name === 'react') return React
      if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitives
      if (options.modules && Object.prototype.hasOwnProperty.call(options.modules, name)) {
        return options.modules[name]
      }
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
  const slots = {
    inject(name, callback) { state.injected = name; callback() },
    register(spec, component) { state.registrations.push({ spec, component }) },
  }
  state.slots = slots
  const ctx = {
    slots,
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
  assert.doesNotMatch(source, /color-mix\(|gradient\(|#[a-f\d]{3,8}\b|createElement\(['"](?:svg|path|style)['"]|letterSpacing|backgroundImage/i)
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

test('设置内容按 v4 的分区排列，侧栏保留 Deck 设置名称', () => {
  const { state } = setup({ settings: { host: { alive: true }, permissionGroups } })
  const tree = render(state.registrations[0].component())
  const labels = texts(tree)
  assert.equal(tree.children[0].children[0].type, 'h3')
  assert.equal(labels.includes('Deck 设置'), false)
  for (const label of ['连接', '通知与后台任务', '手机预览与操控', '诊断与关于']) {
    assert.ok(labels.includes(label), `缺少 ${label}`)
  }
  assert.equal(labels.includes('能力'), false, '主设置页不再保留能力分组')
  for (const label of ['画中画', 'Teach', '无障碍']) {
    assert.equal(find(tree, rowWith(label)), undefined, `设置页不应再显示 ${label}`)
  }
  // v4 去重：按需权限不再单独成组，主页面只留与连接/预览相关的行。
  assert.equal(labels.includes('按需权限'), false)
  assert.equal(labels.includes('麦克风'), false)
  assert.equal(labels.includes('自动归档会话'), false)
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
  assert.equal(group.children[0].props.style.fontWeight, 500)
  assert.equal(group.children[1].props.style.background, 'var(--dsw-alias-settings-card-fill, transparent)')
  assert.equal(group.children[1].props.style.backgroundImage, undefined)
  assert.equal(group.children[0].props.style.fontSize, '13px', '组标题 13/22/500')
  assert.ok(String(group.children[1].props.style.border).includes('settings-card-stroke'), '组内容在原生卡片里')
  assert.equal(group.children[1].props.style.padding, '0 16px')
})

test('长值行尾最多占一半宽度，标题列不被挤成竖排', () => {
  const longPhone = '手机控制还没准备好：请在「设置 › 手机操作」里完成一次连接，然后重试这次调用。'
  const { state } = setup({
    settings: {
      host: { alive: true },
      phone: longPhone,
      phoneControl: { enabled: true, ready: false },
      runtimeVersion: '0.3.0-alpha.1',
      permissionGroups,
    },
  })
  const tree = render(state.registrations[0].component())
  const connection = find(tree, rowWith('手机连接'))
  assert.ok(connection, '缺少手机连接行')
  const tail = connection.children[1]
  assert.equal(tail.props.style.maxWidth, '50%', '长状态最多占一半宽度，另一边留给标题/说明')
  assert.equal(connection.children[0].props.style.flex, '1 1 0%', '标题列继续参与弹性宽度')
  assert.ok(texts(connection).includes(longPhone), '长状态仍完整显示，只换行不截断')
  // 带控件/按钮的行尾保持完整宽度，不能被一半宽度裁掉控件。
  const runtime = find(tree, rowWith('DSH 运行时'))
  assert.ok(runtime, '缺少运行时行')
  assert.equal(runtime.children[1].props.style.maxWidth, undefined)
})

test('连接行用文案表达状态，不再给每行画状态点', () => {
  const { state } = setup({ settings: { host: { alive: true } } })
  const tree = render(state.registrations[0].component())
  const row = find(tree, rowWith('DSH 连接'))
  assert.ok(row, '缺少 DSH 连接行')
  assert.equal(find(row, ui('state-dot')), undefined, '设置行没有状态点')
  assert.ok(texts(row).includes('运行中'), '状态用文案')
})

test('主页权限行整行可点并走 openPermissionTarget，手机助手只读', () => {
  const opened = []
  const rows = [
    { key: 'notifications', title: '通知', status: '已开启', on: true },
    { key: 'battery', title: '不限制电池用量', status: '去开启', on: false },
    { key: 'overlay', title: '悬浮窗', status: '去开启', on: false },
    { key: 'accessibility', title: '无障碍', status: '已开启', on: true },
    { key: 'phoneHelper', title: '手机助手', status: '未连接', on: false },
  ]
  const { state } = setup({
    settings: {},
    bridge: {
      phoneStatus: () => JSON.stringify({ rows }),
      openPermissionTarget: (key) => { opened.push(key); return true },
    },
  })
  const tree = render(state.registrations[0].component())
  const clickable = [['通知', 'notifications'], ['不限制电池用量', 'battery']]
  for (const [label, key] of clickable) {
    const row = find(tree, rowWith(label))
    assert.ok(row, `缺少 ${label}`)
    assert.equal(row.type, 'button', `${label} 整行可点`)
    assert.ok(texts(row).includes(rows.find(item => item.key === key).status), '状态用文案')
    row.props.onClick()
  }
  assert.deepEqual(opened, ['notifications', 'battery'])
  assert.equal(find(tree, rowWith('无障碍')), undefined, '无障碍入口已移除')
  // 悬浮窗行走面板 B，不直接跳系统页；手机助手只读，说明就地展开。
  assert.equal(find(tree, rowWith('悬浮窗设置')).type, 'button')
  const helper = find(tree, rowWith('手机助手'))
  assert.equal(helper.type, 'div')
  assert.ok(texts(helper).some(text => text.includes('无障碍') && text.includes('Shizuku')))
  assert.equal(find(tree, rowWith('权限设置')), undefined)
})

test('新版原生桥提供 phoneAuth：手机操作、Shizuku、无线调试与手机助手都直接触发授权动作', () => {
  const calls = []
  const opened = []
  const rows = [
    { key: 'phoneHelper', title: '手机助手', status: '去设置', on: false },
  ]
  const { renderSettings } = setup({
    settings: {
      phoneAuth: true,
      phoneControl: { enabled: true, ready: false },
      shizuku: '未授权',
      wireless: '待配对',
      host: { alive: true },
    },
    bridge: {
      phoneStatus: () => JSON.stringify({ rows }),
      openPermissionTarget: (key) => { opened.push(key); return true },
      connectPhone: () => { calls.push('connectPhone'); return JSON.stringify({ ok: true, action: 'shizuku_permission' }) },
      grantShizuku: () => { calls.push('grantShizuku'); return JSON.stringify({ ok: true, action: 'shizuku_permission' }) },
      connectWireless: () => { calls.push('connectWireless'); return JSON.stringify({ ok: true, action: 'pairing' }) },
    },
  })
  const collapsed = renderSettings()
  const methods = find(collapsed, ui('disclosure-row'))
  assert.equal(methods.props['data-title'], '连接方式')
  assert.equal(find(collapsed, rowWith('无线调试')), undefined)
  methods.props.onClick()
  const tree = renderSettings()
  const setupRow = find(tree, rowWith('手机操作'))
  assert.ok(setupRow, '新版本要有「手机操作」设置入口')
  assert.equal(setupRow.type, 'button', '手机操作整行可点')
  assert.ok(texts(setupRow).includes('去连接'), '未就绪时显示去连接')
  setupRow.props.onClick()
  const shizukuRow = find(tree, rowWith('Shizuku'))
  assert.ok(shizukuRow, '连接区要有 Shizuku 入口')
  assert.equal(shizukuRow.type, 'button', 'Shizuku 行整行可点')
  assert.ok(texts(shizukuRow).includes('未授权'), '显示原生 Shizuku 状态')
  shizukuRow.props.onClick()
  const wirelessRow = find(tree, rowWith('无线调试'))
  assert.ok(wirelessRow, '连接区要有无线调试入口')
  assert.equal(wirelessRow.type, 'button', '无线调试行整行可点')
  assert.ok(texts(wirelessRow).includes('待配对'))
  assert.ok(texts(wirelessRow).some(text => text.includes('Deck 通知') && text.includes('6 位配对码') && text.includes('端口自动查找')))
  wirelessRow.props.onClick()
  const helper = find(tree, rowWith('手机助手'))
  assert.equal(helper.type, 'button', '有手机授权动作时手机助手整行可点')
  helper.props.onClick()
  assert.deepEqual(calls, ['connectPhone', 'grantShizuku', 'connectWireless', 'connectPhone'])
  assert.deepEqual(opened, [], '手机助手不再误走系统权限页')
  // 动作返回的结果就地显示，让用户知道下一步要开哪个系统页/授权。
  const fresh = renderSettings()
  assert.ok(texts(fresh).some(text => text.includes('Shizuku 的授权弹框')), '点击后显示 Shizuku 授权提示')
  // 手机连接面板里也给出同一组连接方式，不让没授权的人卡在面板。
  const entry = find(renderSettings(), rowWith('手机连接'))
  entry.props.onClick()
  const panel = find(renderSettings(), ui('modal'))
  assert.ok(find(panel, rowWith('手机助手')), '面板有手机助手入口')
  const panelShizuku = find(panel, rowWith('Shizuku'))
  assert.ok(panelShizuku, '面板有 Shizuku 入口')
  assert.equal(panelShizuku.type, 'button')
  panelShizuku.props.onClick()
  assert.equal(calls[calls.length - 1], 'grantShizuku')
  const panelWireless = find(panel, rowWith('无线调试'))
  assert.ok(panelWireless, '面板有无线调试入口')
  assert.deepEqual(texts(panelWireless), texts(wirelessRow))
  panelWireless.props.onClick()
  assert.equal(calls[calls.length - 1], 'connectWireless')
})

test('旧版 APK 没有 phoneAuth：不显示手机操作/无线调试入口，Shizuku 只显示状态', () => {
  const { state } = setup({
    settings: { phoneControl: { enabled: true, ready: false }, shizuku: '未授权' },
    bridge: { phoneStatus: () => JSON.stringify({ rows: [] }) },
  })
  const tree = render(state.registrations[0].component())
  assert.equal(find(tree, rowWith('手机操作')), undefined)
  assert.equal(find(tree, rowWith('无线调试')), undefined)
  const shizuku = find(tree, rowWith('Shizuku'))
  assert.ok(shizuku, '旧版仍显示 Shizuku 状态')
  assert.equal(shizuku.type, 'div', '没有授权动作时 Shizuku 行不可点')
})

test('悬浮窗面板三个开关，写入成功后才更新', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { floatingVisible: true, previewVisible: true, previewAutoHide: true },
    bridge: {
      setFloatingPreference(key, value) { calls.push([key, value]); return true },
      setPreviewAutoHide(value) { calls.push(['previewAutoHide', value]) },
      openPermissionTarget(key) { calls.push([key]); return true },
    },
  })
  find(renderSettings(), rowWith('悬浮窗设置')).props.onClick()
  const modal = () => find(renderSettings(), ui('modal'))
  const titles = ['悬浮胶囊', '副屏预览', '自动隐藏']
  for (const title of titles) {
    const toggle = () => find(find(modal(), rowWith(title)), ui('switch'))
    assert.equal(toggle().props['aria-checked'], true)
    toggle().props.onClick()
    assert.equal(toggle().props['aria-checked'], false)
  }
  assert.equal(find(modal(), rowWith('悬浮窗权限')), undefined, '悬浮窗设置里不再显示权限入口')
  assert.deepEqual(calls, [['floatingVisible', false], ['previewVisible', false], ['previewAutoHide', false]])
})

function voiceFixture(options = {}) {
  const serviceEffects = []
  const events = [], replies = [], inserted = [], calls = []
  const catalog = { selection: { providerId: 'local', language: 'zh' }, maxDurationSeconds: 60, maxAudioBytes: 4000000,
    providers: [{ id: 'local', preparation: { phase: 'ready' } }] }
  const speech = {
    catalog: async () => ({ ok: true, value: catalog }),
    transcribe: async (args, signal) => {
      calls.push({ args, signal })
      if (options.transcribe) return options.transcribe()
      return { ok: true, value: { text: 'hello' } }
    },
  }
  const { state, resetHooks } = setup({
    effects: true,
    previewSessions: { postMessage: raw => events.push(JSON.parse(raw)) },
    previewVoice: { postMessage: raw => replies.push(JSON.parse(raw)) },
    context: { sessions: options.sessions, effect(cb) { const cleanup = cb(); if (cleanup) serviceEffects.push(cleanup) }, inject(keys, bind) {
      if (!options.disabled && keys.includes('remote.speech')) bind({ remote: { speech }, effect: callback => callback() })
    } },
  })
  const slot = state.registrations.find(entry => entry.spec.id === 'deck-preview-voice')
  assert.ok(slot, 'voice receiver missing')
  assert.equal(slot.spec.name, 'conversation.input.dock')
  const props = { ...slot.spec.inject('alpha'), sessionId: 'alpha', input: { phase: 'idle' },
    inputActions: {
      captureInsertion: () => ({ draftRev: 9 }),
      insertText: (text, span) => { inserted.push([text, span.draftRev]); return !options.conflict },
      submit: () => assert.fail('voice must never submit'),
    } }
  const renderVoice = () => { resetHooks(); return slot.component(props) }
  renderVoice()
  async function send(action, extra = {}, event = {}) {
    const data = JSON.stringify({ type: 'deck-preview-voice', session: 'alpha', id: 'sample-id', action, ...extra })
    for (const handler of state.listeners.message || []) handler({ data, isTrusted: true, source: null, ...event })
    await new Promise(resolve => setImmediate(resolve))
  }
  return { state, events, replies, inserted, calls, send, catalog, renderVoice, close: () => [...state.effects, ...serviceEffects].forEach(f => f()) }
}

test('长按语音只插入原会话的草稿一次', async () => {
  const v = voiceFixture()
  assert.equal(v.events.at(-1).opened, 'alpha')
  await v.send('begin')
  assert.equal(v.replies.at(-1).status, 'ready')
  await v.send('audio', { chunk: 'UklGRg==' })
  await v.send('finish')
  await v.send('finish')
  assert.deepEqual(v.inserted, [['hello', 9]])
  assert.equal(v.calls.length, 1)
  assert.equal(v.calls[0].args.audioBase64, 'UklGRg==')
  assert.equal(v.calls[0].args.providerId, 'local')
  assert.equal(v.replies.at(-1).status, 'done')
  v.close()
  assert.equal(v.events.at(-1).closed, 'alpha')
})
test('拒绝其它窗口、合成消息、错会话、超限块和取消后的音频', async () => {
  const v = voiceFixture()
  await v.send('begin', {}, { source: {} })
  await v.send('begin', {}, { isTrusted: false })
  await v.send('begin', { session: 'beta' })
  assert.equal(v.replies.length, 0)
  await v.send('begin')
  await v.send('audio', { chunk: 'A'.repeat(49153) })
  assert.equal(v.replies.at(-1).status, 'invalid')
  await v.send('begin')
  await v.send('cancel')
  await v.send('finish')
  assert.equal(v.calls.length, 0)
  v.close()
})
test('未启用语音和识别服务未就绪时不录音', async () => {
  const disabled = voiceFixture({ disabled: true })
  await disabled.send('begin')
  assert.equal(disabled.replies.at(-1).status, 'disabled')
  disabled.close()
  const v = voiceFixture()
  v.catalog.providers[0].preparation.phase = 'missing'
  await v.send('begin')
  assert.equal(v.replies.at(-1).status, 'unprepared')
  v.close()
})
test('转写中关闭会话取消请求并丢弃迟到结果', async () => {
  let resolve
  const v = voiceFixture({ transcribe: () => new Promise(r => { resolve = r }) })
  await v.send('begin')
  await v.send('audio', { chunk: 'UklGRg==' })
  await v.send('finish')
  v.close()
  assert.equal(v.calls[0].signal.aborted, true)
  resolve({ ok: true, value: { text: 'late' } })
  await new Promise(r => setImmediate(r))
  assert.equal(v.inserted.length, 0)
})
test('识别期间草稿发生变化时保留手动插入', async () => {
  const v = voiceFixture({ conflict: true })
  await v.send('begin')
  await v.send('audio', { chunk: 'UklGRg==' })
  await v.send('finish')
  assert.equal(v.replies.at(-1).status, 'conflict')
  assert.ok(v.renderVoice())
  v.close()
})

test('切换语音提供方后旧录音不会发往新服务', async () => {
  const v = voiceFixture()
  await v.send('begin')
  await v.send('audio', { chunk: 'UklGRg==' })
  v.catalog.selection.providerId = 'other'
  await v.send('finish')
  assert.equal(v.calls.length, 0)
  assert.equal(v.replies.at(-1).status, 'changed')
  v.close()
})
test('空结果和识别失败不改输入框也不重试', async () => {
  for (const [answer, status] of [[{ ok: true, value: { text: ' ' } }, 'empty'],
    [{ ok: false, error: { details: { code: 'sign-in-required' } } }, 'signin']]) {
    const v = voiceFixture({ transcribe: () => Promise.resolve(answer) })
    await v.send('begin')
    await v.send('audio', { chunk: 'UklGRg==' })
    await v.send('finish')
    assert.equal(v.calls.length, 1)
    assert.equal(v.inserted.length, 0)
    assert.equal(v.replies.at(-1).status, status)
    v.close()
  }
})
function reviewFixture(rows, options = {}) {
  const sent = [], created = [], released = []
  const sessions = {
    list: { getSnapshot: () => ({ phase: options.phase || 'ready', ids: Object.keys(rows), byId: rows }) },
    async create(request) {
      created.push(request.workspaceId)
      rows.fresh = { running: false, blank: true }
      return 'fresh'
    },
    retain(id) {
      return {
        ready: Promise.resolve({ sessionId: id, session: {
          prompt: async (content, mode) => {
            sent.push([id, content[0].text, mode])
            if (options.fail) throw Error('offline')
            return { ok: true }
          },
        }}),
        release: () => released.push(id),
      }
    },
  }
  const v = voiceFixture({ sessions, disabled: options.disabled })
  const command = (action, extra) => v.send(action, {
    type: 'deck-voice-review', capsule: !options.bubble, session: options.session ?? 'alpha', ...extra,
  })
  async function preview() {
    await command('begin')
    if (v.replies.at(-1)?.status !== 'ready') return v.replies.at(-1)
    await command('audio', { chunk: 'UklGRg==' })
    await command('finish')
    return v.replies.at(-1)
  }
  return { ...v, sent, created, released, command, preview }
}
test('浮窗预览仅展示，确认后只向唯一运行会话排队一次，不读写当前草稿', async () => {
  const v = reviewFixture({ alpha: { running: false }, work: { running: true, title: '任务' } })
  const reply = await v.preview()
  assert.equal(reply?.status, 'review')
  assert.equal(reply.text, 'hello')
  assert.deepEqual(reply.targets, ['任务'])
  assert.deepEqual(v.inserted, [])
  assert.equal(v.sent.length, 0)
  await v.command('confirm', { chunk: '0', text: 'wrong' })
  await v.command('confirm', { chunk: '0' })
  assert.deepEqual(v.sent, [['work', 'hello', 'queue']])
  assert.deepEqual(v.released, ['work'])
  assert.equal(v.replies.at(-1).status, 'sent')
  v.close()
})
test('仅在用户确认时新建会话，点外部不会创建，跳过子代理和空闲会话', async () => {
  for (const dismiss of [true, false]) {
    const v = reviewFixture({ idle: { running: false }, child: { running: true, origin: 'subagent' } }, { session: '' })
    const reply = await v.preview()
    assert.deepEqual(reply?.targets, [null])
    assert.equal(v.created.length, 0)
    if (dismiss) await v.command('cancel')
    await v.command('confirm', { chunk: '0' })
    assert.equal(v.created.length, dismiss ? 0 : 1)
    assert.deepEqual(v.sent, dismiss ? [] : [['fresh', 'hello', 'queue']])
    v.close()
  }
})
test('多任务优先当前运行会话，未命中时需显式选择，副屏绝不转发到别处', async () => {
  const rows = { work: { running: true, title: '甲' }, alpha: { running: true, title: '乙' } }
  for (const [options, targets, choice] of [[{}, ['乙'], '0'], [{ session: 'idle' }, ['甲', '乙'], '1'], [{ bubble: true }, ['乙'], '0']]) {
    const v = reviewFixture(rows, options)
    assert.deepEqual((await v.preview())?.targets, targets)
    await v.command('confirm', { chunk: choice })
    assert.deepEqual(v.sent, [['alpha', 'hello', 'queue']])
    v.close()
  }
})
test('预览确认前已结束、目标丢失、索引越界及会话清单未就绪均不派发', async () => {
  for (const reason of ['ended', 'missing', 'index', 'pending']) {
    const rows = { alpha: { running: true } }
    const v = reviewFixture(rows, { bubble: reason === 'missing', phase: reason === 'pending' ? 'pending' : 'ready' })
    if (reason === 'missing') delete rows.alpha
    await v.preview()
    if (reason === 'ended') rows.alpha.running = false
    await v.command('confirm', { chunk: reason === 'index' ? '2' : '0' })
    assert.equal(v.sent.length + v.created.length, 0)
    v.close()
  }
})
test('断连不重放，未安装语音插件时仍返回安装提示', async () => {
  const v = reviewFixture({ alpha: { running: true } }, { fail: true })
  await v.preview()
  await v.command('confirm', { chunk: '0' })
  await v.command('confirm', { chunk: '0' })
  assert.equal(v.sent.length, 1)
  assert.equal(v.replies.at(-1).status, 'send-failed')
  v.close()
  const missing = reviewFixture({}, { disabled: true })
  assert.equal((await missing.preview())?.status, 'disabled')
  missing.close()
})


test('副屏预览把 DSH 会话运行状态上报给原生', () => {
  const posted = []
  const listeners = []
  const cleanups = []
  let snapshot = {
    phase: 'ready',
    ids: ['s1', 's2'],
    byId: { s1: { running: true }, s2: { running: false } },
  }
  setup({
    previewSessions: { postMessage(value) { posted.push(JSON.parse(value)) } },
    context: {
      effect(effect) {
        const stop = effect()
        if (typeof stop === 'function') cleanups.push(stop)
      },
      sessions: {
        list: {
          getSnapshot: () => snapshot,
          subscribe(listener) {
            listeners.push(listener)
            return () => {
              const index = listeners.indexOf(listener)
              if (index >= 0) listeners.splice(index, 1)
            }
          },
        },
      },
    },
  })
  assert.deepEqual(posted, [{ active: ['s1'] }])
  snapshot = {
    phase: 'ready',
    ids: ['s1', 's2'],
    byId: { s1: { running: false }, s2: { running: true } },
  }
  listeners.slice().forEach(listener => listener())
  assert.deepEqual(posted, [{ active: ['s1'] }, { active: ['s2'] }])
  listeners.slice().forEach(listener => listener())
  assert.equal(posted.length, 2, '运行状态未变化时不重复上报')
  cleanups.forEach(stop => stop())
  assert.equal(listeners.length, 0, '卸载后取消会话订阅')
})

test('音量键熄屏读取原生开关，写入成功后才更新', () => {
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
  assert.equal(toggle().props['aria-checked'], false, '桥返回 false 时不改本地状态')
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], true)
  assert.deepEqual(calls, [true, true])
  // 只保留一个总开关：没有熄屏方案，也不再把功能限定在任务里。
  const modal = () => find(renderSettings(), ui('modal'))
  assert.equal(find(modal(), rowWith('熄屏方案')), undefined)
  assert.equal(find(modal(), ui('segmented')), undefined)
  assert.ok(!texts(modal()).some(text => text.includes('任务')), '文案不再限定任务')
  assert.ok(!texts(modal()).some(text => text.includes('熄屏方案')), '不再提供方案选择')
  // 旧 APK 没有这个字段：入口还在，但说明要升级。
  const older = setup({ settings: {} })
  const oldEntry = find(older.renderSettings(), rowWith('音量键熄屏'))
  assert.ok(oldEntry, '旧 APK 仍显示入口')
  assert.ok(texts(oldEntry).some(text => text.includes('请更新 Deck 客户端')), '说明要升级')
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
  for (const name of ['DSH 运行时', 'Deck 插件', 'APP 版本']) {
    assert.ok(find(modal, rowWith(name)))
  }
  assert.equal(find(modal, rowWith('Bridge 插件')), undefined)
  assert.equal(find(modal, rowWith('Touch 插件')), undefined)
  button(find(modal, rowWith('Deck 插件')), '更新').props.onClick()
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
  assert.ok(texts(find(modal, rowWith('Deck 插件'))).some(text => text.includes('0.4.2 → 0.4.3')))
  button(find(modal, rowWith('Deck 插件')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'latest'], ['download', 'plugins'], ['download', 'all']])
})

test('组合包没有更新时显示已是最新，而不是尚未检查', () => {
  const rows = {
    bridge: { current: '0.3.21', version: '0.3.21', phase: 'current' },
    runtime: { current: '0.2.3-alpha.4', version: '0.2.3-alpha.4', phase: 'current' },
    apk: { current: '0.1.87', version: '0.1.87', phase: 'current' },
  }
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.2.3-alpha.4', runtimeChannel: 'alpha', deckUpdates: { channel: 'alpha', rows } },
    bridge: { checkDeckUpdates: () => true, downloadDeckUpdate: () => true },
  })
  button(find(renderSettings(), rowWith('DSH 运行时')), '检查更新').props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  const pack = find(modal, rowWith('Deck 插件'))
  assert.ok(texts(pack).some(text => text.includes('已是最新')), '组合包显示已是最新')
  assert.ok(!texts(pack).some(text => text.includes('尚未检查')), '不能再落回尚未检查')
  assert.equal(button(modal, '一键更新').props.disabled, true, '全部已是最新时一键更新仍禁用')
})

test('运行时可用且快照没有 touch 行时，一键更新可用', () => {
  const calls = []
  const rows = {
    bridge: { current: '0.3.21', version: '0.3.21', phase: 'current' },
    runtime: { current: '0.2.3-alpha.4', version: '0.2.3-alpha.5', phase: 'available' },
    apk: { current: '0.1.87', version: '0.1.87', phase: 'current' },
  }
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.2.3-alpha.4', runtimeChannel: 'alpha', deckUpdates: { channel: 'alpha', rows } },
    bridge: {
      checkDeckUpdates(channel) { calls.push(['check', channel]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
    },
  })
  const about = find(renderSettings(), element => element.children[0]?.type === 'h3' && texts(element.children[0]).includes('诊断与关于'))
  button(find(about, rowWith('DSH 运行时')), '检查更新').props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.ok(texts(find(modal, rowWith('Deck 插件'))).some(text => text.includes('已是最新')))
  assert.ok(texts(find(modal, rowWith('DSH 运行时'))).some(text => text.includes('可更新')))
  assert.equal(button(modal, '一键更新').props.disabled, false, '存在可更新项时一键更新可用')
  button(find(modal, rowWith('DSH 运行时')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'alpha'], ['download', 'runtime'], ['download', 'all']])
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

const allModals = (node) => {
  const out = []
  walk(node, null, element => { if (element.props['data-ui'] === 'modal') out.push(element) })
  return out
}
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

test('手机连接只保留设备开关，直接使用 DSH 官方恢复接口', async () => {
  const calls = []
  const ok = value => ({ ok: true, value })
  const data = { persistentAvailable: true, allowedApps: [{id:'a',name:'甲'}], blockedApps: [{id:'b',name:'乙'}] }
  const { renderSettings } = setup({
    settings: { phoneControl: { enabled: true } },
    context: { get: service => service === 'remote.cuaAccess' && ({
      applications: async () => ok(data),
      retryApproval: async id => { calls.push('retry:'+id); data.blockedApps = []; return ok() },
      revoke: async id => { calls.push('revoke:'+id); data.allowedApps = []; return ok() },
    }) },
    bridge: { setPhoneControlEnabled: () => true },
  })
  const panel = openPhonePanel(renderSettings)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(find(blockWith(panel(), '手机控制'), ui('switch')))
  assert.equal(blockWith(panel(), '能力'), undefined)
  assert.ok(texts(panel()).includes('始终拒绝'))
  assert.ok(texts(panel()).includes('始终允许'))
  await find(find(panel(), rowWith('乙')), ui('button')).props.onClick()
  await find(find(panel(), rowWith('甲')), ui('button')).props.onClick()
  assert.deepEqual(calls, ['retry:b', 'revoke:a'])
  assert.ok(texts(panel()).includes('暂无已保存的应用权限。'))
  assert.doesNotMatch(source, /setPhoneGrant|phoneApps|phoneGrants|setPhoneGroup|revokePhoneGrants/)
})

test('官方服务不可用时显示重试，不写入本地授权', () => {
  const { renderSettings } = setup({settings: { phoneControl: { enabled: true } }})
  const panel = openPhonePanel(renderSettings)
  assert.ok(texts(panel()).includes('无法读取应用权限，请检查「自动电脑操作」是否已开启。'))
})

test('主页按 key 取 phoneStatus() 状态；按需权限只在应用列表里出现', () => {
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
  for (const label of ['通知', '不限制电池用量', '手机助手', '悬浮窗设置']) {
    assert.ok(labels.includes(label), `缺少 ${label}`)
  }
  assert.equal(find(tree, rowWith('无障碍')), undefined, '无障碍入口已移除')
  assert.equal(find(tree, rowWith('悬浮窗设置')).type, 'button', 'overlay 行打开面板 B')
  assert.equal(find(tree, rowWith('悬浮窗设置')).children[1] !== undefined, true)
  // 按需权限（相机/应用列表）不在主页，避免重复入口。
  assert.equal(labels.includes('相机'), false)
  assert.equal(labels.includes('应用列表'), false)
  assert.equal(labels.includes('按需权限'), false)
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

test('主页面将控制权限与连接区分，关闭时不隐式授权', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { host: { alive: true }, phoneAuth: true, phoneControl: { enabled: false, ready: false },
      wireless: '未配对', shizuku: '已授权', runtimeVersion: '0.3.0-alpha.1' },
    bridge: {
      connectPhone: () => calls.push('connect'),
      setPhoneControlEnabled: value => { calls.push(value); return true },
    },
  })
  const main = renderSettings()
  assert.ok(find(main, element => element.props['data-deck-overview'] === ''))
  assert.equal(find(main, rowWith('DSH 运行时')).props.style.flexDirection, 'column')
  find(main, rowWith('手机操作')).props.onClick()
  assert.deepEqual(calls, [])
  const panel = find(renderSettings(), element => element.props['data-deck-phone-panel'] === '')
  assert.ok(panel)
  const toggle = find(blockWith(panel, '手机控制'), ui('switch'))
  assert.equal(toggle.props['aria-checked'], false)
  toggle.props.onClick()
  assert.deepEqual(calls, [true])
})

test('没有连接方法的旧客户端不显示可点击的连接方式', () => {
  const { renderSettings } = setup({ settings: {
    phoneAuth: true, shizuku: '未安装', wireless: '未配对', phoneControl: { enabled: true },
  } })
  const main = renderSettings()
  assert.notEqual(find(main, rowWith('手机操作'))?.type, 'button')
  find(main, ui('disclosure-row')).props.onClick()
  assert.equal(find(renderSettings(), rowWith('无线调试')).type, 'div')
})

test('连接前重读授权，撤权后即使页面尚未刷新也不发起连接', () => {
  const calls = []
  let enabled = true
  const { renderSettings } = setup({
    settings: { phoneAuth: true, phoneControl: { enabled: true } },
    bridge: {
      getAppSettings: () => JSON.stringify({ phoneAuth: true, phoneControl: { enabled } }),
      connectPhone: () => calls.push('connect'),
    },
  })
  const main = renderSettings()
  enabled = false
  find(main, rowWith('手机操作')).props.onClick()
  assert.deepEqual(calls, [])
  assert.ok(find(renderSettings(), element => element.props['data-deck-phone-panel'] === ''))
})

test('自动电脑操作开关读写官方配置表单，不影响手机控制', async () => {
  const writes = []
  const phoneCalls = []
  const snapshot = { status: 'ready', value: { enabled: true }, writable: true, base: {}, user: {} }
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    set: async (field, value) => {
      writes.push([field, value])
      snapshot.value = { ...snapshot.value, [field]: value }
      return true
    },
  }
  const { renderSettings } = setup({
    settings: { phoneControl: { enabled: true } },
    context: { get: service => service === 'configForms' ? { get: id => id === 'deck-cua-preferences' ? form : null } : undefined },
    bridge: { setPhoneControlEnabled: value => { phoneCalls.push(value); return true } },
  })
  const main = renderSettings()
  const sw = find(find(main, rowWith('自动电脑操作')), ui('switch'))
  assert.ok(sw, 'Deck 设置应有官方自动电脑操作开关')
  assert.equal(sw.props['aria-checked'], true)
  sw.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(writes, [['enabled', false]])
  assert.deepEqual(phoneCalls, [], 'profile 开关不改写设备总开关')
  assert.equal(find(find(renderSettings(), rowWith('自动电脑操作')), ui('switch')).props['aria-checked'], false)
  assert.ok(texts(renderSettings()).includes('已关闭。开启后可重新授权应用。'))
})

test('仍挂载官方 ui-cua 行的旧宿主可继续读取同一开关', () => {
  const snapshot = { status: 'ready', value: { enabled: true }, writable: true, base: {}, user: {} }
  const form = { getSnapshot: () => snapshot, subscribe: () => () => {}, describe: undefined }
  const forms = {
    get: id => id === 'ui-cua' ? form : null,
    describe: () => ({ getSnapshot: () => ({ view: { namespaces: [{ ns: 'ui-cua' }] } }), subscribe: () => () => {} }),
  }
  const { renderSettings } = setup({
    settings: { phoneControl: { enabled: true } },
    context: { get: service => service === 'configForms' ? forms : undefined },
  })
  const sw = find(find(renderSettings(), rowWith('自动电脑操作')), ui('switch'))
  assert.ok(sw)
  assert.equal(sw.props['aria-checked'], true)
})

test('官方开关保存失败时显示错误且不伪装成功', async () => {
  const snapshot = { status: 'ready', value: { enabled: true }, writable: true, base: {}, user: {} }
  const form = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    set: async () => false,
  }
  const { renderSettings } = setup({
    settings: { phoneControl: { enabled: true } },
    context: { get: service => service === 'configForms' ? { get: id => id === 'deck-cua-preferences' ? form : null } : undefined },
  })
  find(find(renderSettings(), rowWith('自动电脑操作')), ui('switch')).props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const tree = renderSettings()
  assert.ok(texts(tree).includes('自动电脑操作没有保存成功，请重试。'))
  assert.equal(find(find(tree, rowWith('自动电脑操作')), ui('switch')).props['aria-checked'], true)
})

test('官方 Remote 缺失时只按需挂载一次，已有 Remote 时不重复注册', async () => {
  const mounts = []
  const cleanups = []
  let disposed = 0
  let existing = null
  const ctx = {
    get: service => service === 'remote.cuaAccess' ? existing : undefined,
    remote: {
      $mount: async contribution => {
        mounts.push(contribution)
        existing = { applications: async () => ({ ok: true, value: { allowedApps: [], blockedApps: [], persistentAvailable: true } }) }
        return async () => { existing = null }
      },
    },
    plugin(apply) {
      const promise = Promise.resolve().then(() => apply(ctx))
      promise.dispose = () => { disposed += 1 }
      return promise
    },
    effect(factory) {
      const off = factory()
      if (typeof off === 'function') cleanups.push(off)
    },
  }
  setup({ context: ctx, modules: { zod: { z: {} } } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(mounts.length, 1, '缺失时挂载一次官方 Remote')
  assert.equal(mounts[0].package, '@deepseek-ai/dsh-cua')
  const second = setup({
    context: { ...ctx, get: service => service === 'remote.cuaAccess' ? existing : undefined },
    modules: { zod: { z: {} } },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(mounts.length, 1, '已有 Remote 时跳过挂载')
  cleanups.forEach(off => off())
  assert.ok(disposed >= 1, 'Bridge 卸载时释放已挂载的 Remote')
  assert.equal(second.state.registrations[0].spec.name, 'settings.section')
})

test('应用权限区分功能关闭、暂不支持持久化和读取失败', async () => {
  const closed = setup({
    settings: { phoneControl: { enabled: true } },
    context: {
      get: service => {
        if (service === 'configForms') {
          return { get: id => id === 'deck-cua-preferences' ? { getSnapshot: () => ({ status: 'ready', value: { enabled: false }, writable: true }), subscribe: () => () => {} } : null }
        }
        if (service === 'remote.cuaAccess') throw new Error('must not read while closed')
        return undefined
      },
    },
  })
  const closedPanel = openPhonePanel(closed.renderSettings)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(texts(closedPanel()).some(text => text.includes('自动电脑操作已关闭')))

  const unsupported = setup({
    settings: { phoneControl: { enabled: true } },
    context: {
      get: service => service === 'remote.cuaAccess' ? ({
        applications: async () => ({ ok: true, value: { allowedApps: [], blockedApps: [], persistentAvailable: false } }),
      }) : undefined,
    },
  })
  const unsupportedPanel = openPhonePanel(unsupported.renderSettings)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(texts(unsupportedPanel()).includes('当前配置不支持保存应用权限。'))
  assert.ok(texts(unsupportedPanel()).includes('当前配置无法保存应用权限。'))

  const failed = setup({
    settings: { phoneControl: { enabled: true } },
    context: { get: service => service === 'remote.cuaAccess' ? ({ applications: async () => ({ ok: false, error: new Error('offline') }) }) : undefined },
  })
  const failedPanel = openPhonePanel(failed.renderSettings)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(texts(failedPanel()).includes('无法读取应用权限，请检查「自动电脑操作」是否已开启。'))
  assert.ok(find(failedPanel(), ui('button')), '读取失败应保留重试')
})

function fakePending(questions, snapshot = {}) {
  const state = { channel: 'waterfall', closed: false, ...snapshot }
  const answers = []
  return {
    kind: 'question',
    key: 'question:test:1',
    sessionId: 'session-test',
    questions,
    answers,
    snapshot: () => state,
    state,
    answer: async payload => { answers.push(payload) },
  }
}

const firstUseItem = {
  id: 'cua-first-use',
  question: 'New feature: computer use',
  detail: 'DeepSeek Harness can now operate desktop apps for you. You will be asked to approve any app before the agent accesses it.',
  options: [{ label: 'Got it' }],
}

function approvalItem(remember) {
  return {
    id: 'cua-app-access',
    question: 'Allow computer use to launch if needed, read, capture, and control Probe?',
    detail: 'Once allowed, the agent can view and operate this app. You can manage app permissions anytime in plugin settings.',
    options: [
      { label: 'Allow for this session' }, { label: 'Deny' },
      ...(remember ? [{ label: 'Always allow' }, { label: 'Always deny' }] : []),
    ],
    intent: {
      kind: 'approval',
      approve: 'Allow for this session',
      reject: 'Deny',
      ...(remember ? { remember: { approve: 'Always allow', reject: 'Always deny' } } : {}),
      subject: { name: 'Probe' },
      display: {
        question: { zh: '允许智能体自动操作此应用吗？', en: 'Allow agent to control this application via computer use?' },
        detail: { zh: '允许后，智能体将能够查看并操作此应用。你可随时在插件设置中管理应用权限。', en: 'Once allowed, the agent can view and operate this app.' },
        approve: { zh: '本会话允许', en: 'Allow for this session' },
      },
    },
  }
}

function composerBox(pending) {
  const pendingMap = new Map()
  if (pending) pendingMap.set('session-test', pending)
  const scope = {
    uiSession: { pendingInteractions: { getSnapshot: () => pendingMap } },
    get: () => undefined,
  }
  return setup({ context: { inject: (deps, callback) => { callback(scope) } } })
}

test('官方审批问题沿用原答案标签、风险提示、记住选择和截止时间', async () => {
  const pending = fakePending([approvalItem(true)])
  const box = composerBox(pending)
  const registration = box.state.registrations.find(({ spec }) => spec.name === 'conversation.composer'
    && spec.select({ pendingInteraction: pending })?.kind === 'approval')
  assert.ok(registration, '应注册官方应用授权 composer')
  const matched = registration.spec.select({ pendingInteraction: pending })
  const holds = []
  const inputProps = {
    matched,
    useQuestionCard: (key, selector) => selector({ autoReject: { remainingMs: 2500, hold: () => holds.push(key) } }),
    resolveText: value => (value && typeof value === 'object') ? (value.zh || value.en || '') : String(value ?? ''),
    renderFactorySlot: (name, input) => ({ slot: name, input }),
  }
  const element = registration.component(inputProps)
  assert.equal(element.slot, 'conversation.approval.card')
  const input = element.input
  assert.equal(input.title, '允许智能体自动操作此应用吗？')
  assert.equal(input.description, '允许后，智能体将能够查看并操作此应用。你可随时在 Deck 设置 → 手机连接 → 已保存的应用权限中管理应用权限。')
  assert.equal(input.allowLabel, '本会话允许')
  assert.equal(input.subject.name, 'Probe')
  assert.equal(input.warning.label, '风险提示')
  assert.match(input.warning.detail, /网络游戏/)
  assert.equal(input.rejectCountdown.remainingMs, 2500)
  input.rejectCountdown.onClear()
  assert.deepEqual(holds, [pending.key])
  assert.equal(input.canAnswer(), true)
  await input.onAllow()
  await input.onReject()
  await input.remember.onAllow()
  await input.remember.onReject()
  assert.deepEqual(JSON.parse(JSON.stringify(pending.answers)), [
    { answers: [{ id: 'cua-app-access', selected: ['Allow for this session'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Deny'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Always allow'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Always deny'] }] },
  ])
  assert.ok(box.state.registrations.some(({ spec }) => spec.name === 'conversation.composer'
    && spec.select({ pendingInteraction: { kind: 'question', questions: [{ id: 'cua-app-access', intent: { kind: 'approval' } }] } }) === null), '选择器只匹配完整官方请求')
})

test('只有两个官方选项时不制造持久化选项，关闭状态不可回答', async () => {
  const pending = fakePending([approvalItem(false)])
  const box = composerBox(pending)
  const registration = box.state.registrations.find(({ spec }) => spec.name === 'conversation.composer'
    && spec.select({ pendingInteraction: pending })?.kind === 'approval')
  const matched = registration.spec.select({ pendingInteraction: pending })
  const inputProps = {
    matched,
    useQuestionCard: () => undefined,
    resolveText: value => (value && typeof value === 'object') ? (value.zh || value.en || '') : String(value ?? ''),
    renderFactorySlot: (name, input) => ({ slot: name, input }),
  }
  const input = registration.component(inputProps).input
  assert.equal(input.remember, undefined, '宿主没有记住选项时不得自造持久化')
  assert.equal(input.rejectCountdown, undefined)
  pending.state.closed = true
  assert.equal(input.canAnswer(), false)
})

test('官方首次使用说明显示风险要点并把原选项标签提交回原问题', async () => {
  const pending = fakePending([firstUseItem])
  const box = composerBox(pending)
  const registration = box.state.registrations.find(({ spec }) => spec.name === 'conversation.composer'
    && spec.select({ pendingInteraction: pending })?.kind === 'first-use')
  assert.ok(registration, '应注册官方首次使用说明 composer')
  const matched = registration.spec.select({ pendingInteraction: pending })
  box.resetHooks()
  const element = render(registration.component({
    matched,
    useQuestionCard: (key, selector) => selector({ autoReject: { remainingMs: 2300, hold: () => {} } }),
  }))
  assert.ok(texts(element).includes('新功能：自动电脑操作'))
  assert.ok(texts(element).some(text => text.includes('按应用授权')))
  assert.ok(texts(element).some(text => text.includes('副屏操作')))
  assert.ok(texts(element).some(text => text.includes('随时停止')))
  const action = find(element, ui('button'))
  assert.ok(action, '首次说明应有确认按钮')
  assert.ok(texts(action).some(text => text.includes('知道了 (3s)')))
  action.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(JSON.parse(JSON.stringify(pending.answers)), [{ answers: [{ id: 'cua-first-use', selected: ['Got it'] }] }])
  const closed = fakePending([firstUseItem], { channel: 'none', closed: true })
  const closedBox = composerBox(closed)
  const closedReg = closedBox.state.registrations.find(({ spec }) => spec.name === 'conversation.composer'
    && spec.select({ pendingInteraction: closed })?.kind === 'first-use')
  closedBox.resetHooks()
  const closedTree = render(closedReg.component({
    matched: closedReg.spec.select({ pendingInteraction: closed }),
    useQuestionCard: () => undefined,
  }))
  const closedButton = find(closedTree, ui('button'))
  assert.equal(closedButton.props.disabled, true)
})

const completed = await Promise.all(results)
const failed = completed.filter(result => !result.ok)
console.log(JSON.stringify({ total: completed.length, failed: failed.length, results: completed }, null, 2))
if (failed.length > 0) process.exit(1)
