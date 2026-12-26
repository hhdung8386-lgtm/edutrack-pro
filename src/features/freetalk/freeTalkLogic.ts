// Phần tính toán thuần của FreeTalk (không gọi mạng, không React) để test được.

/** Gia sư có 30 giây để nhận cuộc gọi. */
export const RING_SECONDS = 30

export type FreeTalkPresenceState = 'online' | 'busy' | 'offline'

export interface FreeTalkPresence {
  state: FreeTalkPresenceState
  busyMinutes: number | null
  /** desk = gia sư tự bật/tắt; schedule = theo Lịch rảnh đã đăng ký. */
  source: 'desk' | 'schedule'
}

export interface FreeTalkCall {
  callId: string
  callerName: string
  studentCode: string | null
  studentCourse: string | null
  freetalkRemainingMinutes: number | null
  classType: string
  durationMinutes: number
  roomCode: string
  expiresAt: string | null
  acceptedAt: string | null
  endsAt: string | null
}

export type FreeTalkCallStatus = 'ringing' | 'accepted' | 'declined' | 'cancelled' | 'missed' | 'ended'

export interface FreeTalkHistoryCall {
  callId: string
  status: FreeTalkCallStatus
  callerName: string
  studentCode: string | null
  studentCourse: string | null
  classType: string
  durationMinutes: number
  createdAtMs: number | null
  acceptedAtMs: number | null
  endedAtMs: number | null
}

/**
 * Máy chủ báo "busy" theo Lịch rảnh khi sắp tới giờ rảnh đã đăng ký. Với gia sư
 * thì lúc đó họ vẫn đang offline, chưa phải đang trong cuộc gọi.
 */
export function tutorPresence(presence: FreeTalkPresence): FreeTalkPresence {
  return presence.source === 'schedule' && presence.state === 'busy'
    ? { state: 'offline', busyMinutes: null, source: 'schedule' }
    : presence
}

/** Số giây còn lại tới một mốc giờ máy chủ, bù lệch đồng hồ của máy gia sư. */
export function secondsLeft(iso: string | null, clockOffsetMs: number, nowMs: number): number {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (!Number.isFinite(at)) return 0
  return Math.max(0, Math.ceil((at - nowMs - clockOffsetMs) / 1000))
}

/** Máy chủ chờ thêm vài giây cho độ trễ mạng; trên màn hình luôn đếm từ tối đa 30. */
export function ringSecondsLeft(call: Pick<FreeTalkCall, 'expiresAt'>, clockOffsetMs: number, nowMs: number): number {
  return Math.min(RING_SECONDS, secondsLeft(call.expiresAt, clockOffsetMs, nowMs))
}

export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

/**
 * Bao lâu hỏi máy chủ một lần. Mỗi lần hỏi tốn một lượt đọc Firestore, nên
 * chỉ hỏi dày khi gia sư thật sự có thể có cuộc gọi.
 */
export function callPollMs(state: { presence: FreeTalkPresence; inCall: boolean; ringing: boolean }): number | null {
  if (state.ringing) return 3_000
  if (state.inCall) return 12_000
  if (state.presence.state === 'offline') return null
  return state.presence.source === 'desk' ? 5_000 : 9_000
}
