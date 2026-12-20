// Rebuild the official CUA Remote contribution embedded in lib/client.js.
// The schema and typert client are never copied by hand: this script bundles
// the installed @deepseek-ai/dsh-cua/remote export and keeps zod external so the
// browser uses the Host's shared module table.
import { buildSync } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const clientFile = resolve(root, 'lib/client.js')
const open = '// <deck:cua-remote>'
const close = '// </deck:cua-remote>'
const source = readFileSync(clientFile, 'utf8')
const start = source.indexOf(open)
const end = source.indexOf(close)
if (start < 0 || end < start) throw new Error('lib/client.js has no deck:cua-remote marker block')
if (source.indexOf(open, start + open.length) >= 0) throw new Error('lib/client.js has more than one deck:cua-remote marker block')

const bundle = buildSync({
  absWorkingDir: root,
  stdin: { contents: "export { default } from '@deepseek-ai/dsh-cua/remote'", resolveDir: root },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  external: ['zod'],
}).outputFiles[0].text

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
if (process.argv.includes('--check')) {
  if (next !== source) throw new Error('CUA Remote is out of date. Run npm run build:client.')
} else {
  writeFileSync(clientFile, next)
}
