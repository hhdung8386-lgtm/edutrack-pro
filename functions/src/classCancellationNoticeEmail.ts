/**
 * Email báo huỷ lớp khi giáo vụ DUYỆT yêu cầu huỷ lớp của gia sư.
 * Hàm thuần (không đụng Firestore) để test được.
 *
 * - Học viên/phụ huynh: ca nào bị huỷ, kim cương giữ cho ca đã được trả lại, giáo vụ sẽ
 *   liên hệ xếp lịch bù. KHÔNG gửi lý do riêng của gia sư hay ghi chú nội bộ.
 * - Gia sư: yêu cầu đã được duyệt, ca đã gỡ khỏi Lịch dạy, ghi chú giáo vụ, khoản trừ huỷ muộn.
 */
import { reminderTeacherName } from './reminderEmail'
import { teacherOffsetAt, type TeacherScheduleTeacher } from './teacherScheduleEmail'

export type CancellationNoticeBooking = {
  id: string
  studentId?: string
  studentName?: string
  studentCode?: string
  teacherId?: string
  teacherName?: string
  teacherCode?: string
  subjectName?: string
  requestedDate?: string
  requestedStart?: string
  requestedEnd?: string
  requestedMinutes?: number
  teacherCancellationStatus?: string
  teacherCancellationAdminNote?: string
  teacherCancellationPenaltyAmount?: number
  teacherCancellationPenaltyCurrency?: string
}

export type CancellationNoticeStudent = {
  name?: string
  code?: string
  email?: string
}

export type CancellationNoticeRecipientKind = 'student' | 'teacher'

const BRAND_LOGO_URL = 'https://www.123english.edu.vn/brand-logo.png'
const PARENT_PORTAL_URL = 'https://www.123english.edu.vn/parent'
const TEACHER_PORTAL_URL = 'https://www.123english.edu.vn/teacher/schedules'
const VIETNAM_OFFSET_HOURS = 7
const LATE_PENALTY_VND = 50_000
const DAY_LABELS_VI = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const DAY_LABELS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** Email thật (bỏ email đăng nhập nội bộ @edutrackpro.app không có hộp thư). */
export function isCancellationNoticeEmail(value: string | undefined | null): value is string {
  const email = String(value || '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !email.endsWith('@edutrackpro.app')
}

/** Mã chống gửi trùng: mỗi ca + mỗi người nhận chỉ một bản ghi. */
export function cancellationNoticeDeliveryId(bookingId: string, kind: CancellationNoticeRecipientKind): string {
  return `teacher-cancel_${bookingId.replace(/[^A-Za-z0-9_-]/g, '-')}_${kind}`.slice(0, 400)
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;',
  }[character] ?? character))
}

function timeToMinutes(value?: string): number | null {
  if (!value || !/^\d{1,2}:\d{2}$/.test(value)) return null
  const [hour, minute] = value.split(':').map(Number)
  if (hour < 0 || hour > 25 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

function minutesToTime(value: number): string {
  const normalized = ((value % 1440) + 1440) % 1440
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`
}

function validDate(dateISO?: string): dateISO is string {
  return Boolean(dateISO && /^\d{4}-\d{2}-\d{2}$/.test(dateISO))
}

function weekdayIndex(dateISO: string): number {
  const [year, month, day] = dateISO.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

function formatDate(dateISO?: string): string {
  if (!validDate(dateISO)) return 'Chưa rõ ngày'
  const [year, month, day] = dateISO.split('-')
  return `${day}/${month}/${year}`
}

function endTime(booking: CancellationNoticeBooking): string {
  if (timeToMinutes(booking.requestedEnd) !== null) return booking.requestedEnd!
  const start = timeToMinutes(booking.requestedStart)
  const duration = Number(booking.requestedMinutes)
  return start !== null && Number.isFinite(duration) && duration > 0 ? minutesToTime(start + duration) : ''
}

function slotTime(booking: CancellationNoticeBooking): string {
  const start = booking.requestedStart?.trim() || ''
  const end = endTime(booking)
  return start && end ? `${start}–${end}` : start || 'Chưa rõ giờ'
}

/** "Thứ 3, 02/12/2026 · 19:00–19:25" (giờ Việt Nam). */
export function cancellationSlotLabel(booking: CancellationNoticeBooking): string {
  const day = validDate(booking.requestedDate) ? `${DAY_LABELS_VI[weekdayIndex(booking.requestedDate)]}, ` : ''
  return `${day}${formatDate(booking.requestedDate)} · ${slotTime(booking)}`
}

function vietnamInstant(dateISO: string, time?: string): Date {
  const minutes = timeToMinutes(time) ?? 0
  const [year, month, day] = dateISO.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, 0, minutes) - VIETNAM_OFFSET_HOURS * 3_600_000)
}

/** Giờ địa phương của gia sư ở nước ngoài, '' nếu gia sư ở múi giờ Việt Nam. */
export function teacherLocalSlot(booking: CancellationNoticeBooking, teacher: TeacherScheduleTeacher): string {
  if (!validDate(booking.requestedDate)) return ''
  const start = timeToMinutes(booking.requestedStart)
  if (start === null) return ''
  const offset = teacherOffsetAt(teacher, vietnamInstant(booking.requestedDate, booking.requestedStart))
  if (offset === VIETNAM_OFFSET_HOURS) return ''
  const shift = Math.round((offset - VIETNAM_OFFSET_HOURS) * 60)
  const startUtcMs = vietnamInstant(booking.requestedDate, booking.requestedStart).getTime()
  const local = new Date(startUtcMs + offset * 3_600_000)
  const localDate = local.toISOString().slice(0, 10)
  const end = timeToMinutes(endTime(booking))
  const range = end === null ? minutesToTime(start + shift) : `${minutesToTime(start + shift)}–${minutesToTime(end + shift)}`
  return `${DAY_LABELS_EN[weekdayIndex(localDate)]} ${formatDate(localDate)} · ${range}`
}

export function hasLateCancellationPenalty(booking: CancellationNoticeBooking): boolean {
  return Number(booking.teacherCancellationPenaltyAmount) === LATE_PENALTY_VND
    && booking.teacherCancellationPenaltyCurrency === 'VND'
}

function layout(subject: string, badge: string, inner: string, footer: string): string {
  return `<!doctype html>
<html lang="vi">
  <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
  <body style="margin:0;padding:0;background:#f4f8fb;font-family:Arial,Helvetica,sans-serif;color:#14213d">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f4f8fb">
      <tr><td align="center" style="padding:28px 12px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:620px;background:#ffffff;border:1px solid #dce8ef;border-radius:18px;overflow:hidden">
          <tr><td align="center" style="padding:22px 24px 18px;background:#fff315;border-bottom:5px solid #1caee4"><img src="${BRAND_LOGO_URL}" width="220" alt="123English" style="display:block;width:100%;max-width:220px;height:auto;border:0"></td></tr>
          <tr><td style="padding:26px 28px 12px">
            <div style="display:inline-block;padding:7px 11px;border-radius:999px;background:#fdecec;color:#b42318;font-size:12px;font-weight:700;letter-spacing:.5px">${escapeHtml(badge)}</div>
            ${inner}
            <p style="margin:0 0 20px;color:#26384a;font-size:14px;line-height:1.65">Trân trọng,<br><strong>123English</strong><br><em>Bộ phận Học vụ</em></p>
          </td></tr>
          <tr><td align="center" style="padding:18px 24px;background:#14213d;color:#cbd8e4;font-size:12px;line-height:1.6">${escapeHtml(footer)}<br><a href="https://www.123english.edu.vn" style="color:#62cdf1;text-decoration:none">www.123english.edu.vn</a></td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`
}

function detailRows(rows: Array<[string, string]>): string {
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;margin:18px 0;border:1px solid #dce8ef;border-radius:12px;background:#ffffff">${rows.map(([label, value], index) => `<tr>
        <td style="padding:11px 14px;border-top:${index === 0 ? '0' : '1px solid #e4edf3'};color:#637689;font-size:13px;white-space:nowrap;vertical-align:top">${escapeHtml(label)}</td>
        <td style="padding:11px 14px;border-top:${index === 0 ? '0' : '1px solid #e4edf3'};color:#14213d;font-size:14px;font-weight:700;line-height:1.5">${escapeHtml(value)}</td>
      </tr>`).join('')}</table>`
}

export function buildStudentCancellationNoticeEmail(
  booking: CancellationNoticeBooking,
  student: CancellationNoticeStudent,
) {
  const studentLabel = student.name?.trim() || booking.studentName?.trim() || student.code?.trim() || booking.studentCode?.trim() || 'học viên'
  const studentCode = student.code?.trim() || booking.studentCode?.trim() || ''
  const teacherLabel = reminderTeacherName(booking) || 'gia sư'
  const subjectName = booking.subjectName?.trim() || 'Đang cập nhật'
  const slot = cancellationSlotLabel(booking)
  const subject = `[123English] Thông báo huỷ buổi học ${formatDate(booking.requestedDate)} ${booking.requestedStart || ''}`.trim()

  const text = `Kính gửi Phụ huynh và học viên ${studentLabel}${studentCode ? ` (${studentCode})` : ''},

123English xin thông báo buổi học dưới đây đã được HUỶ do gia sư có việc đột xuất không thể dạy:

- Thời gian (giờ Việt Nam): ${slot}
- Môn học: ${subjectName}
- Gia sư: ${teacherLabel}

Kim cương đang giữ cho buổi này đã được hoàn lại đầy đủ, học viên KHÔNG bị trừ buổi.
Bộ phận Học vụ sẽ liên hệ để sắp xếp lịch học bù trong thời gian sớm nhất.

Xem lịch học: ${PARENT_PORTAL_URL}

123English thành thật xin lỗi vì sự bất tiện này.

Trân trọng,
123English – Bộ phận Học vụ`

  const inner = `<h1 style="margin:16px 0 8px;font-size:22px;line-height:1.3;color:#14213d">Buổi học đã được huỷ</h1>
            <p style="margin:0 0 6px;color:#26384a;font-size:15px;line-height:1.7">Kính gửi Phụ huynh và học viên <strong>${escapeHtml(studentLabel)}</strong>${studentCode ? ` (<span style="font-family:Consolas,monospace">${escapeHtml(studentCode)}</span>)` : ''},</p>
            <p style="margin:0;color:#26384a;font-size:14px;line-height:1.7">123English xin thông báo buổi học dưới đây đã được <strong>huỷ</strong> do gia sư có việc đột xuất không thể dạy.</p>
            ${detailRows([['Thời gian (giờ VN)', slot], ['Môn học', subjectName], ['Gia sư', teacherLabel]])}
            <div style="margin:0 0 16px;padding:13px 15px;border-radius:12px;background:#ecfdf3;border:1px solid #abefc6;color:#05603a;font-size:14px;line-height:1.65">Kim cương đang giữ cho buổi này đã được <strong>hoàn lại đầy đủ</strong>, học viên <strong>không bị trừ buổi</strong>.</div>
            <p style="margin:0 0 18px;color:#26384a;font-size:14px;line-height:1.7">Bộ phận Học vụ sẽ liên hệ để sắp xếp <strong>lịch học bù</strong> trong thời gian sớm nhất. 123English thành thật xin lỗi vì sự bất tiện này.</p>
            <div style="margin:0 0 22px"><a href="${PARENT_PORTAL_URL}" style="display:inline-block;padding:13px 20px;border-radius:10px;background:#1caee4;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none">Xem lịch học</a></div>`

  return { subject, text, html: layout(subject, 'THÔNG BÁO HUỶ BUỔI HỌC', inner, 'Email thông báo tự động từ 123English') }
}

export function buildTeacherCancellationNoticeEmail(
  booking: CancellationNoticeBooking,
  teacher: TeacherScheduleTeacher,
) {
  const teacherLabel = teacher.code?.trim() || teacher.name?.trim() || booking.teacherCode?.trim() || 'Teacher'
  const studentCode = booking.studentCode?.trim() || '—'
  const subjectName = booking.subjectName?.trim() || '—'
  const slot = cancellationSlotLabel(booking)
  const local = teacherLocalSlot(booking, teacher)
  const note = booking.teacherCancellationAdminNote?.trim() || ''
  const penalty = hasLateCancellationPenalty(booking)
  const subject = `[123English] Đã duyệt huỷ lớp · Cancellation approved ${formatDate(booking.requestedDate)} ${booking.requestedStart || ''}`.trim()

  const rows: Array<[string, string]> = [
    ['Giờ Việt Nam · Vietnam time', slot],
    ...(local ? [['Giờ của bạn · Your time', local] as [string, string]] : []),
    ['Học viên · Student', studentCode],
    ['Môn · Subject', subjectName],
  ]
  const penaltyVi = 'Do huỷ khi còn dưới 1 giờ, khoản trừ 50.000đ đã được ghi vào bảng lương tháng diễn ra ca học.'
  const penaltyEn = 'Because this was cancelled less than 1 hour before class, a 50,000 VND deduction was added to your payroll for that month.'

  const text = `Xin chào ${teacherLabel},

Yêu cầu huỷ lớp của bạn đã được Giáo vụ DUYỆT. Ca học đã được gỡ khỏi Lịch dạy, bạn không cần vào lớp.
Your class cancellation request has been APPROVED. The class was removed from your schedule — you do not need to join.

${rows.map(([label, value]) => `- ${label}: ${value}`).join('\n')}
${note ? `\nGhi chú giáo vụ · Note: ${note}\n` : ''}${penalty ? `\n${penaltyVi}\n${penaltyEn}\n` : ''}
Xem Lịch dạy · Open schedule: ${TEACHER_PORTAL_URL}

Trân trọng,
123English – Bộ phận Học vụ`

  const inner = `<h1 style="margin:16px 0 8px;font-size:22px;line-height:1.3;color:#14213d">Đã duyệt huỷ lớp · Cancellation approved</h1>
            <p style="margin:0 0 6px;color:#26384a;font-size:15px;line-height:1.7">Xin chào <strong>${escapeHtml(teacherLabel)}</strong>,</p>
            <p style="margin:0;color:#26384a;font-size:14px;line-height:1.7">Yêu cầu huỷ lớp của bạn đã được Giáo vụ <strong>duyệt</strong>. Ca học đã được gỡ khỏi Lịch dạy, bạn không cần vào lớp.<br><span style="color:#637689">Your cancellation request has been approved. The class was removed from your schedule — you do not need to join.</span></p>
            ${detailRows(rows)}
            ${note ? `<div style="margin:0 0 16px;padding:13px 15px;border-radius:12px;background:#eef4ff;border:1px solid #c7d7fe;color:#3538cd;font-size:14px;line-height:1.65"><strong>Ghi chú giáo vụ · Note:</strong> ${escapeHtml(note)}</div>` : ''}
            ${penalty ? `<div style="margin:0 0 16px;padding:13px 15px;border-radius:12px;background:#fef3f2;border:1px solid #fecdca;color:#b42318;font-size:14px;line-height:1.65">${escapeHtml(penaltyVi)}<br><span style="color:#912018">${escapeHtml(penaltyEn)}</span></div>` : ''}
            <div style="margin:0 0 22px"><a href="${TEACHER_PORTAL_URL}" style="display:inline-block;padding:13px 20px;border-radius:10px;background:#1caee4;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none">Mở Lịch dạy · Open schedule</a></div>`

  return { subject, text, html: layout(subject, 'HUỶ LỚP ĐÃ DUYỆT · GIA SƯ', inner, 'Email thông báo tự động từ 123English') }
}
