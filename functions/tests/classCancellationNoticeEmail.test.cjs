const test = require('node:test')
const assert = require('node:assert/strict')
const {
  buildStudentCancellationNoticeEmail,
  buildTeacherCancellationNoticeEmail,
  cancellationNoticeDeliveryId,
  cancellationSlotLabel,
  isCancellationNoticeEmail,
  teacherLocalSlot,
} = require('../lib/classCancellationNoticeEmail.js')

const booking = {
  id: 'bk1',
  studentId: 's1',
  studentName: 'Bé An',
  studentCode: 'HS001',
  teacherId: 't1',
  teacherName: 'Nguyễn Văn A',
  teacherCode: 'Tina',
  subjectName: 'IELTS',
  requestedDate: '2026-12-01',
  requestedStart: '19:00',
  requestedEnd: '19:25',
  requestedMinutes: 25,
  teacherCancellationStatus: 'approved',
  teacherCancellationReason: 'Lý do riêng tư của gia sư',
  teacherCancellationAdminNote: 'Đã xếp GV khác',
}

test('chỉ nhận email thật', () => {
  assert.equal(isCancellationNoticeEmail('ph@gmail.com'), true)
  assert.equal(isCancellationNoticeEmail('x@edutrackpro.app'), false)
  assert.equal(isCancellationNoticeEmail(''), false)
  assert.equal(isCancellationNoticeEmail(undefined), false)
})

test('mã chống trùng theo ca + người nhận', () => {
  assert.equal(cancellationNoticeDeliveryId('bk1', 'student'), 'teacher-cancel_bk1_student')
  assert.notEqual(cancellationNoticeDeliveryId('bk1', 'student'), cancellationNoticeDeliveryId('bk1', 'teacher'))
})

test('nhãn ca có thứ, ngày, giờ VN', () => {
  assert.equal(cancellationSlotLabel(booking), 'Thứ 3, 01/12/2026 · 19:00–19:25')
  assert.equal(cancellationSlotLabel({ ...booking, requestedEnd: '' }), 'Thứ 3, 01/12/2026 · 19:00–19:25')
})

test('mail học viên: có ca/môn/gia sư, hoàn kim cương; KHÔNG lộ lý do và ghi chú nội bộ', () => {
  const mail = buildStudentCancellationNoticeEmail(booking, { name: 'Bé An', code: 'HS001', email: 'ph@gmail.com' })
  assert.match(mail.subject, /huỷ buổi học 01\/12\/2026 19:00/)
  for (const part of [mail.text, mail.html]) {
    assert.match(part, /Bé An/)
    assert.match(part, /IELTS/)
    assert.match(part, /Tina/)
    assert.match(part, /hoàn lại/)
    assert.doesNotMatch(part, /Lý do riêng tư/)
    assert.doesNotMatch(part, /Đã xếp GV khác/)
  }
})

test('mail học viên escape HTML', () => {
  const mail = buildStudentCancellationNoticeEmail({ ...booking, subjectName: '<script>x</script>' }, {})
  assert.doesNotMatch(mail.html, /<script>x/)
  assert.match(mail.html, /&lt;script&gt;/)
})

test('mail gia sư: ghi chú giáo vụ, không phạt khi không huỷ muộn', () => {
  const mail = buildTeacherCancellationNoticeEmail(booking, { code: 'Tina', country: 'VN', timezoneOffset: 7 })
  assert.match(mail.text, /Đã xếp GV khác/)
  assert.match(mail.text, /HS001/)
  assert.doesNotMatch(mail.text, /50\.000đ/)
  assert.doesNotMatch(mail.text, /Your time/)
})

test('mail gia sư: báo khoản trừ huỷ muộn và giờ địa phương', () => {
  const late = { ...booking, teacherCancellationPenaltyAmount: 50000, teacherCancellationPenaltyCurrency: 'VND' }
  const mail = buildTeacherCancellationNoticeEmail(late, { code: 'Mike', country: 'PH', timezoneOffset: 8 })
  assert.match(mail.text, /50\.000đ/)
  assert.match(mail.text, /Your time: Tuesday 01\/12\/2026 · 20:00–20:25/)
})

test('giờ địa phương sang ngày khác', () => {
  // 07:00 VN thứ 3 = 19:00 thứ 2 tại New York (EST, -5)
  const slot = teacherLocalSlot({ ...booking, requestedStart: '07:00', requestedEnd: '07:25' }, { country: 'US', timezoneOffset: -5 })
  assert.equal(slot, 'Monday 30/11/2026 · 19:00–19:25')
})
