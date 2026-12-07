// Nhận biết đang chạy trong app iOS/Android (Capacitor) hay trên web.
// Trên web mọi hàm ở đây trả về hành vi cũ, nên website không đổi gì.
import { useEffect, useMemo } from 'react'
import { Capacitor } from '@capacitor/core'
import type { ReminderAudience, ReminderBookingLike } from '@/lib/nativeClassReminders'

/** Tên miền công khai dùng cho mọi link chia sẻ ra ngoài app. */
export const PUBLIC_SITE_ORIGIN = 'https://123english.edu.vn'

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

export function nativePlatform(): 'ios' | 'android' | 'web' {
  const platform = Capacitor.getPlatform()
  return platform === 'ios' || platform === 'android' ? platform : 'web'
}

/**
 * Trong app, `window.location.origin` là `capacitor://localhost` /
 * `https://localhost` — không ai mở được. Link chia sẻ phải trỏ về website thật.
 */
export function publicSiteOrigin(): string {
  if (typeof window === 'undefined' || isNativeApp()) return PUBLIC_SITE_ORIGIN
  return window.location.origin
}

/**
 * Bản app trên kho ứng dụng không bán gói học trong app (Apple/Google yêu cầu
 * mua hàng số qua cổng thanh toán của họ). Phụ huynh vẫn gia hạn qua trung tâm
 * hoặc website như hiện nay.
 */
export function inAppPurchasesEnabled(): boolean {
  return !isNativeApp()
}

/** Xoá mọi nhắc giờ học của tài khoản vừa đăng xuất khỏi máy. */
export function clearNativeClassReminders() {
  if (!isNativeApp()) return
  void import('@/lib/nativeShell')
    .then(({ syncClassReminders }) => syncClassReminders([], 'student'))
    .catch((error) => console.warn('[native] clear reminders failed', error))
}

/** Đặt lại thông báo nhắc giờ học/dạy trên máy mỗi khi danh sách ca thay đổi. */
export function useNativeClassReminders(bookings: ReminderBookingLike[], audience: ReminderAudience) {
  const key = useMemo(() => bookings
    .filter((b) => b.status === 'confirmed' && !b.lessonId)
    .map((b) => `${b.id}|${b.requestedDate}|${b.requestedStart}|${b.requestedEnd}`)
    .sort()
    .join(','), [bookings])

  useEffect(() => {
    if (!isNativeApp()) return
    let cancelled = false
    void import('@/lib/nativeShell').then(({ syncClassReminders }) => {
      if (!cancelled) return syncClassReminders(bookings, audience)
    }).catch((error) => console.warn('[native] class reminders failed', error))
    return () => { cancelled = true }
    // `key` gói đủ các field ảnh hưởng tới lịch nhắc; tránh đặt lại mỗi lần render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, audience])
}
