// Nhắc giờ học/giờ dạy bằng THÔNG BÁO TRÊN MÁY (local notification) trong app
// iOS/Android. Không cần server, không ghi dữ liệu: mỗi lần app có danh sách ca
// đã xác nhận thì lịch nhắc trên máy được đặt lại cho khớp.
//
// File này chỉ có hàm thuần để kiểm thử; phần gọi plugin nằm ở nativeShell.ts.

export interface ReminderBookingLike {
  id: string
  status?: string
  lessonId?: string | null
  requestedDate?: string
  requestedStart?: string
  requestedEnd?: string
  requestedMinutes?: number
  subjectName?: string
  teacherId?: string
  studentId?: string
}

export interface PlannedClassReminder {
  /** Số nguyên dương ổn định theo booking (plugin bắt buộc id kiểu số). */
  id: number
  bookingId: string
  at: Date
  title: string
  body: string
}

export type ReminderAudience = 'student' | 'teacher'

/** Nhắc trước giờ vào lớp bao nhiêu phút. */
export const CLASS_REMINDER_LEAD_MINUTES = 15
/** Chỉ đặt nhắc trong khoảng này để không vượt giới hạn 64 thông báo chờ của iOS. */
export const CLASS_REMINDER_HORIZON_DAYS = 14
export const CLASS_REMINDER_MAX = 48

// Giờ trong bookingRequests luôn là giờ Việt Nam (UTC+7, không đổi giờ mùa hè),
// kể cả khi gia sư đang ở nước khác — nên quy đổi tuyệt đối theo +07:00.
const VIETNAM_OFFSET = '+07:00'

function toMinutes(value?: string): number | null {
  if (!value || !/^\d{1,2}:\d{2}$/.test(value)) return null
  const [h, m] = value.split(':').map(Number)
  return h * 60 + m
}

function endMinutes(booking: ReminderBookingLike): number | null {
  const explicit = toMinutes(booking.requestedEnd)
  if (explicit !== null) return explicit
  const start = toMinutes(booking.requestedStart)
  const duration = Number(booking.requestedMinutes)
  return start !== null && duration > 0 ? start + duration : null
}

export function vietnamDateTime(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || toMinutes(time) === null) return null
  const [h, m] = time.split(':')
  const parsed = new Date(`${date}T${h.padStart(2, '0')}:${m}:00${VIETNAM_OFFSET}`)
  return Number.isFinite(parsed.getTime()) ? parsed : null
}

/** FNV-1a 31-bit: cùng booking luôn ra cùng id để đặt lại không bị trùng. */
export function reminderIdFor(bookingId: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < bookingId.length; i++) {
    hash ^= bookingId.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 1) || 1
}

/**
 * Các ô 25' liền nhau cùng ngày, cùng người học/dạy chỉ nhắc MỘT lần ở ô đầu.
 * Chỉ ca `confirmed`, chưa thành buổi học, còn ở tương lai và trong
 * {@link CLASS_REMINDER_HORIZON_DAYS} ngày.
 */
export function planClassReminders(
  bookings: ReminderBookingLike[],
  audience: ReminderAudience,
  now: Date = new Date(),
): PlannedClassReminder[] {
  const horizon = now.getTime() + CLASS_REMINDER_HORIZON_DAYS * 86_400_000
  const counterpart = (b: ReminderBookingLike) => (audience === 'student' ? b.teacherId : b.studentId) || ''

  const eligible = bookings
    .filter((b) => b.status === 'confirmed' && !b.lessonId && b.requestedDate && toMinutes(b.requestedStart) !== null)
    .sort((a, b) => (a.requestedDate || '').localeCompare(b.requestedDate || '')
      || (toMinutes(a.requestedStart) || 0) - (toMinutes(b.requestedStart) || 0)
      || a.id.localeCompare(b.id))

  const reminders: PlannedClassReminder[] = []
  let previous: ReminderBookingLike | null = null
  for (const booking of eligible) {
    const continuesPrevious: boolean = previous !== null
      && previous.requestedDate === booking.requestedDate
      && counterpart(previous) === counterpart(booking)
      && (endMinutes(previous) ?? -1) >= (toMinutes(booking.requestedStart) ?? Infinity)
    previous = continuesPrevious && previous ? { ...booking, requestedStart: previous.requestedStart } : booking
    if (continuesPrevious) continue

    const start = vietnamDateTime(booking.requestedDate!, booking.requestedStart!)
    if (!start) continue
    const at = new Date(start.getTime() - CLASS_REMINDER_LEAD_MINUTES * 60_000)
    if (at.getTime() <= now.getTime() || start.getTime() > horizon) continue

    const subject = (booking.subjectName || '').trim()
    const time = booking.requestedStart!.padStart(5, '0')
    reminders.push({
      id: reminderIdFor(booking.id),
      bookingId: booking.id,
      at,
      title: audience === 'student' ? 'Sắp đến giờ học 123English' : 'Sắp đến ca dạy 123English',
      body: `${subject ? `${subject} – ` : ''}bắt đầu lúc ${time} (giờ Việt Nam), còn ${CLASS_REMINDER_LEAD_MINUTES} phút.`,
    })
    if (reminders.length >= CLASS_REMINDER_MAX) break
  }
  return reminders
}
