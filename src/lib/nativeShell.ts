// Phần chỉ chạy trong app iOS/Android. Được import động từ main.tsx khi
// Capacitor.isNativePlatform() nên không làm nặng bundle website.
import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { LocalNotifications } from '@capacitor/local-notifications'
import { SplashScreen } from '@capacitor/splash-screen'
import { StatusBar, Style } from '@capacitor/status-bar'
import {
  planClassReminders,
  type ReminderAudience,
  type ReminderBookingLike,
} from '@/lib/nativeClassReminders'

const REMINDER_KIND = 'class-reminder'

function isExternalHttpUrl(raw: string | URL | null | undefined): URL | null {
  if (!raw) return null
  try {
    const url = new URL(String(raw), window.location.href)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.host === window.location.host ? null : url
  } catch {
    return null
  }
}

function openExternal(url: URL) {
  void Browser.open({ url: url.toString() }).catch((error) => {
    console.warn('[native] Browser.open failed', error)
  })
}

/**
 * Link ra ngoài (Zalo, giáo trình, phòng học, Google Meet…) mở bằng trình duyệt
 * hệ thống thay vì thay thế màn hình app, để quay lại app không bị mất phiên.
 */
function routeExternalLinks() {
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!anchor || anchor.hasAttribute('download')) return
    const url = isExternalHttpUrl(anchor.href)
    if (!url) return
    event.preventDefault()
    openExternal(url)
  }, true)

  const originalOpen = window.open.bind(window)
  window.open = (target?: string | URL, name?: string, features?: string) => {
    const url = isExternalHttpUrl(target)
    if (!url) return originalOpen(target, name, features)
    openExternal(url)
    return null
  }
}

function handleAndroidBackButton() {
  void App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back()
    else void App.minimizeApp()
  })
}

export async function initNativeShell() {
  routeExternalLinks()
  handleAndroidBackButton()
  try {
    await StatusBar.setStyle({ style: Style.Light })
  } catch {
    // Không phải lỗi chặn: một số máy Android không đổi được kiểu thanh trạng thái.
  }
  // Ẩn màn hình chờ khi React đã vẽ khung đầu tiên.
  requestAnimationFrame(() => { void SplashScreen.hide() })
}

let lastReminderSignature = ''

export async function syncClassReminders(bookings: ReminderBookingLike[], audience: ReminderAudience) {
  const plans = planClassReminders(bookings, audience)
  const signature = `${audience}:${plans.map((p) => `${p.id}@${p.at.getTime()}`).join(',')}`
  if (signature === lastReminderSignature) return

  // Chỉ xin quyền khi thật sự có buổi sắp tới cần nhắc.
  let permission = await LocalNotifications.checkPermissions()
  if (plans.length > 0 && permission.display === 'prompt') {
    permission = await LocalNotifications.requestPermissions()
  }

  const pending = await LocalNotifications.getPending()
  const ours = pending.notifications.filter((item) => item.extra?.kind === REMINDER_KIND)
  if (ours.length > 0) {
    await LocalNotifications.cancel({ notifications: ours.map((item) => ({ id: item.id })) })
  }

  if (permission.display === 'granted' && plans.length > 0) {
    await LocalNotifications.schedule({
      notifications: plans.map((plan) => ({
        id: plan.id,
        title: plan.title,
        body: plan.body,
        schedule: { at: plan.at, allowWhileIdle: true },
        extra: { kind: REMINDER_KIND, bookingId: plan.bookingId, audience },
      })),
    })
  }
  lastReminderSignature = signature
}
