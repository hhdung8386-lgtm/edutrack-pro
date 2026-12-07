import { getCatalogSubjectId } from '@/lib/courseIdentity'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { collection, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, where, onSnapshot, addDoc } from 'firebase/firestore'
import { CalendarClock, ChevronLeft, ChevronRight, Clock, User, BookOpen, Link, CheckCircle2, AlertTriangle, ExternalLink, Image, Upload, X, Trash2, PenSquare, History, ListChecks, CalendarX2, Undo2 } from 'lucide-react'
import { db } from '@/lib/firebase'
import { additionalCurriculumLinksOf } from '@/lib/curriculumLinks'
import { BookingRequest, DayAvailability, DayOfWeek, TeacherAvailability, TimeRange, Student, Subject, Lesson, Teacher } from '@/types'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { toast } from '@/stores/toastStore'
import { useAuthStore } from '@/stores/authStore'
import { Modal } from '@/components/ui/Modal'
import { SubjectTeacherNote } from '@/components/shared/SubjectTeacherNote'
import { PromoSaleTag, promoDiscountPercentOf } from '@/components/shared/ClassHuntPromo'
import { useSubjectTeacherNotes } from '@/hooks/useSubjectTeacherNotes'
import { getVietnamDateISO } from '@/lib/constants'
import { liveWindowStartISO, mergeById } from '@/lib/liveDataWindow'
import { getBookingPoints, getTeacherPointsPer25Minutes } from '@/lib/points'
import { resolveStudentSubjectFund } from '@/lib/studentQuotaCore'
import { getCountryRate } from '@/lib/countryPricing'
import { convertVnDateTimeToTeacher, getDayOfWeekFromDateISO, getMondayAtOffset, translateVnSlotsToTeacher } from '@/lib/timezoneUtils'
import { resolveTeacherTimezoneOffset } from '@/lib/teacherCountries'
import { buildTeacherScheduleBookingIndex, teacherScheduleCellKey } from '@/lib/teacherScheduleGrid'
import { uploadLessonImage, uploadErrorMessage } from '@/lib/imageUploader'
import { classroomRoute, onlineClassroomJoinWindow } from '@/lib/onlineClassroom'
import { useLanguageStore } from '@/stores/languageStore'
import { LessonReportForm } from '@/components/lessons/LessonReportForm'
import {
  LessonReportDraft, emptyLessonReport,
  validateLessonReport, composeLessonComment, composeHomeworkText, lessonReportFields,
} from '@/components/lessons/lessonReport'
import { AbsenceReportForm } from '@/components/lessons/AbsenceReportForm'
import {
  areConsecutiveBookings,
  findConsecutiveAttendanceBookings,
  findLaterSameDayBookings,
  isSameAttendanceClass,
} from '@/lib/bookingLogic'
import {
  classHuntCompensationFromBookings,
  classHuntCompensationLegacyFields,
} from '@/lib/classHuntCompensation'
import {
  AbsenceReportDraft, emptyAbsenceReport, validateAbsenceReport,
  composeAbsenceComment, composeAbsenceHomeworkText, absenceReportFields,
  validateExcusedAbsenceNote, composeExcusedAbsenceComment, excusedAbsenceFields,
} from '@/components/lessons/absenceReport'
import { ExcusedAbsenceNoteForm } from '@/components/lessons/ExcusedAbsenceNoteForm'
import { MakeupProposalFields } from '@/components/bookings/MakeupProposalFields'
import {
  TEACHER_CANCELLATION_MAKEUP_MAX,
  TEACHER_CANCELLATION_REASON_MAX,
  TEACHER_CANCELLATION_REASON_MIN,
  canRequestTeacherClassCancellation,
  evaluateMakeupProposals,
  formatMakeupProposal,
  lateTeacherCancellationPenaltyApplies,
  makeupProposalDateRange,
  submitTeacherClassCancellation,
  teacherCancellationErrorMessage,
  teacherCancellationMakeupProposalsOf,
  teacherCancellationStatusOf,
  withdrawTeacherClassCancellation,
  type MakeupProposalDraft,
} from '@/lib/teacherClassCancellation'
import {
  attendanceDeadlineMessage,
  canSubmitAttendance,
  getAttendanceDeadline,
} from '@/lib/attendanceDeadline'
import { recordTeacherClassroomEntry } from '@/lib/teacherClassroomEntry'
import { classroomPilotEnabledFor } from '@/lib/classroomPilotSwitch'
import { useNativeClassReminders } from '@/lib/nativeApp'

const DAYS: DayOfWeek[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const ATTENDANCE_SUBMISSION_SLOW_MS = 30_000
const DAY_LABELS: Record<DayOfWeek, string> = {
  mon: 'Thứ 2',
  tue: 'Thứ 3',
  wed: 'Thứ 4',
  thu: 'Thứ 5',
  fri: 'Thứ 6',
  sat: 'Thứ 7',
  sun: 'Chủ nhật',
}
const DAY_LABELS_EN: Record<DayOfWeek, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
}

const TIME_WINDOWS = [
  { key: '24h', label: '24h', start: 0, end: 1440 },
  { key: '6-14', label: '6:00-14:00', start: 360, end: 840 },
  { key: '12-20', label: '12:00-20:00', start: 720, end: 1200 },
  { key: '18-25', label: '18:00-25:00', start: 1080, end: 1500 },
] as const

const EMPTY_DAY: DayAvailability = { available: false, timeRanges: [] }

const CANCELLATION_REASON_PRESETS = [
  { vi: 'Bận việc đột xuất', en: 'Unexpected commitment' },
  { vi: 'Ốm / sức khoẻ không đảm bảo', en: 'Sick / health issue' },
  { vi: 'Sự cố mạng / mất điện', en: 'Internet or power outage' },
  { vi: 'Việc gia đình', en: 'Family matter' },
] as const

function emptyMakeupRows(): MakeupProposalDraft[] {
  return Array.from({ length: TEACHER_CANCELLATION_MAKEUP_MAX }, () => ({ date: '', time: '' }))
}

function emptySlots(): Record<DayOfWeek, DayAvailability> {
  return {
    mon: { ...EMPTY_DAY, timeRanges: [] },
    tue: { ...EMPTY_DAY, timeRanges: [] },
    wed: { ...EMPTY_DAY, timeRanges: [] },
    thu: { ...EMPTY_DAY, timeRanges: [] },
    fri: { ...EMPTY_DAY, timeRanges: [] },
    sat: { ...EMPTY_DAY, timeRanges: [] },
    sun: { ...EMPTY_DAY, timeRanges: [] },
  }
}

function cloneSlots(slots?: Record<DayOfWeek, DayAvailability>) {
  const base = emptySlots()
  DAYS.forEach((day) => {
    const source = slots?.[day]
    if (source) {
      base[day] = {
        available: !!source.available,
        timeRanges: (source.timeRanges || []).map((range) => ({ ...range })),
      }
    }
  })
  return base
}

function formatDateISO(date: Date) {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getMonday(date: Date) {
  const copy = new Date(date)
  copy.setUTCHours(0, 0, 0, 0)
  const day = copy.getUTCDay()
  const diff = day === 0 ? -6 : 1 - day
  copy.setUTCDate(copy.getUTCDate() + diff)
  return copy
}

function addDays(date: Date, days: number) {
  const copy = new Date(date)
  copy.setUTCDate(copy.getUTCDate() + days)
  return copy
}

function formatShortHeaderDate(date: Date) {
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`
}

function getWeekDates(weekStart: Date) {
  return DAYS.map((day, index) => ({ day, date: addDays(weekStart, index), iso: formatDateISO(addDays(weekStart, index)) }))
}

function timeToMinutes(time: string) {
  const [hours = '0', minutes = '0'] = time.split(':')
  return Number(hours) * 60 + Number(minutes)
}

function minutesToTime(total: number) {
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

function getVisibleStarts(windowKey: string) {
  const activeWindow = TIME_WINDOWS.find((item) => item.key === windowKey) || TIME_WINDOWS[0]
  const starts: string[] = []
  for (let cursor = activeWindow.start; cursor < activeWindow.end; cursor += 30) {
    starts.push(minutesToTime(cursor))
  }
  return starts
}

function rangeCovers(range: TimeRange, start: number, end: number) {
  return timeToMinutes(range.start) <= start && timeToMinutes(range.end) >= end
}

interface ImageUpload {
  url: string
  storageURL: string
  uploading: boolean
}

type TeacherBookingView = BookingRequest & {
  displayDate: string
  displayStart: string
  displayEnd: string
  displayDay: DayOfWeek
}

function pilotClassroomConfigured(booking: BookingRequest, student: Student) {
  return Boolean(
    booking.status === 'confirmed'
    && classroomPilotEnabledFor(student.onlineClassroomPilotEnabled)
    && !booking.lessonId
    && !booking.groupClassId,
  )
}

function classroomLinkForBooking(
  booking: BookingRequest,
  teacher: Teacher | null,
  student: Student | undefined,
  nowMs: number,
) {
  // While either profile is unresolved, fail closed instead of briefly exposing
  // a legacy room that may belong to an enabled pilot booking.
  if (!teacher || !student) return ''
  const pilotEnabled = Boolean(
    pilotClassroomConfigured(booking, student),
  )
  if (pilotEnabled) {
    return onlineClassroomJoinWindow(booking, nowMs).isOpen ? classroomRoute(booking.id) : ''
  }
  return student.classroomURL || booking.classroomURL || ''
}

function classroomWindowMessage(
  windowState: ReturnType<typeof onlineClassroomJoinWindow>,
  nowMs: number,
  lang: string,
) {
  if (windowState.opensAt === null || windowState.closesAt === null) {
    return lang === 'vi' ? 'Lịch học chưa đủ ngày giờ hợp lệ để mở phòng.' : 'This class has no valid date and time yet.'
  }
  if (nowMs < windowState.opensAt) {
    const opensAt = new Date(windowState.opensAt).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    return lang === 'vi'
      ? `Phòng 123English mở từ ${opensAt} theo giờ thiết bị (trước buổi học 12 giờ).`
      : `The 123English room opens at ${opensAt} in your device timezone (12 hours before class).`
  }
  return lang === 'vi' ? 'Cửa sổ vào phòng 123English đã đóng.' : 'The 123English room join window has closed.'
}

/** Dòng nhỏ dưới nút Vào lớp: cho gia sư biết giờ bấm đã được ghi để chấm công. */
function ClassroomEntryNote({ booking, lang }: { booking: BookingRequest; lang: string }) {
  const firstAtMs = booking.teacherClassroomEntryFirstAt?.toMillis?.()
  if (firstAtMs) {
    const time = new Date(firstAtMs).toLocaleTimeString(lang === 'vi' ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit' })
    const late = Number(booking.teacherClassroomEntryLateMinutes)
    return (
      <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-[11px] font-semibold leading-5 text-emerald-800">
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>
          {lang === 'vi' ? `Đã ghi nhận vào lớp lúc ${time}` : `Join time recorded at ${time}`}
          {Number.isFinite(late) && late >= 1 && (
            <span className="text-amber-700">{lang === 'vi' ? ` · trễ ${late} phút` : ` · ${late} min late`}</span>
          )}
        </span>
      </p>
    )
  }
  return (
    <p className="mt-2 flex items-start gap-1.5 text-[11px] font-medium leading-5 text-slate-500">
      <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {lang === 'vi'
        ? 'Bấm Vào lớp khi bắt đầu dạy — hệ thống ghi lại giờ bấm để chấm công đúng giờ.'
        : 'Click Join when class starts — your join time is recorded for punctuality.'}
    </p>
  )
}

export function BookingSchedulesPage() {
  const navigate = useNavigate()
  const { teacherId } = useAuthStore()
  const { lang, t } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const [availability, setAvailability] = useState<TeacherAvailability | null>(null)
  const [slots, setSlots] = useState<Record<DayOfWeek, DayAvailability>>(emptySlots())
  const [weekStartOverride, setWeekStartOverride] = useState<Date | null>(null)
  const [timeWindow, setTimeWindow] = useState<string>('24h')

  const [bookingRequests, setBookingRequests] = useState<BookingRequest[]>([])
  // Buổi điểm danh ĐÃ HUỶ của chính gia sư — dùng để mở lại ca cho điểm danh lần nữa
  const [cancelledLessons, setCancelledLessons] = useState<Lesson[]>([])
  const [students, setStudents] = useState<Record<string, Student>>({})
  const [loading, setLoading] = useState(true)
  const [bookingLoadError, setBookingLoadError] = useState(false)
  const [bookingListenerRetry, setBookingListenerRetry] = useState(0)
  const [teacher, setTeacher] = useState<Teacher | null>(null)

  // Modals
  const [showDetailModal, setShowDetailModal] = useState(false)
  const [showAttendanceModal, setShowAttendanceModal] = useState(false)
  const [showBatchPickerModal, setShowBatchPickerModal] = useState(false)
  const [selectedBooking, setSelectedBooking] = useState<TeacherBookingView | null>(null)
  const selectedSubjectNotes = useSubjectTeacherNotes([selectedBooking?.subjectId])
  const [selectedBatchBookingIds, setSelectedBatchBookingIds] = useState<string[]>([])

  // Attendance Form States
  const [attendanceStatus, setAttendanceStatus] = useState<'present' | 'with_permission' | 'without_permission'>('present')
  const [book, setBook] = useState('')
  const [report, setReport] = useState<LessonReportDraft>(emptyLessonReport())
  // Vắng KHÔNG PHÉP: bắt buộc dặn dò + bài tập + ảnh minh chứng mới gửi được
  const [absence, setAbsence] = useState<AbsenceReportDraft>(emptyAbsenceReport())
  const [images, setImages] = useState<ImageUpload[]>([])
  const [submittingAttendance, setSubmittingAttendance] = useState(false)
  const [attendanceSubmissionDelayed, setAttendanceSubmissionDelayed] = useState(false)
  const attendanceSubmissionInFlightRef = useRef(false)
  const attendanceSubmissionAttemptRef = useRef(0)
  const [attendanceNow, setAttendanceNow] = useState(() => Date.now())

  // Xin huỷ lớp (gia sư bận xin nghỉ) — giáo vụ duyệt ở trang admin
  const [showCancelRequestModal, setShowCancelRequestModal] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  // Đề xuất lịch học bù (ghi chú cho giáo vụ), nhập theo múi giờ của gia sư
  const [makeupRows, setMakeupRows] = useState<MakeupProposalDraft[]>(() => emptyMakeupRows())
  const [submittingCancelRequest, setSubmittingCancelRequest] = useState(false)
  const [withdrawingCancelRequest, setWithdrawingCancelRequest] = useState(false)

  // Múi giờ thật của gia sư tại tuần đang xem (có tính giờ mùa hè/DST).
  const teacherOffset = resolveTeacherTimezoneOffset(teacher, weekStartOverride ?? new Date())
  const defaultWeekStart = useMemo(() => getMondayAtOffset(new Date(), teacherOffset), [teacherOffset])
  const weekStart = weekStartOverride || defaultWeekStart
  const setWeekStart = setWeekStartOverride
  const weekStartISO = formatDateISO(weekStart)
  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart])
  const visibleStarts = useMemo(() => getVisibleStarts(timeWindow), [timeWindow])

  // Keep the eligibility list in sync while the page stays open across the
  // five-minute attendance boundary.
  useEffect(() => {
    const timer = window.setInterval(() => setAttendanceNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  // Load teacher profile for timezone settings
  useEffect(() => {
    if (!teacherId) return
    getDoc(doc(db, 'teachers', teacherId)).then((snap) => {
      if (snap.exists()) {
        setTeacher({ id: snap.id, ...snap.data() } as Teacher)
      }
    }).catch(err => console.error('Error loading teacher profile:', err))
  }, [teacherId])

  // Load teacher availability
  useEffect(() => {
    const currentTeacherId = teacherId
    if (!currentTeacherId) {
      setLoading(false)
      return
    }

    async function loadAvailability(tId: string) {
      setLoading(true)
      try {
        const snap = await getDoc(doc(db, 'teacherAvailability', tId))
        if (snap.exists()) {
          const data = { id: snap.id, ...snap.data() } as TeacherAvailability
          setAvailability(data)
        }
      } catch (error) {
        console.error('Error loading availability:', error)
      } finally {
        setLoading(false)
      }
    }

    loadAvailability(currentTeacherId)
  }, [teacherId])

  // Update slots state when availability or teacher timezone changes
  useEffect(() => {
    if (!availability) return
    const offset = teacherOffset
    const weekOverride = availability.weekOverrides?.[weekStartISO]
    setSlots(translateVnSlotsToTeacher(weekOverride?.slots || availability.slots, offset))
  }, [availability, teacher, weekStartISO])

  const localBookings = useMemo<TeacherBookingView[]>(() => {
    const offset = teacherOffset
    return bookingRequests.map((req) => {
      const localStart = convertVnDateTimeToTeacher(req.requestedDate || '', req.requestedStart || '', offset)
      const localEnd = convertVnDateTimeToTeacher(req.requestedDate || '', req.requestedEnd || '', offset)
      
      const localDay = getDayOfWeekFromDateISO(localStart.dateISO)

      return {
        ...req,
        // Keep requestedDate/requestedStart/requestedEnd canonical (Vietnam time)
        // for writes and business rules. Only the display fields are localized.
        displayDate: localStart.dateISO || req.requestedDate || '',
        displayStart: localStart.timeStr || req.requestedStart || '',
        displayEnd: localEnd.timeStr || req.requestedEnd || '',
        displayDay: localDay || req.requestedDay,
      }
    })
  }, [bookingRequests, teacherOffset])

  // Index only the visible week. This must not be rebuilt while a teacher is
  // typing an attendance report; report state changes otherwise made the
  // timetable scan the teacher's complete booking history for every cell.
  const bookingByCell = useMemo(
    () => buildTeacherScheduleBookingIndex(
      localBookings,
      weekDates.map(({ iso }) => iso),
      visibleStarts,
    ),
    [localBookings, visibleStarts, weekDates],
  )

  const scheduleRows = useMemo(() => visibleStarts.map((start) => {
    const startMinute = timeToMinutes(start)
    const endMinute = startMinute + 25
    return {
      start,
      cells: weekDates.map(({ day, iso }) => ({
        day,
        booking: bookingByCell.get(teacherScheduleCellKey(iso, start)),
        open: slots[day].timeRanges.some((range) => rangeCovers(range, startMinute, endMinute)),
      })),
    }
  }), [bookingByCell, slots, visibleStarts, weekDates])

  // Các ca còn lại trong ngày của học viên — chỉ dùng khi học viên VẮNG.
  // Dò trên dữ liệu gốc (giờ VN) để không lệch khi gia sư ở múi giờ khác.
  const absenceFollowUpBookings = useMemo(() => {
    if (!selectedBooking || attendanceStatus === 'present') return []
    const rawCurrent = bookingRequests.find((booking) => booking.id === selectedBooking.id)
    return findLaterSameDayBookings(bookingRequests, rawCurrent)
  }, [bookingRequests, selectedBooking, attendanceStatus])

  const [confirmedBookings, setConfirmedBookings] = useState<BookingRequest[]>([])

  const cancelledLessonIds = useMemo(
    () => new Set(cancelledLessons.map((lesson) => lesson.id)),
    [cancelledLessons],
  )

  /**
   * Ca coi như CHƯA điểm danh: chưa có buổi, hoặc buổi đang liên kết ĐÃ BỊ HUỶ.
   * Đối chiếu theo `lessonId` hiện tại nên khi gia sư điểm danh lại, ca tự chuyển
   * về trạng thái đã điểm danh. Cũng xử lý được dữ liệu CŨ bị huỷ trước bản vá này.
   */
  const isAwaitingAttendance = useCallback(
    (booking: BookingRequest) => !booking.lessonId || cancelledLessonIds.has(booking.lessonId),
    [cancelledLessonIds],
  )

  const pendingAttendanceBookings = useMemo(() => {
    const todayStr = getVietnamDateISO()
    return confirmedBookings
      .filter((b) => isAwaitingAttendance(b) && (b.requestedDate || '') <= todayStr && canSubmitAttendance(b, attendanceNow))
      .sort((a, b) => {
        if (a.requestedDate !== b.requestedDate) {
          return (a.requestedDate || '').localeCompare(b.requestedDate || '')
        }
        return (a.requestedStart || '').localeCompare(b.requestedStart || '')
      })
  }, [attendanceNow, confirmedBookings, isAwaitingAttendance])

  const batchBookingCandidates = useMemo(() => {
    if (!selectedBooking || attendanceStatus !== 'present') return []
    const rawSelectedBooking = confirmedBookings.find((booking) => booking.id === selectedBooking.id) || selectedBooking
    return pendingAttendanceBookings
      .filter((booking) => isSameAttendanceClass(booking, rawSelectedBooking))
      .sort((left, right) => (left.requestedStart || '').localeCompare(right.requestedStart || ''))
  }, [attendanceStatus, confirmedBookings, pendingAttendanceBookings, selectedBooking])

  const defaultAttendanceBookingIds = useCallback((booking: BookingRequest) => {
    const pendingIds = new Set(pendingAttendanceBookings.map((candidate) => candidate.id))
    const eligible = confirmedBookings.filter((candidate) => pendingIds.has(candidate.id))
    return findConsecutiveAttendanceBookings(eligible, booking).map((candidate) => candidate.id)
  }, [confirmedBookings, pendingAttendanceBookings])

  const selectedAttendanceMinutes = useMemo(
    () => selectedBatchBookingIds.reduce(
      (sum, id) => sum + Number(confirmedBookings.find((booking) => booking.id === id)?.requestedMinutes || 0),
      0,
    ),
    [confirmedBookings, selectedBatchBookingIds],
  )

  // Buổi đã huỷ của gia sư (chỉ đọc đúng các buổi `cancelled`, không đọc cả lịch sử).
  useEffect(() => {
    if (!teacherId) {
      setCancelledLessons([])
      return
    }
    const q = query(
      collection(db, 'lessons'),
      where('teacherId', '==', teacherId),
      where('status', '==', 'cancelled'),
    )
    return onSnapshot(q, (snap) => {
      setCancelledLessons(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() } as Lesson)))
    }, (error) => {
      // Không chặn màn hình: chỉ mất khả năng tự mở lại ca đã huỷ
      console.error('Error loading cancelled lessons:', error)
    })
  }, [teacherId])

  // Chỉ nghe ca từ 14 ngày trước trở đi (hoặc từ đầu tháng của tuần cũ đang xem).
  // Ca "Đã xếp" cũ hơn mốc này vẫn được nghe riêng để không lọt khỏi danh sách chờ điểm danh.
  const liveFromISO = useMemo(
    () => liveWindowStartISO(getVietnamDateISO(), weekStartISO),
    [weekStartISO],
  )
  const [recentBookings, setRecentBookings] = useState<BookingRequest[] | null>(null)
  const [olderConfirmedBookings, setOlderConfirmedBookings] = useState<BookingRequest[] | null>(null)

  useEffect(() => {
    if (!teacherId) {
      setRecentBookings(null)
      setOlderConfirmedBookings(null)
      setBookingLoadError(false)
      return
    }

    // Lọc theo requestedDate (không theo requestedWeekStart — trường cũ có thể lệch).
    // bookingByCell/localBookings vẫn đối chiếu theo requestedDate.
    const onError = (error: unknown) => {
      console.error('Error loading booking requests:', error)
      // Never leave a teacher looking at an empty/stale timetable with no
      // explanation. A listener failure is retriable and must not be treated
      // as proof that there are no classes to attend.
      setBookingLoadError(true)
    }
    const toBookings = (docs: Array<{ id: string; data: () => unknown }>) => docs
      .map((docSnap) => ({ id: docSnap.id, ...(docSnap.data() as object) } as BookingRequest))

    const stopRecent = onSnapshot(query(
      collection(db, 'bookingRequests'),
      where('teacherId', '==', teacherId),
      where('requestedDate', '>=', liveFromISO),
    ), (snap) => {
      setBookingLoadError(false)
      setRecentBookings(toBookings(snap.docs))
    }, onError)

    const stopOlderConfirmed = onSnapshot(query(
      collection(db, 'bookingRequests'),
      where('status', '==', 'confirmed'),
      where('teacherId', '==', teacherId),
      where('requestedDate', '<', liveFromISO),
    ), (snap) => {
      setOlderConfirmedBookings(toBookings(snap.docs))
    }, onError)

    return () => {
      stopRecent()
      stopOlderConfirmed()
    }
  }, [bookingListenerRetry, teacherId, liveFromISO])

  // Một nguồn dữ liệu chung cho cả lịch đã đặt và danh sách chờ điểm danh.
  useEffect(() => {
    if (!recentBookings || !olderConfirmedBookings) {
      if (!teacherId) {
        setBookingRequests([])
        setConfirmedBookings([])
      }
      return
    }
    const list = mergeById(olderConfirmedBookings, recentBookings)
    setBookingRequests(list)
    setConfirmedBookings(list.filter((booking) => booking.status === 'confirmed'))
  }, [olderConfirmedBookings, recentBookings, teacherId])

  // Chỉ có tác dụng trong app iOS/Android: nhắc trước giờ dạy bằng thông báo trên máy.
  useNativeClassReminders(confirmedBookings, 'teacher')

  // Hồ sơ học viên của các ca đang hiển thị (chỉ đọc những học viên chưa có).
  const studentIdsKey = useMemo(
    () => Array.from(new Set(bookingRequests.map((booking) => booking.studentId).filter(Boolean))).sort().join('|'),
    [bookingRequests],
  )
  const requestedStudentIdsRef = useRef(new Set<string>())
  useEffect(() => {
    if (!studentIdsKey) return
    const studentIdsToFetch = studentIdsKey.split('|').filter((id) => !requestedStudentIdsRef.current.has(id))
    if (studentIdsToFetch.length === 0) return
    studentIdsToFetch.forEach((id) => requestedStudentIdsRef.current.add(id))
    Promise.all(studentIdsToFetch.map((id) => getDoc(doc(db, 'students', id)))).then((snaps) => {
      setStudents((prev) => {
        const next = { ...prev }
        snaps.forEach((s) => {
          if (s.exists()) next[s.id] = { id: s.id, ...s.data() } as Student
        })
        return next
      })
    }).catch((error) => {
      studentIdsToFetch.forEach((id) => requestedStudentIdsRef.current.delete(id))
      console.error('Error loading students for bookings:', error)
    })
  }, [studentIdsKey])

  const handleCellClick = (booking: BookingRequest) => {
    const displayBooking = localBookings.find((item) => item.id === booking.id) || booking
    setSelectedBooking(displayBooking as TeacherBookingView)
    setSelectedBatchBookingIds([booking.id])
    setShowDetailModal(true)
    
    // Instantly refetch the student details to guarantee the latest curriculumLink
    getDoc(doc(db, 'students', booking.studentId)).then((sSnap) => {
      if (sSnap.exists()) {
        setStudents((prev) => ({
          ...prev,
          [sSnap.id]: { id: sSnap.id, ...sSnap.data() } as Student,
        }))
      }
    }).catch((err) => {
      console.error('Error updating student on click:', err)
    })
  }

  // Bản mới nhất của ca đang mở (listener cập nhật trạng thái xin huỷ mà không phải đóng modal)
  const liveSelectedBooking = useMemo(
    () => (selectedBooking ? localBookings.find((item) => item.id === selectedBooking.id) || selectedBooking : null),
    [localBookings, selectedBooking],
  )
  const lateCancellationPenalty = lateTeacherCancellationPenaltyApplies(liveSelectedBooking, attendanceNow)
  const makeupEvaluation = useMemo(
    () => evaluateMakeupProposals(makeupRows, teacherOffset, attendanceNow),
    [makeupRows, teacherOffset, attendanceNow],
  )
  const makeupDateRange = useMemo(
    () => makeupProposalDateRange(attendanceNow, teacherOffset),
    [attendanceNow, teacherOffset],
  )

  // Ghi giờ bấm "Vào lớp" (giờ máy chủ) để chấm công. Không chờ kết quả: phòng học
  // vẫn mở ngay trong tab mới dù mạng chậm hay lỗi.
  const handleJoinClassClick = useCallback((bookingId: string) => {
    recordTeacherClassroomEntry(bookingId).then((result) => {
      if (!result.recorded && result.reason === 'TOO_EARLY') {
        toast.info(lang === 'vi'
          ? 'Chưa tới giờ học nên chưa ghi giờ vào lớp (chỉ ghi từ 60 phút trước ca). Khi bắt đầu dạy, nhớ bấm Vào lớp lại.'
          : 'Too early to record your join time (recording opens 60 minutes before class). Please click Join again when class starts.')
      }
    }).catch((error) => {
      console.error('Record classroom entry failed:', error)
      toast.warning(lang === 'vi'
        ? 'Chưa ghi nhận được giờ vào lớp. Vui lòng bấm Vào lớp thêm lần nữa.'
        : 'Your join time was not recorded. Please click Join once more.')
    })
  }, [lang])

  const openCancelRequestModal = () => {
    setCancelReason('')
    setMakeupRows(emptyMakeupRows())
    setShowCancelRequestModal(true)
  }

  const submitCancelRequest = async () => {
    if (!liveSelectedBooking || submittingCancelRequest) return
    const reason = cancelReason.trim()
    if (reason.length < TEACHER_CANCELLATION_REASON_MIN) {
      toast.warning(lang === 'vi'
        ? `Vui lòng nhập lý do (ít nhất ${TEACHER_CANCELLATION_REASON_MIN} ký tự).`
        : `Please enter a reason (at least ${TEACHER_CANCELLATION_REASON_MIN} characters).`)
      return
    }
    // Đánh giá lại theo giờ hiện tại: modal có thể đã mở lâu
    const makeup = evaluateMakeupProposals(makeupRows, teacherOffset, Date.now())
    if (!makeup.valid) {
      toast.warning(lang === 'vi'
        ? 'Vui lòng nhập ít nhất 1 lịch học bù hợp lệ (ngày + giờ) trong 7 ngày tới.'
        : 'Please enter at least 1 valid make-up slot (date + time) within the next 7 days.')
      return
    }
    setSubmittingCancelRequest(true)
    try {
      await submitTeacherClassCancellation(
        liveSelectedBooking.id,
        reason,
        lateTeacherCancellationPenaltyApplies(liveSelectedBooking, Date.now()),
        makeup.proposals,
      )
      toast.success(lang === 'vi'
        ? 'Đã gửi yêu cầu huỷ lớp. Giáo vụ sẽ duyệt và sắp xếp lại lịch.'
        : 'Cancellation request sent. The academic team will review it.')
      setShowCancelRequestModal(false)
      setCancelReason('')
      setMakeupRows(emptyMakeupRows())
    } catch (error) {
      console.error('Teacher class cancellation request failed:', error)
      toast.error(teacherCancellationErrorMessage(error, lang === 'vi' ? 'vi' : 'en'))
    } finally {
      setSubmittingCancelRequest(false)
    }
  }

  const withdrawCancelRequest = async () => {
    if (!liveSelectedBooking || withdrawingCancelRequest) return
    setWithdrawingCancelRequest(true)
    try {
      await withdrawTeacherClassCancellation(liveSelectedBooking.id)
      toast.success(lang === 'vi' ? 'Đã rút yêu cầu huỷ. Ca học vẫn giữ nguyên.' : 'Request withdrawn. The class stays scheduled.')
    } catch (error) {
      console.error('Teacher class cancellation withdraw failed:', error)
      toast.error(teacherCancellationErrorMessage(error, lang === 'vi' ? 'vi' : 'en'))
    } finally {
      setWithdrawingCancelRequest(false)
    }
  }

  const openBatchAttendancePicker = () => {
    setSelectedBooking(null)
    setSelectedBatchBookingIds([])
    setShowDetailModal(false)
    setShowBatchPickerModal(true)
  }

  const continueBatchAttendance = () => {
    if (selectedBatchBookingIds.length < 2) {
      toast.warning(lang === 'vi' ? 'Vui lòng chọn ít nhất 2 ca để điểm danh nhiều ca.' : 'Select at least 2 sessions for batch attendance.')
      return
    }

    const selected = selectedBatchBookingIds
      .map((id) => confirmedBookings.find((booking) => booking.id === id))
      .filter((booking): booking is BookingRequest => Boolean(booking))
      .sort((left, right) => (left.requestedStart || '').localeCompare(right.requestedStart || ''))
    const primary = selected[0]
    const valid = primary
      && selected.length === selectedBatchBookingIds.length
      && selected.length <= 4
      && selected.every((booking) => isSameAttendanceClass(booking, primary))
      && selected.slice(1).every((booking, index) => areConsecutiveBookings(selected[index], booking))

    if (!valid) {
      toast.warning(lang === 'vi'
        ? 'Chỉ chọn các ca chưa điểm danh, cùng lớp, cùng môn, cùng ngày và liền nhau.'
        : 'Choose only adjacent, unsubmitted sessions from the same class, subject and date.')
      return
    }

    const displayPrimary = localBookings.find((booking) => booking.id === primary.id) || primary
    setSelectedBooking(displayPrimary as TeacherBookingView)
    setAttendanceStatus('present')
    setBook('')
    setShowBatchPickerModal(false)
    setShowAttendanceModal(true)
  }

  // Handle Attendance status triggers (prefilling books/minutes)
  const handleAttendanceStatusSelect = (status: 'present' | 'with_permission' | 'without_permission') => {
    setAttendanceStatus(status)
    if (status !== 'present' && selectedBooking) {
      setSelectedBatchBookingIds([selectedBooking.id])
    }
    if (status === 'present') {
      if (selectedBooking) {
        const rawBooking = confirmedBookings.find((booking) => booking.id === selectedBooking.id) || selectedBooking
        setSelectedBatchBookingIds(defaultAttendanceBookingIds(rawBooking))
      }
      setBook('')
    } else if (status === 'with_permission') {
      setBook('Học viên vắng')
    } else if (status === 'without_permission') {
      setBook('Học viên vắng')
    }
  }

  // Handle image selections and background Firebase Storage upload
  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (images.length + files.length > 20) {
      toast.warning(L('Tối đa 20 hình ảnh minh chứng', 'Up to 20 evidence images'))
      return
    }

    if (!teacherId) return

    for (const file of files) {
      const localPreviewUrl = URL.createObjectURL(file)
      
      // Thêm ảnh vào state dạng đang tải lên (loading)
      setImages((prev) => [...prev, { url: localPreviewUrl, storageURL: '', uploading: true }])

      // Upload ngầm lên Firebase Storage
      uploadLessonImage(teacherId, file).then((downloadURL) => {
        setImages((prev) =>
          prev.map((item) =>
            item.url === localPreviewUrl ? { ...item, storageURL: downloadURL, uploading: false } : item
          )
        )
      }).catch((err) => {
        console.error(err)
        toast.error(uploadErrorMessage(err, lang === 'vi' ? 'vi' : 'en'))
        setImages((prev) => prev.filter((item) => item.url !== localPreviewUrl))
      })
    }
  }

  const removeImage = (idx: number) => {
    setImages((prev) => prev.filter((_, i) => i !== idx))
  }

  // Submit attendance from calendar booking slot
  const submitAttendance = async () => {
    if (!selectedBooking || !teacherId) return
    if (attendanceSubmissionInFlightRef.current) {
      toast.warning(lang === 'vi'
        ? 'Điểm danh trước đó vẫn đang được xác nhận. Vui lòng không gửi lại để tránh tạo buổi trùng.'
        : 'The previous attendance is still being confirmed. Do not submit again to avoid a duplicate lesson.')
      return
    }
    // Chặn gửi khi còn ảnh đang tải — trước đây ảnh đang tải bị âm thầm bỏ khỏi điểm danh
    if (images.some((i) => i.uploading)) {
      toast.warning(lang === 'vi'
        ? 'Ảnh đang được tải lên. Vui lòng chờ hoặc bấm X gỡ ảnh đang tải rồi gửi lại.'
        : 'Images are still uploading. Please wait or remove the uploading image, then submit again.')
      return
    }
    const isPresent = attendanceStatus === 'present'
    const isUnexcused = attendanceStatus === 'without_permission'
    const bookTitle = isPresent ? book.trim() : 'Học viên vắng'

    if (isPresent && !bookTitle) {
      toast.warning(L('Vui lòng nhập sách học/tài liệu buổi dạy', 'Please enter the book/material used in the lesson'))
      return
    }

    // Word count validation (< 20 words)
    if (isPresent) {
      const words = bookTitle.split(/\s+/).filter(Boolean).length
      if (words > 20) {
        toast.warning(L('Tên sách học không được vượt quá 20 từ!', 'The book name must not exceed 20 words!'))
        return
      }
      // Báo cáo chi tiết bắt buộc khi học viên có mặt
      const errKey = validateLessonReport(report)
      if (errKey) {
        toast.warning(t(errKey))
        return
      }
    }

    // Vắng có phép: dặn dò + bài tập tuỳ chọn, chỉ chặn khi vượt giới hạn
    if (attendanceStatus === 'with_permission') {
      const errKey = validateExcusedAbsenceNote(absence)
      if (errKey) {
        toast.warning(t(errKey))
        return
      }
    }

    // Vắng không phép vẫn được tính 25 phút -> bắt buộc dặn dò + bài tập + ảnh minh chứng
    if (isUnexcused) {
      const uploadedImages = images.filter((i) => i.storageURL).length
      const errKey = validateAbsenceReport(absence, uploadedImages)
      if (errKey) {
        toast.warning(t(errKey))
        return
      }
    }

    const primaryBooking = confirmedBookings.find((booking) => booking.id === selectedBooking.id) || selectedBooking
    const expectedSubjectId = primaryBooking.subjectId || ''
    if (!expectedSubjectId) {
      toast.error(lang === 'vi'
        ? 'Ca học thiếu thông tin môn học. Vui lòng báo giáo vụ kiểm tra lịch trước khi điểm danh.'
        : 'This session is missing its subject. Ask the academic team to check the schedule before submitting attendance.')
      return
    }
    const requestedBatchIds = attendanceStatus === 'present'
      ? Array.from(new Set(selectedBatchBookingIds.length > 0 ? selectedBatchBookingIds : [selectedBooking.id]))
      : [selectedBooking.id]
    const attendanceBookings = requestedBatchIds
      .map((bookingId) => confirmedBookings.find((booking) => booking.id === bookingId))
      .filter((booking): booking is BookingRequest => Boolean(booking))

    if (attendanceBookings.length !== requestedBatchIds.length) {
      toast.warning(lang === 'vi' ? 'Một hoặc nhiều ca vừa chọn không còn khả dụng. Vui lòng mở lại lịch và thử lại.' : 'One or more selected slots are no longer available. Reopen the schedule and try again.')
      return
    }

    const invalidDeadlineBooking = attendanceBookings.find((booking) => getAttendanceDeadline(booking, Date.now()).state === 'invalid')
    if (invalidDeadlineBooking) {
      toast.error(attendanceDeadlineMessage('invalid', lang === 'vi' ? 'vi' : 'en'))
      return
    }
    const tooEarlyBooking = attendanceBookings.find((booking) => getAttendanceDeadline(booking, Date.now()).state === 'too_early')
    if (tooEarlyBooking) {
      toast.warning(attendanceDeadlineMessage('too_early', lang === 'vi' ? 'vi' : 'en'))
      return
    }

    if (attendanceStatus === 'present' && attendanceBookings.length > 1) {
      if (attendanceBookings.length > 4) {
        toast.warning(lang === 'vi' ? 'Chỉ được gộp tối đa 4 ca trong một lần điểm danh.' : 'You can submit at most 4 sessions at once.')
        return
      }
      const pendingIds = new Set(pendingAttendanceBookings.map((booking) => booking.id))
      const sortedBatch = [...attendanceBookings].sort((left, right) => (left.requestedStart || '').localeCompare(right.requestedStart || ''))
      const sameClass = sortedBatch.every((booking) => isSameAttendanceClass(booking, primaryBooking))
      const consecutive = sortedBatch.slice(1).every((booking, index) => areConsecutiveBookings(sortedBatch[index], booking))
      if (!sameClass || !consecutive || !sortedBatch.every((booking) => pendingIds.has(booking.id))) {
        toast.warning(lang === 'vi'
          ? 'Chỉ được gộp các ca chưa điểm danh, cùng mã lớp, cùng môn, cùng ngày và liền nhau.'
          : 'Only adjacent, unsubmitted sessions from the same class code, subject and date can be grouped.')
        return
      }
    }

    const submissionAttempt = attendanceSubmissionAttemptRef.current + 1
    attendanceSubmissionAttemptRef.current = submissionAttempt
    attendanceSubmissionInFlightRef.current = true
    setAttendanceSubmissionDelayed(false)
    setSubmittingAttendance(true)
    const slowSubmissionTimer = window.setTimeout(() => {
      if (
        !attendanceSubmissionInFlightRef.current
        || attendanceSubmissionAttemptRef.current !== submissionAttempt
      ) return
      // Firestore cannot safely cancel a transaction that may already commit.
      // This path is backed by booking.lessonId inside the transaction, so a
      // retry cannot create a duplicate lesson: one transaction wins and all
      // others read the linked booking and fail closed.
      attendanceSubmissionInFlightRef.current = false
      setSubmittingAttendance(false)
      setAttendanceSubmissionDelayed(true)
      toast.warning(lang === 'vi'
        ? 'Hệ thống đang xác nhận điểm danh lâu hơn bình thường. Bạn có thể kiểm tra hoặc gửi lại an toàn; mỗi ca chỉ được ghi nhận một lần.'
        : 'Attendance confirmation is taking longer than usual. You can check or safely retry; each session can be recorded only once.')
    }, ATTENDANCE_SUBMISSION_SLOW_MS)
    try {
      const studentId = primaryBooking.studentId
      const combinedMinutes = attendanceBookings.reduce((sum, booking) => sum + Number(booking.requestedMinutes || 0), 0)
      const minutes = attendanceStatus === 'present'
        ? combinedMinutes
        : (attendanceStatus === 'without_permission' ? 25 : 0)
      // Học viên vắng -> mọi ca còn lại trong ngày cũng vắng, nhưng KHÔNG tính tiền lần nữa.
      const followUpBookings = isPresent ? [] : absenceFollowUpBookings

      await runTransaction(db, async (tx) => {
        const studentRef = doc(db, 'students', studentId)
        const teacherRef = doc(db, 'teachers', teacherId)
        const subjectRef = doc(db, 'subjects', getCatalogSubjectId(expectedSubjectId))
        const allAttendanceBookings = [...attendanceBookings, ...followUpBookings]
        const bookingRefs = allAttendanceBookings.map((booking) => doc(db, 'bookingRequests', booking.id))

        const [studentSnap, teacherSnap, subjectSnap, ...bookingSnaps] = await Promise.all([
          tx.get(studentRef),
          tx.get(teacherRef),
          tx.get(subjectRef),
          ...bookingRefs.map((bookingRef) => tx.get(bookingRef)),
        ])

        if (!studentSnap.exists()) throw new Error('STUDENT_NOT_FOUND')
        if (!teacherSnap.exists()) throw new Error('TEACHER_NOT_FOUND')
        const studentData = { id: studentSnap.id, ...studentSnap.data() } as Student
        const teacherData = teacherSnap.data()!
        bookingSnaps.forEach((bookingSnap, index) => {
          if (!bookingSnap.exists()) throw new Error('BOOKING_NOT_FOUND')
          const bookingData = bookingSnap.data()
          if (bookingData.status !== 'confirmed' || bookingData.lessonId) {
            throw new Error(index < attendanceBookings.length ? 'BOOKING_ALREADY_PROCESSED' : 'FOLLOW_UP_ALREADY_PROCESSED')
          }
          if (
            bookingData.studentId !== studentId
            || bookingData.teacherId !== teacherId
            || bookingData.requestedDate !== primaryBooking.requestedDate
          ) {
            throw new Error('BOOKING_CLASS_CHANGED')
          }
        })

        const freshAttendanceBookings = bookingSnaps
          .slice(0, attendanceBookings.length)
          .map((bookingSnap) => ({ id: bookingSnap.id, ...bookingSnap.data() } as BookingRequest))
        const freshFollowUpBookings = bookingSnaps
          .slice(attendanceBookings.length)
          .map((bookingSnap) => ({ id: bookingSnap.id, ...bookingSnap.data() } as BookingRequest))
        const freshPrimaryBooking = freshAttendanceBookings[0]
        const subjectId = freshPrimaryBooking?.subjectId || expectedSubjectId
        if (
          subjectId !== expectedSubjectId
          || !freshAttendanceBookings.every((booking) => (booking.subjectId || '') === subjectId)
        ) {
          throw new Error('BOOKING_CLASS_CHANGED')
        }

        // Re-check the deadline after the latest booking read. This protects a
        // modal that stayed open across the twelve-hour boundary and keeps the
        // write path consistent with the schedule list and button state.
        const freshDeadlineState = freshAttendanceBookings
          .map((booking) => getAttendanceDeadline(booking, Date.now()).state)
        if (freshDeadlineState.some((state) => state === 'invalid')) {
          throw new Error('ATTENDANCE_WINDOW_INVALID')
        }
        if (freshDeadlineState.some((state) => state === 'too_early')) {
          throw new Error('ATTENDANCE_WINDOW_TOO_EARLY')
        }

        // Chốt chặn tại giao dịch cuối: ca đã được đặt không có nghĩa là gia sư
        // được phép tiếp tục điểm danh một gói môn đã hết/bảo lưu. Kiểm tra đúng
        // quỹ của môn này, không dùng số dư tổng của các khóa khác.
        const subjectFund = resolveStudentSubjectFund(studentData, subjectId)
        if (!subjectFund && studentData.status !== 'reserved' && studentData.status !== 'expired') {
          // The slot still points at a package the student no longer owns.
          throw new Error('BOOKING_SUBJECT_NOT_IN_PACKAGE')
        }
        const chargedPoints = isPresent
          ? freshAttendanceBookings.reduce((sum, booking) => sum + getBookingPoints(booking), 0)
          : (isUnexcused ? getTeacherPointsPer25Minutes(teacherData) : 0)
        if (
          studentData.status === 'reserved'
          || studentData.status === 'expired'
          || !subjectFund
          || subjectFund.remainingMinutes <= 0
          || subjectFund.remainingMinutes < chargedPoints
        ) {
          throw new Error('STUDENT_EXPIRED')
        }

        // A Class Hunt compensation is authoritative only when it came back
        // from the confirmed booking rows read in this transaction. Never use
        // a browser-provided lesson marker as a payroll override.
        const classHuntCompensation = classHuntCompensationFromBookings(freshAttendanceBookings)

        // Load normal pricing from subject/student rates. Class Hunt uses its
        // immutable flat VND/minute snapshot instead, with no teacher level
        // multiplier.
        let pricePerMinute = 0
        let currency = 'VND'
        if (classHuntCompensation) {
          pricePerMinute = classHuntCompensation.ratePerMinute
          currency = classHuntCompensation.currency
        } else {
          const teacherCountry = teacherData?.country || 'VN'
          const activeSub = studentData.subjects?.find(s => s.subjectId === subjectId)
          if (activeSub) {
            const rate = getCountryRate(activeSub, teacherCountry)
            pricePerMinute = rate.price
            currency = rate.currency
          } else if (subjectSnap.exists()) {
            // Keep every Firestore read inside this transaction. An unrelated
            // getDoc here used to leave the submit button spinning on a stalled
            // network while the transaction itself could not settle.
            const rate = getCountryRate(subjectSnap.data() as Subject, teacherCountry)
            pricePerMinute = rate.price
            currency = rate.currency
          }
        }

        const mps = studentData.minutesPerSession || 50
        const currentRemainingMinutes = studentData.remainingMinutes ?? (studentData.remainingSessions * mps)

        // 1. Create one combined lesson for all selected attendance slots.
        //    Example: two 25-minute slots become one 50-minute report/payroll item.
        const lessonRef = doc(collection(db, 'lessons'))
        const lessonRefs = [lessonRef]
        for (const [attendanceIndex, attendanceBooking] of attendanceBookings.entries()) {
          if (attendanceIndex > 0) {
            tx.update(doc(db, 'bookingRequests', attendanceBooking.id), { lessonId: lessonRef.id })
            continue
          }
          tx.set(lessonRef, {
            studentId: studentData.id,
            studentCode: studentData.code,
            studentName: studentData.name,
            teacherId,
            teacherCode: teacherData.code,
            teacherName: teacherData.name,
            subjectId,
            subjectName: freshPrimaryBooking.subjectName || primaryBooking.subjectName || '',
            date: primaryBooking.requestedDate || getVietnamDateISO(),
            minutes: isPresent
              ? minutes
              : (isUnexcused && attendanceBooking.id === primaryBooking.id ? minutes : 0),
            // Ghép báo cáo có cấu trúc thành `comment` cho các màn hình cũ;
            // bản có cấu trúc (pages/report/rating) lưu kèm bên dưới.
            comment: isPresent
              ? composeLessonComment(report)
              : (isUnexcused ? composeAbsenceComment(absence) : composeExcusedAbsenceComment(absence)),
            homework: isPresent
              ? composeHomeworkText(report.homeworkItems)
              // Vắng (có phép hoặc không phép): bài tập gia sư giao cho buổi vắng.
              : composeAbsenceHomeworkText(absence),
            book: bookTitle,
            ...(isPresent
              ? lessonReportFields(report)
              : isUnexcused
                // Buổi vắng không phép: giữ pages/report/rating rỗng như trước,
                // chỉ bổ sung dặn dò + bài tập giao bù có cấu trúc.
                ? { pages: '', report: null, rating: null, ...absenceReportFields(absence) }
                // Vắng có phép: dặn dò + bài tập tuỳ chọn (rỗng nếu gia sư không nhập).
                : { pages: '', report: null, rating: null, ...excusedAbsenceFields(absence) }),
            imageURLs: images.map((i) => i.storageURL).filter(Boolean),
            attendanceStatus,
            pointsPer25Minutes: getTeacherPointsPer25Minutes(teacherData),
            status: 'pending',
            sessionsBeforeApproval: studentData.remainingSessions,
            sessionsAfterApproval: studentData.remainingSessions,
            minutesBeforeApproval: currentRemainingMinutes,
            minutesAfterApproval: currentRemainingMinutes,
            teacherLevel: classHuntCompensation ? 1 : (teacherData.level ?? 1),
            pricePerMinute,
            currency,
            ...(classHuntCompensation ? classHuntCompensationLegacyFields(classHuntCompensation) : {}),
            salary: 0,
            bookingRequestId: primaryBooking.id,
            ...(attendanceBookings.length > 1 ? { bookingRequestIds: attendanceBookings.map((booking) => booking.id) } : {}),
            createdAt: serverTimestamp(),
          })

          // 2. Link every lessonId directly to its booking request
          tx.update(doc(db, 'bookingRequests', attendanceBooking.id), {
            lessonId: lessonRef.id,
          })
        }

        const primaryLessonRef = lessonRefs[0]

        // 3. Các ca còn lại trong ngày: ghi vắng theo, 0 phút -> lương = 0
        //    => cả ngày chỉ tính tiền MỘT lần 25 phút, dù lớp 25/50/100 phút.
        for (const followUpBooking of freshFollowUpBookings) {
          const followUpCompensation = classHuntCompensationFromBookings([followUpBooking])
          const followUpLessonRef = doc(collection(db, 'lessons'))
          tx.set(followUpLessonRef, {
            studentId: studentData.id,
            studentCode: studentData.code,
            studentName: studentData.name,
            teacherId,
            teacherCode: teacherData.code,
            teacherName: teacherData.name,
            subjectId: followUpBooking.subjectId || '',
            subjectName: followUpBooking.subjectName || '',
            date: followUpBooking.requestedDate || getVietnamDateISO(),
            minutes: 0,
            comment: '',
            homework: '',
            homeworkItems: [],
            book: bookTitle,
            pages: '',
            report: null,
            rating: null,
            imageURLs: [],
            attendanceStatus,
            pointsPer25Minutes: getTeacherPointsPer25Minutes(teacherData),
            status: 'pending',
            sessionsBeforeApproval: studentData.remainingSessions,
            sessionsAfterApproval: studentData.remainingSessions,
            minutesBeforeApproval: currentRemainingMinutes,
            minutesAfterApproval: currentRemainingMinutes,
            teacherLevel: followUpCompensation ? 1 : (teacherData.level ?? 1),
            pricePerMinute,
            currency,
            ...(followUpCompensation ? classHuntCompensationLegacyFields(followUpCompensation) : {}),
            salary: 0,
            bookingRequestId: followUpBooking.id,
            // Dấu vết: buổi vắng "ăn theo" ca trước, huỷ ca trước thì huỷ luôn buổi này
            absenceFollowUpOf: primaryLessonRef.id,
            createdAt: serverTimestamp(),
          })
          tx.update(doc(db, 'bookingRequests', followUpBooking.id), {
            lessonId: followUpLessonRef.id,
          })
        }
      })

      if (attendanceSubmissionAttemptRef.current !== submissionAttempt) return

      toast.success(followUpBookings.length > 0
        ? L(`Đã ghi vắng cho ca này và ${followUpBookings.length} ca còn lại trong ngày — chỉ tính tiền 1 lần 25 phút.`, `Absence recorded for this slot and the ${followUpBookings.length} remaining slot(s) today – charged only once (25 minutes).`)
        : attendanceBookings.length > 1
          ? L(`Đã gửi một báo cáo điểm danh gộp ${minutes} phút cho ${attendanceBookings.length} ca.`, `One combined ${minutes}-minute attendance report sent for ${attendanceBookings.length} slots.`)
          : L('Gửi báo cáo điểm danh thành công!', 'Attendance report sent!'))
      setShowAttendanceModal(false)
      setShowDetailModal(false)
      setSelectedBooking(null)

      // Reset form
      setBook('')
      setReport(emptyLessonReport())
      setAbsence(emptyAbsenceReport())
      setImages([])
      setAttendanceStatus('present')
      setSelectedBatchBookingIds([])
    } catch (error) {
      console.error('Submit calendar attendance failed:', error)
      if (attendanceSubmissionAttemptRef.current !== submissionAttempt) return
      const errorCode = typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : ''
      const errorMessage = error instanceof Error ? error.message : ''
      const failureMessage = errorCode === 'permission-denied'
        ? (lang === 'vi' ? 'Tài khoản chưa được cấp quyền điểm danh từ Lịch dạy. Vui lòng báo admin mở quyền cho gia sư này.' : 'This account is not allowed to submit attendance from the teaching schedule. Ask an admin to enable access.')
        : errorMessage === 'BOOKING_ALREADY_PROCESSED'
          ? (lang === 'vi' ? 'Một ca vừa được điểm danh hoặc hủy. Vui lòng tải lại lịch rồi thử lại.' : 'A selected session was just submitted or cancelled. Reload the schedule and try again.')
          : errorMessage === 'STUDENT_NOT_FOUND'
            ? (lang === 'vi' ? 'Không tìm thấy hồ sơ học viên của ca này.' : 'The student profile for this session could not be found.')
              : errorMessage === 'BOOKING_NOT_FOUND'
              ? (lang === 'vi' ? 'Ca học không còn tồn tại. Vui lòng tải lại lịch.' : 'The booking no longer exists. Reload the schedule.')
                : errorMessage === 'BOOKING_CLASS_CHANGED'
                  ? (lang === 'vi' ? 'Thông tin ca học vừa thay đổi. Vui lòng tải lại lịch trước khi điểm danh.' : 'The class details just changed. Reload the schedule before submitting attendance.')
                : errorMessage === 'ATTENDANCE_WINDOW_TOO_EARLY'
                  ? attendanceDeadlineMessage('too_early', lang === 'vi' ? 'vi' : 'en')
                : errorMessage === 'ATTENDANCE_WINDOW_INVALID'
                  ? attendanceDeadlineMessage('invalid', lang === 'vi' ? 'vi' : 'en')
                : errorMessage === 'CLASS_HUNT_COMPENSATION_INVALID'
                  ? (lang === 'vi' ? 'Rate riêng của lớp chưa nhất quán. Chưa ghi nhận buổi; vui lòng liên hệ giáo vụ kiểm tra lớp.' : 'This class rate is inconsistent. No attendance was recorded; ask the academic team to check the class.')
                : errorMessage === 'BOOKING_SUBJECT_NOT_IN_PACKAGE'
                ? (lang === 'vi' ? 'Ca này đang gắn môn cũ không còn trong gói của học viên (học viên đã đổi gói). Vui lòng báo giáo vụ chuyển ca về đúng gói rồi điểm danh lại.' : 'This session still points to a package the student no longer has. Ask the academic team to move it to the current package, then submit attendance again.')
                : errorMessage === 'STUDENT_EXPIRED'
                ? (lang === 'vi' ? 'Học viên đã hết phút học hoặc đang bảo lưu nên không thể điểm danh.' : 'The student has no remaining minutes or is reserved, so attendance cannot be submitted.')
                : errorMessage === 'TEACHER_NOT_FOUND'
                  ? (lang === 'vi' ? 'Không tìm thấy hồ sơ gia sư. Vui lòng báo giáo vụ kiểm tra tài khoản.' : 'The teacher profile could not be found. Ask the academic team to check the account.')
                : t('attendance.submit_fail')
      toast.error(failureMessage)
    } finally {
      window.clearTimeout(slowSubmissionTimer)
      if (attendanceSubmissionAttemptRef.current !== submissionAttempt) return
      attendanceSubmissionInFlightRef.current = false
      setSubmittingAttendance(false)
      setAttendanceSubmissionDelayed(false)
    }
  }

  return (
    <div className="space-y-6 pt-2 lg:pt-6">
      <div className="rounded-3xl bg-gradient-to-r from-[#3BB8EB] to-[#2196F3] p-6 text-white shadow-lg shadow-sky-200/50 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full blur-2xl -mr-10 -mt-10" />
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between relative z-10">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/20">
              <CalendarClock className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black">{t('sched.title')}</h1>
              <p className="mt-1 text-sm text-sky-100">{t('sched.subtitle')}</p>
            </div>
          </div>
        </div>
      </div>

      {bookingLoadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-bold">{lang === 'vi' ? 'Chưa tải được lịch dạy' : 'Teaching schedule could not be loaded'}</p>
            <p className="mt-1 text-xs leading-5 text-rose-700">
              {lang === 'vi'
                ? 'Không xác định đây là lịch trống. Vui lòng thử lại trước khi điểm danh hoặc thao tác trên ca học.'
                : 'This does not mean your schedule is empty. Retry before submitting attendance or changing a class.'}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setBookingListenerRetry((current) => current + 1)}
            className="shrink-0 border-rose-300 text-rose-800 hover:bg-rose-100"
          >
            {lang === 'vi' ? 'Thử tải lại' : 'Retry'}
          </Button>
        </div>
      )}

      {/* Filter and navigation controls */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col items-start gap-2">
          <div className="relative">
            <select
              value={timeWindow}
              onChange={(e) => setTimeWindow(e.target.value)}
              className="h-10 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold outline-none focus:border-sky-400 min-w-[140px] appearance-none pr-8 cursor-pointer"
            >
              {TIME_WINDOWS.map((item) => (
                <option key={item.key} value={item.key}>
                  {t('sched.shift')}: {item.label}
                </option>
              ))}
            </select>
            <div className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 font-bold text-xs">▼</div>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openBatchAttendancePicker}
            disabled={pendingAttendanceBookings.length < 2}
            className="border-indigo-200 text-indigo-700 hover:bg-indigo-50"
            title={lang === 'vi' ? 'Chọn nhiều ca liền nhau để điểm danh cùng lúc' : 'Select adjacent sessions for batch attendance'}
          >
            <ListChecks className="h-4 w-4" />
            {lang === 'vi' ? 'Điểm danh nhiều ca' : 'Batch attendance'}
          </Button>
        </div>

        {/* Quick week controls */}
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setWeekStart(getMonday(addDays(weekStart, -7)))}>
            {t('sched.prev_week')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWeekStart(getMondayAtOffset(new Date(), teacherOffset))}>
            {t('sched.this_week')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWeekStart(getMonday(addDays(weekStart, 7)))}>
            {t('sched.next_week')}
          </Button>
        </div>
      </div>


      {/* Grid schedule table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm overflow-x-auto">
        {loading ? (
          <div className="py-20 text-center font-bold text-slate-500 text-sm">{t('sched.loading')}</div>
        ) : (
          <table className="w-full min-w-[750px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                <th className="p-2 text-center border-r border-slate-200 w-24">
                  <button
                    type="button"
                    onClick={() => setWeekStart(getMonday(addDays(weekStart, -7)))}
                    className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition"
                  >
                    <ChevronLeft className="h-4 w-4 mx-auto" />
                  </button>
                </th>
                {weekDates.map(({ day, date }) => (
                  <th key={day} className="p-3 text-center border-r border-slate-200 font-semibold text-slate-700 w-[12%] max-w-[12%] min-w-[90px]">
                    <div className="text-sm font-black text-slate-800">{formatShortHeaderDate(date)}</div>
                    <div className="text-xs text-slate-500 uppercase tracking-wider mt-0.5">{lang === 'en' ? DAY_LABELS_EN[day] : DAY_LABELS[day]}</div>
                  </th>
                ))}
                <th className="p-2 text-center w-12">
                  <button
                    type="button"
                    onClick={() => setWeekStart(getMonday(addDays(weekStart, 7)))}
                    className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 transition"
                  >
                    <ChevronRight className="h-4 w-4 mx-auto" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {scheduleRows.map(({ start, cells }) => (
                <tr key={start} className="hover:bg-slate-50/20 transition">
                  <td className="p-2 border-r border-slate-200 font-bold text-xs text-slate-500 text-center select-none bg-slate-50/50">
                    {start}
                  </td>
                  {cells.map(({ day, open, booking }) => (
                      <td key={day} className="p-1.5 border-r border-slate-200 align-middle text-center min-h-[52px]">
                        {booking ? (
                          <button
                            type="button"
                            onClick={() => handleCellClick(booking)}
                            className={`relative w-full py-1.5 px-0.5 rounded-xl text-center block transition shadow-sm ${
                              !isAwaitingAttendance(booking)
                                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/50'
                                : teacherCancellationStatusOf(booking) === 'pending'
                                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300'
                                  : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200/50'
                            }`}
                            title={teacherCancellationStatusOf(booking) === 'pending'
                              ? (lang === 'vi' ? 'Đã xin huỷ — chờ giáo vụ duyệt' : 'Cancellation requested — awaiting review')
                              : undefined}
                          >
                            <div className="font-extrabold text-[11px] truncate tracking-tight flex items-center justify-center gap-0.5">
                              {!isAwaitingAttendance(booking) && <CheckCircle2 className="w-3 h-3 text-emerald-500 flex-shrink-0" />}
                              <span>{booking.studentCode}</span>
                            </div>
                            {promoDiscountPercentOf(booking) !== undefined && (
                              <PromoSaleTag compact percent={promoDiscountPercentOf(booking)} className="absolute -right-1 -top-1.5" />
                            )}
                            <div className={`text-[9px] font-bold truncate leading-tight mt-0.5 max-w-full px-1 block ${
                              !isAwaitingAttendance(booking) ? 'text-emerald-700/80' : 'text-amber-800/80'
                            }`} title={booking.studentName}>
                              {booking.studentName}
                            </div>
                            {isAwaitingAttendance(booking) && teacherCancellationStatusOf(booking) === 'pending' && (
                              <div className="mx-auto mt-1 inline-flex max-w-full items-center gap-0.5 rounded-full bg-rose-600 px-1.5 py-px text-[8px] font-black uppercase tracking-wide text-white">
                                <CalendarX2 className="h-2.5 w-2.5 flex-shrink-0" />
                                <span className="truncate">{lang === 'vi' ? 'Chờ huỷ' : 'Cancel req.'}</span>
                              </div>
                            )}
                          </button>
                        ) : open ? (
                          <span className="inline-flex py-1 px-2.5 rounded-lg bg-sky-50 text-sky-700 font-extrabold text-[10px] uppercase tracking-wider select-none border border-sky-100">
                            OPEN
                          </span>
                        ) : (
                          <span className="text-slate-300 text-sm font-semibold select-none">-</span>
                        )}
                      </td>
                  ))}
                  <td className="p-2"></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Batch attendance picker */}
      {showBatchPickerModal && (
        <Modal
          open
          onClose={() => setShowBatchPickerModal(false)}
          title={lang === 'vi' ? 'Điểm danh nhiều ca' : 'Batch attendance'}
          size="lg"
          footer={
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-500">
                {lang === 'vi' ? `Đã chọn ${selectedBatchBookingIds.length}/4 ca` : `${selectedBatchBookingIds.length}/4 sessions selected`}
              </span>
              <div className="flex gap-3">
                <Button variant="ghost" onClick={() => setShowBatchPickerModal(false)}>{t('sched.cancel')}</Button>
                <Button variant="primary" onClick={continueBatchAttendance} disabled={selectedBatchBookingIds.length < 2}>
                  {lang === 'vi' ? 'Tiếp tục điểm danh' : 'Continue'}
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-3">
            <div className="rounded-xl border border-indigo-100 bg-indigo-50/60 p-3 text-sm leading-6 text-indigo-900">
              {lang === 'vi'
                ? 'Chọn các ca chưa điểm danh của cùng lớp, cùng môn, cùng ngày và liền nhau. Các ca được gộp thành một báo cáo theo tổng số phút.'
                : 'Select unsubmitted sessions from the same class, subject, date and adjacent time range. The selected slots are merged into one report using the total minutes.'}
            </div>
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
              {pendingAttendanceBookings.map((booking) => {
                const displayBooking = localBookings.find((item) => item.id === booking.id)
                const checked = selectedBatchBookingIds.includes(booking.id)
                const anchor = selectedBatchBookingIds[0]
                  ? confirmedBookings.find((item) => item.id === selectedBatchBookingIds[0])
                  : null
                const sameClass = !anchor || isSameAttendanceClass(anchor, booking)
                return (
                  <label
                    key={booking.id}
                    className={`flex items-center gap-3 rounded-xl border px-3 py-3 transition ${
                      checked ? 'border-indigo-400 bg-indigo-50 text-indigo-900' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-200'
                    } ${!sameClass ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!sameClass || (!checked && selectedBatchBookingIds.length >= 4)}
                      onChange={(event) => {
                        setSelectedBatchBookingIds((current) => {
                          if (event.target.checked) return current.includes(booking.id) ? current : [...current, booking.id]
                          return current.filter((id) => id !== booking.id)
                        })
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-50"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold">
                        {displayBooking?.displayDate || booking.requestedDate} · {displayBooking?.displayStart || booking.requestedStart} - {displayBooking?.displayEnd || booking.requestedEnd}
                      </span>
                      <span className="mt-0.5 block text-xs font-medium text-slate-500">
                        {booking.studentCode} · {booking.subjectName || (lang === 'vi' ? 'Chưa có môn' : 'No subject')} · {booking.requestedMinutes} {t('attendance.minutes')}
                      </span>
                    </span>
                  </label>
                )
              })}
              {pendingAttendanceBookings.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm font-semibold text-slate-500">
                  {lang === 'vi' ? 'Hiện không có ca đủ điều kiện để điểm danh.' : 'No eligible sessions are available for batch attendance.'}
                </div>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL 1: Lesson Detail Modal */}
      {showDetailModal && selectedBooking && (
        <Modal
          open
          onClose={() => {
            setShowDetailModal(false)
            setSelectedBooking(null)
          }}
          title={t('sched.info')}
          footer={
            <div className="flex w-full flex-wrap items-center justify-end gap-3">
              <Button
                variant="outline"
                onClick={() => {
                  const params = new URLSearchParams({
                    studentId: selectedBooking.studentId,
                    studentName: selectedBooking.studentName,
                  })
                  setShowDetailModal(false)
                  setSelectedBooking(null)
                  navigate(`/teacher/history?${params.toString()}`)
                }}
              >
                <History className="h-4 w-4" />
                {lang === 'vi' ? 'Xem lịch sử học' : 'View learning history'}
              </Button>
              {isAwaitingAttendance(selectedBooking) && (() => {
                const student = students[selectedBooking.studentId]
                if (student?.status === 'reserved') {
                  return (
                    <div className="text-xs text-rose-600 font-bold self-center bg-rose-50 border border-rose-100 rounded-lg px-3 py-1.5">
                      {lang === 'vi' ? 'Học viên đang bảo lưu' : 'Student is on leave'}
                    </div>
                  )
                }
                const attendanceDeadline = getAttendanceDeadline(selectedBooking, attendanceNow)
                const allowed = canSubmitAttendance(selectedBooking, attendanceNow)
                const isLate = attendanceDeadline.state === 'expired'
                return (
                  <div className="flex flex-col items-end gap-1.5">
                    <Button
                      variant="primary"
                      onClick={() => {
                        // Form mới tinh cho mỗi buổi — tránh nội dung buổi trước dính sang học viên khác
                        setBook('')
                        setReport(emptyLessonReport())
                        setAbsence(emptyAbsenceReport())
                        setImages([])
                        setAttendanceStatus('present')
                        const rawBooking = confirmedBookings.find((booking) => booking.id === selectedBooking.id) || selectedBooking
                        setSelectedBatchBookingIds(defaultAttendanceBookingIds(rawBooking))
                        setShowAttendanceModal(true)
                      }}
                      disabled={!allowed}
                      className="flex items-center gap-1.5"
                    >
                      <PenSquare className="w-4 h-4" />
                      {t('sched.attendance_btn')}
                    </Button>
                    {isLate && (
                      <span className="max-w-[260px] text-right text-[10px] font-bold leading-tight text-amber-700">
                        {attendanceDeadlineMessage('expired', lang === 'vi' ? 'vi' : 'en')}
                      </span>
                    )}
                    {!allowed && !isLate && (
                      <span className="max-w-[240px] text-right text-[10px] font-bold leading-tight text-amber-700">
                        {attendanceDeadline.state === 'too_early'
                          ? attendanceDeadlineMessage('too_early', lang === 'vi' ? 'vi' : 'en')
                          : attendanceDeadlineMessage('invalid', lang === 'vi' ? 'vi' : 'en')}
                      </span>
                    )}
                  </div>
                )
              })()}
              <Button variant="ghost" onClick={() => {
                setShowDetailModal(false)
                setSelectedBooking(null)
              }}>
                {t('sched.close')}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-sky-100 bg-sky-50/50 p-4 space-y-2">
              <p className="text-xs font-semibold uppercase text-sky-700">{t('sched.class_slot')}</p>
              <p className="text-sm font-bold text-slate-800">
                {lang === 'vi' ? 'Thứ ' : ''}
                {lang === 'vi'
                  ? (selectedBooking.displayDay === 'sun' ? 'Nhật' : selectedBooking.displayDay === 'mon' ? '2' : selectedBooking.displayDay === 'tue' ? '3' : selectedBooking.displayDay === 'wed' ? '4' : selectedBooking.displayDay === 'thu' ? '5' : selectedBooking.displayDay === 'fri' ? '6' : '7')
                  : (selectedBooking.displayDay === 'sun' ? 'Sunday' : selectedBooking.displayDay === 'mon' ? 'Monday' : selectedBooking.displayDay === 'tue' ? 'Tuesday' : selectedBooking.displayDay === 'wed' ? 'Wednesday' : selectedBooking.displayDay === 'thu' ? 'Thursday' : selectedBooking.displayDay === 'fri' ? 'Friday' : 'Saturday')
                }
                {` (${selectedBooking.displayDate})`} · {lang === 'vi' ? 'Từ' : 'From'} {selectedBooking.displayStart} {lang === 'vi' ? 'đến' : 'to'} {selectedBooking.displayEnd} ({selectedBooking.requestedMinutes} {lang === 'vi' ? 'phút' : 'min'})
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <p className="text-xs font-semibold uppercase text-slate-400">
                {t('sched.student_subject')}
              </p>
              <div>
                <h3 className="font-bold text-slate-900 text-base">{selectedBooking.studentName}</h3>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono">{selectedBooking.studentCode}</span>
                  {promoDiscountPercentOf(selectedBooking) !== undefined && <PromoSaleTag percent={promoDiscountPercentOf(selectedBooking)} />}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs mt-2 border-t border-slate-100 pt-3">
                <div>
                  <span className="text-slate-500 font-semibold">{t('sched.subject')} </span>
                  <span className="text-slate-800 font-bold">{selectedBooking.subjectName || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500 font-semibold">{t('sched.attendance')} </span>
                  <span className={`px-2 py-0.5 rounded-full font-bold ${
                    !isAwaitingAttendance(selectedBooking) ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'
                  }`}>
                    {!isAwaitingAttendance(selectedBooking) ? t('sched.completed') : t('sched.not_checked')}
                  </span>
                </div>
              </div>
              <SubjectTeacherNote note={selectedSubjectNotes[selectedBooking.subjectId || '']} lang={lang} />

              {/* Classroom URL & Curriculum Link display */}
              {(() => {
                const student = students[selectedBooking.studentId]
                const pilotConfigured = Boolean(student && pilotClassroomConfigured(selectedBooking, student))
                const pilotWindow = pilotConfigured ? onlineClassroomJoinWindow(selectedBooking, attendanceNow) : null
                const roomLink = classroomLinkForBooking(selectedBooking, teacher, student, attendanceNow)
                const subjectPkg = student?.subjects?.find(s => s.subjectId === selectedBooking.subjectId)
                const curriculumLink = subjectPkg?.curriculumLink

                return (
                  <>
                    {roomLink && (
                      <div className="mt-2 pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <span className="text-xs text-slate-500 font-semibold block">{t('sched.online_class')}</span>
                          <p className="text-[11px] text-slate-400 truncate">{roomLink}</p>
                        </div>
                        <a
                          href={roomLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => handleJoinClassClick(selectedBooking.id)}
                          className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                        >
                          {roomLink.startsWith('/lop-hoc/') ? L('Vào lớp 123English', 'Enter 123English classroom') : t('sched.open_class')}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                    {roomLink && <ClassroomEntryNote booking={liveSelectedBooking || selectedBooking} lang={lang} />}
                    {pilotWindow && !pilotWindow.isOpen && (
                      <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold leading-5 text-amber-800">
                        {classroomWindowMessage(pilotWindow, attendanceNow, lang)}
                      </p>
                    )}
                    {curriculumLink && (
                      <div className="mt-2 pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <span className="text-xs text-slate-500 font-semibold block">{t('sched.curriculum')}</span>
                          <p className="text-[11px] text-slate-400 truncate">{curriculumLink}</p>
                        </div>
                        <a
                          href={curriculumLink.startsWith('http') ? curriculumLink : `https://${curriculumLink}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                        >
                          {t('sched.view_curriculum')}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                    {subjectPkg?.supplementaryCurriculumLink && (
                      <div className="mt-2 pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <span className="text-xs text-slate-500 font-semibold block">{L('Giáo trình bổ trợ', 'Supplementary materials')}</span>
                          <p className="text-[11px] text-slate-400 truncate">{subjectPkg.supplementaryCurriculumLink}</p>
                        </div>
                        <a
                          href={subjectPkg.supplementaryCurriculumLink.startsWith('http') ? subjectPkg.supplementaryCurriculumLink : `https://${subjectPkg.supplementaryCurriculumLink}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                        >
                          {L('Mở GT bổ trợ', 'Open supplementary materials')}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                    {additionalCurriculumLinksOf(subjectPkg).map((link) => (
                      <div key={link.url} className="mt-2 pt-3 border-t border-slate-100 flex items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <span className="text-xs text-slate-500 font-semibold block">{link.label}</span>
                          <p className="text-[11px] text-slate-400 truncate">{link.url}</p>
                        </div>
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                        >
                          {L('Mở giáo trình', 'Open course materials')}
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    ))}
                    {subjectPkg?.studentRequests && subjectPkg.studentRequests.length > 0 && (
                      <div className="mt-2 pt-3 border-t border-slate-100">
                        <span className="text-xs text-rose-500 font-bold block mb-1">{L('📢 Yêu cầu từ học viên:', '📢 Student’s request:')}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {subjectPkg.studentRequests.map((req, idx) => (
                            <span key={idx} className="bg-rose-50 border border-rose-200 text-rose-700 text-xs px-2.5 py-1 rounded-lg font-bold">
                              {req}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {subjectPkg?.timetableNote && (
                      <div className="mt-2 pt-3 border-t border-slate-100">
                        <span className="text-xs text-slate-500 font-semibold block">{t('sched.timetable_note')}</span>
                        <p className="text-xs text-slate-700 font-semibold mt-1 bg-amber-50/70 border border-amber-200/50 p-2.5 rounded-xl whitespace-pre-wrap">
                          {subjectPkg.timetableNote}
                        </p>
                      </div>
                    )}
                  </>
                )
              })()}
            </div>

            {/* Xin huỷ lớp — gia sư bận xin nghỉ, giáo vụ duyệt */}
            {liveSelectedBooking && isAwaitingAttendance(liveSelectedBooking) && (() => {
              const cancellationStatus = teacherCancellationStatusOf(liveSelectedBooking)
              const adminNote = liveSelectedBooking.teacherCancellationAdminNote?.trim()
              if (cancellationStatus === 'pending') {
                return (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white">
                        <CalendarX2 className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-rose-900">
                          {lang === 'vi' ? 'Đã gửi yêu cầu huỷ lớp — chờ giáo vụ duyệt' : 'Cancellation requested — awaiting review'}
                        </p>
                        {liveSelectedBooking.teacherCancellationReason && (
                          <p className="mt-1 break-words text-xs font-semibold text-rose-800">
                            {lang === 'vi' ? 'Lý do: ' : 'Reason: '}{liveSelectedBooking.teacherCancellationReason}
                          </p>
                        )}
                        {(() => {
                          const proposals = teacherCancellationMakeupProposalsOf(liveSelectedBooking)
                          if (proposals.length === 0) return null
                          return (
                            <div className="mt-2 rounded-lg border border-rose-100 bg-white/70 px-3 py-2">
                              <p className="text-[11px] font-bold uppercase tracking-wide text-rose-700">
                                {lang === 'vi' ? 'Lịch học bù đã đề xuất' : 'Proposed make-up slots'}
                              </p>
                              <ul className="mt-1 space-y-0.5">
                                {proposals.map((proposal, index) => {
                                  const local = convertVnDateTimeToTeacher(proposal.date, proposal.time, teacherOffset)
                                  return (
                                    <li key={`${proposal.date}-${proposal.time}`} className="text-xs font-semibold text-slate-700">
                                      {lang === 'vi' ? `Lịch ${index + 1}: ` : `Slot ${index + 1}: `}
                                      {formatMakeupProposal(local.dateISO, local.timeStr, lang === 'vi' ? 'vi' : 'en')}
                                    </li>
                                  )
                                })}
                              </ul>
                            </div>
                          )
                        })()}
                        <p className="mt-1.5 text-[11px] leading-5 text-rose-700">
                          {lang === 'vi'
                            ? 'Ca vẫn nằm trong lịch cho tới khi được duyệt. Nếu vẫn dạy được, hãy rút yêu cầu.'
                            : 'The class stays on your schedule until approved. If you can still teach, withdraw the request.'}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        disabled={withdrawingCancelRequest}
                        onClick={withdrawCancelRequest}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-sm font-semibold text-rose-700 transition hover:bg-rose-100 hover:text-rose-800 focus:outline-none focus:ring-2 focus:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Undo2 className={`h-4 w-4 ${withdrawingCancelRequest ? 'animate-spin' : ''}`} />
                        {withdrawingCancelRequest
                          ? (lang === 'vi' ? 'Đang rút...' : 'Withdrawing...')
                          : (lang === 'vi' ? 'Rút yêu cầu huỷ' : 'Withdraw request')}
                      </button>
                    </div>
                  </div>
                )
              }
              const canRequest = canRequestTeacherClassCancellation(liveSelectedBooking, attendanceNow)
              if (!canRequest && cancellationStatus !== 'rejected') return null
              return (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  {cancellationStatus === 'rejected' && (
                    <div className={`${canRequest ? 'mb-3 ' : ''}rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900`}>
                      <p className="font-bold">
                        {lang === 'vi' ? 'Giáo vụ đã từ chối yêu cầu huỷ — ca vẫn diễn ra.' : 'Your cancellation request was declined — the class goes ahead.'}
                      </p>
                      {adminNote && <p className="mt-0.5 break-words font-semibold">{lang === 'vi' ? 'Ghi chú: ' : 'Note: '}{adminNote}</p>}
                    </div>
                  )}
                  {canRequest && (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-800">
                          {lang === 'vi' ? 'Bận, không dạy được ca này?' : 'Unable to teach this class?'}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {lang === 'vi'
                            ? 'Gửi yêu cầu huỷ để giáo vụ duyệt và sắp xếp lại cho học viên.'
                            : 'Send a cancellation request so the academic team can rearrange the class.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={openCancelRequestModal}
                        className="inline-flex min-h-[44px] flex-shrink-0 items-center justify-center gap-2 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2.5 text-sm font-bold text-rose-700 transition hover:border-rose-400 hover:bg-rose-100 hover:text-rose-800 focus:outline-none focus:ring-2 focus:ring-rose-300"
                      >
                        <CalendarX2 className="h-4 w-4" />
                        {lang === 'vi' ? 'Yêu cầu huỷ lớp' : 'Request cancellation'}
                      </button>
                    </div>
                  )}
                </div>
              )
            })()}
          </div>
        </Modal>
      )}

      {/* Xin huỷ lớp: nhập lý do */}
      {showCancelRequestModal && liveSelectedBooking && (
        <Modal
          open
          onClose={() => {
            if (!submittingCancelRequest) setShowCancelRequestModal(false)
          }}
          title={lang === 'vi' ? 'Yêu cầu huỷ lớp' : 'Request class cancellation'}
          footer={
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">
              <Button
                variant="ghost"
                onClick={() => setShowCancelRequestModal(false)}
                disabled={submittingCancelRequest}
              >
                {lang === 'vi' ? 'Quay lại' : 'Back'}
              </Button>
              <Button
                variant="danger"
                loading={submittingCancelRequest}
                disabled={cancelReason.trim().length < TEACHER_CANCELLATION_REASON_MIN || !makeupEvaluation.valid}
                onClick={submitCancelRequest}
              >
                <CalendarX2 className="h-4 w-4" />
                {lateCancellationPenalty
                  ? (lang === 'vi' ? 'Chấp nhận bị trừ 50k' : 'Accept 50,000 VND deduction')
                  : (lang === 'vi' ? 'Gửi yêu cầu huỷ' : 'Send request')}
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl border border-rose-100 bg-rose-50/60 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-600">{lang === 'vi' ? 'Ca xin huỷ' : 'Class'}</p>
              <p className="mt-1 text-sm font-bold text-slate-900">
                {liveSelectedBooking.displayDate} · {liveSelectedBooking.displayStart} - {liveSelectedBooking.displayEnd}
                <span className="ml-1 font-semibold text-slate-500">({liveSelectedBooking.requestedMinutes} {lang === 'vi' ? 'phút' : 'min'})</span>
              </p>
              <p className="mt-0.5 text-xs font-semibold text-slate-600">
                {liveSelectedBooking.studentName} · {liveSelectedBooking.studentCode}
                {liveSelectedBooking.subjectName ? ` · ${liveSelectedBooking.subjectName}` : ''}
              </p>
            </div>

            <div>
              <p className="mb-2 text-xs font-bold text-slate-700">{lang === 'vi' ? 'Chọn nhanh lý do' : 'Quick reasons'}</p>
              <div className="flex flex-wrap gap-2">
                {CANCELLATION_REASON_PRESETS.map((preset) => {
                  const label = lang === 'vi' ? preset.vi : preset.en
                  const active = cancelReason.trim() === label
                  return (
                    <button
                      key={preset.vi}
                      type="button"
                      onClick={() => setCancelReason(label)}
                      className={`min-h-[36px] rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                        active
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-rose-300 hover:text-rose-700'
                      }`}
                    >
                      {label}
                    </button>
                  )
                })}
              </div>
            </div>

            <label className="block">
              <span className="mb-1.5 block text-xs font-bold text-slate-700">
                {lang === 'vi' ? 'Lý do xin huỷ' : 'Reason'} <span className="text-rose-600">*</span>
              </span>
              <textarea
                value={cancelReason}
                onChange={(event) => setCancelReason(event.target.value.slice(0, TEACHER_CANCELLATION_REASON_MAX))}
                rows={3}
                maxLength={TEACHER_CANCELLATION_REASON_MAX}
                placeholder={lang === 'vi' ? 'Ví dụ: Hôm đó em bận việc gia đình, xin nghỉ ca này.' : 'e.g. I have a family matter that day and cannot teach.'}
                className="w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-rose-400 focus:ring-4 focus:ring-rose-100"
              />
              <span className="mt-1 block text-right text-[11px] font-semibold text-slate-400">
                {cancelReason.length}/{TEACHER_CANCELLATION_REASON_MAX}
              </span>
            </label>

            <MakeupProposalFields
              rows={makeupRows}
              issues={makeupEvaluation.issues}
              onChange={setMakeupRows}
              minDate={makeupDateRange.min}
              maxDate={makeupDateRange.max}
              teacherOffset={teacherOffset}
              lang={lang === 'vi' ? 'vi' : 'en'}
              disabled={submittingCancelRequest}
            />

            <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-600">
              {lang === 'vi'
                ? 'Yêu cầu được gửi tới giáo vụ. Ca vẫn nằm trong lịch và bạn vẫn phải dạy nếu yêu cầu chưa được duyệt.'
                : 'The request goes to the academic team. The class stays on your schedule until it is approved.'}
            </p>
            {lateCancellationPenalty && (
              <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-3 text-xs leading-5 text-rose-800">
                <p className="font-black">{lang === 'vi' ? 'Huỷ muộn dưới 1 giờ: khấu trừ 50.000đ' : 'Late cancellation under one hour: 50,000 VND deduction'}</p>
                <p className="mt-1 font-semibold">
                  {lang === 'vi'
                    ? 'Khoản này sẽ tự động vào bảng lương nếu Giáo vụ duyệt huỷ lớp. Không trừ nếu yêu cầu bị từ chối hoặc được rút.'
                    : 'This is added to payroll only if the academic team approves the cancellation. Rejected or withdrawn requests are not deducted.'}
                </p>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* MODAL 2: Quick Attendance Modal */}
      {showAttendanceModal && selectedBooking && (
        <Modal
          open
          onClose={() => setShowAttendanceModal(false)}
          title={`${t('sched.attendance_for')} ${selectedBooking.studentName}`}
          size="lg"
          footer={
            <div className="flex gap-3 justify-end">
              <Button variant="ghost" onClick={() => setShowAttendanceModal(false)}>{t('sched.cancel')}</Button>
              <Button
                variant="primary"
                loading={submittingAttendance}
                onClick={submitAttendance}
              >
                {attendanceSubmissionDelayed
                  ? (lang === 'vi' ? 'Kiểm tra / gửi lại an toàn' : 'Check / safely retry')
                  : t('attendance.submit')}
              </Button>
            </div>
          }
        >
          <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
            {getAttendanceDeadline(selectedBooking, attendanceNow).state === 'expired' && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-bold">{lang === 'vi' ? 'Đang điểm danh muộn' : 'Late attendance report'}</p>
                <p className="mt-1 text-xs leading-5">
                  {attendanceDeadlineMessage('expired', lang === 'vi' ? 'vi' : 'en')}
                </p>
              </div>
            )}
            {attendanceSubmissionDelayed && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                <p className="font-bold">{L('Điểm danh vẫn đang được xác nhận', 'Attendance is still being confirmed')}</p>
                <p className="mt-1 text-xs leading-5">{L('Bạn có thể kiểm tra hoặc gửi lại an toàn. Hệ thống khóa theo từng ca học nên chỉ một báo cáo được tạo; nếu ca đã được ghi từ lần trước, lịch sẽ yêu cầu tải lại thay vì tạo trùng.', 'You can check or resend safely. Each slot is locked so only one report is created; if it was already recorded, the schedule will ask you to reload instead of creating a duplicate.')}</p>
              </div>
            )}
            {/* Student Code and Class Details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-xl border border-slate-100 bg-slate-50 p-4">
              <div>
                <span className="text-xs text-slate-500 font-semibold block">{lang === 'vi' ? 'Mã học viên:' : 'Student Code:'}</span>
                <span className="text-sm font-bold text-slate-800 font-mono">{selectedBooking.studentCode}</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">{t('attendance.subject')}:</span>
                <span className="text-sm font-bold text-slate-800">{selectedBooking.subjectName}</span>
              </div>
              <div>
                <span className="text-xs text-slate-500 font-semibold block">{t('sched.duration')}</span>
                <span className="text-sm font-bold text-slate-800">
                  {attendanceStatus === 'present' && selectedAttendanceMinutes > 0
                    ? selectedAttendanceMinutes
                    : selectedBooking.requestedMinutes} {t('attendance.minutes')}
                </span>
              </div>
            </div>
            <SubjectTeacherNote note={selectedSubjectNotes[selectedBooking.subjectId || '']} lang={lang} />

            {attendanceStatus === 'present' && batchBookingCandidates.length > 1 && (
              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-indigo-900">
                      {lang === 'vi' ? 'Điểm danh nhiều buổi cùng lúc' : 'Submit multiple sessions together'}
                    </p>
                    <p className="mt-1 text-xs leading-5 text-indigo-700">
                      {lang === 'vi'
                        ? `Các ca đã chọn sẽ được gộp thành một buổi điểm danh tổng ${selectedAttendanceMinutes} phút.`
                        : `Selected slots will be merged into one ${selectedAttendanceMinutes}-minute attendance report.`}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-white px-2 py-1 text-[11px] font-bold text-indigo-700 ring-1 ring-indigo-200">
                    {selectedBatchBookingIds.length || 1}/4
                  </span>
                </div>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {batchBookingCandidates.map((candidate) => {
                    const displayBooking = localBookings.find((booking) => booking.id === candidate.id)
                    const checked = selectedBatchBookingIds.includes(candidate.id)
                    const isCurrent = candidate.id === selectedBooking.id
                    return (
                      <label key={candidate.id} className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-sm font-semibold ${checked ? 'border-indigo-400 bg-white text-indigo-900' : 'border-indigo-100 bg-white/70 text-slate-600'}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isCurrent}
                          onChange={(event) => {
                            setSelectedBatchBookingIds((current) => {
                              if (event.target.checked) {
                                if (current.length >= 4) return current
                                return current.includes(candidate.id) ? current : [...current, candidate.id]
                              }
                              return current.filter((id) => id !== candidate.id)
                            })
                          }}
                          className="h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 disabled:opacity-60"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block">{displayBooking?.displayStart || candidate.requestedStart} – {displayBooking?.displayEnd || candidate.requestedEnd}</span>
                          <span className="text-[11px] font-medium text-slate-500">{candidate.requestedMinutes} {t('attendance.minutes')}{isCurrent ? (lang === 'vi' ? ' · đang chọn' : ' · current') : ''}</span>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Links and materials display inside Attendance Modal */}
            {(() => {
              const student = students[selectedBooking.studentId]
              const pilotConfigured = Boolean(student && pilotClassroomConfigured(selectedBooking, student))
              const pilotWindow = pilotConfigured ? onlineClassroomJoinWindow(selectedBooking, attendanceNow) : null
              const roomLink = classroomLinkForBooking(selectedBooking, teacher, student, attendanceNow)
              const subjectPkg = student?.subjects?.find(s => s.subjectId === selectedBooking.subjectId)
              const curriculumLink = subjectPkg?.curriculumLink

              return (
                <div className="space-y-3 border border-slate-150 rounded-xl p-4 bg-white shadow-sm">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">{L('Tài liệu & Lớp học / Links & Materials', 'Links & Materials')}</p>
                  {roomLink && (
                    <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-0">
                      <div className="min-w-0 flex-1">
                        <span className="text-xs text-slate-500 font-semibold block">{t('sched.online_class')}</span>
                        <p className="text-[11px] text-slate-400 truncate">{roomLink}</p>
                      </div>
                      <a
                        href={roomLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleJoinClassClick(selectedBooking.id)}
                        className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                      >
                        {roomLink.startsWith('/lop-hoc/') ? L('Vào lớp 123English', 'Enter 123English classroom') : t('sched.open_class')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                  {roomLink && <ClassroomEntryNote booking={liveSelectedBooking || selectedBooking} lang={lang} />}
                  {pilotWindow && !pilotWindow.isOpen && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-bold leading-5 text-amber-800">
                      {classroomWindowMessage(pilotWindow, attendanceNow, lang)}
                    </p>
                  )}
                  {curriculumLink && (
                    <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-0">
                      <div className="min-w-0 flex-1">
                        <span className="text-xs text-slate-500 font-semibold block">{t('sched.curriculum')}</span>
                        <p className="text-[11px] text-slate-400 truncate">{curriculumLink}</p>
                      </div>
                      <a
                        href={curriculumLink.startsWith('http') ? curriculumLink : `https://${curriculumLink}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                      >
                        {t('sched.view_curriculum')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                  {subjectPkg?.supplementaryCurriculumLink && (
                    <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-0">
                      <div className="min-w-0 flex-1">
                        <span className="text-xs text-slate-500 font-semibold block">{L('Giáo trình bổ trợ', 'Supplementary materials')}</span>
                        <p className="text-[11px] text-slate-400 truncate">{subjectPkg.supplementaryCurriculumLink}</p>
                      </div>
                      <a
                        href={subjectPkg.supplementaryCurriculumLink.startsWith('http') ? subjectPkg.supplementaryCurriculumLink : `https://${subjectPkg.supplementaryCurriculumLink}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                      >
                        {L('Mở GT bổ trợ', 'Open supplementary materials')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}
                  {additionalCurriculumLinksOf(subjectPkg).map((link) => (
                    <div key={link.url} className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 last:border-0">
                      <div className="min-w-0 flex-1">
                        <span className="text-xs text-slate-500 font-semibold block">{link.label}</span>
                        <p className="text-[11px] text-slate-400 truncate">{link.url}</p>
                      </div>
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold rounded-lg transition flex items-center gap-1.5 flex-shrink-0"
                      >
                        {L('Mở giáo trình', 'Open course materials')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  ))}
                  {subjectPkg?.studentRequests && subjectPkg.studentRequests.length > 0 && (
                    <div className="py-2 border-t border-slate-100 last:border-0">
                      <span className="text-xs text-rose-500 font-bold block mb-1">{L('📢 Yêu cầu từ học viên:', '📢 Student’s request:')}</span>
                      <div className="flex flex-wrap gap-1.5">
                        {subjectPkg.studentRequests.map((req, idx) => (
                          <span key={idx} className="bg-rose-50 border border-rose-200 text-rose-700 text-xs px-2.5 py-1 rounded-lg font-bold">
                            {req}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {subjectPkg?.timetableNote && (
                    <div className="pt-2 border-t border-slate-100 last:border-0">
                      <span className="text-xs text-slate-500 font-semibold block">{t('sched.timetable_note')}</span>
                      <p className="text-xs text-slate-700 font-semibold mt-1 bg-amber-50/70 border border-amber-200/50 p-2.5 rounded-xl whitespace-pre-wrap">
                        {subjectPkg.timetableNote}
                      </p>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* Attendance Status Selector */}
            <div className="space-y-1.5">
              <label className="block text-sm font-bold text-slate-700">{t('sched.status_label')}</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { key: 'present', label: t('sched.status_present') },
                  { key: 'with_permission', label: t('sched.status_excused') },
                  { key: 'without_permission', label: t('sched.status_unexcused') }
                ].map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleAttendanceStatusSelect(item.key as any)}
                    className={`py-2 px-1 text-center rounded-xl text-xs font-bold border transition ${
                      attendanceStatus === item.key
                        ? 'bg-indigo-50 border-indigo-500 text-indigo-700'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Các ca còn lại trong ngày sẽ bị ghi vắng theo — báo trước để gia sư không bị bất ngờ */}
            {absenceFollowUpBookings.length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600" />
                <div className="text-xs leading-relaxed text-amber-800">
                  <p className="font-bold">
                    {lang === 'vi'
                      ? `${absenceFollowUpBookings.length} ca còn lại trong ngày của học viên cũng sẽ được ghi vắng:`
                      : `The student's ${absenceFollowUpBookings.length} remaining slot(s) today will be marked absent too:`}
                  </p>
                  <ul className="mt-1 space-y-0.5 font-semibold">
                    {absenceFollowUpBookings.map((booking) => (
                      <li key={booking.id}>
                        · {(localBookings.find((item) => item.id === booking.id)?.displayStart || booking.requestedStart)}–{(localBookings.find((item) => item.id === booking.id)?.displayEnd || booking.requestedEnd)} ({booking.requestedMinutes} {lang === 'vi' ? 'phút' : 'min'})
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1 font-semibold text-amber-700">
                    {attendanceStatus === 'without_permission'
                      ? (lang === 'vi'
                        ? 'Vắng không phép: chỉ tính lương 1 lần 25 phút — các ca sau ghi 0 phút nên không cộng thêm lương.'
                        : 'Unexcused absence: pay only the first 25 minutes — later slots are logged as 0 minutes.')
                      : (lang === 'vi'
                        ? 'Vắng có phép: các ca sau được ghi vắng theo và không tính lương.'
                        : 'Excused absence: later slots are marked absent too and no minutes are paid.')}
                  </p>
                </div>
              </div>
            )}

            {/* Book/Materials input */}
            <div className="space-y-1.5">
              <label className="block text-sm font-bold text-slate-700">{t('sched.book_label')}</label>
              <input
                type="text"
                value={book}
                onChange={(e) => setBook(e.target.value)}
                placeholder={t('sched.book_ph')}
                disabled={attendanceStatus !== 'present'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            {/* Structured lesson report (only when student is present) */}
            {attendanceStatus === 'present' && (
              <LessonReportForm value={report} onChange={setReport} />
            )}

            {/* Vắng có phép: dặn dò + bài tập không bắt buộc */}
            {attendanceStatus === 'with_permission' && (
              <ExcusedAbsenceNoteForm value={absence} onChange={setAbsence} />
            )}

            {/* Vắng không phép: bắt buộc dặn dò + bài tập + ảnh minh chứng */}
            {attendanceStatus === 'without_permission' && (
              <AbsenceReportForm
                value={absence}
                onChange={setAbsence}
                imageCount={images.filter((i) => i.storageURL).length}
              />
            )}

            {/* Evidence image uploads */}
            <div className="space-y-1.5">
              <label className="block text-sm font-bold text-slate-700">
                {t('sched.proof_images')}
                {attendanceStatus === 'without_permission' && <span className="ml-1 text-rose-500">*</span>}
              </label>
              <div className="grid grid-cols-5 gap-2">
                {images.map((img, idx) => (
                  <div key={idx} className="relative aspect-square border border-slate-200 rounded-lg overflow-hidden">
                    <img src={img.url} alt="upload" className="w-full h-full object-cover" />
                    {img.uploading && (
                      <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                    {/* Cho phép gỡ ảnh cả khi đang tải — nếu upload bị kẹt, gia sư vẫn tự gỡ để gửi điểm danh */}
                    <button
                      type="button"
                      onClick={() => removeImage(idx)}
                      className="absolute top-1 right-1 bg-black/60 hover:bg-black/80 text-white rounded-full p-0.5"
                      aria-label={`Remove image ${idx + 1}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {images.length < 20 && (
                  <label className="border border-dashed border-slate-300 hover:border-indigo-400 rounded-lg aspect-square flex flex-col items-center justify-center cursor-pointer hover:bg-slate-50 transition">
                    <Upload className="w-5 h-5 text-slate-400" />
                    <span className="text-[10px] text-slate-400 mt-1">{t('sched.upload_image')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      onChange={handleImageChange}
                      className="hidden"
                    />
                  </label>
                )}
              </div>
              <p className="text-[11px] text-slate-400">{t('sched.proof_desc')}</p>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
