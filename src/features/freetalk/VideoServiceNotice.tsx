import { useEffect, useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { useLanguageStore } from '@/stores/languageStore'
import { useFreeTalkContext } from '@/features/freetalk/FreeTalkContext'
import { watchVideoService } from '@/features/freetalk/videoService'

/** Báo gia sư đang nhận cuộc gọi FreeTalk rằng phòng video không mở được. */
export function VideoServiceNotice() {
  const { presence, incoming, active } = useFreeTalkContext()
  const receivesCalls = presence.state !== 'offline' || incoming !== null || active !== null
  return receivesCalls ? <WatchedNotice /> : null
}

function WatchedNotice() {
  const { lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const [down, setDown] = useState(false)
  useEffect(() => watchVideoService(setDown), [])
  if (!down) return null

  return (
    <div role="alert" className="mx-auto mb-4 flex max-w-4xl items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm">
      <TriangleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-black">{L('Phòng học video đang gặp sự cố', 'The video classroom is having problems')}</p>
        <p className="mt-0.5 leading-relaxed">
          {L(
            'Cuộc gọi FreeTalk lúc này có thể không kết nối được. Bạn nên tạm chuyển sang Offline. Thông báo này tự mất khi dịch vụ chạy lại.',
            'FreeTalk calls may not connect right now. We suggest switching to Offline for the moment. This message disappears when the service is back.',
          )}
        </p>
      </div>
    </div>
  )
}
