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
test('组合包装配 Bridge、Touch、Android Use ，只启用一套手机控制', () => {
  const [patch, ...extra] = parse(readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8'))
  const components = manifest.bundleDependencies
  assert.deepEqual(extra, [])
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), [...components].sort())
  assert.deepEqual(components, ['dsh-deck-touch', 'dsh-cua-android'])
  assert.deepEqual(patch.insert.map(row => row.id), [manifest.name, ...components])
  for (const row of patch.insert) {
    assert.equal(row.id, row.name)
    assert.notEqual(row.disabled, true)
  }
  const provider = patch.insert.find(row => row.name === 'dsh-cua-android')
  assert.deepEqual(new Set(provider.inject), new Set(['cuaEnabled', 'deckPhoneBridge', 'computerUse']))
  for (const lang of ['en', 'zh']) {
    assert.equal(
      JSON.parse(readFileSync(new URL(`../locale/${lang}.json`, import.meta.url), 'utf8')).meta.title,
      'Android Use',
    )
  }
})

test('发布归档带齐 Bridge、Touch、Android Use，不包含旧的手机工具', () => {
  const packInfo = pack(['--dry-run'])
  const paths = new Set(packInfo.files.map(file => file.path))
  for (const expected of ['package.json', 'cordis.patch.yml', 'lib/index.js', 'lib/client.js']) {
    assert.ok(paths.has(expected), expected)
  }
  assert.ok(paths.has('scripts/build-client.mjs'), '客户端 Remote 构建脚本应随仓库交付')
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

test('浏览器客户端只从宿主加载共享 zod，归档不含构建机路径', () => {
  const client = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  const block = client.split('// <deck:cua-remote>')[1].split('// </deck:cua-remote>')[0]
  assert.ok(block.includes('require("zod")'))
  assert.doesNotMatch(block, /runtime-check|\/home\/|\/Users\//, '生成内容不能固化本机路径')
  assert.doesNotMatch(client, /CUA remote bundle is missing/, '不应保留没有 Remote 的占位实现')
})
