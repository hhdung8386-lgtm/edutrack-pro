import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isNativeApp } from '@/lib/nativeApp'
import { useLanguageStore } from '@/stores/languageStore'
import { toast } from '@/stores/toastStore'
import {
  answerFreeTalkCall,
  loadFreeTalkDesk,
  saveFreeTalkPresence,
  type FreeTalkClassBusy,
  type FreeTalkDeskState,
} from '@/features/freetalk/freeTalkApi'
import type { FreeTalkValue } from '@/features/freetalk/FreeTalkContext'
import {
  callPollMs,
  ringSecondsLeft,
  tutorPresence,
  type FreeTalkCall,
  type FreeTalkPresence,
} from '@/features/freetalk/freeTalkLogic'
import { backgroundInterval, startRingtone, unlockRingtone } from '@/features/freetalk/ringtone'

/** Máy chủ coi gia sư đã rời máy sau 3 phút không có tín hiệu. */
const HEARTBEAT_MS = 60_000
/** Đọc lại đầy đủ (trạng thái, lịch dạy) — tốn nhiều lượt đọc hơn nên thưa. */
const FULL_REFRESH_MS = 5 * 60_000
const OFFLINE: FreeTalkPresence = { state: 'offline', busyMinutes: null, source: 'schedule' }
const HOST_URL_KEY = 'freetalk-host-url:'

const L = (vi: string, en: string) => (useLanguageStore.getState().lang === 'en' ? en : vi)

function errorText(error: unknown, fallback: string): string {
  const code = String((error as { code?: unknown })?.code || '')
  const message = error instanceof Error ? error.message : ''
  // Lỗi mạng/nội bộ của Firebase chỉ có chữ "internal": thay bằng câu dễ hiểu.
  return message && !/internal|unavailable|deadline|fetch/i.test(`${code} ${message}`) ? message : fallback
}

/** Lưu link chủ trì để mọi tab LMS trên máy này vào lại cùng một phòng; chỉ giữ cuộc gọi mới nhất. */
function rememberHostUrl(callId: string, url: string) {
  try {
    Object.keys(localStorage).filter((key) => key.startsWith(HOST_URL_KEY)).forEach((key) => localStorage.removeItem(key))
    localStorage.setItem(HOST_URL_KEY + callId, url)
  } catch { /* trình duyệt chặn lưu */ }
}

function rememberedHostUrl(callId: string): string {
  try { return localStorage.getItem(HOST_URL_KEY + callId) || '' } catch { return '' }
}

export function useFreeTalk(teacherId: string | null | undefined): FreeTalkValue {
  const [status, setStatus] = useState<FreeTalkValue['status']>('loading')
  const [presence, setPresence] = useState<FreeTalkPresence>(OFFLINE)
  const [classBusy, setClassBusy] = useState<FreeTalkClassBusy | null>(null)
  const [incomingCalls, setIncomingCalls] = useState<FreeTalkCall[]>([])
  const [active, setActive] = useState<FreeTalkCall | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState(0)
  const [saving, setSaving] = useState(false)
  const [answering, setAnswering] = useState<FreeTalkValue['answering']>(null)
  const [revision, setRevision] = useState(0)
  /** Giờ máy này khi Lịch rảnh bắt đầu: lúc đó học viên gọi được nên phải bắt đầu nghe cuộc gọi. */
  const [freeHoursAtMs, setFreeHoursAtMs] = useState<number | null>(null)

  const activeIdRef = useRef<string | null>(null)
  const handledRef = useRef<Set<string>>(new Set())
  const inFlightRef = useRef(false)
  // Gia sư đã bật Online và chưa tự tắt: máy ngủ rồi thức dậy phải online lại, không âm thầm offline.
  const wantsOnlineRef = useRef(false)
  // Bỏ kết quả của lượt hỏi cũ trả về sau khi gia sư vừa bấm nút.
  const actionRef = useRef(0)

  const applyDesk = useCallback((desk: FreeTalkDeskState) => {
    const serverMs = Date.parse(desk.serverNow)
    const offset = Number.isFinite(serverMs) ? serverMs - Date.now() : 0
    setClockOffsetMs(offset)
    if (desk.presence) {
      setPresence(tutorPresence(desk.presence))
      setClassBusy(desk.classBusy ?? null)
      setFreeHoursAtMs(desk.presence.source === 'schedule' && desk.presence.state === 'busy'
        ? Date.now() + Math.max(1, desk.presence.busyMinutes ?? 1) * 60_000 : null)
    }
    const ringing = desk.incomingCalls.filter((call) => !handledRef.current.has(call.callId)
      && ringSecondsLeft(call, offset, Date.now()) > 0)
    setIncomingCalls((current) => (current.length === 0 && ringing.length === 0 ? current : ringing))
    const nextActive = desk.activeCalls[0] ?? null
    const ended = activeIdRef.current !== null && nextActive?.callId !== activeIdRef.current
    activeIdRef.current = nextActive?.callId ?? null
    setActive((current) => (current === null && nextActive === null ? current : nextActive))
    if (ended) setRevision((value) => value + 1)
    return ended
  }, [])

  const refresh = useCallback(async (callsOnly: boolean) => {
    if (!teacherId || (callsOnly && inFlightRef.current)) return
    inFlightRef.current = true
    const action = actionRef.current
    try {
      let desk = await loadFreeTalkDesk(callsOnly)
      if (action !== actionRef.current) return
      if (wantsOnlineRef.current && desk.presence?.source === 'schedule') {
        // Máy vừa ngủ nên máy chủ coi như đã rời đi. Máy chủ tự bỏ qua nếu gia sư đã tắt ở máy khác.
        await saveFreeTalkPresence('online', true)
        desk = await loadFreeTalkDesk(false)
        if (action !== actionRef.current) return
      }
      if (desk.presence?.source === 'desk') wantsOnlineRef.current = desk.presence.state !== 'offline'
      const ended = applyDesk(desk)
      setStatus('ready')
      if (ended) {
        // Vừa dạy xong: báo máy chủ gia sư sẵn sàng trở lại rồi đọc trạng thái mới.
        await saveFreeTalkPresence('online', true)
        const next = await loadFreeTalkDesk(false)
        if (action === actionRef.current) applyDesk(next)
      }
    } catch (error) {
      if (!callsOnly) {
        console.warn('[freetalk] desk state unavailable', error)
        setStatus((current) => (current === 'ready' ? current : 'error'))
      }
    } finally {
      inFlightRef.current = false
    }
  }, [applyDesk, teacherId])

  useEffect(() => {
    if (!teacherId) return undefined
    const first = window.setTimeout(() => void refresh(false), 0)
    const stop = backgroundInterval(() => void refresh(false), FULL_REFRESH_MS)
    let lastFocusMs = Date.now()
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastFocusMs < 60_000) return
      lastFocusMs = Date.now()
      void refresh(false)
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('pointerdown', unlockRingtone, { once: true })
    return () => {
      window.clearTimeout(first)
      stop()
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('pointerdown', unlockRingtone)
    }
  }, [refresh, teacherId])

  // Đang trong phòng học thì không đổ chuông cuộc gọi khác.
  const incoming = active ? null : incomingCalls[0] ?? null
  const pollMs = status === 'ready'
    ? callPollMs({ presence, inCall: active !== null, ringing: incoming !== null })
    : null
  useEffect(() => {
    if (pollMs === null) return undefined
    return backgroundInterval(() => void refresh(true), pollMs)
  }, [pollMs, refresh])

  useEffect(() => {
    if (freeHoursAtMs === null) return undefined
    const timer = window.setTimeout(() => void refresh(false), Math.max(5_000, freeHoursAtMs - Date.now()))
    return () => window.clearTimeout(timer)
  }, [freeHoursAtMs, refresh])

  const beating = status === 'ready' && presence.state === 'online' && presence.source === 'desk' && active === null
  useEffect(() => {
    if (!beating) return undefined
    return backgroundInterval(() => {
      const action = actionRef.current
      void saveFreeTalkPresence('online', true)
        .then((next) => { if (action === actionRef.current) setPresence(tutorPresence(next)) })
        .catch(() => undefined)
    }, HEARTBEAT_MS)
  }, [beating])

  // Chuông, tiêu đề tab nhấp nháy và thông báo của trình duyệt.
  const incomingId = incoming?.callId ?? null
  const incomingName = incoming?.callerName ?? ''
  useEffect(() => {
    if (!incomingId) return undefined
    const stopRing = startRingtone()
    const title = document.title
    let on = false
    const blink = window.setInterval(() => {
      on = !on
      document.title = on ? L(`Cuộc gọi đến · ${incomingName}`, `Incoming call · ${incomingName}`) : title
    }, 900)
    let notice: Notification | null = null
    try {
      if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') {
        notice = new Notification(L('Cuộc gọi FreeTalk đến', 'Incoming FreeTalk call'), {
          body: L(`${incomingName} đang gọi. Bạn có 30 giây để nhận.`, `${incomingName} is calling. You have 30 seconds to answer.`),
          icon: '/favicon.ico',
          requireInteraction: true,
        })
        notice.onclick = () => { window.focus(); notice?.close() }
      }
    } catch {
      // Chrome Android không cho tạo Notification trực tiếp.
    }
    return () => {
      stopRing()
      window.clearInterval(blink)
      document.title = title
      notice?.close()
    }
  }, [incomingId, incomingName])

  // Hết 30 giây thì tự đóng pop-up; máy chủ tự ghi là cuộc gọi nhỡ.
  const incomingExpiresAt = incoming?.expiresAt ?? null
  const accepting = answering === 'accept'
  useEffect(() => {
    // Đang gửi "Chấp nhận" thì chờ máy chủ trả lời, không báo nhỡ.
    if (!incomingId || !incomingExpiresAt || accepting) return undefined
    const waitMs = Math.max(0, Date.parse(incomingExpiresAt) - Date.now() - clockOffsetMs)
    const timer = window.setTimeout(() => {
      handledRef.current.add(incomingId)
      setIncomingCalls((current) => current.filter((call) => call.callId !== incomingId))
      setRevision((value) => value + 1)
      toast.warning(L(`Bạn đã bỏ lỡ cuộc gọi của ${incomingName}`, `You missed a call from ${incomingName}`))
    }, waitMs)
    return () => window.clearTimeout(timer)
  }, [accepting, clockOffsetMs, incomingExpiresAt, incomingId, incomingName])

  const setOnline = useCallback((online: boolean) => {
    unlockRingtone()
    if (online && !isNativeApp() && 'Notification' in window && Notification.permission === 'default') {
      void Promise.resolve(Notification.requestPermission()).catch(() => undefined)
    }
    actionRef.current += 1
    setSaving(true)
    saveFreeTalkPresence(online ? 'online' : 'offline')
      .then((next) => {
        actionRef.current += 1
        wantsOnlineRef.current = online
        setPresence(tutorPresence(next))
        setStatus('ready')
        if (online) {
          toast.success(L('Bạn đang online. Học viên có thể gọi cho bạn.', 'You are online. Students can call you now.'))
          void refresh(false)
        } else {
          setIncomingCalls([])
          toast.info(L('Bạn đã chuyển sang offline.', 'You are now offline.'))
        }
      })
      .catch((error) => toast.error(errorText(error, L('Chưa đổi được trạng thái. Kiểm tra mạng rồi thử lại.', 'Could not change your status. Check your connection and try again.'))))
      .finally(() => setSaving(false))
  }, [refresh])

  /** Mở phòng ở tab mới. Tab phải mở ngay lúc bấm, nếu không trình duyệt sẽ chặn. */
  const openRoom = useCallback(async (loadUrl: () => Promise<string>) => {
    const native = isNativeApp()
    const tab = native ? null : window.open('about:blank', '_blank')
    try {
      const url = await loadUrl()
      if (tab) {
        tab.opener = null
        tab.location.replace(url)
      } else if (native) {
        window.open(url, '_blank')
      } else {
        // Trình duyệt chặn tab mới (Zalo, Messenger…): vào phòng ngay trong tab này.
        window.location.assign(url)
      }
    } catch (error) {
      tab?.close()
      throw error
    }
  }, [])

  const roomUrl = useCallback(async (callId: string) => {
    const result = await answerFreeTalkCall(callId, 'accept')
    if (!result.hostJoinUrl) throw new Error(L('Chưa mở được phòng học. Vui lòng thử lại.', 'Could not open the classroom. Please try again.'))
    rememberHostUrl(callId, result.hostJoinUrl)
    return { url: result.hostJoinUrl, call: result.call }
  }, [])

  const accept = useCallback((call: FreeTalkCall) => {
    actionRef.current += 1
    setAnswering('accept')
    openRoom(async () => {
      const { url, call: accepted } = await roomUrl(call.callId)
      handledRef.current.add(call.callId)
      activeIdRef.current = call.callId
      setIncomingCalls([])
      setActive({ ...call, ...accepted })
      setPresence({ state: 'busy', busyMinutes: call.durationMinutes, source: 'desk' })
      return url
    }).catch((error) => {
      setIncomingCalls((current) => current.filter((item) => item.callId !== call.callId))
      toast.error(errorText(error, L('Chưa nhận được cuộc gọi. Kiểm tra mạng rồi thử lại.', 'Could not accept the call. Check your connection and try again.')))
    }).finally(() => {
      actionRef.current += 1
      setAnswering(null)
      void refresh(true)
    })
  }, [openRoom, refresh, roomUrl])

  const rejoin = useCallback((call: FreeTalkCall) => {
    const saved = rememberedHostUrl(call.callId)
    openRoom(async () => saved || (await roomUrl(call.callId)).url)
      .catch((error) => toast.error(errorText(error, L('Chưa mở được phòng học. Vui lòng thử lại.', 'Could not open the classroom. Please try again.'))))
  }, [openRoom, roomUrl])

  const finish = useCallback((call: FreeTalkCall, decision: 'decline' | 'end') => {
    actionRef.current += 1
    setAnswering(decision)
    answerFreeTalkCall(call.callId, decision)
      .then(() => {
        handledRef.current.add(call.callId)
        if (decision === 'end') {
          activeIdRef.current = null
          setActive(null)
        } else {
          setIncomingCalls((current) => current.filter((item) => item.callId !== call.callId))
        }
        setRevision((value) => value + 1)
      })
      .catch((error) => toast.error(errorText(error, L('Chưa xử lý được cuộc gọi. Vui lòng thử lại.', 'Could not update the call. Please try again.'))))
      .finally(() => {
        actionRef.current += 1
        setAnswering(null)
        void refresh(false)
      })
  }, [refresh])

  const decline = useCallback((call: FreeTalkCall) => finish(call, 'decline'), [finish])
  const end = useCallback((call: FreeTalkCall) => finish(call, 'end'), [finish])
  const retry = useCallback(() => { setStatus('loading'); void refresh(false) }, [refresh])

  return useMemo(() => ({
    status, presence, classBusy, incoming, active, clockOffsetMs, saving, answering, revision,
    setOnline, accept, decline, rejoin, end, retry,
  }), [
    status, presence, classBusy, incoming, active, clockOffsetMs, saving, answering, revision,
    setOnline, accept, decline, rejoin, end, retry,
  ])
}
