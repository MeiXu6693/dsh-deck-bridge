import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

function pack(args) {
  const cache = mkdtempSync(join(root, 'node_modules', '.pack-cache-'))
  try {
    const [output] = JSON.parse(execFileSync('npm', ['pack', ...args, '--json'], {
      cwd: root,
      env: { ...process.env, npm_config_cache: cache },
      encoding: 'utf8',
    }))
    return output
  } finally {
    rmSync(cache, { recursive: true, force: true })
  }
}

// DSH 的组合包机制：一个带 dsh.bundle.patch 的包，patch 用 insert 列出各组件行，
// 组件包写进 dependencies（DSH 据此把行重绑到本包目录）、再写进 bundleDependencies
// （npm 据此把组件打进发布包），插件列表里就只出现一个组合包、详情里是这些行。
test('组合包装配 Bridge、Touch、Android Use 三个启用组件和默认停用的旧 Phone', () => {
  const patch = readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8')
  const ids = [...patch.matchAll(/^ +- id: (\S+)$/gm)].map(([, id]) => id)
  const names = [...patch.matchAll(/^ +name: (\S+)$/gm)].map(([, name]) => name)
  const components = manifest.bundleDependencies

  assert.deepEqual(ids, [manifest.name, ...components])
  assert.deepEqual(names, [manifest.name, ...components])
  assert.deepEqual([...components], ['dsh-deck-touch', 'dsh-cua-android', 'dsh-deck-phone'])
  assert.equal(Object.hasOwn(manifest.dependencies, 'dsh-deck-phone'), true)
  // 组件必须是 dependencies，否则 DSH 不会把 insert 行重绑到组合包的目录。
  assert.deepEqual([...components].sort(), Object.keys(manifest.dependencies).sort())
  for (const component of components.filter(name => name !== 'dsh-deck-phone')) {
    const section = patch.split(new RegExp(`^    - id: ${component}$`, 'm'))[1] ?? ''
    assert.ok(section, 'missing row ' + component)
    assert.doesNotMatch(section.split(/^    - /m)[0], /^      disabled: true$/m)
  }
  const phone = patch.split(/^    - id: dsh-deck-phone$/m)[1] ?? ''
  assert.ok(phone, 'missing phone row')
  assert.match(phone.split(/^    - /m)[0], /^      disabled: true$/m)
  const enabledDeviceProviders = components.filter(name =>
    name === 'dsh-cua-android' || name === 'dsh-deck-phone').filter(name => {
    const section = patch.split(new RegExp(`^    - id: ${name}$`, 'm'))[1] ?? ''
    return !/^      disabled: true$/m.test(section.split(/^    - /m)[0])
  })
  assert.match(readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8'), /name: dsh-cua-android\n\s+inject: \[cuaEnabled, deckPhoneBridge\]/)
  assert.deepEqual(enabledDeviceProviders, ['dsh-cua-android'], 'only one device provider may own leases/handoff')
  for (const lang of ['en', 'zh']) {
    assert.equal(
      JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).meta.title,
      'Android Use',
    )
  }
})

test('发布归档带齐 Bridge、Touch、Android Use 与旧 Phone 组件', () => {
  const packInfo = pack(['--dry-run'])
  const paths = new Set(packInfo.files.map(file => file.path))
  for (const expected of ['package.json', 'cordis.patch.yml', 'lib/index.js', 'lib/client.js']) {
    assert.ok(paths.has(expected), expected)
  }
  assert.ok(paths.has('scripts/build-client.mjs'), '客户端 Remote 构建脚本应随仓库交付')
  for (const name of manifest.bundleDependencies) {
    const relative = 'node_modules/' + name + '/package.json'
    assert.ok(paths.has(relative), relative)
    const child = JSON.parse(readFileSync(new URL('../' + relative, import.meta.url), 'utf8'))
    const spec = manifest.dependencies[name]
    if (name === 'dsh-cua-android' && spec.startsWith('https:')) {
      assert.match(spec, /^https:\/\/codeload\.github\.com\/MeiXu6693\/dsh-cua-android\/tar\.gz\/[a-f0-9]{40}$/)
      assert.equal(child.name, name)
      assert.equal(child.version, '0.1.2')
      const base = 'node_modules/' + name + '/lib/'
      for (const file of ['channel', 'guidance', 'input', 'observation', 'operations', 'provider']) {
        assert.ok(paths.has(base + 'cua/' + file + '.js'), file)
      }
      assert.ok(paths.has(base + 'transport.js'))
      for (const obsolete of ['target-state.js', 'target-policy.js']) {
        assert.ok(!paths.has(base + 'cua/' + obsolete), obsolete)
      }
    } else {
      assert.equal(child.version, spec, name)
    }
    assert.ok(paths.has('node_modules/' + name + '/lib/index.js') || paths.has('node_modules/' + name + '/lib/client.js'), name)
  }
  const lockText = readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')
  assert.doesNotMatch(lockText, /\/(?:home|workspace|Users)\//, 'lockfile must not contain machine paths')
  assert.ok(lockText.includes('dsh-deck-phone'), 'lockfile should include the optional old phone')
})

test('浏览器产物内置官方 CUA Remote，不含手写占位或本机绝对路径', () => {
  const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const start = client.indexOf('// <deck:cua-remote>')
  const end = client.indexOf('// </deck:cua-remote>', start)
  assert.ok(start >= 0 && end > start, '缺少 Remote 生成块')
  const block = client.slice(start, end)
  assert.ok(block.includes('TYPERT_REMOTE'), '生成块应来自官方 remote 导出')
  assert.ok(block.includes('require("zod")'), '应复用宿主共享的 zod')
  assert.doesNotMatch(block, /runtime-check|\/home\/|\/Users\//, '生成内容不能固化本机路径')
  assert.doesNotMatch(client, /CUA remote bundle is missing/, '不应保留没有 Remote 的占位实现')
})
