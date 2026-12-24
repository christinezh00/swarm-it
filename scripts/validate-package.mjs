import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(process.argv[2] || '.')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const zh = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
const en = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'))
const iconBytes = fs.statSync(path.join(root, 'icon.svg')).size
const required = [
  'index.js', 'client.js', 'cordis.patch.yml', 'types.d.ts', 'README.md',
  'README.en.md', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CODE_OF_CONDUCT.md',
  'docs/DETAIL.md', 'icon.svg', 'locale/zh.json', 'locale/en.json',
  'lib/run.js', 'lib/manager.js', 'lib/http.js', 'lib/agent-surface.js',
  'lib/allocation.js', 'scripts/test-allocation.mjs',
]
const missing = required.filter((file) => !fs.existsSync(path.join(root, file)))
const checks = {
  manifestName: pkg.name,
  manifestVersion: pkg.version,
  engines: pkg.engines,
  exports: Object.keys(pkg.exports),
  clientInject: pkg.dsh?.client?.inject,
  localeTitles: [zh.meta.title, en.meta.title],
  localeDescriptions: [typeof zh.meta.description === 'string', typeof en.meta.description === 'string'],
  detailTargets: [zh.meta.detail, en.meta.detail],
  iconBytes,
  iconWithinLimit: iconBytes <= 256 * 1024,
  detailBytes: fs.statSync(path.join(root, 'docs/DETAIL.md')).size,
  missing,
}
console.log(JSON.stringify(checks, null, 2))
if (missing.length > 0 || iconBytes > 256 * 1024 || checks.localeDescriptions.includes(false)) process.exitCode = 1
