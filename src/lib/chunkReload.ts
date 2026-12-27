/**
 * Sau mỗi lần cập nhật hệ thống, tab đang mở còn trỏ tới tệp của bản cũ. Tải lại
 * một lần là lấy được bản mới; mốc thời gian chặn việc tải lại lặp vô hạn.
 */
const RELOAD_KEY = 'chunk-load-error-reload'
const RELOAD_COOLDOWN_MS = 60_000

const CHUNK_ERROR_PATTERNS = [
  'dynamically imported module', // Chrome, Edge, Firefox
  'Importing a module script failed', // Safari
  'is not a valid JavaScript MIME type', // Safari khi máy chủ trả về trang HTML
  'Unable to preload CSS',
  'Loading chunk',
]

export function isChunkLoadError(error: unknown): boolean {
  const message = typeof error === 'string'
    ? error
    : error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : ''
  return CHUNK_ERROR_PATTERNS.some((pattern) => message.includes(pattern))
}

type ReloadStore = Pick<Storage, 'getItem' | 'setItem'>

/** true = được phép tải lại (và đã ghi mốc). Không ghi được mốc thì không tự tải lại. */
export function claimChunkReload(nowMs: number, store: ReloadStore): boolean {
  try {
    const previous = Number(store.getItem(RELOAD_KEY))
    if (Number.isFinite(previous) && previous > 0 && nowMs - previous < RELOAD_COOLDOWN_MS) return false
    store.setItem(RELOAD_KEY, String(nowMs))
    return true
  } catch {
    return false
  }
}

/** Các tệp /assets của chính trang này: tệp nêu trong lời báo lỗi và mọi tệp trang đã khai báo. */
export function assetUrlsToRefresh(message: string, declaredUrls: string[], origin: string): string[] {
  const fromMessage = message.match(/https?:\/\/[^\s"')]+/g) ?? []
  return [...new Set([...fromMessage, ...declaredUrls])].filter((url) => url.startsWith(`${origin}/assets/`))
}

const REFRESH_TIMEOUT_MS = 8_000

/**
 * Tải lại trang bình thường vẫn dùng tệp đã lưu trong máy, kể cả khi tệp đó hỏng. Vì vậy
 * phải xin lại từng tệp từ máy chủ (cache: 'reload' ghi đè bản đã lưu) rồi mới tải lại.
 */
export async function reloadWithFreshAssets(message = ''): Promise<void> {
  try {
    const declared = [
      ...Array.from(document.querySelectorAll<HTMLLinkElement>('link[href]'), (link) => link.href),
      ...Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]'), (script) => script.src),
    ]
    const refresh = Promise.allSettled(
      assetUrlsToRefresh(message, declared, window.location.origin)
        .map(async (url) => { await (await fetch(url, { cache: 'reload' })).arrayBuffer() }),
    )
    await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, REFRESH_TIMEOUT_MS))])
  } catch {
    // Không làm mới được thì vẫn tải lại trang như thường.
  }
  window.location.reload()
}

export function reloadOnceForNewBuild(message = ''): boolean {
  try {
    if (!claimChunkReload(Date.now(), window.sessionStorage)) return false
  } catch {
    return false // trình duyệt chặn sessionStorage: để người dùng tự bấm Tải lại
  }
  void reloadWithFreshAssets(message)
  return true
}
