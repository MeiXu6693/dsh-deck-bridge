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

test('设置分区仍叫 Deck 设置，并注册 CUA 应用授权 composer', () => {
  const { state } = setup()
  const sections = state.registrations.filter(({ spec }) => spec.name === 'settings.section')
  assert.equal(sections.length, 1)
  assert.equal(sections[0].spec.id, 'app')
  assert.equal(sections[0].spec.order, -100)
  assert.equal(sections[0].spec.label(), 'Deck 设置')
  const composer = state.registrations.find(({ spec }) => spec.name === 'conversation.composer')
  assert.ok(composer, 'cua 应用授权需要接管 conversation.composer')
  assert.equal(composer.spec.priority, -1)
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



/** phoneApps() 的一页：列表用 changed（非默认授权项数）汇总，不出现用户号。 */
const phoneApps = (patch = {}) => ({
  needsPermission: false,
  total: 1,
  apps: [
    { package: 'com.miui.calculator', label: '计算器', allowed: 1, denied: 1, changed: 3, changedAt: 3 },
  ],
  ...patch,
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

test('手机连接行打开面板 A：只读摘要、总开关、能力组、应用授权列表', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [
        { key: 'accessibility', title: '无障碍', status: '已开启', on: true },
        { key: 'phoneHelper', title: '手机助手', status: '已连接', on: true },
      ] }),
      phoneApps: () => JSON.stringify(phoneApps()),
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(modal, '打开后应出现原生 Modal')
  const labels = texts(modal)
  // 顶上一行只读摘要，面板里不再重复通知/电池/无障碍这些行。
  assert.ok(labels.includes('无障碍已开启 · 手机助手已连接'), `摘要：${labels.join('|')}`)
  assert.equal(find(modal, rowWith('通知')), undefined, '面板里不重复通知行')
  for (const label of ['手机控制', '观察屏幕', '点击与输入', '应用授权', '计算器', 'com.miui.calculator']) {
    assert.ok(labels.includes(label), `面板缺少 ${label}`)
  }
  assert.equal(find(blockWith(modal, '手机控制'), ui('switch')).props['aria-checked'], true)
  // 能力组改成三态菜单：INPUT 在 fixture 里是关闭的，触发按钮显示「拒绝」。
  const groupTrigger = find(find(blockWith(modal, '能力'), rowWith('点击与输入')), element => element.type === 'button')
  assert.ok(texts(groupTrigger).includes('拒绝'), texts(groupTrigger).join('|'))
  assert.ok(labels.includes('能力组关闭后，即使应用被允许也不可用。'))
  // 列表行：应用名 + 包名 + 汇总状态，不出现用户号。
  const app = find(modal, rowWith('计算器'))
  assert.ok(texts(app).includes('已修改 3 项'))
  assert.equal(labels.some(text => /用户\s*0/.test(text)), false)
})

test('面板写入都走原生桥：总开关、能力组、详情里的授权与撤销', () => {
  const calls = []
  const bridge = {
    phoneGrants: () => JSON.stringify(phoneGrants()),
    phoneStatus: () => JSON.stringify({ rows: [] }),
    phoneApps: () => JSON.stringify(phoneApps()),
    setPhoneControlEnabled: (on) => { calls.push(['control', on]); return true },
    setPhoneGroupEnabled: (group, on) => { calls.push(['group', group, on]); return true },
    setPhoneGroupMode: (group, mode) => { calls.push(['groupMode', group, mode]); return true },
    setPhoneGrant: (pkg, user, group, decision) => { calls.push(['grant', pkg, user, group, decision]); return true },
    revokePhoneGrants: (pkg, user) => { calls.push(['revoke', pkg, user]); return true },
  }
  const { renderSettings } = setup({ settings: {}, bridge })
  const modal = openPhonePanel(renderSettings)
  find(blockWith(modal(), '手机控制'), ui('switch')).props.onClick()
  const groupRow = find(find(blockWith(modal(), '能力'), rowWith('点击与输入')), element => element.type === 'button')
  groupRow.props.onClick()
  const allowItem = find(allModals(renderSettings())[0], element => element.type === 'button' && texts(element).join('') === '允许')
  allowItem.props.onClick()
  find(modal(), rowWith('计算器')).props.onClick()
  const detail = () => allModals(renderSettings())[1]
  const decisions = []
  const grantRowLabels = ['观察屏幕', '点击与输入', '按名字启动应用', '系统操作']
  grantRowLabels.forEach(label => {
    const trigger = find(find(detail(), rowWith(label)), element => element.type === 'button')
    const text = texts(trigger).join('')
    decisions.push(text.includes('允许') && !text.includes('每次') ? 'allow' : (text.includes('拒绝') ? 'deny' : 'ask'))
  })
  assert.deepEqual(decisions, ['allow', 'ask', 'deny', 'ask'])
  const observeRow = find(detail(), rowWith('观察屏幕'))
  find(observeRow, element => element.type === 'button').props.onClick()
  const denyItem = find(allModals(renderSettings())[1], element => element.type === 'button' && texts(element).includes('拒绝'))
  denyItem.props.onClick()
  // 系统命令行同样要能选「允许」并写到原生桥，不能停在默认。
  const systemRow = find(detail(), rowWith('系统操作'))
  find(systemRow, element => element.type === 'button').props.onClick()
  const systemMenu = find(detail(), ui('menu'))
  assert.equal(systemMenu.props['data-side'], 'top', '系统命令在弹窗最下面，菜单向上展开')
  const allowSystem = find(systemMenu, element => element.type === 'button' && texts(element).join('') === '允许')
  allowSystem.props.onClick()
  button(detail(), '撤销').props.onClick()
  assert.deepEqual(calls, [
    ['control', false],
    ['groupMode', 'INPUT', 'allow'],
    ['grant', 'com.miui.calculator', 0, 'OBSERVE', 'deny'],
    ['grant', 'com.miui.calculator', 0, 'SYSTEM_COMMAND', 'allow'],
    ['revoke', 'com.miui.calculator', 0],
  ])
})

test('写入失败就地提示，不弹 alert', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify(phoneApps()),
      setPhoneControlEnabled: () => false,
    },
  })
  const modal = openPhonePanel(renderSettings)
  find(blockWith(modal(), '手机控制'), ui('switch')).props.onClick()
  assert.ok(find(modal(), element => element.props.role === 'status'
    && texts(element).some(text => text.includes('没有写入成功'))), '失败要有就地提示')
})

test('没有应用时给一行空态说明', () => {
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants({ apps: [] })),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify({ needsPermission: false, total: 0, apps: [] }),
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(texts(modal).includes('还没有应用申请过手机控制授权'))
})

test('旧版 APK 没有 phoneGrants/phoneApps 时面板说明不支持，而不是留空壳', () => {
  const { renderSettings } = setup({ settings: {}, bridge: { phoneStatus: () => JSON.stringify({ rows: [] }) } })
  const modal = openPhonePanel(renderSettings)()
  const labels = texts(modal)
  assert.ok(labels.includes('当前 Deck 客户端不支持能力授权'))
  assert.ok(find(modal, element => texts(element).some(text => text.includes('没有应用列表接口'))), '旧 APK 说明没有列表接口')
  assert.equal(find(blockWith(modal, '手机控制'), ui('switch')).props['aria-checked'], false)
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

test('应用列表用 phoneApps 分页：默认 50，滚到底加载下一页并追加', () => {
  const calls = []
  const pages = [
    { needsPermission: false, total: 3, apps: [
      { package: 'com.a', label: 'A', allowed: 0, denied: 0 },
      { package: 'com.b', label: 'B', allowed: 2, denied: 0 },
    ] },
    { needsPermission: false, total: 3, apps: [{ package: 'com.c', label: 'C', allowed: 0, denied: 1 }] },
  ]
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: (query, offset, limit) => {
        calls.push([query, offset, limit])
        return JSON.stringify(pages[calls.length - 1] || { needsPermission: false, total: 3, apps: [] })
      },
    },
  })
  const modal = openPhonePanel(renderSettings)
  assert.deepEqual(calls, [['', 0, 50]])
  assert.ok(find(modal(), rowWith('A')) && find(modal(), rowWith('B')))
  const more = find(modal(), rowWith('加载更多'))
  more.props.onClick()
  assert.deepEqual(calls[1], ['', 2, 50])
  const after = modal()
  assert.ok(find(after, rowWith('A')) && find(after, rowWith('C')), '第二页追加而不是替换')
})

test('没有「已安装应用信息」权限时只给一行提示，去开启走系统页', () => {
  const opened = []
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify({ needsPermission: true, total: 0, apps: [] }),
      openPermissionTarget: (key) => { opened.push(key); return true },
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(texts(modal).includes('需要「已安装应用信息」权限才能列出应用'))
  button(modal, '去开启').props.onClick()
  assert.deepEqual(opened, ['installedApps'])
})


test('授予「已安装应用信息」后，权限变化事件让列表自动重载', () => {
  const calls = []
  let allowed = true
  const { state, renderSettings } = setup({
    settings: {},
    effects: true,
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: (query, offset, limit) => {
        calls.push([query, offset, limit])
        return JSON.stringify(allowed
          ? { needsPermission: false, total: 1, apps: [{ package: 'com.b', label: 'B', allowed: 0, denied: 0 }] }
          : { needsPermission: true, total: 0, apps: [] })
      },
    },
  })
  const modal = openPhonePanel(renderSettings)
  modal()
  const listeners = state.listeners['deck-permissions-changed'] || []
  assert.ok(listeners.length >= 1, '面板开着时要监听权限变化')
  const before = calls.length
  listeners.forEach(listener => listener())
  assert.ok(calls.length > before, '事件后要重新拉列表')
  const after = modal()
  assert.ok(find(after, rowWith('B')), '重载后出现应用列表')
})

test('搜索框零样式，200ms 防抖后按 query 重查首页', () => {
  const calls = []
  const timers = []
  const { renderSettings } = setup({
    settings: {},
    setTimeout: (fn) => { timers.push(fn); return timers.length },
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: (query, offset, limit) => { calls.push([query, offset, limit]); return JSON.stringify(phoneApps()) },
    },
  })
  const modal = openPhonePanel(renderSettings)
  const input = find(modal(), ui('input'))
  assert.ok(input, '搜索框用原生 Input')
  assert.equal(input.props.placeholder, '搜索应用')
  input.props.onChange({ target: { value: 'calc' } })
  assert.equal(calls.length, 1, '防抖期间不查')
  timers[timers.length - 1]()
  assert.deepEqual(calls[1], ['calc', 0, 50])
})

test('应用详情：标题=应用名、副标题=包名，改完刷新列表', () => {
  const calls = []
  const listPages = [
    { needsPermission: false, total: 1, apps: [{ package: 'com.b', label: 'B', allowed: 0, denied: 0, changed: 0 }] },
    { needsPermission: false, total: 1, apps: [{ package: 'com.b', label: 'B', allowed: 1, denied: 0, changed: 1 }] },
  ]
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants({ apps: [{ package: 'com.b', user: 0, label: 'B', grants: [] }] })),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify(listPages[Math.min(calls.length, 1)]),
      setPhoneGrant: (pkg, user, group, decision) => { calls.push(['grant', pkg, user, group, decision]); return true },
    },
  })
  const modal = openPhonePanel(renderSettings)
  find(modal(), rowWith('B')).props.onClick()
  const detail = () => allModals(renderSettings())[1]
  assert.equal(detail().children[0], 'B')
  assert.equal(detail().children[1], 'com.b', '副标题是包名，没有用户号')
  const observe = find(detail(), rowWith('观察屏幕'))
  const trigger = find(observe, element => element.type === 'button')
  trigger.props.onClick()
  const deny = find(allModals(renderSettings())[1], element => element.type === 'button' && texts(element).includes('拒绝'))
  deny.props.onClick()
  assert.deepEqual(calls[0], ['grant', 'com.b', 0, 'OBSERVE', 'deny'])
  assert.ok(find(allModals(renderSettings())[0], rowWith('B')), '改完列表刷新')
})

test('全部撤销逐个调 revokePhoneGrants，未授权应用不重复撤销', () => {
  const calls = []
  const apps = [
    { package: 'com.a', label: 'A', allowed: 1, denied: 0, changed: 1 },
    { package: 'com.b', label: 'B', allowed: 0, denied: 0, changed: 0 },
    { package: 'com.c', label: 'C', allowed: 0, denied: 0, changed: 1 },
  ]
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify({ needsPermission: false, total: 3, apps }),
      revokePhoneGrants: (pkg) => { calls.push(pkg); return true },
    },
  })
  const modal = openPhonePanel(renderSettings)()
  button(modal, '全部撤销').props.onClick()
  assert.deepEqual(calls, ['com.a', 'com.c'])
})
test('每次询问也计入已修改，列表不再只显示允许/拒绝', () => {
  const apps = [
    { package: 'com.ask', label: 'Ask', allowed: 0, denied: 0, changed: 1 },
    { package: 'com.none', label: 'None', allowed: 0, denied: 0, changed: 0 },
  ]
  const { renderSettings } = setup({
    settings: {},
    bridge: {
      phoneGrants: () => JSON.stringify(phoneGrants()),
      phoneStatus: () => JSON.stringify({ rows: [] }),
      phoneApps: () => JSON.stringify({ needsPermission: false, total: 2, apps }),
    },
  })
  const modal = openPhonePanel(renderSettings)()
  assert.ok(texts(find(modal, rowWith('Ask'))).includes('已修改 1 项'))
  assert.ok(texts(find(modal, rowWith('None'))).includes('未修改'))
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
      phoneGrants: () => JSON.stringify({ enabled: false, groups: [], apps: [] }),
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
      phoneGrants: () => JSON.stringify({ enabled, groups: [], apps: [] }),
      connectPhone: () => calls.push('connect'),
    },
  })
  const main = renderSettings()
  enabled = false
  find(main, rowWith('手机操作')).props.onClick()
  assert.deepEqual(calls, [])
  assert.ok(find(renderSettings(), element => element.props['data-deck-phone-panel'] === ''))
})

test('CUA 应用授权问题由 Deck 接管并渲染原生审批卡', async () => {
  const { state } = setup({ document: { documentElement: { lang: 'zh-CN' } } })
  const registration = state.registrations.find(({ spec }) => spec.name === 'conversation.composer')
  assert.ok(registration, '需要 conversation.composer 注册')
  const { spec, component } = registration
  const answers = []
  let closed = false
  const pending = {
    kind: 'question',
    key: 'question:42',
    questions: [{
      id: 'cua-app-access',
      question: 'Allow computer use to launch if needed, read, capture, and control 支付宝?',
      detail: 'Once allowed, the agent can view and operate this app.',
      intent: {
        kind: 'approval',
        approve: 'Allow for this session',
        reject: 'Deny',
        remember: { approve: 'Always allow', reject: 'Always deny' },
        subject: { name: '支付宝' },
        display: {
          question: { en: 'Allow agent?', zh: '允许智能体自动操作此应用吗？' },
          detail: { en: 'Once allowed...', zh: '允许后，智能体将能够查看并操作此应用。' },
          approve: { en: 'Allow for this session', zh: '本会话允许' },
        },
      },
    }],
    snapshot: () => ({ channel: closed ? 'none' : 'rpc', closed }),
    answer: async payload => { answers.push(payload) },
  }
  const notCua = { ...pending, questions: [{ ...pending.questions[0], id: 'ask-question' }] }
  assert.equal(spec.select({ pendingInteraction: notCua }), null, '普通 ask_user 问题不接管')
  assert.equal(spec.select({ pendingInteraction: { ...pending, kind: 'approval' } }), null)
  const matched = spec.select({ pendingInteraction: pending })
  assert.ok(matched)
  const cards = []
  const renderFactorySlot = (name, input) => {
    cards.push({ name, input })
    return { type: 'div', props: { 'data-ui': 'approval-card', 'data-slot': name }, children: [input.title] }
  }
  const tree = render(component({ matched, renderFactorySlot }))
  assert.ok(find(tree, element => element.props['data-deck-cua-approval'] === ''))
  const card = cards.at(-1)
  assert.equal(card.name, 'conversation.approval.card', '必须渲染 DSH 原生审批卡')
  assert.equal(card.input.title, '允许智能体自动操作此应用吗？')
  assert.equal(card.input.description, '允许后，智能体将能够查看并操作此应用。')
  assert.equal(card.input.allowLabel, '本会话允许')
  assert.equal(card.input.warning.label, '风险提示')
  assert.equal(card.input.subject.name, '支付宝')
  assert.equal(card.input.canAnswer(), true)
  await card.input.onAllow()
  await card.input.onReject()
  await card.input.remember.onAllow()
  await card.input.remember.onReject()
  assert.deepEqual(JSON.parse(JSON.stringify(answers)), [
    { answers: [{ id: 'cua-app-access', selected: ['Allow for this session'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Deny'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Always allow'] }] },
    { answers: [{ id: 'cua-app-access', selected: ['Always deny'] }] },
  ])
  closed = true
  assert.equal(card.input.canAnswer(), false, '关闭的问题不能再回答')
})

const completed = await Promise.all(results)
const failed = completed.filter(result => !result.ok)
console.log(JSON.stringify({ total: completed.length, failed: failed.length, results: completed }, null, 2))
if (failed.length > 0) process.exit(1)
