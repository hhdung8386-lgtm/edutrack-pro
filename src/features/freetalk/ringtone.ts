// Chuông cuộc gọi đến + đồng hồ nền cho FreeTalk.

let audioContext: AudioContext | null = null

function context(): AudioContext | null {
  if (audioContext) return audioContext
  const AudioCtx = window.AudioContext
    || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return null
  audioContext = new AudioCtx()
  return audioContext
}

/** Trình duyệt chỉ cho phát tiếng sau khi người dùng bấm vào trang ít nhất một lần. */
export function unlockRingtone() {
  try {
    void context()?.resume().catch(() => undefined)
  } catch {
    // Máy không có âm thanh: pop-up và tiêu đề nhấp nháy vẫn báo.
  }
}

function chime(ctx: AudioContext) {
  const start = ctx.currentTime + 0.02
  ;[0, 0.22, 0.44].forEach((offset, index) => {
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = 'sine'
    oscillator.frequency.value = index === 1 ? 659.25 : 783.99
    gain.gain.setValueAtTime(0.0001, start + offset)
    gain.gain.exponentialRampToValueAtTime(0.22, start + offset + 0.03)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.2)
    oscillator.connect(gain)
    gain.connect(ctx.destination)
    oscillator.start(start + offset)
    oscillator.stop(start + offset + 0.21)
  })
}

export function startRingtone(): () => void {
  let stopped = false
  let unlocking = false
  const ring = () => {
    try {
      const ctx = context()
      if (!ctx) return
      if (ctx.state === 'running') chime(ctx)
      else if (!unlocking) {
        // Âm thanh còn bị khoá: chỉ chờ một lần, để lúc mở khoá không dồn nhiều hồi chuông.
        unlocking = true
        void ctx.resume().then(() => { if (!stopped) chime(ctx) }).catch(() => undefined).finally(() => { unlocking = false })
      }
    } catch {
      // Không phát được chuông thì vẫn còn pop-up.
    }
  }
  ring()
  const timer = window.setInterval(ring, 1_800)
  return () => {
    stopped = true
    window.clearInterval(timer)
  }
}

/**
 * setInterval chạy trong Web Worker: khi gia sư để LMS ở tab nền, trình duyệt
 * bóp setInterval thường xuống 1 lần/phút nên cuộc gọi 30 giây sẽ bị lỡ.
 */
export function backgroundInterval(callback: () => void, ms: number): () => void {
  try {
    const url = URL.createObjectURL(new Blob(
      [`setInterval(function(){postMessage(0)},${Math.max(500, Math.floor(ms))})`],
      { type: 'text/javascript' },
    ))
    const worker = new Worker(url)
    let fallback: number | null = null
    worker.onmessage = callback
    worker.onerror = () => {
      worker.terminate()
      fallback ??= window.setInterval(callback, ms)
    }
    return () => {
      worker.terminate()
      URL.revokeObjectURL(url)
      if (fallback !== null) window.clearInterval(fallback)
    }
  } catch {
    const timer = window.setInterval(callback, ms)
    return () => window.clearInterval(timer)
  }
}
