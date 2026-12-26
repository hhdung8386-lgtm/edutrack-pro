import { useState } from 'react'
import { PhoneCall, RefreshCw } from 'lucide-react'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import type { FreeTalkCallStatus } from '@/features/freetalk/freeTalkLogic'
import { useFreeTalkHistory } from '@/features/freetalk/useFreeTalkHistory'
import { useLanguageStore } from '@/stores/languageStore'

const STATUS: Record<FreeTalkCallStatus, { vi: string; en: string; tone: string }> = {
  ringing: { vi: 'Đang đổ chuông', en: 'Ringing', tone: 'bg-sky-50 text-sky-800' },
  accepted: { vi: 'Đang diễn ra', en: 'In progress', tone: 'bg-emerald-50 text-emerald-800' },
  ended: { vi: 'Đã hoàn thành', en: 'Completed', tone: 'bg-emerald-50 text-emerald-800' },
  missed: { vi: 'Cuộc gọi nhỡ', en: 'Missed', tone: 'bg-amber-50 text-amber-900' },
  declined: { vi: 'Đã từ chối', en: 'Declined', tone: 'bg-rose-50 text-rose-800' },
  cancelled: { vi: 'Học viên đã hủy', en: 'Cancelled by student', tone: 'bg-slate-100 text-slate-700' },
}
const PAGE_SIZE = 20

export function FreeTalkHistoryPage() {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const { data, failed, retry } = useFreeTalkHistory()
  const [visible, setVisible] = useState(PAGE_SIZE)
  // Giờ theo máy của gia sư, giống đồng hồ ở menu.
  const formatter = new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : 'vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const calls = data?.calls ?? []

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header>
        <h1 className="text-2xl font-black text-slate-900">{L('Lịch sử cuộc gọi', 'Call history')}</h1>
        <p className="mt-1 text-sm text-slate-500">{L('Các cuộc gọi FreeTalk của bạn, mới nhất ở trên', 'Your FreeTalk calls, newest first')}</p>
      </header>

      {!data && !failed && <LoadingSpinner />}
      {failed && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-900">
          <p className="font-bold">{L('Chưa tải được lịch sử cuộc gọi.', 'Could not load your call history.')}</p>
          <button type="button" onClick={retry} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-white px-4 font-bold text-rose-800 ring-1 ring-rose-200 hover:bg-rose-100">
            <RefreshCw className="h-4 w-4" /> {L('Thử lại', 'Try again')}
          </button>
        </div>
      )}
      {data && calls.length === 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white">
          <EmptyState
            icon={<PhoneCall className="h-8 w-8" />}
            title={L('Chưa có cuộc gọi nào', 'No calls yet')}
            description={L('Bật online để học viên gọi cho bạn.', 'Go online so students can call you.')}
          />
        </div>
      )}
      {calls.length > 0 && (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {calls.slice(0, visible).map((call) => (
            <li key={call.callId} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5">
              <div className="min-w-0 flex-1 basis-52">
                <p className="break-words text-sm font-black text-slate-900">
                  {call.callerName}{call.studentCode && <span className="font-semibold text-slate-500"> ({call.studentCode})</span>}
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {call.createdAtMs ? formatter.format(call.createdAtMs) : '—'} · {call.classType === 'Free Talk' ? 'FreeTalk' : call.classType}
                </p>
              </div>
              <span className="text-sm font-bold tabular-nums text-slate-700">{call.durationMinutes} {L('phút', 'min')}</span>
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${STATUS[call.status].tone}`}>{STATUS[call.status][lang === 'en' ? 'en' : 'vi']}</span>
            </li>
          ))}
        </ul>
      )}
      {calls.length > visible && (
        <button type="button" onClick={() => setVisible((value) => value + PAGE_SIZE)} className="mx-auto flex min-h-11 items-center rounded-xl border border-slate-300 bg-white px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">
          {L('Xem thêm', 'Show more')}
        </button>
      )}
    </div>
  )
}
