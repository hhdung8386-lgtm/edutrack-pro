import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildLowSessionMessage,
  getLowSessionNoticeState,
  normalizeVietnamPhone,
  remainingSessionsFromMinutes,
  zaloChatUrl,
} from '../src/lib/lowSessionNotice.ts'

test('sessions use the 25-minute unit shown on the student portal, rounded down', () => {
  assert.equal(remainingSessionsFromMinutes(150), 6)
  assert.equal(remainingSessionsFromMinutes(149), 5)
  assert.equal(remainingSessionsFromMinutes(24), 0)
  assert.equal(remainingSessionsFromMinutes(-50), 0)
  assert.equal(remainingSessionsFromMinutes(Number.NaN), 0)
})

test('Vietnamese phone numbers normalise to a 10-digit local number for Zalo', () => {
  assert.equal(normalizeVietnamPhone('0912 345 678'), '0912345678')
  assert.equal(normalizeVietnamPhone('0912.345.678'), '0912345678')
  assert.equal(normalizeVietnamPhone('+84 912 345 678'), '0912345678')
  assert.equal(normalizeVietnamPhone('84912345678'), '0912345678')
  assert.equal(normalizeVietnamPhone('0912345678 / 0983000111'), '0912345678')
  assert.equal(normalizeVietnamPhone('0912345678 hoặc 0983000111'), '0912345678')
  assert.equal(normalizeVietnamPhone('12345'), null)
  assert.equal(normalizeVietnamPhone(''), null)
  assert.equal(normalizeVietnamPhone(undefined), null)
  assert.equal(normalizeVietnamPhone('+1 415 555 0100'), null)
  assert.equal(zaloChatUrl('+84 912 345 678'), 'https://zalo.me/0912345678')
  assert.equal(zaloChatUrl('abc'), null)
})

const now = new Date('2026-12-07T10:00:00+07:00')
const notice = (days: number, sessions: number, level: 'low' | 'out' = 'low') => ({
  lastNotifiedAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
  remainingSessionsAtNotice: sessions,
  remainingMinutesAtNotice: sessions * 25,
  level,
  channel: 'zalo',
})

test('no or malformed record means never notified', () => {
  assert.equal(getLowSessionNoticeState(undefined, { remainingSessions: 4, level: 'low' }, now).state, 'never')
  assert.equal(getLowSessionNoticeState({ lastNotifiedAt: 'x' }, { remainingSessions: 4, level: 'low' }, now).state, 'never')
})

test('recent notice with no top-up stays notified', () => {
  assert.equal(getLowSessionNoticeState(notice(2, 5), { remainingSessions: 4, level: 'low' }, now).state, 'notified')
  assert.equal(getLowSessionNoticeState(notice(2, 5), { remainingSessions: 5, level: 'low' }, now).state, 'notified')
})

test('a top-up since the notice starts a new cycle', () => {
  assert.equal(getLowSessionNoticeState(notice(1, 3), { remainingSessions: 6, level: 'low' }, now).state, 'never')
})

test('old notice, or dropping from low to out, asks to notify again', () => {
  assert.equal(getLowSessionNoticeState(notice(7, 5), { remainingSessions: 4, level: 'low' }, now).state, 'due_again')
  assert.equal(getLowSessionNoticeState(notice(1, 2), { remainingSessions: 0, level: 'out' }, now).state, 'due_again')
  assert.equal(getLowSessionNoticeState(notice(1, 0, 'out'), { remainingSessions: 0, level: 'out' }, now).state, 'notified')
})

test('low message states sessions, minutes and portal login code', () => {
  const message = buildLowSessionMessage({
    studentName: ' Nguyễn An ', studentCode: 'HSABC123', remainingSessions: 4, remainingMinutes: 110, level: 'low',
  })
  assert.match(message, /^\[THÔNG BÁO SỐ BUỔI HỌC\]/)
  assert.match(message, /Nguyễn An - HSABC123/)
  assert.match(message, /chỉ còn 4 buổi \(buổi 25 phút, tương đương 110 phút\)/)
  assert.match(message, /https:\/\/123english\.edu\.vn\/login/)
  assert.match(message, /mã học viên HSABC123/)
})

test('out message does not print a misleading zero count', () => {
  const message = buildLowSessionMessage({ studentName: 'An', remainingSessions: 0, remainingMinutes: 0, level: 'out' })
  assert.match(message, /ĐÃ HẾT buổi/)
  assert.doesNotMatch(message, /còn 0 buổi/)
  assert.doesNotMatch(message, /mã học viên/)
})
