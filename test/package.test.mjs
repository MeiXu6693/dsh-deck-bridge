import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { test } from 'node:test'
import { parse } from 'yaml'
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
test('组合包装配 Bridge、Touch、Android Use、Workflow ，只启用一套手机控制', () => {
  const [patch, ...extra] = parse(readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8'))
  const components = manifest.bundleDependencies
  const [ui, runtime] = extra
  assert.equal(extra.length, 2)
  assert.deepEqual(ui, { id: 'ui-cua', name: '@deepseek-ai/dsh-cua', disabled: false })
  assert.equal(runtime.id, 'cua-runtime')
  assert.deepEqual(runtime.insert.map(row => row.id), ['dsh-cua-android', 'dsh-deck-workflow'])
  assert.deepEqual(new Set(runtime.insert[1].inject), new Set(['skills', 'deckPhoneBridge', 'cuaEnabled', 'computerUse', 'tools']))
  const rows = [...patch.insert, ...runtime.insert]
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [...components].sort())
  assert.deepEqual(components, ['dsh-deck-touch', 'dsh-cua-android', 'dsh-deck-workflow'])
  assert.deepEqual(rows.map(row => row.id), [manifest.name, ...components])
  for (const row of rows) {
    assert.equal(row.id, row.name)
    assert.notEqual(row.disabled, true)
  }
  const provider = runtime.insert.find(row => row.name === 'dsh-cua-android')
  assert.deepEqual(new Set(provider.inject), new Set(['cuaEnabled', 'deckPhoneBridge', 'computerUse']))
  for (const lang of ['en', 'zh']) {
    assert.equal(
      JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).meta.title,
      'Android Use',
    )
  }
})

test('发布归档带齐 Bridge、Touch、Android Use、Workflow，不包含旧的手机工具', () => {
  const packInfo = pack(['--dry-run'])
  const paths = new Set(packInfo.files.map(file => file.path))
  for (const expected of ['package.json', 'cordis.patch.yml', 'lib/index.js', 'lib/client.js']) {
    assert.ok(paths.has(expected), expected)
  }
  const lockText = readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')
  const locked = JSON.parse(lockText).packages
  for (const name of manifest.bundleDependencies) {
    const relative = 'node_modules/' + name + '/package.json'
    assert.ok(paths.has(relative), relative)
    const child = JSON.parse(readFileSync(new URL('../' + relative, import.meta.url), 'utf8'))
    const spec = manifest.dependencies[name]
    if (name === 'dsh-cua-android' && spec.startsWith('https:')) {
      assert.match(spec, /^https:\/\/codeload\.github\.com\/MeiXu6693\/dsh-cua-android\/tar\.gz\/[a-f0-9]{40}$/)
      assert.equal(child.name, name)
      assert.equal(child.version, locked['node_modules/' + name].version)
      assert.equal(spec, locked['node_modules/' + name].resolved)
      for (const entry of Object.values(child.exports)) {
        if (typeof entry === 'string' && !entry.includes('*')) {
          const relativePath = 'node_modules/' + name + '/' + entry.replace(/^\.\//, '')
          assert.ok(paths.has(relativePath), relativePath)
        }
      }
    } else {
      assert.equal(child.version, spec, name)
    }
    assert.ok(paths.has('node_modules/' + name + '/lib/index.js') || paths.has('node_modules/' + name + '/lib/client.js'), name)
  }
  assert.doesNotMatch(lockText, /\/(?:home|workspace|Users)\//, 'lockfile must not contain machine paths')
  assert.doesNotMatch(lockText, /dsh-deck-phone/)
  assert.ok(![...paths].some(path => path.startsWith('node_modules/dsh-deck-phone/')))
})

test('浏览器客户端不包含 CUA Remote 兜底副本', () => {
  const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(client, /deck:cua-remote|loadCuaRemote/)
})
