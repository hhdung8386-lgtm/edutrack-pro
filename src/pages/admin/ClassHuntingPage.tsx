import { classHuntPromoDiscountFrom } from '@/lib/classHunting'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { collection, getDocs, query, where } from 'firebase/firestore'
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  GraduationCap,
  LogOut,
  MapPin,
  MonitorPlay,
  NotebookPen,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Tag,
  Target,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Modal } from '@/components/ui/Modal'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { EmptyState } from '@/components/shared/EmptyState'
import { StudentAudienceTag } from '@/components/shared/StudentAudienceTag'
import { ClassFormatTag } from '@/components/shared/ClassFormatTag'
import { PromoDiscountPill, PromoRateCard, PromoSaleChip } from '@/components/shared/ClassHuntPromo'
import { useAuthStore } from '@/stores/authStore'
import { toast } from '@/stores/toastStore'
import { db } from '@/lib/firebase'
import { isGroupClass } from '@/lib/groupClasses'
import {
  CLASS_HUNT_NOTE_MAX_LENGTH,
  CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT,
  CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT,
  CLASS_HUNT_STUDENT_AUDIENCES,
  CLASS_HUNT_STUDENT_AUDIENCE_LABELS,
  archiveClassHunt,
  cancelClassHunt,
  updateClassHunt,
  classHuntAffordableSessions,
  classHuntPromoPointsPer25Minutes,
  classHuntErrorDetails,
  classHuntErrorReason,
  listAdminClassHunts,
  resolveClassHuntRelease,
  CLASS_HUNT_RELEASE_NOTE_MAX,
  previewClassHunt,
  publishClassHunt,
  type ClassHunt,
  type ClassHuntDraftInput,
  type ClassHuntPreview,
  type ClassHuntStatus,
  type ClassHuntStudentAudience,
} from '@/lib/classHunting'
import {
  CLASS_HUNT_DAY_LABELS,
  CLASS_HUNT_DAY_ORDER,
  CLASS_HUNT_GENDER_LABELS,
  CLASS_HUNT_MAX_SESSIONS,
  CLASS_HUNT_SLOT_MINUTES,
  CLASS_HUNT_TEACHER_TYPE_LABELS,
  CLASS_HUNT_TEACHER_TYPES,
  CLASS_HUNT_TEACHING_FORMAT_LABELS,
  CLASS_HUNT_TEACHING_ADDRESS_MAX_LENGTH,
  classHuntTeachingFormat,
  classHuntSlotKey,
  classHuntSlotTimes,
  describeClassHuntTeacherRequirements,
  planClassHuntSlotSessions,
  sortClassHuntWeeklySlots,
  type ClassHuntSlotDay,
  type ClassHuntTeacherGender,
  type ClassHuntTeacherType,
  type ClassHuntTeachingFormat,
  type ClassHuntWeeklySlot,
} from '@/lib/classHuntSchedule'
import type { Student } from '@/types'

type StatusFilter = 'all' | ClassHuntStatus | 'release_pending'

function isReleasePending(hunt: ClassHunt) {
  return hunt.status === 'claimed' && hunt.releaseRequest?.status === 'pending'
}

function formatDateTimeVN(iso?: string) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
}
type SessionMode = 'all_remaining' | 'specific'
type ClassOfferType = 'promo' | 'standard'

const SLOT_TIMES = classHuntSlotTimes()
const SEARCH_RESULT_LIMIT = 20

function todayInVietnam() {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function formatDate(date?: string) {
  if (!date) return 'Chưa xác định ngày'
  const [year, month, day] = date.split('-')
  return year && month && day ? `${day}/${month}/${year}` : date
}

function normalizeSearch(value: string) {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim()
}

function formatVND(amount: number) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount)
}

function number(value: number) {
  return Math.round(value).toLocaleString('vi-VN')
}

function huntStatusMeta(status: ClassHuntStatus) {
  if (status === 'claimed') return { label: 'Đã có gia sư nhận', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' }
  if (status === 'cancelled') return { label: 'Đã hủy', className: 'border-slate-200 bg-slate-100 text-slate-600' }
  if (status === 'expired') return { label: 'Đã hết hạn', className: 'border-amber-200 bg-amber-50 text-amber-800' }
  return { label: 'Đang mở', className: 'border-indigo-200 bg-indigo-50 text-indigo-700' }
}

function formatSlots(hunt: Pick<ClassHunt, 'slots'>, compact = false) {
  const visible = compact ? hunt.slots.slice(0, 3) : hunt.slots
  const labels = visible.map((slot) => `${CLASS_HUNT_DAY_LABELS[slot.weekday]} ${formatDate(slot.date)} ${slot.start}-${slot.end}`)
  if (compact && hunt.slots.length > visible.length) labels.push(`+${hunt.slots.length - visible.length} buổi`)
  return labels.join(', ')
}

/** Online 1-1 profiles only: group classes and offline learners cannot be hunted. */
function isHuntableStudent(student: Student) {
  return !isGroupClass(student)
    && student.classDeliveryMode !== 'offline'
    && student.learningScheduleType !== 'offline'
}

function createPublishRequestId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `class_hunt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`
}

function StepTitle({ step, title, hint }: { step: number; title: string; hint?: string }) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-50 text-sm font-black text-blue-700 ring-1 ring-inset ring-blue-100">{step}</span>
      <div className="min-w-0">
        <h2 className="text-base font-extrabold text-slate-950">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      </div>
    </div>
  )
}

/** Required learner group; shown to tutors as a tag on the offer. */
function StudentAudiencePicker({
  name,
  value,
  onChange,
  className = '',
  gridClassName = '',
}: {
  name: string
  value: ClassHuntStudentAudience | ''
  onChange: (audience: ClassHuntStudentAudience) => void
  className?: string
  gridClassName?: string
}) {
  return (
    <fieldset className={className} aria-required="true">
      <legend className="mb-2 text-xs font-bold text-slate-700">
        Đối tượng học viên <span className="text-rose-600" aria-hidden="true">*</span>
      </legend>
      <div className={`grid gap-2 ${gridClassName}`}>
        {CLASS_HUNT_STUDENT_AUDIENCES.map((audience) => (
          <label
            key={audience}
            className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm font-bold transition ${value === audience ? 'border-blue-500 bg-blue-50 text-blue-900' : 'border-slate-200 text-slate-700 hover:border-blue-200'}`}
          >
            <input
              type="radio"
              name={name}
              checked={value === audience}
              onChange={() => onChange(audience)}
              className="h-4 w-4 accent-blue-700"
            />
            {CLASS_HUNT_STUDENT_AUDIENCE_LABELS[audience]}
          </label>
        ))}
      </div>
      {!value && (
        <p className="mt-2 text-xs font-semibold text-rose-600">Bắt buộc chọn để gia sư biết học viên thuộc nhóm nào.</p>
      )}
    </fieldset>
  )
}

function PromoBadge({ percent }: { percent?: number }) {
  if (!percent) {
    return <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-bold text-slate-600"><GraduationCap className="h-3.5 w-3.5" />Lớp thông thường</span>
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-800">
      <Tag className="h-3.5 w-3.5" />Lớp ưu đãi · Giảm {percent}% thù lao
    </span>
  )
}

/** "Lớp ưu đãi" (operator-entered 10–50% off, tutor pay reduced by the same %) or "Lớp thông thường". */
function ClassOfferTypePicker({
  value,
  onChange,
  discount,
  onDiscountChange,
  name = 'class-hunt-offer-type',
}: {
  value: ClassOfferType | ''
  onChange: (type: ClassOfferType) => void
  discount: string
  onDiscountChange: (value: string) => void
  /** Radio group name; the edit modal needs its own so it doesn't share the publish form's group. */
  name?: string
}) {
  const discountPercent = Number(discount)
  const discountValid = Number.isInteger(discountPercent)
    && discountPercent >= CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT
    && discountPercent <= CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT
  const card = 'flex min-h-[5.5rem] cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition sm:p-4'
  return (
    <fieldset className="space-y-3" aria-required="true">
      <legend className="sr-only">Loại lớp</legend>
      <div className="grid gap-3 md:grid-cols-2">
        <label className={`${card} ${value === 'promo' ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-200' : 'border-amber-200 bg-amber-50/50 hover:border-amber-300'}`}>
          <input type="radio" name={name} checked={value === 'promo'} onChange={() => onChange('promo')} className="h-5 w-5 shrink-0 accent-amber-500" />
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-white shadow-sm">
            <Tag className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-extrabold text-slate-950">Lớp ưu đãi</span>
              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white">
                Giảm {CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT}% - {CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}%
              </span>
            </span>
            <span className="mt-1 block text-xs leading-5 text-slate-600">
              Tham gia chương trình giảm giá cùng trung tâm. Giáo viên sẽ được áp dụng mức lương đã giảm.
            </span>
          </span>
        </label>
        <label className={`${card} ${value === 'standard' ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-100' : 'border-slate-200 bg-slate-50/60 hover:border-blue-200'}`}>
          <input type="radio" name={name} checked={value === 'standard'} onChange={() => onChange('standard')} className="h-5 w-5 shrink-0 accent-blue-700" />
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-700 text-white shadow-sm">
            <GraduationCap className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-extrabold text-slate-950">Lớp thông thường</span>
            <span className="mt-1 block text-xs leading-5 text-slate-600">
              Lớp học tiêu chuẩn, không áp dụng ưu đãi. Giáo viên nhận mức lương bình thường.
            </span>
          </span>
        </label>
      </div>
      {value === 'promo' && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4">
          <label className="block sm:max-w-xs">
            <span className="mb-1.5 block text-xs font-bold text-slate-700">
              Mức giảm giá (%) <span className="text-rose-600" aria-hidden="true">*</span>
            </span>
            <span className="relative block">
              <input
                type="number"
                inputMode="numeric"
                min={CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT}
                max={CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}
                step={1}
                value={discount}
                onChange={(event) => onDiscountChange(event.target.value)}
                className={`${FIELD} pr-9 ${discount && !discountValid ? 'border-rose-300 focus:border-rose-400 focus:ring-rose-100' : ''}`}
                placeholder={`Nhập từ ${CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT} đến ${CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}`}
                aria-invalid={!discountValid}
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-500">%</span>
            </span>
          </label>
          <p className={`mt-2 text-xs leading-5 ${discount && !discountValid ? 'font-semibold text-rose-600' : 'text-slate-600'}`}>
            {!discount
              ? 'Bắt buộc nhập % giảm trước khi đăng lớp ưu đãi.'
              : discountValid
                ? `Học viên vẫn học đủ 25 phút/buổi nhưng chỉ trừ ${classHuntPromoPointsPer25Minutes(discountPercent)} kim cương (thay vì 25); giáo viên giảm ${discountPercent}% thù lao. Gia sư thấy mức giảm này khi xem và nhận lớp.`
                : `Mức giảm phải là số nguyên từ ${CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT}% đến ${CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}%.`}
          </p>
        </div>
      )}
    </fieldset>
  )
}

/** "Lớp Online" (every tutor, as before) or "Lớp Offline" (only tutors whose profile ticks "Gia sư offline"). */
function ClassFormatPicker({
  value,
  onChange,
  address,
  onAddressChange,
  name = 'class-hunt-format',
}: {
  value: ClassHuntTeachingFormat | ''
  onChange: (format: ClassHuntTeachingFormat) => void
  address: string
  onAddressChange: (address: string) => void
  name?: string
}) {
  const card = 'flex min-h-[4.5rem] cursor-pointer items-center gap-3 rounded-2xl border p-3 text-left transition sm:p-4'
  return (
    <fieldset className="space-y-2" aria-required="true">
      <legend className="mb-1 text-xs font-bold text-slate-700">
        Hình thức lớp <span className="text-rose-600" aria-hidden="true">*</span>
      </legend>
      <div className="grid gap-3 md:grid-cols-2">
        <label className={`${card} ${value === 'online' ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-100' : 'border-slate-200 bg-slate-50/60 hover:border-sky-200'}`}>
          <input type="radio" name={name} checked={value === 'online'} onChange={() => onChange('online')} className="h-5 w-5 shrink-0 accent-sky-600" />
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
            <MonitorPlay className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-extrabold text-slate-950">Lớp Online</span>
            <span className="mt-1 block text-xs leading-5 text-slate-600">Học trực tuyến. Mọi gia sư đang hoạt động đều nhận được như trước.</span>
          </span>
        </label>
        <label className={`${card} ${value === 'offline' ? 'border-orange-400 bg-orange-50 ring-2 ring-orange-100' : 'border-slate-200 bg-slate-50/60 hover:border-orange-200'}`}>
          <input type="radio" name={name} checked={value === 'offline'} onChange={() => onChange('offline')} className="h-5 w-5 shrink-0 accent-orange-500" />
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-500 text-white shadow-sm">
            <MapPin className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-extrabold text-slate-950">Lớp Offline</span>
            <span className="mt-1 block text-xs leading-5 text-slate-600">Học trực tiếp. Chỉ gia sư có hồ sơ tick "Gia sư offline" mới nhận được lớp.</span>
          </span>
        </label>
      </div>
      {!value && <p className="text-xs font-semibold text-rose-600">Bắt buộc chọn Lớp Online hoặc Lớp Offline.</p>}
      {value === 'offline' && (
        <label className="block pt-1">
          <span className="mb-1 block text-xs font-bold text-slate-700">
            Địa chỉ dạy <span className="text-rose-600" aria-hidden="true">*</span>
          </span>
          <input
            name={`${name}-address`}
            value={address}
            onChange={(event) => onAddressChange(event.target.value)}
            maxLength={CLASS_HUNT_TEACHING_ADDRESS_MAX_LENGTH}
            placeholder="VD: Phường Bảy Hiền, TP.HCM"
            className="min-h-11 w-full rounded-xl border border-orange-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-4 focus:ring-orange-100"
          />
          <span className="mt-1 block text-xs leading-5 text-slate-500">
            Chỉ ghi phường/quận và thành phố, không ghi số nhà. Địa chỉ này hiện cho gia sư và trên trang "Lớp đang mở" của web Top Teacher.
          </span>
        </label>
      )}
    </fieldset>
  )
}

const FIELD ='min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400'

type PublishRejection = { draftKey: string; message: string; conflicts: ReturnType<typeof classHuntErrorDetails>['conflicts'] }

export function ClassHuntingPage() {
  const role = useAuthStore((state) => state.role)
  // Pay figures are admin-only; any operator may publish (no class rate).
  const isAdmin = role === 'admin'

  const [students, setStudents] = useState<Student[]>([])
  const [studentsLoading, setStudentsLoading] = useState(true)
  const [studentSearch, setStudentSearch] = useState('')
  const [selectedStudentId, setSelectedStudentId] = useState('')
  const [lookup, setLookup] = useState<ClassHuntPreview | null>(null)
  const [lookingUp, setLookingUp] = useState(false)
  const [subjectId, setSubjectId] = useState('')
  const [startDate, setStartDate] = useState(todayInVietnam())
  const [weeklySlots, setWeeklySlots] = useState<ClassHuntWeeklySlot[]>([])
  const [sessionMode, setSessionMode] = useState<SessionMode>('all_remaining')
  const [sessionCount, setSessionCount] = useState(1)
  const [studentAudience, setStudentAudience] = useState<ClassHuntStudentAudience | ''>('')
  const [teacherTypes, setTeacherTypes] = useState<ClassHuntTeacherType[]>([...CLASS_HUNT_TEACHER_TYPES])
  const [gender, setGender] = useState<ClassHuntTeacherGender>('any')
  const [note, setNote] = useState('')
  const [offerType, setOfferType] = useState<ClassOfferType | ''>('')
  const [promoDiscount, setPromoDiscount] = useState('')
  const [classFormat, setClassFormat] = useState<ClassHuntTeachingFormat | ''>('')
  const [classAddress, setClassAddress] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())

  const [checking, setChecking] = useState(false)
  const [confirm, setConfirm] = useState<{ draft: ClassHuntDraftInput; preview: ClassHuntPreview } | null>(null)
  const [publishing, setPublishing] = useState(false)

  const [huntsLoading, setHuntsLoading] = useState(true)
  const [huntsError, setHuntsError] = useState('')
  const [hunts, setHunts] = useState<ClassHunt[]>([])
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [cancelTarget, setCancelTarget] = useState<ClassHunt | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<ClassHunt | null>(null)
  const [releaseTarget, setReleaseTarget] = useState<{ hunt: ClassHunt; decision: 'approve' | 'reject' } | null>(null)
  const [releaseAdminNote, setReleaseAdminNote] = useState('')
  const [resolvingRelease, setResolvingRelease] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const [editTarget, setEditTarget] = useState<ClassHunt | null>(null)
  const [editNote, setEditNote] = useState('')
  const [editTypes, setEditTypes] = useState<ClassHuntTeacherType[]>([...CLASS_HUNT_TEACHER_TYPES])
  const [editGender, setEditGender] = useState<ClassHuntTeacherGender>('any')
  const [editAudience, setEditAudience] = useState<ClassHuntStudentAudience | ''>('')
  const [editOfferType, setEditOfferType] = useState<ClassOfferType>('standard')
  const [editPromoDiscount, setEditPromoDiscount] = useState('')
  const [editClassFormat, setEditClassFormat] = useState<ClassHuntTeachingFormat>('online')
  const [editClassAddress, setEditClassAddress] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)

  // Lý do máy chủ từ chối, giữ nguyên trên màn hình cho tới khi thông tin đăng được sửa.
  const [rejection, setRejection] = useState<PublishRejection | null>(null)

  const lookupRequestRef = useRef(0)
  const publishRequestIdsRef = useRef<Record<string, string>>({})
  const gridRef = useRef<HTMLDivElement>(null)
  const gridScrolledRef = useRef(false)

  useEffect(() => {
    let active = true
    // One read on open; the search itself is local so typing costs no reads.
    getDocs(query(collection(db, 'students'), where('status', '==', 'active')))
      .then((snapshot) => {
        if (!active) return
        setStudents(snapshot.docs
          .map((document) => ({ id: document.id, ...document.data() } as Student))
          .filter(isHuntableStudent))
      })
      .catch((error) => {
        console.error('Load class hunt students failed:', error)
        if (active) toast.error('Chưa tải được danh sách học viên. Vui lòng tải lại trang.')
      })
      .finally(() => { if (active) setStudentsLoading(false) })
    return () => { active = false }
  }, [])

  // Keep "slot đã qua hôm nay" accurate while the page stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (gridScrolledRef.current || !gridRef.current) return
    const row = gridRef.current.querySelector<HTMLElement>('[data-slot-time="15:00"]')
    if (row) {
      gridRef.current.scrollTop = row.offsetTop - 40
      gridScrolledRef.current = true
    }
  })

  const loadHunts = useCallback(async () => {
    setHuntsError('')
    setHuntsLoading(true)
    try {
      setHunts(await listAdminClassHunts())
    } catch (error) {
      console.error('Load class hunts failed:', error)
      setHuntsError('Chưa tải được danh sách CLASS HUNTING. Vui lòng thử lại.')
    } finally {
      setHuntsLoading(false)
    }
  }, [])

  useEffect(() => {
    const initialLoad = window.setTimeout(() => { void loadHunts() }, 0)
    return () => window.clearTimeout(initialLoad)
  }, [loadHunts])

  const searchMatches = useMemo(() => {
    const keyword = normalizeSearch(studentSearch)
    const digits = studentSearch.replace(/\D/g, '')
    if (!keyword) return []
    return students
      .filter((student) => normalizeSearch(`${student.name} ${student.code}`).includes(keyword)
        || (digits.length >= 3 && (student.parentPhone || '').replace(/\D/g, '').includes(digits)))
      .slice(0, SEARCH_RESULT_LIMIT)
  }, [studentSearch, students])

  const selectedStudent = students.find((student) => student.id === selectedStudentId) || null
  const selectableStudents = selectedStudent && !searchMatches.some((student) => student.id === selectedStudent.id)
    ? [selectedStudent, ...searchMatches]
    : searchMatches
  const lookupStudent = lookup?.student
  const subjects = lookup?.subjects || []
  const selectedSubject = subjects.find((subject) => subject.id === subjectId)
  const chooseCourse = (id: string, student = selectedStudent, options = subjects) => {
    setSubjectId(id)
    const percent = options.find((item) => item.id === id)?.defaultPromoDiscountPercent
      ?? student?.subjects?.find((item) => item.subjectId === id)?.promoDiscountPercent
    const valid = classHuntPromoDiscountFrom(percent)
    setOfferType(valid ? 'promo' : 'standard')
    setPromoDiscount(valid ? String(valid) : '')
  }
  // Ưu đãi mặc định của khóa (đặt ở hồ sơ học viên) để giáo vụ thấy lớp đang theo khóa nào.
  const courseDefaultPromo = selectedSubject
    ? classHuntPromoDiscountFrom(selectedSubject.defaultPromoDiscountPercent
      ?? selectedStudent?.subjects?.find((item) => item.subjectId === selectedSubject.id)?.promoDiscountPercent) || 0
    : 0
  const availablePoints = selectedSubject?.availablePoints
  const promoDiscountPercent = offerType === 'promo' ? Number(promoDiscount) : NaN
  const promoDiscountValid = Number.isInteger(promoDiscountPercent)
    && promoDiscountPercent >= CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT
    && promoDiscountPercent <= CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT
  // Diamonds per 25-minute slot: a promo class keeps the minutes but charges % fewer diamonds.
  const slotDiamonds = classHuntPromoPointsPer25Minutes(promoDiscountValid ? promoDiscountPercent : undefined)
  const affordableSessions = availablePoints !== undefined ? classHuntAffordableSessions(availablePoints, CLASS_HUNT_SLOT_MINUTES, slotDiamonds) : null
  const requestedSessions = sessionMode === 'all_remaining'
    ? Math.min(affordableSessions ?? 0, CLASS_HUNT_MAX_SESSIONS)
    : Math.max(1, Math.min(CLASS_HUNT_MAX_SESSIONS, Math.floor(sessionCount) || 1))

  const sortedSlots = useMemo(() => sortClassHuntWeeklySlots(weeklySlots), [weeklySlots])
  const selectedSlotKeys = useMemo(() => new Set(weeklySlots.map(classHuntSlotKey)), [weeklySlots])
  const plan = useMemo(() => planClassHuntSlotSessions({
    startDate,
    weeklySlots: sortedSlots,
    limit: requestedSessions,
    nowMs,
  }), [nowMs, requestedSessions, sortedSlots, startDate])
  const plannedDiamonds = plan.length * slotDiamonds
  const remainingAfter = availablePoints !== undefined ? availablePoints - plannedDiamonds : null

  const issues = useMemo(() => {
    const list: string[] = []
    if (!selectedStudent) list.push('Chọn học viên cần xếp lớp.')
    else if (lookupStudent && lookupStudent.eligibleForHunt === false) list.push('Học viên này không đủ điều kiện mở CLASS HUNTING (cần học viên 1 kèm 1 online đang học và còn gói).')
    if (selectedStudent && !lookingUp && lookupStudent && !selectedSubject) list.push('Chọn gói học cần xếp.')
    if (!offerType) list.push('Chọn loại lớp: Lớp ưu đãi hoặc Lớp thông thường.')
    else if (offerType === 'promo' && !promoDiscountValid) {
      list.push(`Nhập mức giảm giá của lớp ưu đãi (số nguyên ${CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT}–${CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}%).`)
    }
    if (!classFormat) list.push('Chọn hình thức lớp: Lớp Online hoặc Lớp Offline.')
    if (classFormat === 'offline' && !classAddress.trim()) list.push('Lớp Offline: nhập địa chỉ dạy (phường/quận, thành phố).')
    if (weeklySlots.length === 0) list.push('Chọn ít nhất một slot học trong bảng.')
    if (!studentAudience) list.push('Chọn đối tượng học viên: Trẻ em, Thanh thiếu niên hoặc Người lớn.')
    if (!startDate || startDate < todayInVietnam()) list.push('Ngày bắt đầu phải từ hôm nay trở đi.')
    if (selectedSubject && affordableSessions !== null) {
      if (affordableSessions < 1) {
        list.push(`Gói chỉ còn ${number(availablePoints || 0)} kim cương khả dụng, chưa đủ 1 buổi ${CLASS_HUNT_SLOT_MINUTES} phút (${slotDiamonds} kim cương).`)
      } else if (sessionMode === 'all_remaining' && affordableSessions > CLASS_HUNT_MAX_SESSIONS) {
        list.push(`Kim cương đủ cho ${affordableSessions} buổi, vượt giới hạn ${CLASS_HUNT_MAX_SESSIONS} buổi/lần đăng. Hãy chọn "Xếp số buổi nhất định".`)
      } else if (sessionMode === 'specific' && requestedSessions > affordableSessions) {
        list.push(`Kim cương khả dụng chỉ đủ ${affordableSessions} buổi. Hãy giảm số buổi.`)
      }
    }
    if (weeklySlots.length > 0 && requestedSessions > 0 && plan.length < requestedSessions && startDate >= todayInVietnam()) {
      list.push(`Trong 1 năm tới các slot đã chọn chỉ tạo được ${plan.length} buổi. Hãy chọn thêm slot hoặc giảm số buổi.`)
    }
    if (teacherTypes.length === 0) list.push('Chọn ít nhất một loại giáo viên.')
    if (note.trim().length > CLASS_HUNT_NOTE_MAX_LENGTH) list.push(`Ghi chú cho gia sư tối đa ${CLASS_HUNT_NOTE_MAX_LENGTH} ký tự.`)
    return list
  }, [affordableSessions, availablePoints, classAddress, classFormat, lookingUp, lookupStudent, note, offerType, plan.length, promoDiscountValid, slotDiamonds, requestedSessions, selectedStudent, selectedSubject, sessionMode, startDate, studentAudience, teacherTypes.length, weeklySlots.length])

  const selectStudent = async (student: Student | null, preferredSubjectId?: string) => {
    const requestId = lookupRequestRef.current + 1
    lookupRequestRef.current = requestId
    setSelectedStudentId(student?.id || '')
    setLookup(null)
    setSubjectId('')
    if (!student) {
      setLookingUp(false)
      return
    }
    setLookingUp(true)
    try {
      const result = await previewClassHunt({ studentCode: student.code })
      if (requestId !== lookupRequestRef.current) return
      setLookup(result)
      const eligible = result.subjects.filter((subject) => subject.eligibleForHunt !== false)
      if (preferredSubjectId && eligible.some((subject) => subject.id === preferredSubjectId)) chooseCourse(preferredSubjectId, student, result.subjects)
      else if (eligible.length === 1) chooseCourse(eligible[0].id, student, result.subjects)
      if (result.student?.eligibleForHunt === false) {
        toast.warning(result.warnings?.[0] || 'Học viên này chưa đủ điều kiện mở CLASS HUNTING.')
      }
      return requestId
    } catch (error) {
      if (requestId !== lookupRequestRef.current) return
      console.error('Class hunt lookup failed:', error)
      const reason = classHuntErrorReason(error)
      toast.error(reason === 'CLASS_HUNT_STUDENT_CODE_AMBIGUOUS'
        ? 'Mã học viên đang bị trùng dữ liệu. Hãy xử lý hồ sơ trước khi đăng lớp.'
        : 'Chưa kiểm tra được gói học của học viên. Vui lòng thử lại.')
    } finally {
      if (requestId === lookupRequestRef.current) setLookingUp(false)
    }
  }

  const toggleSlot = (day: ClassHuntSlotDay, start: string) => {
    const key = `${day}|${start}`
    setWeeklySlots((current) => current.some((slot) => classHuntSlotKey(slot) === key)
      ? current.filter((slot) => classHuntSlotKey(slot) !== key)
      : [...current, { day, start }])
  }

  const toggleTeacherType = (type: ClassHuntTeacherType) => {
    setTeacherTypes((current) => current.includes(type) ? current.filter((item) => item !== type) : [...current, type])
  }

  const buildDraft = (): ClassHuntDraftInput | null => {
    if (!selectedStudent || !lookupStudent?.id || !selectedSubject || !studentAudience || !offerType) return null
    if (offerType === 'promo' && !promoDiscountValid) return null
    const trimmedNote = note.trim()
    return {
      ...(trimmedNote ? { note: trimmedNote } : {}),
      studentCode: selectedStudent.code.trim().toUpperCase(),
      studentId: lookupStudent.id,
      subjectId: selectedSubject.id,
      startDate,
      weeklySlots: sortedSlots,
      sessionCount: Math.max(1, requestedSessions),
      sessionSelectionMode: sessionMode,
      studentAudience,
      teacherRequirements: {
        teacherTypes: CLASS_HUNT_TEACHER_TYPES.filter((type) => teacherTypes.includes(type)),
        gender,
        teachingFormat: classFormat || 'online',
        ...(classFormat === 'offline' && classAddress.trim() ? { teachingAddress: classAddress.trim() } : {}),
      },
      promoDiscountPercent: offerType === 'promo' ? promoDiscountPercent : null,
    }
  }

  const serverMessage = (error: unknown, fallback: string) => {
    const reason = classHuntErrorReason(error)
    const message = error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : ''
    return reason.startsWith('CLASS_HUNT_') && message ? message : fallback
  }

  const reject = (draft: ClassHuntDraftInput, message: string, error?: unknown) => {
    toast.error(message)
    setRejection({ draftKey: JSON.stringify(draft), message, conflicts: error ? classHuntErrorDetails(error).conflicts : [] })
  }
  const visibleRejection = rejection && rejection.draftKey === JSON.stringify(buildDraft()) ? rejection : null
  const conflictBySession = new Map((visibleRejection?.conflicts || []).map((conflict) => [`${conflict.date}|${conflict.start}`, conflict]))

  const handleCheck = async () => {
    const draft = buildDraft()
    if (issues.length > 0 || !draft) {
      toast.error(issues[0] || 'Hãy hoàn tất thông tin trước khi đăng.')
      return
    }
    setChecking(true)
    setRejection(null)
    try {
      // The server rebuilds the plan and re-checks funds and the student's calendar.
      const preview = await previewClassHunt(draft)
      if ((preview.matchingTeacherCount ?? 0) <= 0) {
        reject(draft, preview.warnings?.[0] || 'Không có gia sư nào phù hợp yêu cầu đã chọn.')
        return
      }
      setConfirm({ draft, preview })
    } catch (error) {
      console.error('Class hunt preview failed:', error)
      reject(draft, serverMessage(error, 'Chưa kiểm tra được lịch lớp. Dữ liệu chưa được tạo.'), error)
    } finally {
      setChecking(false)
    }
  }

  const handlePublish = async () => {
    if (!confirm) return
    const key = JSON.stringify(confirm.draft)
    const clientRequestId = publishRequestIdsRef.current[key] || createPublishRequestId()
    publishRequestIdsRef.current[key] = clientRequestId
    setPublishing(true)
    try {
      await publishClassHunt(confirm.draft, clientRequestId)
      delete publishRequestIdsRef.current[key]
      setConfirm(null)
      setWeeklySlots([])
      setNote('')
      setStudentAudience('')
      setOfferType('')
      setClassFormat('')
      setClassAddress('')
      setPromoDiscount('')
      toast.success(`Đã đăng CLASS HUNTING. Toàn bộ ${confirm.preview.activeTeacherCount ?? ''} gia sư đang hoạt động đều thấy lớp.`)
      await Promise.all([loadHunts(), selectedStudent ? selectStudent(selectedStudent) : Promise.resolve()])
    } catch (error) {
      console.error('Publish class hunt failed:', error)
      reject(confirm.draft, serverMessage(error, 'Chưa đăng được CLASS HUNTING. Dữ liệu chưa bị trừ.'), error)
    } finally {
      setPublishing(false)
    }
  }

  const handleCancel = async () => {
    if (!cancelTarget) return
    setCancelling(true)
    try {
      await cancelClassHunt(cancelTarget.id)
      toast.success('Đã hủy CLASS HUNTING đang mở.')
      setCancelTarget(null)
      await loadHunts()
    } catch (error) {
      console.error('Cancel class hunt failed:', error)
      toast.error('Không thể hủy yêu cầu này vì trạng thái vừa thay đổi. Danh sách đã được giữ nguyên.')
      await loadHunts()
    } finally {
      setCancelling(false)
    }
  }

  const openReleaseDecision = (hunt: ClassHunt, decision: 'approve' | 'reject') => {
    setReleaseAdminNote('')
    setReleaseTarget({ hunt, decision })
  }

  const handleResolveRelease = async () => {
    if (!releaseTarget || resolvingRelease) return
    setResolvingRelease(true)
    try {
      const result = await resolveClassHuntRelease(releaseTarget.hunt.id, releaseTarget.decision, releaseAdminNote)
      toast.success(releaseTarget.decision === 'approve'
        ? `Đã duyệt nhả lớp: gỡ ${result.releasedBookingCount} buổi khỏi lịch gia sư, trả ${result.releasedPoints} kim cương đang giữ cho học viên. Lớp đã mở lại cho gia sư khác.`
        : 'Đã từ chối. Lớp vẫn giữ cho gia sư cũ, gia sư nhận được thông báo.')
      setReleaseTarget(null)
      await loadHunts()
    } catch (error) {
      console.error('Resolve class hunt release failed:', error)
      const reason = classHuntErrorReason(error)
      toast.error(reason === 'CLASS_HUNT_RELEASE_ALREADY_TAUGHT'
        ? 'Lớp đã có buổi được điểm danh nên không nhả cả lớp được. Hãy xử lý từng ca ở Lịch xếp lớp hoặc từ chối yêu cầu.'
        : reason === 'CLASS_HUNT_RELEASE_NOT_PENDING'
          ? 'Yêu cầu này đã được xử lý hoặc gia sư đã rút. Danh sách đã được làm mới.'
          : 'Chưa xử lý được yêu cầu nhả lớp. Vui lòng thử lại.')
      setReleaseTarget(null)
      await loadHunts()
    } finally {
      setResolvingRelease(false)
    }
  }

  const openEdit = (hunt: ClassHunt) => {
    setEditTarget(hunt)
    setEditNote(hunt.note || '')
    setEditTypes(hunt.teacherRequirements?.teacherTypes?.length ? [...hunt.teacherRequirements.teacherTypes] : [...CLASS_HUNT_TEACHER_TYPES])
    setEditGender(hunt.teacherRequirements?.gender || 'any')
    setEditAudience(hunt.studentAudience || '')
    setEditOfferType(hunt.promoDiscountPercent ? 'promo' : 'standard')
    setEditPromoDiscount(hunt.promoDiscountPercent ? String(hunt.promoDiscountPercent) : '')
    setEditClassFormat(classHuntTeachingFormat(hunt.teacherRequirements))
    setEditClassAddress(hunt.teacherRequirements?.teachingAddress ?? '')
  }

  const handleSaveEdit = async () => {
    if (!editTarget) return
    if (!editAudience) {
      toast.error('Chọn đối tượng học viên: Trẻ em, Thanh thiếu niên hoặc Người lớn.')
      return
    }
    if (editClassFormat === 'offline' && !editClassAddress.trim()) {
      toast.error('Lớp Offline: nhập địa chỉ dạy (phường/quận, thành phố).')
      return
    }
    if (editTypes.length === 0) {
      toast.error('Chọn ít nhất một loại giáo viên.')
      return
    }
    if (editNote.trim().length > CLASS_HUNT_NOTE_MAX_LENGTH) {
      toast.error(`Ghi chú cho gia sư tối đa ${CLASS_HUNT_NOTE_MAX_LENGTH} ký tự.`)
      return
    }
    const editPromoPercent = Number(editPromoDiscount)
    if (editOfferType === 'promo' && !(Number.isInteger(editPromoPercent)
      && editPromoPercent >= CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT
      && editPromoPercent <= CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT)) {
      toast.error(`Mức giảm của lớp ưu đãi phải là số nguyên từ ${CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT}% đến ${CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT}%.`)
      return
    }
    setSavingEdit(true)
    try {
      await updateClassHunt(editTarget.id, {
        note: editNote.trim(),
        teacherRequirements: {
          teacherTypes: CLASS_HUNT_TEACHER_TYPES.filter((type) => editTypes.includes(type)),
          gender: editGender,
          teachingFormat: editClassFormat,
          ...(editClassFormat === 'offline' ? { teachingAddress: editClassAddress.trim() } : {}),
        },
        studentAudience: editAudience,
        promoDiscountPercent: editOfferType === 'promo' ? editPromoPercent : null,
      })
      toast.success('Đã lưu thay đổi. Gia sư thấy nội dung mới (kể cả mức ưu đãi) khi danh sách làm mới.')
      setEditTarget(null)
      await loadHunts()
    } catch (error) {
      console.error('Update class hunt failed:', error)
      toast.error(serverMessage(error, 'Chưa lưu được thay đổi. Yêu cầu có thể vừa được nhận hoặc đã đóng.'))
      await loadHunts()
    } finally {
      setSavingEdit(false)
    }
  }

  const handleArchive = async () => {
    if (!archiveTarget) return
    setArchiving(true)
    try {
      await archiveClassHunt(archiveTarget.id)
      toast.success('Đã xoá yêu cầu khỏi danh sách.')
      setArchiveTarget(null)
      await loadHunts()
    } catch (error) {
      console.error('Archive class hunt failed:', error)
      toast.error(serverMessage(error, 'Chưa xoá được yêu cầu này. Danh sách đã được tải lại.'))
      await loadHunts()
    } finally {
      setArchiving(false)
    }
  }

  /** Refill the form from a cancelled/expired offer so the operator can adjust and publish again. */
  const repostHunt = async (hunt: ClassHunt) => {
    const student = students.find((item) => item.id === hunt.student?.id)
      || students.find((item) => item.code === hunt.student?.code)
    if (!student) {
      toast.error('Học viên của yêu cầu này không còn là học viên 1 kèm 1 online đang học nên không đăng lại được.')
      return
    }
    setStudentSearch(student.code)
    setStartDate(todayInVietnam())
    setWeeklySlots(hunt.weeklySlots ? sortClassHuntWeeklySlots(hunt.weeklySlots) : [])
    if (hunt.sessionSelectionMode === 'specific') {
      setSessionMode('specific')
      setSessionCount(Math.max(1, Math.min(CLASS_HUNT_MAX_SESSIONS, hunt.sessionCount)))
    } else {
      setSessionMode('all_remaining')
    }
    setTeacherTypes(hunt.teacherRequirements?.teacherTypes?.length ? [...hunt.teacherRequirements.teacherTypes] : [...CLASS_HUNT_TEACHER_TYPES])
    setGender(hunt.teacherRequirements?.gender || 'any')
    setClassFormat(classHuntTeachingFormat(hunt.teacherRequirements))
    setClassAddress(hunt.teacherRequirements?.teachingAddress ?? '')
    setStudentAudience(hunt.studentAudience || '')
    setNote(hunt.note || '')
    window.scrollTo({ top: 0, behavior: 'smooth' })
    const loadedRequestId = await selectStudent(student, hunt.subject.id)
    if (loadedRequestId === undefined || loadedRequestId !== lookupRequestRef.current) return
    setOfferType(hunt.promoDiscountPercent ? 'promo' : 'standard')
    setPromoDiscount(hunt.promoDiscountPercent ? String(hunt.promoDiscountPercent) : '')
    toast.success(hunt.weeklySlots
      ? 'Đã điền lại thông tin lớp. Kiểm tra ngày bắt đầu, slot học rồi bấm Đăng CLASS HUNTING.'
      : 'Đã điền lại học viên, gói và yêu cầu. Yêu cầu cũ dùng lịch dạng cũ nên hãy chọn lại slot học.')
  }

  const filteredHunts = useMemo(
    () => statusFilter === 'all'
      ? hunts
      : statusFilter === 'release_pending'
        ? hunts.filter(isReleasePending)
        : hunts.filter((hunt) => hunt.status === statusFilter),
    [hunts, statusFilter],
  )
  const counts = useMemo(() => ({
    all: hunts.length,
    open: hunts.filter((hunt) => hunt.status === 'open').length,
    claimed: hunts.filter((hunt) => hunt.status === 'claimed').length,
    cancelled: hunts.filter((hunt) => hunt.status === 'cancelled').length,
    expired: hunts.filter((hunt) => hunt.status === 'expired').length,
    release_pending: hunts.filter(isReleasePending).length,
  }), [hunts])

  const confirmSlots = confirm?.preview.slots || []
  const requirementsText = describeClassHuntTeacherRequirements({ teacherTypes, gender, ...(classFormat ? { teachingFormat: classFormat } : {}) })

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
            <Target className="h-7 w-7 text-blue-700" />CLASS HUNTING
          </h1>
          <p className="mt-1 text-sm text-slate-600">Lớp đăng lên hiển thị cho mọi gia sư đang hoạt động, không lọc môn hay lịch rảnh. Gia sư tự nhận; trùng giờ thì hệ thống báo không thành công.</p>
        </div>
      </header>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <Card className="space-y-4">
            <StepTitle step={1} title="Chọn học viên và gói học" />
            <div className="grid gap-3 md:grid-cols-3">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-700">Tìm học viên</span>
                <span className="relative block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    value={studentSearch}
                    onChange={(event) => setStudentSearch(event.target.value)}
                    className={`${FIELD} pl-9`}
                    placeholder={studentsLoading ? 'Đang tải học viên...' : 'Tên, SĐT hoặc mã HV'}
                    title="Nhập tên, số điện thoại hoặc mã học viên"
                    autoComplete="off"
                    disabled={studentsLoading}
                  />
                </span>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-700">Học viên đã chọn</span>
                <select
                  value={selectedStudentId}
                  onChange={(event) => void selectStudent(students.find((student) => student.id === event.target.value) || null)}
                  className={FIELD}
                  disabled={selectableStudents.length === 0}
                >
                  <option value="">{studentSearch.trim() ? (searchMatches.length ? `Chọn trong ${searchMatches.length} kết quả` : 'Không tìm thấy học viên') : 'Gõ ô tìm kiếm để chọn'}</option>
                  {selectableStudents.map((student) => (
                    <option key={student.id} value={student.id}>{student.name} - {student.code}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-700">Gói học cần xếp</span>
                <select
                  value={subjectId}
                  onChange={(event) => chooseCourse(event.target.value)}
                  className={FIELD}
                  disabled={!lookup || lookingUp || subjects.length === 0}
                >
                  <option value="">{lookingUp ? 'Đang kiểm tra gói học...' : subjects.length ? 'Chọn gói học' : selectedStudent ? 'Không có gói còn hiệu lực' : 'Chọn học viên trước'}</option>
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id} disabled={subject.eligibleForHunt === false}>
                      {subject.name}{subject.availablePoints !== undefined ? ` – Khả dụng ${number(subject.availablePoints)} kim cương` : ''}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {selectedSubject && (selectedSubject.heldBookingCount || 0) > 0 && (
              <p className="text-xs leading-5 text-slate-500">
                Gói còn {number(selectedSubject.remainingPoints || 0)} kim cương, đang giữ {selectedSubject.heldBookingCount} ca / {number(selectedSubject.heldPoints || 0)} kim cương nên khả dụng {number(selectedSubject.availablePoints || 0)} kim cương.
              </p>
            )}
            <ClassOfferTypePicker
              value={offerType}
              onChange={setOfferType}
              discount={promoDiscount}
              onDiscountChange={setPromoDiscount}
            />
            <ClassFormatPicker value={classFormat} onChange={setClassFormat} address={classAddress} onAddressChange={setClassAddress} />
            {selectedSubject && courseDefaultPromo > 0 && (
              offerType === 'promo' && promoDiscountValid && promoDiscountPercent === courseDefaultPromo ? (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold leading-5 text-rose-700">
                  Đã tự điền theo ưu đãi của khóa: SALE -{courseDefaultPromo}% (mỗi ca 25 phút trừ {classHuntPromoPointsPer25Minutes(courseDefaultPromo)} kim cương, gia sư giảm {courseDefaultPromo}% thù lao).
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold leading-5 text-amber-800">
                  <span>Khóa này là khóa SALE -{courseDefaultPromo}% nhưng lớp đang chọn {offerType === 'promo' ? `giảm ${promoDiscount || '?'}%` : 'không ưu đãi'}. Kim cương và lương sẽ tính theo mức đang chọn.</span>
                  <button
                    type="button"
                    onClick={() => { setOfferType('promo'); setPromoDiscount(String(courseDefaultPromo)) }}
                    className="min-h-9 rounded-lg border border-amber-300 bg-white px-2.5 font-bold text-amber-800 hover:bg-amber-100"
                  >
                    Dùng SALE -{courseDefaultPromo}% của khóa
                  </button>
                </div>
              )
            )}
          </Card>

          <Card className="space-y-4">
            <StepTitle step={2} title="Thiết lập lịch học" />
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <label className="block sm:w-56">
                <span className="mb-1.5 block text-xs font-bold text-slate-700">Ngày bắt đầu</span>
                <input type="date" min={todayInVietnam()} value={startDate} onChange={(event) => setStartDate(event.target.value)} className={FIELD} />
              </label>
              <div className="flex items-center gap-3 text-xs text-slate-500">
                <span>Đã chọn <strong className="text-slate-900">{weeklySlots.length}</strong> slot/tuần</span>
                {weeklySlots.length > 0 && (
                  <button type="button" onClick={() => setWeeklySlots([])} className="min-h-9 rounded-lg px-2 font-bold text-rose-600 hover:bg-rose-50">Bỏ chọn tất cả</button>
                )}
              </div>
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900">Chọn slot học</p>
              <p className="text-xs text-slate-500">Mỗi slot tương ứng 1 buổi học {CLASS_HUNT_SLOT_MINUTES} phút.</p>
            </div>
            <div ref={gridRef} className="max-h-[26rem] overflow-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[640px] border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50">
                  <tr>
                    <th className="sticky left-0 z-20 border-b border-slate-200 bg-slate-50 px-2 py-2 text-left font-bold text-slate-600 sm:px-3">
                      <span className="sm:hidden">Giờ</span><span className="hidden sm:inline">Giờ bắt đầu</span>
                    </th>
                    {CLASS_HUNT_DAY_ORDER.map((day) => (
                      <th key={day} className="border-b border-slate-200 px-1 py-2 text-center font-bold text-slate-600">{CLASS_HUNT_DAY_LABELS[day]}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SLOT_TIMES.map((time) => (
                    <tr key={time} data-slot-time={time}>
                      <th scope="row" className="sticky left-0 z-[5] border-b border-slate-100 bg-white px-3 py-1 text-left font-semibold tabular-nums text-slate-700">{time}</th>
                      {CLASS_HUNT_DAY_ORDER.map((day) => {
                        const selected = selectedSlotKeys.has(`${day}|${time}`)
                        return (
                          <td key={day} className="border-b border-slate-100 px-1 py-1">
                            <button
                              type="button"
                              onClick={() => toggleSlot(day, time)}
                              aria-pressed={selected}
                              aria-label={`${CLASS_HUNT_DAY_LABELS[day]} ${time}`}
                              className={`flex h-8 w-full items-center justify-center rounded-md transition active:scale-[0.97] ${selected ? 'bg-blue-700 text-white shadow-sm hover:bg-blue-800' : 'bg-slate-100 text-transparent hover:bg-blue-100'}`}
                            >
                              <Check className="h-4 w-4" strokeWidth={3} />
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="space-y-4">
              <StepTitle step={3} title="Chọn số buổi cần xếp" />
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${sessionMode === 'all_remaining' ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200 hover:border-blue-200'}`}>
                <input type="radio" name="class-hunt-session-mode" checked={sessionMode === 'all_remaining'} onChange={() => setSessionMode('all_remaining')} className="mt-1 h-4 w-4 accent-blue-700" />
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold text-slate-900">Xếp toàn bộ số buổi có thể học</span>
                  <span className="mt-1 block text-xs leading-5 text-slate-600">
                    {affordableSessions !== null && availablePoints !== undefined
                      ? `${affordableSessions} buổi · ${number(affordableSessions * CLASS_HUNT_SLOT_MINUTES)} phút · Sử dụng ${number(affordableSessions * slotDiamonds)} kim cương · Còn lại ${number(availablePoints - affordableSessions * slotDiamonds)} kim cương`
                      : 'Chọn học viên và gói học để tính số buổi.'}
                  </span>
                </span>
              </label>
              <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${sessionMode === 'specific' ? 'border-blue-500 bg-blue-50/70' : 'border-slate-200 hover:border-blue-200'}`}>
                <input type="radio" name="class-hunt-session-mode" checked={sessionMode === 'specific'} onChange={() => setSessionMode('specific')} className="mt-1 h-4 w-4 accent-blue-700" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-extrabold text-slate-900">Xếp số buổi nhất định</span>
                  <input
                    type="number"
                    min={1}
                    max={CLASS_HUNT_MAX_SESSIONS}
                    value={sessionCount}
                    onFocus={() => setSessionMode('specific')}
                    onChange={(event) => setSessionCount(Math.max(1, Math.min(CLASS_HUNT_MAX_SESSIONS, Number(event.target.value) || 1)))}
                    className={`${FIELD} mt-2 max-w-[10rem]`}
                    placeholder="Nhập số buổi"
                  />
                </span>
              </label>
              <StudentAudiencePicker
                name="class-hunt-student-audience"
                value={studentAudience}
                onChange={setStudentAudience}
                className="border-t border-slate-100 pt-4"
                gridClassName="sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3"
              />
            </Card>

            <Card className="space-y-4">
              <StepTitle step={4} title="Yêu cầu giáo viên" hint="Lớp vẫn hiển thị cho mọi gia sư; chỉ người phù hợp mới nhận được." />
              <div className="grid gap-4 sm:grid-cols-2">
                <fieldset>
                  <legend className="mb-2 text-xs font-bold text-slate-700">Loại giáo viên</legend>
                  <div className="space-y-2">
                    {CLASS_HUNT_TEACHER_TYPES.map((type) => (
                      <label key={type} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-800">
                        <input type="checkbox" checked={teacherTypes.includes(type)} onChange={() => toggleTeacherType(type)} className="h-4 w-4 accent-blue-700" />
                        {CLASS_HUNT_TEACHER_TYPE_LABELS[type]}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <fieldset>
                  <legend className="mb-2 text-xs font-bold text-slate-700">Giới tính</legend>
                  <div className="space-y-2">
                    {(['any', 'female', 'male'] as ClassHuntTeacherGender[]).map((value) => (
                      <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-800">
                        <input type="radio" name="class-hunt-gender" checked={gender === value} onChange={() => setGender(value)} className="h-4 w-4 accent-blue-700" />
                        {CLASS_HUNT_GENDER_LABELS[value]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </div>
              <label className="block border-t border-slate-100 pt-4">
                <span className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                    <NotebookPen className="h-3.5 w-3.5 text-rose-600" />
                    Ghi chú cho gia sư
                  </span>
                  <span className={`text-[11px] tabular-nums ${note.trim().length > CLASS_HUNT_NOTE_MAX_LENGTH ? 'font-bold text-rose-600' : 'text-slate-400'}`}>
                    {note.trim().length}/{CLASS_HUNT_NOTE_MAX_LENGTH}
                  </span>
                </span>
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={3}
                  maxLength={CLASS_HUNT_NOTE_MAX_LENGTH + 50}
                  className={`${FIELD} min-h-[5.5rem] resize-y py-2.5 leading-6`}
                  placeholder="VD: Môn Toán lớp 5, bé hỏng kiến thức phần phân số, cần giáo viên kiên nhẫn."
                />
                <span className="mt-1.5 block text-xs leading-5 text-slate-500">
                  Ghi rõ môn học, trình độ, tình trạng học viên. Nội dung hiện màu đỏ cho gia sư đọc trước khi bấm nhận lớp.
                </span>
              </label>
            </Card>
          </div>
        </div>

        <aside className="xl:sticky xl:top-20">
          <Card className="space-y-4">
            <div>
              <h2 className="text-lg font-black uppercase tracking-tight text-slate-950">Kết quả kiểm tra</h2>
              <p className="mt-0.5 text-xs text-slate-500">Xác nhận học viên, gói học và toàn bộ lịch học trước khi đăng.</p>
            </div>
            <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
              {([
                ['Học viên', selectedStudent ? selectedStudent.name : '—'],
                ['Đối tượng', studentAudience ? CLASS_HUNT_STUDENT_AUDIENCE_LABELS[studentAudience] : '—'],
                ['Loại lớp', offerType === 'promo'
                  ? (promoDiscountValid ? `Lớp ưu đãi · giảm ${promoDiscountPercent}%` : 'Lớp ưu đãi · chưa nhập %')
                  : offerType === 'standard' ? 'Lớp thông thường' : '—'],
                ['Hình thức', classFormat ? `${CLASS_HUNT_TEACHING_FORMAT_LABELS[classFormat]}${classFormat === 'offline' && classAddress.trim() ? ` · ${classAddress.trim()}` : ''}` : '—'],
                ['Gói', selectedSubject?.name || '—'],
                ['Khả dụng', availablePoints !== undefined ? `${number(availablePoints)} kim cương` : '—'],
                ['Dự kiến sử dụng', `${number(plannedDiamonds)} kim cương`],
                ['Còn lại', remainingAfter !== null ? `${number(remainingAfter)} kim cương` : '—'],
              ] as Array<[string, string]>).map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-3 px-3 py-2.5">
                  <dt className="text-slate-500">{label}</dt>
                  <dd className={`text-right font-bold ${label === 'Còn lại' && remainingAfter !== null && remainingAfter < 0 ? 'text-rose-600' : 'text-slate-900'}`}>{value}</dd>
                </div>
              ))}
            </dl>

            {promoDiscountValid && <PromoRateCard percent={promoDiscountPercent} />}

            <div className="rounded-xl border border-slate-200">
              <p className="border-b border-slate-100 px-3 py-2 text-sm font-bold text-blue-800">Lịch dự kiến</p>
              {plan.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500">Chọn slot học để xem lịch dự kiến.</p>
              ) : (
                <ol className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-xs">
                  {plan.map((session) => {
                    const clash = conflictBySession.has(`${session.date}|${session.start}`)
                    return (
                      <li key={`${session.date}-${session.start}`} className={`grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 px-3 py-2 ${clash ? 'bg-rose-50' : ''}`}>
                        <span className={`font-semibold ${clash ? 'text-rose-700' : 'text-slate-700'}`}>{CLASS_HUNT_DAY_LABELS[session.weekday]}</span>
                        <span className={`tabular-nums ${clash ? 'font-bold text-rose-700' : 'text-slate-600'}`}>{formatDate(session.date)} · {session.start}</span>
                        <span className={clash ? 'font-bold text-rose-700' : 'text-slate-500'}>{clash ? 'Trùng lịch' : `${session.minutes} phút`}</span>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>

            <p className="rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-bold text-blue-900">
              Tổng cộng: {plan.length} buổi · {number(plan.length * CLASS_HUNT_SLOT_MINUTES)} phút · {number(plannedDiamonds)} kim cương
            </p>
            {requirementsText && (
              <p className="flex items-start gap-2 text-xs text-slate-600"><UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />Yêu cầu: {requirementsText}</p>
            )}
            {note.trim() && (
              <p className="flex items-start gap-2 whitespace-pre-line rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-semibold leading-5 text-rose-700">
                <NotebookPen className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{note.trim()}</span>
              </p>
            )}
            {issues.length > 0 && (
              <ul className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-5 text-amber-900">
                {issues.map((issue) => (
                  <li key={issue} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{issue}</li>
                ))}
              </ul>
            )}
            {visibleRejection && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs leading-5 text-rose-900">
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div className="min-w-0">
                  <p className="text-sm font-extrabold">Chưa đăng được lớp</p>
                  {visibleRejection.conflicts.length > 0 ? (
                    <>
                      <p className="mt-0.5">Học viên đã có lịch vào {visibleRejection.conflicts.length} buổi sau. Hãy đổi slot hoặc ngày bắt đầu rồi đăng lại.</p>
                      <ul className="mt-1.5 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-4 font-semibold">
                        {visibleRejection.conflicts.map((conflict) => (
                          <li key={`${conflict.date}-${conflict.start}`} className="break-words">
                            {formatDate(conflict.date)} · {conflict.start}{conflict.subjectName ? ` (gói ${conflict.subjectName})` : ''}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : <p className="mt-0.5 break-words">{visibleRejection.message}</p>}
                </div>
              </div>
            )}
            <Button fullWidth size="lg" type="button" onClick={() => void handleCheck()} loading={checking} disabled={issues.length > 0 || plan.length === 0} className="uppercase tracking-wide">
              <Send className="h-4 w-4" />
              Đăng CLASS HUNTING
            </Button>
          </Card>
        </aside>
      </div>

      <Card padding="none">
        <div className="flex flex-col gap-4 border-b border-slate-100 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-extrabold text-slate-950">Danh sách yêu cầu</h2>
            <p className="mt-1 text-sm text-slate-500">Theo dõi yêu cầu đang mở, đã có gia sư nhận, đã hết hạn hoặc đã hủy.</p>
          </div>
          <Button type="button" variant="outline" onClick={() => void loadHunts()} loading={huntsLoading} className="self-start whitespace-nowrap lg:self-auto">
            <RefreshCw className="h-4 w-4" />
            Làm mới
          </Button>
        </div>
        <div className="flex gap-2 overflow-x-auto px-5 py-3 sm:px-6">
          {([
            ['all', 'Tất cả', counts.all],
            ['open', 'Đang mở', counts.open],
            ['claimed', 'Đã nhận', counts.claimed],
            ['expired', 'Hết hạn', counts.expired],
            ['cancelled', 'Đã hủy', counts.cancelled],
            ...(counts.release_pending > 0 || statusFilter === 'release_pending'
              ? [['release_pending', 'Chờ duyệt nhả lớp', counts.release_pending] as [StatusFilter, string, number]]
              : []),
          ] as Array<[StatusFilter, string, number]>).map(([status, label, count]) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`min-h-9 shrink-0 rounded-lg px-3 text-xs font-bold transition active:scale-[0.98] ${statusFilter === status
                ? (status === 'release_pending' ? 'bg-rose-600 text-white' : 'bg-blue-700 text-white')
                : status === 'release_pending' ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 hover:bg-rose-100' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
            >
              {label} ({count})
            </button>
          ))}
        </div>
        {huntsError && (
          <div className="mx-5 mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 sm:mx-6" role="alert">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p>{huntsError}</p>
              <Button type="button" variant="outline" size="sm" className="mt-3 border-rose-200 bg-white text-rose-700 hover:bg-rose-100" onClick={() => void loadHunts()}>
                Thử lại
              </Button>
            </div>
          </div>
        )}
        {huntsLoading ? (
          <div className="space-y-3 p-5 sm:p-6" role="status" aria-live="polite" aria-busy="true" aria-label="Đang tải danh sách CLASS HUNTING">
            {[1, 2, 3].map((item) => <div key={item} className="h-28 animate-pulse rounded-xl bg-slate-100" />)}
          </div>
        ) : filteredHunts.length === 0 ? (
          <EmptyState icon={<Target className="h-8 w-8" />} title="Chưa có yêu cầu phù hợp" description="Khi giáo vụ đăng một lịch mới, yêu cầu sẽ xuất hiện tại đây." />
        ) : (
          <div className="grid gap-3 p-5 sm:p-6">
            {filteredHunts.map((hunt) => {
              const status = huntStatusMeta(hunt.status)
              const requirement = describeClassHuntTeacherRequirements(hunt.teacherRequirements)
              return (
                <article key={hunt.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-blue-200">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${status.className}`}>{status.label}</span>
                        <span className="text-xs font-semibold text-slate-500">{hunt.sessionCount} buổi, {hunt.minutes} phút/buổi</span>
                        {hunt.status === 'open' && hunt.activeTeacherCount !== undefined && (
                          <span className="text-xs text-slate-500">· Hiển thị cho {hunt.activeTeacherCount} gia sư</span>
                        )}
                        <ClassFormatTag requirements={hunt.teacherRequirements} />
                        {hunt.studentAudience ? (
                          <StudentAudienceTag audience={hunt.studentAudience} />
                        ) : hunt.status === 'open' && (
                          <button
                            type="button"
                            onClick={() => openEdit(hunt)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            Chưa chọn đối tượng · bấm để chọn
                          </button>
                        )}
                      </div>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Học viên</p>
                          <p className="mt-1 break-words text-sm font-extrabold text-slate-900">{hunt.student?.name || 'Học viên đã ẩn'}</p>
                          <p className="mt-0.5 break-all font-mono text-xs font-semibold text-slate-500">{hunt.student?.code || ''}</p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Gói học</p>
                          <p className="mt-1 break-words text-sm font-extrabold text-slate-900">{hunt.subject.name}</p>
                        </div>
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Gia sư</p>
                          {hunt.claimedTeacher ? (
                            <>
                              <p className="mt-1 break-words text-sm font-extrabold text-slate-900">{hunt.claimedTeacher.code || hunt.claimedTeacher.name}</p>
                              {hunt.claimedTeacher.code && hunt.claimedTeacher.name && hunt.claimedTeacher.name !== hunt.claimedTeacher.code && (
                                <p className="mt-0.5 break-words text-xs text-slate-500">{hunt.claimedTeacher.name}</p>
                              )}
                            </>
                          ) : (
                            <p className="mt-1 text-sm font-extrabold text-slate-900">Đang chờ nhận</p>
                          )}
                          {requirement && <p className="mt-0.5 text-xs text-slate-500">Yêu cầu: {requirement}</p>}
                        </div>
                        <div>
                          <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Đơn giá lớp</p>
                          {!isAdmin ? (
                            <p className="mt-1 text-sm font-semibold text-slate-500">Chỉ Admin xem đơn giá</p>
                          ) : hunt.classHuntCompensation ? (
                            <>
                              <p className="mt-1 break-words text-sm font-extrabold text-slate-900">{formatVND(hunt.classHuntCompensation.ratePerMinute)}/phút</p>
                              <p className="mt-0.5 text-xs text-slate-500">Đơn giá riêng đã chốt, không nhân level</p>
                            </>
                          ) : (
                            <p className="mt-1 text-sm font-semibold text-slate-500">Theo đơn giá môn x level</p>
                          )}
                          {hunt.promoDiscountPercent && <PromoDiscountPill percent={hunt.promoDiscountPercent} className="mt-1.5" />}
                        </div>
                      </div>
                      {(hunt.note || hunt.promoDiscountPercent) && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 px-3 py-2">
                          {hunt.note && (
                            <p className="flex min-w-0 items-start gap-2 whitespace-pre-line text-xs font-semibold leading-5 text-rose-700">
                              <NotebookPen className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span className="min-w-0 break-words">{hunt.note}</span>
                            </p>
                          )}
                          {hunt.promoDiscountPercent && <PromoSaleChip />}
                        </div>
                      )}
                      <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-slate-600"><CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />{formatSlots(hunt, true)}</p>
                      {isReleasePending(hunt) && hunt.releaseRequest && (
                        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-extrabold text-rose-800">
                            <LogOut className="h-4 w-4" />
                            Gia sư {hunt.releaseRequest.teacherCode || hunt.releaseRequest.teacherName} xin nhả lớp
                            <span className="text-xs font-semibold text-rose-600">· {formatDateTimeVN(hunt.releaseRequest.requestedAt)}</span>
                          </p>
                          <p className="mt-1 text-sm text-rose-900"><span className="font-bold">Lý do:</span> {hunt.releaseRequest.reasonLabel}{hunt.releaseRequest.note ? ` — ${hunt.releaseRequest.note}` : ''}</p>
                          <p className="mt-1 text-xs text-rose-700">Chưa duyệt thì lớp vẫn giữ cho gia sư này. Duyệt = gỡ các buổi chưa dạy khỏi lịch gia sư, trả kim cương đang giữ cho học viên, mở lại lớp trên Class Hunting.</p>
                          <div className="mt-3 flex flex-wrap gap-2">
                            <Button type="button" size="sm" variant="danger" onClick={() => openReleaseDecision(hunt, 'approve')}>
                              <Check className="h-4 w-4" />
                              Duyệt nhả lớp
                            </Button>
                            <Button type="button" size="sm" variant="outline" onClick={() => openReleaseDecision(hunt, 'reject')}>
                              <XCircle className="h-4 w-4" />
                              Từ chối
                            </Button>
                          </div>
                        </div>
                      )}
                      {hunt.lastRelease && !isReleasePending(hunt) && (
                        <p className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600">
                          <LogOut className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="min-w-0 break-words">
                            {hunt.status === 'open' ? 'Mở lại sau khi' : 'Trước đây'} gia sư <b>{hunt.lastRelease.teacherCode || hunt.lastRelease.teacherName}</b> nhả lớp {formatDateTimeVN(hunt.lastRelease.releasedAt)}
                            {' '}· {hunt.lastRelease.reasonLabel}{hunt.lastRelease.note ? ` — ${hunt.lastRelease.note}` : ''}
                            {(hunt.releaseCount || 0) > 1 ? ` · đã bị nhả ${hunt.releaseCount} lần` : ''}
                          </span>
                        </p>
                      )}
                    </div>
                    {hunt.status === 'open' && (
                      <div className="flex flex-wrap gap-2 self-start lg:flex-col lg:items-stretch">
                        <Button type="button" variant="outline" size="sm" onClick={() => openEdit(hunt)} className="whitespace-nowrap">
                          <Pencil className="h-4 w-4" />
                          Sửa
                        </Button>
                        <Button type="button" variant="danger" size="sm" onClick={() => setCancelTarget(hunt)} className="whitespace-nowrap">
                          <XCircle className="h-4 w-4" />
                          Hủy yêu cầu
                        </Button>
                      </div>
                    )}
                    {(hunt.status === 'cancelled' || hunt.status === 'expired') && (
                      <div className="flex flex-wrap gap-2 self-start lg:flex-col lg:items-stretch">
                        <Button type="button" variant="outline" size="sm" onClick={() => void repostHunt(hunt)} className="whitespace-nowrap">
                          <RotateCcw className="h-4 w-4" />
                          Đăng lại
                        </Button>
                        <Button type="button" variant="danger" size="sm" onClick={() => setArchiveTarget(hunt)} className="whitespace-nowrap">
                          <Trash2 className="h-4 w-4" />
                          Xoá
                        </Button>
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => { if (!publishing) setConfirm(null) }}
        onConfirm={() => void handlePublish()}
        title="Đăng CLASS HUNTING?"
        confirmLabel="Đăng lớp"
        loading={publishing}
        consequence={confirm?.draft.promoDiscountPercent
          ? `Lịch và kim cương chỉ được giữ khi một gia sư nhận lớp thành công và không trùng ca. Lớp ưu đãi: lương = đơn giá môn x level gia sư, giảm ${confirm.draft.promoDiscountPercent}%, chốt lúc gia sư nhận lớp.`
          : 'Lịch và kim cương chỉ được giữ khi một gia sư nhận lớp thành công và không trùng ca. Lương theo đơn giá môn x level gia sư, giống lớp thường.'}
      >
        {confirm && (
          <div className="space-y-3 rounded-xl bg-white p-3 text-sm">
            <p className="text-slate-700">
              <strong className="text-slate-950">{selectedStudent?.name}</strong> · {confirm.preview.subject?.name || selectedSubject?.name}
            </p>
            <p className="font-bold text-slate-900">
              {confirmSlots.length} buổi · {number(confirmSlots.length * CLASS_HUNT_SLOT_MINUTES)} phút · {number(confirmSlots.length * classHuntPromoPointsPer25Minutes(confirm.draft.promoDiscountPercent ?? undefined))} kim cương
            </p>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-600">Đối tượng: <StudentAudienceTag audience={confirm.draft.studentAudience} /></p>
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-600">Hình thức: <ClassFormatTag requirements={confirm.draft.teacherRequirements} /></p>
            {confirm.draft.promoDiscountPercent ? (
              <PromoRateCard percent={confirm.draft.promoDiscountPercent} />
            ) : (
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-600">
                Loại lớp: <PromoBadge />
              </p>
            )}
            {confirmSlots.length > 0 && (
              <p className="text-xs text-slate-500">Từ {formatDate(confirmSlots[0].date)} đến {formatDate(confirmSlots[confirmSlots.length - 1].date)}</p>
            )}
            <p className="flex items-start gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs leading-5 text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Hiển thị cho toàn bộ {confirm.preview.activeTeacherCount ?? '—'} gia sư đang hoạt động
                {describeClassHuntTeacherRequirements(confirm.draft.teacherRequirements)
                  ? `; ${confirm.preview.matchingTeacherCount ?? 0} gia sư phù hợp yêu cầu ${describeClassHuntTeacherRequirements(confirm.draft.teacherRequirements)}.`
                  : '.'}
              </span>
            </p>
            {confirm.draft.note && (
              <p className="flex items-start gap-2 whitespace-pre-line rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold leading-5 text-rose-700">
                <NotebookPen className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">Ghi chú hiện cho gia sư: {confirm.draft.note}</span>
              </p>
            )}
          </div>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onConfirm={() => void handleCancel()}
        title="Hủy CLASS HUNTING đang mở?"
        description="Gia sư sẽ không còn thấy yêu cầu này để nhận lớp."
        consequence="Yêu cầu đã có gia sư nhận không thể hủy từ màn hình này."
        confirmLabel="Hủy yêu cầu"
        confirmVariant="danger"
        loading={cancelling}
      />
      <Modal
        open={Boolean(releaseTarget)}
        onClose={() => { if (!resolvingRelease) setReleaseTarget(null) }}
        title={releaseTarget?.decision === 'approve' ? 'Duyệt nhả lớp?' : 'Từ chối nhả lớp?'}
        footer={(
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="outline" onClick={() => setReleaseTarget(null)} disabled={resolvingRelease}>Đóng</Button>
            <Button
              type="button"
              variant={releaseTarget?.decision === 'approve' ? 'danger' : 'primary'}
              onClick={() => void handleResolveRelease()}
              loading={resolvingRelease}
            >
              {releaseTarget?.decision === 'approve' ? 'Duyệt nhả lớp' : 'Từ chối yêu cầu'}
            </Button>
          </div>
        )}
      >
        {releaseTarget && (
          <div className="space-y-3 text-sm text-slate-700">
            <p className="font-semibold text-slate-900">
              {releaseTarget.hunt.student?.name || 'Học viên'} · {releaseTarget.hunt.subject.name} · Gia sư {releaseTarget.hunt.releaseRequest?.teacherCode || releaseTarget.hunt.claimedTeacher?.code || releaseTarget.hunt.claimedTeacher?.name}
            </p>
            {releaseTarget.hunt.releaseRequest && (
              <p className="rounded-lg bg-slate-100 px-3 py-2">
                <b>Lý do:</b> {releaseTarget.hunt.releaseRequest.reasonLabel}{releaseTarget.hunt.releaseRequest.note ? ` — ${releaseTarget.hunt.releaseRequest.note}` : ''}
              </p>
            )}
            {releaseTarget.decision === 'approve' ? (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                Các buổi chưa dạy sẽ bị gỡ khỏi lịch gia sư (trạng thái “đã nhả”), kim cương đang giữ của học viên cho các buổi đó được trả lại, và lớp mở lại trên Class Hunting cho gia sư khác nhận. Lớp đã có buổi điểm danh thì không duyệt được.
              </p>
            ) : (
              <p className="rounded-lg border border-slate-200 bg-white px-3 py-2">Lớp và lịch dạy giữ nguyên cho gia sư hiện tại. Gia sư nhận được thông báo chưa được duyệt.</p>
            )}
            <label className="block">
              <span className="text-xs font-bold text-slate-500">Ghi chú gửi gia sư (không bắt buộc)</span>
              <textarea
                value={releaseAdminNote}
                onChange={(event) => setReleaseAdminNote(event.target.value.slice(0, CLASS_HUNT_RELEASE_NOTE_MAX))}
                rows={2}
                maxLength={CLASS_HUNT_RELEASE_NOTE_MAX}
                className="mt-1 w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100"
              />
            </label>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => { if (!archiving) setArchiveTarget(null) }}
        onConfirm={() => void handleArchive()}
        title="Xoá yêu cầu khỏi danh sách?"
        description={archiveTarget ? `${archiveTarget.student?.name || 'Học viên'} · ${archiveTarget.subject.name} · ${archiveTarget.status === 'cancelled' ? 'Đã hủy' : 'Đã hết hạn'}` : undefined}
        consequence="Yêu cầu sẽ ẩn khỏi Danh sách yêu cầu. Không ảnh hưởng lịch học, kim cương hay gia sư; hệ thống vẫn lưu nhật ký để đối soát."
        confirmLabel="Xoá"
        confirmVariant="danger"
        loading={archiving}
      />
      <Modal
        open={Boolean(editTarget)}
        onClose={() => { if (!savingEdit) setEditTarget(null) }}
        title="Sửa yêu cầu CLASS HUNTING"
        footer={(
          <div className="grid grid-cols-2 gap-3">
            <Button type="button" variant="outline" onClick={() => setEditTarget(null)} disabled={savingEdit}>Đóng</Button>
            <Button type="button" onClick={() => void handleSaveEdit()} loading={savingEdit}>Lưu thay đổi</Button>
          </div>
        )}
      >
        {editTarget && (
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <strong className="text-slate-950">{editTarget.student?.name || 'Học viên'}</strong> · {editTarget.subject.name} · {editTarget.sessionCount} buổi
            </p>
            <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600">
              Lớp đang mở sửa được chương trình khuyến mãi, đối tượng học viên, ghi chú và yêu cầu giáo viên. Muốn đổi lịch học hoặc số buổi: bấm Hủy yêu cầu, sau đó bấm Đăng lại.
            </p>
            {editTarget.classHuntCompensation ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-800">
                Lớp này dùng đơn giá riêng nên không đổi sang lớp ưu đãi được. Muốn áp ưu đãi: Hủy yêu cầu rồi Đăng lại.
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-700">Chương trình khuyến mãi</p>
                <ClassOfferTypePicker
                  name="class-hunt-edit-offer-type"
                  value={editOfferType}
                  onChange={setEditOfferType}
                  discount={editPromoDiscount}
                  onDiscountChange={setEditPromoDiscount}
                />
              </div>
            )}
            <ClassFormatPicker name="class-hunt-edit-format" value={editClassFormat} onChange={setEditClassFormat} address={editClassAddress} onAddressChange={setEditClassAddress} />
            <StudentAudiencePicker
              name="class-hunt-edit-student-audience"
              value={editAudience}
              onChange={setEditAudience}
              gridClassName="sm:grid-cols-3"
            />
            <label className="block">
              <span className="mb-1.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                  <NotebookPen className="h-3.5 w-3.5 text-rose-600" />
                  Ghi chú cho gia sư
                </span>
                <span className={`text-[11px] tabular-nums ${editNote.trim().length > CLASS_HUNT_NOTE_MAX_LENGTH ? 'font-bold text-rose-600' : 'text-slate-400'}`}>
                  {editNote.trim().length}/{CLASS_HUNT_NOTE_MAX_LENGTH}
                </span>
              </span>
              <textarea
                value={editNote}
                onChange={(event) => setEditNote(event.target.value)}
                rows={3}
                maxLength={CLASS_HUNT_NOTE_MAX_LENGTH + 50}
                className={`${FIELD} min-h-[5.5rem] resize-y py-2.5 leading-6`}
                placeholder="VD: Môn Toán lớp 5, bé hỏng kiến thức phần phân số, cần giáo viên kiên nhẫn."
              />
            </label>
            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset>
                <legend className="mb-2 text-xs font-bold text-slate-700">Loại giáo viên</legend>
                <div className="space-y-2">
                  {CLASS_HUNT_TEACHER_TYPES.map((type) => (
                    <label key={type} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-800">
                      <input
                        type="checkbox"
                        checked={editTypes.includes(type)}
                        onChange={() => setEditTypes((current) => current.includes(type) ? current.filter((item) => item !== type) : [...current, type])}
                        className="h-4 w-4 accent-blue-700"
                      />
                      {CLASS_HUNT_TEACHER_TYPE_LABELS[type]}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-2 text-xs font-bold text-slate-700">Giới tính</legend>
                <div className="space-y-2">
                  {(['any', 'female', 'male'] as ClassHuntTeacherGender[]).map((value) => (
                    <label key={value} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-slate-800">
                      <input type="radio" name="class-hunt-edit-gender" checked={editGender === value} onChange={() => setEditGender(value)} className="h-4 w-4 accent-blue-700" />
                      {CLASS_HUNT_GENDER_LABELS[value]}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
