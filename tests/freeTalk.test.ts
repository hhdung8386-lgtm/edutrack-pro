import assert from 'node:assert/strict'
import test from 'node:test'
import { callPollMs, formatCountdown, ringSecondsLeft, secondsLeft, tutorPresence } from '../src/features/freetalk/freeTalkLogic.ts'

const now = Date.parse('2026-12-26T13:00:00.000Z')
const online = { state: 'online', busyMinutes: null, source: 'desk' } as const

test('pop-up đếm tối đa 30 giây và về 0 khi hết giờ', () => {
  assert.equal(ringSecondsLeft({ expiresAt: '2026-12-26T13:00:35.000Z' }, 0, now), 30)
  assert.equal(ringSecondsLeft({ expiresAt: '2026-12-26T13:00:12.000Z' }, 0, now), 12)
  assert.equal(ringSecondsLeft({ expiresAt: '2026-12-26T12:59:59.000Z' }, 0, now), 0)
  assert.equal(ringSecondsLeft({ expiresAt: null }, 0, now), 0)
})

test('máy gia sư lệch giờ vẫn đếm đúng theo giờ máy chủ', () => {
  // Máy chậm 10 phút so với máy chủ.
  assert.equal(secondsLeft('2026-12-26T13:25:00.000Z', 10 * 60_000, now - 10 * 60_000), 25 * 60)
  assert.equal(formatCountdown(25 * 60 - 4), '24:56')
})

test('offline thì không hỏi máy chủ, đang đổ chuông thì hỏi dày nhất', () => {
  assert.equal(callPollMs({ presence: { ...online, state: 'offline' }, inCall: false, ringing: false }), null)
  assert.equal(callPollMs({ presence: online, inCall: false, ringing: false }), 5_000)
  assert.equal(callPollMs({ presence: { ...online, source: 'schedule' }, inCall: false, ringing: false }), 9_000)
  assert.ok(callPollMs({ presence: online, inCall: false, ringing: true })! < 5_000)
  assert.ok(callPollMs({ presence: { ...online, state: 'busy' }, inCall: true, ringing: false })! > 5_000)
})

test('sắp tới giờ rảnh đăng ký vẫn là offline đối với gia sư', () => {
  assert.equal(tutorPresence({ state: 'busy', busyMinutes: 7, source: 'schedule' }).state, 'offline')
  assert.equal(tutorPresence({ state: 'busy', busyMinutes: 7, source: 'desk' }).state, 'busy')
  assert.deepEqual(tutorPresence(online), online)
})
