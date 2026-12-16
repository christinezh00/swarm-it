import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = path.resolve(process.argv[2] || '.')
const file = path.join(root, 'client.js')
const code = fs.readFileSync(file, 'utf8')
let spec
globalThis.window = {
  __ModuleLoader__: {
    load(value) {
      spec = value
    },
  },
}
await import(pathToFileURL(file).href + `?v=${Date.now()}`)
if (!spec) throw new Error('client module did not register')
const fakeReact = {
  createElement: () => null,
  useState: (value) => [value, () => {}],
  useEffect: () => {},
  useRef: (value) => ({ current: value }),
  useMemo: (factory) => factory(),
  useCallback: (factory) => factory,
  useSyncExternalStore: () => undefined,
  Fragment: 'Fragment',
}
const plugin = spec.factory((name) => {
  if (name === 'react') return fakeReact
  throw new Error(`unexpected require: ${name}`)
})
let dictionaries = null
const registrations = []
const effects = []
const ctx = {
  effect(factory, label) {
    const dispose = factory()
    effects.push({ label, dispose })
    return dispose
  },
  locale: {
    register(ns, dicts) {
      dictionaries = { ns, dicts }
      return () => {}
    },
    bind() {
      return (key) => key
    },
  },
  slots: {
    inject(name, factory) {
      const maybe = factory()
      registrations.push({ inject: name, maybe: Boolean(maybe) })
      return () => {}
    },
    register(options, component) {
      registrations.push({ name: options.name, id: options.id, locale: options.locale, component })
      return () => {}
    },
  },
  layout: {
    panelInfo: {
      getSnapshot: () => ({ activePanelId: null }),
      subscribe: () => () => {},
    },
  },
}
plugin.apply(ctx)

const missing = { zh: [], en: [] }
const keys = new Set()
for (const match of code.matchAll(/\bt\('([^']+)'/g)) keys.add(match[1])
for (const key of keys) {
  if (!(key in dictionaries.dicts.zh)) missing.zh.push(key)
  if (!(key in dictionaries.dicts.en)) missing.en.push(key)
}
console.log(JSON.stringify({
  id: spec.id,
  inject: plugin.inject,
  localeNamespace: dictionaries?.ns,
  zhKeys: Object.keys(dictionaries?.dicts.zh || {}).length,
  enKeys: Object.keys(dictionaries?.dicts.en || {}).length,
  literalKeys: keys.size,
  missing,
  registrations: registrations.map((entry) => entry.name || entry.inject),
}, null, 2))
