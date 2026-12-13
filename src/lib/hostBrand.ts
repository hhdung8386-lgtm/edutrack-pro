/**
 * Hệ thống quản trị dùng chung còn được mở dưới tên miền riêng của Infinity Education
 * (proxy tới chính app này), để gia sư/admin đến từ website Top Teacher không thấy
 * 123English. Trên các tên miền đó: trang đăng nhập, logo, tiêu đề tab mang tên
 * Infinity Education. Tên miền 123English giữ nguyên như cũ.
 *
 * Thêm tên miền riêng của Infinity vào INFINITY_HOSTS khi có (tên chứa "infinity" tự nhận).
 */
const INFINITY_HOSTS = new Set<string>([])
const BRAND_PARAM = 'brand'
const BRAND_STORAGE_KEY = 'host-brand'

function detectInfinityHost(): boolean {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname.toLowerCase()
  if (host.includes('infinity') || INFINITY_HOSTS.has(host)) return true
  // Xem thử khi phát triển: ?brand=infinity (giữ trong phiên), ?brand=123english để tắt.
  try {
    const param = new URLSearchParams(window.location.search).get(BRAND_PARAM)
    if (param === 'infinity') window.sessionStorage.setItem(BRAND_STORAGE_KEY, 'infinity')
    else if (param) window.sessionStorage.removeItem(BRAND_STORAGE_KEY)
    return window.sessionStorage.getItem(BRAND_STORAGE_KEY) === 'infinity'
  } catch {
    return false
  }
}

let cached: boolean | null = null

export function isInfinityHost(): boolean {
  if (cached === null) cached = detectInfinityHost()
  return cached
}

export const INFINITY_BRAND_NAME = 'Infinity Education'

export function brandName(): string {
  return isInfinityHost() ? INFINITY_BRAND_NAME : '123English'
}

const INFINITY_FAVICON = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect x='8' y='8' width='84' height='84' rx='22' fill='%232563EB'/><text x='50' y='64' text-anchor='middle' font-family='Arial Black, Arial, sans-serif' font-weight='900' font-size='40' fill='white'>IE</text></svg>"

/** Đổi tiêu đề tab, biểu tượng và tên ứng dụng khi chạy dưới tên miền Infinity. */
export function applyHostBranding(): void {
  if (!isInfinityHost() || typeof document === 'undefined') return
  document.title = INFINITY_BRAND_NAME
  document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]').forEach((node) => node.remove())
  const icon = document.createElement('link')
  icon.rel = 'icon'
  icon.type = 'image/svg+xml'
  icon.href = INFINITY_FAVICON
  document.head.appendChild(icon)
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', INFINITY_BRAND_NAME)
  // Trang nào tự đặt "… | 123English" thì đổi phần tên.
  const titleNode = document.querySelector('title')
  if (titleNode) {
    new MutationObserver(() => {
      if (document.title.includes('123English')) document.title = document.title.replace(/123English/g, INFINITY_BRAND_NAME)
    }).observe(titleNode, { childList: true, characterData: true, subtree: true })
  }
}
