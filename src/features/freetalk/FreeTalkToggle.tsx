import { Loader2, RefreshCw } from 'lucide-react'
import { useLanguageStore } from '@/stores/languageStore'
import { useFreeTalkContext } from '@/features/freetalk/FreeTalkContext'

/** Công tắc online/offline trong menu gia sư (sidebar, sidebar thu gọn, menu mobile). */
export function FreeTalkToggle({ collapsed = false }: { collapsed?: boolean }) {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const { status, presence, saving, active, setOnline, retry } = useFreeTalkContext()

  const inCall = active !== null
  const online = presence.state === 'online' || inCall || presence.state === 'busy'
  const title = status === 'error'
    ? L('Chưa kết nối được', 'Not connected')
    : inCall || presence.state === 'busy'
      ? L('Đang trong cuộc gọi', 'In a call')
      : online ? L('Đang online', 'Online') : L('Đang offline', 'Offline')
  const hint = status === 'error'
    ? L('Bấm để thử lại', 'Press to try again')
    : inCall || presence.state === 'busy'
      ? L('Học viên khác chưa gọi được', 'Other students cannot call yet')
      : online ? L('Sẵn sàng nhận cuộc gọi', 'Ready to take calls') : L('Bật để nhận cuộc gọi', 'Turn on to take calls')
  const dot = status === 'error' ? 'bg-rose-500' : inCall || presence.state === 'busy' ? 'bg-amber-500' : online ? 'bg-emerald-500' : 'bg-slate-400'
  const disabled = saving || status === 'loading' || inCall
  const onClick = () => (status === 'error' ? retry() : setOnline(!online))

  if (collapsed) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={online}
        aria-label={`FreeTalk: ${title}`}
        title={`FreeTalk: ${title}. ${hint}`}
        disabled={disabled}
        onClick={onClick}
        className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-white shadow-sm transition hover:bg-brand-50 disabled:cursor-not-allowed"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin text-brand-800" /> : <span className={`h-3 w-3 rounded-full ${dot}`} />}
      </button>
    )
  }

  return (
    <button
      type="button"
      role="switch"
      aria-checked={online}
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-3 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm ring-1 ring-slate-900/5 transition hover:bg-brand-50 disabled:cursor-not-allowed"
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2 text-[13px] font-black text-slate-900">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} />
          {title}
        </span>
        <span className="mt-0.5 block text-[11px] font-semibold leading-snug text-slate-500">{hint}</span>
      </span>
      {status === 'error' ? (
        <RefreshCw className="h-5 w-5 shrink-0 text-slate-500" />
      ) : (
        <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${online ? (inCall || presence.state === 'busy' ? 'bg-amber-500' : 'bg-emerald-500') : 'bg-slate-300'} ${status === 'loading' ? 'opacity-50' : ''}`}>
          <span className={`absolute left-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-white shadow transition-transform ${online ? 'translate-x-5' : ''}`}>
            {saving && <Loader2 className="h-3 w-3 animate-spin text-slate-500" />}
          </span>
        </span>
      )}
    </button>
  )
}
