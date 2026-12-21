import { useEffect, useState } from 'react'
import { collection, doc, runTransaction, serverTimestamp } from 'firebase/firestore'
import { PhoneCall, Plus, Trash2 } from 'lucide-react'
import { db } from '@/lib/firebase'
import type { FreeTalkBatch, Student } from '@/types'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { toast } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'

/**
 * Phút gọi (Free Talk) của học viên — quỹ tách riêng hoàn toàn khỏi kim cương / khóa học.
 * Học viên dùng phút này để gọi gia sư trên web Top Teacher (Meet123).
 *
 * Nguồn sự thật giống backend Meet123 (meet123LookupStudentFreeTalk):
 *   tổng = freetalkTotalMinutes (admin cộng ở đây)
 *   đã dùng = max(freetalkUsedMinutes, tổng thời lượng các cuộc gọi đã nhận máy)
 *   còn lại = tổng − đã dùng
 * Vì vậy admin chỉ cộng/trừ TỔNG; số đã dùng do cuộc gọi tự ghi nhận, không sửa tay.
 */

const LOOKUP_URL = 'https://asia-southeast1-edutrack-pro-78f59.cloudfunctions.net/meet123LookupStudentFreeTalk'
const QUICK_MINUTES = [25, 50, 100, 120, 300] as const

export interface CallMinutesSummary {
  total: number
  used: number
  remaining: number
  /** true = đã đối chiếu với lịch sử cuộc gọi Meet123; false = chỉ theo số lưu trên hồ sơ. */
  live: boolean
}

const nonNegInt = (raw: unknown) => {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/** Cùng công thức extractStudentFreeTalkMinutes của Meet123 (chỉ theo hồ sơ). */
function storedSummary(student: Pick<Student, 'freetalkTotalMinutes' | 'freetalkUsedMinutes' | 'freetalkRemainingMinutes'>) {
  const total = nonNegInt(student.freetalkTotalMinutes)
  const used = nonNegInt(student.freetalkUsedMinutes)
  const explicit = Number(student.freetalkRemainingMinutes)
  const hasExplicit = student.freetalkRemainingMinutes !== undefined && student.freetalkRemainingMinutes !== null && Number.isFinite(explicit) && explicit >= 0
  const remaining = hasExplicit ? Math.floor(explicit) : Math.max(0, total - used)
  return { total: Math.max(total, remaining + used), used, remaining, hasExplicit }
}

export function useCallMinutesSummary(student: Student | null): CallMinutesSummary {
  const [live, setLive] = useState<{ key: string; total: number; used: number; remaining: number } | null>(null)
  const code = student?.code?.trim() || ''
  const key = `${code}|${student?.freetalkTotalMinutes ?? ''}|${student?.freetalkRemainingMinutes ?? ''}|${student?.freetalkBatches?.length ?? 0}`

  useEffect(() => {
    if (!code) return
    let alive = true
    fetch(`${LOOKUP_URL}?code=${encodeURIComponent(code)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!alive || !data?.student) return
        setLive({
          key,
          total: nonNegInt(data.student.freetalkTotalMinutes),
          used: nonNegInt(data.student.freetalkUsedMinutes),
          remaining: nonNegInt(data.student.freetalkRemainingMinutes),
        })
      })
      .catch(() => undefined)
    return () => { alive = false }
  }, [code, key])

  if (live && live.key === key) return { total: live.total, used: live.used, remaining: live.remaining, live: true }
  const stored = student ? storedSummary(student) : { total: 0, used: 0, remaining: 0 }
  return { total: stored.total, used: stored.used, remaining: stored.remaining, live: false }
}

function todayISO() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function displayDate(iso: string) {
  const [year, month, day] = iso.split('-')
  return year && month && day ? `${day}/${month}/${year}` : iso
}

const fmt = (n: number) => n.toLocaleString('vi-VN')

/** Badge trên đầu trang chi tiết học viên. */
export function CallMinutesBadge({ summary }: { summary: CallMinutesSummary }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-xl border border-emerald-100 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900">
      <PhoneCall className="h-4 w-4 text-emerald-600" />
      <span>{fmt(summary.remaining)} / {fmt(summary.total)} phút gọi</span>
    </div>
  )
}

/** Khối "Phút gọi" trong mục Quyền học: tổng / đã dùng / còn lại + từng đợt cộng. */
export function StudentCallMinutesPanel({ student, summary, onAdd }: { student: Student; summary: CallMinutesSummary; onAdd: () => void }) {
  const { user } = useAuthStore()
  const [deletingId, setDeletingId] = useState('')
  const batches = Array.isArray(student.freetalkBatches) ? student.freetalkBatches : []

  const handleDelete = async (batch: FreeTalkBatch) => {
    const minutes = nonNegInt(batch.minutes)
    if (summary.total - minutes < summary.used) {
      toast.error(`Không xoá được: học viên đã dùng ${fmt(summary.used)} phút, xoá đợt này tổng sẽ thấp hơn số đã dùng.`)
      return
    }
    if (!window.confirm(`Xoá đợt "${batch.content}" (${fmt(minutes)} phút gọi)?`)) return
    setDeletingId(batch.id)
    try {
      const studentRef = doc(db, 'students', student.id)
      const logRef = doc(collection(db, 'adminLogs'))
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(studentRef)
        if (!snap.exists()) throw new Error('Không tìm thấy học viên')
        const current = snap.data() as Student
        const list = Array.isArray(current.freetalkBatches) ? current.freetalkBatches : []
        const target = list.find((item) => item.id === batch.id)
        if (!target) throw new Error('Đợt phút gọi này không còn tồn tại')
        const before = storedSummary(current)
        const nextTotal = before.total - nonNegInt(target.minutes)
        if (nextTotal < Math.max(before.used, summary.used)) throw new Error('Tổng phút sau khi xoá sẽ thấp hơn số phút đã gọi')
        const patch: Record<string, unknown> = {
          freetalkTotalMinutes: nextTotal,
          freetalkBatches: list.filter((item) => item.id !== batch.id),
          updatedAt: serverTimestamp(),
        }
        if (before.hasExplicit) patch.freetalkRemainingMinutes = Math.max(0, before.remaining - nonNegInt(target.minutes))
        tx.update(studentRef, patch)
        tx.set(logRef, {
          adminId: user?.uid || '',
          action: 'DELETE_FREETALK_MINUTES',
          targetType: 'student',
          targetId: student.id,
          changes: { deletedBatch: target, freetalkTotalBefore: before.total, freetalkTotalAfter: nextTotal },
          createdAt: serverTimestamp(),
        })
      })
      toast.success('Đã xoá đợt phút gọi')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không thể xoá đợt phút gọi')
    } finally {
      setDeletingId('')
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-[0_20px_55px_-44px_rgba(6,95,70,0.5)]">
      <div className="flex flex-wrap items-center gap-3 border-b border-emerald-100 bg-emerald-50/60 px-4 py-3.5 sm:px-5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white text-emerald-600 ring-1 ring-emerald-100"><PhoneCall className="h-4.5 w-4.5" /></span>
        <h3 className="font-extrabold text-slate-950">Phút gọi (Free Talk)</h3>
        <span className="rounded-md bg-white px-2 py-0.5 text-xs font-black text-emerald-700 ring-1 ring-emerald-100">{batches.length}</span>
        <button type="button" onClick={onAdd} className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-bold text-emerald-700 transition hover:bg-emerald-50 focus:outline-none focus:ring-2 focus:ring-emerald-300">
          <Plus className="h-3.5 w-3.5" />Thêm phút gọi
        </button>
      </div>
      <div className="grid grid-cols-3 divide-x divide-slate-100 border-b border-slate-100 text-center">
        {[
          { label: 'Tổng phút', value: summary.total, tone: 'text-slate-900' },
          { label: 'Đã gọi', value: summary.used, tone: 'text-amber-700' },
          { label: 'Còn lại', value: summary.remaining, tone: 'text-emerald-700' },
        ].map((item) => (
          <div key={item.label} className="px-3 py-3">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
            <p className={`mt-0.5 text-lg font-black tabular-nums ${item.tone}`}>{fmt(item.value)}</p>
          </div>
        ))}
      </div>
      {batches.length > 0 ? (
        <div className="divide-y divide-slate-100">
          {batches.map((batch) => (
            <article key={batch.id} className="grid gap-2 px-4 py-3.5 sm:grid-cols-[1.3fr_0.7fr_1.3fr_auto] sm:items-center sm:px-5">
              <p className="text-sm font-extrabold text-slate-900">{batch.content}</p>
              <p className="text-sm font-black tabular-nums text-emerald-700">+{fmt(nonNegInt(batch.minutes))} phút</p>
              <div>
                <p className="text-xs font-semibold text-slate-700">{batch.note || 'Không có ghi chú'}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">Ngày ghi nhận: {batch.date}</p>
              </div>
              <button
                type="button"
                disabled={deletingId === batch.id}
                onClick={() => void handleDelete(batch)}
                className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-lg border border-rose-100 bg-rose-50 px-3 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                aria-label={`Xoá ${batch.content}`}
              >
                <Trash2 className="h-3.5 w-3.5" />Xoá
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="px-5 py-6 text-center text-sm font-medium text-slate-500">
          {summary.total > 0 ? 'Phút gọi được cộng trước đây (chưa có chi tiết từng đợt).' : 'Chưa có phút gọi nào. Bấm “Thêm phút gọi” để cộng phút cho học viên gọi gia sư trên Top Teacher.'}
        </div>
      )}
      {!summary.live && (
        <p className="border-t border-slate-100 px-5 py-2 text-[11px] text-slate-400">Chưa đối chiếu được với lịch sử cuộc gọi — số “Đã gọi” đang theo hồ sơ.</p>
      )}
    </section>
  )
}

/** Modal cộng phút gọi: chỉ tăng TỔNG, ghi đợt + adminLogs trong cùng 1 transaction. */
export function AddCallMinutesModal({ student, summary, onClose }: { student: Student; summary: CallMinutesSummary; onClose: () => void }) {
  const { user } = useAuthStore()
  const existingCount = Array.isArray(student.freetalkBatches) ? student.freetalkBatches.length : 0
  const [minutes, setMinutes] = useState('120')
  const [content, setContent] = useState(`Nạp phút gọi đợt ${existingCount + 1}`)
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const minutesValue = Number(minutes)
  const validMinutes = Number.isInteger(minutesValue) && minutesValue >= 1 && minutesValue <= 10000

  const submit = async () => {
    if (!validMinutes) { setError('Số phút phải là số nguyên từ 1 đến 10.000'); return }
    if (content.trim().length < 2) { setError('Nhập nội dung đợt cộng phút'); return }
    if (!date) { setError('Chọn ngày ghi nhận'); return }
    setError('')
    setSaving(true)
    try {
      const studentRef = doc(db, 'students', student.id)
      const logRef = doc(collection(db, 'adminLogs'))
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(studentRef)
        if (!snap.exists()) throw new Error('Không tìm thấy học viên')
        const current = snap.data() as Student
        const before = storedSummary(current)
        const nextTotal = before.total + minutesValue
        const batch: FreeTalkBatch = {
          id: logRef.id,
          minutes: minutesValue,
          content: content.trim().slice(0, 120),
          date: displayDate(date),
          note: note.trim().slice(0, 200),
          addedBy: user?.email || user?.uid || '',
        }
        const list = Array.isArray(current.freetalkBatches) ? current.freetalkBatches : []
        const patch: Record<string, unknown> = {
          freetalkTotalMinutes: nextTotal,
          freetalkBatches: [...list, batch],
          updatedAt: serverTimestamp(),
        }
        // Hồ sơ cũ có lưu sẵn "còn lại" thì cộng theo, để công thức của Meet123 vẫn khớp.
        if (before.hasExplicit) patch.freetalkRemainingMinutes = before.remaining + minutesValue
        tx.update(studentRef, patch)
        tx.set(logRef, {
          adminId: user?.uid || '',
          action: 'ADD_FREETALK_MINUTES',
          targetType: 'student',
          targetId: student.id,
          changes: { minutesAdded: minutesValue, content: batch.content, date: batch.date, note: batch.note, freetalkTotalBefore: before.total, freetalkTotalAfter: nextTotal },
          createdAt: serverTimestamp(),
        })
      })
      toast.success(`Đã thêm ${fmt(minutesValue)} phút gọi cho ${student.name}`)
      onClose()
    } catch (err) {
      console.error(err)
      toast.error(err instanceof Error ? err.message : 'Không thể thêm phút gọi')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Thêm phút gọi"
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={saving}>Hủy</Button>
          <Button onClick={() => void submit()} loading={saving}><PhoneCall className="h-4 w-4" />Xác nhận thêm phút</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm">
          <div>
            <p className="font-bold text-slate-900">{student.name}</p>
            <p className="font-mono text-xs text-slate-500">Mã HV: {student.code}</p>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">Còn lại</p>
            <p className="text-base font-black tabular-nums text-emerald-800">{fmt(summary.remaining)} phút</p>
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">Số phút gọi thêm *</label>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {QUICK_MINUTES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setMinutes(String(preset))}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${minutesValue === preset ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300'}`}
              >
                +{preset} phút
              </button>
            ))}
          </div>
          <Input type="number" min={1} step={1} value={minutes} onChange={(e) => setMinutes(e.target.value)} aria-label="Số phút gọi thêm" />
          <p className="mt-1.5 text-xs font-semibold text-emerald-700">
            Sau khi thêm: còn {fmt(summary.remaining + (validMinutes ? minutesValue : 0))} / {fmt(summary.total + (validMinutes ? minutesValue : 0))} phút để gọi gia sư trên Top Teacher.
          </p>
        </div>

        <Input label="Nội dung *" value={content} onChange={(e) => setContent(e.target.value)} maxLength={120} />
        <Input type="date" label="Ngày ghi nhận *" value={date} onChange={(e) => setDate(e.target.value)} />
        <Input label="Ghi chú (không bắt buộc)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="VD: Gói Free Talk tháng 12" />
        {error && <p className="text-sm font-medium text-rose-600">{error}</p>}
      </div>
    </Modal>
  )
}
