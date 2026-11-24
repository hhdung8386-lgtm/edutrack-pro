const test = require('node:test')
const assert = require('node:assert/strict')

const { reminderStartRanges, isMissingIndexError, uniqueById } = require('../lib/reminderWindowQuery.js')
const { parseVietnamBookingTime } = require('../lib/onlineClassroom.js')

const MINUTE = 60_000
// Hai loại nhắc học viên (12 giờ, 30 phút) và nhắc gia sư (60 phút) đang chạy thật.
const SPECS = [
  { offsetMs: 12 * 60 * MINUTE, earlyWindowMs: 7 * MINUTE, lateWindowMs: 3 * MINUTE },
  { offsetMs: 30 * MINUTE, earlyWindowMs: 4 * MINUTE, lateWindowMs: 2 * MINUTE },
  { offsetMs: 60 * MINUTE, earlyWindowMs: 8 * MINUTE, lateWindowMs: 8 * MINUTE },
]

function allSlots(dates) {
  const slots = []
  for (const date of dates) {
    for (let minute = 0; minute < 24 * 60; minute += 1) {
      const hh = String(Math.floor(minute / 60)).padStart(2, '0')
      const mm = String(minute % 60).padStart(2, '0')
      slots.push({ requestedDate: date, requestedStart: `${hh}:${mm}` })
    }
  }
  return slots
}

function inRanges(ranges, slot) {
  return ranges.some((range) => range.date === slot.requestedDate
    && slot.requestedStart >= range.from
    && slot.requestedStart <= range.to)
}

test('mọi ca đến hạn nhắc đều nằm trong khoảng truy vấn (cả qua nửa đêm, giây lẻ)', () => {
  const slots = allSlots(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26'])
  // Quét từng 37 giây suốt một ngày giờ VN để gặp cả mốc giây lẻ và nửa đêm.
  const dayStart = Date.parse('2026-11-23T17:00:00Z') // 00:00 24/11 giờ VN
  for (let now = dayStart; now < dayStart + 24 * 60 * MINUTE; now += 37_000) {
    for (const spec of SPECS) {
      const window = { startMs: now + spec.offsetMs - spec.earlyWindowMs, endMs: now + spec.offsetMs + spec.lateWindowMs }
      const ranges = reminderStartRanges([window])
      for (const slot of slots) {
        const startsAt = parseVietnamBookingTime(slot.requestedDate, slot.requestedStart).getTime()
        if (startsAt >= window.startMs && startsAt <= window.endMs) {
          assert.ok(inRanges(ranges, slot), `thiếu ${slot.requestedDate} ${slot.requestedStart} lúc ${new Date(now).toISOString()}`)
        }
      }
    }
  }
})

test('khoảng truy vấn chỉ rộng vài phút, không quét cả ngày', () => {
  const now = Date.parse('2026-11-24T03:03:27Z') // 10:03:27 giờ VN
  const ranges = reminderStartRanges([{ startMs: now + 26 * MINUTE, endMs: now + 32 * MINUTE }])
  assert.deepEqual(ranges, [{ date: '2026-11-24', from: '10:29', to: '10:35' }])
})

test('cửa sổ vắt qua nửa đêm giờ VN tách thành 2 ngày', () => {
  const start = Date.parse('2026-11-24T16:55:00Z') // 23:55 VN
  const ranges = reminderStartRanges([{ startMs: start, endMs: start + 10 * MINUTE }])
  assert.deepEqual(ranges, [
    { date: '2026-11-24', from: '23:55', to: '23:59' },
    { date: '2026-11-25', from: '00:00', to: '00:05' },
  ])
})

test('cửa sổ không hợp lệ bị bỏ qua', () => {
  assert.deepEqual(reminderStartRanges([{ startMs: 10, endMs: 5 }, { startMs: Number.NaN, endMs: 5 }]), [])
})

test('nhận diện lỗi thiếu index để quay về cách đọc cũ', () => {
  assert.equal(isMissingIndexError({ code: 9, message: '9 FAILED_PRECONDITION: The query requires an index.' }), true)
  assert.equal(isMissingIndexError(new Error('The query requires an index. You can create it here')), true)
  assert.equal(isMissingIndexError({ code: 14, message: 'UNAVAILABLE' }), false)
})

test('uniqueById gộp ca trùng', () => {
  assert.deepEqual(uniqueById([{ id: 'a', v: 1 }, { id: 'b' }, { id: 'a', v: 2 }]).map((item) => item.id), ['a', 'b'])
})
