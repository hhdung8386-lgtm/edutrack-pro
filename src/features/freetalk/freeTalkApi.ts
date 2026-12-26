import { getFunctions, httpsCallable } from 'firebase/functions'
import app from '@/lib/firebase'
import type { FreeTalkCall, FreeTalkHistoryCall, FreeTalkPresence } from '@/features/freetalk/freeTalkLogic'

const functions = getFunctions(app, 'asia-southeast1')

export interface FreeTalkClassBusy {
  kind: 'teaching' | 'upcoming'
  minutes: number
}

export interface FreeTalkDeskState {
  presence: FreeTalkPresence | null
  classBusy?: FreeTalkClassBusy | null
  incomingCalls: FreeTalkCall[]
  activeCalls: FreeTalkCall[]
  serverNow: string
}

const getDeskState = httpsCallable<Record<string, unknown>, FreeTalkDeskState>(functions, 'meet123GetDeskState')
const setPresence = httpsCallable<Record<string, unknown>, { presence: FreeTalkPresence }>(functions, 'meet123SetTeacherPresence')
const respondCall = httpsCallable<Record<string, unknown>, { call: FreeTalkCall; hostJoinUrl: string | null }>(functions, 'meet123RespondInstantCall')
const getTeacherCalls = httpsCallable<Record<string, unknown>, FreeTalkHistory>(functions, 'meet123GetTeacherCalls')

export interface FreeTalkHistory {
  today: { minutes: number; calls: number; missed: number }
  total: number
  calls: FreeTalkHistoryCall[]
}

/** callsOnly: chỉ đọc cuộc gọi đang đổ chuông / đang diễn ra, dùng cho lượt hỏi định kỳ. */
export async function loadFreeTalkDesk(callsOnly: boolean): Promise<FreeTalkDeskState> {
  const { data } = await getDeskState({ callsOnly, includeRecent: false, includeTeachers: false })
  return data
}

export async function saveFreeTalkPresence(mode: 'online' | 'offline', heartbeat = false): Promise<FreeTalkPresence> {
  const { data } = await setPresence({ mode, ...(heartbeat ? { heartbeat: true } : {}) })
  return data.presence
}

export async function answerFreeTalkCall(callId: string, decision: 'accept' | 'decline' | 'end') {
  const { data } = await respondCall({ callId, decision })
  return data
}

export async function loadFreeTalkHistory(): Promise<FreeTalkHistory> {
  const { data } = await getTeacherCalls({})
  return data
}
