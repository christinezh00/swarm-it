import { pathToFileURL } from 'node:url'
import path from 'node:path'

const root = path.resolve(process.argv[2] || '.')
const entry = pathToFileURL(path.join(root, 'index.js')).href
try {
  const module = await import(entry)
  console.log('imports ok', Object.keys(module))
  console.log('inject', module.inject)
} catch (error) {
  console.error(error)
  process.exitCode = 1
}
