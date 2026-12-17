// Rebuild the official CUA Remote contribution embedded in lib/client.js.
// The schema and typert client are never copied by hand: this script bundles
// the installed @deepseek-ai/dsh-cua/remote export and keeps zod external so the
// browser uses the Host's shared module table.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createRequire } from 'node:module'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clientFile = resolve(root, 'lib/client.js')
const open = '// <deck:cua-remote>'
const close = '// </deck:cua-remote>'
const source = readFileSync(clientFile, 'utf8')
const start = source.indexOf(open)
const end = source.indexOf(close)
if (start < 0 || end < start) throw new Error('lib/client.js has no deck:cua-remote marker block')
if (source.indexOf(open, start + open.length) >= 0) throw new Error('lib/client.js has more than one deck:cua-remote marker block')

let entry = process.env.DSH_CUA_REMOTE
if (!entry) {
  const require = createRequire(import.meta.url)
  try {
    entry = require.resolve('@deepseek-ai/dsh-cua/remote')
  } catch (error) {
    throw new Error('Set DSH_CUA_REMOTE to the installed @deepseek-ai/dsh-cua remote entry, or install @deepseek-ai/dsh-cua')
  }
}
const esbuild = process.env.ESBUILD_BIN || 'esbuild'
function resolveDirFor(remoteEntry) {
  if (process.env.DSH_CUA_RESOLVE_DIR) return resolve(process.env.DSH_CUA_RESOLVE_DIR)
  let dir = dirname(remoteEntry)
  for (;;) {
    if (existsSync(resolve(dir, 'node_modules/@deepseek-ai/dsh-cua/package.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  throw new Error('Could not find a directory whose node_modules contains @deepseek-ai/dsh-cua; set DSH_CUA_RESOLVE_DIR')
}
const resolveDir = resolveDirFor(entry)
const bundle = execFileSync(esbuild, [
  '--bundle', '--format=cjs', '--platform=browser', '--external:zod', '--loader=js', '--log-level=warning',
], {
  cwd: resolveDir,
  input: "export { default } from '@deepseek-ai/dsh-cua/remote'\n",
  encoding: 'utf8',
})

const block = [
  open,
  '  const loadCuaRemote = (() => {',
  '    let cached;',
  '    return () => {',
  '      if (cached) return cached;',
  '      const module = { exports: {} };',
  '      const exports = module.exports;',
  bundle.replace(/\n$/, '').split('\n').map(line => line === '' ? '' : '      ' + line).join('\n'),
  '      cached = module.exports.default || module.exports.TYPERT_REMOTE || module.exports;',
  '      return cached;',
  '    };',
  '  })();',
  close,
].join('\n')

const next = source.slice(0, start) + block + source.slice(end + close.length)
writeFileSync(clientFile, next)
console.log('updated', clientFile, 'with', bundle.length, 'bytes of official CUA remote')
