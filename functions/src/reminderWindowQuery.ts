/**
 * Khung giờ bắt đầu ca cần quét cho các job nhắc lịch.
 *
 * Trước đây job nhắc 5–10 phút/lần đọc MỌI ca confirmed của hôm nay/ngày mai
 * (~400–800 tài liệu mỗi lần, ~250 nghìn lượt đọc/ngày) chỉ để tìm vài ca bắt
 * đầu trong cửa sổ nhắc. Hàm này đổi một cửa sổ thời gian thành các khoảng
 * `requestedDate` + `requestedStart` ("HH:MM") để truy vấn đúng những ca đó.
 *
 * Khoảng trả về luôn RỘNG HƠN hoặc bằng cửa sổ (làm tròn xuống theo phút ở
 * đầu, giữ phút ở cuối); bộ lọc chính xác theo mili-giây vẫn chạy sau đó như cũ.
 */

const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000
const MINUTE_MS = 60_000

export type ReminderTimeWindow = { startMs: number; endMs: number }
export type ReminderStartRange = { date: string; from: string; to: string }

function vietnamParts(ms: number): { date: string; time: string } {
  const iso = new Date(ms + VIETNAM_OFFSET_MS).toISOString()
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) }
}

export function reminderStartRanges(windows: ReminderTimeWindow[]): ReminderStartRange[] {
  const ranges: ReminderStartRange[] = []
  for (const window of windows) {
    if (!Number.isFinite(window.startMs) || !Number.isFinite(window.endMs) || window.endMs < window.startMs) continue
    const start = vietnamParts(Math.floor(window.startMs / MINUTE_MS) * MINUTE_MS)
    const end = vietnamParts(window.endMs)
    if (start.date === end.date) {
      ranges.push({ date: start.date, from: start.time, to: end.time })
      continue
    }
    // Cửa sổ vắt qua nửa đêm (giờ VN): tách thành cuối ngày trước + đầu ngày sau.
    // Mỗi cửa sổ nhắc chỉ dài vài phút nên không bao giờ trải quá 2 ngày.
    ranges.push({ date: start.date, from: start.time, to: '23:59' })
    ranges.push({ date: end.date, from: '00:00', to: end.time })
  }
  return ranges
}

/** Lỗi thiếu composite index: job phải quay về cách đọc cũ thay vì bỏ sót email nhắc. */
export function isMissingIndexError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  const message = String((error as { message?: unknown } | null)?.message || error || '')
  return code === 9 || code === 'failed-precondition' || /FAILED_PRECONDITION|requires an index/i.test(message)
}

export function uniqueById<T extends { id: string }>(items: T[]): T[] {
  const byId = new Map<string, T>()
  for (const item of items) byId.set(item.id, item)
  return [...byId.values()]
}
