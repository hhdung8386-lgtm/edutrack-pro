import assert from 'node:assert/strict'
import test from 'node:test'
import { watchVideoService, type VideoServiceProbe } from '../src/features/freetalk/videoService.ts'

async function run(results: VideoServiceProbe[]) {
  const reports: boolean[] = []
  const waits: number[] = []
  let next: (() => void) | null = null
  const queue = [...results]
  const stop = watchVideoService((down) => reports.push(down), {
    probe: async () => queue.shift() ?? 'up',
    setTimer: (callback, ms) => { waits.push(ms); next = callback; return waits.length },
    clearTimer: () => { next = null },
  })
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  await settle()
  for (let index = 1; index < results.length; index += 1) {
    (next as (() => void) | null)?.()
    await settle()
  }
  return { reports, waits, stop, pending: () => next !== null }
}

test('dịch vụ bình thường thì không báo và 10 phút mới kiểm tra lại', async () => {
  const { reports, waits } = await run(['up', 'up'])
  assert.deepEqual(reports, [])
  assert.deepEqual(waits, [600_000, 600_000])
})

test('lỗi một lần không báo; lỗi hai lần liên tiếp mới báo', async () => {
  assert.deepEqual((await run(['down', 'up', 'down'])).reports, [])
  const outage = await run(['down', 'down', 'down'])
  assert.deepEqual(outage.reports, [true])
  assert.deepEqual(outage.waits, [3_000, 60_000, 60_000])
})

test('dịch vụ chạy lại thì thông báo tự mất', async () => {
  assert.deepEqual((await run(['down', 'down', 'up'])).reports, [true, false])
})

test('máy mất mạng hoặc quá chậm không bị coi là dịch vụ sập', async () => {
  assert.deepEqual((await run(['unknown', 'unknown', 'unknown'])).reports, [])
  assert.deepEqual((await run(['down', 'down', 'unknown'])).reports, [true])
})

test('rời trang thì ngừng kiểm tra', async () => {
  const watcher = await run(['up'])
  watcher.stop()
  assert.equal(watcher.pending(), false)
})
