import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, Clock, Loader2, PhoneIncoming, PhoneOff, Video, Wallet } from 'lucide-react'
import { useLanguageStore } from '@/stores/languageStore'
import { useFreeTalkContext } from '@/features/freetalk/FreeTalkContext'
import { formatCountdown, ringSecondsLeft, secondsLeft, type FreeTalkCall } from '@/features/freetalk/freeTalkLogic'

function useNow(): number {
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(timer)
  }, [])
  return nowMs
}

function classLabel(call: FreeTalkCall): string {
  return call.classType === 'Free Talk' ? 'FreeTalk' : call.classType
}

/** Pop-up cuộc gọi đến: hiện trên mọi trang gia sư, đếm ngược 30 giây. */
export function IncomingCallDialog() {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const { incoming, answering, clockOffsetMs, accept, decline } = useFreeTalkContext()
  if (!incoming) return null
  return createPortal(
    <IncomingCallCard
      key={incoming.callId}
      call={incoming}
      clockOffsetMs={clockOffsetMs}
      answering={answering}
      onAccept={() => accept(incoming)}
      onDecline={() => decline(incoming)}
      L={L}
    />,
    document.body,
  )
}

function IncomingCallCard({ call, clockOffsetMs, answering, onAccept, onDecline, L }: {
  call: FreeTalkCall
  clockOffsetMs: number
  answering: 'accept' | 'decline' | 'end' | null
  onAccept: () => void
  onDecline: () => void
  L: (vi: string, en: string) => string
}) {
  const nowMs = useNow()
  const dialogRef = useRef<HTMLDivElement>(null)
  const seconds = ringSecondsLeft(call, clockOffsetMs, nowMs)
  const busy = answering !== null

  // Đưa focus vào khung (không vào nút) để phím Enter đang gõ dở không tự nhận/từ chối cuộc gọi.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    dialogRef.current?.focus()
    return () => previous?.focus?.()
  }, [])

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4">
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="freetalk-caller"
        tabIndex={-1}
        className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl outline-none"
      >
        <span className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-1.5 text-sm font-black text-emerald-700">
          <PhoneIncoming className="h-4 w-4" />
          {L('Cuộc gọi đến', 'Incoming call')}
        </span>
        <div className="relative mx-auto mt-5 h-24 w-24">
          <span className="absolute inset-0 rounded-full bg-emerald-300/50 motion-safe:animate-ping" aria-hidden="true" />
          <span className="relative flex h-24 w-24 items-center justify-center rounded-full bg-brand-300 text-4xl font-black text-brand-900 ring-4 ring-white">
            {call.callerName.slice(0, 1).toLocaleUpperCase('vi')}
          </span>
        </div>
        <h2 id="freetalk-caller" className="mt-4 break-words text-2xl font-black text-slate-900">{call.callerName}</h2>
        <p className="mt-1 text-sm font-semibold text-slate-500">{L('Học viên', 'Student')} · {classLabel(call)}</p>

        <dl className="mt-4 space-y-2 rounded-2xl bg-slate-50 px-4 py-3 text-left text-sm">
          {call.studentCourse && (
            <div className="flex items-start gap-2.5">
              <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
              <dt className="text-slate-500">{L('Khóa học:', 'Course:')}</dt>
              <dd className="min-w-0 flex-1 break-words text-right font-bold text-slate-900">{call.studentCourse}</dd>
            </div>
          )}
          <div className="flex items-start gap-2.5">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
            <dt className="text-slate-500">{L('Thời lượng gọi:', 'Call length:')}</dt>
            <dd className="flex-1 text-right font-bold text-slate-900">{call.durationMinutes} {L('phút', 'min')}</dd>
          </div>
          {call.freetalkRemainingMinutes !== null && (
            <div className="flex items-start gap-2.5">
              <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-brand-700" />
              <dt className="text-slate-500">{L('Ví phút còn lại:', 'Minutes left:')}</dt>
              <dd className="flex-1 text-right font-bold text-emerald-700">{call.freetalkRemainingMinutes.toLocaleString(L('vi-VN', 'en-US'))} {L('phút', 'min')}</dd>
            </div>
          )}
        </dl>

        <p className="mt-4 text-sm font-semibold text-slate-600">
          {L('Học viên đang chờ bạn trả lời', 'The student is waiting for your answer')}
        </p>
        <p className="mt-1 text-2xl font-black tabular-nums text-slate-900" role="timer" aria-label={L('Số giây còn lại', 'Seconds left')}>
          {formatCountdown(seconds)}
        </p>

        <div className="mt-5 grid grid-cols-2 gap-4">
          <button type="button" disabled={busy} onClick={onDecline} className="group flex flex-col items-center gap-2 text-sm font-bold text-slate-700 disabled:opacity-60">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-lg transition group-hover:bg-rose-700">
              {answering === 'decline' ? <Loader2 className="h-7 w-7 animate-spin" /> : <PhoneOff className="h-7 w-7" />}
            </span>
            {L('Từ chối', 'Decline')}
          </button>
          <button type="button" disabled={busy} onClick={onAccept} className="group flex flex-col items-center gap-2 text-sm font-bold text-slate-700 disabled:opacity-60">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg transition group-hover:bg-emerald-700">
              {answering === 'accept' ? <Loader2 className="h-7 w-7 animate-spin" /> : <Video className="h-7 w-7" />}
            </span>
            {L('Chấp nhận', 'Accept')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Thanh "cuộc gọi đang diễn ra" để gia sư rớt mạng vẫn vào lại được phòng. */
export function ActiveCallBar() {
  const { active, clockOffsetMs } = useFreeTalkContext()
  return active ? <ActiveCallCard key={active.callId} call={active} clockOffsetMs={clockOffsetMs} /> : null
}

function ActiveCallCard({ call, clockOffsetMs }: { call: FreeTalkCall; clockOffsetMs: number }) {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const { answering, rejoin, end } = useFreeTalkContext()
  const nowMs = useNow()

  const confirmEnd = () => {
    if (window.confirm(L(
      'Kết thúc cuộc gọi này để nhận cuộc gọi mới? Nếu phòng video còn mở, hãy bấm "Kết thúc buổi" trong phòng.',
      'End this call so you can take new ones? If the video room is still open, press "Kết thúc buổi" (End lesson) in the room.',
    ))) end(call)
  }

  return (
    <div className="mx-auto mb-4 flex max-w-4xl flex-col gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 shadow-sm sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-black text-emerald-900">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
          {L('Cuộc gọi đang diễn ra', 'Call in progress')}
        </p>
        <p className="mt-0.5 break-words text-sm text-emerald-800">
          {call.callerName} · {classLabel(call)} · {L('còn', 'left')} <strong className="tabular-nums">{formatCountdown(secondsLeft(call.endsAt, clockOffsetMs, nowMs))}</strong>
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={() => rejoin(call)} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white transition hover:bg-emerald-700">
          <Video className="h-4 w-4" />
          {L('Vào lại phòng', 'Rejoin room')}
        </button>
        <button type="button" disabled={answering === 'end'} onClick={confirmEnd} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-rose-200 bg-white px-4 text-sm font-bold text-rose-700 transition hover:bg-rose-50 disabled:opacity-60">
          {answering === 'end' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneOff className="h-4 w-4" />}
          {L('Kết thúc', 'End')}
        </button>
      </div>
    </div>
  )
}
