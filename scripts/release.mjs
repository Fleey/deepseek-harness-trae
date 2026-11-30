#!/usr/bin/env node
/**
 * Cut a release: bump the version, rebuild, test, commit, push.
 *
 *   npm run release -- patch|minor|major|<x.y.z> [-m "这一版改了什么"] [--no-push]
 *
 * The push is what publishes: `.github/workflows/release.yml` sees the new
 * version on main, publishes it to npm and opens the GitHub release with the
 * tgz attached. The `-m` text becomes the release commit's body, which that
 * workflow uses as the release notes.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const usage = 'npm run release -- patch|minor|major|<x.y.z> [-m "说明"] [--no-push]'
const args = process.argv.slice(2)
let bump
let notes = ''
let push = true
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '-m' || arg === '--message') notes = args[++i] ?? ''
  else if (arg === '--no-push') push = false
  else if (!bump) bump = arg
  else fail(`多余的参数：${arg}\n用法：${usage}`)
}
if (!bump) fail(`用法：${usage}`)

function fail(message) {
  console.error(message)
  process.exit(1)
}
function run(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, { encoding: 'utf8', stdio: opts.quiet ? 'pipe' : 'inherit', ...opts })
}
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim()

// Only from a clean, up-to-date main: the workflow publishes what main holds.
if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('请在 main 分支上发版')
if (git('status', '--porcelain')) fail('工作区有未提交的改动，先提交或暂存')
run('git', ['fetch', '--quiet', 'origin', 'main'])
if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') fail('本地 main 落后于 origin/main，先 git pull')

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const current = pkg.version
const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(current)
if (!m) fail(`package.json 里的版本号不是 x.y.z：${current}`)
const [major, minor, patch] = m.slice(1).map(Number)
const next = bump === 'major' ? `${major + 1}.0.0`
  : bump === 'minor' ? `${major}.${minor + 1}.0`
  : bump === 'patch' ? `${major}.${minor}.${patch + 1}`
  : bump
if (!/^\d+\.\d+\.\d+$/.test(next)) fail(`不认识的版本：${bump}\n用法：${usage}`)
const order = (v) => v.split('.').map(Number).reduce((acc, n) => acc * 100_000 + n, 0)
if (order(next) <= order(current)) fail(`新版本 ${next} 必须大于当前的 ${current}`)

// package.json, by text so its formatting stays as it is.
writeFileSync('package.json', readFileSync('package.json', 'utf8').replace(
  /("version":\s*")[^"]+(")/, `$1${next}$2`,
))
// The README's tgz install notes name the file the release attaches.
writeFileSync('README.md', readFileSync('README.md', 'utf8').replace(
  /dsh-trae2api-\d+\.\d+\.\d+\.tgz/g, `dsh-trae2api-${next}.tgz`,
))
console.log(`版本 ${current} → ${next}`)

try {
  // lib/ is committed (it is what the package ships), so rebuild before committing.
  run('npm', ['run', 'typecheck'])
  run('npm', ['run', 'build'])
  run('npm', ['run', 'build:test'])
  run('npm', ['test'])
} catch {
  run('git', ['checkout', '--', 'package.json', 'README.md', 'lib'])
  fail('检查没通过，改动已撤回')
}

run('git', ['add', 'package.json', 'README.md', 'lib'])
run('git', ['commit', '-q', '-m', `chore: release ${next}`, ...notes ? ['-m', notes] : []])
console.log(`已提交 chore: release ${next}`)

if (push) {
  run('git', ['push', 'origin', 'main'])
  console.log('已推送；GitHub Actions 会发布到 npm 并创建 Release：')
  console.log('  https://github.com/Fleey/deepseek-harness-trae/actions/workflows/release.yml')
} else {
  console.log('没有推送（--no-push）；git push origin main 之后才会发布')
}
