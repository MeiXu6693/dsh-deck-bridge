// dsh-deck-bridge 的单测：Deck 设置、原生权限调用和运行时通道切换。
//   npm test
// 界面全部由 DSH 原生 primitives 组合（DisclosureRow/Tag/Button/Switch/SegmentedControl/
// StateDot/ImagePreview/Modal），所以替身只比对原生契约，不再比对自建样式。
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
    useRef(initial) {
      const index = hook++
      if (index === hooks.length) hooks.push({ current: initial })
      return hooks[index]
    },
    useState(initial) {
      const index = hook++
      if (index === hooks.length) hooks.push(typeof initial === 'function' ? initial() : initial)
      return [hooks[index], (next) => { hooks[index] = typeof next === 'function' ? next(hooks[index]) : next }]
    },
    useEffect(effect, deps) {
      // Match React's mount-only effects. Re-rendering the workflow list must
      // not start another fetch while the user is pressing Run.
      if (deps?.length === 0) {
        const index = hook++
        if (index < hooks.length) return
        hooks.push(true)
      }
      // 默认不执行副作用（避免真定时器）；需要验证副作用时显式开 effects。
      if (options.effects === true || options.documentBridge !== undefined) {
        const cleanup = effect()
        if (typeof cleanup === 'function') state.effects.push(cleanup)
      }
    },
  }
  // 原生组件库的替身：形状与真实 primitives 一致，只记录收到的 props。
  const primitives = {
    useModalLayer(_panel, open, close) { state.closeLayer = open ? close : null },
    IconChevronDownOutlineRegular: () => React.createElement('span', { 'data-ui': 'chevron-down' }),
    IconChevronLeftOutlineRegular: () => React.createElement('span', { 'data-ui': 'chevron-left' }),
    Button: (props) => React.createElement('button', {
      ...props, type: 'button', 'data-ui': 'button',
    }, props.children),
    Modal: (props) => props.open ? React.createElement('div', {
      'data-ui': 'modal', onClose: props.onClose, description: props.description,
    }, props.title, props.description, props.children, props.footer) : null,
    Switch: (props) => React.createElement('button', {
      type: 'button', 'data-ui': 'switch', role: 'switch', disabled: props.disabled, 'aria-checked': props.checked,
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
      disabled: Boolean(props.disabled || option.disabled),
      onClick: () => { if (!props.disabled && !option.disabled && option.value !== props.value) props.onChange(option.value); },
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
    DeckDevicePanel: options.devicePanel,
    DeckSettingsDocumentBridge: options.documentBridge,
    DeckPhoneHandoffBridge: options.handoffBridge,
    DeckPreviewSessions: options.previewSessions,
    DeckRemoteSettings: options.remoteSettings,
    DeckLocationPicker: options.locationPicker,
    DeckPreviewVoiceStatus: options.previewVoice,
  }
  if (options.settings !== undefined || options.bridge) {
    window.DeckShellBridge = {
      getAppSettings: () => JSON.stringify(options.settings),
      ...options.bridge,
    }
  }
  const sandbox = {
    window, document: options.document, File, CustomEvent, atob, AbortController, crypto: globalThis.crypto,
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
const aboutGroup = (tree) => find(tree, el => el.props['data-deck-group'] === '' && texts(el).includes('诊断与关于'))
const button = (node, label) => find(node, (element) => ui('button')(element)
  && (label === undefined || texts(element).includes(label)))

test('只注册一个 settings.section，nav 叫 Deck 设置', () => {
  const { state } = setup({ devicePanel: { request() {} } })
  assert.equal(state.injected, 'settings.section')
  assert.equal(state.registrations.length, 1)
  assert.equal(state.registrations[0].spec.name, 'settings.section')
  assert.equal(state.registrations[0].spec.id, 'app')
  assert.equal(state.registrations[0].spec.order, -100)
  assert.equal(state.registrations[0].spec.label(), 'Deck 设置')
})

test('client 声明 remote 注入，严格 Cordis 下配置页才能启动', () => {
  const { module } = setup()
  assert.ok(module.inject.includes('remote'), 'remote 是挂载 CUA 与跟随语音 remote 的必需服务')
  assert.ok(module.inject.includes('conversation'), '分享导入读取 conversation 服务')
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
  const { state } = setup({ locationPicker: { postMessage() {} } })
  const tree = render(state.registrations[0].component())
  assert.equal(tree.type, 'div')
  assert.equal(tree.props['aria-label'], 'Deck 设置')
  assert.equal(tree.props['data-deck-settings'], 'app')
  assert.equal(tree.props.style.display, 'flex')
  assert.equal(tree.props.style.gap, '28px', '与原生设置分区一致的 28px 间距')
})

test('App 设置请求只交给上游设置导航，卸载后移除监听', () => {
  const calls = [], cleanup = []
  const { state } = setup({ devicePanel: {}, context: {
    get: key => key === 'settingsNavigation' ? { open: ({ section }) => calls.push(section) } : undefined,
    effect: apply => cleanup.push(apply()),
  } })
  state.listeners['deck-open-settings'][0]()
  assert.deepEqual(calls, ['app'])
  cleanup.forEach(remove => remove?.())
  assert.equal(state.listeners['deck-open-settings'].length, 0)
})

test('Deck 设置与 Android Use 复用上游导航，普通浏览器只显示自动电脑操作', () => {
  const calls = []
  const context = { get: key => ({
    pluginNavigation: { openItem: id => calls.push(id) },
    settingsNavigation: { open: ({ section }) => calls.push(section) },
  })[key] }
  for (const phone of [true, false]) {
    const { state } = setup({ context, devicePanel: phone ? { request() {} } : undefined })
    const slot = name => state.registrations.find(({ spec }) => spec.name === name)
    const section = slot('settings.section')
    if (phone) {
      const tree = render(section.component({ close: () => calls.push('close') }))
      find(tree, rowWith('自动电脑操作')).props.onClick()
    } else assert.equal(section, undefined)
    const bundle = name => slot('plugins.bundle.settings').component({ subject: { kind: 'bundle', pkg: { name } } })
    assert.equal(bundle('other'), null)
    const links = render(bundle('dsh-deck-bridge'))
    const deck = find(links, rowWith('Deck 设置'))
    if (phone) deck.props.onClick()
    else assert.equal(deck, undefined)
    find(links, rowWith('自动电脑操作')).props.onClick()
  }
  assert.deepEqual(calls, ['close', 'ui-cua', 'app', 'ui-cua', 'ui-cua'])
})

const permissionGroups = [
  { title: '通知与后台任务', rows: [
    { key: 'notifications', title: '通知', detail: '接收任务进度', status: '已开启', enabled: true },
    { key: 'battery', title: '不限制电池用量', detail: '后台运行', status: '去开启', enabled: false },
  ] },
  { title: '手机操控', rows: [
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

function androidPage({ state, resetHooks }) {
  const section = state.registrations.find(({ spec }) => spec.name === 'plugins.detail.section')
  return () => {
    resetHooks()
    return render(section.component({ subject: { kind: 'item', id: 'ui-cua' } }))
  }
}

test('基础控制详情仅管理无障碍，查看详情不切屏或开启助手', () => {
  const calls = []
  const rows = [
    { key: 'accessibility', title: '无障碍', status: '去开启' },
    { key: 'assistant', title: '默认数字助理', status: '已设置' },
  ]
  const settings = {
    operationScreen: 'secondary', phoneSources: { basic: { singleProfile: true } },
    permissionGroups: [{ rows }], phoneControl: { tools: ['phone_list_apps'] },
  }
  const page = androidPage(setup({ settings, bridge: {
    setOperationScreen() { calls.push('screen') },
    setPhoneSource() { calls.push('source') },
    openPermissionTarget(key) { calls.push(key); return true },
  } }))
  const basic = find(page(), rowWith('基础控制'))
  assert.ok(texts(basic).join('').includes('无障碍 去开启'))
  assert.doesNotMatch(texts(basic).join(''), /默认数字助理/)
  basic.props.onClick()
  const modal = find(page(), ui('modal'))
  assert.ok(texts(modal).join('').includes('不会切换屏幕'))
  assert.equal(find(modal, rowWith('默认数字助理')), undefined)
  find(modal, rowWith('无障碍')).props.onClick()
  assert.deepEqual(calls, ['accessibility'])
  assert.equal(settings.operationScreen, 'secondary')
})

test('默认助理只在权限子页，最后一个高级连接关闭前可取消', () => {
  for (const enabled of [false, true]) {
    const calls = []
    const settings = {
      operationScreen: 'secondary',
      permissionGroups: [{ rows: [
        { key: 'assistant', title: '默认数字助理', status: '已设置' },
        { key: 'accessibility', title: '无障碍', status: '已开启' },
      ] }],
      phoneSources: { basic: { enabled, authorized: true, only: false }, shizuku: true, wireless: true },
    }
    const box = setup({ settings, bridge: {
      setOperationScreen(value) { calls.push(value); return true },
      setPhoneSource(key, on) { calls.push([key, on]); settings.phoneSources[key] = on; return { ok: true } },
    } })
    const home = box.renderSettings()
    assert.equal(find(home, rowWith('无障碍')), undefined)
    assert.equal(find(home, rowWith('默认数字助理')), undefined)
    find(home, rowWith('权限与后台')).props.onClick()
    assert.equal(texts(box.renderSettings()).filter(label => label === '默认数字助理').length, 1)
    box.resetView()
    const page = androidPage(box)
    const toggle = title => find(find(page(), rowWith(title)), ui('switch')).props
    assert.equal(toggle('基础控制')['aria-checked'], enabled)
    toggle('无线调试').onClick()
    assert.deepEqual(calls, [['wireless', false]])
    toggle('Shizuku').onClick()
    const dialog = find(page(), ui('modal'))
    assert.ok(texts(dialog).join('').includes(enabled ? '只能使用主屏' : '无法查看或操作手机'))
    button(dialog, '取消').props.onClick()
    assert.deepEqual(calls, [['wireless', false]])
    toggle('Shizuku').onClick()
    const confirm = find(page(), ui('modal'))
    assert.ok(find(confirm, n => n.props?.['data-deck-setting'] === 'shizuku:off'))
    button(confirm, '确认关闭').props.onClick()
    assert.deepEqual(calls, [['wireless', false], ['shizuku', false]])
  }
})

test('仅基础控制时保持主屏，开关与权限详情分别响应', () => {
  const calls = []
  const settings = { operationScreen: 'main', permissionGroups,
    phoneSources: { basic: { enabled: true, authorized: true, only: true } } }
  const page = androidPage(setup({ settings, bridge: {
    setOperationScreen(value) { calls.push(value); return true },
    setPhoneSource(key, on) { calls.push([key, on]); return { ok: true } },
  } }))
  const summary = texts(page()).join('')
  assert.ok(summary.indexOf('副屏需要') > summary.indexOf('操作屏幕'))
  assert.ok(summary.indexOf('副屏需要') < summary.indexOf('手机连接'))
  const secondary = find(page(), n => n.props?.['data-option'] === 'secondary')
  assert.equal(secondary.props.disabled, true)
  secondary.props.onClick()
  assert.deepEqual(calls, [])
  const basic = find(page(), rowWith('基础控制'))
  assert.ok(find(basic, n => n.props?.['data-deck-setting'] === 'basic:off'))
  find(basic, ui('switch')).props.onClick()
  assert.deepEqual(calls, [])
  button(find(page(), ui('modal')), '确认关闭').props.onClick()
  assert.deepEqual(calls, [['basic', false]])
})

test('只有文字读取能力时说明只读限制和操作前提', () => {
  const settings = { operationScreen: 'main', permissionGroups,
    phoneSources: { basic: { enabled: true, authorized: false, only: true } },
    phoneControl: { tools: ['phone_list_apps', 'phone_launch_app', 'phone_list_elements'] } }
  const page = androidPage(setup({ settings, bridge: { setOperationScreen() {}, setPhoneSource() {} } }))
  assert.match(texts(page()).join(''), /窗口只读.*开启无障碍服务.*副屏需要/)
})

test('失去唯一无障碍服务时手机连接提示重新开启', () => {
  const settings = { operationScreen: 'main', permissionGroups,
    phoneSources: { basic: { enabled: true, authorized: false, only: false, needsAccessibility: true } } }
  const page = androidPage(setup({ settings, bridge: { setOperationScreen() {}, setPhoneSource() {} } }))
  assert.match(texts(find(page(), rowWith('基础控制'))).join(''), /无障碍服务已断开，请重新开启/)
  assert.match(texts(page()).join(''), /手机连接 → 基础控制/)
})

test('三种连接独立，持久终端启用后才可修改，直接 Root 单独控制', async () => {
  const calls = []
  let enabled = false
  const manager = {
    async listBundles({ names }) {
      assert.equal(names[0], '@deepseek-ai/dsh-experimental-terminal-bundle')
      return { ok: true, value: [{ name: names[0], installed: false, enabled }] }
    },
  }
  const settings = { operationScreen: 'secondary', phoneSources: { shizuku: true, wireless: true, root: false }, androidTerminal: 'off' }
  const box = setup({
    effects: true, settings,
    context: { inject(keys, use) {
      if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect(fn) { fn() } })
    } },
    bridge: {
      setOperationScreen(value) { settings.operationScreen = value; return true },
      setPhoneSource(key, on) { calls.push([key, on]); settings.phoneSources[key] = on; return { ok: true } },
      setAndroidTerminal(mode) { calls.push(mode); settings.androidTerminal = mode; return true },
    },
  })
  const page = androidPage(box)
  const toggle = title => find(find(page(), rowWith(title)), ui('switch')).props
  const tick = () => new Promise(resolve => setImmediate(resolve))
  assert.equal(find(page(), rowWith('手机控制')), undefined)
  assert.equal(find(page(), rowWith('基础控制')), undefined)
  await tick()
  assert.ok(texts(page()).some(t => t.includes('启用「持久终端」')))
  for (const title of ['手机连接', 'Android 终端']) assert.ok(find(page(), n => n.type === 'h4' && texts(n).includes(title)))
  const order = texts(page())
  assert.ok(order.indexOf('操作屏幕') > -1 && order.indexOf('操作屏幕') < order.indexOf('手机连接'))
  assert.ok(order.indexOf('手机连接') < order.indexOf('Android 终端'))
  assert.equal(find(page(), ui('segmented')).props['data-value'], 'secondary')
  find(page(), n => n.props?.['data-option'] === 'main').props.onClick()
  assert.equal(settings.operationScreen, 'secondary')
  button(find(page(), ui('modal')), '取消').props.onClick()
  assert.equal(settings.operationScreen, 'secondary')
  find(page(), n => n.props?.['data-option'] === 'main').props.onClick()
  button(find(page(), ui('modal')), '切换到主屏').props.onClick()
  assert.equal(find(page(), ui('segmented')).props['data-value'], 'main')
  find(page(), n => n.props?.['data-option'] === 'secondary').props.onClick()
  assert.equal(settings.operationScreen, 'secondary')
  assert.equal(find(page(), ui('modal')), undefined)
  assert.equal(toggle('启用').disabled, true)
  toggle('启用').onClick()
  assert.deepEqual(calls, [])
  enabled = true
  page()
  await tick()
  assert.equal(toggle('启用').disabled, false)
  toggle('启用').onClick()
  await tick()
  assert.equal(toggle('优先使用 Root').disabled, true)
  toggle('Root').onClick()
  assert.equal(toggle('优先使用 Root').disabled, false)
  toggle('优先使用 Root').onClick()
  await tick()
  assert.deepEqual(calls, ['helper', ['root', true], 'root'])
  for (const name of ['Shizuku', '无线调试', 'Root']) assert.equal(toggle(name)['aria-checked'], true)
  enabled = false
  toggle('启用').onClick()
  await tick()
  // 即使持久终端已停用，仍允许用户撤销原有授权。重新开启需要再次检查插件。
  assert.equal(settings.androidTerminal, 'off')
  toggle('启用').onClick()
  await tick()
  assert.equal(toggle('启用').disabled, true)
  assert.deepEqual(calls, ['helper', ['root', true], 'root', 'off'])
})

test('旧客户端仅在官方 CUA 详情页内联设备开关与两种连接方式', () => {
  const calls = []
  const box = setup({
    settings: { phoneAuth: true, phoneControl: { enabled: true }, permissionGroups },
    context: { get: service => service === 'remote.cuaAccess' && (() => { throw new Error('CUA remote must not be read') })() },
    bridge: {
      openPermissionTarget(key) { calls.push(key) },
      connectPhone() { calls.push('auto') },
      setPhoneControlEnabled(on) { calls.push(on); return true },
      grantShizuku() { calls.push('grant'); return { ok: false, action: 'not_installed' } },
      connectWireless() { calls.push('wireless'); return '{"ok":true,"action":"pairing"}' },
    },
  })
  const section = box.state.registrations.find(({ spec }) => spec.name === 'plugins.detail.section')
  assert.equal(section.component({ subject: { kind: 'item', id: 'other' } }), null)
  assert.equal(section.component({ subject: { kind: 'bundle', id: 'ui-cua' } }), null)
  const page = androidPage(box)
  const tree = page()
  const rows = []
  walk(tree, null, el => { if (el.props['data-deck-row'] === '') rows.push(el) })
  assert.equal(rows.length, 3)
  for (const label of ['手机控制', 'Shizuku', '无线调试']) assert.ok(find(tree, rowWith(label)))
  for (const label of ['无障碍服务', '手机助手', '手机连接', '已保存的应用权限']) assert.equal(texts(tree).includes(label), false)
  assert.doesNotMatch(source, /setPhoneGrant|phoneApps|phoneGrants|setPhoneGroup|revokePhoneGrants/)
  assert.deepEqual(calls, [])
  find(tree, rowWith('Shizuku')).props.onClick()
  assert.ok(texts(page()).includes('未安装 Shizuku，先安装后再授权。'))
  find(tree, rowWith('无线调试')).props.onClick()
  assert.equal(find(page(), ui('modal')), undefined)
  find(tree, ui('switch')).props.onClick()
  assert.deepEqual(calls, ['grant', 'wireless', false])
})

test('设置首页只保留三个分组，侧栏保留 Deck 设置名称', () => {
  const { state } = setup({ settings: { host: { alive: true }, permissionGroups } })
  const tree = render(state.registrations[0].component())
  const labels = texts(tree)
  assert.equal(tree.children[0].children[0].type, 'h3')
  assert.equal(labels.includes('Deck 设置'), false)
  for (const label of ['运行与操控', '显示与交互', '诊断与关于']) {
    assert.ok(labels.includes(label), `缺少 ${label}`)
  }
  assert.equal(labels.includes('能力'), false, '主设置页不再保留能力分组')
  for (const label of ['画中画', 'Teach']) {
    assert.equal(find(tree, rowWith(label)), undefined, `设置页不应再显示 ${label}`)
  }
  assert.equal(labels.includes('按需权限'), false)
  assert.equal(labels.includes('其他权限'), false)
  assert.equal(find(tree, rowWith('无障碍服务')), undefined)
  assert.equal(labels.filter(x => x === '权限与后台').length, 1)
  assert.equal(labels.filter(x => x === '手机流程').length, 1)
  assert.equal(tree.children.filter(x => x?.type === 'section').length, 3)
  for (const title of ['麦克风', '相机', '通知使用权']) assert.equal(labels.includes(title), false)
  for (const label of ['连接', '手机控制', '手机连接', 'Shizuku', '无线调试', '手机助手', '运行中']) assert.equal(labels.includes(label), false)
  assert.equal(labels.includes('自动归档会话'), false)
  assert.equal(labels.includes('任务面板'), false, '任务面板入口应已移除')
  assert.equal(source.includes("'openJobs'"), false, '不该再调用快捷面板')
})

test('每一行都是原生设置行：左标题/说明、右侧值与控件', () => {
  const { state } = setup({ settings: { host: { alive: true }, permissionGroups } })
  const tree = render(state.registrations[0].component())
  const rows = []
  walk(tree, null, element => { if (element.props['data-deck-row'] === '') rows.push(element) })
  assert.ok(rows.length === 4, `设置行数量不符：${rows.length}`)
  assert.equal(find(tree, rowWith('DSH 运行时')), undefined)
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
  const longPhone = '无线调试尚未准备好，请在系统设置中打开无线调试后重新尝试连接。'
  const box = setup({ settings: { wireless: longPhone } })
  const connection = find(androidPage(box)(), rowWith('无线调试'))
  const tree = setup({ settings: {} }).renderSettings()
  const tail = connection.children[1]
  assert.equal(tail.props.style.maxWidth, '50%', '长状态最多占一半宽度，另一边留给标题/说明')
  assert.equal(connection.children[0].props.style.flex, '1 1 0%', '标题列继续参与弹性宽度')
  assert.ok(texts(connection).includes(longPhone), '长状态仍完整显示，只换行不截断')
  // 带控件/按钮的行尾保持完整宽度，不能被一半宽度裁掉控件。
  const volume = find(tree, rowWith('音量键熄屏'))
  assert.ok(find(volume, ui('switch')))
  assert.equal(volume.children[1].props.style.maxWidth, undefined)
})

test('手机目录只在宿主支持时展示，点击打开原生授权页', () => {
  const page = bridge => render(setup({ settings: {}, bridge }).state.registrations[0].component())
  assert.equal(find(page({}), rowWith('手机目录')), undefined)
  let opened = 0
  const tree = page({ openDeviceDirectories() { opened++ } })
  find(tree, rowWith('手机目录')).props.onClick()
  assert.equal(opened, 1)
})

test('不支持基础控制详情的旧版仍可从权限与后台进入助理系统选择页', () => {
  for (const status of ['未设置', '已设置']) {
    const opened = []
    const assistant = { key: 'assistant', title: '默认数字助理', status, enabled: status === '已设置' }
    const { renderSettings } = setup({
      settings: { permissionGroups: [{ rows: [assistant] }] },
      bridge: { openPermissionTarget(key) { opened.push(key); return true } },
    })
    find(renderSettings(), rowWith('权限与后台')).props.onClick()
    const tree = renderSettings()
    const entry = find(tree, rowWith(assistant.title))
    assert.equal(texts(tree).filter(label => label === assistant.title).length, 1)
    assert.ok(texts(tree).indexOf(assistant.title) > texts(tree).indexOf('电池用量'))
    assert.ok(texts(entry).includes(status))
    entry.props.onClick()
    assert.deepEqual(opened, [])
    button(find(renderSettings(), ui('modal')), '去设置').props.onClick()
    assert.deepEqual(opened, ['assistant'])
  }
})

function wakeSettings({ bundle = {}, phase = 'standby', remote = false, directory, write } = {}) {
  const name = '@deepseek-ai/dsh-experimental-voice-input-bundle'
  const settings = { vendorWake: false, voiceAutoSubmit: false, voiceConfirmation: {
    vendorWake: '确认唤醒录音', voiceAutoSubmit: '确认直接发送', enable: '开启', cancel: '取消',
  } }
  const requested = [], checked = [], disposers = {}
  const pluginManager = { async listBundles({ names }) {
    checked.push(...names)
    return { ok: true, value: bundle ? [{
      name, official: true, availability: 'installation', installed: false, enabled: true, ...bundle,
    }] : [] }
  } }
  const speech = {
    async catalog() {
      checked.push('catalog')
      return { ok: true, value: {
        selection: { providerId: 'chosen' },
        providers: [{ id: 'other', preparation: { phase: 'ready' } }, { id: 'chosen', preparation: { phase } }],
      } }
    },
    transcribe() { assert.fail('检查设置时不能转写录音') },
  }
  const box = setup({
    effects: true, settings, remoteSettings: remote ? { postMessage() {} } : undefined,
    document: { addEventListener() {}, removeEventListener() {} },
    bridge: {
      requestVoiceSetting(key, on) { requested.push([key, on]); return true },
      setWakeResponseModel: write && ((...args) => write(settings, ...args)),
    },
    context: { get: name => name === 'modelDirectories' ? directory : undefined, inject([key], use) {
      if (key === 'remote.pluginManager' || key === 'remote.speech') {
        use({ remote: { pluginManager, speech }, effect(fn) { disposers[key] = fn() } })
      }
    } },
  })
  const entry = () => find(box.renderSettings(), rowWith('语音唤醒'))
  const close = () => { for (const cleanup of box.state.effects) cleanup() }
  return { ...box, entry, close, checked, requested, settings, disposers, name }
}

test('缺少官方语音输入或未启用时置灰，远程连接不检查远端插件', async () => {
  for (const config of [
    { bundle: null }, { bundle: { official: false } }, { bundle: { availability: 'missing', installed: true } },
    { bundle: { enabled: false } }, { remote: true },
  ]) {
    const box = wakeSettings(config)
    assert.equal(box.entry().props.disabled, true)
    await new Promise(resolve => setImmediate(resolve))
    const row = box.entry()
    assert.equal(row.props.disabled, true)
    assert.equal(row.props.onClick, undefined)
    assert.match(texts(row).join(''), /官方「语音输入」.*默认识别模型/)
    if (config.remote) assert.deepEqual(box.checked, [])
    else if (config.bundle?.enabled !== false) assert.match(texts(row).join(''), /安装/)
    assert.equal(box.checked.includes('catalog'), false)
    assert.deepEqual(box.requested, [])
    box.close()
  }
})

test('内置语音输入待机可用，两个开关只出现在二级页且等待手机确认', async () => {
  const box = wakeSettings()
  const main = box.renderSettings()
  assert.equal(find(main, rowWith('厂商语音唤醒')), undefined)
  assert.equal(find(main, rowWith('自动输入指令')), undefined)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(box.checked, [box.name, 'catalog'])
  box.entry().props.onClick()
  const page = box.renderSettings()
  assert.equal(page.props['aria-label'], '语音唤醒')
  assert.equal(find(page, rowWith('通知')), undefined)
  const expected = []
  for (const [title, key] of [['厂商语音唤醒', 'vendorWake'], ['自动输入指令', 'voiceAutoSubmit']]) {
    const toggle = () => find(find(box.renderSettings(), rowWith(title)), ui('switch'))
    assert.equal(toggle().props['aria-checked'], false)
    toggle().props.onClick()
    const dialog = find(box.renderSettings(), ui('modal'))
    assert.equal(dialog.props.description, box.settings.voiceConfirmation[key])
    assert.equal(button(dialog, '取消').props['data-modal-autofocus'], true)
    assert.equal(button(dialog, '开启').props['data-deck-voice-confirm'], key)
    button(dialog, '取消').props.onClick()
    assert.equal(find(box.renderSettings(), ui('modal')), undefined)
    assert.deepEqual(box.requested, expected)
    toggle().props.onClick()
    button(find(box.renderSettings(), ui('modal')), '开启').props.onClick()
    expected.push([key, true])
    assert.deepEqual(box.requested, expected)
    assert.equal(toggle().props['aria-checked'], false)
  }
  find(page, element => element.props['data-page-back'] === '').props.onClick()
  box.entry().props.onClick()
  box.renderSettings()
  box.state.closeLayer()
  assert.ok(box.entry())
  box.close()
})

test('唤醒应答保留手机的开关状态，试听与切换音色不触发合成或修改朗读设置', async () => {
  const box = wakeSettings()
  const chosen = []
  let previews = 0
  Object.assign(box.settings, { wakeReply: false, wakeReplyVoice: 'random' })
  box.settings.voiceConfirmation.wakeReply = '锁屏唤醒也会应答'
  Object.assign(box.window.DeckShellBridge, {
    setWakeReplyVoice(id) { chosen.push(id); box.settings.wakeReplyVoice = id; return true },
    previewWakeReply() { previews++; return true },
  })
  assert.equal(find(box.renderSettings(), rowWith('应答音色')), undefined)
  await new Promise(resolve => setImmediate(resolve))
  box.entry().props.onClick()
  const toggle = () => find(find(box.renderSettings(), rowWith('唤醒应答')), ui('switch'))
  const voices = () => find(box.renderSettings(), rowWith('应答音色'))
  const choose = id => {
    find(voices(), el => el.props['aria-label'] === '应答音色').props.onClick()
    find(voices(), el => el.props['data-item'] === id).props.onClick()
  }
  assert.ok(texts(voices()).includes('随机'))
  assert.ok(texts(box.renderSettings()).join('').includes('一声蛙鸣「呱」'))
  button(voices(), '试听').props.onClick()
  assert.equal(previews, 1)
  assert.equal(toggle().props['aria-checked'], false)
  assert.deepEqual(box.requested, [])
  choose('tide')
  assert.ok(texts(voices()).includes('暗潮（男声）'))
  toggle().props.onClick()
  const first = find(box.renderSettings(), ui('modal'))
  assert.match(first.props.description, /锁屏唤醒/)
  button(first, '取消').props.onClick()
  assert.deepEqual(box.requested, [])
  toggle().props.onClick()
  const modal = find(box.renderSettings(), ui('modal'))
  assert.equal(button(modal, '开启').props['data-deck-voice-confirm'], 'wakeReply')
  button(modal, '开启').props.onClick()
  assert.equal(toggle().props['aria-checked'], false)
  box.settings.wakeReply = true
  for (const listener of box.state.listeners['deck-permissions-changed']) listener()
  assert.equal(toggle().props['aria-checked'], true)
  choose('stella')
  assert.ok(texts(voices()).includes('海星（女声）'))
  const listen = button(voices(), '试听')
  assert.equal(listen.props['data-deck-setting'], 'wakeReply:preview')
  listen.props.onClick()
  choose('random')
  toggle().props.onClick()
  assert.deepEqual(chosen, ['tide', 'stella', 'random'])
  assert.equal(previews, 2)
  assert.deepEqual(box.requested, [['wakeReply', true], ['wakeReply', false]])
  box.close()
})

test('旧版宿主和不支持应答音色的桥均不展示应答设置', async () => {
  for (const legacy of [false, true]) {
    const box = wakeSettings()
    if (legacy) box.settings.wakeReply = true
    else box.window.DeckShellBridge.setWakeReplyVoice = () => assert.fail('旧版宿主不可切换')
    box.entry()
    await new Promise(resolve => setImmediate(resolve))
    box.entry().props.onClick()
    assert.equal(find(box.renderSettings(), rowWith('唤醒应答')), undefined)
    assert.equal(find(box.renderSettings(), rowWith('应答音色')), undefined)
    box.close()
  }
})

test('语音确认随应用离开前台而取消，关闭已启用的开关无需再确认', async () => {
  const box = wakeSettings()
  box.settings.voiceAutoSubmit = true
  box.entry()
  await new Promise(resolve => setImmediate(resolve))
  box.entry().props.onClick()
  const toggle = title => find(find(box.renderSettings(), rowWith(title)), ui('switch'))
  toggle('厂商语音唤醒').props.onClick()
  assert.ok(find(box.renderSettings(), ui('modal')))
  for (const hide of box.state.listeners['deck-update-background']) hide()
  assert.equal(find(box.renderSettings(), ui('modal')), undefined)
  assert.deepEqual(box.requested, [])
  toggle('自动输入指令').props.onClick()
  assert.deepEqual(box.requested, [['voiceAutoSubmit', false]])
  assert.equal(find(box.renderSettings(), ui('modal')), undefined)
  box.close()
})

test('按手机返回的默认开启状态显示锁屏唤醒，关闭无需再次确认', async () => {
  const box = wakeSettings()
  box.settings.lockedWake = true
  box.entry()
  await new Promise(resolve => setImmediate(resolve))
  box.entry().props.onClick()
  const toggle = find(find(box.renderSettings(), rowWith('锁屏语音唤醒')), ui('switch'))
  assert.equal(toggle.props['aria-checked'], true)
  toggle.props.onClick()
  assert.deepEqual(box.requested, [['lockedWake', false]])
  box.close()
})

test('锁屏语音单独确认，取消不改变授权，确认操作与开关标识一致', async () => {
  const box = wakeSettings()
  box.settings.lockedWake = false
  box.settings.voiceConfirmation = {
    lockedWakeTitle: '锁屏语音唤醒', lockedWake: '解锁后才发送', cancel: '取消', enable: '开启',
  }
  box.entry()
  await new Promise(resolve => setImmediate(resolve))
  box.entry().props.onClick()
  const toggle = () => find(find(box.renderSettings(), rowWith('锁屏语音唤醒')), ui('switch')).props.onClick()
  toggle()
  find(box.renderSettings(), ui('modal')).props.onClose()
  toggle()
  assert.deepEqual(box.requested, [])
  const confirm = find(box.renderSettings(), el => el.props?.['data-deck-voice-confirm'] === 'lockedWake')
  confirm.props.onClick()
  assert.deepEqual(box.requested, [['lockedWake', true]])
  box.close()
})

test('按选中模型提示配置，插件管理器断开时退出二级页并忽略之前的查询', async () => {
  const box = wakeSettings({ phase: 'unprepared', bundle: { availability: 'profile', installed: true } })
  box.entry()
  await new Promise(resolve => setImmediate(resolve))
  const row = box.entry()
  assert.match(texts(row).join(''), /配置好语音识别模型/)
  row.props.onClick()
  assert.ok(find(box.renderSettings(), rowWith('自动输入指令')))
  box.disposers['remote.pluginManager']()
  assert.equal(box.entry().props.disabled, true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(box.entry().props.disabled, true)
  assert.deepEqual(box.requested, [])
  box.close()
})

test('设置重新获得焦点时检查插件卸载状态，不改写已有语音偏好', async () => {
  const bundle = { availability: 'profile', installed: true }
  const box = wakeSettings({ bundle })
  box.settings.vendorWake = true
  box.entry()
  await new Promise(resolve => setImmediate(resolve))
  const row = box.entry()
  assert.ok(texts(row).includes('已开启'))
  bundle.availability = 'missing'
  for (const read of box.state.listeners.focus) read()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(box.entry().props.disabled, true)
  assert.deepEqual(box.requested, [])
  box.close()
})

test('权限子页整行可点，确认后才走 openPermissionTarget', () => {
  const opened = []
  const rows = [
    { key: 'notifications', title: '通知', status: '已开启', enabled: true },
    { key: 'battery', title: '不限制电池用量', status: '去开启', enabled: false },
    { key: 'overlay', title: '悬浮窗', status: '去开启', enabled: false },
    { key: 'accessibility', title: '无障碍', status: '已开启', enabled: true },
    { key: 'phoneHelper', title: '手机助手', status: '未连接', detail: '请使用无障碍或 Shizuku', enabled: false },
  ]
  const { renderSettings } = setup({
    settings: { permissionGroups: [{ rows }] },
    bridge: { openPermissionTarget: key => { opened.push(key); return true } },
  })
  find(renderSettings(), rowWith('权限与后台')).props.onClick()
  const tree = renderSettings()
  for (const [label, status] of [['通知', '已开启'], ['电池用量', '系统管理'], ['悬浮窗', '未允许']]) {
    const entry = find(tree, rowWith(label))
    assert.equal(entry.type, 'button')
    assert.ok(texts(entry).includes(status))
    const count = opened.length
    entry.props.onClick()
    assert.equal(opened.length, count)
    button(find(renderSettings(), ui('modal')), '去设置').props.onClick()
  }
  assert.deepEqual(opened, ['notifications', 'battery', 'overlay'])
  assert.equal(find(find(tree, rowWith('悬浮窗')), ui('switch')), undefined)
  assert.equal(find(tree, rowWith('手机助手')), undefined)
  assert.equal(find(tree, rowWith('权限设置')), undefined)
})

test('关闭手机控制时不能直接连接，写入失败不改变开关', () => {
  const calls = []
  const page = androidPage(setup({
    settings: { phoneAuth: true, phoneControl: { enabled: false } },
    bridge: {
      grantShizuku: () => calls.push('grant'),
      connectWireless: () => calls.push('connect'),
      setPhoneControlEnabled(on) { calls.push(on); return false },
    },
  }))
  const tree = page()
  for (const label of ['Shizuku', '无线调试']) assert.equal(find(tree, rowWith(label)).type, 'div')
  find(tree, ui('switch')).props.onClick()
  assert.deepEqual(calls, [true])
  assert.equal(find(page(), ui('switch')).props['aria-checked'], false)
  assert.ok(texts(page()).includes('手机控制没有写入成功，请重试。'))
})

test('旧客户端缺少连接方法时只展示状态', () => {
  const tree = androidPage(setup({ settings: { phoneControl: { enabled: true }, shizuku: '未启动' } }))()
  assert.equal(find(tree, rowWith('Shizuku')).type, 'div')
  assert.ok(texts(tree).includes('未启动'))
  assert.equal(find(tree, rowWith('无线调试')).type, 'div')
})

test('本地与远程主页仅保留悬浮窗总开关，显示详情与系统授权分开', () => {
  for (const remote of [false, true]) {
    const settings = { floatingWindows: true, floatingVisible: true, previewVisible: true, previewOutside: false,
      previewAutoHide: true, permissionGroups }
    const calls = []
    const { renderSettings } = setup({
      settings, remoteSettings: remote ? { postMessage() {} } : undefined,
      bridge: {
        getDeviceSettings: remote ? () => JSON.stringify(settings) : undefined,
        setFloatingPreference(key, value) {
          calls.push([key, value])
          settings[key] = value
          return true
        },
        openPermissionTarget(key) { calls.push(key); return true },
      },
    })
    const row = title => find(renderSettings(), rowWith(title))
    const toggle = title => find(row(title), ui('switch')).props
    const open = () => find(row('悬浮胶囊与预览'), n => n.type === 'button' && !ui('switch')(n))
    const dialog = () => find(renderSettings(), ui('modal'))
    assert.equal(row('悬浮胶囊与预览').props['data-deck-setting'], undefined)
    assert.ok(find(row('悬浮胶囊与预览'), n => n.props['data-deck-setting'] === 'floatingWindows:off'))
    assert.equal(find(open(), ui('switch')), undefined)
    for (const name of ['悬浮胶囊', '副屏预览', '悬浮窗权限']) assert.equal(row(name), undefined)
    open().props.onClick()
    assert.deepEqual(calls, [])
    assert.ok(find(dialog(), rowWith('悬浮胶囊')))
    assert.equal(toggle('悬浮胶囊')['aria-checked'], true)
    assert.equal(toggle('在其他应用上显示预览')['aria-checked'], false)
    toggle('任务结束后收起预览').onClick()
    dialog().props.onClose()
    toggle('悬浮胶囊与预览').onClick()
    assert.equal(toggle('悬浮胶囊与预览')['aria-checked'], false)
    assert.equal(dialog(), undefined)
    assert.equal(row('副屏预览'), undefined)
    open().props.onClick()
    assert.ok(texts(dialog()).some(text => text.includes('悬浮窗已关闭')))
    assert.equal(row('悬浮窗权限'), undefined)
    dialog().props.onClose()
    toggle('悬浮胶囊与预览').onClick()
    open().props.onClick()
    assert.equal(toggle('任务结束后收起预览')['aria-checked'], false)
    toggle('副屏预览').onClick()
    assert.equal(row('在其他应用上显示预览'), undefined)
    assert.deepEqual(calls, [['previewAutoHide', false], ['floatingWindows', false],
      ['floatingWindows', true], ['previewVisible', false]])
  }
})

function voiceFixture(options = {}) {
  const serviceEffects = []
  let unbindSpeech
  const events = [], replies = [], inserted = [], calls = []
  const catalog = { selection: { providerId: 'local', language: 'zh' }, maxDurationSeconds: 60, maxAudioBytes: 4000000,
    providers: [{ id: 'local', preparation: { phase: 'ready' } }] }
  const speech = {
    catalog: async () => options.catalog ? options.catalog(catalog) : ({ ok: true, value: catalog }),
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
    context: { sessions: options.sessions ?? { list: { getSnapshot: () => ({ phase: 'ready', ids: ['alpha'], byId: { alpha: { running: true } } }) } }, workspaces: options.workspaces, effect(cb) { const cleanup = cb(); if (cleanup) serviceEffects.push(cleanup) }, inject(keys, bind) {
      if (!options.disabled && keys.includes('remote.speech')) bind({ remote: { speech }, effect: callback => { unbindSpeech = callback() } })
    } },
  })
  const slot = state.registrations.find(entry => entry.spec.id === 'deck-active-composer')
  assert.ok(slot, 'voice receiver missing')
  assert.equal(slot.spec.name, 'conversation.input.dock')
  const props = { ...slot.spec.inject('alpha'), sessionId: 'alpha', input: { phase: 'idle' },
    inputActions: {
      captureInsertion: () => assert.fail('voice must not access the draft'),
      insertText: text => { inserted.push(text); assert.fail('voice must not change the draft') },
      submit: () => assert.fail('voice must never submit'),
    } }
  const renderVoice = () => { resetHooks(); return slot.component(props) }
  renderVoice()
  async function send(action, extra = {}, event = {}) {
    const data = JSON.stringify({ type: 'deck-voice-review', capsule: false, session: 'alpha', id: 'sample-id', action, ...extra })
    for (const handler of state.listeners.message || []) handler({ data, isTrusted: true, source: null, ...event })
    await new Promise(resolve => setImmediate(resolve))
  }
  return { state, events, replies, inserted, calls, send, catalog, disableSpeech: () => unbindSpeech?.(), close: () => [...state.effects, ...serviceEffects].forEach(f => f()) }
}

test('重复结束录音只生成一次预览且不修改草稿', async () => {
  const v = voiceFixture()
  assert.equal(v.events.at(-1).opened, 'alpha')
  await v.send('begin')
  assert.equal(v.replies.at(-1).status, 'ready')
  await v.send('audio', { chunk: 'UklGRg==' })
  await v.send('finish')
  await v.send('finish')
  assert.deepEqual(v.inserted, [])
  assert.equal(v.calls.length, 1)
  assert.equal(v.calls[0].args.audioBase64, 'UklGRg==')
  assert.equal(v.calls[0].args.providerId, 'local')
  assert.equal(v.replies.at(-1).status, 'review')
  v.close()
  assert.equal(v.events.at(-1).closed, 'alpha')
})
test('拒绝其它窗口、合成消息、错会话、超限块和取消后的音频', async () => {
  const v = voiceFixture()
  await v.send('begin', {}, { source: {} })
  await v.send('begin', {}, { isTrusted: false })
  await v.send('begin', { type: 'deck-preview-voice' })
  assert.equal(v.replies.length, 0)
  await v.send('begin')
  await v.send('finish', { session: 'beta' })
  assert.equal(v.replies.at(-1).status, 'ready')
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
test('语音插件在服务检查期间卸载时不发送音频', async () => {
  let reads = 0
  const v = voiceFixture({ catalog(value) {
    if (++reads === 2) v.disableSpeech()
    return { ok: true, value }
  } })
  await v.send('begin')
  await v.send('audio', { chunk: 'UklGRg==' })
  await v.send('finish')
  assert.equal(v.calls.length, 0)
  assert.equal(v.replies.at(-1).status, 'changed')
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
  const v = voiceFixture({ sessions, disabled: options.disabled, workspaces: options.workspaces })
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
test('确认前出现运行中的会话或切换工作区时不再新建', async () => {
  for (const change of ['running', 'workspace']) {
    const rows = { alpha: { running: false } }
    const workspace = { workspaceId: 'first', sessionIds: ['alpha'] }
    const v = reviewFixture(rows, { workspaces: { list: { getSnapshot: () => ({ items: [workspace] }) } } })
    assert.equal((await v.preview()).status, 'review')
    if (change === 'running') rows.other = { running: true }
    else workspace.workspaceId = 'second'
    await v.command('confirm', { chunk: '0' })
    assert.equal(v.replies.at(-1).status, 'changed')
    assert.deepEqual(v.created, [])
    assert.deepEqual(v.sent, [])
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


test('分享缓存按会话身份过滤空白占位，工作区名不充当会话标题', () => {
  const posted = []
  const byId = {
    placeholder: { blank: true, displayTitle: '旅行计划', updatedAt: 5 },
    s1: { blank: false, title: '旅行计划', updatedAt: 4 },
    s2: { blank: false, displayTitle: '旅行计划', updatedAt: 3 },
    s3: { blank: false, title: '工作区', updatedAt: 2 },
  }
  let refresh
  setup({
    previewSessions: { postMessage: raw => posted.push(JSON.parse(raw).recent) },
    context: {
      sessions: { list: {
        getSnapshot: () => ({ phase: 'ready', ids: Object.keys(byId), byId }),
        subscribe(fn) { refresh = fn },
      } },
      workspaces: { list: { getSnapshot: () => ({ archivedSessionIds: [] }) } },
    },
  })
  assert.deepEqual(posted.at(-1), [
    { id: 's1', label: '旅行计划' }, { id: 's2', label: '会话 s2' }, { id: 's3', label: '工作区' },
  ])
  byId.s2.title = '正式标题'
  refresh()
  assert.equal(posted.at(-1)[1].label, '正式标题')
  for (const row of Object.values(byId)) row.blank = true
  refresh()
  assert.deepEqual(posted.at(-1), [])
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
  const toggle = () => find(find(renderSettings(), rowWith('音量键熄屏')), ui('switch'))
  assert.equal(find(renderSettings(), ui('modal')), undefined)
  assert.equal(toggle().props['aria-checked'], false)
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], false, '桥返回 false 时不改本地状态')
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], true)
  assert.deepEqual(calls, [true, true])
  assert.equal(find(renderSettings(), rowWith('熄屏方案')), undefined)
  // 旧 APK 没有这个字段：入口还在，但说明要升级。
  const older = setup({ settings: {} })
  const oldEntry = find(older.renderSettings(), rowWith('音量键熄屏'))
  assert.ok(oldEntry, '旧 APK 仍显示入口')
  assert.ok(texts(oldEntry).some(text => text.includes('请更新 Deck 客户端')), '说明要升级')
})

test('更新按钮检查运行时、Android Use 插件与 APK，插件进入一键更新', () => {
  const calls = []
  const rows = Object.fromEntries(['runtime', 'plugin', 'apk'].map(key => [
    key, { current: '0.4.2', version: '0.4.3', phase: 'available' },
  ]))
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.4.2', runtimeChannel: 'latest', deckUpdates: { channel: 'latest', rows } },
    bridge: {
      checkDeckUpdates(channel) { calls.push(['check', channel]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
    },
  })
  const about = aboutGroup(renderSettings())
  const labels = texts(about)
  assert.ok(labels.includes('关于 Deck') && labels.includes('检查更新'))
  assert.ok(!labels.includes('DSH 运行时') && !labels.includes('0.4.2'))
  assert.equal(find(about, ui('segmented')), undefined)
  find(about, rowWith('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(modal.props.description, undefined)
  assert.ok(find(find(modal, rowWith('DSH 运行时通道')), ui('segmented')))
  assert.ok(texts(find(modal, rowWith('DSH 运行时'))).some(text => text.includes('0.4.2 → 0.4.3')))
  for (const name of ['DSH 运行时', 'Android Use 插件', 'APP 版本']) {
    assert.ok(find(modal, rowWith(name)))
  }
  button(find(modal, rowWith('Android Use 插件')), '更新').props.onClick()
  button(find(modal, rowWith('APP 版本')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'latest'], ['download', 'plugin'], ['download', 'apk'], ['download', 'all']])
})

test('每日检查开关默认开启，可关闭，手动检查照常工作', () => {
  const settings = { runtimeChannel: 'alpha' }
  let manual = 0
  const { renderSettings } = setup({ settings, bridge: {
    setDailyDeckUpdates(enabled) { settings.dailyUpdates = enabled; return true },
    checkDeckUpdates() { manual++; return true },
    downloadDeckUpdate() { return true },
  } })
  find(renderSettings(), rowWith('检查更新')).props.onClick()
  const toggle = () => find(find(renderSettings(), rowWith('每日自动检测更新')), ui('switch'))
  assert.equal(toggle().props['aria-checked'], true)
  toggle().props.onClick()
  assert.equal(toggle().props['aria-checked'], false)
  button(find(renderSettings(), ui('modal')), '重新检查').props.onClick()
  assert.equal(manual, 2)
})

test('设置首页和每日检查开关都不显示后台检查进度、历史记录或占位提示', () => {
  const checkedAt = new Date(2027, 0, 1, 18, 59).getTime()
  const bridge = {
    setDailyDeckUpdates() { return true },
    checkDeckUpdates() { return true },
    downloadDeckUpdate() { return true },
  }
  const history = ['available', 'current', 'review', 'partial', 'failed'].map(result => ({ checkedAt, result }))
  for (const dailyUpdateCheck of [undefined, ...history, {}, { checking: true }]) {
    const rows = { plugin: { phase: dailyUpdateCheck?.checking ? 'checking' : 'available' } }
    const { renderSettings } = setup({ settings: { dailyUpdateCheck, deckUpdates: { rows } }, bridge })
    const about = aboutGroup(renderSettings())
    assert.deepEqual(texts(about), ['诊断与关于', '检查更新', '关于 Deck'])
    find(about, rowWith('检查更新')).props.onClick()
    const modal = find(renderSettings(), ui('modal'))
    const toggle = find(modal, rowWith('每日自动检测更新'))
    assert.deepEqual(texts(toggle), ['每日自动检测更新', '每天首次进入时检查，有可用更新时提醒。'])
    if (dailyUpdateCheck?.checking) assert.ok(texts(modal).includes('检查中…'))
  }
})

test('语音后台保持页面时隐藏提醒，重新进入后才可主动推迟', () => {
  let foreground = false
  let offered = false
  const actions = []
  const { state, renderSettings } = setup({
    effects: true, document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    setTimeout: () => 1, clearTimeout() {},
    bridge: {
      dailyDeckUpdates() {
        if (!foreground || offered) return null
        offered = true
        return JSON.stringify({ action: 'daily-1', rows: { plugin: { phase: 'available', version: '1.2.3' } } })
      },
      dismissDailyDeckUpdates(id) { actions.push(['dismiss', id]); return true },
      downloadDeckUpdate(id) { actions.push(['download', id]); return true },
    },
  })
  const index = state.registrations.findIndex(r => r.spec.id === 'deck-daily-updates')
  assert.equal(renderSettings(index), null)
  foreground = true
  state.listeners['deck-update-foreground'][0]()
  assert.ok(find(renderSettings(index), ui('modal')))
  foreground = false
  state.listeners['deck-update-background'][0]()
  assert.equal(renderSettings(index), null)
  assert.deepEqual(actions, [])
  foreground = true
  offered = false
  state.listeners['deck-update-foreground'][0]()
  button(renderSettings(index), '稍后').props.onClick()
  assert.deepEqual(actions, [['dismiss', 'daily-1']])
  assert.equal(renderSettings(index), null)
  state.effects.forEach(cleanup => cleanup())
})

test('每日弹窗忽略待核对和失败项，单项也提醒，超时不下载', () => {
  let pending = true
  const timers = new Map()
  const calls = []
  const { state, renderSettings } = setup({
    effects: true, document: { addEventListener() {}, removeEventListener() {} },
    setTimeout(cb, ms) { timers.set(cb, ms); return cb }, clearTimeout(cb) { timers.delete(cb) },
    bridge: {
      dailyDeckUpdates() {
        if (!pending) return null
        pending = false
        return JSON.stringify({ action: 'daily-once', rows: {
          runtime: { phase: 'verify' }, plugin: { phase: 'checkfailed' }, apk: { phase: 'available', version: '1.2.3' },
        } })
      },
      dismissDailyDeckUpdates(key) { calls.push(['dismiss', key]); return true },
      downloadDeckUpdate(key) { calls.push(key); return true },
    },
  })
  const index = state.registrations.findIndex(r => r.spec.name === 'shell.overlay')
  renderSettings(index)
  const modal = renderSettings(index)
  assert.ok(texts(modal).includes('APP 版本'))
  assert.ok(!texts(modal).includes('DSH 运行时'))
  assert.ok(button(modal, '一键下载'))
  const close = [...timers].find(([, ms]) => ms === 15000)[0]
  close()
  assert.equal(renderSettings(index), null)
  assert.deepEqual(calls, [])
  pending = true
  state.listeners['deck-update-foreground'][0]()
  const next = find(renderSettings(index), ui('modal'))
  next.props.onClose()
  assert.deepEqual(calls, [['dismiss', 'daily-once']])
  state.effects.forEach(cleanup => cleanup())
})

test('每日提醒只在用户确认且下载启动后通知设置页刷新进度', () => {
  for (const accepted of [false, true]) {
    const results = ['checking', JSON.stringify({ action: 'daily-1', rows: { apk: { phase: 'available' } } })]
    const calls = []
    let poll
    const { state, window, renderSettings } = setup({
      effects: true, document: { addEventListener() {}, removeEventListener() {} },
      setTimeout(fn) { poll = fn; return fn }, clearTimeout() {},
      bridge: {
        dailyDeckUpdates: () => results.shift(),
        downloadDeckUpdate(id) { calls.push(id); return accepted },
      },
    })
    window.dispatchEvent = event => calls.push(event.type)
    const index = state.registrations.findIndex(r => r.spec.id === 'deck-daily-updates')
    assert.equal(renderSettings(index), null)
    poll()
    const modal = renderSettings(index)
    assert.deepEqual(calls, [])
    button(modal, '一键下载').props.onClick()
    assert.deepEqual(calls, accepted ? ['daily-1', 'deck-daily-update-change'] : ['daily-1'])
    state.effects.forEach(cleanup => cleanup())
  }
})

test('只要运行时可更新且其他项已检查，就可一键更新', () => {
  const calls = []
  const rows = {
    runtime: { current: '0.2.3-alpha.4', version: '0.2.3-alpha.5', phase: 'available' },
    plugin: { current: '0.6.10-dev.4', version: '0.6.10-dev.4', phase: 'current' },
    apk: { current: '0.1.87', version: '0.1.87', phase: 'current' },
  }
  const { renderSettings } = setup({
    settings: { runtimeVersion: '0.2.3-alpha.4', runtimeChannel: 'alpha', deckUpdates: { channel: 'alpha', rows } },
    bridge: {
      checkDeckUpdates(channel) { calls.push(['check', channel]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
    },
  })
  const about = aboutGroup(renderSettings())
  find(about, rowWith('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.ok(texts(find(modal, rowWith('APP 版本'))).some(text => text.includes('已是最新')))
  assert.ok(texts(find(modal, rowWith('Android Use 插件'))).some(text => text.includes('已是最新')))
  assert.ok(texts(find(modal, rowWith('DSH 运行时'))).some(text => text.includes('可更新')))
  assert.equal(button(modal, '一键更新').props.disabled, false, '存在可更新项时一键更新可用')
  button(find(modal, rowWith('DSH 运行时')), '更新').props.onClick()
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, [['check', 'alpha'], ['download', 'runtime'], ['download', 'all']])
})

test('只有 Android Use 插件可更新时，一键更新也能启用', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { runtimeChannel: 'latest', deckUpdates: { channel: 'latest', rows: {
      runtime: { phase: 'current', version: '0.3.0-rc.4' },
      plugin: { current: '0.6.10-dev.3', version: '0.6.10-dev.4', phase: 'available' },
      apk: { phase: 'current', version: '0.1.118-dev.7' },
    } } },
    bridge: {
      checkDeckUpdates() { return true },
      downloadDeckUpdate(key) { calls.push(key); return true },
    },
  })
  find(renderSettings(), rowWith('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.ok(texts(find(modal, rowWith('Android Use 插件'))).some(text => text.includes('0.6.10-dev.3 → 0.6.10-dev.4')))
  button(modal, '一键更新').props.onClick()
  assert.deepEqual(calls, ['all'])
})

test('在检查更新内可来回预览通道，不触发下载，关闭重开恢复已安装通道', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { runtimeChannel: 'latest', runtimeVersion: '0.2.3' },
    bridge: {
      checkDeckUpdates(tag) { calls.push(['check', tag]); return true },
      downloadDeckUpdate(key) { calls.push(['download', key]); return true },
      setUpdateChannel(tag) { calls.push(['legacy download', tag]); },
    },
  })
  const choice = name => find(dialog(), (element) => element.props['data-option'] === name)
  const dialog = () => find(renderSettings(), ui('modal'))
  const open = () => find(renderSettings(), rowWith('检查更新')).props.onClick()
  assert.equal(find(renderSettings(), ui('segmented')), undefined)
  open()
  assert.equal(find(dialog(), ui('segmented')).props['data-value'], 'latest')
  choice('alpha').props.onClick()
  assert.ok(texts(dialog()).includes('检查更新'))
  assert.ok(find(dialog(), rowWith('DSH 运行时')))
  assert.equal(find(dialog(), ui('segmented')).props['data-value'], 'alpha')
  choice('latest').props.onClick()
  choice('alpha').props.onClick()
  dialog().props.onClose()
  assert.equal(dialog(), undefined)
  assert.equal(find(renderSettings(), ui('segmented')), undefined)
  open()
  assert.equal(find(dialog(), ui('segmented')).props['data-value'], 'latest')
  assert.deepEqual(calls, ['latest', 'alpha', 'latest', 'alpha', 'latest'].map(tag => ['check', tag]))
})

test('未完成、失败或缺项的更新检查不能触发一键更新', () => {
  for (const phase of [null, 'checking', 'checkfailed', 'idle']) {
    const rows = {
      runtime: { phase: 'available', version: 'new' },
      plugin: { phase: 'current', version: '0.6.10-dev.4' },
    }
    if (phase) rows.apk = { phase }
    const { renderSettings } = setup({
      settings: { runtimeChannel: 'latest', deckUpdates: { channel: 'latest', rows } },
      bridge: { checkDeckUpdates: () => true, downloadDeckUpdate: () => true },
    })
    find(renderSettings(), rowWith('检查更新')).props.onClick()
    assert.equal(button(find(renderSettings(), ui('modal')), '一键更新').props.disabled, true)
  }
})

test('下载进度只在检查更新行显示，详情弹窗保留版本并禁用通道切换', () => {
  const { renderSettings } = setup({
    bridge: { checkDeckUpdates: () => assert.fail('不能重复检查'), downloadDeckUpdate: () => true },
    settings: { runtimeChannel: 'latest', deckUpdates: { channel: 'alpha', rows: {
      runtime: { phase: 'downloading', received: 50, total: 100, version: '0.2.3-alpha.3', message: '已解包 50/100 个包' },
      apk: { phase: 'current' },
    } } },
  })
  const tree = renderSettings()
  const about = aboutGroup(tree)
  const entry = find(about, rowWith('检查更新'))
  assert.deepEqual(texts(entry), ['检查更新', '更新中：DSH 运行时 · 50%'])
  assert.equal(entry.props['aria-label'], '检查更新，更新中：DSH 运行时 · 50%')
  assert.equal(find(about, el => el.type === 'p'), undefined)
  assert.equal(find(tree, ui('segmented')), undefined)
  entry.props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(find(modal, ui('segmented')).props.disabled, true)
  assert.equal(find(modal, ui('segmented')).props['data-value'], 'alpha')
  assert.ok(texts(modal).some(text => text.includes('0.2.3-alpha.3') && text.includes('已解包 50/100 个包')))
})

test('多项更新只概述正在下载或应用的项目，完成后恢复版本行', () => {
  let refresh
  const rows = {
    runtime: { phase: 'checking' },
    plugin: { phase: 'applying', current: '0.6.20-dev.12', version: '0.6.20-dev.13' },
    apk: { phase: 'downloading', received: 10, total: 0 },
  }
  const { renderSettings, state } = setup({
    settings: { version: '0.1.127-dev.48', deckUpdates: { rows } },
    bridge: { checkDeckUpdates: () => true, downloadDeckUpdate: () => true },
    effects: true, setInterval(callback) { refresh = callback; return 1 },
  })
  const entry = () => find(renderSettings(), rowWith('检查更新'))
  assert.deepEqual(texts(entry()), ['检查更新', '正在更新 2 项', '0.1.127-dev.48'])
  rows.plugin.phase = 'failed'
  refresh()
  assert.deepEqual(texts(entry()), ['检查更新', '更新中：APP 版本', '0.1.127-dev.48'])
  rows.apk.phase = 'done'
  rows.runtime.phase = 'current'
  refresh()
  assert.deepEqual(texts(entry()), ['检查更新', '0.1.127-dev.48'])
  state.effects.forEach(cleanup => cleanup())
})

test('权限子页使用同一份权限快照，悬浮窗未授权时展示用途入口', () => {
  const rows = [
    { key: 'notifications', title: '通知', status: '已开启', enabled: true },
    { key: 'battery', title: '不限制电池用量', status: '去开启', enabled: false },
    { key: 'overlay', title: '悬浮窗', status: '去开启', enabled: false },
    { key: 'phoneHelper', title: '手机助手', status: '未连接', detail: '请使用无障碍或 Shizuku', enabled: false },
    { key: 'installedApps', title: '应用列表', status: '已开启', enabled: true },
    { key: 'camera', title: '相机', status: '去开启', enabled: false },
  ]
  const { renderSettings } = setup({ settings: { permissionGroups: [{ rows }] } })
  find(renderSettings(), rowWith('权限与后台')).props.onClick()
  const tree = renderSettings()
  const labels = texts(tree)
  for (const label of ['通知', '电池用量', '悬浮窗', '相机', '其他权限']) assert.ok(labels.includes(label))
  assert.equal(find(find(tree, rowWith('悬浮窗')), ui('switch')), undefined)
  assert.ok(find(tree, rowWith('悬浮窗')).children[1])
  assert.equal(find(tree, rowWith('应用列表')), undefined)
  assert.equal(find(tree, rowWith('位置')), undefined)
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
  const { state, renderSettings } = setup({ documentBridge, document: { documentElement: { lang: 'zh-CN' } } })
  assert.equal(state.registrations[1].spec.name, 'settings.action')
  assert.equal(state.registrations[1].spec.id, 'open-document')
  assert.ok(state.registrations[1].spec.priority < 0)
  button(renderSettings(1), '打开配置文件').props.onClick()
  await new Promise(resolve => setTimeout(resolve, 0))
  const editor = renderSettings(1)
  const field = find(editor, element => element.type === 'textarea')
  const group = find(editor, element => element.children?.includes(field))
  assert.equal(group.props.style.display, 'flex')
  assert.equal(group.props.style.flexDirection, 'column')
  assert.equal(group.props.style.alignItems ?? 'stretch', 'stretch')
  assert.equal(field.props.value, '- merge: {}')
  assert.equal(field.props.style, undefined, '文本框不该自带内联样式')
  assert.equal(field.props.rows, 16)
  assert.equal(field.props.readOnly, false)
  assert.equal(field.props.onKeyDown, undefined, '回车交给浏览器换行')
  const draft = '- merge:\n    enabled: true'
  field.props.onChange({ target: { value: draft } })
  assert.equal(requests.length, 1, '编辑多行内容时不自动保存')
  assert.equal(find(renderSettings(1), element => element.type === 'textarea').props.value, draft)
  field.props.onChange({ target: { value: '- merge: {enabled: true}' } })
  const save = button(renderSettings(1), '保存')
  await save.props.onClick()
  assert.deepEqual(requests, [
    { id: 1, action: 'read' },
    { id: 2, action: 'save', revision: 'first', text: '- merge: {enabled: true}' },
  ])
  assert.ok(texts(renderSettings(1)).includes('已保存。重启 DSH 后生效。'))
  assert.equal(find(renderSettings(1), element => element.type === 'textarea').props.readOnly, true)
  const exportFile = button(renderSettings(1), '导出')
  await exportFile.props.onClick()
  assert.deepEqual(requests[2], { id: 3, action: 'export' })
  assert.ok(texts(renderSettings(1)).includes('已导出配置文件'))
  assert.equal(listeners.size, 0)
})

function shareFixture({ attach = true, text = '原分享备注', accept = true, change = false } = {}) {
  const bytes = Buffer.alloc(360_000).map((_, n) => n % 251)
  const batch = { token: 'batch', text, files: attach ? [{ name: 'note.txt', mime: 'text/plain', bytes: bytes.length }] : [] }
  const events = []
  const drafts = []
  const rows = Array.from({ length: 7 }, (_, n) => ({ id: 's' + n, title: '会话 ' + n, updatedAt: new Date(1000 * n).toISOString() }))
  rows.push({ id: 'child', title: '子会话', origin: 'subagent', updatedAt: 9000 })
  rows.push({ id: 'placeholder', displayTitle: '任意项目', blank: true, updatedAt: 10000 })
  const list = { phase: 'ready', ids: rows.map(s => s.id), byId: Object.fromEntries(rows.map(({ id, ...row }) => [id, row])) }
  let pending = batch
  let binding
  const input = {
    canInsertReferences: () => true,
    addAttachments(ids) { events.push(['attach', ...ids]); return accept },
    removeAttachment(id) { events.push(['detach', id]); return true },
  }
  const conversation = {
    input: {
      for(scope) { assert.equal(scope, binding.sessionId); return input },
      requestDraftInitialization(target, options) {
        assert.equal(target, binding)
        events.push(['text', target.sessionId, options.prompt, options.whenDraftExists])
        return 'applied'
      },
    },
    createDrafts(id, files, ordinary) {
      assert.equal(ordinary, true)
      assert.equal(id, binding.sessionId)
      drafts.push(...files)
      return files.map((_, i) => ({ id: 'd' + i }))
    },
    releaseDraftAttachments(files) { events.push(['drop', ...files.map(file => file.id)]) },
  }
  const box = setup({
    effects: true,
    bridge: {
      pendingShare: () => pending && JSON.stringify(pending),
      readShareFile(token, index, offset, length) {
        assert.equal(token, batch.token)
        assert.equal(index, 0)
        assert.ok(length <= 256 * 1024)
        return bytes.subarray(offset, offset + length).toString('base64')
      },
      finishShare(token, done) {
        assert.equal(token, pending.token)
        events.push(['finish', token, done])
        pending = null
      },
    },
    context: {
      conversation,
      uiWorkspace: { openSession(id) { events.push(['open', id]) } },
      workspaces: { list: { getSnapshot: () => ({
        archivedSessionIds: ['s6'], items: [{ workspaceId: 'older', sessionIds: ['s0'] }, { workspaceId: 'current', sessionIds: ['s5'] }],
      }) } },
      sessions: {
        list: { getSnapshot: () => list },
        async create(options) {
          assert.equal('workspaceId' in options, false)
          events.push(['create'])
          return 'new-session'
        },
        retain(sessionId, options) {
          assert.equal(options.facets.conversation, true)
          binding = { sessionId, session: { getSnapshot: () => ({ subagent: null }) } }
          if (change) pending = { ...batch, token: 'next' }
          return { ready: Promise.resolve(binding), release() { events.push(['release']) } }
        },
        binding: () => binding, scope: id => id,
      },
    },
  })
  const layer = box.state.registrations.find(({ spec }) => spec.id === 'deck-share-intake')
  const modal = () => { box.resetHooks(); return find(render(layer.component({ children: null })), ui('modal')) }
  const click = label => button(modal(), label).props.onClick()
  return { events, drafts, modal, click, bytes, conversation }
}

test('分享把附件与文字追加到选中会话的草稿，点击两次只导入一次', async () => {
  const { modal, click, events, drafts, bytes } = shareFixture()
  const targets = find(modal(), element => element.props['data-deck-share-targets'] === '')
  assert.deepEqual(texts(targets), ['新建会话', '会话 5', '会话 4', '会话 3', '会话 2', '会话 1'])
  click('会话 5')
  const selected = modal()
  assert.equal(button(selected, '会话 5').props.variant, 'primary')
  assert.equal(button(selected, '会话 4').props.variant, 'outline')
  const confirm = button(modal(), '导入').props.onClick
  await Promise.all([confirm(), confirm()])
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].name, 'note.txt')
  assert.deepEqual(Buffer.from(await drafts[0].arrayBuffer()), bytes)
  assert.deepEqual(events, [['attach', 'd0'], ['text', 's5', '原分享备注', 'append'], ['open', 's5'], ['finish', 'batch', true], ['release']])
  assert.equal(modal(), undefined)
})

test('仅文字分享不依赖内部文件接口，不会自动提交', async () => {
  const { events, conversation, click } = shareFixture({ attach: false, text: '  缩进\n' })
  delete conversation.createDrafts
  delete conversation.releaseDraftAttachments
  await click('导入')
  assert.deepEqual(events, [['create'], ['text', 'new-session', '  缩进\n', 'append'], ['open', 'new-session'], ['finish', 'batch', true], ['release']])
})

test('会话忙时释放被拒的附件，重试复用同一新会话并保留分享', async () => {
  const { events, modal, click } = shareFixture({ accept: false })
  await click('导入')
  assert.ok(texts(modal()).some(s => s.includes('暂时无法接收')))
  await click('导入')
  const rejected = [['attach', 'd0'], ['drop', 'd0'], ['release']]
  assert.deepEqual(events, [['create'], ...rejected, ...rejected])
  click('取消')
  assert.deepEqual(events.at(-1), ['finish', 'batch', true])
})

test('等待目标会话时分享已变更，旧批次不能写入或确认新内容', async () => {
  const { events, drafts, click } = shareFixture({ change: true })
  await click('导入')
  assert.deepEqual(drafts, [])
  assert.deepEqual(events, [['create'], ['release']])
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
  const row = registration.component({ ...props, phase: 'start' })
  assert.equal(row.props.open, true)
  assert.equal(row.props.headerAccessory, undefined)
  assert.equal(row.props.collapsedContent, undefined)
  const pending = render(row)
  assert.ok(texts(pending).includes('请在副屏登录'))
  assert.ok(find(pending, ui('disclosure-row')), '手机行也走原生 DisclosureRow')
  button(pending, '我来操作').props.onClick()
  assert.deepEqual(messages, [{ sessionId: 'session-one', callId: 'call-first' }])
  const done = render(registration.component({ ...props, phase: 'result' }))
  assert.equal(button(done), undefined)
  assert.equal(texts(done).includes('请在副屏登录'), false)
  const withoutBridge = setup()
  assert.equal(withoutBridge.state.registrations.some(({ spec }) => spec.name === 'tool.call.toolview'), false)
})

test('手机工具只接入 DSH handoff，应用授权归 DSH', () => {
  const { state } = setup({ bridge: {}, handoffBridge: { postMessage() {} } })
  const views = state.registrations.map(({ spec }) => spec).filter(s => s.name === 'tool.call.toolview')
  assert.deepEqual(views.map(spec => spec.key), ['mcp__deck_phone__hand_to_user'])
  assert.equal(state.registrations.some(({ spec }) => spec.id === 'deck-phone-approval'), false)
})

test('原生接管事件只触发本会话重读，卸载即取消监听，不轮询', () => {
  const reads = []
  const { state } = setup({
    effects: true,
    setInterval() { assert.fail('unexpected polling') },
    bridge: {
      takeoverEvents: true,
      getPhoneTakeover(session) { reads.push(session); return '' },
      acceptPhoneTakeover() { assert.fail('unexpected takeover') },
    },
  })
  const slot = state.registrations.find(entry => entry.spec.id === 'deck-phone-lease')
  slot.component(slot.spec.inject('one'))
  assert.deepEqual(reads, ['one'])
  const listeners = state.listeners['deck-takeover-changed']
  assert.equal(listeners.length, 1)
  listeners[0]({ detail: 'another-session' })
  assert.deepEqual(reads, ['one', 'one'])
  for (const cleanup of state.effects) cleanup()
  assert.equal(listeners.length, 0)
})

test('接管只显示本会话，等待可收起，旧卡片不能抢占新的请求', async () => {
  let pending = '', polls = 0, stops = 0
  const calls = []
  const { state, resetHooks } = setup({
    effects: true,
    setInterval() { return ++polls },
    clearInterval() { ++stops },
    bridge: {
      getPhoneTakeover: session => session === 'one' ? pending : '',
      acceptPhoneTakeover: (session, request) => { calls.push([session, request]); return true },
    },
  })
  const slot = state.registrations.find(entry => entry.spec.id === 'deck-phone-lease')
  function card() {
    let input
    const renderFactorySlot = (name, options) => { assert.equal(name, 'conversation.approval.card'); input = options }
    for (let i = 0; i < 2; i++) {
      resetHooks()
      slot.component({ ...slot.spec.inject('one'), renderFactorySlot })
    }
    return input
  }
  assert.equal(card(), undefined)
  pending = 'first'
  const old = card()
  await old.onReject()
  assert.equal(card(), undefined)
  pending = 'second'
  const stale = card()
  pending = 'third'
  await assert.rejects(stale.onAllow())
  await assert.rejects(old.onAllow())
  assert.deepEqual(calls, [])
  await card().onAllow()
  assert.deepEqual(calls, [['one', 'third']])
  for (const cleanup of state.effects) cleanup()
  assert.equal(stops, polls)
})

test('连接前重读授权，撤权后即使页面尚未刷新也不发起连接', () => {
  const calls = []
  let enabled = true
  const page = androidPage(setup({
    bridge: {
      getAppSettings: () => JSON.stringify({ phoneAuth: true, phoneControl: { enabled } }),
      grantShizuku: () => calls.push('grant'),
      connectWireless: () => calls.push('connect'),
    },
  }))
  const tree = page()
  enabled = false
  for (const label of ['Shizuku', '无线调试']) find(tree, rowWith(label)).props.onClick()
  assert.deepEqual(calls, [])
  assert.equal(find(page(), ui('switch')).props['aria-checked'], false)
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

test('本机和远程只显示原接管，收起或卸载不答复，旧按钮不能接管新请求', async () => {
  for (const local of [true, false]) {
    const sent = [], published = [], legacy = []
    let dispose, report, pending = new Map()
    const port = { postMessage: raw => sent.push(JSON.parse(raw)) }
    const source = {
      getSnapshot: () => pending,
      subscribe(fn) { report = fn; return () => { report = null } },
    }
    const { state } = setup({
      previewSessions: port, document: { documentElement: { lang: 'zh' } },
      handoffBridge: local ? { postMessage: raw => legacy.push(raw) } : undefined,
      context: {
        inject(keys, use) {
          if (!keys.includes('uiSession')) return
          use({
            uiSession: {
              pendingInteractions: source,
              registerPendingInteraction(priority) {
                return (request, delegate) => {
                  assert.ok(priority(request) < 0)
                  assert.equal(typeof delegate, 'function')
                  published.push(request)
                  pending = new Map([[request.sessionId, request]])
                  report()
                  return () => { pending = new Map(); report?.() }
                }
              },
            },
            effect(start) { dispose = start() },
          })
        },
      },
    })
    const rows = state.registrations.filter(({ spec }) => spec.key === 'mcp__deck_phone__hand_to_user')
    assert.equal(rows.length, 1)
    const row = rows[0]
    const view = (session, id) => render(row.component({
      ...row.spec.inject(session), callId: id, phase: 'start', block: { argsRaw: '{}' },
    }))
    assert.ok(sent.some(m => m.watchHandoff === true))
    const notify = phoneHandoff => port.onmessage({ data: JSON.stringify({ phoneHandoff }) })
    const original = { sessionId: 'one', callId: 'action-1', main: true }
    await notify(null)
    assert.equal(button(view('one', original.callId)), undefined)
    await notify(original)
    await notify(original)
    assert.equal(published.length, 1)
    assert.equal(published[0].kind, 'deck-phone-handoff')
    assert.equal(button(view('two', original.callId)), undefined)
    assert.equal(button(view('one', 'old')), undefined)
    button(view('one', original.callId), '查看接管').props.onClick()
    assert.deepEqual(sent.at(-1), { sessionId: 'one', showHandoff: original.callId })
    assert.equal(legacy.length, 0)
    assert.ok(!sent.some(m => m.waiting || m.mainDone))
    await notify(null)
    assert.equal(pending.size, 0)
    await notify({ ...original, callId: 'action-2', main: false })
    assert.equal(button(view('one', original.callId)), undefined)
    assert.ok(button(view('one', 'action-2'), '查看接管'))
    dispose()
    assert.equal(pending.size, 0)
    assert.equal(port.onmessage, null)
    assert.ok(sent.some(m => m.watchHandoff === false))
    assert.equal(sent.filter(m => m.showHandoff).length, 1)
  }
})

function floatingFixture() {
  const pending = new Map(), sent = []
  const port = { postMessage(raw) { sent.push(JSON.parse(raw)) } }
  let report, dispose
  const source = {
    getSnapshot: () => pending,
    subscribe(fn) { report = fn; return () => { report = null } },
  }
  setup({ previewSessions: port, context: {
    inject(keys, use) {
      if (keys.includes('uiSession')) use({
        uiSession: { pendingInteractions: source }, effect: start => { dispose = start() },
      })
    },
  } })
  return { pending, sent, report: () => report(), dispose: () => dispose(), port,
    reply: (token, choices, remember = false) => port.onmessage({ data: JSON.stringify({ token, choices, remember }) }) }
}

test('overlay follows arbitrary DSH pending domains, scopes answers and clears on unload', async () => {
  const f = floatingFixture(), answered = []
  const tool = { kind: 'approval', key: 'same', answerable: true, toolName: 'probe',
    answer: async result => answered.push(result) }
  f.pending.set('one', { kind: 'extension', key: 'private', message: 'hidden content' })
  f.pending.set('two', tool)
  f.report()
  const card = f.sent.at(-1).cards[0]
  assert.equal(f.sent.at(-1).waiting, true)
  assert.doesNotMatch(JSON.stringify(f.sent), /hidden content/)
  const count = f.sent.length
  f.report()
  assert.equal(f.sent.length, count)
  f.pending.set('two', { ...tool })
  await f.reply(card.token, [[0]])
  f.report()
  const current = f.sent.at(-1).cards[0].token
  assert.notEqual(current, card.token)
  await f.reply(current, [[0]], true)
  await f.reply(current, [[3]])
  assert.deepEqual(answered, [])
  await f.reply(current, [[0]])
  await f.reply(current, [[1]])
  assert.deepEqual(answered, ['allowed-once'])
  f.pending.delete('two')
  f.report()
  assert.equal(f.sent.at(-1).waiting, true)
  f.pending.clear()
  f.report()
  assert.equal(f.sent.at(-1).waiting, false)
  f.dispose()
  assert.equal(f.port.onmessage, null)
})

test('system input, saved consent, scrolling choices and closed questions reuse the original answer', async () => {
  const f = floatingFixture(), answers = []
  let closed = false, changed
  const offer = (...questions) => {
    f.pending.set('id', { kind: 'question', key: 'card', questions,
      subscribe(fn) { changed = fn; return () => {} },
      snapshot: () => ({ channel: 'waterfall', closed }),
      answer: async value => answers.push(JSON.parse(JSON.stringify(value))) })
    f.report()
    return f.sent.at(-1).cards[0]
  }
  const app = offer(approvalItem(true))
  assert.equal(app.questions[0].remember, true)
  assert.match(app.questions[0].detail, /Probe/)
  await f.reply(app.token, [[0]], true)
  assert.deepEqual(answers.pop().answers, [{ id: 'cua-app-access', selected: ['Always allow'] }])
  const system = offer({ ...approvalItem(false), id: 'cua-system-input' })
  await f.reply(system.token, [[1]])
  assert.deepEqual(answers.pop().answers, [{ id: 'cua-system-input', selected: ['Deny'] }])
  const item = { id: 'a', question: 'Pick', options: Array.from({ length: 30 }, (_, i) => ({ label: String(i) })) }
  const batch = offer(item, { ...item, id: 'b', multiSelect: true })
  await f.reply(batch.token, [[2, 3], [0]])
  assert.equal(answers.length, 0)
  await f.reply(batch.token, [[29], [1, 28]])
  assert.deepEqual(answers.pop().answers, [{ id: 'a', selected: ['29'] }, { id: 'b', selected: ['1', '28'] }])
  const expired = offer(item)
  closed = true
  changed()
  await f.reply(expired.token, [[0]])
  assert.equal(answers.length, 0)
  assert.deepEqual(f.sent.at(-1).cards, [])
  assert.equal(f.sent.at(-1).waiting, false)
  f.dispose()
})

test('one DSH question batch accepts text, single replacements and multiple additions', async () => {
  const f = floatingFixture(), answers = []
  let edits = 0, hidden = 0
  const options = [{ label: 'One' }, { label: 'Two' }]
  const p = { kind: 'question', key: 'ask', dismissal: 'hide', questions: [
    { id: 'a', question: 'Describe' },
    { id: 'b', question: 'Choose', options },
    { id: 'c', question: 'Add', options, multiSelect: true },
  ], snapshot: () => ({ channel: 'rpc' }), engage() { edits++ },
  answer: async value => answers.push(JSON.parse(JSON.stringify(value))), dismiss: async () => { hidden++ } }
  const send = data => f.port.onmessage({ data: JSON.stringify(data) })
  f.pending.set('id', p)
  f.report()
  assert.equal(f.sent.at(-1).cards.length, 1)
  const { token, questions } = f.sent.at(-1).cards[0]
  assert.equal(questions.every(x => x.custom), true)
  await send({ token, editing: true })
  assert.equal(edits, 1)
  const choices = [[], [0], [0, 1]]
  await send({ token, choices, custom: ['  ', '', ''] })
  assert.equal(answers.length, 0)
  await send({ token, choices, custom: ['  文字  ', '另一个', '补充'] })
  assert.deepEqual(answers, [{ answers: [
    { id: 'a', selected: [], custom: '文字' }, { id: 'b', selected: [], custom: '另一个' },
    { id: 'c', selected: ['One', 'Two'], custom: '补充' },
  ] }])
  assert.equal(hidden, 1)
  assert.equal(f.sent.at(-1).waiting, false)
  f.dispose()
})

test('an approval rejects free text and retry requires an explicit second submission', async () => {
  const f = floatingFixture()
  let calls = 0, reject
  const p = { kind: 'question', key: 'approval', questions: [approvalItem(false)],
    snapshot: () => ({ channel: 'waterfall' }),
    answer() { if (++calls === 1) return new Promise((_, fail) => { reject = fail }) } }
  f.pending.set('id', p)
  f.report()
  const { token } = f.sent.at(-1).cards[0]
  await f.port.onmessage({ data: JSON.stringify({ token, choices: [[0]], custom: ['yes'] }) })
  assert.equal(calls, 0)
  const first = f.reply(token, [[0]])
  assert.equal(f.sent.at(-1).cards[0].sending, true)
  await f.reply(token, [[0]])
  assert.equal(calls, 1)
  reject(new Error('unavailable'))
  await first
  assert.equal(f.sent.at(-1).cards[0].failures, 1)
  assert.equal(f.sent.at(-1).cards[0].token, token)
  await f.reply(token, [[1]])
  assert.equal(calls, 2)
  assert.equal(f.sent.at(-1).waiting, false)
  f.dispose()
})

test('closed or expired questions and stale channels cannot accept an overlay reply', async () => {
  const f = floatingFixture()
  let state = { channel: 'waterfall' }, sent = 0
  f.pending.set('id', { kind: 'question', key: 'q', questions: [approvalItem(false)],
    snapshot: () => state, answer: () => { sent++ } })
  f.report()
  const old = f.sent.at(-1).cards[0].token
  state = { channel: 'none' }
  f.report()
  assert.equal(f.sent.at(-1).waiting, false)
  state = { channel: 'rpc' }
  f.report()
  assert.notEqual(f.sent.at(-1).cards[0].token, old)
  await f.reply(old, [[0]])
  state = { channel: 'rpc', autoReject: { remainingMs: 0 } }
  f.report()
  assert.equal(f.sent.at(-1).waiting, false)
  assert.equal(sent, 0)
  f.dispose()
})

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
  assert.equal(input.description, '允许后，智能体将能够查看并操作此应用。你可随时在「插件 → 自动电脑操作 → 已保存的应用权限」中管理应用权限。')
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
  assert.ok(texts(element).some(text => text.includes('默认在副屏操作')))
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

test('插件行借当前 pluginManager Remote 查询和更新同一组合包，原生端只收任务回执', async () => {
  const replies = []
  let job
  let available = true
  let timeouts = 0, reads = 0
  const manager = {
    async listBundles() {
      return { ok: true, value: [{ name: 'dsh-deck-bridge', installed: true, update: 'registry', enabled: true, version: '1.0.0' }] }
    },
    async listVersions(name, options) {
      assert.equal(name, 'dsh-deck-bridge')
      assert.equal(Object.keys(options).length, 0)
      reads++
      if (timeouts > 0) {
        timeouts--
        return { ok: true, value: { status: 'refused', problem: 'network', reason: 'pnpm view timed out after 20000ms' } }
      }
      return available ? { ok: true, value: { status: 'listed', versions: [
        { bundle: true, version: '2.0.0-dev.1', prerelease: true },
        { bundle: true, version: '1.2.0', incompatible: true },
        { bundle: true, version: '1.1.0' },
      ] } } : { ok: false, error: { message: 'registry unavailable' } }
    },
    async updateBundle(name, version, options) {
      assert.equal(name, 'dsh-deck-bridge')
      assert.equal(version, '1.1.0')
      assert.ok(options.requestId)
      assert.equal(options.registry, 'https://registry.npmjs.org')
      return { ok: true, value: { to: version, result: { changed: true, application: 'restart-required' } } }
    },
  }
  const { renderSettings } = setup({
    context: { inject(keys, use) {
      if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect(fn) { fn() } })
    } },
    settings: { runtimeVersion: '0.4.2', runtimeChannel: 'latest', deckUpdates: {
      channel: 'latest', rows: { plugin: { phase: 'available', version: '1.1.0' } },
    } },
    bridge: {
      checkDeckUpdates() { job = { id: 'check', target: '' }; return true },
      downloadDeckUpdate() { job = { id: 'install', from: '1.0.0', target: '1.1.0' }; return true },
      takeDeckPluginJob() { const value = job; job = undefined; return JSON.stringify(value) },
      finishDeckPluginJob(id, result) { replies.push([id, JSON.parse(result)]) },
    },
  })
  const check = find(renderSettings(), rowWith('检查更新'))
  check.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(replies.shift(), ['check', { ok: true, installed: '1.0.0', target: '1.1.0' }])
  const modal = find(renderSettings(), ui('modal'))
  button(find(modal, rowWith('Android Use 插件')), '更新').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(replies.shift(), ['install', { ok: true, installed: '1.1.0' }])
  timeouts = 1
  check.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(replies.shift()[1].target, '1.1.0')
  assert.equal(reads, 3)
  timeouts = 2
  check.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(replies.shift()[1].reason, 'versionTimeout')
  assert.equal(reads, 5)
  available = false
  check.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  const failed = replies.shift()[1]
  assert.equal(failed.ok, false)
  assert.equal(failed.reason, 'versions')
  assert.equal(reads, 6)
  assert.match(failed.error, /npm.*Android Use.*版本列表/)
})

test('远程更新区分缺少的服务、源超时和回退，不传出主机原始报错', async () => {
  const replies = []
  const port = { postMessage: raw => { if (raw.startsWith('{')) replies.push(JSON.parse(raw)) } }
  const row = { name: 'dsh-deck-bridge', installed: true, enabled: true, update: 'registry', version: '1.0.0' }
  let update
  const manager = {
    async listBundles() { return { ok: true, value: [row] } },
    async listVersions() { return { ok: true, value: { status: 'refused', problem: 'network', reason: 'pnpm view timed out after 20000ms' } } },
    async updateBundle() { return { ok: true, value: update } },
  }
  setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { fn() },
    inject(keys, use) { if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} }) },
  } })
  async function expect(reason, check = false) {
    const id = crypto.randomUUID()
    const op = check ? { op: 'check' } : { op: 'update', from: '1.0.0', target: '1.1.0' }
    await port.onmessage({ data: JSON.stringify({ ...op, id }) })
    assert.deepEqual(replies.shift(), { id, ok: false, reason })
  }
  await expect('versionTimeout', true)
  for (const [services, reason] of [
    ['computerUse, deckPhoneBridge, cuaEnabled', 'phoneAndCua'],
    ['computerUse', 'cua'], ['cuaEnabled', 'cua'], ['deckPhoneBridge', 'phoneBridge'],
  ]) {
    update = { result: { application: 'failed', stage: 'enable', error: {
      diagnostic: '/private/fixture dsh-cua-android: pending (waiting for services: ' + services + ')' } } }
    await expect(reason)
  }
  update = { result: { application: 'failed', stage: 'enable', error: { diagnostic: 'unrelated /private/fixture' } } }
  await expect('activation')
  update.restore = { changed: true, application: 'applied' }
  await expect('rolledBack')
  update.restore = { application: 'failed' }
  await expect('restoreFailed')
  update = { result: { application: 'cancelled' } }
  await expect('cancelled')
  row.enabled = false
  await expect('disabled')
  row.installed = false
  await expect('missing')
})

test('更新插件触发热重载后，只向原网页回传本次失败的类别', async () => {
  for (const scenario of ['failed', 'new-page', 'success', 'read']) {
    const replies = [], dispose = []
    const port = { postMessage: raw => { if (raw.startsWith('{')) replies.push(JSON.parse(raw)) } }
    const pending = Promise.withResolvers()
    let writes = 0
    const manager = {
      async listBundles() { return { ok: true, value: [
        { name: 'dsh-deck-bridge', installed: true, enabled: true, update: 'registry', version: '1.0.0' },
      ] } },
      listVersions() { return pending.promise },
      updateBundle() { writes++; return pending.promise },
    }
    const { window } = setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
      effect(fn) { dispose.push(fn()) },
      inject(keys, use) { if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} }) },
    } })
    const id = crypto.randomUUID()
    const job = scenario === 'read' ? { op: 'check', id } : { op: 'update', id, from: '1.0.0', target: '1.1.0' }
    const result = port.onmessage({ data: JSON.stringify(job) })
    await new Promise(resolve => setImmediate(resolve))
    for (const cleanup of dispose) cleanup?.()
    if (scenario === 'new-page') window.DeckRemoteSettings = { postMessage() { assert.fail('wrong page') } }
    const replacement = port.onmessage = () => {}
    const failed = { application: 'failed', stage: 'enable', error: {
      diagnostic: '/private/fixture pending (waiting for services: computerUse, deckPhoneBridge, cuaEnabled)',
    } }
    pending.resolve({ ok: true, value: { result: scenario === 'success' ? { changed: true } : failed } })
    await result
    assert.equal(port.onmessage, replacement)
    assert.equal(writes, scenario === 'read' ? 0 : 1)
    assert.deepEqual(replies, scenario === 'failed' ? [{ id, ok: false, reason: 'phoneAndCua' }] : [])
  }
})

test('远程设置只通过 DSH 更新已确认的 Android Use，重载、重复提交和只读来源均受限', async () => {
  const replies = [], updates = [], disposers = []
  const port = { postMessage: message => replies.push(message) }
  const row = { name: 'dsh-deck-bridge', version: '1.0.0', installed: true, enabled: true, update: 'registry' }
  const manager = {
    async listBundles() { return { ok: true, value: [row] } },
    async updateBundle(name, target) {
      updates.push([name, target])
      return { ok: true, value: { to: target, result: { changed: true } } }
    },
  }
  setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { disposers.push(fn()) },
    inject(keys, use) {
      if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} })
    },
  } })
  assert.equal(replies.shift(), 'update-ready')
  const request = (from, target) => port.onmessage({ data: JSON.stringify({ op: 'update', id: crypto.randomUUID(), from, target }) })
  await request('1.0.0', 'https://example.com')
  assert.equal(replies.length, 0)
  await request('0.9.0', '1.1.0')
  assert.equal(JSON.parse(replies.shift()).ok, false)
  row.readOnlyReason = 'system'
  await request('1.0.0', '1.1.0')
  assert.equal(JSON.parse(replies.shift()).ok, false)
  delete row.readOnlyReason
  await Promise.all([request('1.0.0', '1.1.0'), request('1.0.0', '1.1.0')])
  assert.equal(JSON.parse(replies.shift()).ok, true)
  assert.deepEqual(updates, [['dsh-deck-bridge', '1.1.0']])
  for (const dispose of disposers) dispose?.()
  assert.equal(port.onmessage, null)
})

test('同一个 Deck 设置页呈现设备偏好和宿主提供的操作', () => {
  const messages = []
  const { renderSettings } = setup({
    remoteSettings: { postMessage: x => messages.push('settings-' + x) },
    locationPicker: { postMessage: x => messages.push('location-' + x) },
    bridge: {
      getDeviceSettings: () => JSON.stringify({
        version: 'v-test', previewAutoHide: true, volumeKeyDarkScreen: false,
        location: '远程', runtimeAvailable: false,
      }),
      setPreviewAutoHide: enabled => messages.push(enabled),
      openSystemSettings: () => messages.push('system'),
    },
  })
  const tree = renderSettings()
  for (const name of ['权限与后台', '手机流程', '音量键熄屏', '关于 Deck']) assert.ok(find(tree, rowWith(name)), name)
  assert.ok(texts(tree).includes('v-test'))
  assert.equal(find(tree, rowWith('DSH 运行时')), undefined)
  find(tree, rowWith('运行位置')).props.onClick()
  assert.equal(find(tree, rowWith('手机控制与插件更新')), undefined)
  assert.equal(find(tree, rowWith('当前会话')), undefined)
  find(find(tree, rowWith('任务结束后收起预览')), ui('switch')).props.onClick()
  assert.deepEqual(messages, ['location-open', false])
})

test('远程共用 DSH 更新弹窗，检查及更新只包含当前主机插件和手机 APK', () => {
  const calls = []
  const rows = { plugin: { phase: 'available', current: '1.0.0', version: '1.0.1' }, apk: { phase: 'available' } }
  const { renderSettings } = setup({
    remoteSettings: { postMessage() {} },
    bridge: {
      getDeviceSettings: () => JSON.stringify({ runtimeAvailable: false, deckUpdates: { channel: 'latest', rows } }),
      checkAppVersion: () => assert.fail('must not open the legacy app sheet'),
      checkDeckUpdates: tag => { calls.push(tag); return true },
      downloadDeckUpdate: key => { calls.push(key); return true },
      controlCurrentSession: () => calls.push('control'),
    },
  })
  const tree = renderSettings()
  assert.equal(find(tree, rowWith('手机控制与插件更新')), undefined)
  assert.equal(find(tree, rowWith('当前会话')), undefined)
  find(tree, rowWith('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(find(modal, rowWith('DSH 运行时')), undefined)
  assert.equal(find(modal, rowWith('DSH 运行时通道')), undefined)
  assert.equal(find(modal, ui('segmented')), undefined)
  button(find(modal, rowWith('Android Use 插件')), '更新').props.onClick()
  button(find(modal, rowWith('APP 版本')), '更新').props.onClick()
  assert.equal(button(modal, '一键更新').props.disabled, false)
  button(modal, '一键更新').props.onClick()
  button(modal, '重新检查').props.onClick()
  assert.deepEqual(calls, ['latest', 'plugin', 'apk', 'all', 'latest'])
})

test('版本已选定后更新失败不会显示成检查失败，也不会开放重复安装', () => {
  const rows = { plugin: { phase: 'checkfailed', current: '1.0.0', version: '1.0.1', message: '自动电脑操作未就绪' } }
  const { renderSettings } = setup({
    remoteSettings: { postMessage() {} },
    bridge: {
      getDeviceSettings: () => JSON.stringify({ runtimeAvailable: false, deckUpdates: { channel: 'latest', rows } }),
      checkDeckUpdates: () => true, downloadDeckUpdate: () => assert.fail('no repeated install'),
    },
  })
  find(renderSettings(), rowWith('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  const text = texts(find(modal, rowWith('Android Use 插件'))).join(' ')
  assert.match(text, /更新未完成.*自动电脑操作未就绪/)
  assert.doesNotMatch(text, /检查失败/)
  assert.equal(button(modal, '一键更新').props.disabled, true)
})

test('远程只读检查与本地使用同一个插件管理器，不接受检查中夹带的写请求', async () => {
  const replies = [], calls = []
  const port = { postMessage: m => replies.push(m) }
  const manager = {
    async listBundles({ names }) {
      calls.push(...names)
      return { ok: true, value: [{ name: names[0], installed: true, enabled: true, version: '1.0.0', update: 'registry' }] }
    },
    async listVersions(name) {
      calls.push(name)
      return { ok: true, value: { status: 'listed', versions: [{ bundle: true, version: '1.1.0' }] } }
    },
    async updateBundle() { calls.push('unexpected') },
  }
  setup({ bridge: { checkDeckUpdates() {} }, remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { fn() },
    inject(keys, use) { if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} }) },
  } })
  const job = { op: 'check', id: crypto.randomUUID() }
  await port.onmessage({ data: JSON.stringify({ ...job, target: '1.1.0' }) })
  assert.deepEqual(calls, [])
  await port.onmessage({ data: JSON.stringify(job) })
  assert.deepEqual(replies.slice(0, 2), ['update-ready', 'updates-ready'])
  assert.deepEqual(JSON.parse(replies[2]), { id: job.id, ok: true, installed: '1.0.0', target: '1.1.0' })
  assert.deepEqual(calls, ['dsh-deck-bridge', 'dsh-deck-bridge'])
})

test('远程检查慢时，新的只读结果替换旧结果，已确认的更新仍只安装一次', async () => {
  const replies = [], writes = [], waiting = []
  const port = { postMessage: raw => { if (raw.startsWith('{')) replies.push(JSON.parse(raw)) } }
  const manager = {
    async listBundles() {
      return { ok: true, value: [
        { name: 'dsh-deck-bridge', installed: true, enabled: true, version: '1.0.0', update: 'registry' },
      ] }
    },
    listVersions() {
      return new Promise(resolve => waiting.push(() => resolve({
        ok: true, value: { status: 'listed', versions: [{ bundle: true, version: '1.1.0' }] },
      })))
    },
    async updateBundle(name, target) {
      writes.push([name, target])
      return { ok: true, value: { to: target, result: { changed: true } } }
    },
  }
  setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { fn() },
    inject(keys, use) { if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} }) },
  } })
  const post = job => port.onmessage({ data: JSON.stringify(job) })
  const read = () => ({ id: crypto.randomUUID(), op: 'check' })
  const start = () => new Promise(resolve => setImmediate(resolve))
  const first = post(read())
  await start()
  const fresh = read()
  const second = post(fresh)
  await start()
  assert.equal(waiting.length, 2)
  waiting.pop()()
  await second
  assert.equal(replies.shift().id, fresh.id)

  // The Android host has already confirmed the versions over its control connection.
  const stale = post(read())
  await start()
  const update = { op: 'update', id: crypto.randomUUID(), from: '1.0.0', target: '1.1.0' }
  await Promise.all([post(update), post(update)])
  assert.deepEqual(writes, [['dsh-deck-bridge', '1.1.0']])
  assert.deepEqual(replies.shift(), { id: update.id, ok: true })
  waiting.forEach(finish => finish())
  await Promise.all([first, stale])
  assert.deepEqual(replies, [])
})

test('远程和本地共用自动电脑操作设置，在设备上确认变更，不重复打开手机设置', () => {
  const calls = []
  const box = setup({
    remoteSettings: { postMessage() {} },
    bridge: {
      getAppSettings: undefined,
      getDeviceSettings: () => JSON.stringify({
        runtimeAvailable: false, operationScreen: 'secondary',
        phoneSources: { wireless: false, shizuku: true, root: false },
      }),
      openPhoneSetup() { assert.fail('duplicate settings') },
      requestOperationScreen() { assert.fail('duplicate screen switch') },
      setPhoneSource(key, on) { calls.push([key, on]); return { ok: true } },
      setOperationScreen(screen) { calls.push(screen); return true },
    },
  })
  const settings = box.renderSettings()
  assert.equal(find(settings, rowWith('手机连接')), undefined)
  assert.equal(find(settings, rowWith('操作屏幕')), undefined)
  box.resetView()
  const page = androidPage(box)()
  for (const item of ['无线调试', 'Shizuku', 'Root', '操作屏幕']) assert.ok(find(page, rowWith(item)))
  assert.equal(find(page, rowWith('Android 终端')), undefined)
  find(find(page, rowWith('无线调试')), ui('switch')).props.onClick()
  find(page, n => n.props?.['data-option'] === 'main').props.onClick()
  assert.deepEqual(calls, [['wireless', true]])
  button(find(androidPage(box)(), ui('modal')), '切换到主屏').props.onClick()
  assert.deepEqual(calls, [['wireless', true], 'main'])
})


test('DSH 自行恢复时不重开网页，长时间断线只通知一次，销毁后取消等待', () => {
  const timers = new Map(), messages = []
  let state = 'connected', changed, stop
  setup({
    remoteSettings: { postMessage: m => messages.push(m) }, locationPicker: { postMessage() {} },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn }, clearTimeout(fn) { timers.delete(fn) },
    context: { inject(keys, use) {
      if (keys.includes('connection')) use({
        connection: { state: {
          getSnapshot: () => state,
          subscribe(fn) { changed = fn; return () => { changed = null } },
        } },
        effect(fn) { stop = fn() },
      })
    } },
  })
  state = 'connecting'; changed()
  state = 'disconnected'; changed()
  assert.deepEqual([...timers.values()], [15000])
  state = 'connected'; changed()
  assert.equal(timers.size, 0)
  state = 'connecting'; changed()
  const [fire] = timers.keys()
  timers.delete(fire); fire(); changed()
  assert.equal(timers.size, 0)
  assert.deepEqual(messages, ['web-offline'])
  state = 'connected'; changed()
  state = 'connecting'; changed()
  stop()
  assert.equal(changed, null)
  assert.equal(timers.size, 0)
})

test('插件管理器在同一作用域中替换后使用当前连接检查 Android Use', async () => {
  const replies = []
  const port = { postMessage: msg => replies.push(msg) }
  const remote = { pluginManager: { listBundles() { throw Error('stale') } } }
  setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { fn() },
    inject(keys, use) { if (keys.includes('remote.pluginManager')) use({ remote, effect() {} }) },
  } })
  remote.pluginManager = {
    async listBundles({ names }) { return { ok: true, value: [
      { name: names[0], installed: true, enabled: true, version: '1.0.1', update: 'registry' },
    ] } },
    async listVersions() { return { ok: true, value: { status: 'listed', versions: [] } } },
  }
  const job = { op: 'check', id: crypto.randomUUID() }
  await port.onmessage({ data: JSON.stringify(job) })
  assert.deepEqual(JSON.parse(replies.at(-1)), { id: job.id, ok: true, installed: '1.0.1', target: '1.0.1' })
})


test('其他权限在 DSH 内原位展开，通知、电池、悬浮窗和手机助手不会重复出现', () => {
  const opened = []
  const rows = permissionGroups.flatMap(group => group.rows)
  const groups = [{ rows: [...rows, { key: 'installedApps', title: '应用列表', status: '去开启' }] }]
  const { renderSettings } = setup({ settings: { permissionGroups: groups }, bridge: {
    openPermissionTarget(key) { opened.push(key); return true },
  } })
  const header = tree => find(tree, el => el.props?.['data-title'] === '其他权限')
  assert.equal(find(renderSettings(), rowWith('相机')), undefined)
  find(renderSettings(), rowWith('权限与后台')).props.onClick()
  header(renderSettings()).props.onClick()
  const tree = renderSettings()
  const section = header(tree)
  for (const title of ['通知使用权', '应用列表', '位置', '接收短信', '日历']) assert.equal(find(tree, rowWith(title)), undefined)
  for (const title of ['无障碍服务', '相机', '麦克风']) {
    find(renderSettings(), rowWith(title)).props.onClick()
    button(find(renderSettings(), ui('modal')), '去设置').props.onClick()
  }
  assert.deepEqual(opened, ['accessibility', 'camera', 'microphone'])
  for (const item of ['通知', '电池用量', '悬浮窗', '手机助手', '相机', '麦克风']) assert.equal(find(section, rowWith(item)), undefined)
  assert.ok(find(section, rowWith('管理所有文件')))
  section.props.onClick()
  assert.equal(find(renderSettings(), rowWith('管理所有文件')), undefined)
})

test('本地和远程均在 DSH 中打开关于页，点击具体条目才显示详情', async () => {
  for (const remote of [false, true]) {
    const calls = []
    const { state, renderSettings } = setup({
      settings: { version: '0.1.124', dailyUsage: true },
      remoteSettings: remote ? { postMessage() {} } : null,
      bridge: { checkAppVersion() { calls.push('update') } },
      devicePanel: { async request(action) {
        calls.push(action)
        return { changes: '本次改进', license: 'MPL-2.0', licenseText: '许可正文',
          components: [{ name: 'GVoice Air', license: 'Apache-2.0' }] }
      } },
    })
    const about = find(renderSettings(), rowWith('关于 Deck'))
    assert.equal(about.type, 'button')
    assert.equal(button(about, '检查更新'), undefined)
    await about.props.onClick()
    assert.deepEqual(calls, ['about'])
    assert.ok(texts(renderSettings()).includes('关于 DSH Deck'))
    for (const [title, text] of [['项目主页', 'github.com'], ['更新日志', '本次改进'], ['开源许可证', '许可正文'],
      ['第三方许可', 'GVoice Air'], ['匿名统计标识', '随机生成的安装标识']]) {
      assert.equal(find(renderSettings(), ui('modal')), undefined)
      assert.ok(!texts(renderSettings()).join('').includes('随机生成的安装标识'))
      find(renderSettings(), rowWith(title)).props.onClick()
      const modal = find(renderSettings(), ui('modal'))
      assert.ok(texts(modal).join('').includes(text))
      const body = find(modal, el => el.props.style?.overflowY === 'auto')
      assert.equal(body.props.style.overscrollBehaviorY, 'contain')
      assert.equal(button(body, '完成'), undefined)
      const dialog = { style: {} }
      const content = { parentElement: dialog, style: {} }
      const wrapper = { parentElement: content, style: {} }
      body.props.ref({ closest: () => dialog, parentElement: wrapper })
      assert.equal(dialog.style.maxHeight, '100%')
      assert.equal(content.style.minHeight, '0')
      assert.equal(wrapper.style.minHeight, '0')
      button(modal, '完成').props.onClick()
    }
    const arrow = find(renderSettings(), el => el.props['data-page-back'] === '')
    assert.equal(arrow.props['aria-label'], '返回')
    assert.ok(find(arrow, ui('chevron-left')))
    assert.deepEqual(texts(arrow), [])
    assert.equal(typeof state.closeLayer, 'function')
    if (remote) state.closeLayer()
    else arrow.props.onClick()
    assert.ok(find(renderSettings(), rowWith('关于 Deck')))
  }
})

test('未授予所有文件权限时目录保留位置且不可进入，授权后恢复', async () => {
  const calls = []
  const { renderSettings } = setup({ devicePanel: { request: async action => {
    calls.push(action)
    return { native: true, supported: true, access: action === 'permission',
      items: ['Download', 'Documents'].map(name => ({ name, path: '/sdcard/' + name, allowed: false })) }
  } } })
  const modal = () => find(renderSettings(), ui('modal'))
  await find(renderSettings(), rowWith('手机目录')).props.onClick()
  for (const title of ['Download', 'Documents']) {
    const row = find(modal(), rowWith(title))
    assert.equal(row.props.disabled, true)
    assert.equal(row.props.onClick, undefined)
  }
  assert.equal(button(modal(), '添加目录').props.disabled, true)
  assert.equal(button(modal(), '添加目录').props.onClick, undefined)
  await find(modal(), rowWith('管理所有文件权限')).props.onClick()
  assert.deepEqual(calls, ['directories', 'permission'])
  assert.equal(button(modal(), '添加目录').props.disabled, false)
  find(modal(), rowWith('Download')).props.onClick()
  assert.ok(texts(modal()).includes('编辑目录'))
})

test('手机目录本地可管理，远程只在其他权限下展示不可用原因', async () => {
  for (const remote of [false, true]) {
    const calls = []
    const item = { name: '临时目录', path: '/sdcard/fixture', description: '', allowed: false, writable: false, status: 'off' }
    const devicePanel = { request: async (action, data) => {
      calls.push([action, data])
      return { access: true, native: true, supported: true, items: action === 'remove' ? [] : [action === 'edit' ? data : item] }
    } }
    const { renderSettings } = setup({ settings: {}, bridge: { openDeviceDirectories: () => assert.fail() },
      remoteSettings: remote ? { postMessage() {} } : null, devicePanel })
    if (remote) {
      const header = tree => find(tree, el => el.props?.['data-title'] === '其他权限')
      assert.equal(find(renderSettings(), rowWith('手机目录')), undefined)
      assert.ok(find(renderSettings(), rowWith('问题反馈')))
      find(renderSettings(), rowWith('权限与后台')).props.onClick()
      header(renderSettings()).props.onClick()
      const directory = find(header(renderSettings()), rowWith('手机目录'))
      assert.equal(directory.props['aria-disabled'], true)
      assert.equal(directory.props.onClick, undefined)
      assert.ok(texts(directory).includes('远程连接不支持管理本地文件'))
      assert.deepEqual(calls, [])
      continue
    }
    await find(renderSettings(), rowWith('手机目录')).props.onClick()
    const modal = () => find(renderSettings(), ui('modal'))
    find(modal(), rowWith('临时目录')).props.onClick()
    find(modal(), ui('input')).props.onChange({ target: { value: '测试目录' } })
    find(modal(), ui('switch')).props.onClick()
    assert.ok(texts(modal()).includes('允许修改和删除原文件'))
    await button(modal(), '保存').props.onClick()
    assert.equal(calls[1][0], 'edit')
    assert.equal(calls[1][1].allowed, true)
    assert.equal(calls[1][1].writable, false)
    find(modal(), rowWith('测试目录')).props.onClick()
    await button(modal(), '移除').props.onClick()
    assert.equal(calls[2][0], 'remove')
    assert.equal(calls[2][1].path, item.path)
    assert.equal(find(modal(), rowWith('测试目录')), undefined)
    button(modal(), '关闭').props.onClick()
    assert.equal(modal(), undefined)
  }
})

test('新宿主默认附诊断日志，可在提交前取消，没有会话仍可提交', async () => {
  for (const enabled of [true, false]) {
    const sent = []
    const { renderSettings } = setup({ devicePanel: { supportsAppLogs: true, request: async (action, data) => {
      sent.push([action, data])
      return { id: 'DECK-0123456789ABCDEF0123' }
    } } })
    const modal = () => find(renderSettings(), ui('modal'))
    find(renderSettings(), rowWith('问题反馈')).props.onClick()
    const toggle = () => find(find(modal(), rowWith('App 诊断日志')), ui('switch'))
    assert.equal(toggle().props['aria-checked'], true)
    if (!enabled) toggle().props.onClick()
    assert.equal(toggle().props['aria-checked'], enabled)
    find(modal(), n => n.type === 'textarea').props.onChange({ target: { value: 'fixture' } })
    assert.equal(sent.length, 0)
    await button(modal(), '提交反馈').props.onClick()
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['submit', { message: 'fixture', session: '', files: [], appLogs: enabled }]])
  }
})

test('会话列表为空时不附会话，提交前取消不发送，回执可复制', async () => {
  const id = 'DECK-0123456789ABCDEF0123'
  const calls = []
  const { renderSettings, window } = setup({ devicePanel: { request: async (action, data) => {
    calls.push([action, data])
    return { id }
  } } })
  let copied
  window.navigator = { clipboard: { writeText: async value => { copied = value } } }
  const open = () => find(renderSettings(), rowWith('问题反馈')).props.onClick()
  const modal = () => find(renderSettings(), ui('modal'))
  open()
  assert.ok(texts(modal()).includes('不附会话'))
  assert.match(texts(modal()).join(''), /发送给 Deck 开发者。反馈保留 30 天/)
  assert.doesNotMatch(texts(modal()).join(''), /cloudflare|workers\.dev/i)
  assert.equal(button(modal(), '提交反馈').props.disabled, true)
  button(modal(), '取消').props.onClick()
  assert.deepEqual(calls.map(x => x[0]), ['discard'])
  open()
  find(modal(), n => n.type === 'textarea').props.onChange({ target: { value: 'fixture' } })
  await button(modal(), '提交反馈').props.onClick()
  assert.equal(JSON.stringify(calls[1][1]), JSON.stringify({ message: 'fixture', session: '', files: [] }))
  assert.ok(texts(modal()).includes(id))
  await button(modal(), '复制编号').props.onClick()
  assert.equal(copied, id)
})

test('反馈会话按最近排序，明确原始日志风险并在失败后保留所选文件和文字', async () => {
  const calls = []
  const context = { sessions: { list: { getSnapshot: () => ({
    ids: ['older', 'newer'], byId: { older: { title: '旧会话', updatedAt: 1000 }, newer: { title: '新会话', updatedAt: 2000 } },
  }) } } }
  const { renderSettings } = setup({ context, devicePanel: { request: async (action, data) => {
    calls.push([action, data])
    if (action === 'pick') return { files: [{ id: 'chosen', name: 'sample.bin', size: 32 }] }
    if (action === 'removeFile') return { files: [] }
    throw new Error('测试失败，允许重试')
  } } })
  find(renderSettings(), rowWith('问题反馈')).props.onClick()
  const modal = () => find(renderSettings(), ui('modal'))
  const message = () => find(modal(), n => n.type === 'textarea')
  message().props.onChange({ target: { value: 'report text' } })
  assert.match(texts(modal()).join(''), /新会话/)
  assert.match(texts(modal()).join(''), /完整原始日志，未经脱敏/)
  assert.equal(calls.length, 0)
  button(modal(), '更换会话').props.onClick()
  const menu = find(modal(), ui('menu'))
  assert.deepEqual(menu.children.slice(1).map(n => n.props['data-item']), ['deck:none', 'newer', 'older'])
  find(menu, n => n.props['data-item'] === 'older').props.onClick()
  assert.match(texts(modal()).join(''), /完整原始日志，未经脱敏/)
  await button(modal(), '添加文件').props.onClick()
  assert.equal(calls.length, 1)
  await button(modal(), '提交反馈').props.onClick()
  assert.equal(JSON.stringify(calls[1][1]), JSON.stringify({ message: 'report text', session: 'older', files: ['chosen'] }))
  assert.equal(message().props.value, 'report text')
  assert.ok(texts(modal()).includes('sample.bin'))
  assert.ok(texts(modal()).includes('测试失败，允许重试'))
  await button(modal(), '移除').props.onClick()
  button(modal(), '更换会话').props.onClick()
  find(modal(), n => n.props['data-item'] === 'deck:none').props.onClick()
  assert.doesNotMatch(texts(modal()).join(''), /完整原始日志|sample.bin/)
})

test('每次读取生成新服务代理也能更新，连接编号变化时停止旧请求', async () => {
  const replies = [], updates = []
  let id = 4, change = false
  const port = { postMessage: text => replies.push(text) }
  const remote = {
    get pluginManager() {
      return {
        async listBundles() {
          if (change) ++id
          return { ok: true, value: [{
            name: 'dsh-deck-bridge', installed: true, enabled: true, update: 'registry', version: '1.0.0',
          }] }
        },
        async updateBundle(name, version) {
          updates.push([name, version])
          return { ok: true, value: { result: { changed: true, version } } }
        },
      }
    },
  }
  setup({ remoteSettings: port, locationPicker: { postMessage() {} }, context: {
    effect(fn) { fn() },
    inject(keys, use) {
      if (keys.includes('remote.pluginManager')) use({ remote, effect(fn) { fn() } })
      if (keys.includes('connection')) use({
        connection: { generation: { getSnapshot() { return { id } } } }, effect(fn) { fn() },
      })
    },
  } })
  const update = () => port.onmessage({ data: JSON.stringify({
    op: 'update', id: crypto.randomUUID(), from: '1.0.0', target: '1.1.0',
  }) })
  await update()
  assert.equal(JSON.parse(replies.at(-1)).ok, true)
  change = true
  await update()
  assert.equal(JSON.parse(replies.at(-1)).ok, false)
  assert.deepEqual(updates, [['dsh-deck-bridge', '1.1.0']])
})

test('只默认选择最新常规会话，归档与子会话可手动选择', async () => {
  const sessions = { list: { getSnapshot: () => ({
    ids: ['old', 'new', 'archived', 'child'],
    byId: { old: { updatedAt: 1 }, new: { updatedAt: 2 }, archived: { updatedAt: 3 }, child: { updatedAt: 4, origin: 'subagent' } },
  }) } }
  const workspaces = { list: { getSnapshot: () => ({ archivedSessionIds: ['archived'] }) } }
  const sent = []
  const { renderSettings } = setup({ context: { sessions, workspaces }, devicePanel: { request: async (action, data) => {
    sent.push([action, data.session])
    return { id: 'DECK-0123456789ABCDEF0123' }
  } } })
  const modal = () => find(renderSettings(), ui('modal'))
  find(renderSettings(), rowWith('问题反馈')).props.onClick()
  find(modal(), n => n.type === 'textarea').props.onChange({ target: { value: 'fixture' } })
  assert.deepEqual(sent, [])
  await button(modal(), '提交反馈').props.onClick()
  assert.deepEqual(sent, [['submit', 'new']])
})

test('配置摘要默认读取，长列表不展示正文，本地和远程均可取消和提交', async () => {
  for (const remote of [false, true]) for (const include of [false, true]) {
    const calls = [], sent = []
    const manager = { async listBundles() {
      calls.push('bundles')
      return { ok: true, value: [
        { name: '@demo/tool', version: '1.2.3', enabled: true, installed: true, source: '/private/file' },
        { name: 'sample', version: '4.0.0', enabled: false, installed: true },
        { name: 'missing', installed: false, enabled: false },
        ...Array.from({ length: 300 }, (_, i) => ({ name: 'long-list-' + i, enabled: true })),
      ] }
    } }
    const settings = { async describe() {
      calls.push('settings')
      return { ok: true, value: { namespaces: [{
        ns: 'terminal', user: { enabled: true, saveEnabled: false, token: 'private', other: { config: 'private' } },
        value: { key: 'private' },
      }] } }
    } }
    const { renderSettings } = setup({ settings: { runtimeVersion: '0.3.0-rc.5' },
      remoteSettings: remote ? { postMessage() {} } : undefined,
      context: { remote: { settings }, inject(keys, use) {
        if (keys.includes('remote.pluginManager')) use({ remote: { pluginManager: manager }, effect() {} })
      } },
      devicePanel: { request: async (action, data) => {
        if (action === 'submit') sent.push(data)
        return { id: 'DECK-0123456789ABCDEF0123' }
      } },
    })
    const modal = () => find(renderSettings(), ui('modal'))
    assert.deepEqual(calls, [])
    const loading = find(renderSettings(), rowWith('问题反馈')).props.onClick()
    const description = find(modal(), n => n.type === 'textarea')
    assert.equal(description.props.disabled, false)
    description.props.onChange({ target: { value: 'fixture' } })
    await loading
    assert.deepEqual(calls, ['bundles', 'settings'])
    assert.equal(sent.length, 0)
    assert.match(texts(modal()).join(''), /已附加/)
    assert.doesNotMatch(texts(modal()).join(''), /@demo|long-list-|terminal  enabled|上方配置/)
    assert.ok(button(modal(), '添加文件'))
    button(modal(), '取消附加').props.onClick()
    assert.doesNotMatch(texts(modal()).join(''), /已附加/)
    if (include) await button(modal(), '添加').props.onClick()
    await button(modal(), '提交反馈').props.onClick()
    assert.equal(sent.length, 1)
    const summary = sent[0].message
    if (!include) {
      assert.equal(summary, 'fixture')
      continue
    }
    assert.match(summary, /^fixture\n\nDSH 配置摘要\n/)
    assert.match(summary, /long-list-299  已启用/)
    assert.match(summary, /@demo\/tool@1\.2\.3  已启用/)
    assert.match(summary, /sample@4\.0\.0  已停用/)
    assert.match(summary, /terminal  enabled=true, saveEnabled=false/)
    assert.doesNotMatch(summary, /missing|private|token|file/)
    assert.equal(summary.includes('0.3.0-rc.5'), !remote)
  }
})

test('一项配置摘要控制原文，取消后不再附加，远程只用主机返回的用户配置', async () => {
  for (const source of ['local', 'remote']) for (const include of [false, true]) {
    const sent = []
    const user = { providers: { privateName: { models: [{ id: 2, input: 'text' }] } } }
    const settings = { describe: async () => ({ ok: true, value: { namespaces: [
      { ns: 'llm-pi-ai', user, value: { unrelated: 'never-send' }, schema: { unrelated: 'never-send' } },
    ] } }) }
    const { renderSettings } = setup({
      settings: { runtimeVersion: '0.4.0-rc.2' },
      remoteSettings: source === 'remote' ? { postMessage() {} } : undefined,
      context: { remote: { settings } },
      devicePanel: { configSource: source, request: async (action, data) => {
        if (action === 'submit') sent.push(data)
        return { id: 'DECK-0123456789ABCDEF0123' }
      } },
    })
    const modal = () => find(renderSettings(), ui('modal'))
    await find(renderSettings(), rowWith('问题反馈')).props.onClick()
    assert.ok(find(modal(), rowWith('DSH 配置摘要')))
    assert.match(texts(modal()).join(''), source === 'local' ? /cordis\.patch\.yml/ : /远程主机返回的用户配置/)
    assert.doesNotMatch(texts(modal()).join(''), /privateName|never-send/)
    find(modal(), n => n.type === 'textarea').props.onChange({ target: { value: 'fixture' } })
    if (!include) button(modal(), '取消附加').props.onClick()
    assert.equal(sent.length, 0)
    await button(modal(), '提交反馈').props.onClick()
    assert.equal(sent.length, 1)
    assert.equal(sent[0].configSource, include ? source : undefined)
    assert.doesNotMatch(sent[0].message, /privateName|never-send/)
    if (include) assert.match(sent[0].message, /models\[0\]\.id 预期 string，实际 number/)
    else assert.equal(sent[0].message, 'fixture')
    if (include && source === 'remote') assert.deepEqual(JSON.parse(sent[0].remoteConfig), [{ ns: 'llm-pi-ai', user }])
    else assert.equal(sent[0].remoteConfig, undefined)
  }
})

test('无法读取配置时不会自动附加任何内容或阻止仅文字提交', async () => {
  const sent = []
  const { renderSettings } = setup({ devicePanel: { request: async (action, data) => {
    if (action === 'submit') sent.push(data.message)
    return { id: 'DECK-0123456789ABCDEF0123' }
  } } })
  const modal = () => find(renderSettings(), ui('modal'))
  find(renderSettings(), rowWith('问题反馈')).props.onClick()
  await button(modal(), '添加').props.onClick()
  assert.match(texts(modal()).join(''), /无法读取当前 DSH 配置/)
  find(modal(), n => n.type === 'textarea').props.onChange({ target: { value: 'text only' } })
  await button(modal(), '提交反馈').props.onClick()
  assert.deepEqual(sent, ['text only'])
})

test('手机流程只在设置中展示，执行为每次点击新建一个主会话，不复用原会话或重发', async () => {
  for (const failure of ['', 'disabled', 'switchedOff', 'create', 'changed', 'send']) {
    const calls = []
    const item = { app: 'android:0:example.shop', name: '签到', revision: 'r1', params: [], aliases: [], favorite: true }
    item.apps = [item.app, 'android:10:example.calendar']
    const binding = { sessionId: 'new', session: {
      getSnapshot: () => ({ subagent: null }),
      async prompt(messages, mode) {
        assert.equal(mode, 'queue')
        assert.equal(messages.length, 1)
        assert.deepEqual(JSON.parse(messages[0].text.split('\n').at(-1)),
          { app: item.app, name: item.name, revision: item.revision })
        calls.push('send')
        return { ok: failure !== 'send' }
      },
    } }
    const { renderSettings, window } = setup({
      settings: {}, effects: true, context: {
        sessions: {
          list: { getSnapshot: () => ({ phase: 'ready', ids: ['old'], byId: { old: { running: true, retainedBy: { mainView: 1 } } } }) },
          async create(options) { calls.push('create'); assert.equal(options.workspaceId, 'work'); return failure === 'create' ? 'old' : 'new' },
          retain(id) { assert.equal(id, 'new'); return { ready: Promise.resolve(binding), release: () => calls.push('release') } },
          binding: () => binding,
        },
        workspaces: { list: { getSnapshot: () => ({ items: [{ sessionIds: ['old'], workspaceId: 'work' }] }) } },
        uiWorkspace: { openSession(id) { assert.equal(id, 'new'); calls.push('open') } },
      },
    })
    window.fetch = async (path, init) => {
      assert.equal(path, 'api/deck.workflows')
      const body = JSON.parse(init.body)
      if (body.action === 'list') return { ok: true, json: async () => ({ items: [item], id: 'lib', canRun: failure !== 'disabled' }) }
      assert.equal(body.action, 'read')
      assert.equal(body.app, item.app)
      assert.equal(body.apps, undefined)
      return { ok: true, json: async () => failure === 'changed' && body.sessionId === 'new'
        ? { error: 'scope_changed' } : { plan: { app: item.app, name: item.name, steps: [{ op: 'open', app: item.apps[1] }] },
          canRun: failure !== 'switchedOff' } }
    }
    find(renderSettings(), rowWith('手机流程')).props.onClick()
    renderSettings()
    await new Promise(resolve => setImmediate(resolve))
    const tree = renderSettings()
    assert.ok(texts(tree).includes('★ 签到'))
    assert.doesNotMatch(texts(tree).join(''), /执行结果|正在监听/)
    const run = button(tree, '执行')
    if (failure === 'disabled') {
      assert.equal(run.props.disabled, true)
      assert.match(texts(tree).join(''), /自动电脑操作/)
      assert.deepEqual(calls, [])
      continue
    }
    await Promise.all([run.props.onClick(), run.props.onClick()])
    assert.deepEqual(calls, failure === 'switchedOff' ? [] : failure === 'create' ? ['create'] : failure === 'changed'
      ? ['create', 'release'] : failure === 'send' ? ['create', 'send', 'release']
        : ['create', 'send', 'open', 'release'])
  }
})

test('唤醒响应模型只使用当前目录，按提供商区分同名模型，换模型清空思考强度', async t => {
  const writes = []
  const catalog = {
    default: { provider: 'p1', model: 'one' },
    groups: [
      { id: 'p1', name: '服务一', models: [{ id: 'one', name: '同名', reasoning: { efforts: [{ id: 'high', name: '高' }] } }] },
      { id: 'p2', name: '服务二', models: [{ id: 'one', name: '同名' }] },
    ],
  }
  let fail = false
  const box = wakeSettings({
    directory: { async readCatalog() { return { status: 'ready', value: catalog } }, pickerGroups: groups => groups },
    write(settings, provider, model, effort) {
      if (fail) return false
      writes.push([provider, model, effort])
      settings.wakeResponseModel = { ...(provider ? { provider, model } : {}), ...(effort ? { reasoningEffort: effort } : {}) }
      return true
    },
  })
  t.after(box.close)
  const tick = () => new Promise(resolve => setImmediate(resolve))
  const anchor = label => find(box.renderSettings(), n => n.type === 'button' && n.props['aria-label'] === label)
  const choose = (label, id) => {
    const trigger = anchor(label)
    assert.equal(trigger.props.disabled, false)
    trigger.props.onClick()
    find(box.renderSettings(), n => n.props['data-item'] === id).props.onClick()
  }
  assert.equal(anchor('响应模型'), undefined)
  await tick()
  box.entry().props.onClick()
  box.renderSettings()
  await tick()
  assert.ok(texts(anchor('响应模型')).includes('使用主模型'))
  assert.ok(texts(anchor('思考强度')).includes('默认'))
  choose('思考强度', 'high')
  assert.ok(texts(anchor('思考强度')).includes('高'))
  choose('响应模型', '["p2","one"]')
  assert.ok(texts(anchor('响应模型')).includes('同名 · 服务二'))
  assert.equal(anchor('思考强度').props.disabled, true)
  choose('响应模型', '["p1","one"]')
  choose('思考强度', 'high')
  fail = true
  choose('响应模型', 'primary')
  assert.ok(texts(box.renderSettings()).includes('未能保存，请重新选择。'))
  assert.ok(texts(anchor('思考强度')).includes('高'))
  fail = false
  catalog.groups.shift()
  box.renderSettings()
  await tick()
  assert.match(texts(anchor('响应模型')).join(''), /不可用/)
  choose('响应模型', 'primary')
  assert.deepEqual(writes, [['', '', 'high'], ['p2', 'one', ''], ['p1', 'one', ''], ['p1', 'one', 'high'], ['', '', '']])
  assert.deepEqual(box.requested, [])
})

test('未指定识别模型沿用官方自动顺序，录音中途不切换服务', async () => {
  for (const mode of ['auto', 'local', 'changed', 'explicit']) {
    const v = voiceFixture()
    const local = { id: 'sensevoice-local', preparation: { phase: 'ready' } }
    const online = { id: 'deepseek-asr', preparation: { phase: mode === 'auto' ? 'ready' : 'unavailable' } }
    v.catalog.providers = [local, online]
    v.catalog.selection = mode === 'explicit' ? { providerId: online.id } : mode === 'auto' ? undefined : { providerId: 'auto' }
    await v.send('begin')
    if (mode === 'explicit') {
      assert.equal(v.replies.at(-1).status, 'signin')
      assert.equal(v.calls.length, 0)
    } else {
      assert.equal(v.replies.at(-1).status, 'ready')
      await v.send('audio', { chunk: 'UklGRg==' })
      if (mode === 'changed') online.preparation.phase = 'ready'
      await v.send('finish')
      if (mode === 'changed') {
        assert.equal(v.replies.at(-1).status, 'changed')
        assert.equal(v.calls.length, 0)
      } else {
        assert.equal(v.calls.length, 1)
        assert.equal(v.calls[0].args.providerId, mode === 'auto' ? online.id : local.id)
        assert.equal(v.calls[0].args.language, 'auto')
      }
    }
    v.close()
  }
})

test('手机流程在关闭控制时仍可查看、修改嵌套切换和添加带结果确认的跨应用步骤', async t => {
  const app = 'android:0:example.shop'
  const other = 'android:10:example.calendar'
  const copy = 'android:0:example.calendar'
  const plan = { app, name: '查日历', aliases: ['查看'], steps: [{
    op: 'if', when: { visible: '活动' }, then: [{ op: 'open', app: other, expect: { visible: '本月' }, timeoutMs: 300 }],
  }] }
  // Exercise the bundled plugin's actual owner route without mounting Computer Use.
  const { apply } = await import('dsh-deck-workflow')
  const dir = await mkdtemp(join(tmpdir(), 'bridge-workflows-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'dsh-deck-workflow', 'android-workflows.json')
  await mkdir(join(dir, 'dsh-deck-workflow'))
  await writeFile(file, JSON.stringify({ version: 1, plans: [plan] }))
  let route
  apply({
    get: name => name === 'profileContext' ? { dir } : undefined,
    deckPhoneBridge: { workflowScope: () => 'local' },
    inject(keys, mount) {
      if (keys.includes('connection')) mount({ connection: { fetch: { register(spec) { route = spec } } } })
    },
  })
  const { renderSettings, window } = setup({ settings: {}, effects: true })
  const requests = []
  const responses = []
  window.fetch = async (url, init) => {
    assert.equal('/' + url, route.path)
    requests.push(JSON.parse(init.body))
    const reply = await route.fetch(new Request('https://example.org/' + url, init))
    responses.push(await reply.clone().json())
    return reply
  }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  find(renderSettings(), rowWith('手机流程')).props.onClick()
  renderSettings()
  await tick()
  const list = renderSettings()
  const { id, items: [item] } = responses[0]
  assert.ok(texts(list).includes('跨应用 · ' + app + '、' + other))
  assert.equal(button(list, '执行').props.disabled, true)
  find(list, n => n.type === 'button' && n.props['aria-label']?.startsWith(item.name)).props.onClick()
  await tick()
  const detail = () => find(renderSettings(), ui('modal'))
  const input = (label, value) => find(detail(), n => n.type === 'input' && n.props['aria-label'] === label &&
    (value === undefined || n.props.value === value))
  assert.ok(texts(detail()).includes('入口应用 ' + app))
  assert.ok(texts(detail()).includes('1.1. 切换应用 ' + other + ' 确认出现「本月」 超时 300 毫秒'))
  button(detail(), '修改').props.onClick()
  input('目标应用 ID', other).props.onChange({ target: { value: copy } })
  button(detail(), '移除结果确认').props.onClick()
  assert.equal(input('超时毫秒数'), undefined)
  const add = []
  walk(detail(), null, node => {
    if (ui('button')(node) && texts(node).includes('添加切换应用步骤')) add.push(node)
  })
  assert.equal(add.length, 2)
  add.at(-1).props.onClick()
  input('目标应用 ID', '').props.onChange({ target: { value: other } })
  const verify = []
  walk(detail(), null, node => {
    if (ui('button')(node) && texts(node).includes('添加结果确认')) verify.push(node)
  })
  verify.at(-1).props.onClick()
  assert.doesNotMatch(texts(detail()).join(''), /undefined/)
  input('确认出现').props.onChange({ target: { value: '周视图' } })
  button(detail(), '改为确认消失').props.onClick()
  assert.equal(input('确认消失').props.value, '周视图')
  button(detail(), '改为确认出现').props.onClick()
  await button(detail(), '保存').props.onClick()
  assert.deepEqual(requests.map(r => r.action), ['list', 'read', 'update'])
  assert.deepEqual(requests[2], { action: 'update', sessionId: '', id, app, name: item.name,
    revision: item.revision, plan: { ...plan, steps: [
      { ...plan.steps[0], then: [{ op: 'open', app: copy }] },
      { op: 'open', app: other, expect: { visible: '周视图' } },
    ] } })
  assert.deepEqual(responses[2].items[0].apps, [app, copy, other])
  assert.notEqual(responses[2].items[0].revision, item.revision)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).plans, [requests[2].plan])
})
