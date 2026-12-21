import { getCatalogSubjectId } from '@/lib/courseIdentity'
import { useEffect, useState, useMemo } from 'react'
import { doc, getDoc, collection, query, where, onSnapshot, orderBy, updateDoc, serverTimestamp, addDoc, runTransaction, getDocs } from 'firebase/firestore'
import { db, calculateSalary } from '@/lib/firebase'
import { additionalCurriculumLinksOf } from '@/lib/curriculumLinks'
import { Student, StudentSubject, Lesson, BookingRequest } from '@/types'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { StatusBadge } from '@/components/ui/Badge'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { StudentFormModal } from '@/components/students/StudentFormModal'
import { AddSessionsModal } from '@/components/students/AddSessionsModal'
import { EditCourseEntryModal } from '@/components/students/EditCourseEntryModal'
import { DeleteCourseEntryDialog } from '@/components/students/DeleteCourseEntryDialog'
import { SubjectPackageModal } from '@/components/students/SubjectPackageModal'
import { StudentCourseOverview } from '@/components/students/StudentCourseOverview'
import { AddCallMinutesModal, CallMinutesBadge, StudentCallMinutesPanel, useCallMinutesSummary } from '@/components/students/StudentCallMinutes'
import { ConfirmDialog } from '@/components/shared/ConfirmDialog'
import { ArrowLeft, BookOpen, Copy, ExternalLink, AlertTriangle, RefreshCw, Undo2, RotateCcw, Calculator, Edit, Trash2, Plus, ChevronDown, Calendar, Star, CheckSquare, Gift, PhoneCall } from 'lucide-react'
import { toast } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { formatMoney, formatPricePerMinute, getSessionLevel, SESSION_LEVEL_TEXT_CLASS } from '@/lib/constants'
import { DiamondPointsIcon } from '@/components/shared/DiamondPointsIcon'
import { calculateLessonPoints, getBookingPoints, getCourseRatePer25Minutes, getLessonPoints, normalizePointsPer25Minutes } from '@/lib/points'
import { courseDeletionBlock, courseDeletionBlockMessage, studentFieldsAfterCourseRemoval } from '@/lib/courseDeletion'
import { getCanonicalSubjectRate, getCountryRate } from '@/lib/countryPricing'
import { teacherDisplayName } from '@/lib/teacherDisplay'
import { buildPayrollApprovalFields } from '@/lib/payrollReapproval'
import { isGroupClass } from '@/lib/groupClasses'
import { classHuntCompensationFromLesson, salaryForLesson } from '@/lib/classHuntCompensation'
import { courseSalePricePerMinute, manualPromoPointsPer25Minutes, normalizeManualPromoDiscount } from '@/lib/manualPromoDiscount'
import { SaleSalaryAmount } from '@/components/shared/SaleSalary'
import { promoDiscountPercentOf } from '@/components/shared/ClassHuntPromo'
import { planCourseSaleApprovedLessonReprice, planCourseSaleBookingReprice, type CourseSaleApprovedLessonPlan } from '@/lib/courseSaleBookings'
import { OnlineClassroomPilotCard } from '@/components/admin/OnlineClassroomPilotCard'
import { ONLINE_CLASSROOM_PILOT_ACTIVE } from '@/lib/classroomPilotSwitch'
import { StudentHoldLedgerPanel } from '@/components/bookings/StudentHoldLedgerPanel'
import {
  assertAutomaticReconciliationRollbackAllowed,
  isBookingHoldingStudentFund,
  lessonSettlementFacts,
  requiresIndividualSubjectReconciliation,
  settleApprovedLessonBookings,
} from '@/lib/bookingLogic'

/**
 * Quy đổi "buổi" sang PHÚT học để giáo vụ đọc nhanh.
 * Số buổi trên thẻ môn học được tính theo đơn vị 25 phút (points / 25), nên
 * 1 buổi = 25 phút. Không dùng minutesPerSession của gói ở đây vì con số buổi
 * đang hiển thị không dựa trên field đó.
 */
const MINUTES_PER_SESSION_UNIT = 25
const sessionsToMinutes = (sessions25: number) => Math.max(0, Math.round(sessions25 * MINUTES_PER_SESSION_UNIT))
const COURSE_TABLE_V2 = true

function withUsedMinutes(pkg: StudentSubject, usedMinutes: number): StudentSubject {
  const safeUsedMinutes = Math.max(0, usedMinutes)
  const remainingMinutes = Math.max(0, pkg.totalMinutes - safeUsedMinutes)
  const minutesPerSession = pkg.minutesPerSession || 50
  const usedSessionsRaw = safeUsedMinutes / minutesPerSession
  const usedSessions = Math.abs(usedSessionsRaw - Math.round(usedSessionsRaw)) < 0.001
    ? Math.round(usedSessionsRaw)
    : Math.round(usedSessionsRaw * 100) / 100

  return {
    ...pkg,
    usedMinutes: safeUsedMinutes,
    remainingMinutes,
    usedSessions,
    remainingSessions: Math.floor(remainingMinutes / minutesPerSession),
  }
}

interface CalculatedBatch {
  id: string
  createdAt: string
  totalSessions: number
  usedSessions: number
  remainingSessions: number
  status: 'active' | 'completed'
}

function calculateBatchesFIFO(
  batches: any[] | undefined,
  totalSessions: number,
  usedSessions: number,
  createdAtFallback: string
): CalculatedBatch[] {
  const rawBatches = batches && batches.length > 0
    ? [...batches]
    : [{ id: '1', createdAt: createdAtFallback, totalSessions }]

  rawBatches.sort((a, b) => Number(a.id) - Number(b.id))

  let remainingUsed = usedSessions
  return rawBatches.map((batch) => {
    let allocatedUsed = 0
    if (remainingUsed > 0) {
      if (remainingUsed >= batch.totalSessions) {
        allocatedUsed = batch.totalSessions
        remainingUsed -= batch.totalSessions
      } else {
        allocatedUsed = remainingUsed
        remainingUsed = 0
      }
    }
    const remaining = batch.totalSessions - allocatedUsed
    return {
      id: batch.id,
      createdAt: batch.createdAt,
      totalSessions: batch.totalSessions,
      usedSessions: allocatedUsed,
      remainingSessions: remaining,
      status: remaining <= 0 ? 'completed' : 'active'
    }
  })
}

export function StudentDetailPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuthStore()
  const [student, setStudent] = useState<Student | null>(null)
  const [lessons, setLessons] = useState<Lesson[]>([])
  const [bookingRequests, setBookingRequests] = useState<BookingRequest[]>([])
  // % SALE của từng ca ưu đãi (mọi trạng thái) để gắn nhãn lương buổi đã giảm.
  const [promoPercentByBookingId, setPromoPercentByBookingId] = useState<Map<string, number>>(() => new Map())
  // Mọi ca của học viên (kể cả đã đóng) để nhắc khóa SALE còn ca tính giá thường.
  const [allStudentBookings, setAllStudentBookings] = useState<BookingRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [showEdit, setShowEdit] = useState(false)
  const [addSessionsContext, setAddSessionsContext] = useState<{ mode: 'payment' | 'gift'; subjectId?: string } | null>(null)
  const [editCourseEntryContext, setEditCourseEntryContext] = useState<{ subjectId: string; batchId: string } | null>(null)
  const [deleteCourseEntryContext, setDeleteCourseEntryContext] = useState<{ subjectId: string; batchId: string } | null>(null)
  const [reconciling, setReconciling] = useState(false)
  const [syncSaleLessonsTarget, setSyncSaleLessonsTarget] = useState<{ course: StudentSubject; plan: CourseSaleApprovedLessonPlan } | null>(null)
  const [syncingSaleLessons, setSyncingSaleLessons] = useState(false)
  const [reversingLesson, setReversingLesson] = useState<Lesson | null>(null)
  const [actioning, setActioning] = useState(false)
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null)
  const [selectedBookingIds, setSelectedBookingIds] = useState<string[]>([])
  const [cancellingSpecific, setCancellingSpecific] = useState(false)

  // State variables for subject package management
  const [editingSubjectId, setEditingSubjectId] = useState<string | undefined>(undefined)
  const [showSubjectPkg, setShowSubjectPkg] = useState(false)
  const [showAddCallMinutes, setShowAddCallMinutes] = useState(false)
  const callMinutes = useCallMinutesSummary(student && !isGroupClass(student) ? student : null)
  const [expandedSubjectId, setExpandedSubjectId] = useState<string | null>(null)
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>('all')
  const [changingSubjectLessonId, setChangingSubjectLessonId] = useState<string | null>(null)
  const [selectedHistoryLessonIds, setSelectedHistoryLessonIds] = useState<Set<string>>(new Set())
  const [bulkSubjectId, setBulkSubjectId] = useState('')
  const [bulkChangingSubject, setBulkChangingSubject] = useState(false)
  const [historyFilters, setHistoryFilters] = useState({
    date: '',
    teacher: '',
    subject: 'all',
    book: '',
    minutes: 'all',
    comment: '',
    salary: 'all',
    status: 'all',
    action: 'all',
  })

  // Live rates per (subjectId, teacherId) for drift detection / recalc
  const [liveRates, setLiveRates] = useState<{
    subjectPrice: Record<string, any>
    teacherLevel: Record<string, number>
    teacherUid: Record<string, string>
    teacherCountry: Record<string, string>
    teacherPoints: Record<string, number>
    teacherLabel: Record<string, string>
    /** Gia sư không còn hồ sơ (đã xóa) — không được coi là giá mặc định 25. */
    missingTeacherIds: Record<string, true>
  }>({ subjectPrice: {}, teacherLevel: {}, teacherUid: {}, teacherCountry: {}, teacherPoints: {}, teacherLabel: {}, missingTeacherIds: {} })
  const [recalcLesson, setRecalcLesson] = useState<{
    lesson: Lesson
    newPrice: number
    newCurrency: string
    newLevel: number
    newSalary: number
    payrollPaid: boolean
    payrollIds: string[]
  } | null>(null)
  const [recalcOpening, setRecalcOpening] = useState(false)

  useEffect(() => {
    if (!id) return
    // Subscribe to student doc so it updates after reconcile / approval
    const unsubStudent = onSnapshot(doc(db, 'students', id), (snap) => {
      if (snap.exists()) setStudent({ id: snap.id, ...snap.data() } as Student)
      setLoading(false)
    })

    const q = query(
      collection(db, 'lessons'),
      where('studentId', '==', id)
    )
    const unsubLessons = onSnapshot(q, (snap) => {
      const docs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as Lesson))
      docs.sort((a, b) => (b.date > a.date ? 1 : b.date < a.date ? -1 : 0))
      setLessons(docs)
    })

    // Keep this query single-field: the production project deliberately does
    // not depend on a studentId+status composite index. Filter lifecycle
    // status in memory so the profile still shows every active hold even when
    // an index has not been provisioned in a particular environment.
    const qBookings = query(
      collection(db, 'bookingRequests'),
      where('studentId', '==', id),
    )
    const unsubBookings = onSnapshot(qBookings, (snap) => {
      const allDocs = snap.docs.map((d) => ({ id: d.id, ...d.data() } as BookingRequest))
      const promoPercents = new Map<string, number>()
      allDocs.forEach((booking) => {
        const percent = promoDiscountPercentOf(booking)
        if (percent === undefined) return
        promoPercents.set(booking.id, percent)
        if (booking.lessonId) promoPercents.set(`lesson:${booking.lessonId}`, percent)
      })
      setPromoPercentByBookingId(promoPercents)
      setAllStudentBookings(allDocs)
      const docs = allDocs.filter((booking) => booking.status === 'confirmed' || booking.status === 'pending')
      setBookingRequests(docs)
    }, (error) => {
      console.error('Error loading student booking requests:', error)
      toast.error('Không tải được các ca đang giữ của học viên')
    })

    return () => { unsubStudent(); unsubLessons(); unsubBookings() }
  }, [id])

  // Load live subject prices & teacher levels referenced by approved lessons or student primary subject
  useEffect(() => {
    if (lessons.length === 0 && !student?.subjectId) return
    const subjectIds = Array.from(new Set([
      ...lessons.map(l => l.subjectId),
      student?.subjectId
    ].filter(Boolean) as string[]))
    const teacherIds = Array.from(new Set(lessons.map(l => l.teacherId).filter(Boolean)))
    let cancelled = false
    Promise.all([
      Promise.all(subjectIds.map(sid => getDoc(doc(db, 'subjects', getCatalogSubjectId(sid))).then(s => {
        const data = s.data()
        return [sid, {
          pricePerMinute: data?.pricePerMinute ?? 0,
          pricePerMinuteVN: data?.pricePerMinuteVN ?? data?.pricePerMinute ?? 0,
          pricePerMinutePH: data?.pricePerMinutePH ?? data?.pricePerMinute ?? 0,
          pricePerMinuteNative: data?.pricePerMinuteNative ?? data?.pricePerMinute ?? 0,
          otherCountriesPrices: data?.otherCountriesPrices || {},
          countryPrices: data?.countryPrices || {},
          currency: data?.currency,
        }] as const
      }))),
      Promise.all(teacherIds.map(tid => getDoc(doc(db, 'teachers', tid)).then(t => {
        const data = t.data()
        return [
          tid,
          data?.level ?? 1,
          data?.uid ?? '',
          data?.country ?? 'VN',
          data?.pointsPer25Minutes ?? 25,
          teacherDisplayName(data?.code, data?.name),
          !t.exists(),
        ] as const
      }))),
    ]).then(([subjs, tchrs]) => {
      if (cancelled) return
      const subjectPrice: Record<string, any> = {}
      subjs.forEach(([k, v]) => { subjectPrice[k] = v })
      const teacherLevel: Record<string, number> = {}
      const teacherUid: Record<string, string> = {}
      const teacherCountry: Record<string, string> = {}
      const teacherPoints: Record<string, number> = {}
      const teacherLabel: Record<string, string> = {}
      const missingTeacherIds: Record<string, true> = {}
      tchrs.forEach(([k, lv, uid, country, points, displayName, missing]) => {
        if (missing) missingTeacherIds[k] = true
        teacherLevel[k] = lv as number
        teacherUid[k] = uid as string
        teacherCountry[k] = country as string
        teacherPoints[k] = Number(points) || 25
        teacherLabel[k] = displayName
      })
      setLiveRates({ subjectPrice, teacherLevel, teacherUid, teacherCountry, teacherPoints, teacherLabel, missingTeacherIds })
    })
    return () => { cancelled = true }
  }, [lessons.length, student?.subjectId])

  // Class Hunt lessons keep their published rate even if a subject or teacher
  // rate later changes. Normal lessons retain the existing live-rate preview.
  const expectedSalary = (lesson: Lesson) => {
    const country = liveRates.teacherCountry[lesson.teacherId] ?? 'VN'
    const rates = liveRates.subjectPrice[lesson.subjectId]
    const { price: basePrice, currency } = rates
      ? getCountryRate(rates, country)
      : { price: lesson.pricePerMinute ?? 0, currency: lesson.currency || 'VND' }
    // Khóa SALE: giá hiện tại của buổi là giá gói đã giảm % (giống ô chọn khóa).
    const lessonCourse = student?.subjects?.find((subject) => subject.subjectId === lesson.subjectId)
    const price = rates ? courseSalePricePerMinute(basePrice, lessonCourse?.promoDiscountPercent, currency) : basePrice
    const level = liveRates.teacherLevel[lesson.teacherId] ?? lesson.teacherLevel ?? 1
    return salaryForLesson(lesson, { pricePerMinute: price, currency, level, calculate: calculateSalary })
  }

  // Buổi SALE: lương giá gốc (giá gói hiện tại x cấp gia sư) để gạch ngang cạnh lương đã giảm.
  const lessonSaleSalary = (lesson: Lesson): { percent: number; regularSalary: number } | null => {
    if (!(Number(lesson.salary) > 0)) return null
    const course = student?.subjects?.find((subject) => subject.subjectId === lesson.subjectId)
    const coursePercent = normalizeManualPromoDiscount(course?.promoDiscountPercent)
    const rates = liveRates.subjectPrice[lesson.subjectId]
    const { price, currency } = rates
      ? getCountryRate(rates, liveRates.teacherCountry[lesson.teacherId] ?? 'VN')
      : { price: 0, currency: lesson.currency || 'VND' }
    const bookingPercent = [...(lesson.bookingRequestIds || []), lesson.bookingRequestId || '']
      .map((bookingId) => promoPercentByBookingId.get(bookingId))
      .find((percent) => percent !== undefined) ?? promoPercentByBookingId.get(`lesson:${lesson.id}`)
    // Buổi không có ca ưu đãi nhưng đã tính theo giá khóa SALE (vd đổi sang khóa SALE).
    const percent = bookingPercent ?? (
      coursePercent > 0 && price > 0 && Number(lesson.pricePerMinute) === courseSalePricePerMinute(price, coursePercent, currency)
        ? coursePercent
        : undefined
    )
    if (!percent || !(price > 0)) return null
    const level = liveRates.teacherLevel[lesson.teacherId] ?? lesson.teacherLevel ?? 1
    const regularSalary = calculateSalary(lesson.minutes, price, level, currency)
    return regularSalary > Number(lesson.salary) ? { percent, regularSalary } : null
  }

  // Open recalc dialog after checking payroll paid status
  const openRecalc = async (lesson: Lesson) => {
    if (classHuntCompensationFromLesson(lesson) || lesson.classHuntCompensation !== undefined) {
      toast.info('Rate CLASS HUNTING của buổi này đã được chốt. Hãy đối soát qua luồng duyệt lịch nếu cần.')
      return
    }
    setRecalcOpening(true)
    try {
      const { pricePerMinute, currency, level, salary } = expectedSalary(lesson)
      const payrollSnap = await getDocs(
        query(collection(db, 'payroll'), where('lessonId', '==', lesson.id)),
      )
      const docs = payrollSnap.docs.filter(d => !d.data().voided)
      const payrollIds = docs.map(d => d.id)
      const payrollPaid = docs.some(d => d.data().paid === true)
      setRecalcLesson({ lesson, newPrice: pricePerMinute, newCurrency: currency, newLevel: level, newSalary: salary, payrollPaid, payrollIds })
    } catch (err) {
      console.error(err)
      toast.error('Không thể kiểm tra payroll')
    } finally {
      setRecalcOpening(false)
    }
  }

  // A booking in either pending or confirmed state is still holding the student's fund.
  // Keep this total separate from the "future" list: attendance attaches a
  // lessonId before approval, but that booking is still holding the fund.
  // Duyệt buổi trước 10/08/2026 không đóng ca: ca confirmed trỏ về buổi ĐÃ DUYỆT
  // của chính học viên này là buổi đã học, không còn giữ kim cương.
  const settledBookingRequests = useMemo(
    () => settleApprovedLessonBookings(bookingRequests, lessonSettlementFacts(lessons)),
    [bookingRequests, lessons],
  )
  const heldBookings = useMemo(() => {
    const list = settledBookingRequests.filter(isBookingHoldingStudentFund)
    return [...list].sort((a: BookingRequest, b: BookingRequest) => {
      const dateA = a.requestedDate || ''
      const dateB = b.requestedDate || ''
      if (dateA !== dateB) return dateA.localeCompare(dateB)
      return (a.requestedStart || '').localeCompare(b.requestedStart || '')
    })
  }, [settledBookingRequests])

  const todayISO = useMemo(
    () => new Date(new Date().getTime() + 7 * 60 * 60 * 1000).toISOString().split('T')[0],
    [],
  )

  const upcomingHeldBookings = useMemo(
    () => heldBookings.filter((booking) => (booking.requestedDate || '') >= todayISO),
    [heldBookings, todayISO],
  )

  const overdueHeldBookings = useMemo(
    () => heldBookings.filter((booking) => (
      booking.requestedDate
      && booking.requestedDate < todayISO
      && !booking.lessonId
    )),
    [heldBookings, todayISO],
  )

  const awaitingApprovalHeldBookings = useMemo(
    () => heldBookings.filter((booking) => Boolean(booking.lessonId)),
    [heldBookings],
  )

  const handleCancelSpecificBookings = async (targetBookings: BookingRequest[]) => {
    if (targetBookings.length === 0 || !student || !id) return
    
    const confirmMessage = targetBookings.length === 1
      ? `Hủy ca học ngày ${targetBookings[0].requestedDate} lúc ${targetBookings[0].requestedStart}?`
      : `Bạn có chắc chắn muốn hủy ${targetBookings.length} ca học đã chọn và hoàn lại kim cương đang giữ?`
      
    if (!window.confirm(confirmMessage)) return
    
    setCancellingSpecific(true)
    try {
      const result = await runTransaction(db, async (tx) => {
        const studentRef = doc(db, 'students', id)
        const bookingRefs = targetBookings.map((booking) => doc(db, 'bookingRequests', booking.id))
        const [studentSnap, ...bookingSnaps] = await Promise.all([
          tx.get(studentRef),
          ...bookingRefs.map((bookingRef) => tx.get(bookingRef)),
        ])
        if (!studentSnap.exists()) throw new Error('STUDENT_NOT_FOUND')

        const activeBookings = bookingSnaps.flatMap((bookingSnap) => {
          if (!bookingSnap.exists()) return []
          const booking = { id: bookingSnap.id, ...bookingSnap.data() } as BookingRequest
          return booking.studentId === id
            && (booking.status === 'pending' || booking.status === 'confirmed')
            && !booking.lessonId
            ? [booking]
            : []
        })
        if (activeBookings.length === 0) return { count: 0, points: 0 }

        const studentData = { id: studentSnap.id, ...studentSnap.data() } as Student
        const currentHeld = studentData.reservedMinutes ?? studentData.heldMinutes ?? 0
        const totalPointsToRefund = activeBookings.reduce((sum, booking) => sum + getBookingPoints(booking), 0)
        const refundedPoints = Math.min(currentHeld, totalPointsToRefund)
        const nextHeld = currentHeld - refundedPoints

        // Booking only ever holds minutes (held += m); remainingMinutes is untouched until
        // lesson approval. So cancelling must ONLY release the hold — adding minutes back to
        // subjects[].remainingMinutes here would double-refund the student (matches the fix
        // in FutureBookingsPage and executeBatchCancel in BookingSchedulesPage).
        tx.update(studentRef, {
          reservedMinutes: nextHeld,
          heldMinutes: nextHeld,
          updatedAt: serverTimestamp(),
        })

        for (const booking of activeBookings) {
          const requestRef = doc(db, 'bookingRequests', booking.id)
          tx.update(requestRef, {
            status: 'released',
            releasedAt: serverTimestamp(),
            releasedBy: user?.uid ?? 'admin',
          })
        }

        tx.set(doc(collection(db, 'adminLogs')), {
          adminId: user?.uid ?? 'admin',
          action: 'CANCEL_SPECIFIC_BOOKINGS',
          targetType: 'student',
          targetId: id,
          changes: {
            studentName: studentData.name,
            cancelledCount: activeBookings.length,
            cancelledIds: activeBookings.map(b => b.id),
            refundedPoints,
            requestedRefundPoints: totalPointsToRefund,
          },
          createdAt: serverTimestamp(),
        })
        return { count: activeBookings.length, points: refundedPoints }
      })

      if (result.count === 0) toast.warning('Các ca đã được xử lý trước đó, hệ thống không hoàn trùng kim cương.')
      else toast.success(`Hủy thành công ${result.count} ca học và hoàn trả ${result.points} kim cương về quỹ học viên.`)
      setSelectedBookingIds([])
    } catch (err) {
      console.error('Cancel specific bookings failed:', err)
      toast.error('Gặp lỗi khi hủy các ca học đã chọn')
    } finally {
      setCancellingSpecific(false)
    }
  }

  const handleSuspendStudent = async () => {
    if (!id || !student) return
    if (!window.confirm(`Bạn có chắc chắn muốn bảo lưu học viên ${student.name} không? Hệ thống sẽ tự động hủy tất cả lịch học trong tương lai và hoàn kim cương đang giữ về quỹ khả dụng.`)) return
    
    setActioning(true)
    try {
      const todayISO = new Date(new Date().getTime() + 7 * 60 * 60 * 1000).toISOString().split('T')[0]
      
      // Fetch all bookings of this student with a single-field query. A
      // studentId+status composite index is not guaranteed in every deployed
      // project, and a failed preflight here used to make Bảo lưu do nothing.
      const q = query(
        collection(db, 'bookingRequests'),
        where('studentId', '==', id),
      )
      const snap = await getDocs(q)
      const bookings = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as BookingRequest))
        .filter((booking) => booking.status === 'confirmed' || booking.status === 'pending')
      
      // Filter future bookings
      const futureBookings = bookings.filter(b => b.requestedDate && b.requestedDate >= todayISO && !b.lessonId)

      const suspendResult = await runTransaction(db, async (tx) => {
        const studentRef = doc(db, 'students', id)
        const bookingRefs = futureBookings.map((booking) => doc(db, 'bookingRequests', booking.id))
        const [studentSnap, ...bookingSnaps] = await Promise.all([
          tx.get(studentRef),
          ...bookingRefs.map((bookingRef) => tx.get(bookingRef)),
        ])
        if (!studentSnap.exists()) throw new Error('STUDENT_NOT_FOUND')

        const activeFutureBookings = bookingSnaps.flatMap((bookingSnap) => {
          if (!bookingSnap.exists()) return []
          const booking = { id: bookingSnap.id, ...bookingSnap.data() } as BookingRequest
          return booking.studentId === id
            && (booking.status === 'pending' || booking.status === 'confirmed')
            && !booking.lessonId
            && Boolean(booking.requestedDate && booking.requestedDate >= todayISO)
            ? [booking]
            : []
        })

        const studentData = { id: studentSnap.id, ...studentSnap.data() } as Student
        const currentHeld = studentData.reservedMinutes ?? studentData.heldMinutes ?? 0
        const totalPointsToRefund = activeFutureBookings.reduce((sum, booking) => sum + getBookingPoints(booking), 0)
        const refundedPoints = Math.min(currentHeld, totalPointsToRefund)
        const nextHeld = currentHeld - refundedPoints

        // Update student status & refund minutes
        tx.update(studentRef, {
          status: 'reserved',
          reservedMinutes: nextHeld,
          heldMinutes: nextHeld,
          updatedAt: serverTimestamp(),
        })

        // Update future bookings status to released
        for (const booking of activeFutureBookings) {
          const requestRef = doc(db, 'bookingRequests', booking.id)
          tx.update(requestRef, {
            status: 'released',
            releasedAt: serverTimestamp(),
            releasedBy: user?.uid ?? 'admin',
          })
        }

        // Add admin log
        tx.set(doc(collection(db, 'adminLogs')), {
          adminId: user?.uid ?? 'admin',
          action: 'SUSPEND_STUDENT',
          targetType: 'student',
          targetId: id,
          changes: {
            studentName: studentData.name,
            refundedBookingCount: activeFutureBookings.length,
            refundedBookingIds: activeFutureBookings.map(b => b.id),
            refundedPoints,
            requestedRefundPoints: totalPointsToRefund,
            heldMinutesAfter: nextHeld,
          },
          createdAt: serverTimestamp(),
        })
        return { count: activeFutureBookings.length, points: refundedPoints }
      })

      toast.success(`Học viên ${student.name} đã được chuyển sang trạng thái bảo lưu. Đã hủy ${suspendResult.count} ca tương lai và hoàn trả ${suspendResult.points} kim cương.`)
    } catch (err) {
      console.error('Suspend student failed:', err)
      toast.error('Gặp lỗi khi bảo lưu học viên')
    } finally {
      setActioning(false)
    }
  }

  const handleReactivateStudent = async () => {
    if (!id || !student) return
    if (!window.confirm(`Kích hoạt lại học viên ${student.name}?`)) return
    
    setActioning(true)
    try {
      await updateDoc(doc(db, 'students', id), {
        status: 'active',
        updatedAt: serverTimestamp(),
      })

      // Add admin log
      await addDoc(collection(db, 'adminLogs'), {
        adminId: user?.uid ?? 'admin',
        action: 'REACTIVATE_STUDENT',
        targetType: 'student',
        targetId: id,
        changes: {
          studentName: student.name,
        },
        createdAt: serverTimestamp(),
      })

      toast.success(`Đã kích hoạt lại học viên ${student.name} thành công.`)
    } catch (err) {
      console.error('Reactivate student failed:', err)
      toast.error('Gặp lỗi khi kích hoạt học viên')
    } finally {
      setActioning(false)
    }
  }

  const handleRecalcSalary = async () => {
    if (!recalcLesson) return
    if (classHuntCompensationFromLesson(recalcLesson.lesson) || recalcLesson.lesson.classHuntCompensation !== undefined) {
      toast.info('Rate CLASS HUNTING của buổi này đã được chốt. Không thể tính lại theo đơn giá hiện hành.')
      setRecalcLesson(null)
      return
    }
    if (recalcLesson.payrollPaid) {
      toast.warning('Lương buổi này đã thanh toán, không thể tính lại')
      return
    }
    setActioning(true)
    try {
      await runTransaction(db, async (tx) => {
        const lessonRef = doc(db, 'lessons', recalcLesson.lesson.id)
        const lessonSnap = await tx.get(lessonRef)
        if (!lessonSnap.exists()) throw new Error('Buổi học không còn tồn tại')
        const lessonNow = lessonSnap.data() as Lesson
        if (classHuntCompensationFromLesson(lessonNow) || lessonNow.classHuntCompensation !== undefined) {
          throw new Error('CLASS_HUNT_COMPENSATION_LOCKED')
        }
        tx.update(lessonRef, {
          salary: recalcLesson.newSalary,
          pricePerMinute: recalcLesson.newPrice,
          currency: recalcLesson.newCurrency,
          teacherLevel: recalcLesson.newLevel,
          updatedAt: serverTimestamp(),
        })
        for (const pid of recalcLesson.payrollIds) {
          tx.update(doc(db, 'payroll', pid), {
            amount: recalcLesson.newSalary,
            pricePerMinute: recalcLesson.newPrice,
            currency: recalcLesson.newCurrency,
            level: recalcLesson.newLevel,
            recalculatedAt: serverTimestamp(),
            recalculatedBy: user?.uid || '',
          })
        }
      })
      await addDoc(collection(db, 'adminLogs'), {
        adminId: user?.uid || '',
        action: 'RECALC_SALARY',
        targetType: 'lesson',
        targetId: recalcLesson.lesson.id,
        changes: {
          oldSalary: recalcLesson.lesson.salary,
          newSalary: recalcLesson.newSalary,
          oldPrice: recalcLesson.lesson.pricePerMinute,
          newPrice: recalcLesson.newPrice,
          oldLevel: recalcLesson.lesson.teacherLevel,
          newLevel: recalcLesson.newLevel,
          payrollsUpdated: recalcLesson.payrollIds.length,
        },
        createdAt: serverTimestamp(),
      })
      toast.success(`Đã tính lại: ${formatMoney(recalcLesson.lesson.salary || 0, recalcLesson.lesson.currency)} → ${formatMoney(recalcLesson.newSalary, recalcLesson.newCurrency)}`)
      setRecalcLesson(null)
    } catch (err) {
      console.error(err)
      toast.error(err instanceof Error && err.message === 'CLASS_HUNT_COMPENSATION_LOCKED'
        ? 'Rate CLASS HUNTING của buổi này đã được chốt. Không thể tính lại theo đơn giá hiện hành.'
        : 'Tính lại lương thất bại')
    } finally {
      setActioning(false)
    }
  }

  if (loading) return <LoadingSpinner />
  if (!student) return <p className="text-slate-500 text-center py-20">Không tìm thấy học viên</p>

  const approvedLessons = lessons.filter((l) => l.status === 'approved')
  const pendingLessons = lessons.filter((l) => l.status === 'pending')
  const rejectedLessons = lessons.filter((l) => l.status === 'rejected')

  const storedSubjects: StudentSubject[] = student.subjects && student.subjects.length > 0
    ? student.subjects
    : student.subjectId
      ? [{
          subjectId: student.subjectId,
          subjectName: student.subjectName || 'Chưa rõ',
          totalSessions: student.totalSessions || 0,
          usedSessions: student.usedSessions || 0,
          remainingSessions: student.remainingSessions || 0,
          minutesPerSession: student.minutesPerSession || 50,
          totalMinutes: student.totalMinutes ?? (student.totalSessions * (student.minutesPerSession || 50)),
          usedMinutes: student.usedMinutes ?? ((student.usedSessions || 0) * (student.minutesPerSession || 50)),
          remainingMinutes: student.remainingMinutes ?? ((student.remainingSessions || 0) * (student.minutesPerSession || 50)),
          pricePerMinute: liveRates.subjectPrice[student.subjectId]?.pricePerMinute || 0,
        }]
      : []

  // Buổi cũ không lưu giá của gia sư ĐÃ XÓA: lấy đơn giá của chính khóa học
  // (kim cương ÷ phút đăng ký) thay vì mặc định 25 — nếu không, bấm "Đồng bộ"
  // sẽ trả lại kim cương ảo (vd HS8K0MOM: GV Nam Phi 35 bị tính 25 → dư 140).
  const courseRateBySubject = new Map(
    storedSubjects.map((pkg) => [pkg.subjectId, getCourseRatePer25Minutes(pkg.batches)] as const),
  )
  const lessonFundPoints = (lesson: Lesson) => getLessonPoints(
    lesson,
    {
      pointsPer25Minutes: liveRates.missingTeacherIds[lesson.teacherId]
        ? (courseRateBySubject.get(lesson.subjectId) ?? liveRates.teacherPoints[lesson.teacherId])
        : liveRates.teacherPoints[lesson.teacherId],
    },
  )
  const sumMinutes = (ls: Lesson[]) => ls.reduce((acc, l) => acc + lessonFundPoints(l), 0)
  const sessionCount = (minutes: number, minutesPerSession: number) => {
    const raw = minutesPerSession > 0 ? minutes / minutesPerSession : 0
    return Math.abs(raw - Math.round(raw)) < 0.001
      ? Math.round(raw)
      : Math.round(raw * 100) / 100
  }
  const approvedMinutes = sumMinutes(approvedLessons)
  const pendingMinutes = sumMinutes(pendingLessons)
  const rejectedMinutes = sumMinutes(rejectedLessons)
  const approvedMinutesBySubject = approvedLessons.reduce<Record<string, number>>((acc, lesson) => {
    if (!lesson.subjectId) return acc
    acc[lesson.subjectId] = (acc[lesson.subjectId] || 0) + lessonFundPoints(lesson)
    return acc
  }, {})
  // Find all approved minutes of subjects that do not have a package
  const packageSubjectIds = new Set(storedSubjects.map((s) => s.subjectId))
  const orphanMinutes = Object.entries(approvedMinutesBySubject)
    .filter(([subId]) => !packageSubjectIds.has(subId))
    .reduce((sum, [_, mins]) => sum + mins, 0)

  const activeSubjects = storedSubjects.map((pkg) => {
    const subjectUsedMinutes = approvedMinutesBySubject[pkg.subjectId] || 0
    const subjectMps = pkg.minutesPerSession || 50
    const subjectTotalMinutes = pkg.totalMinutes ?? (pkg.totalSessions * subjectMps)
    const subjectRemainingMinutes = Math.max(0, subjectTotalMinutes - subjectUsedMinutes)
    return {
      ...pkg,
      totalMinutes: subjectTotalMinutes,
      usedMinutes: subjectUsedMinutes,
      remainingMinutes: subjectRemainingMinutes,
      usedSessions: sessionCount(subjectUsedMinutes, subjectMps),
      remainingSessions: Math.floor(subjectRemainingMinutes / subjectMps),
    }
  })

  // Deduct orphan minutes from remaining minutes of available packages
  let remainingOrphan = orphanMinutes
  for (let i = 0; i < activeSubjects.length && remainingOrphan > 0; i++) {
    const pkg = activeSubjects[i]
    if (pkg.remainingMinutes > 0) {
      const deduction = Math.min(pkg.remainingMinutes, remainingOrphan)
      pkg.remainingMinutes -= deduction
      pkg.usedMinutes += deduction
      remainingOrphan -= deduction
      
      const subjectMps = pkg.minutesPerSession || 50
      pkg.usedSessions = sessionCount(pkg.usedMinutes, subjectMps)
      pkg.remainingSessions = Math.floor(pkg.remainingMinutes / subjectMps)
    }
  }

  // If there are still orphan minutes left (i.e. student exceeded their total paid minutes),
  // deduct them from the first package (making its remainingMinutes go to 0 or negative/extra used minutes)
  if (remainingOrphan > 0 && activeSubjects.length > 0) {
    const pkg = activeSubjects[0]
    pkg.remainingMinutes = 0
    pkg.usedMinutes += remainingOrphan
    
    const subjectMps = pkg.minutesPerSession || 50
    pkg.usedSessions = sessionCount(pkg.usedMinutes, subjectMps)
    pkg.remainingSessions = 0
  }

  const activeSubjectIds = new Set(activeSubjects.map((subject) => subject.subjectId))
  const unmatchedHeldBookings = heldBookings.filter(
    (booking) => !booking.subjectId || !activeSubjectIds.has(booking.subjectId),
  )

  const mps = student.minutesPerSession || 50

  // ─── ACTUAL values (derived from lessons collection — source of truth) ──
  const actualUsedMinutes = approvedMinutes
  const totalMinutesFund = activeSubjects.length > 0
    ? activeSubjects.reduce((sum, subject) => sum + subject.totalMinutes, 0)
    : (student.totalMinutes ?? student.totalSessions * mps)
  // Không bù trừ âm/dương giữa các môn. Một khóa cũ học vượt chỉ còn 0,
  // không được ăn vào quỹ còn lại của khóa đang học.
  const actualRemainingMinutes = activeSubjects.reduce(
    (sum, subject) => sum + Math.max(0, subject.remainingMinutes),
    0,
  )
  const actualUsedSessionsRaw = mps > 0 ? actualUsedMinutes / mps : 0
  const actualUsedSessions =
    Math.abs(actualUsedSessionsRaw - Math.round(actualUsedSessionsRaw)) < 0.001
      ? Math.round(actualUsedSessionsRaw)
      : Math.round(actualUsedSessionsRaw * 100) / 100
  const actualRemainingSessions = activeSubjects.reduce(
    (sum, subject) => sum + Math.max(0, Number(subject.remainingSessions) || 0),
    0,
  )

  // ─── Stored values (from student doc) ──
  const storedUsedMinutes = student.usedMinutes ?? student.usedSessions * mps
  const storedUsedSessions = student.usedSessions
  const isSubjectMismatch = storedSubjects.some((pkg) => {
    const actualPkg = activeSubjects.find((subject) => subject.subjectId === pkg.subjectId)
    return Boolean(actualPkg && (
      pkg.usedMinutes !== actualPkg.usedMinutes ||
      pkg.remainingMinutes !== actualPkg.remainingMinutes ||
      pkg.usedSessions !== actualPkg.usedSessions ||
      pkg.remainingSessions !== actualPkg.remainingSessions
    ))
  })

  // ─── Mismatch detection ──
  const isMismatch =
    storedUsedSessions !== actualUsedSessions ||
    storedUsedMinutes !== actualUsedMinutes ||
    isSubjectMismatch

  const handleReconcile = async () => {
    if (!student) return
    setReconciling(true)
    try {
      const newStatus = actualRemainingMinutes <= 0 ? 'expired' : 'active'
      const primarySubject = activeSubjects.find((subject) => subject.remainingMinutes > 0) || activeSubjects[0] || null
      await updateDoc(doc(db, 'students', student.id), {
        subjects: activeSubjects,
        usedMinutes: actualUsedMinutes,
        remainingMinutes: actualRemainingMinutes,
        totalMinutes: totalMinutesFund,
        minutesPerSession: primarySubject?.minutesPerSession || mps,
        usedSessions: actualUsedSessions,
        remainingSessions: actualRemainingSessions,
        subjectId: primarySubject?.subjectId || '',
        subjectName: primarySubject?.subjectName || '',
        status: newStatus,
        updatedAt: serverTimestamp(),
      })
      await addDoc(collection(db, 'adminLogs'), {
        adminId: user?.uid || '',
        action: 'RECONCILE_STUDENT',
        targetType: 'student',
        targetId: student.id,
        changes: {
          usedSessions: { from: storedUsedSessions, to: actualUsedSessions },
          usedMinutes: { from: storedUsedMinutes, to: actualUsedMinutes },
          remainingMinutes: { from: student.remainingMinutes, to: actualRemainingMinutes },
          subjects: activeSubjects.map((subject) => ({
            subjectId: subject.subjectId,
            subjectName: subject.subjectName,
            usedMinutes: subject.usedMinutes,
            remainingMinutes: subject.remainingMinutes,
          })),
          basedOnApprovedLessons: approvedLessons.length,
        },
        createdAt: serverTimestamp(),
      })
      toast.success('Đã đồng bộ lại theo dữ liệu buổi học thực tế')
    } catch (err) {
      console.error(err)
      toast.error('Đồng bộ thất bại')
    } finally {
      setReconciling(false)
    }
  }

  const handleSyncCourseSaleLessons = async () => {
    if (!student || !syncSaleLessonsTarget) return
    const { course, plan } = syncSaleLessonsTarget
    if (plan.updates.length === 0) {
      setSyncSaleLessonsTarget(null)
      return
    }
    if (plan.updates.length > 400) {
      toast.error('Quá nhiều buổi cần đồng bộ trong một lần; vui lòng liên hệ kỹ thuật.')
      return
    }
    setSyncingSaleLessons(true)
    try {
      let appliedCount = 0
      let actualRefund = 0
      const appliedChanges: Array<{ lessonId: string; pointsBefore: number; pointsAfter: number; rateAfter: number }> = []

      await runTransaction(db, async (tx) => {
        const studentRef = doc(db, 'students', student.id)
        const lessonRefs = plan.updates.map((u) => doc(db, 'lessons', u.id))
        const [studentSnap, ...lessonSnaps] = await Promise.all([
          tx.get(studentRef),
          ...lessonRefs.map((ref) => tx.get(ref)),
        ])
        if (!studentSnap.exists()) throw new Error('Không tìm thấy học viên')
        const freshStudent = { id: studentSnap.id, ...studentSnap.data() } as Student
        const updatedSubjects: StudentSubject[] = freshStudent.subjects?.length
          ? freshStudent.subjects.map((sub) => ({ ...sub }))
          : activeSubjects.map((sub) => ({ ...sub }))
        const courseIdx = updatedSubjects.findIndex((sub) => sub.subjectId === course.subjectId)
        if (courseIdx === -1) throw new Error('Khóa học không còn tồn tại; hãy tải lại trang')

        const freshPercent = normalizeManualPromoDiscount(updatedSubjects[courseIdx].promoDiscountPercent)
        if (!freshPercent) throw new Error('Khóa học không còn áp dụng SALE')

        const freshLessons: Lesson[] = lessonSnaps
          .filter((snap) => snap.exists())
          .map((snap) => ({ id: snap.id, ...snap.data() } as Lesson))
        const freshPlan = planCourseSaleApprovedLessonReprice({
          lessons: freshLessons,
          course: updatedSubjects[courseIdx],
          teacherPoints: liveRates.teacherPoints,
        })
        if (freshPlan.updates.length === 0) return

        actualRefund = freshPlan.refundDiamonds
        appliedCount = freshPlan.updates.length

        const pkg = updatedSubjects[courseIdx]
        const nextUsed = Math.max(0, Number(pkg.usedMinutes || 0) - actualRefund)
        updatedSubjects[courseIdx] = withUsedMinutes(pkg, nextUsed)

        const totalSessions = updatedSubjects.reduce((sum, sub) => sum + Number(sub.totalSessions || 0), 0)
        const usedSessions = updatedSubjects.reduce((sum, sub) => sum + Number(sub.usedSessions || 0), 0)
        const remainingSessions = updatedSubjects.reduce((sum, sub) => sum + Number(sub.remainingSessions || 0), 0)
        const totalMinutes = updatedSubjects.reduce((sum, sub) => sum + Number(sub.totalMinutes || 0), 0)
        const usedMinutes = updatedSubjects.reduce((sum, sub) => sum + Number(sub.usedMinutes || 0), 0)
        const remainingMinutes = updatedSubjects.reduce((sum, sub) => sum + Number(sub.remainingMinutes || 0), 0)
        const primarySubject = updatedSubjects.find((sub) => sub.remainingMinutes > 0) || updatedSubjects[0] || null
        const nextStatus = freshStudent.status === 'reserved' || freshStudent.status === 'inactive'
          ? freshStudent.status
          : remainingMinutes > 0 ? 'active' : 'expired'

        freshPlan.updates.forEach((u) => {
          appliedChanges.push({
            lessonId: u.id,
            pointsBefore: u.pointsBefore,
            pointsAfter: u.pointsAfter,
            rateAfter: u.rateAfter,
          })
          tx.update(doc(db, 'lessons', u.id), {
            points: u.pointsAfter,
            pointsPer25Minutes: u.rateAfter,
            updatedAt: serverTimestamp(),
          })
          tx.set(doc(db, 'publicLessons', u.id), {
            points: u.pointsAfter,
            pointsPer25Minutes: u.rateAfter,
          }, { merge: true })
        })

        tx.update(studentRef, {
          subjects: updatedSubjects,
          totalSessions,
          usedSessions,
          remainingSessions,
          totalMinutes,
          usedMinutes,
          remainingMinutes,
          subjectId: primarySubject?.subjectId || '',
          subjectName: primarySubject?.subjectName || '',
          minutesPerSession: primarySubject?.minutesPerSession || mps,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        })
      })

      if (appliedCount > 0) {
        await addDoc(collection(db, 'adminLogs'), {
          adminId: user?.uid || '',
          action: 'SYNC_COURSE_SALE_LESSON_DIAMONDS',
          targetType: 'student',
          targetId: student.id,
          changes: {
            subjectId: course.subjectId,
            subjectName: course.subjectName,
            promoDiscountPercent: plan.percent,
            lessonCount: appliedCount,
            refundDiamonds: actualRefund,
            lessons: appliedChanges,
          },
          createdAt: serverTimestamp(),
        })
        toast.success(`Đã đồng bộ kim cương ${appliedCount} buổi theo SALE -${plan.percent}% (hoàn lại +${actualRefund.toLocaleString('vi-VN')} kim cương vào quỹ).`)
      } else {
        toast.info('Các buổi đã được đồng bộ trước đó.')
      }
      setSyncSaleLessonsTarget(null)
    } catch (error) {
      console.error('Sync course SALE lesson diamonds failed:', error)
      toast.error(error instanceof Error ? error.message : 'Đồng bộ kim cương theo SALE thất bại')
    } finally {
      setSyncingSaleLessons(false)
    }
  }

  const courseDeleteBlockFor = (subjectId: string) => courseDeletionBlock(
    subjectId,
    lessons,
    // Hồ sơ chỉ còn một khóa: ca mang mã môn cũ cũng đang giữ quỹ của khóa đó.
    storedSubjects.length === 1
      ? heldBookings.map((booking) => (activeSubjectIds.has(booking.subjectId || '') ? booking : { ...booking, subjectId }))
      : heldBookings,
  )

  const handleDeleteSubject = async (subjectId: string) => {
    if (!student) return
    const block = courseDeleteBlockFor(subjectId)
    if (block) {
      toast.error(courseDeletionBlockMessage(block))
      return
    }
    setDeletingCourseId(subjectId)
  }

  const confirmDeleteCourse = async () => {
    if (!student || !deletingCourseId) return
    const subjectId = deletingCourseId
    const block = courseDeleteBlockFor(subjectId)
    if (block) {
      toast.error(courseDeletionBlockMessage(block))
      setDeletingCourseId(null)
      return
    }

    setActioning(true)
    try {
      const studentRef = doc(db, 'students', student.id)
      const logRef = doc(collection(db, 'adminLogs'))
      // Đọc lại hồ sơ trong transaction để không ghi đè khóa học hoặc số dư
      // vừa được người khác cập nhật sau khi trang được mở.
      const removedName = await runTransaction(db, async (tx) => {
        const snapshot = await tx.get(studentRef)
        if (!snapshot.exists()) throw new Error('STUDENT_NOT_FOUND')
        const fresh = snapshot.data() as Student
        const freshSubjects = fresh.subjects || []
        const removed = freshSubjects.find((subject) => subject.subjectId === subjectId)
        if (!removed) throw new Error('COURSE_ALREADY_REMOVED')

        const next = studentFieldsAfterCourseRemoval(freshSubjects, subjectId, fresh.status)
        tx.update(studentRef, { ...next, updatedAt: serverTimestamp() })
        tx.set(logRef, {
          adminId: user?.uid || '',
          action: 'DELETE_STUDENT_COURSE',
          targetType: 'student',
          targetId: student.id,
          changes: {
            // Bản chụp đầy đủ để khôi phục thủ công nếu xóa nhầm.
            removedCourse: removed,
            previous: {
              totalMinutes: fresh.totalMinutes ?? null,
              usedMinutes: fresh.usedMinutes ?? null,
              remainingMinutes: fresh.remainingMinutes ?? null,
              subjectId: fresh.subjectId || '',
              status: fresh.status || '',
            },
            next: {
              totalMinutes: next.totalMinutes,
              usedMinutes: next.usedMinutes,
              remainingMinutes: next.remainingMinutes,
              subjectId: next.subjectId,
              status: next.status,
            },
            nonCountingLessons: lessons.filter((lesson) => lesson.subjectId === subjectId).length,
          },
          createdAt: serverTimestamp(),
        })
        return removed.subjectName || 'khóa học'
      })
      toast.success(`Đã xóa ${removedName} khỏi hồ sơ học viên`)
      setDeletingCourseId(null)
    } catch (err) {
      console.error(err)
      if (err instanceof Error && err.message === 'COURSE_ALREADY_REMOVED') {
        toast.info('Khóa học này đã được xóa trước đó')
        setDeletingCourseId(null)
      } else {
        toast.error('Xóa khóa học thất bại; dữ liệu hiện tại chưa bị thay đổi')
      }
    } finally {
      setActioning(false)
    }
  }

  // ─── Reverse approval: approved → rejected, restore minutes, void payroll ──
  const handleReverseApproval = async () => {
    if (!reversingLesson || !student) return
    if (requiresIndividualSubjectReconciliation(reversingLesson)) {
      toast.warning('Buổi đối soát cần quản trị dữ liệu thủ công, chưa thay đổi gì.')
      setReversingLesson(null)
      return
    }
    setActioning(true)
    try {
      const payrollSnap = await getDocs(
        query(collection(db, 'payroll'), where('lessonId', '==', reversingLesson.id)),
      )
      
      const payrollIds = payrollSnap.docs.map((d) => d.id)
      const payrollRefs = payrollIds.map((payrollId) => doc(db, 'payroll', payrollId))
      const reversingPoints = lessonFundPoints(reversingLesson)

      await runTransaction(db, async (tx) => {
        const studentRef = doc(db, 'students', student.id)
        const lessonRef = doc(db, 'lessons', reversingLesson.id)
        const [studentSnap, lessonSnap, ...payrollSnaps] = await Promise.all([
          tx.get(studentRef),
          tx.get(lessonRef),
          ...payrollRefs.map((payrollRef) => tx.get(payrollRef)),
        ])
        if (!studentSnap.exists()) throw new Error('STUDENT_NOT_FOUND')
        if (!lessonSnap.exists() || lessonSnap.data().status !== 'approved') throw new Error('LESSON_ALREADY_PROCESSED')
        assertAutomaticReconciliationRollbackAllowed(lessonSnap.data() as Lesson)
        const paidPayroll = payrollSnaps.find(
          (payroll) => payroll.exists() && payroll.data().paid === true && !payroll.data().voided,
        )
        const paidPayrollData = paidPayroll?.data()
        const s = studentSnap.data()!

        // Initialize subjects array for backward compatibility if needed
        let updatedSubjects = s.subjects && s.subjects.length > 0
          ? [...s.subjects]
          : s.subjectId
            ? [{
                subjectId: s.subjectId,
                subjectName: s.subjectName || 'Chưa rõ',
                totalSessions: s.totalSessions || 0,
                usedSessions: s.usedSessions || 0,
                remainingSessions: s.remainingSessions || 0,
                minutesPerSession: s.minutesPerSession || 50,
                totalMinutes: s.totalMinutes ?? (s.totalSessions * (s.minutesPerSession || 50)),
                usedMinutes: s.usedMinutes ?? ((s.usedSessions || 0) * (s.minutesPerSession || 50)),
                remainingMinutes: s.remainingMinutes ?? ((s.remainingSessions || 0) * (s.minutesPerSession || 50)),
                pricePerMinute: reversingLesson.pricePerMinute || 0,
              }]
            : []

        // Find the matching subject package
        const sIdx = updatedSubjects.findIndex(sub => sub.subjectId === reversingLesson.subjectId)
        if (sIdx !== -1) {
          const subPkg = updatedSubjects[sIdx]
          const subUsedMinutes = Math.max(0, subPkg.usedMinutes - reversingPoints)
          const subRemainingMinutes = subPkg.totalMinutes - subUsedMinutes
          const subMps = subPkg.minutesPerSession || 50
          const subUsedSessionsRaw = subMps > 0 ? subUsedMinutes / subMps : 0
          const subUsedSessions = Math.abs(subUsedSessionsRaw - Math.round(subUsedSessionsRaw)) < 0.001
            ? Math.round(subUsedSessionsRaw)
            : Math.round(subUsedSessionsRaw * 100) / 100
          const subRemainingSessions = Math.floor(subRemainingMinutes / subMps)

          updatedSubjects[sIdx] = {
            ...subPkg,
            usedMinutes: subUsedMinutes,
            remainingMinutes: subRemainingMinutes,
            usedSessions: subUsedSessions,
            remainingSessions: subRemainingSessions
          }
        }

        // Recalculate aggregates
        const aggTotalSessions = updatedSubjects.reduce((sum, sub) => sum + sub.totalSessions, 0)
        const aggUsedSessions = updatedSubjects.reduce((sum, sub) => sum + sub.usedSessions, 0)
        const aggRemainingSessions = updatedSubjects.reduce((sum, sub) => sum + sub.remainingSessions, 0)
        const aggTotalMinutes = updatedSubjects.reduce((sum, sub) => sum + sub.totalMinutes, 0)
        const aggUsedMinutes = updatedSubjects.reduce((sum, sub) => sum + sub.usedMinutes, 0)
        const aggRemainingMinutes = updatedSubjects.reduce((sum, sub) => sum + sub.remainingMinutes, 0)

        const primarySubject = updatedSubjects[0] || null

        tx.update(lessonRef, {
          status: 'rejected',
          rejectedReason: 'Admin huỷ duyệt sau khi đã duyệt',
          // Clear approval fields so it's clean
          sessionsBeforeApproval: 0,
          sessionsAfterApproval: 0,
          minutesBeforeApproval: 0,
          minutesAfterApproval: 0,
          salary: 0,
          ...(paidPayrollData ? {
            payrollPaidBeforeReopen: true,
            payrollPaidAmount: Number(paidPayrollData.amount || 0),
            payrollPaidCurrency: String(paidPayrollData.currency || reversingLesson.currency || 'VND'),
            ...(paidPayrollData.paidAt ? { payrollPaidAt: paidPayrollData.paidAt } : {}),
            ...(Number.isFinite(Number(paidPayrollData.taxWithheldAmount)) ? {
              payrollPaidTaxWithheldAmount: Number(paidPayrollData.taxWithheldAmount),
            } : {}),
            ...(Number.isFinite(Number(paidPayrollData.netPaidAmount)) ? {
              payrollPaidNetAmount: Number(paidPayrollData.netPaidAmount),
            } : {}),
            ...(paidPayrollData.taxSettlement ? { payrollPaidTaxSettlement: paidPayrollData.taxSettlement } : {}),
          } : {}),
          updatedAt: serverTimestamp(),
        })

        tx.update(studentRef, {
          subjects: updatedSubjects,
          totalSessions: aggTotalSessions,
          usedSessions: aggUsedSessions,
          remainingSessions: aggRemainingSessions,
          totalMinutes: aggTotalMinutes,
          usedMinutes: aggUsedMinutes,
          remainingMinutes: aggRemainingMinutes,
          // Legacy fields mapping to primary subject
          subjectId: primarySubject ? primarySubject.subjectId : '',
          subjectName: primarySubject ? primarySubject.subjectName : '',
          minutesPerSession: primarySubject ? primarySubject.minutesPerSession : 50,
          status: aggRemainingMinutes <= 0 ? 'expired' : 'active',
          updatedAt: serverTimestamp(),
        })

        const publicLessonRef = doc(db, 'publicLessons', reversingLesson.id)
        tx.delete(publicLessonRef)

        // Khoản đã trả phải được giữ nguyên để không mất lịch sử chi tiền.
        for (const payroll of payrollSnaps) {
          if (!payroll.exists()) continue
          if (payroll.data().paid === true && !payroll.data().voided) {
            tx.update(payroll.ref, {
              lessonReviewReopened: true,
              lessonReviewReopenedAt: serverTimestamp(),
              lessonReviewReopenedBy: user?.uid || '',
            })
          } else {
            tx.update(payroll.ref, {
              voided: true,
              amount: 0,
              voidedAt: serverTimestamp(),
              voidedBy: user?.uid || '',
            })
          }
        }
      })

      await addDoc(collection(db, 'adminLogs'), {
        adminId: user?.uid || '',
        action: 'REVERSE_APPROVAL',
        targetType: 'lesson',
        targetId: reversingLesson.id,
        changes: {
          lessonDate: reversingLesson.date,
          restoredPoints: reversingPoints,
          voidedPayrolls: payrollIds.length,
          voidedSalary: reversingLesson.salary || 0,
          subjectId: reversingLesson.subjectId,
          subjectName: reversingLesson.subjectName,
        },
        createdAt: serverTimestamp(),
      })

      toast.success(`Đã huỷ duyệt, trả lại ${reversingPoints} kim cương cho học viên`)
      setReversingLesson(null)
    } catch (err) {
      console.error(err)
      if (err instanceof Error && err.message === 'RECONCILIATION_MANUAL_ROLLBACK_REQUIRED') {
        toast.warning('Buổi đối soát cần quản trị dữ liệu thủ công, chưa thay đổi gì.')
      } else {
        toast.error('Huỷ duyệt thất bại')
      }
    } finally {
      setActioning(false)
    }
  }

  // Re-approval from a student profile used to skip the booking, hold, and
  // time-integrity transaction. Keep one authoritative approval path instead.
  const handleReApprove = (lesson: Lesson) => {
    toast.warning('Mở hồ sơ gia sư để duyệt lại: hệ thống sẽ đối chiếu lịch, phần kim cương giữ chỗ và lương trong cùng một giao dịch.')
    navigate(`/admin/teachers/${lesson.teacherId}`)
  }

  // ─── Values used for display (always actual, not stored) ──
  const usedMinutesFund = actualUsedMinutes
  const remainingMinutes = actualRemainingMinutes
  const displayUsedSessions = actualUsedSessions
  const displayRemainingSessions = actualRemainingSessions

  const usedPct = totalMinutesFund > 0
    ? Math.min(100, Math.round((usedMinutesFund / totalMinutesFund) * 100))
    : 0
  const displayPrimarySubject = activeSubjects.find((subject) => subject.remainingMinutes > 0) || activeSubjects[0] || null
  const availableDiamondBalance = activeSubjects.reduce((sum, subject) => {
    const bookedForSubject = heldBookings
      .filter((booking) => (
        booking.subjectId === subject.subjectId
        || (activeSubjects.length === 1 && unmatchedHeldBookings.some((item) => item.id === booking.id))
      ))
      .reduce((booked, booking) => booked + getBookingPoints(booking), 0)
    return sum + Math.max(0, subject.remainingMinutes - bookedForSubject)
  }, 0)
  const rewardStarBalance = Number(student.rewardPoints || 0)
  const reconciledStudent = {
    ...student,
    subjects: activeSubjects,
    totalSessions: activeSubjects.reduce((sum, subject) => sum + subject.totalSessions, 0),
    usedSessions: displayUsedSessions,
    remainingSessions: displayRemainingSessions,
    totalMinutes: totalMinutesFund,
    usedMinutes: usedMinutesFund,
    remainingMinutes,
    subjectId: displayPrimarySubject?.subjectId || '',
    subjectName: displayPrimarySubject?.subjectName || '',
    minutesPerSession: displayPrimarySubject?.minutesPerSession || mps,
    status: actualRemainingMinutes <= 0 ? 'expired' : student.status,
  }

  // Nhãn khóa trong ô chọn: khóa SALE hiện giá đã giảm để giáo vụ thấy đúng lương sẽ tính.
  const courseOptionLabel = (subject: StudentSubject) => {
    const percent = normalizeManualPromoDiscount(subject.promoDiscountPercent)
    const price = courseSalePricePerMinute(subject.pricePerMinute, percent, subject.currency)
    return `${subject.subjectName}${percent > 0 ? ` · SALE -${percent}%` : ''} · ${formatPricePerMinute(price, subject.currency)}`
  }

  const handleChangeLessonSubject = async (lesson: Lesson, nextSubjectId: string, silent = false): Promise<boolean> => {
    if (!student || !nextSubjectId || nextSubjectId === lesson.subjectId) return false
    if (classHuntCompensationFromLesson(lesson) || lesson.classHuntCompensation !== undefined) {
      if (!silent) toast.warning('Buổi CLASS HUNTING có rate đã chốt nên không thể đổi môn bằng công cụ sửa nhanh.')
      return false
    }
    if (lesson.bookingSubjectReconciliation) {
      if (!silent) toast.warning('Buổi đã có đối soát môn lịch cũ nên không thể đổi gói bằng công cụ sửa nhanh.')
      return false
    }
    const hasLinkedBooking = Boolean(
      lesson.bookingRequestId
      || lesson.bookingRequestIds?.length
      || lesson.scheduleCheck?.bookingId
      || lesson.scheduleCheck?.bookingIds?.length,
    )
    if ((lesson.status === 'pending' || lesson.status === 'rejected') && hasLinkedBooking) {
      if (!silent) toast.warning('Buổi đang gắn với lịch đặt. Hãy dùng luồng duyệt/đối soát để tránh đổi môn nhưng giữ booking cũ.')
      return false
    }
    const nextSubject = activeSubjects.find((subject) => subject.subjectId === nextSubjectId)
    if (!nextSubject) {
      if (!silent) toast.error('Môn học được chọn không hợp lệ')
      return false
    }

    setChangingSubjectLessonId(lesson.id)
    try {
      const payrollSnap = await getDocs(query(collection(db, 'payroll'), where('lessonId', '==', lesson.id)))
      const activePayrolls = payrollSnap.docs.filter((payrollDoc) => !payrollDoc.data().voided)
      if (activePayrolls.some((payrollDoc) => payrollDoc.data().paid === true)) {
        if (!silent) toast.warning('Lương buổi này đã thanh toán, không thể đổi môn học')
        return false
      }

      const teacherLevel = liveRates.teacherLevel[lesson.teacherId] ?? lesson.teacherLevel ?? 1
      // Đổi môn phải đổi cả TIỀN TỆ theo gói mới; trước đây chỉ đổi giá nên
      // buổi chuyển từ gói PHP sang gói VND vẫn bị ghi PHP trên lương.
      const catalogData = (await getDoc(doc(db, 'subjects', getCatalogSubjectId(nextSubjectId)))).data()
      const catalogRate = catalogData ? getCanonicalSubjectRate(catalogData) : null
      const currency = nextSubject.currency || catalogRate?.currency || 'VND'
      // Chuyển buổi sang khóa SALE thì lương và kim cương cùng theo mức giảm của khóa.
      const pricePerMinute = courseSalePricePerMinute(
        Number(nextSubject.pricePerMinute) || catalogRate?.price || 0,
        nextSubject.promoDiscountPercent,
        currency,
      )
      const salary = lesson.status === 'approved'
        ? calculateSalary(lesson.minutes, pricePerMinute, teacherLevel, currency)
        : 0
      const oldLessonPoints = lessonFundPoints(lesson)
      const oldSubject = activeSubjects.find((subject) => subject.subjectId === lesson.subjectId)
      const oldSalePercent = normalizeManualPromoDiscount(oldSubject?.promoDiscountPercent)
      const nextSalePercent = normalizeManualPromoDiscount(nextSubject.promoDiscountPercent)
      const teacherBaseRate = normalizePointsPer25Minutes(liveRates.teacherPoints[lesson.teacherId])
      let nextPointsPer25: number | undefined
      let newLessonPoints = oldLessonPoints
      if ((nextSalePercent > 0 || oldSalePercent > 0) && currency.toUpperCase() === 'VND') {
        const baseRate = oldSalePercent === 0 && Number(lesson.pointsPer25Minutes) > 0
          ? Number(lesson.pointsPer25Minutes)
          : teacherBaseRate
        nextPointsPer25 = nextSalePercent > 0
          ? manualPromoPointsPer25Minutes(baseRate, nextSalePercent)
          : teacherBaseRate
        newLessonPoints = Number(lesson.minutes) > 0
          ? calculateLessonPoints(lesson.minutes, nextPointsPer25)
          : 0
      }

      await runTransaction(db, async (tx) => {
        const lessonRef = doc(db, 'lessons', lesson.id)
        const studentRef = doc(db, 'students', student.id)
        const [studentSnap, lessonSnap] = await Promise.all([
          tx.get(studentRef),
          tx.get(lessonRef),
        ])
        const studentData = studentSnap.data()
        if (!studentData) throw new Error('Không tìm thấy học viên')
        if (!lessonSnap.exists()) throw new Error('Không tìm thấy buổi học')
        const currentLesson = lessonSnap.data() as Lesson
        if (currentLesson.status !== lesson.status || currentLesson.subjectId !== lesson.subjectId) {
          throw new Error('Buổi học vừa thay đổi; vui lòng tải lại trước khi đổi môn')
        }
        if (classHuntCompensationFromLesson(currentLesson) || currentLesson.classHuntCompensation !== undefined) {
          throw new Error('Buổi CLASS HUNTING có rate đã chốt; không thể đổi môn bằng công cụ sửa nhanh')
        }
        if (currentLesson.bookingSubjectReconciliation) {
          throw new Error('Buổi đã có đối soát môn lịch cũ; không thể đổi bằng công cụ sửa nhanh')
        }
        const currentHasLinkedBooking = Boolean(
          currentLesson.bookingRequestId
          || currentLesson.bookingRequestIds?.length
          || currentLesson.scheduleCheck?.bookingId
          || currentLesson.scheduleCheck?.bookingIds?.length,
        )
        if ((currentLesson.status === 'pending' || currentLesson.status === 'rejected') && currentHasLinkedBooking) {
          throw new Error('Buổi đang gắn lịch đặt; hãy dùng luồng duyệt/đối soát')
        }

        let updatedSubjects: StudentSubject[] = studentData.subjects?.length
          ? studentData.subjects.map((subject: StudentSubject) => ({ ...subject }))
          : activeSubjects.map((subject) => ({ ...subject }))
        let sessionsBeforeApproval = lesson.sessionsBeforeApproval
        let sessionsAfterApproval = lesson.sessionsAfterApproval
        let minutesBeforeApproval = lesson.minutesBeforeApproval
        let minutesAfterApproval = lesson.minutesAfterApproval

        if (lesson.status === 'approved') {
          const oldIndex = updatedSubjects.findIndex((subject) => subject.subjectId === lesson.subjectId)
          const newIndex = updatedSubjects.findIndex((subject) => subject.subjectId === nextSubjectId)
          if (oldIndex === -1) {
            throw new Error(`Không tìm thấy gói môn cũ ${lesson.subjectName || lesson.subjectId}`)
          }
          if (newIndex === -1) throw new Error(`Không tìm thấy gói môn ${nextSubject.subjectName}`)

          const availableForNewSubject = updatedSubjects[newIndex].remainingMinutes || 0
          if (availableForNewSubject < newLessonPoints) {
            throw new Error(`Môn ${nextSubject.subjectName} không đủ ${newLessonPoints} kim cương khả dụng`)
          }

          updatedSubjects[oldIndex] = withUsedMinutes(
            updatedSubjects[oldIndex],
            updatedSubjects[oldIndex].usedMinutes - oldLessonPoints,
          )
          sessionsBeforeApproval = updatedSubjects[newIndex].remainingSessions
          minutesBeforeApproval = updatedSubjects[newIndex].remainingMinutes
          updatedSubjects[newIndex] = withUsedMinutes(
            updatedSubjects[newIndex],
            updatedSubjects[newIndex].usedMinutes + newLessonPoints,
          )
          sessionsAfterApproval = updatedSubjects[newIndex].remainingSessions
          minutesAfterApproval = updatedSubjects[newIndex].remainingMinutes

          const totalSessions = updatedSubjects.reduce((sum, subject) => sum + subject.totalSessions, 0)
          const usedSessions = updatedSubjects.reduce((sum, subject) => sum + subject.usedSessions, 0)
          const remainingSessions = updatedSubjects.reduce((sum, subject) => sum + subject.remainingSessions, 0)
          const totalMinutes = updatedSubjects.reduce((sum, subject) => sum + subject.totalMinutes, 0)
          const usedMinutes = updatedSubjects.reduce((sum, subject) => sum + subject.usedMinutes, 0)
          const remainingMinutes = updatedSubjects.reduce((sum, subject) => sum + subject.remainingMinutes, 0)
          const primarySubject = updatedSubjects[0]

          tx.update(studentRef, {
            subjects: updatedSubjects,
            totalSessions,
            usedSessions,
            remainingSessions,
            totalMinutes,
            usedMinutes,
            remainingMinutes,
            subjectId: primarySubject?.subjectId || '',
            subjectName: primarySubject?.subjectName || '',
            minutesPerSession: primarySubject?.minutesPerSession || 50,
            status: remainingMinutes <= 0 ? 'expired' : 'active',
            updatedAt: serverTimestamp(),
          })
        }

        tx.update(lessonRef, {
          subjectId: nextSubject.subjectId,
          subjectName: nextSubject.subjectName,
          pricePerMinute,
          currency,
          teacherLevel,
          salary,
          ...(nextPointsPer25 !== undefined ? { points: newLessonPoints, pointsPer25Minutes: nextPointsPer25 } : {}),
          sessionsBeforeApproval,
          sessionsAfterApproval,
          minutesBeforeApproval,
          minutesAfterApproval,
          updatedAt: serverTimestamp(),
        })

        if (lesson.status === 'approved') {
          tx.set(doc(db, 'publicLessons', lesson.id), {
            subjectId: nextSubject.subjectId,
            subjectName: nextSubject.subjectName,
            ...(nextPointsPer25 !== undefined ? { points: newLessonPoints, pointsPer25Minutes: nextPointsPer25 } : {}),
          }, { merge: true })
        }

        activePayrolls.forEach((payrollDoc) => {
          tx.update(payrollDoc.ref, {
            amount: salary,
            pricePerMinute,
            currency,
            level: teacherLevel,
            subjectId: nextSubject.subjectId,
            subjectName: nextSubject.subjectName,
            recalculatedAt: serverTimestamp(),
            recalculatedBy: user?.uid || '',
          })
        })
      })

      await addDoc(collection(db, 'adminLogs'), {
        adminId: user?.uid || '',
        action: 'CHANGE_LESSON_SUBJECT',
        targetType: 'lesson',
        targetId: lesson.id,
        changes: {
          oldSubjectId: lesson.subjectId,
          oldSubjectName: lesson.subjectName,
          newSubjectId: nextSubject.subjectId,
          newSubjectName: nextSubject.subjectName,
          oldSalary: lesson.salary || 0,
          newSalary: salary,
          pricePerMinute,
          oldCurrency: lesson.currency || 'VND',
          newCurrency: currency,
        },
        createdAt: serverTimestamp(),
      })

      if (!silent) toast.success(`Đã đổi sang ${nextSubject.subjectName} và cập nhật lương ${formatMoney(salary, nextSubject.currency)}`)
      return true
    } catch (error) {
      console.error(error)
      if (!silent) toast.error(error instanceof Error ? error.message : 'Không thể đổi môn học')
      return false
    } finally {
      setChangingSubjectLessonId(null)
    }
  }

  const historyTeacherLabel = (lesson: Lesson) => (
    liveRates.teacherLabel[lesson.teacherId]
    || teacherDisplayName(lesson.teacherCode, lesson.teacherName)
    || 'Chưa có tên'
  )

  const filteredHistoryLessons = lessons.filter((lesson) => {
    const actionType = lesson.status === 'approved' ? 'approved' : lesson.status === 'rejected' ? 'rejected' : 'pending'
    const salary = lesson.salary || 0
    const searchableTeacherName = `${historyTeacherLabel(lesson)} ${lesson.teacherName || ''}`.toLowerCase()
    const salaryMatches = historyFilters.salary === 'all'
      || (historyFilters.salary === 'positive' && salary > 0)
      || (historyFilters.salary === 'zero' && salary <= 0)

    return (selectedSubjectFilter === 'all' || lesson.subjectId === selectedSubjectFilter)
      && (!historyFilters.date || lesson.date.includes(historyFilters.date))
      && (!historyFilters.teacher || searchableTeacherName.includes(historyFilters.teacher.toLowerCase()))
      && (historyFilters.subject === 'all' || lesson.subjectId === historyFilters.subject)
      && (!historyFilters.book || (lesson.book || '').toLowerCase().includes(historyFilters.book.toLowerCase()))
      && (historyFilters.minutes === 'all' || String(lesson.minutes) === historyFilters.minutes)
      && (!historyFilters.comment || (lesson.comment || '').toLowerCase().includes(historyFilters.comment.toLowerCase()))
      && salaryMatches
      && (historyFilters.status === 'all' || lesson.status === historyFilters.status)
      && (historyFilters.action === 'all' || actionType === historyFilters.action)
  })

  const allFilteredHistorySelected = filteredHistoryLessons.length > 0
    && filteredHistoryLessons.every((lesson) => selectedHistoryLessonIds.has(lesson.id))

  const toggleHistoryLesson = (lessonId: string) => {
    setSelectedHistoryLessonIds((current) => {
      const next = new Set(current)
      if (next.has(lessonId)) next.delete(lessonId)
      else next.add(lessonId)
      return next
    })
  }

  const toggleAllFilteredHistoryLessons = () => {
    setSelectedHistoryLessonIds((current) => {
      const next = new Set(current)
      if (allFilteredHistorySelected) filteredHistoryLessons.forEach((lesson) => next.delete(lesson.id))
      else filteredHistoryLessons.forEach((lesson) => next.add(lesson.id))
      return next
    })
  }

  const handleBulkChangeLessonSubject = async () => {
    if (!bulkSubjectId || selectedHistoryLessonIds.size === 0) return
    const nextSubject = activeSubjects.find((subject) => subject.subjectId === bulkSubjectId)
    if (!nextSubject) {
      toast.error('Vui lòng chọn giáo trình hợp lệ')
      return
    }
    const selectedLessons = lessons.filter((lesson) => selectedHistoryLessonIds.has(lesson.id) && lesson.subjectId !== bulkSubjectId)
    if (selectedLessons.length === 0) {
      toast.warning('Các buổi đã chọn đang thuộc giáo trình này')
      return
    }
    if (!window.confirm(`Đổi giáo trình của ${selectedLessons.length} buổi sang “${nextSubject.subjectName}”? Các buổi đã thanh toán sẽ được giữ nguyên.`)) return

    setBulkChangingSubject(true)
    let changed = 0
    let skipped = 0
    try {
      for (const lesson of selectedLessons) {
        const didChange = await handleChangeLessonSubject(lesson, bulkSubjectId, true)
        if (didChange) changed += 1
        else skipped += 1
      }
      if (changed > 0) toast.success(`Đã đổi giáo trình cho ${changed} buổi`)
      if (skipped > 0) toast.warning(`${skipped} buổi không thể đổi (đã thanh toán hoặc dữ liệu không hợp lệ)`)
      setSelectedHistoryLessonIds(new Set())
    } finally {
      setBulkChangingSubject(false)
    }
  }

  const trackingUrl = `${window.location.origin}/tracking?student=${student.code}`
  const groupClass = isGroupClass(student)

  return (
    <div className="space-y-6 pt-2 lg:pt-6 max-w-none">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="p-2 text-slate-500 hover:text-slate-900 hover:bg-white rounded-lg transition-colors" aria-label="Quay lại">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-xl font-bold text-slate-900">{student.name}</h1>
          <p className="text-sm text-slate-500">{groupClass ? 'Chi tiết lớp nhóm' : 'Chi tiết học viên'}</p>
        </div>
      </div>

      {/* Profile card */}
      <Card>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="font-mono text-lg font-bold text-indigo-400 bg-indigo-500/10 px-3 py-1 rounded-lg">
                {student.code}
              </span>
              <StatusBadge status={student.status} />
            </div>
            <div className="grid grid-cols-2 gap-x-8 gap-y-1.5 text-sm mt-2">
              <div>
                <span className="text-slate-500">{groupClass ? 'Tên lớp: ' : 'Họ tên: '}</span>
                <span className="text-slate-700 font-medium">{student.name}</span>
              </div>
              {groupClass ? (
                <div>
                  <span className="text-slate-500">Đã enrol: </span>
                  <span className="text-slate-700 font-medium">{student.enrolledStudentIds?.length || 0} học viên</span>
                </div>
              ) : (
                <div>
                  <span className="text-slate-500">SĐT PH: </span>
                  <span className="text-slate-700">{student.parentPhone}</span>
                </div>
              )}
              <div>
                <span className="text-slate-500">Môn học: </span>
                <span className="text-slate-700">{student.subjectName || '—'}</span>
              </div>
              {student.classroomURL && (
                <div className="col-span-2 mt-1 flex items-center gap-1">
                  <span className="text-slate-500">Link phòng học: </span>
                  <a
                    href={student.classroomURL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-indigo-600 hover:text-indigo-800 underline font-medium inline-flex items-center gap-1"
                  >
                    Vào phòng học
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <div className="inline-flex items-center gap-2 rounded-xl border border-sky-100 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-900">
                <DiamondPointsIcon className="h-4 w-4" />
                <span>{availableDiamondBalance.toLocaleString('vi-VN')} kim cương khả dụng</span>
              </div>
              {!groupClass && (
                <div className="inline-flex items-center gap-2 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
                  <span>{rewardStarBalance.toLocaleString('vi-VN')} sao hiện có</span>
                </div>
              )}
              {!groupClass && <CallMinutesBadge summary={callMinutes} />}
            </div>
          </div>
          <div className="flex gap-2 flex-wrap">
            {groupClass ? (
              <Button size="sm" variant="outline" onClick={() => navigate('/admin/students/group')}>Quản lý enrol</Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setShowEdit(true)}>Sửa</Button>
            )}
            {!groupClass && (
              <Button size="sm" variant="outline" onClick={() => { setEditingSubjectId(undefined); setShowSubjectPkg(true) }}>
                <BookOpen className="h-4 w-4" />Thêm khóa học
              </Button>
            )}
            <Button size="sm" variant="primary" onClick={() => setAddSessionsContext({ mode: 'gift' })}>
              <Gift className="h-4 w-4" />Thêm buổi tặng
            </Button>
            {!groupClass && (
              <Button size="sm" variant="outline" onClick={() => setShowAddCallMinutes(true)} className="border-emerald-200 text-emerald-700 hover:bg-emerald-50">
                <PhoneCall className="h-4 w-4" />Thêm phút gọi
              </Button>
            )}
            {student.status === 'reserved' ? (
              <Button
                size="sm"
                loading={actioning}
                onClick={handleReactivateStudent}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                {groupClass ? 'Mở lại lớp' : 'Kích hoạt lại'}
              </Button>
            ) : (
              <Button
                size="sm"
                loading={actioning}
                onClick={handleSuspendStudent}
                className="bg-amber-500 hover:bg-amber-600 text-white font-bold"
              >
                {groupClass ? 'Tạm ngưng lớp' : 'Bảo lưu'}
              </Button>
            )}
          </div>
        </div>
      </Card>

      {!groupClass && ONLINE_CLASSROOM_PILOT_ACTIVE && (
        <OnlineClassroomPilotCard
          key={student.id}
          targetId={student.id}
          targetName={student.name}
          mirroredEnabled={student.onlineClassroomPilotEnabled}
          bookings={bookingRequests}
          onUpdated={(enabled) => setStudent((current) => current ? { ...current, onlineClassroomPilotEnabled: enabled } : current)}
        />
      )}

      {/* Data mismatch warning */}
      {isMismatch && (
        <Card className="border-amber-300 bg-amber-50">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="flex-1 text-sm">
              <p className="font-semibold text-amber-800">Dữ liệu học viên đang lệch với lịch sử buổi học</p>
              <p className="text-amber-700 mt-1 leading-relaxed">
                Bản tổng hợp đang lưu: <strong>{storedUsedSessions} buổi ({storedUsedMinutes} kim cương)</strong> đã học.
                {' '}Lịch sử buổi học đã duyệt ghi nhận <strong>{actualUsedSessions} buổi ({actualUsedMinutes} kim cương)</strong>.
              </p>
              {orphanMinutes > 0 && (
                <p className="text-amber-700 bg-amber-100/60 rounded-lg p-2.5 mt-2 font-medium leading-relaxed border border-amber-200/50">
                  Phát hiện <strong>{orphanMinutes} kim cương</strong> đã dùng ở môn không thuộc gói đăng ký của học viên.
                  Hệ thống đã tự động khấu trừ số kim cương này vào các gói hiện có. Bấm nút dưới để đồng bộ vĩnh viễn vào cơ sở dữ liệu.
                </p>
              )}
              <p className="text-amber-600/80 text-xs mt-1.5">
                Có thể do buổi đã duyệt bị xoá trực tiếp ở Firestore, hoặc dữ liệu cũ chưa được đồng bộ.
              </p>
              <Button size="sm" variant="primary" onClick={handleReconcile} loading={reconciling} className="mt-3">
                <RefreshCw className="w-4 h-4" />
                Đồng bộ lại theo lịch sử thực tế
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Khóa SALE còn ca xếp tay giá thường chưa duyệt: học/duyệt sẽ trừ đủ và trả lương gốc. */}
      {(() => {
        const approvedLessonIds = new Set(lessons.filter((lesson) => lesson.status === 'approved').map((lesson) => lesson.id))
        const hints = storedSubjects.flatMap((course) => {
          const percent = normalizeManualPromoDiscount(course.promoDiscountPercent)
          if (!percent || isGroupClass(student)) return []
          const plan = planCourseSaleBookingReprice({
            bookings: allStudentBookings,
            course,
            discountPercent: percent,
            approvedLessonIds,
            teacherLevels: {},
            batchId: 'preview',
          })
          if (plan.updates.length === 0) return []
          const holding = plan.updates.filter((update) => update.holding).length
          return [{ course, percent, total: plan.updates.length, holding, settled: plan.updates.length - holding }]
        })
        if (hints.length === 0) return null
        return (
          <div className="space-y-2">
            {hints.map(({ course, percent, total, holding, settled }) => (
              <div key={course.subjectId} className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between">
                <p className="leading-6">
                  <strong>{course.subjectName}</strong> là khóa <strong>SALE -{percent}%</strong> nhưng còn <strong>{total} ca</strong> đang tính giá thường
                  {holding > 0 ? ` (${holding} ca đang giữ chỗ` : ' ('}{holding > 0 && settled > 0 ? ', ' : ''}{settled > 0 ? `${settled} ca của buổi chờ duyệt / bị từ chối` : ''}). Nếu để nguyên, khi học sẽ trừ đủ kim cương và trả lương giá gốc.
                </p>
                <Button
                  size="sm"
                  className="shrink-0"
                  onClick={() => {
                    setEditingSubjectId(course.subjectId)
                    setShowSubjectPkg(true)
                  }}
                >
                  Áp SALE cho các ca này
                </Button>
              </div>
            ))}
          </div>
        )
      })()}

      {/* Khóa SALE có buổi đã duyệt nhưng bị trừ kim cương giá thường: cho phép đồng bộ kim cương hoàn lại quỹ. */}
      {(() => {
        const syncHints = storedSubjects.flatMap((course) => {
          if (isGroupClass(student)) return []
          const plan = planCourseSaleApprovedLessonReprice({
            lessons,
            course,
            teacherPoints: liveRates.teacherPoints,
          })
          if (plan.updates.length === 0 || plan.refundDiamonds <= 0) return []
          return [{ course, plan }]
        })
        if (syncHints.length === 0) return null
        return (
          <div className="space-y-2">
            {syncHints.map(({ course, plan }) => (
              <div key={`sale-lessons-${course.subjectId}`} className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                <p className="leading-6">
                  <strong>{course.subjectName}</strong> (<strong>SALE -{plan.percent}%</strong>) có <strong>{plan.updates.length} buổi đã duyệt</strong> đang trừ kim cương theo giá thường ({plan.totalBefore.toLocaleString('vi-VN')} → {plan.totalAfter.toLocaleString('vi-VN')} kim cương, nhiều hơn <strong>{plan.refundDiamonds.toLocaleString('vi-VN')} kim cương</strong>). Đồng bộ để hoàn lại quỹ kim cương cho học viên (không đổi lương gia sư).
                </p>
                <Button
                  size="sm"
                  className="shrink-0"
                  onClick={() => setSyncSaleLessonsTarget({ course, plan })}
                >
                  Đồng bộ kim cương theo SALE
                </Button>
              </div>
            ))}
          </div>
        )
      })()}

      {/* Quản lý quyền học — bảng mới bám dữ liệu quỹ hiện hữu; nhánh cũ giữ làm rollback an toàn. */}
      {COURSE_TABLE_V2 ? (
        <StudentCourseOverview
          subjects={activeSubjects}
          lessons={lessons}
          heldBookings={heldBookings}
          unmatchedHeldBookingIds={new Set(unmatchedHeldBookings.map((booking) => booking.id))}
          studentCreatedAtLabel={student.createdAt
            ? student.createdAt.toDate().toLocaleDateString('vi-VN')
            : new Date().toLocaleDateString('vi-VN')}
          onAddSubject={() => {
            setEditingSubjectId(undefined)
            setShowSubjectPkg(true)
          }}
          onAddRights={(subjectId) => setAddSessionsContext({ mode: 'payment', subjectId })}
          onAddGift={(subjectId) => setAddSessionsContext({ mode: 'gift', subjectId })}
          onEditEntry={(subjectId, batchId) => setEditCourseEntryContext({ subjectId, batchId })}
          onDeleteEntry={(subjectId, batchId) => setDeleteCourseEntryContext({ subjectId, batchId })}
          beforeGifts={groupClass ? undefined : (
            <StudentCallMinutesPanel student={student} summary={callMinutes} onAdd={() => setShowAddCallMinutes(true)} />
          )}
          onEditSubject={(subjectId) => {
            setEditingSubjectId(subjectId)
            setShowSubjectPkg(true)
          }}
          onDeleteSubject={handleDeleteSubject}
        />
      ) : (
      <div className="space-y-4">
        <h3 className="text-base font-bold text-slate-900">Môn học đang học</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {activeSubjects.map((pkg) => {
            const pkgPct = pkg.totalMinutes > 0
              ? Math.min(100, Math.round((pkg.usedMinutes / pkg.totalMinutes) * 100))
              : 0;
            const deleteBlock = courseDeleteBlockFor(pkg.subjectId);
            const hasHistory = deleteBlock !== null;
            const isExpanded = expandedSubjectId === pkg.subjectId;
            const studentCreatedAtFallback = student?.createdAt
              ? new Date((student.createdAt as any).seconds * 1000).toLocaleDateString('vi-VN')
              : new Date().toLocaleDateString('vi-VN');

            return (
              <Card key={pkg.subjectId} className="relative overflow-visible">
                <div className="flex justify-between items-start mb-4">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-5 h-5 text-indigo-500" />
                    <span className="font-bold text-slate-900 text-base">{pkg.subjectName}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        setEditingSubjectId(pkg.subjectId)
                        setShowSubjectPkg(true)
                      }}
                      className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-slate-50 rounded-lg transition-colors"
                      title="Chỉnh sửa"
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDeleteSubject(pkg.subjectId)}
                      disabled={hasHistory}
                      className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-30 disabled:hover:text-slate-400 disabled:hover:bg-transparent"
                      title={hasHistory ? "Không thể xóa môn học đã có lịch sử học" : "Xóa môn học"}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {(() => {
                  const totalSessions25 = Math.floor(pkg.totalMinutes / 25)
                  const usedSessions25 = Math.floor(pkg.usedMinutes / 25)
                  // Nếu hồ sơ chỉ còn đúng một gói, vẫn hiển thị đủ tổng lịch đang
                  // giữ (kể cả ca mang mã môn cũ) để thẻ và banner không lệch nhau.
                  // Các ca này vẫn được cảnh báo và KHÔNG được phép điểm danh cho
                  // tới khi giáo vụ sửa đúng môn.
                  const packageBookings = heldBookings.filter((booking) => (
                    booking.subjectId === pkg.subjectId
                    || (activeSubjects.length === 1 && unmatchedHeldBookings.some((item) => item.id === booking.id))
                  ))
                  const bookedPoints = packageBookings
                    .reduce((sum, b) => sum + getBookingPoints(b), 0)
                  const bookedSessions = packageBookings.length
                  const availablePoints = Math.max(0, pkg.remainingMinutes - bookedPoints)
                  const availableSessions25 = Math.floor(availablePoints / 25)
                  // "Đã đặt" hiển thị theo thời lượng THỰC của các ca đang giữ chỗ,
                  // vì kim cương của ca phụ thuộc bậc gia sư nên không suy ra được từ điểm.
                  const bookedMinutes = packageBookings
                    .reduce((sum, b) => sum + (Number(b.requestedMinutes) || 0), 0)

                  return (
                    <div className="grid grid-cols-4 gap-1.5 text-center bg-slate-50 rounded-xl p-3 mb-4 text-xs">
                      <div>
                        <p className="font-bold text-slate-700 text-[13px]">{totalSessions25}</p>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 leading-none">Tổng buổi</p>
                        <p className="mt-1 inline-flex items-center gap-1 text-[9px] leading-none text-sky-600"><DiamondPointsIcon className="h-3 w-3" />{pkg.totalMinutes}</p>
                        <p className="mt-0.5 text-[9px] leading-none text-slate-400">{sessionsToMinutes(totalSessions25)} phút</p>
                      </div>
                      <div>
                        <p className="font-bold text-indigo-500 text-[13px]">{usedSessions25}</p>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 leading-none">Đã học</p>
                        <p className="mt-1 inline-flex items-center gap-1 text-[9px] leading-none text-indigo-400"><DiamondPointsIcon className="h-3 w-3" />{pkg.usedMinutes}</p>
                        <p className="mt-0.5 text-[9px] leading-none text-slate-400">{sessionsToMinutes(usedSessions25)} phút</p>
                      </div>
                      <div>
                        <p className="font-bold text-amber-600 text-[13px]">{bookedSessions}</p>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 leading-none">Đã đặt</p>
                        <p className="mt-1 inline-flex items-center gap-1 text-[9px] leading-none text-amber-500"><DiamondPointsIcon className="h-3 w-3" />{bookedPoints}</p>
                        <p className="mt-0.5 text-[9px] leading-none text-slate-400">{bookedMinutes} phút</p>
                      </div>
                      <div>
                        <p className={`font-bold text-[13px] ${SESSION_LEVEL_TEXT_CLASS[getSessionLevel(availableSessions25)]}`}>
                          {availableSessions25}
                        </p>
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5 leading-none">Khả dụng</p>
                        <p className={`mt-1 inline-flex items-center gap-1 text-[9px] leading-none ${availablePoints <= 0 ? 'text-rose-400' : 'text-emerald-500'}`}>
                          <DiamondPointsIcon className="h-3 w-3" />{availablePoints}
                        </p>
                        <p className="mt-0.5 text-[9px] leading-none text-slate-400">{sessionsToMinutes(availableSessions25)} phút</p>
                      </div>
                    </div>
                  )
                })()}

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-semibold text-slate-600">
                    <span>Tiến độ học</span>
                    <span>{pkgPct}%</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 to-indigo-400 rounded-full transition-all duration-300"
                      style={{ width: `${pkgPct}%` }}
                    />
                  </div>
                  <div className="flex flex-col gap-1 mt-1 text-[11px]">
                    <p className="text-slate-400">
                      Đơn giá gói: {formatPricePerMinute(courseSalePricePerMinute(pkg.pricePerMinute ?? 0, pkg.promoDiscountPercent, pkg.currency), pkg.currency)}
                      {normalizeManualPromoDiscount(pkg.promoDiscountPercent) > 0 && ` (SALE -${normalizeManualPromoDiscount(pkg.promoDiscountPercent)}%, giá gốc ${formatPricePerMinute(pkg.pricePerMinute ?? 0, pkg.currency)})`}
                    </p>
                    {pkg.curriculumLink && (
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400">Giáo trình:</span>
                        <a
                          href={pkg.curriculumLink.startsWith('http') ? pkg.curriculumLink : `https://${pkg.curriculumLink}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 hover:text-indigo-800 font-semibold inline-flex items-center gap-0.5"
                        >
                          Link giáo trình
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                    {pkg.supplementaryCurriculumLink && (
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400">Giáo trình bổ trợ:</span>
                        <a
                          href={pkg.supplementaryCurriculumLink.startsWith('http') ? pkg.supplementaryCurriculumLink : `https://${pkg.supplementaryCurriculumLink}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-emerald-600 hover:text-emerald-800 font-semibold inline-flex items-center gap-0.5"
                        >
                          Link giáo trình bổ trợ
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    )}
                    {additionalCurriculumLinksOf(pkg).map((link) => (
                      <div key={link.url} className="flex items-center gap-1">
                        <span className="text-slate-400">{link.label}:</span>
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-violet-600 hover:text-violet-800 font-semibold inline-flex items-center gap-0.5"
                        >
                          Mở link
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                    ))}
                    {pkg.focusSkills && pkg.focusSkills.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        <span className="text-slate-400 block w-full">Kỹ năng trọng tâm:</span>
                        {pkg.focusSkills.map((skill, idx) => (
                          <span key={idx} className="bg-indigo-50 border border-indigo-150 text-indigo-650 text-[10px] px-2 py-0.5 rounded-md font-bold">
                            {skill}
                          </span>
                        ))}
                      </div>
                    )}
                    {pkg.studentRequests && pkg.studentRequests.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        <span className="text-slate-400 block w-full">Yêu cầu từ học viên:</span>
                        {pkg.studentRequests.map((req, idx) => (
                          <span key={idx} className="bg-rose-50 border border-rose-100 text-rose-600 text-[10px] px-2 py-0.5 rounded-md font-bold">
                            {req}
                          </span>
                        ))}
                      </div>
                    )}
                    {pkg.timetableNote && (
                      <div className="flex items-center gap-1">
                        <span className="text-slate-400">Note timetable:</span>
                        <span className="text-slate-600 font-medium truncate max-w-[250px]" title={pkg.timetableNote}>{pkg.timetableNote}</span>
                      </div>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-2.5">
                    <p className="text-xs font-bold text-slate-800 uppercase tracking-wider">Các đợt nạp</p>
                    <div className="overflow-x-auto rounded-xl border border-slate-100">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-50 text-slate-500 font-bold border-b border-slate-100">
                            <th className="p-2.5">Đợt</th>
                            <th className="p-2.5">Ngày nạp</th>
                            <th className="p-2.5">Gói buổi</th>
                            <th className="p-2.5">Đã học</th>
                            <th className="p-2.5">Còn lại</th>
                            <th className="p-2.5">Trạng thái</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-50 font-medium text-slate-700">
                          {(() => {
                            const totalSessions25 = Math.floor(pkg.totalMinutes / 25)
                            const usedSessions25 = Math.floor(pkg.usedMinutes / 25)
                            const rawBatches25 = pkg.batches && pkg.batches.length > 0
                              ? pkg.batches.map(b => ({
                                  id: b.id,
                                  createdAt: b.createdAt,
                                  totalSessions: Math.floor((b.totalSessions * pkg.minutesPerSession) / 25)
                                }))
                              : [{
                                  id: '1',
                                  createdAt: studentCreatedAtFallback,
                                  totalSessions: totalSessions25
                                }]

                            const computedBatches = calculateBatchesFIFO(
                              rawBatches25,
                              totalSessions25,
                              usedSessions25,
                              studentCreatedAtFallback
                            )

                            return computedBatches.map((batch) => (
                              <tr key={batch.id} className="hover:bg-slate-50/50">
                                <td className="p-2.5 text-slate-700 flex items-center gap-1.5">
                                  <span className={`w-1.5 h-1.5 rounded-full ${batch.status === 'active' ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                  #{batch.id}
                                </td>
                                <td className="p-2.5 text-slate-600">{batch.createdAt}</td>
                                <td className="p-2.5 text-slate-700">{batch.totalSessions} buổi</td>
                                <td className="p-2.5 text-indigo-600 font-semibold">{batch.usedSessions} buổi</td>
                                <td className={`p-2.5 font-semibold ${batch.remainingSessions > 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                                  {batch.remainingSessions} buổi
                                </td>
                                <td className="p-2.5">
                                  <span className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    batch.status === 'active'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}>
                                    {batch.status === 'active' ? 'Đang học' : 'Hoàn tất'}
                                  </span>
                                </td>
                              </tr>
                            ))
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setExpandedSubjectId(isExpanded ? null : pkg.subjectId)}
                  className="w-full flex items-center justify-center gap-1 mt-4 pt-2.5 border-t border-slate-100 text-xs font-bold text-indigo-600 hover:text-indigo-700 hover:bg-slate-50/50 rounded-lg transition-colors"
                >
                  <span>{isExpanded ? 'Thu gọn lịch sử nạp' : 'Xem lịch sử các đợt nạp'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${isExpanded ? 'rotate-180' : ''}`} />
                </button>
              </Card>
            )
          })}

          <button
            onClick={() => {
              setEditingSubjectId(undefined)
              setShowSubjectPkg(true)
            }}
            className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-slate-200 rounded-2xl hover:border-indigo-500 hover:text-indigo-600 text-slate-400 transition-all duration-200 min-h-[180px] bg-white hover:bg-slate-50/50"
          >
            <Plus className="w-6 h-6 mb-2" />
            <span className="font-semibold text-sm">Thêm môn học</span>
          </button>
        </div>
      </div>
      )}

      {/* Lịch học đã đặt Link Card */}
      <Card className="bg-slate-50 border border-slate-200/60 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
            <Calendar className="w-5 h-5 text-indigo-500" />
            Lịch học đã đặt
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Học viên này hiện có <strong>{heldBookings.length} ca đang giữ chỗ</strong>: {upcomingHeldBookings.length} ca từ hôm nay trở đi
            {overdueHeldBookings.length > 0 && <> và <strong className="text-amber-700">{overdueHeldBookings.length} ca quá hạn chưa điểm danh</strong></>}.
            {awaitingApprovalHeldBookings.length > 0 && <> <strong>{awaitingApprovalHeldBookings.length} ca đã gắn buổi điểm danh</strong> vẫn giữ quỹ; trạng thái từng ca ở khung bên dưới.</>}
            {unmatchedHeldBookings.length > 0 && (
              <> <strong className="text-rose-700">Có {unmatchedHeldBookings.length} ca đang trỏ môn cũ/khác</strong>; các ca này đã được cộng vào tổng “Đã đặt” để không lệch số, nhưng gia sư chưa điểm danh và giáo vụ chưa duyệt được đến khi chuyển ca về đúng gói.{' '}
                <button type="button" onClick={() => navigate(`/admin/booking-ledger-repair?tab=subject&studentId=${id}`)} className="font-bold text-indigo-700 underline hover:text-indigo-900">Chuyển về đúng gói</button>
              </>
            )}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => navigate(`/admin/future-bookings?studentId=${id}`)}
          className="text-xs font-bold border-indigo-200 hover:border-indigo-500 text-indigo-600 hover:text-indigo-700 bg-white shadow-sm flex items-center gap-1 flex-shrink-0"
        >
          Xem & Quản lý lịch đặt ➔
        </Button>
      </Card>

      {id && (
        <StudentHoldLedgerPanel
          studentId={id}
          refreshKey={bookingRequests.map((booking) => `${booking.id}:${booking.status}:${booking.lessonId || ''}:${getBookingPoints(booking)}`).join('|')}
          futureLocation="link"
        />
      )}

      {/* Lesson history */}
      <Card padding="none">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <h3 className="text-base font-semibold text-slate-900">Lịch sử buổi học</h3>
          <div className="flex bg-slate-100/80 p-1 rounded-xl overflow-x-auto hide-scrollbar text-xs">
            <button
              onClick={() => setSelectedSubjectFilter('all')}
              className={`px-3 py-1.5 rounded-lg font-medium transition-all whitespace-nowrap ${
                selectedSubjectFilter === 'all'
                  ? 'bg-white text-indigo-600 shadow-sm ring-1 ring-black/5'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              Tất cả môn
            </button>
            {activeSubjects.map((s) => (
              <button
                key={s.subjectId}
                onClick={() => setSelectedSubjectFilter(s.subjectId)}
                className={`px-3 py-1.5 rounded-lg font-medium transition-all whitespace-nowrap ${
                  selectedSubjectFilter === s.subjectId
                    ? 'bg-white text-indigo-600 shadow-sm ring-1 ring-black/5'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
                }`}
              >
                {s.subjectName}
              </button>
            ))}
          </div>
        </div>
        {selectedHistoryLessonIds.size > 0 && (
          <div className="flex flex-col gap-3 border-b border-brand-100 bg-brand-50 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-brand-900">
              <CheckSquare className="h-4 w-4 text-brand-700" />
              Đã chọn {selectedHistoryLessonIds.size} buổi học
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={bulkSubjectId}
                onChange={(event) => setBulkSubjectId(event.target.value)}
                className="h-10 min-w-[230px] rounded-xl border border-brand-200 bg-white px-3 text-xs font-bold text-slate-700 outline-none focus:ring-2 focus:ring-brand-300"
                aria-label="Chọn giáo trình mới"
              >
                <option value="">Chọn giáo trình mới</option>
                {activeSubjects.map((subject) => (
                  <option key={subject.subjectId} value={subject.subjectId}>
                    {courseOptionLabel(subject)}
                  </option>
                ))}
              </select>
              <Button onClick={handleBulkChangeLessonSubject} loading={bulkChangingSubject} disabled={!bulkSubjectId} className="h-10 text-xs">
                Đổi giáo trình
              </Button>
              <button type="button" onClick={() => setSelectedHistoryLessonIds(new Set())} className="h-10 rounded-xl px-2 text-xs font-bold text-slate-600 hover:bg-white">
                Bỏ chọn
              </button>
            </div>
          </div>
        )}
        {lessons.length === 0 ? (
          <p className="text-center text-slate-500 text-sm py-8">Chưa có buổi học nào</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1450px] table-fixed text-sm">
              <colgroup>
                <col className="w-[48px]" />
                <col className="w-[120px]" />
                <col className="w-[150px]" />
                <col className="w-[230px]" />
                <col className="w-[180px]" />
                <col className="w-[85px]" />
                <col className="w-[320px]" />
                <col className="w-[140px]" />
                <col className="w-[130px]" />
                <col className="w-[260px]" />
              </colgroup>
              <thead className="border-b border-slate-200">
                <tr>
                  <th className="px-3 py-3">
                    <input
                      type="checkbox"
                      checked={allFilteredHistorySelected}
                      ref={(element) => { if (element) element.indeterminate = !allFilteredHistorySelected && selectedHistoryLessonIds.size > 0 }}
                      onChange={toggleAllFilteredHistoryLessons}
                      aria-label="Chọn tất cả buổi học đang hiển thị"
                      className="h-4 w-4 accent-brand-600"
                    />
                  </th>
                  {['Ngày', 'Gia sư', 'Môn học', 'Sách học', 'Phút', 'Nhận xét', 'Lương buổi', 'Trạng thái', 'Hành động'].map((h) => (
                    <th key={h} className="text-left px-3 py-3 text-xs font-bold text-slate-500 uppercase">{h}</th>
                  ))}
                </tr>
                <tr className="bg-slate-50/80 align-top">
                  <th className="px-2 pb-3" />
                  <th className="px-2 pb-3">
                    <input type="date" value={historyFilters.date} onChange={(event) => setHistoryFilters((current) => ({ ...current, date: event.target.value }))} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium outline-none focus:border-indigo-400" />
                  </th>
                  <th className="px-2 pb-3">
                    <input value={historyFilters.teacher} onChange={(event) => setHistoryFilters((current) => ({ ...current, teacher: event.target.value }))} placeholder="Tên gia sư" className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400" />
                  </th>
                  <th className="px-2 pb-3">
                    <select value={historyFilters.subject} onChange={(event) => setHistoryFilters((current) => ({ ...current, subject: event.target.value }))} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400">
                      <option value="all">Tất cả môn</option>
                      {activeSubjects.map((subject) => <option key={subject.subjectId} value={subject.subjectId}>{subject.subjectName}</option>)}
                    </select>
                  </th>
                  <th className="px-2 pb-3">
                    <input value={historyFilters.book} onChange={(event) => setHistoryFilters((current) => ({ ...current, book: event.target.value }))} placeholder="Tên sách" className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400" />
                  </th>
                  <th className="px-2 pb-3">
                    <select value={historyFilters.minutes} onChange={(event) => setHistoryFilters((current) => ({ ...current, minutes: event.target.value }))} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-1 text-xs outline-none focus:border-indigo-400">
                      <option value="all">Tất cả</option>
                      {[0, 25, 50, 75, 100].map((minutes) => <option key={minutes} value={minutes}>{minutes}'</option>)}
                    </select>
                  </th>
                  <th className="px-2 pb-3">
                    <input value={historyFilters.comment} onChange={(event) => setHistoryFilters((current) => ({ ...current, comment: event.target.value }))} placeholder="Tìm trong nhận xét" className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400" />
                  </th>
                  <th className="px-2 pb-3">
                    <select value={historyFilters.salary} onChange={(event) => setHistoryFilters((current) => ({ ...current, salary: event.target.value }))} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400">
                      <option value="all">Tất cả</option>
                      <option value="positive">Có lương</option>
                      <option value="zero">0đ / chưa tính</option>
                    </select>
                  </th>
                  <th className="px-2 pb-3">
                    <select value={historyFilters.status} onChange={(event) => setHistoryFilters((current) => ({ ...current, status: event.target.value }))} className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400">
                      <option value="all">Tất cả</option>
                      <option value="pending">Chờ duyệt</option>
                      <option value="approved">Đã duyệt</option>
                      <option value="rejected">Từ chối</option>
                      <option value="cancelled">Gia sư đã huỷ</option>
                    </select>
                  </th>
                  <th className="px-2 pb-3">
                    <div className="flex gap-2">
                      <select value={historyFilters.action} onChange={(event) => setHistoryFilters((current) => ({ ...current, action: event.target.value }))} className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-400">
                        <option value="all">Tất cả thao tác</option>
                        <option value="approved">Có thể huỷ duyệt</option>
                        <option value="rejected">Có thể duyệt lại</option>
                        <option value="pending">Chờ xử lý</option>
                      </select>
                      <button type="button" onClick={() => setHistoryFilters({ date: '', teacher: '', subject: 'all', book: '', minutes: 'all', comment: '', salary: 'all', status: 'all', action: 'all' })} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-bold text-slate-600 hover:bg-slate-100">Xóa lọc</button>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {filteredHistoryLessons.map((lesson) => (
                    <tr key={lesson.id} className="hover:bg-slate-100/20 transition-colors">
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedHistoryLessonIds.has(lesson.id)}
                          onChange={() => toggleHistoryLesson(lesson.id)}
                          aria-label={`Chọn buổi ngày ${lesson.date}`}
                          className="h-4 w-4 accent-brand-600"
                        />
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{lesson.date}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {lesson.teacherId ? (
                          <Link
                            to={`/admin/teachers/${lesson.teacherId}`}
                            className="font-semibold text-indigo-600 hover:text-indigo-800 hover:underline"
                            title="Mở hồ sơ gia sư"
                          >
                            {historyTeacherLabel(lesson)}
                          </Link>
                        ) : (
                          historyTeacherLabel(lesson)
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-600">
                        <select
                          value={lesson.subjectId || ''}
                          onChange={(event) => handleChangeLessonSubject(lesson, event.target.value)}
                          disabled={changingSubjectLessonId === lesson.id || activeSubjects.length === 0 || lesson.classHuntCompensation !== undefined}
                          className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-bold text-slate-800 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-wait disabled:opacity-60"
                          title={lesson.classHuntCompensation !== undefined
                            ? 'Rate CLASS HUNTING đã chốt; không thể đổi môn bằng công cụ sửa nhanh'
                            : 'Đổi môn học và tính lại lương theo đơn giá gói môn'}
                        >
                          {!activeSubjects.some((subject) => subject.subjectId === lesson.subjectId) && lesson.subjectId && (
                            <option value={lesson.subjectId}>{lesson.subjectName || 'Môn cũ'}</option>
                          )}
                          {activeSubjects.map((subject) => (
                            <option key={subject.subjectId} value={subject.subjectId}>
                              {courseOptionLabel(subject)}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-slate-600 italic max-w-[150px] truncate" title={lesson.book || ''}>{lesson.book || '—'}</td>
                      <td className="px-4 py-3 text-slate-600">{lesson.minutes}'</td>
                      <td className="px-4 py-3 text-slate-500 max-w-xs truncate">{lesson.comment || '—'}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        {lesson.status === 'approved' && lesson.salary != null ? (
                          (() => {
                            const exp = expectedSalary(lesson)
                            const drift = exp.salary !== lesson.salary && exp.salary > 0
                            const sale = lessonSaleSalary(lesson)
                            return (
                              <div>
                                <SaleSalaryAmount
                                  salary={lesson.salary}
                                  regularSalary={sale?.regularSalary}
                                  percent={sale?.percent}
                                  currency={lesson.currency}
                                  className={drift ? 'text-amber-600 font-medium' : ''}
                                />
                                {drift && (
                                  <div className="text-[11px] text-amber-600 mt-0.5 font-normal">
                                    Giá hiện tại: {formatMoney(exp.salary, lesson.currency)}
                                  </div>
                                )}
                              </div>
                            )
                          })()
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={lesson.status} /></td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {lesson.status === 'approved' && (() => {
                          const exp = expectedSalary(lesson)
                          const drift = exp.salary !== lesson.salary && exp.salary > 0
                          return (
                            <div className="flex items-center gap-1">
                              {drift && (
                                <button
                                  onClick={() => openRecalc(lesson)}
                                  disabled={recalcOpening}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-amber-700 hover:text-amber-800 hover:bg-amber-50 rounded-md border border-amber-200 transition-colors disabled:opacity-50"
                                  title="Tính lại lương theo giá môn / level GV hiện tại"
                                >
                                  <Calculator className="w-3.5 h-3.5" />
                                  Tính lại lương
                                </button>
                              )}
                              <button
                                onClick={() => setReversingLesson(lesson)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-md border border-rose-200 transition-colors"
                                title="Huỷ duyệt: trả phút lại, void lương"
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                                Huỷ duyệt
                              </button>
                            </div>
                          )
                        })()}
                        {lesson.status === 'rejected' && (
                          <button
                            onClick={() => handleReApprove(lesson)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-md border border-indigo-200 transition-colors"
                            title="Mở hồ sơ gia sư để duyệt lại qua luồng kiểm tra lịch an toàn"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Duyệt lại an toàn
                          </button>
                        )}
                        {lesson.status === 'pending' && (
                          <span className="text-xs text-slate-400">— Xử lý ở trang Duyệt —</span>
                        )}
                      </td>
                    </tr>
                  ))}
                {filteredHistoryLessons.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-sm text-slate-500">
                      Không có buổi học phù hợp với bộ lọc.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {showEdit && <StudentFormModal student={reconciledStudent} onClose={() => setShowEdit(false)} />}
      {showAddCallMinutes && !groupClass && (
        <AddCallMinutesModal student={student} summary={callMinutes} onClose={() => setShowAddCallMinutes(false)} />
      )}

      {addSessionsContext && (
        <AddSessionsModal
          student={reconciledStudent}
          mode={addSessionsContext.mode}
          initialSubjectId={addSessionsContext.subjectId}
          onClose={() => setAddSessionsContext(null)}
        />
      )}
      {editCourseEntryContext && (
        <EditCourseEntryModal
          student={reconciledStudent}
          subjectId={editCourseEntryContext.subjectId}
          batchId={editCourseEntryContext.batchId}
          onClose={() => setEditCourseEntryContext(null)}
        />
      )}
      {deleteCourseEntryContext && (
        <DeleteCourseEntryDialog
          student={reconciledStudent}
          subjectId={deleteCourseEntryContext.subjectId}
          batchId={deleteCourseEntryContext.batchId}
          onClose={() => setDeleteCourseEntryContext(null)}
        />
      )}
      {showSubjectPkg && (
        <SubjectPackageModal
          // Editing must compare the persisted snapshot, not the rounded
          // lesson-derived projection used by the course overview.
          student={student}
          editingSubjectId={editingSubjectId}
          onClose={() => {
            setShowSubjectPkg(false)
            setEditingSubjectId(undefined)
          }}
          onAddToOwnedCourse={(subjectId) => {
            setShowSubjectPkg(false)
            setEditingSubjectId(undefined)
            setAddSessionsContext({ mode: 'payment', subjectId })
          }}
        />
      )}

      {/* Delete course confirm */}
      {deletingCourseId && (() => {
        const course = activeSubjects.find((subject) => subject.subjectId === deletingCourseId)
        return (
          <ConfirmDialog
            open
            onClose={() => setDeletingCourseId(null)}
            onConfirm={confirmDeleteCourse}
            title={`Xóa khóa học "${course?.subjectName || 'này'}" khỏi hồ sơ?`}
            confirmLabel="Xóa khóa học"
            confirmVariant="danger"
            loading={actioning}
          >
            <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm">
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Quyền học đăng ký</span>
                <span className="font-semibold tabular-nums text-slate-800">{Math.round(Number(course?.totalMinutes || 0)).toLocaleString('vi-VN')} kim cương</span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-slate-600">Kim cương còn lại sẽ gỡ khỏi hồ sơ</span>
                <span className="font-bold tabular-nums text-rose-700">− {Math.round(Number(course?.remainingMinutes || 0)).toLocaleString('vi-VN')}</span>
              </div>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-500">
              Chỉ gỡ khóa học khỏi hồ sơ học viên; buổi học bị từ chối, lịch sử đặt lịch và lương cũ vẫn được giữ. Bản chụp khóa học được ghi vào nhật ký quản trị để có thể khôi phục nếu xóa nhầm.
            </p>
          </ConfirmDialog>
        )
      })()}

      {/* Reverse approval confirm */}
      {reversingLesson && (
        <ConfirmDialog
          open
          onClose={() => setReversingLesson(null)}
          onConfirm={handleReverseApproval}
          title="Huỷ duyệt buổi học?"
          description={`Buổi ngày ${reversingLesson.date} với ${reversingLesson.teacherName}`}
          confirmLabel="Huỷ duyệt"
          confirmVariant="danger"
          loading={actioning}
        >
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-sm space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-600">Trả lại quỹ phút</span>
              <span className="text-emerald-600 font-semibold">+ {reversingLesson.minutes} phút</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Void lương gia sư</span>
              <span className="text-rose-600 font-semibold">
                − {formatMoney(reversingLesson.salary || 0, reversingLesson.currency)}
              </span>
            </div>
            <div className="flex justify-between border-t border-rose-200 pt-1.5 mt-1.5">
              <span className="text-slate-600">Trạng thái mới</span>
              <span className="text-slate-700 font-medium">Từ chối</span>
            </div>
          </div>
          <p className="text-xs text-slate-500 mt-3">
            Lưu ý: hành động này được ghi log. Nếu cần dùng lại buổi này, mở "Duyệt lại an toàn" để kiểm tra lịch, phần giữ chỗ và lương.
          </p>
        </ConfirmDialog>
      )}

      {/* Recalc salary confirm */}
      {recalcLesson && (
        <ConfirmDialog
          open
          onClose={() => setRecalcLesson(null)}
          onConfirm={handleRecalcSalary}
          title="Tính lại lương theo giá hiện tại?"
          description={`Buổi ngày ${recalcLesson.lesson.date} · ${recalcLesson.lesson.teacherName}`}
          confirmLabel={recalcLesson.payrollPaid ? 'Đã thanh toán - không thể' : 'Tính lại'}
          confirmVariant="primary"
          loading={actioning}
        >
          {recalcLesson.payrollPaid ? (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-sm text-rose-700">
              ⚠ Lương của buổi này đã được đánh dấu thanh toán. Không thể tính lại để giữ tính nguyên vẹn dữ liệu lương.
            </div>
          ) : (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-600">Giá/phút khi duyệt</span>
                <span className="text-slate-700 font-medium tabular-nums">
                  {formatMoney(recalcLesson.lesson.pricePerMinute ?? 0, recalcLesson.lesson.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Giá/phút hiện tại</span>
                <span className="text-amber-700 font-semibold tabular-nums">
                  {formatMoney(recalcLesson.newPrice, recalcLesson.newCurrency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Level GV khi duyệt</span>
                <span className="text-slate-700 font-medium">×{recalcLesson.lesson.teacherLevel ?? 1}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Level GV hiện tại</span>
                <span className="text-amber-700 font-semibold">×{recalcLesson.newLevel}</span>
              </div>
              <div className="flex justify-between border-t border-amber-200 pt-1.5 mt-1.5">
                <span className="text-slate-700 font-medium">Lương cũ → mới</span>
                <span className="text-emerald-600 font-bold tabular-nums">
                  {formatMoney(recalcLesson.lesson.salary ?? 0, recalcLesson.lesson.currency)} → {formatMoney(recalcLesson.newSalary, recalcLesson.newCurrency)}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 pt-1">
                Cập nhật cả bản ghi lương ({recalcLesson.payrollIds.length} payroll docs chưa thanh toán).
              </p>
            </div>
          )}
        </ConfirmDialog>
      )}

      {syncSaleLessonsTarget && (
        <ConfirmDialog
          open
          onClose={() => { if (!syncingSaleLessons) setSyncSaleLessonsTarget(null) }}
          onConfirm={handleSyncCourseSaleLessons}
          title={`Đồng bộ kim cương theo SALE -${syncSaleLessonsTarget.plan.percent}%?`}
          description={`Khóa ${syncSaleLessonsTarget.course.subjectName} · ${syncSaleLessonsTarget.plan.updates.length} buổi đã duyệt`}
          confirmLabel="Đồng bộ kim cương"
          confirmVariant="primary"
          loading={syncingSaleLessons}
        >
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            <div className="flex justify-between">
              <span className="text-slate-600">Kim cương đã trừ (cũ → mới)</span>
              <span className="font-bold tabular-nums">
                {syncSaleLessonsTarget.plan.totalBefore.toLocaleString('vi-VN')} → {syncSaleLessonsTarget.plan.totalAfter.toLocaleString('vi-VN')} kim cương
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Hoàn lại vào quỹ khóa</span>
              <span className="font-bold text-emerald-700 tabular-nums">
                +{syncSaleLessonsTarget.plan.refundDiamonds.toLocaleString('vi-VN')} kim cương
              </span>
            </div>
            <p className="pt-1 text-xs text-slate-600">
              Lương gia sư đã chốt của các buổi này được giữ nguyên. Thao tác có ghi nhật ký hệ thống.
            </p>
          </div>
        </ConfirmDialog>
      )}

    </div>
  )
}
