import { useEffect, useState } from 'react'
import { loadFreeTalkHistory, type FreeTalkHistory } from '@/features/freetalk/freeTalkApi'
import { useFreeTalkContext } from '@/features/freetalk/FreeTalkContext'

/** Lịch sử + số liệu hôm nay; tự tải lại khi một cuộc gọi vừa kết thúc. */
export function useFreeTalkHistory() {
  const { revision } = useFreeTalkContext()
  const [retryCount, setRetryCount] = useState(0)
  const [result, setResult] = useState<{ data: FreeTalkHistory | null; failed: boolean }>({ data: null, failed: false })

  useEffect(() => {
    let alive = true
    loadFreeTalkHistory()
      .then((data) => { if (alive) setResult({ data, failed: false }) })
      .catch((error) => {
        console.warn('[freetalk] history unavailable', error)
        if (alive) setResult((current) => ({ data: current.data, failed: current.data === null }))
      })
    return () => { alive = false }
  }, [retryCount, revision])

  return {
    data: result.data,
    failed: result.failed,
    retry: () => { setResult({ data: null, failed: false }); setRetryCount((value) => value + 1) },
  }
}
