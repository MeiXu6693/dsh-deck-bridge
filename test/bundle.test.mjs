import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('all bundle components are present in the published archive and phone control starts enabled', () => {
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root }))
  const paths = new Set(pack.files.map(file => file.path))
  const patch = readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8')
  const entries = [...patch.matchAll(/^ +name: (\S+)$/gm)].map(([, name]) => name)
  assert.deepEqual(entries, [manifest.name, ...manifest.bundleDependencies])
  const phone = patch.split(/^    - id: dsh-deck-phone$/m)[1]?.split(/^    - id: /m)[0]
  assert.ok(phone)
  assert.doesNotMatch(phone, /^      disabled: true$/m)
  // 组合包直接发布到 latest：首启安装 dsh-deck-bridge@latest 才能拿到最新组件。
  assert.equal(manifest.publishConfig?.tag ?? 'latest', 'latest')
  assert.deepEqual([...manifest.bundleDependencies].sort(), Object.keys(manifest.dependencies).sort())
  for (const name of manifest.bundleDependencies) {
    const relative = 'node_modules/' + name + '/package.json'
    assert.ok(paths.has(relative), relative)
    const child = JSON.parse(readFileSync(new URL('../' + relative, import.meta.url), 'utf8'))
    assert.equal(child.version, manifest.dependencies[name])
  }
})
