// Báo phụ huynh/học viên SẮP HẾT / ĐÃ HẾT buổi qua Zalo.
//
// Zalo không cho web tự gửi tin vào Zalo cá nhân, nên trang này làm phần việc
// tốn thời gian nhất cho giáo vụ: lọc đúng học viên cần báo, soạn sẵn tin theo
// số buổi thật, mở thẳng khung chat Zalo theo SĐT phụ huynh, và ghi lại ai đã
// báo lúc nào để không báo trùng / không bỏ sót.
//
// Dữ liệu: đọc 1 lần các học viên `status == 'active'` (không listener), chỉ
// ghi DUY NHẤT field `lowSessionNotice` trên hồ sơ học viên khi bấm "Đã gửi".
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { collection, doc, getDocs, query, updateDoc, where } from 'firebase/firestore'
import {
  BellRing,
  CheckCircle2,
  Copy,
  ExternalLink,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  UserRound,
} from 'lucide-react'
import { db } from '@/lib/firebase'
import type { Student } from '@/types'
import { useAuthStore } from '@/stores/authStore'
import { toast } from '@/stores/toastStore'
import { Card } from '@/components/ui/Card'
import { Modal } from '@/components/ui/Modal'
import { EmptyState } from '@/components/shared/EmptyState'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { getSessionLevel, LOW_SESSION_THRESHOLD } from '@/lib/constants'
import { getStudentPackageMinuteSummary } from '@/lib/studentMinutes'
import { isGroupClass } from '@/lib/groupClasses'
import { copyTextToClipboard } from '@/lib/lessonShare'
import {
  buildLowSessionMessage,
  getLowSessionNoticeState,
  LOW_SESSION_RENOTIFY_DAYS,
  normalizeVietnamPhone,
  remainingSessionsFromMinutes,
  zaloChatUrl,
  type LowSessionLevel,
  type LowSessionNoticeRecord,
  type LowSessionNoticeState,
} from '@/lib/lowSessionNotice'

interface LowSessionRow {
  student: Student
  remainingMinutes: number
  remainingSessions: number
  level: LowSessionLevel
  phone: string | null
  noticeState: LowSessionNoticeState
  notice: LowSessionNoticeRecord | null
}

type NoticeFilter = 'todo' | 'notified' | 'all'
type LevelFilter = 'all' | LowSessionLevel

const NOTICE_FILTERS: Array<{ value: NoticeFilter; label: string }> = [
  { value: 'todo', label: 'Cần báo' },
  { value: 'notified', label: 'Đã báo' },
  { value: 'all', label: 'Tất cả' },
]

const LEVEL_FILTERS: Array<{ value: LevelFilter; label: string }> = [
  { value: 'all', label: 'Mọi mức' },
  { value: 'out', label: 'Đã hết buổi' },
  { value: 'low', label: `Còn 1–${LOW_SESSION_THRESHOLD} buổi` },
]

function formatDateTime(iso: string) {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.day}/${parts.month} ${parts.hour}:${parts.minute}`
}

function buildRow(student: Student, now: Date): LowSessionRow | null {
  if (student.status !== 'active' || isGroupClass(student)) return null
  const remainingMinutes = Math.max(0, getStudentPackageMinuteSummary(student).remainingMinutes)
  const remainingSessions = remainingSessionsFromMinutes(remainingMinutes)
  const sessionLevel = getSessionLevel(remainingSessions)
  if (sessionLevel === 'ok') return null
  const level: LowSessionLevel = sessionLevel
  const { state, record } = getLowSessionNoticeState(student.lowSessionNotice, { remainingSessions, level }, now)
  return {
    student,
    remainingMinutes,
    remainingSessions,
    level,
    phone: normalizeVietnamPhone(student.parentPhone),
    noticeState: state,
    notice: record,
  }
}

export function LowSessionNoticesPage() {
  const user = useAuthStore((state) => state.user)
  const [students, setStudents] = useState<Student[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [loadedAt, setLoadedAt] = useState<Date>(() => new Date())
  const [search, setSearch] = useState('')
  const [noticeFilter, setNoticeFilter] = useState<NoticeFilter>('todo')
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('all')
  const [composing, setComposing] = useState<LowSessionRow | null>(null)

  const [reloadKey, setReloadKey] = useState(0)
  const load = useCallback(() => {
    setLoading(true)
    setReloadKey((value) => value + 1)
  }, [])

  // Đọc 1 lần (không listener) để không phát sinh đọc liên tục khi để trang mở.
  useEffect(() => {
    let active = true
    getDocs(query(collection(db, 'students'), where('status', '==', 'active')))
      .then((snapshot) => {
        if (!active) return
        setStudents(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as Student)))
        setLoadedAt(new Date())
        setLoadError('')
      })
      .catch((error) => {
        console.error('[low-session-notices] load failed', error)
        if (active) setLoadError('Không tải được danh sách học viên. Vui lòng kiểm tra quyền truy cập hoặc thử lại.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [reloadKey])

  const rows = useMemo(() => {
    return students
      .map((student) => buildRow(student, loadedAt))
      .filter((row): row is LowSessionRow => row !== null)
      // Đã hết buổi lên trước, rồi ít buổi trước.
      .sort((a, b) => a.remainingMinutes - b.remainingMinutes || a.student.name.localeCompare(b.student.name, 'vi'))
  }, [students, loadedAt])

  const filteredRows = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase('vi')
    return rows.filter((row) => {
      const matchesNotice = noticeFilter === 'all'
        || (noticeFilter === 'todo' ? row.noticeState !== 'notified' : row.noticeState === 'notified')
      const matchesLevel = levelFilter === 'all' || row.level === levelFilter
      const matchesSearch = !keyword
        || row.student.name.toLocaleLowerCase('vi').includes(keyword)
        || (row.student.code || '').toLocaleLowerCase('vi').includes(keyword)
        || (row.student.parentPhone || '').toLocaleLowerCase('vi').includes(keyword)
      return matchesNotice && matchesLevel && matchesSearch
    })
  }, [levelFilter, noticeFilter, rows, search])

  const counts = useMemo(() => ({
    out: rows.filter((row) => row.level === 'out').length,
    low: rows.filter((row) => row.level === 'low').length,
    todo: rows.filter((row) => row.noticeState !== 'notified').length,
    noPhone: rows.filter((row) => !row.phone).length,
  }), [rows])

  const markNotified = useCallback(async (row: LowSessionRow) => {
    const record: LowSessionNoticeRecord = {
      lastNotifiedAt: new Date().toISOString(),
      remainingSessionsAtNotice: row.remainingSessions,
      remainingMinutesAtNotice: row.remainingMinutes,
      level: row.level,
      channel: 'zalo',
      notifiedByUid: user?.uid || '',
      notifiedByName: user?.displayName || user?.email || '',
      count: (Number(row.student.lowSessionNotice?.count) || 0) + 1,
    }
    // Chỉ ghi đúng 1 field; không đụng quỹ phút, trạng thái hay dữ liệu khác.
    await updateDoc(doc(db, 'students', row.student.id), { lowSessionNotice: record })
    setStudents((current) => current.map((student) => (
      student.id === row.student.id ? { ...student, lowSessionNotice: record } : student
    )))
  }, [user])

  return (
    <div className="space-y-6 pt-2 lg:pt-6">
      <section className="overflow-hidden rounded-3xl border border-sky-200 bg-sky-50 px-5 py-5 sm:px-6">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#0068FF] text-white shadow-sm shadow-sky-200">
              <BellRing className="h-6 w-6" />
            </span>
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-sky-700">Gia hạn gói học</p>
              <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-950">Báo sắp hết buổi qua Zalo</h1>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
                Học viên đang học còn từ {LOW_SESSION_THRESHOLD} buổi (25 phút) trở xuống, đã tính cả buổi đã đặt lịch.
                Bấm <strong>Soạn tin</strong> để copy tin nhắn và mở thẳng Zalo của phụ huynh.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 self-start rounded-xl border border-sky-200 bg-white px-4 text-sm font-semibold text-sky-800 transition-colors hover:bg-sky-100 disabled:opacity-60 lg:self-center"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Cần báo" value={counts.todo} tone="text-sky-700" />
          <StatTile label="Đã hết buổi" value={counts.out} tone="text-rose-600" />
          <StatTile label={`Còn 1–${LOW_SESSION_THRESHOLD} buổi`} value={counts.low} tone="text-amber-600" />
          <StatTile label="Thiếu SĐT hợp lệ" value={counts.noPhone} tone="text-slate-700" />
        </div>
      </section>

      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            <SegmentGroup options={NOTICE_FILTERS} value={noticeFilter} onChange={setNoticeFilter} />
            <SegmentGroup options={LEVEL_FILTERS} value={levelFilter} onChange={setLevelFilter} />
          </div>
          <label className="relative block w-full lg:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Tìm tên, mã HV, SĐT"
              className="min-h-[40px] w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
            />
          </label>
        </div>
      </Card>

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner /></div>
      ) : loadError ? (
        <Card className="border-rose-200 bg-rose-50 p-5 text-sm font-medium text-rose-700">{loadError}</Card>
      ) : filteredRows.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-8 w-8" />}
          title={noticeFilter === 'todo' ? 'Không còn học viên cần báo' : 'Không có học viên phù hợp'}
          description={noticeFilter === 'todo'
            ? 'Tất cả học viên sắp hết buổi đã được báo. Danh sách tự hiện lại khi tới hạn nhắc lại.'
            : 'Thử đổi bộ lọc hoặc từ khoá tìm kiếm.'}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-xs font-medium text-slate-500">{filteredRows.length} học viên</p>
          {filteredRows.map((row) => (
            <LowSessionRowCard key={row.student.id} row={row} onCompose={() => setComposing(row)} />
          ))}
        </div>
      )}

      {composing && (
        <ComposeDialog
          key={composing.student.id}
          row={composing}
          onClose={() => setComposing(null)}
          onMarkNotified={async () => {
            try {
              await markNotified(composing)
              toast.success(`Đã ghi nhận báo ${composing.student.name}`)
              setComposing(null)
            } catch (error) {
              console.error('[low-session-notices] mark failed', error)
              toast.error('Không lưu được trạng thái đã báo. Vui lòng thử lại.')
            }
          }}
        />
      )}
    </div>
  )
}

function StatTile({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-2xl border border-white bg-white/80 px-4 py-3">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      <p className={`mt-1 text-2xl font-black ${tone}`}>{value}</p>
    </div>
  )
}

function SegmentGroup<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`min-h-[36px] rounded-lg px-3 text-sm font-semibold transition-colors ${
            value === option.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

function NoticeBadge({ row }: { row: LowSessionRow }) {
  if (row.noticeState === 'never') {
    return <span className="rounded-full bg-sky-100 px-2.5 py-1 text-xs font-bold text-sky-800">Chưa báo</span>
  }
  const when = row.notice ? formatDateTime(row.notice.lastNotifiedAt) : ''
  if (row.noticeState === 'due_again') {
    return (
      <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">
        Nên nhắc lại{when ? ` · báo lần trước ${when}` : ''}
      </span>
    )
  }
  return (
    <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800">
      Đã báo {when}{row.notice?.notifiedByName ? ` · ${row.notice.notifiedByName}` : ''}
    </span>
  )
}

function LowSessionRowCard({ row, onCompose }: { row: LowSessionRow; onCompose: () => void }) {
  const { student } = row
  return (
    <Card className="p-4">
      <div className="flex flex-col gap-4 md:flex-row md:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className={`flex h-12 w-14 shrink-0 flex-col items-center justify-center rounded-xl ${
            row.level === 'out' ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'
          }`}
          >
            <span className="text-lg font-black leading-none">{row.remainingSessions}</span>
            <span className="mt-0.5 text-[10px] font-bold uppercase">buổi</span>
          </div>
          <div className="min-w-0">
            <Link
              to={`/admin/students/${student.id}`}
              className="block truncate font-bold text-slate-900 hover:text-sky-700 hover:underline"
            >
              {student.name || 'Học viên'}
            </Link>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span className="font-mono">{student.code}</span>
              <span>{row.remainingMinutes} phút còn lại</span>
              <span className="inline-flex items-center gap-1">
                <Phone className="h-3 w-3" />
                {row.phone || <span className="font-semibold text-rose-600">Chưa có SĐT hợp lệ</span>}
              </span>
            </p>
            <div className="mt-2"><NoticeBadge row={row} /></div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCompose}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0068FF] px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#0057d6] md:min-h-[40px]"
        >
          <MessageCircle className="h-4 w-4" />
          Soạn tin
        </button>
      </div>
    </Card>
  )
}

function ComposeDialog({
  row,
  onClose,
  onMarkNotified,
}: {
  row: LowSessionRow
  onClose: () => void
  onMarkNotified: () => Promise<void>
}) {
  const initialMessage = useMemo(() => buildLowSessionMessage({
    studentName: row.student.name,
    studentCode: row.student.code,
    remainingSessions: row.remainingSessions,
    remainingMinutes: row.remainingMinutes,
    level: row.level,
  }), [row])
  const [message, setMessage] = useState(initialMessage)
  const [copied, setCopied] = useState(false)
  const [saving, setSaving] = useState(false)
  const chatUrl = zaloChatUrl(row.phone)

  const copy = async () => {
    const ok = await copyTextToClipboard(message)
    if (ok) {
      setCopied(true)
      toast.success('Đã copy tin nhắn')
    } else {
      toast.error('Trình duyệt chặn copy, hãy bôi đen và copy thủ công.')
    }
    return ok
  }

  const copyAndOpenZalo = async () => {
    // Mở tab ngay trong cú bấm để không bị chặn popup, rồi mới copy.
    if (chatUrl) window.open(chatUrl, '_blank', 'noopener,noreferrer')
    await copy()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Tin báo sắp hết buổi"
      size="lg"
      footer={(
        <div className="flex flex-col gap-3">
          <p className="text-xs text-slate-500">
            Gửi xong trong Zalo thì bấm <strong>Đã gửi</strong> để cả nhóm biết học viên này đã được báo
            (sẽ hiện lại sau {LOW_SESSION_RENOTIFY_DAYS} ngày nếu chưa gia hạn).
          </p>
          <div className="grid grid-cols-1 gap-2 sm:flex sm:justify-end">
            <button
              type="button"
              onClick={() => { void copy() }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-100 sm:min-h-[40px]"
            >
              <Copy className="h-4 w-4" />
              Copy tin
            </button>
            <button
              type="button"
              onClick={() => { void copyAndOpenZalo() }}
              disabled={!chatUrl}
              data-modal-initial-focus=""
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0068FF] px-5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-[#0057d6] disabled:cursor-not-allowed disabled:bg-slate-300 sm:min-h-[40px]"
            >
              <ExternalLink className="h-4 w-4" />
              Copy & mở Zalo
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true)
                try { await onMarkNotified() } finally { setSaving(false) }
              }}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-5 text-sm font-bold shadow-sm transition-colors disabled:opacity-60 sm:min-h-[40px] ${
                copied ? 'bg-emerald-600 text-white hover:bg-emerald-700' : 'border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              {saving ? 'Đang lưu...' : 'Đã gửi'}
            </button>
          </div>
        </div>
      )}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-50 text-sky-700">
            <UserRound className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold text-slate-900">{row.student.name}</p>
            <p className="text-xs text-slate-500">
              <span className="font-mono">{row.student.code}</span>
              {' · '}
              {row.level === 'out' ? 'Đã hết buổi' : `Còn ${row.remainingSessions} buổi (${row.remainingMinutes} phút)`}
            </p>
          </div>
          <div className="text-right text-xs">
            <p className="font-semibold text-slate-500">Zalo phụ huynh</p>
            <p className={`font-mono font-bold ${row.phone ? 'text-slate-900' : 'text-rose-600'}`}>{row.phone || 'Chưa có'}</p>
          </div>
        </div>
        {!row.phone && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            SĐT phụ huynh trong hồ sơ trống hoặc sai định dạng ({row.student.parentPhone || 'trống'}).
            Hãy copy tin và gửi thủ công, sau đó cập nhật SĐT trong hồ sơ học viên.
          </p>
        )}
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold text-slate-700">Nội dung (có thể sửa trước khi gửi)</span>
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={13}
            className="w-full resize-y rounded-xl border border-slate-200 bg-slate-50 p-3 font-sans text-sm leading-6 text-slate-800 outline-none focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-100"
          />
        </label>
      </div>
    </Modal>
  )
}
