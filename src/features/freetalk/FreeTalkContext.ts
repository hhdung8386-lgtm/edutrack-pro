import { createContext, useContext } from 'react'
import type { FreeTalkClassBusy } from '@/features/freetalk/freeTalkApi'
import type { FreeTalkCall, FreeTalkPresence } from '@/features/freetalk/freeTalkLogic'

export interface FreeTalkValue {
  /** loading: chưa biết; error: chưa nối được máy chủ cuộc gọi. */
  status: 'loading' | 'ready' | 'error'
  presence: FreeTalkPresence
  classBusy: FreeTalkClassBusy | null
  incoming: FreeTalkCall | null
  active: FreeTalkCall | null
  clockOffsetMs: number
  saving: boolean
  answering: 'accept' | 'decline' | 'end' | null
  /** Tăng lên mỗi khi một cuộc gọi vừa kết thúc, để các trang tải lại số liệu. */
  revision: number
  setOnline: (online: boolean) => void
  accept: (call: FreeTalkCall) => void
  decline: (call: FreeTalkCall) => void
  rejoin: (call: FreeTalkCall) => void
  end: (call: FreeTalkCall) => void
  retry: () => void
}

export const FreeTalkContext = createContext<FreeTalkValue | null>(null)

export function useFreeTalkContext(): FreeTalkValue {
  const value = useContext(FreeTalkContext)
  if (!value) throw new Error('useFreeTalkContext must be used inside TeacherLayout')
  return value
}
