// Báo phụ huynh/học viên khi quỹ buổi học SẮP HẾT hoặc ĐÃ HẾT, gửi qua Zalo.
//
// Ngưỡng và cách quy đổi dùng CHUNG với trang Học viên (tab "Hết buổi") và
// trang Duyệt buổi: số buổi = phút còn lại trong gói (đã gồm buổi đã đặt lịch)
// chia 25, làm tròn xuống — đúng đơn vị "buổi 25 phút" phụ huynh thấy ở cổng HV.
//
// File này chỉ có hàm thuần (không đọc/ghi Firestore) để kiểm thử độc lập.

export const LOW_SESSION_UNIT_MINUTES = 25

/** Sau bao nhiêu ngày thì một lần báo cũ được coi là cần nhắc lại. */
export const LOW_SESSION_RENOTIFY_DAYS = 7

export type LowSessionLevel = 'out' | 'low'

/** Ghi trên hồ sơ học viên (`students.lowSessionNotice`) mỗi khi giáo vụ báo. */
export interface LowSessionNoticeRecord {
  /** ISO time lúc giáo vụ bấm "Đã gửi". */
  lastNotifiedAt: string
  /** Số buổi (25') còn lại tại thời điểm báo — dùng để biết đã nạp thêm chưa. */
  remainingSessionsAtNotice: number
  remainingMinutesAtNotice: number
  level: LowSessionLevel
  channel: 'zalo'
  notifiedByUid?: string
  notifiedByName?: string
  /** Tổng số lần đã báo (cộng dồn qua các đợt). */
  count?: number
}

/**
 * - `never`: chưa báo lần nào trong đợt sắp hết này.
 * - `notified`: đã báo gần đây, số buổi không tăng lên.
 * - `due_again`: đã báo nhưng quá {@link LOW_SESSION_RENOTIFY_DAYS} ngày, hoặc
 *   từ "sắp hết" chuyển sang "đã hết" → nên nhắc lại.
 */
export type LowSessionNoticeState = 'never' | 'notified' | 'due_again'

export function remainingSessionsFromMinutes(remainingMinutes: number): number {
  const minutes = Number(remainingMinutes)
  if (!Number.isFinite(minutes) || minutes <= 0) return 0
  return Math.floor(minutes / LOW_SESSION_UNIT_MINUTES)
}

function parseNoticeRecord(value: unknown): LowSessionNoticeRecord | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Partial<LowSessionNoticeRecord>
  if (typeof record.lastNotifiedAt !== 'string' || !Number.isFinite(Date.parse(record.lastNotifiedAt))) return null
  const sessions = Number(record.remainingSessionsAtNotice)
  if (!Number.isFinite(sessions)) return null
  return {
    lastNotifiedAt: record.lastNotifiedAt,
    remainingSessionsAtNotice: sessions,
    remainingMinutesAtNotice: Number(record.remainingMinutesAtNotice) || 0,
    level: record.level === 'out' ? 'out' : 'low',
    channel: 'zalo',
    notifiedByUid: record.notifiedByUid,
    notifiedByName: record.notifiedByName,
    count: Number(record.count) || 1,
  }
}

/**
 * Lần báo trước chỉ còn giá trị khi học viên CHƯA nạp thêm kể từ lúc báo.
 * Nếu số buổi hiện tại lớn hơn lúc báo (đã gia hạn rồi lại tụt xuống) thì đó
 * là một đợt sắp hết mới → coi như chưa báo.
 */
export function getLowSessionNoticeState(
  rawRecord: unknown,
  current: { remainingSessions: number; level: LowSessionLevel },
  now: Date = new Date(),
): { state: LowSessionNoticeState; record: LowSessionNoticeRecord | null } {
  const record = parseNoticeRecord(rawRecord)
  if (!record) return { state: 'never', record: null }
  if (current.remainingSessions > record.remainingSessionsAtNotice) return { state: 'never', record: null }

  const ageDays = (now.getTime() - Date.parse(record.lastNotifiedAt)) / 86_400_000
  if (record.level === 'low' && current.level === 'out') return { state: 'due_again', record }
  if (ageDays >= LOW_SESSION_RENOTIFY_DAYS) return { state: 'due_again', record }
  return { state: 'notified', record }
}

/**
 * Chuẩn hoá số điện thoại Việt Nam về dạng 0xxxxxxxxx để mở chat Zalo.
 * Chấp nhận "+84 912 345 678", "84912345678", "0912.345.678"… Trả null nếu
 * không phải số di động/cố định VN 10 chữ số (Zalo chỉ tìm được theo số này).
 */
export function normalizeVietnamPhone(phone: string | undefined | null): string | null {
  if (!phone) return null
  // Một ô có thể ghi 2 số ("0912… / 0983…"): lấy số đầu tiên.
  const first = String(phone).split(/[/,;|]|\s{2,}|\bhoặc\b/i)[0] || ''
  let digits = first.replace(/[^\d+]/g, '')
  if (digits.startsWith('+84')) digits = `0${digits.slice(3)}`
  else if (digits.startsWith('84') && digits.length === 11) digits = `0${digits.slice(2)}`
  digits = digits.replace(/\D/g, '')
  if (!/^0\d{9}$/.test(digits)) return null
  return digits
}

/** Link mở khung chat Zalo theo số điện thoại (app Zalo trên điện thoại / Zalo PC / web). */
export function zaloChatUrl(phone: string | undefined | null): string | null {
  const normalized = normalizeVietnamPhone(phone)
  return normalized ? `https://zalo.me/${normalized}` : null
}

export interface LowSessionMessageInput {
  studentName: string
  studentCode?: string
  remainingSessions: number
  remainingMinutes: number
  level: LowSessionLevel
  /** Link cổng học viên, mặc định trang đăng nhập 123English. */
  portalUrl?: string
}

export const DEFAULT_STUDENT_PORTAL_URL = 'https://123english.edu.vn/login'

export function buildLowSessionMessage(input: LowSessionMessageInput): string {
  const student = [input.studentName.trim(), (input.studentCode || '').trim()].filter(Boolean).join(' - ')
  const portalUrl = (input.portalUrl || DEFAULT_STUDENT_PORTAL_URL).trim()
  const minutes = Math.max(0, Math.round(Number(input.remainingMinutes) || 0))
  const sessions = Math.max(0, Math.floor(Number(input.remainingSessions) || 0))

  const statusLines = input.level === 'out'
    ? [
      'Gói học của học viên hiện ĐÃ HẾT buổi.',
      'Để lịch học không bị gián đoạn, Quý phụ huynh vui lòng gia hạn gói học sớm giúp trung tâm.',
    ]
    : [
      `Gói học của học viên hiện chỉ còn ${sessions} buổi (buổi 25 phút, tương đương ${minutes} phút), đã tính cả các buổi đã đặt lịch.`,
      'Để lịch học được liên tục, Quý phụ huynh vui lòng gia hạn gói học trước khi hết buổi.',
    ]

  return [
    '[THÔNG BÁO SỐ BUỔI HỌC]',
    '',
    `Kính gửi Quý phụ huynh/học viên ${student}`,
    ...statusLines,
    '',
    `Xem chi tiết số buổi và gia hạn tại: ${portalUrl}`,
    ...(input.studentCode ? [`(đăng nhập bằng mã học viên ${input.studentCode.trim()})`] : []),
    '',
    'Nếu cần tư vấn gói học phù hợp, Quý phụ huynh chỉ cần trả lời tin nhắn này, trung tâm sẽ hỗ trợ ngay.',
    '',
    'Trân trọng,',
    '123English',
  ].join('\n')
}
