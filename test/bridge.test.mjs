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
      type: 'button', 'data-ui': 'button', variant: props.variant, size: props.size, onClick: props.onClick,
    }, props.children),
    Modal: (props) => props.open ? React.createElement('div', { 'data-ui': 'modal' }, props.title, props.children, props.footer) : null,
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
    setTimeout, clearTimeout,
    DeckSettingsDocumentBridge: options.documentBridge,
    removeEventListener() {},
  }
  if (options.settings !== undefined || options.bridge) {
    window.DeckShellBridge = {
      getAppSettings: () => JSON.stringify(options.settings),
      ...options.bridge,
    }
  }
  const sandbox = {
    window, document: options.document, Blob, atob,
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
  return { module, state, window, renderSettings }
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
  for (const label of ['连接', '通知与后台任务', '手机预览与操控', '按需权限', '能力', '诊断与关于', '版本通道']) {
    assert.ok(labels.includes(label), `缺少 ${label}`)
  }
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
  const permissions = permissionGroups.flatMap(group => group.rows)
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

test('小窗自动消失是原生 Switch，切换不再整页刷新', () => {
  const calls = []
  const { state } = setup({ settings: { previewAutoHide: false }, bridge: { setPreviewAutoHide: (value) => calls.push(value) } })
  const tree = render(state.registrations[0].component())
  const toggle = find(tree, ui('switch'))
  assert.ok(toggle, '找不到开关')
  assert.equal(toggle.props['aria-checked'], false)
  assert.equal(toggle.props['aria-label'], '小窗自动消失')
  toggle.props.onClick()
  assert.deepEqual(calls, [true])
  assert.equal(state.reloaded, undefined, '不应再整页 reload')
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
  const toggle = (render) => find(find(render(), rowWith('音量键熄屏')), ui('switch'))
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

test('切换通道要确认，取消不下载，确认后继续显示已安装通道', () => {
  const calls = []
  const { renderSettings } = setup({
    settings: { runtimeChannel: 'latest', runtimeVersion: '0.2.3', updateChannel: 'alpha', update: { phase: 'idle' } },
    bridge: { setUpdateChannel: (tag) => calls.push(tag) },
  })
  const choice = () => find(renderSettings(), (element) => element.props['data-option'] === 'alpha')
  const dialog = () => find(renderSettings(), ui('modal'))
  const action = (label) => find(dialog(), (element) => ui('button')(element) && texts(element).includes(label))
  assert.equal(find(renderSettings(), ui('segmented')).props['data-value'], 'latest')

  choice().props.onClick()
  assert.ok(texts(dialog()).includes('切换到 alpha？'))
  assert.deepEqual(calls, [])
  action('取消').props.onClick()
  assert.equal(dialog(), undefined)
  assert.deepEqual(calls, [])

  choice().props.onClick()
  action('确认下载').props.onClick()
  assert.equal(dialog(), undefined)
  assert.deepEqual(calls, ['alpha'])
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

test('将多段压缩包原样交给二进制上传，上传或发送失败可重试同一会话', async () => {
  const file = Buffer.alloc(360_000).map((_, index) => index % 251)
  const pending = { token: 'batch', files: [{ name: 'migration.tar.gz', bytes: file.length }] }
  const events = []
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
    document: { body, createElement: element, querySelector: () => body.children[0] ?? null },
    bridge: {
      pendingShare: () => JSON.stringify(pending),
      readShareFile: (token, index, offset, length) => {
        assert.equal(token, 'batch')
        assert.equal(index, 0)
        assert.ok(length <= 256 * 1024)
        return file.subarray(offset, offset + length).toString('base64')
      },
      finishShare: (token, done) => events.push(['finish', token, done]),
    },
    context: {
      fileUpload: { async upload(sessionId, blob, name) {
        assert.equal(sessionId, 'new-session')
        assert.ok(blob instanceof Blob)
        assert.equal(name, 'migration.tar.gz')
        assert.deepEqual(Buffer.from(await blob.arrayBuffer()), file)
        events.push(['upload'])
        if (events.filter(([event]) => event === 'upload').length === 1) {
          return { ok: false, error: { message: '测试上传失败' } }
        }
        return { ok: true, value: { receiptId: 'receipt' } }
      } },
      remote: { session: {
        create: async () => { events.push(['create']); return { ok: true, value: { sessionId: 'new-session' } } },
        list: async () => ({ ok: true, value: [] }),
        prompt: async ({ content }) => {
          assert.equal(content[0].receiptId, 'receipt')
          events.push(['prompt'])
          return events.filter(([event]) => event === 'prompt').length === 1
            ? { ok: false, error: { message: '测试发送失败' } }
            : { ok: true, value: {} }
        },
      } },
    },
  })
  await new Promise(resolve => setTimeout(resolve, 0))
  const confirm = find(body, node => node.tag === 'button' && node.textContent === '导入')
  assert.ok(confirm)
  await confirm.listeners.click()
  assert.ok(find(body, node => node.textContent === '测试上传失败'))
  assert.equal(confirm.disabled, false)
  assert.deepEqual(events, [['create'], ['upload']])
  await confirm.listeners.click()
  assert.ok(find(body, node => node.textContent === '测试发送失败'))
  assert.equal(confirm.disabled, false)
  assert.deepEqual(events, [['create'], ['upload'], ['upload'], ['prompt']])
  await confirm.listeners.click()
  await new Promise(resolve => setTimeout(resolve, 150))
  assert.deepEqual(events, [
    ['create'], ['upload'], ['upload'], ['prompt'], ['upload'], ['prompt'], ['finish', 'batch', true],
  ])
  assert.equal(body.children.length, 0)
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

const completed = await Promise.all(results)
const failed = completed.filter(result => !result.ok)
console.log(JSON.stringify({ total: completed.length, failed: failed.length, results: completed }, null, 2))
if (failed.length > 0) process.exit(1)
