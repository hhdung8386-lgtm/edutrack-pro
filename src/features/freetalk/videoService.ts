/** Phòng học Meet123 dùng dịch vụ video 8x8: tệp này không tải được thì phòng không mở được. */
const VIDEO_SERVICE_URL = 'https://8x8.vc/external_api.js'
const PROBE_TIMEOUT_MS = 20_000
const CONFIRM_MS = 3_000
/** Đang chạy tốt thì kiểm tra thưa; đang sập thì kiểm tra dày để thông báo tự mất. */
const HEALTHY_RECHECK_MS = 10 * 60_000
const DOWN_RECHECK_MS = 60_000

/** 'unknown': mạng quá chậm hoặc máy mất mạng, không đủ cơ sở để báo sự cố. */
export type VideoServiceProbe = 'up' | 'down' | 'unknown'

/** Chỉ tải thử tệp (preload), không chạy tệp đó trong trang LMS. */
export function probeVideoService(): Promise<VideoServiceProbe> {
  return new Promise((resolve) => {
    const link = document.createElement('link')
    let timer = 0
    const finish = (result: VideoServiceProbe) => {
      window.clearTimeout(timer)
      link.onload = null
      link.onerror = null
      link.remove()
      resolve(result)
    }
    timer = window.setTimeout(() => finish('unknown'), PROBE_TIMEOUT_MS)
    link.rel = 'preload'
    link.as = 'script'
    // Tránh lấy bản lưu sẵn trong trình duyệt khi dịch vụ đã sập.
    link.href = `${VIDEO_SERVICE_URL}?check=${Date.now()}`
    link.onload = () => finish('up')
    link.onerror = () => finish(navigator.onLine ? 'down' : 'unknown')
    document.head.appendChild(link)
  })
}

export interface VideoServiceDeps {
  probe: () => Promise<VideoServiceProbe>
  setTimer: (callback: () => void, ms: number) => number
  clearTimer: (timer: number) => void
}

const browserDeps: VideoServiceDeps = {
  probe: probeVideoService,
  setTimer: (callback, ms) => window.setTimeout(callback, ms),
  clearTimer: (timer) => window.clearTimeout(timer),
}

/** Báo sập khi 2 lần thử liên tiếp đều lỗi; một lần tải được là hết báo. */
export function watchVideoService(onDown: (down: boolean) => void, deps: VideoServiceDeps = browserDeps): () => void {
  let stopped = false
  let timer: number | null = null
  let failures = 0
  let down = false

  const check = async () => {
    timer = null
    const result = await deps.probe().catch((): VideoServiceProbe => 'unknown')
    if (stopped) return
    if (result === 'up') failures = 0
    if (result === 'down') failures += 1
    const nextDown = result === 'unknown' ? down : failures >= 2
    if (nextDown !== down) {
      down = nextDown
      onDown(down)
    }
    const waitMs = down ? DOWN_RECHECK_MS : failures === 1 && result === 'down' ? CONFIRM_MS : HEALTHY_RECHECK_MS
    timer = deps.setTimer(() => void check(), waitMs)
  }

  void check()
  return () => {
    stopped = true
    if (timer !== null) deps.clearTimer(timer)
  }
}
