/**
 * Keeps N CPU cores busy while a command runs, to find tests that only pass on a quiet machine.
 *
 *   node scripts/cpu-load.mjs <busy-threads> -- <command> [args...]
 *
 * Example (a machine with 12 cores, all of them kept busy while one browser test file runs):
 *   node scripts/cpu-load.mjs 12 -- pnpm exec vitest run --project browser --browser.name=webkit test/browser/code.test.ts
 *
 * Each thread spins in a tight loop, so the browser, the test runner and the test's own timers have to share
 * the cores with it, like on a busy laptop or a small CI runner. The exit code is the command's own.
 * A test that fails here but passes on a quiet machine measures the machine, not the library.
 */
import { spawn } from 'node:child_process'
import { Worker, isMainThread } from 'node:worker_threads'
import { fileURLToPath } from 'node:url'

if (!isMainThread) {
  for (;;) Math.sqrt(Math.random()) // never returns; the main thread ends the process
} else {
  const args = process.argv.slice(2)
  const split = args.indexOf('--')
  const threads = Number(args[0])
  if (split < 1 || !Number.isInteger(threads) || threads < 0 || split === args.length - 1) {
    console.error('usage: node scripts/cpu-load.mjs <busy-threads> -- <command> [args...]')
    process.exit(2)
  }
  const [cmd, ...cmdArgs] = args.slice(split + 1)
  const self = fileURLToPath(import.meta.url)
  const workers = Array.from({ length: threads }, () => new Worker(self))
  const child = spawn(cmd, cmdArgs, { stdio: 'inherit' })
  const stop = (signal) => child.kill(signal)
  process.on('SIGINT', () => stop('SIGINT'))
  process.on('SIGTERM', () => stop('SIGTERM'))
  child.on('exit', (code, signal) => {
    for (const w of workers) void w.terminate()
    process.exit(code ?? (signal ? 1 : 0))
  })
}
