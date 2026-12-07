import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CLASS_REMINDER_LEAD_MINUTES,
  planClassReminders,
  reminderIdFor,
  vietnamDateTime,
} from '../src/lib/nativeClassReminders.ts'

const now = new Date('2026-12-07T10:00:00+07:00')
const booking = (id: string, date: string, start: string, end: string, extra: Record<string, unknown> = {}) => ({
  id, status: 'confirmed', requestedDate: date, requestedStart: start, requestedEnd: end,
  teacherId: 'T1', studentId: 'S1', subjectName: 'Tiếng Anh giao tiếp', ...extra,
})

test('booking times are Vietnam time regardless of the device time zone', () => {
  assert.equal(vietnamDateTime('2026-12-07', '19:00')?.toISOString(), '2026-12-07T12:00:00.000Z')
  assert.equal(vietnamDateTime('2026-12-07', '7:05')?.toISOString(), '2026-12-07T00:05:00.000Z')
  assert.equal(vietnamDateTime('07/12/2026', '19:00'), null)
})

test('reminder ids are stable positive 31-bit integers', () => {
  const id = reminderIdFor('abc123')
  assert.equal(id, reminderIdFor('abc123'))
  assert.notEqual(id, reminderIdFor('abc124'))
  assert.ok(id > 0 && id < 2 ** 31)
})

test('only future confirmed classes without a lesson get one reminder before start', () => {
  const plans = planClassReminders([
    booking('past', '2026-12-07', '09:00', '09:25'),
    booking('soon', '2026-12-07', '10:10', '10:35'), // nhắc lúc 09:55 -> đã qua
    booking('ok', '2026-12-07', '19:00', '19:25'),
    booking('pending', '2026-12-07', '20:00', '20:25', { status: 'pending' }),
    booking('done', '2026-12-07', '21:00', '21:25', { lessonId: 'L1' }),
    booking('far', '2026-12-30', '19:00', '19:25'),
  ], 'student', now)
  assert.deepEqual(plans.map((p) => p.bookingId), ['ok'])
  assert.equal(plans[0].at.toISOString(), new Date(Date.parse('2026-12-07T19:00:00+07:00') - CLASS_REMINDER_LEAD_MINUTES * 60_000).toISOString())
  assert.match(plans[0].body, /Tiếng Anh giao tiếp – bắt đầu lúc 19:00/)
})

test('back-to-back slots with the same tutor are one reminder; a new tutor gets its own', () => {
  const plans = planClassReminders([
    booking('a', '2026-12-08', '19:00', '19:25'),
    booking('b', '2026-12-08', '19:25', '19:50'),
    booking('c', '2026-12-08', '19:50', '20:15'),
    booking('d', '2026-12-08', '20:15', '20:40', { teacherId: 'T2' }),
    booking('e', '2026-12-08', '21:30', '21:55', { teacherId: 'T2' }),
  ], 'student', now)
  assert.deepEqual(plans.map((p) => p.bookingId), ['a', 'd', 'e'])
})

test('teacher reminders split by student', () => {
  const plans = planClassReminders([
    booking('a', '2026-12-08', '19:00', '19:25', { studentId: 'S1' }),
    booking('b', '2026-12-08', '19:25', '19:50', { studentId: 'S2' }),
  ], 'teacher', now)
  assert.deepEqual(plans.map((p) => p.bookingId), ['a', 'b'])
  assert.match(plans[0].title, /ca dạy/)
})
