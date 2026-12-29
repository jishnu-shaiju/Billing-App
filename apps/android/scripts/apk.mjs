// Builds a debug APK: the screens (Vite), then the Android project (Capacitor + Gradle).
//   npm run apk
// Needs JAVA_HOME (Java 17) and ANDROID_HOME (platform 34, build-tools 34).
// A debug APK is signed with a throw-away key and is for trying on a phone only.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const run = (command, args, cwd = root) => {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
for (const name of ['JAVA_HOME', 'ANDROID_HOME']) {
  if (!process.env[name]) {
    console.error(`${name} is not set.`)
    process.exit(1)
  }
}
run('npx', ['vite', 'build'])
run('npx', ['cap', 'sync', 'android'])
run('./gradlew', ['assembleDebug', ...process.argv.slice(2)], path.join(root, 'android'))
const apk = path.join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
console.log(fs.existsSync(apk) ? `\nBuilt: ${apk} (${(fs.statSync(apk).size / 1048576).toFixed(1)} MB)` : '\nThe build finished but the APK was not found.')
