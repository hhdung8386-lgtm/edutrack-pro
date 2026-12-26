import { Clock, Loader2, Phone, PhoneCall, RefreshCw } from 'lucide-react'
import { useFreeTalkContext } from '@/features/freetalk/FreeTalkContext'
import { useFreeTalkHistory } from '@/features/freetalk/useFreeTalkHistory'
import { useLanguageStore } from '@/stores/languageStore'

export function FreeTalkPage() {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const { status, presence, classBusy, active, saving, setOnline, retry } = useFreeTalkContext()
  const history = useFreeTalkHistory()

  const inCall = active !== null || presence.state === 'busy'
  const online = presence.state === 'online' || inCall
  const number = (value: number | undefined) => (value === undefined
    ? (history.failed ? '—' : '…')
    : value.toLocaleString(lang === 'en' ? 'en-US' : 'vi-VN'))

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header>
        <h1 className="text-2xl font-black text-slate-900">FreeTalk</h1>
        <p className="mt-1 text-sm text-slate-500">{L('Quản lý cuộc gọi trực tuyến', 'Manage your live calls')}</p>
      </header>

      <section className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className={`mt-1.5 h-3.5 w-3.5 shrink-0 rounded-full ${status === 'error' ? 'bg-rose-500' : inCall ? 'bg-amber-500' : online ? 'bg-emerald-500' : 'bg-slate-400'}`} />
          <div>
            <h2 className="text-lg font-black text-slate-900">
              {status === 'loading'
                ? L('Đang kiểm tra trạng thái…', 'Checking your status…')
                : status === 'error'
                  ? L('Chưa kết nối được hệ thống gọi', 'Could not reach the call system')
                  : inCall
                    ? L('Bạn đang trong cuộc gọi', 'You are in a call')
                    : online ? L('Bạn đang online', 'You are online') : L('Bạn đang offline', 'You are offline')}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {status === 'error'
                ? L('Kiểm tra mạng rồi bấm Thử lại.', 'Check your connection, then press Try again.')
                : inCall
                  ? L('Học viên khác sẽ gọi được khi cuộc gọi này kết thúc.', 'Other students can call once this call ends.')
                  : online
                    ? L('Học viên có thể gọi trực tiếp cho bạn ngay bây giờ. Hãy giữ trang này mở để nhận cuộc gọi.', 'Students can call you right now. Keep this page open to receive calls.')
                    : L('Học viên chưa gọi được cho bạn. Chuyển sang online khi bạn sẵn sàng.', 'Students cannot call you. Go online when you are ready.')}
            </p>
            {status === 'ready' && online && !inCall && classBusy && (
              <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
                {classBusy.kind === 'teaching'
                  ? L('Bạn đang trong giờ dạy theo lịch, nên học viên tạm chưa gọi được.', 'You have a scheduled class now, so students cannot call you yet.')
                  : L(`Bạn có lớp sau ${classBusy.minutes} phút nữa, nên học viên tạm chưa gọi được.`, `You have a class in ${classBusy.minutes} min, so students cannot call you for now.`)}
              </p>
            )}
          </div>
        </div>
        {status === 'error' ? (
          <button type="button" onClick={retry} className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">
            <RefreshCw className="h-4 w-4" /> {L('Thử lại', 'Try again')}
          </button>
        ) : (
          <button
            type="button"
            disabled={saving || status !== 'ready' || active !== null}
            onClick={() => setOnline(!online)}
            className={`inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${online ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {online ? L('Chuyển sang Offline', 'Go offline') : L('Chuyển sang Online', 'Go online')}
          </button>
        )}
      </section>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard icon={<Clock className="h-6 w-6" />} label={L('Phút dạy hôm nay', 'Minutes today')} value={number(history.data?.today.minutes)} unit={L('phút', 'min')} />
        <StatCard icon={<PhoneCall className="h-6 w-6" />} label={L('Cuộc gọi hôm nay', 'Calls today')} value={number(history.data?.today.calls)} unit={L('cuộc gọi', 'calls')} />
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="text-base font-black text-slate-900">{L('Cuộc gọi đến', 'Incoming calls')}</h2>
        <div className="flex flex-col items-center px-4 py-10 text-center">
          <span className={`flex h-16 w-16 items-center justify-center rounded-full ${online ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400'}`}>
            <Phone className="h-7 w-7" />
          </span>
          <p className="mt-4 text-sm font-semibold text-slate-600">
            {online
              ? L('Đang chờ học viên gọi…', 'Waiting for students to call…')
              : L('Chuyển sang online để nhận cuộc gọi.', 'Go online to receive calls.')}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            {L(
              'Khi có cuộc gọi, màn hình sẽ hiện thông báo và đổ chuông. Bạn có 30 giây để nhận.',
              'When a student calls, a pop-up appears and rings. You have 30 seconds to answer.',
            )}
          </p>
        </div>
      </section>
    </div>
  )
}

function StatCard({ icon, label, value, unit }: { icon: React.ReactNode; label: string; value: string; unit: string }) {
  return (
    <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-100 text-brand-800">{icon}</span>
      <div>
        <p className="text-sm font-semibold text-slate-500">{label}</p>
        <p className="mt-0.5 text-2xl font-black tabular-nums text-slate-900">{value} <span className="text-sm font-bold text-slate-500">{unit}</span></p>
      </div>
    </div>
  )
}
