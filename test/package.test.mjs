import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

// DSH 的组合包机制：一个带 dsh.bundle.patch 的包，patch 用 insert 列出各组件行，
// 组件包写进 dependencies（DSH 据此把行重绑到本包目录）、再写进 bundleDependencies
// （npm 据此把组件打进发布包），插件列表里就只出现一个组合包、详情里是这些行。
test('组合包把三个独立插件合成一个 bundle 条目', () => {
  const patch = readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8')
  const ids = [...patch.matchAll(/^ +- id: (\S+)$/gm)].map(([, id]) => id)
  const names = [...patch.matchAll(/^ +name: (\S+)$/gm)].map(([, name]) => name)
  const components = manifest.bundleDependencies

  assert.deepEqual(ids, [manifest.name, ...components])
  assert.deepEqual(names, [manifest.name, ...components])
  // 组件必须是 dependencies，否则 DSH 不会把 insert 行重绑到组合包的目录。
  assert.deepEqual([...components].sort(), Object.keys(manifest.dependencies).sort())

  // 手机控制默认开启，用户可以在组合包详情里单独关掉。
  const phone = patch.split(/^    - id: dsh-deck-phone$/m)[1] ?? ''
  assert.ok(phone, 'missing phone row')
  assert.doesNotMatch(phone, /^      disabled: true$/m)
})

test('发布归档带齐三个组件，版本与 dependencies 一致', () => {
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root }))
  const paths = new Set(pack.files.map(file => file.path))
  for (const expected of ['package.json', 'cordis.patch.yml', 'lib/index.js', 'lib/client.js']) {
    assert.ok(paths.has(expected), expected)
  }
  for (const name of manifest.bundleDependencies) {
    const relative = 'node_modules/' + name + '/package.json'
    assert.ok(paths.has(relative), relative)
    const child = JSON.parse(readFileSync(new URL('../' + relative, import.meta.url), 'utf8'))
    assert.equal(child.version, manifest.dependencies[name], name)
  }
})
