import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

test('bridge 只发布自己的设置插件，不再内嵌 touch 或 phone', () => {
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.bundleDependencies, undefined)
  assert.deepEqual(manifest.peerDependencies, undefined)

  const patch = readFileSync(new URL('../' + manifest.dsh.bundle.patch, import.meta.url), 'utf8')
  const ids = [...patch.matchAll(/^ +- id: (\S+)$/gm)].map(([, id]) => id)
  const names = [...patch.matchAll(/^ +name: (\S+)$/gm)].map(([, name]) => name)
  assert.deepEqual(ids, [manifest.name])
  assert.deepEqual(names, [manifest.name])
})

test('发布归档包含设置页需要的全部文件', () => {
  const [pack] = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json'], { cwd: root }))
  const paths = new Set(pack.files.map(file => file.path))
  for (const expected of [
    'package.json',
    'cordis.patch.yml',
    'lib/index.js',
    'lib/client.js',
    'locale/zh.json',
    'locale/en.json',
  ]) {
    assert.ok(paths.has(expected), expected)
  }
  assert.ok(![...paths].some(path => path.startsWith('node_modules/')), '归档里不应再带子插件')
})
