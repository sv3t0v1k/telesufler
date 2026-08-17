import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const root = '/Users/aleksejkozemakin/Desktop/Телесуфлер'
const dist = path.join(root, 'dist')
const appDir = path.join(dist, 'Телесуфлер.app')

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })

fs.cpSync(path.join(root, 'node_modules/electron/dist/Electron.app'), appDir, { recursive: true, verbatimSymlinks: true })

const plist = path.join(appDir, 'Contents/Info.plist')
const plistSet = (key, value) =>
  execSync(`plutil -replace "${key}" -string "${value}" "${plist}"`, { stdio: 'ignore' })

plistSet('CFBundleName', 'Телесуфлер')
plistSet('CFBundleDisplayName', 'Телесуфлер')
plistSet('CFBundleIdentifier', 'com.aleksej.telesufler')
plistSet('CFBundleShortVersionString', '0.1.1')
plistSet('CFBundleVersion', '1')

execSync(`codesign --force --deep --sign - "${appDir}"`, { stdio: 'ignore' })

const appRes = path.join(appDir, 'Contents/Resources/app')
fs.mkdirSync(appRes, { recursive: true })
fs.copyFileSync(path.join(root, 'package.json'), path.join(appRes, 'package.json'))
fs.cpSync(path.join(root, 'out'), path.join(appRes, 'out'), { recursive: true })

const npmLs = execSync('npm ls --prod --all --parseable', { cwd: root, encoding: 'utf8' })
const nodeModules = path.join(appRes, 'node_modules')
for (const line of npmLs.split('\n').map((l) => l.trim()).filter(Boolean)) {
  const rel = line.split('/node_modules/')[1]?.replace(/\/package\.json$/, '')
  if (!rel) continue
  const from = path.join(root, 'node_modules', rel)
  const to = path.join(nodeModules, rel)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
}

const mb = execSync(`du -sh "${appDir}"`, { encoding: 'utf8' }).trim().split('\t')[0]
console.log('PACKAGED:', appDir)
console.log('SIZE:', mb)
