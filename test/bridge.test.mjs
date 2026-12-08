// dsh-deck-bridge 的单测：Deck 设置、原生权限调用和运行时通道切换。
//   npm test
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

function setup(options = {}) {
  const state = { registrations: [], elements: [], calls: [], requires: [] }
  const hooks = []
  let hook = 0
  let mountedDocument = false
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      const flat = children.flat()
      const element = { type, props: props ?? {}, children: flat }
      if (flat.length > 0) element.props = { ...element.props, children: flat.length === 1 ? flat[0] : flat }
      state.elements.push(element)
      return element
    },
    useState(initial) {
      const index = hook++
      if (index === hooks.length) hooks.push(typeof initial === 'function' ? initial() : initial)
      return [hooks[index], (next) => { hooks[index] = next }]
    },
    useEffect(effect) {
      if (options.documentBridge && !mountedDocument) {
        mountedDocument = true
        effect()
      }
    },
  }
  // 原生组件库的替身：形状与真实 primitives 一致，只记录收到的 props。
  const primitives = {
    Button: (props) => React.createElement('button', {
      type: 'button', 'data-ui': 'button', variant: props.variant, size: props.size, disabled: props.disabled, onClick: props.onClick,
    }, props.children),
    Modal: (props) => props.open ? React.createElement('div', { 'data-ui': 'modal', onClose: props.onClose, description: props.description }, props.title, props.children, props.footer) : null,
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
    IconChevronRightOutlineRegular: () => React.createElement('span', { 'data-ui': 'chevron', 'aria-hidden': 'true' }),
  }
  const window = {
    __ModuleLoader__: { load(module) { state.factory = module.factory } },
    console: { error() {} },
    location: { reload() { state.reloaded = true } },
    addEventListener() {},
    setTimeout: options.setTimeout ?? setTimeout, clearTimeout,
    DeckSettingsDocumentBridge: options.documentBridge,
    DeckPhoneHandoffBridge: options.handoffBridge,
    removeEventListener() {},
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
    Object, Array, JSON, console, setTimeout, clearTimeout, setInterval, clearInterval,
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

test('控件来自原生 primitives，不手写按钮/开关', () => {
  const { state } = setup()
  assert.ok(state.requires.includes('@deepseek-ai/dsh-client-ui-primitives'))
  for (const banned of ["999px", 'dsw-alias-switch-thumb', 'dsw-alias-state-warn-primary', 'dsw-alias-bg-module-platform']) {
    assert.equal(source.includes(banned), false, `不该再手写 ${banned}`)
  }
  assert.ok(source.includes('SegmentedControl'))
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'), '仍应声明设置页插件')
})

test('没有 DeckShellBridge 也能渲染成 Deck 设置', () => {
  const { state } = setup()
  const tree = render(state.registrations[0].component())
  assert.equal(tree.type, 'section')
  assert.equal(tree.props['aria-label'], 'Deck 设置')
  assert.equal(tree.props['data-deck-settings'], 'app')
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

test('每组最后一行去掉分隔线（对齐原生 settings column）', () => {
  const { state } = setup({ settings: { permissionGroups } })
  const tree = render(state.registrations[0].component())
  const byParent = new Map()
  walk(tree, null, (element, parent) => {
    if (element.props['data-deck-row'] !== '') return
    byParent.set(parent, [...(byParent.get(parent) ?? []), element])
  })
  assert.ok(byParent.size >= 5, `应至少有 5 组行，实际 ${byParent.size}`)
  for (const rows of byParent.values()) {
    rows.forEach((row, index) => {
      const border = row.props.style.borderBottom
      if (index === rows.length - 1) {
        assert.ok(border === undefined || border === 'none', `末行不该有分隔线：${border}`)
      } else {
        assert.equal(border, '0.5px solid var(--dsw-alias-border-l2)', `第 ${index + 1} 行分隔线不对`)
      }
    })
  }
})

test('连接状态用原生 StateDot 表达', () => {
  const { state } = setup({ settings: { host: { alive: true } } })
  const tree = render(state.registrations[0].component())
  const row = find(tree, rowWith('DSH 连接'))
  const dot = find(row, ui('state-dot'))
  assert.equal(dot.props['data-state'], 'done')
})

test('在 DSH 设置直接显示原生权限清单，按行调用对应权限', () => {
  const requested = []
  const { state } = setup({
    settings: { permissionGroups },
    bridge: {
      requestPermission: (key) => requested.push(key),
      openPermissionGuide: () => { throw new Error('The permissions list stays in DSH settings') },
    },
  })
  const tree = render(state.registrations[0].component())
  const permissions = permissionGroups.flatMap(group => group.rows).filter(row => row.key !== 'overlay')
  for (const permission of permissions) {
    const row = find(tree, rowWith(permission.title))
    assert.equal(row.type, 'button')
    assert.ok(texts(row).includes(permission.status))
    row.props.onClick()
  }
  assert.deepEqual(requested, permissions.map(permission => permission.key))
  assert.equal(find(find(tree, rowWith('通知')), ui('state-dot')).props['data-state'], 'done')
  assert.equal(find(tree, rowWith('权限设置')), undefined)
})

test('悬浮窗设置集中四项，沿用自动消失值并保留系统权限入口', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { permissionGroups, floatingVisible: true, previewVisible: true, previewOutside: true, previewAutoHide: true },
    bridge: {
      setFloatingPreference(key, value) { calls.push([key, value]); return true },
      setPreviewAutoHide(value) { calls.push(['previewAutoHide', value]) },
      requestPermission(key) { calls.push(key) },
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
  find(modal(), el => ui('button')(el) && texts(el).includes('系统悬浮窗权限')).props.onClick()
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
  assert.equal(entry.type, 'button')
  assert.equal(find(entry, ui('switch')), undefined)
  entry.props.onClick()
  const toggle = (render) => find(find(render(), ui('modal')), ui('switch'))
  assert.equal(toggle(renderSettings).props['aria-checked'], false)
  toggle(renderSettings).props.onClick()
  assert.equal(toggle(renderSettings).props['aria-checked'], false)
  toggle(renderSettings).props.onClick()
  assert.equal(toggle(renderSettings).props['aria-checked'], true)
  toggle(renderSettings).props.onClick()
  assert.equal(toggle(renderSettings).props['aria-checked'], false)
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
  find(row, element => ui('button')(element) && texts(element).includes('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(modal.props.description, undefined)
  for (const name of ['DSH 运行时', 'Deck 插件组合包', 'APP 版本']) {
    assert.ok(find(modal, rowWith(name)))
  }
  assert.equal(find(modal, rowWith('Bridge 插件')), undefined)
  assert.equal(find(modal, rowWith('Touch 插件')), undefined)
  find(find(modal, rowWith('Deck 插件组合包')), ui('button')).props.onClick()
  find(modal, element => ui('button')(element) && texts(element).includes('一键更新')).props.onClick()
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
  const labels = texts(about)
  assert.ok(labels.indexOf('APP 版本') < labels.indexOf('DSH 运行时'))
  const row = find(about, rowWith('DSH 运行时'))
  assert.ok(texts(row).includes('0.4.2'))
  assert.ok(find(row, ui('segmented')))
  find(row, element => ui('button')(element) && texts(element).includes('检查更新')).props.onClick()
  const modal = find(renderSettings(), ui('modal'))
  assert.equal(modal.props.description, undefined)
  for (const name of ['DSH 运行时', 'Deck 插件组合包', 'APP 版本']) {
    assert.ok(find(modal, rowWith(name)))
  }
  assert.ok(texts(find(modal, rowWith('Deck 插件组合包'))).some(text => text.includes('0.4.2 → 0.4.3')))
  assert.equal(find(modal, rowWith('Bridge 插件')), undefined)
  assert.equal(find(modal, rowWith('Touch 插件')), undefined)
  find(find(modal, rowWith('Deck 插件组合包')), ui('button')).props.onClick()
  find(modal, element => ui('button')(element) && texts(element).includes('一键更新')).props.onClick()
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
  assert.ok(labels.some(t => t.includes('正在下载') && t.includes('50%')), `缺少进度文案：${labels.filter(t => t.includes('下载'))}`)
  assert.equal(find(tree, ui('segmented')).props.disabled, true)
  assert.equal(find(tree, ui('segmented')).props['data-value'], 'latest')
})

test('点手机连接整行会打开手机助手权限引导，已连接时也能进入', () => {
  for (const phone of ['未配对', '连接中', '运行中']) {
    const calls = []
    const { state } = setup({ settings: { phone }, bridge: { requestPermission: (key) => calls.push(key) } })
    const row = find(render(state.registrations[0].component()), rowWith('手机连接'))
    assert.equal(row.type, 'button')
    assert.ok(texts(row).includes(phone))
    row.props.onClick()
    assert.deepEqual(calls, ['phoneHelper'])
  }
})

test('分享文件通过目标输入框添加，目标不可用时保留批次并重试', async () => {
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
  function element(tag) {
    return {
      tag, children: [], style: {}, attributes: {}, listeners: {},
      appendChild(child) { this.children.push(child) },
      setAttribute(key, value) { this.attributes[key] = value },
      addEventListener(name, listener) { this.listeners[name] = listener },
      remove() { body.children = body.children.filter(child => child !== this) },
    }
  }
  const body = element('body')
  setup({
    setTimeout(callback) { queueMicrotask(callback) },
    document: {
      body,
      createElement: element,
      querySelector: () => body.children[0] ?? null,
      dispatchEvent(event) {
        assert.equal(event.type, 'deck-composer-share')
        const detail = event.detail
        if (!canAttach || active !== detail.sessionId) return
        drafts.push({ sessionId: detail.sessionId, files: detail.files, text: detail.text })
        detail.result = null
      },
    },
    bridge: {
      pendingShare: () => JSON.stringify(pending),
      readShareFile: (token, index, offset, length) => {
        assert.equal(token, 'batch')
        assert.ok(length <= 256 * 1024)
        return fixtures[index].buffer.subarray(offset, offset + length).toString('base64')
      },
      finishShare: (token, done) => events.push(['finish', token, done]),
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
      remote: { session: {
        list: async () => ({ ok: true, value: sessions }),
        prompt: async () => assert.fail('分享不发送消息'),
      } },
    },
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  const confirm = find(body, node => node.tag === 'button' && node.textContent === '导入')
  assert.ok(confirm)
  assert.equal(find(body, node => node.tag === 'textarea'), undefined)
  const targets = []
  walk(body, null, node => { if (node.listeners.click && node.tag === 'div') targets.push(node) })
  assert.deepEqual(targets.map(node => node.children[1].children[0].textContent),
    ['新建会话', '会话 6', '会话 5', '会话 4', '会话 3', '会话 2'])
  await confirm.listeners.click()
  assert.ok(find(body, node => node.textContent?.includes('目标会话暂时无法接收分享')))
  assert.equal(confirm.disabled, false)
  assert.deepEqual(events, [['create'], ['open', 'new-session']])

  // A retry of New reuses the created session. The user can also switch targets.
  await confirm.listeners.click()
  assert.deepEqual(events, [['create'], ['open', 'new-session'], ['open', 'new-session']])
  targets[1].listeners.click()
  canAttach = true
  await confirm.listeners.click()
  assert.deepEqual(events, [
    ['create'], ['open', 'new-session'], ['open', 'new-session'], ['open', 'session-6'], ['finish', 'batch', true],
  ])
  assert.equal(body.children.length, 0)
  assert.equal(drafts.length, 1)
  assert.equal(drafts[0].sessionId, 'session-6')
  assert.equal(drafts[0].text, '')
  for (const [index, file] of drafts[0].files.entries()) {
    assert.ok(file instanceof File)
    assert.equal(file.name, fixtures[index].name)
    assert.equal(file.type, fixtures[index].mime)
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), fixtures[index].buffer)
  }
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
  field.props.onChange({ target: { value: '- merge: {enabled: true}' } })
  const save = find(renderSettings(1), element => ui('button')(element) && texts(element).includes('保存'))
  await save.props.onClick()
  assert.deepEqual(requests, [
    { id: 1, action: 'read' },
    { id: 2, action: 'save', revision: 'first', text: '- merge: {enabled: true}' },
  ])
  assert.ok(texts(renderSettings(1)).includes('已保存。重启 DSH 后生效。'))
  const exportFile = find(renderSettings(1), element => ui('button')(element) && texts(element).includes('导出'))
  await exportFile.props.onClick()
  assert.deepEqual(requests[2], { id: 3, action: 'export' })
  assert.ok(texts(renderSettings(1)).includes('已导出配置文件'))
  assert.equal(listeners.size, 0)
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
  find(pending, ui('button')).props.onClick()
  assert.deepEqual(messages, [{ sessionId: 'session-one', callId: 'call-first' }])
  assert.equal(find(render(registration.component({ ...props, phase: 'result' })), ui('button')), undefined)
  const withoutBridge = setup()
  assert.equal(withoutBridge.state.registrations.some(({ spec }) => spec.name === 'tool.call.toolview'), false)
})

// 手机占用/授权卡片：错误码来自手机工具结果里的统一 JSON。
function phoneRegistration(state, name = 'phone_tap') {
  return state.registrations.find(({ spec }) => spec.name === 'tool.call.toolview'
    && spec.key === 'mcp__deck_phone__' + name)
}

function phoneResult(props, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return {
    callId: 'call-phone', toolName: 'mcp__deck_phone__phone_tap', phase: 'result',
    block: { isError: true, content: [{ type: 'text', text }] },
    ...props,
  }
}

test('手机占用和授权错误码渲染成卡片', () => {
  const { state } = setup({ bridge: {
    requestPhoneTakeover: () => true,
    approvePhoneRequest: () => true,
    declinePhoneRequest: () => true,
  } })
  const registration = phoneRegistration(state)
  assert.ok(registration, '应注册手机工具视图')
  const inject = registration.spec.inject('session-one')

  for (const code of ['phone_in_use', 'phone_awaiting_takeover']) {
    const tree = render(registration.component(phoneResult({ ...inject }, { ok: false, error: code })))
    const card = find(tree, element => element.props['data-deck-phone-takeover'] === '')
    assert.ok(card, `${code} 应显示接管卡片`)
    for (const text of ['另一个会话正在使用手机', '这个会话要操作手机，需要先取得控制权。']) {
      assert.ok(texts(card).includes(text), `${code} 缺少 ${text}`)
    }
  }

  const permission = render(registration.component(phoneResult({ ...inject }, {
    ok: false, error: 'phone_permission_required',
    title: '允许操作微信？', detail: '这一步要点击发送', requestKey: 42, rememberable: true,
  })))
  const card = find(permission, element => element.props['data-deck-phone-permission'] === '')
  assert.ok(card, '授权错误码应显示授权卡片')
  assert.ok(texts(card).includes('允许操作微信？'))
  assert.ok(texts(card).includes('这一步要点击发送'))
  assert.ok(texts(card).includes('本次会话都允许'), 'rememberable 时提供本会话允许')
})

test('手机卡片按钮调用对应原生桥方法', () => {
  const calls = []
  const { state, resetView, resetHooks } = setup({ bridge: {
    requestPhoneTakeover: (sessionId) => { calls.push(['takeover', sessionId]); return true },
    approvePhoneRequest: (...args) => { calls.push(['approve', ...args]); return true },
    declinePhoneRequest: (...args) => { calls.push(['decline', ...args]); return true },
  } })
  const registration = phoneRegistration(state)
  const inject = registration.spec.inject('session-one')
  const view = payload => registration.component(phoneResult({ ...inject }, payload))
  const button = (tree, label) => find(tree, element => ui('button')(element) && texts(element).includes(label))
  const mount = payload => { resetView(); return render(view(payload)) }
  const takeover = { ok: false, error: 'phone_awaiting_takeover' }
  const permission = { ok: false, error: 'phone_permission_required', requestKey: 42, rememberable: true }

  button(mount(takeover), '强行接管').props.onClick()
  assert.deepEqual(calls, [['takeover', 'session-one']])
  resetHooks()
  const waiting = button(render(view(takeover)), '等待中…')
  assert.equal(waiting.props.disabled, true, '接管后按钮置灰')

  calls.length = 0
  const waitCard = mount(takeover)
  button(waitCard, '继续等待').props.onClick()
  assert.deepEqual(calls, [], '继续等待不发请求')
  resetHooks()
  assert.equal(render(view(takeover)), null, '继续等待只关掉卡片')

  button(mount(permission), '允许一次').props.onClick()
  button(mount(permission), '本次会话都允许').props.onClick()
  button(mount(permission), '拒绝').props.onClick()
  assert.deepEqual(calls, [['approve', 42], ['approve', 42, true], ['decline', 42]])
})

test('旧版 App 缺少接管/授权方法时只显示卡片文案', () => {
  const { state } = setup({ bridge: {} })
  const registration = phoneRegistration(state)
  assert.ok(registration, '注册不依赖接管方法')
  const inject = registration.spec.inject('session-one')

  const takeover = render(registration.component(phoneResult({ ...inject }, { ok: false, error: 'phone_in_use' })))
  const takeoverCard = find(takeover, element => element.props['data-deck-phone-takeover'] === '')
  assert.ok(takeoverCard, '说明照常显示')
  assert.equal(find(takeoverCard, element => ui('button')(element) && texts(element).includes('强行接管')), undefined)
  assert.ok(find(takeoverCard, element => ui('button')(element) && texts(element).includes('继续等待')), '本地按钮保留')

  const permission = render(registration.component(phoneResult({ ...inject }, {
    ok: false, error: 'phone_permission_required', requestKey: 7, rememberable: true,
  })))
  const permissionCard = find(permission, element => element.props['data-deck-phone-permission'] === '')
  assert.ok(permissionCard, '说明照常显示')
  assert.ok(texts(permissionCard).includes('需要确认手机操作'), '没有 title 时用默认标题')
  assert.equal(find(permissionCard, ui('button')), undefined)
})

const completed = await Promise.all(results)
const failed = completed.filter(result => !result.ok)
console.log(JSON.stringify({ total: completed.length, failed: failed.length, results: completed }, null, 2))
if (failed.length > 0) process.exit(1)
