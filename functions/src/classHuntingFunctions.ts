import { FieldValue, Firestore, Timestamp, type DocumentData, type QueryDocumentSnapshot, type Transaction } from 'firebase-admin/firestore'
import { logger } from 'firebase-functions'
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https'
import {
  CLASS_HUNT_PUBLISH_REQUESTS_COLLECTION,
  CLASS_HUNT_SCHEMA_VERSION,
  CLASS_HUNT_MAX_SESSIONS,
  CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES,
  CLASS_HUNTS_COLLECTION,
  ClassHuntValidationError,
  affordableClassHuntSessionCount,
  buildClassHuntDraft,
  classHuntSubjectAvailability,
  classHuntCompensationAmount,
  classHuntLessonPoints,
  classHuntPromoPointsPer25Minutes,
  classHuntPublicSlot,
  classHuntPublicCode,
  serializeClassHuntPublicOffer,
  classHuntPublishFingerprint,
  classHuntPublishRetryMatches,
  classHuntPublishRequestDocumentId,
  classHuntDateTimeMs,
  classHuntTeacherAudience,
  classHuntTeacherRequirementMismatch,
  createClassHuntId,
  decideClassHuntClaim,
  effectiveClassHuntStatus,
  effectiveClassHuntHeldPoints,
  findClassHuntBookingConflicts,
  hasAcceptedClassHuntContract,
  hasCanonicalClassHuntTeacherLogin,
  hasSufficientClassHuntPointBalance,
  heldPointsForClassHuntSubject,
  isActiveIndividualOnlineStudent,
  isClassHuntCompensation,
  isClassHuntSessionShape,
  isSafeClassHuntClientRequestId,
  classHuntClaimConflictReason,
  normalizeClassHuntSessionSelectionMode,
  normalizeClassHuntStudentAudience,
  normalizeClassHuntPromoDiscount,
  classHuntPromoCompensation,
  coursePromoDiscount,
  normalizeClassHuntTeacherRequirements,
  normalizeClassHuntWeeklySlots,
  resolveClassHuntSubjectFund,
  classHuntCurriculumLinks,
  sanitizeClassHuntForTeacher,
  storedClassHuntNote,
  normalizeClassHuntNote,
  classHuntArchiveDecision,
  classHuntSubjectRate,
  classHuntTeacherScheduleWindow,
  classHuntBookingPoints,
  classHuntClaimBookingIds,
  classHuntReleaseDeadlineMs,
  normalizeClassHuntReleaseReason,
  CLASS_HUNT_RELEASE_REASON_LABELS,
  CLASS_HUNT_DEFAULT_TTL_MINUTES,
  CLASS_HUNT_RELEASE_NOTE_MAX,
  type ClassHuntReleaseReasonCode,
  CLASS_HUNT_ACTIVE_BOOKING_STATUSES,
  type ClassHuntBookingLike,
  type ClassHuntCompensation,
  type ClassHuntConflict,
  type ClassHuntDraft,
  type ClassHuntSession,
  type ClassHuntSessionSelectionMode,
  type ClassHuntStatus,
  classHuntStudentConflictMessage,
  type ClassHuntStudentAudience,
  type ClassHuntStudentConflict,
  type ClassHuntSubjectRate,
  type ClassHuntStudentLike,
  type ClassHuntTeacherLike,
  type ClassHuntTeacherRequirements,
  type ClassHuntWeeklySlot,
} from './classHunting'
import {
  activeLinkedLessonIds,
  createApprovedLessonFactCache,
  readLessonSettlementFacts,
  settleApprovedLessonBookings,
} from './bookingLessonSettlement'

const db = new Firestore()
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,160}$/
const CLASS_HUNT_ADMIN_LIST_LIMIT = 100
const CLASS_HUNT_TEACHER_LIST_LIMIT = 100
const CLASS_HUNT_OPEN_SCAN_LIMIT = 200
const CLASS_HUNT_BOOKING_READ_LIMIT = 1000
const FIRESTORE_GET_ALL_CHUNK = 100
const CONTRACT_QUERY_LIMIT = 100
const CLASS_HUNT_CONFLICT_DETAIL_LIMIT = 10
/** Tutors also see recently claimed offers so they know a class was taken. */
const CLASS_HUNT_RECENT_CLAIMED_DAYS = 7
const CLASS_HUNT_RECENT_CLAIMED_LIMIT = 30
const readCachedLessonSettlementFacts = createApprovedLessonFactCache(10 * 60_000)

/**
 * Ca duyệt trước 10/08/2026 vẫn `confirmed` dù buổi đã được duyệt (đã trừ quỹ).
 * Chỉ dùng cho phép tính kim cương; kiểm tra trùng lịch vẫn dùng ca gốc. Trong
 * transaction luôn đọc mới, ngoài transaction dùng cache buổi đã duyệt.
 */
async function settleBookingsForFunds(
  bookings: ClassHuntBookingLike[],
  transaction?: Transaction,
): Promise<ClassHuntBookingLike[]> {
  const ids = activeLinkedLessonIds(bookings)
  if (ids.length === 0) return bookings
  const refs = (chunk: string[]) => chunk.map((id) => db.collection('lessons').doc(id))
  const facts = transaction
    ? await readLessonSettlementFacts(ids, (chunk) => transaction.getAll(...refs(chunk)))
    : await readCachedLessonSettlementFacts(ids, (chunk) => db.getAll(...refs(chunk)))
  return settleApprovedLessonBookings(bookings, facts)
}
const CONTROL_CHARACTER_PATTERN = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
  'g',
)

// A hunt includes student identity and package information. Match the current
// Settings visibility policy: Teacher Manager must not receive student data.
type OperatorRole = 'admin' | 'student_manager'

type OperatorActor = {
  uid: string
  role: OperatorRole
  displayName: string
}

type CanonicalTeacherActor = {
  uid: string
  teacherId: string
  teacher: ClassHuntTeacherLike & DocumentData
}

type StoredClassHunt = {
  id: string
  status: ClassHuntStatus
  studentId: string
  studentCode: string
  studentName: string
  subjectId: string
  subjectName: string
  startDate: string
  selectedDays: string[]
  requestedStart: string
  requestedMinutes: number
  sessionCount: number
  sessionSelectionMode: ClassHuntSessionSelectionMode
  sessions: ClassHuntSession[]
  expiresAtMs: number
  publishedByUid: string
  publishedByName: string
  createdAtMs: number
  bookingIds: string[]
  classHuntCompensation?: ClassHuntCompensation
  eligibleTeacherCount?: number
  activeTeacherCount?: number
  weeklySlots?: ClassHuntWeeklySlot[]
  teacherRequirements: ClassHuntTeacherRequirements
  studentAudience?: ClassHuntStudentAudience
  note?: string
  /** "Lớp ưu đãi": % giảm thù lao gia sư (10–50). Absent = lớp thông thường. */
  promoDiscountPercent?: number
  coursePromoDefaultApplied?: boolean
  claimedByTeacherId?: string
  claimedByUid?: string
  claimedAtMs?: number
  claimedTeacherName?: string
  /** Nickname at claim time; older claims only have the teacher id. */
  claimedTeacherCode?: string
  /** Hidden from the operator list (cancelled/expired only); the document is kept. */
  archivedAtMs?: number
  cancelledByUid?: string
  cancelledAtMs?: number
  /** 1 for the first claim; +1 each time the claiming tutor released it ("Nhả lớp"). */
  claimRound?: number
  releaseCount?: number
  lastRelease?: StoredClassHuntRelease
  /** Tutor's "Nhả lớp" request; only an operator approval releases the class. */
  releaseRequest?: StoredClassHuntReleaseRequest
}

type ClassHuntReleaseRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'

type StoredClassHuntReleaseRequest = {
  status: ClassHuntReleaseRequestStatus
  teacherId: string
  teacherCode: string
  teacherName: string
  reasonCode: ClassHuntReleaseReasonCode
  note: string
  requestedAtMs: number
  resolvedAtMs?: number
  resolvedByUid?: string
  resolvedByName?: string
  adminNote?: string
}

function storedClassHuntReleaseRequest(value: unknown): StoredClassHuntReleaseRequest | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const data = value as Record<string, unknown>
  const status = data.status === 'pending' || data.status === 'approved' || data.status === 'rejected' || data.status === 'withdrawn'
    ? data.status
    : null
  const reasonCode = data.reasonCode === 'student_requested_change' || data.reasonCode === 'other' ? data.reasonCode : null
  const requestedAtMs = timestampMillis(data.requestedAtMs)
  const teacherId = cleanText(data.teacherId, 160)
  if (!status || !reasonCode || requestedAtMs === null || !teacherId) return undefined
  const resolvedAtMs = timestampMillis(data.resolvedAtMs)
  return {
    status,
    teacherId,
    teacherCode: cleanText(data.teacherCode, 80),
    teacherName: cleanText(data.teacherName, 160),
    reasonCode,
    note: cleanText(data.note, 300),
    requestedAtMs,
    ...(resolvedAtMs !== null ? { resolvedAtMs } : {}),
    ...(cleanText(data.resolvedByUid, 160) ? { resolvedByUid: cleanText(data.resolvedByUid, 160) } : {}),
    ...(cleanText(data.resolvedByName, 100) ? { resolvedByName: cleanText(data.resolvedByName, 100) } : {}),
    ...(cleanText(data.adminNote, 300) ? { adminNote: cleanText(data.adminNote, 300) } : {}),
  }
}

function serializeReleaseRequest(value: StoredClassHuntReleaseRequest) {
  return {
    status: value.status,
    teacherId: value.teacherId,
    teacherCode: value.teacherCode,
    teacherName: value.teacherName,
    reasonCode: value.reasonCode,
    reasonLabel: CLASS_HUNT_RELEASE_REASON_LABELS[value.reasonCode],
    note: value.note,
    requestedAt: isoFromMillis(value.requestedAtMs),
    ...(value.resolvedAtMs !== undefined ? { resolvedAt: isoFromMillis(value.resolvedAtMs) } : {}),
    ...(value.resolvedByName ? { resolvedByName: value.resolvedByName } : {}),
    ...(value.adminNote ? { adminNote: value.adminNote } : {}),
  }
}

type StoredClassHuntRelease = {
  teacherId: string
  teacherCode: string
  teacherName: string
  reasonCode: ClassHuntReleaseReasonCode
  note: string
  releasedAtMs: number
  releasedBookingCount: number
  releasedPoints: number
}

function storedClassHuntRelease(value: unknown): StoredClassHuntRelease | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const data = value as Record<string, unknown>
  const reasonCode = data.reasonCode === 'student_requested_change' || data.reasonCode === 'other' ? data.reasonCode : null
  const releasedAtMs = timestampMillis(data.releasedAtMs)
  if (!reasonCode || releasedAtMs === null) return undefined
  const count = Number(data.releasedBookingCount)
  const points = Number(data.releasedPoints)
  return {
    teacherId: cleanText(data.teacherId, 160),
    teacherCode: cleanText(data.teacherCode, 80),
    teacherName: cleanText(data.teacherName, 160),
    reasonCode,
    note: cleanText(data.note, 300),
    releasedAtMs,
    releasedBookingCount: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    releasedPoints: Number.isFinite(points) && points >= 0 ? points : 0,
  }
}

function error(
  code: 'aborted' | 'already-exists' | 'failed-precondition' | 'invalid-argument' | 'not-found' | 'permission-denied' | 'unauthenticated',
  reason: string,
  message: string,
  extra: Record<string, unknown> = {},
): HttpsError {
  return new HttpsError(code, message, { ...extra, reason })
}

function cleanText(value: unknown, maxLength: number): string {
  return typeof value === 'string'
    ? value.replace(CONTROL_CHARACTER_PATTERN, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength)
    : ''
}

function safeId(value: unknown, reason: string, message: string): string {
  const result = cleanText(value, 160)
  if (!SAFE_ID_PATTERN.test(result)) throw error('invalid-argument', reason, message)
  return result
}

function timestampMillis(value: unknown): number | null {
  if (value instanceof Timestamp) return value.toMillis()
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : null
}

function serverTimestampMillis(nowMs: number): Timestamp {
  return Timestamp.fromMillis(nowMs)
}

function isOperatorRole(value: unknown): value is OperatorRole {
  return value === 'admin' || value === 'student_manager'
}

function hasAcceptedContract(documents: Array<{ data(): DocumentData }>): boolean {
  // This deliberately follows the current teacher route gate, including legacy
  // contracts that have status pending. A stricter business policy can be
  // introduced later without silently locking existing teachers out.
  return documents.some((document) => hasAcceptedClassHuntContract(document.data() || {}))
}

function requireStoredHunt(id: string, data: DocumentData): StoredClassHunt {
  if (data.schemaVersion !== CLASS_HUNT_SCHEMA_VERSION || data.kind !== 'class_hunt') {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Dữ liệu lớp săn không thuộc phiên bản được hỗ trợ.')
  }
  const status = data.status
  if (status !== 'open' && status !== 'claimed' && status !== 'cancelled' && status !== 'expired') {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Dữ liệu lớp săn không còn hợp lệ.')
  }
  const studentId = safeId(data.studentId, 'CLASS_HUNT_DATA_INVALID', 'Dữ liệu học viên của lớp săn không hợp lệ.')
  const subjectId = safeId(data.subjectId, 'CLASS_HUNT_DATA_INVALID', 'Dữ liệu môn học của lớp săn không hợp lệ.')
  const sessions = Array.isArray(data.sessions) && data.sessions.every(isClassHuntSessionShape)
    ? data.sessions as ClassHuntSession[]
    : []
  if (sessions.length < 1 || sessions.length > CLASS_HUNT_MAX_SESSIONS || new Set(sessions.map((session) => `${session.dateISO}|${session.requestedStart}`)).size !== sessions.length) {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Danh sách buổi học của lớp săn không hợp lệ.')
  }
  const requestedMinutes = Number(data.requestedMinutes)
  if (!Number.isSafeInteger(requestedMinutes) || !sessions.every((session) => session.requestedMinutes === requestedMinutes)) {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Thời lượng lớp săn không khớp.')
  }
  const expiresAtMs = timestampMillis(data.expiresAtMs ?? data.expiresAt)
  if (expiresAtMs === null) throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Hạn nhận lớp không hợp lệ.')
  const createdAtMs = timestampMillis(data.createdAtMs ?? data.createdAt)
  if (createdAtMs === null) throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Thời điểm tạo lớp săn không hợp lệ.')
  const sessionCount = Number(data.sessionCount)
  if (!Number.isSafeInteger(sessionCount) || sessionCount !== sessions.length) {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Số buổi của lớp săn không khớp.')
  }
  let sessionSelectionMode: ClassHuntSessionSelectionMode
  try {
    sessionSelectionMode = normalizeClassHuntSessionSelectionMode(data.sessionSelectionMode)
  } catch {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Cách xếp buổi của lớp săn không hợp lệ.')
  }
  let classHuntCompensation: ClassHuntCompensation | undefined
  if (data.classHuntCompensation !== undefined) {
    if (!isClassHuntCompensation(data.classHuntCompensation)) {
      throw error('failed-precondition', 'CLASS_HUNT_COMPENSATION_INVALID', 'Đơn giá riêng của lớp không còn hợp lệ.')
    }
    try {
      // Verify the complete immutable class amount as well as the individual
      // rate. A corrupted snapshot must never silently fall back to the
      // teacher profile, subject price, or current Settings.
      classHuntCompensationAmount(data.classHuntCompensation, requestedMinutes, sessionCount)
    } catch {
      throw error('failed-precondition', 'CLASS_HUNT_COMPENSATION_INVALID', 'Đơn giá riêng của lớp không còn hợp lệ.')
    }
    classHuntCompensation = { ...data.classHuntCompensation }
  }
  const bookingIds = Array.isArray(data.bookingIds)
    ? data.bookingIds.filter((value): value is string => typeof value === 'string' && SAFE_ID_PATTERN.test(value))
    : []
  if (status === 'claimed' && (bookingIds.length !== sessions.length || new Set(bookingIds).size !== bookingIds.length)) {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Lớp đã nhận có danh sách lịch không hợp lệ.')
  }
  let teacherRequirements: ClassHuntTeacherRequirements
  let studentAudience: ClassHuntStudentAudience | undefined
  let weeklySlots: ClassHuntWeeklySlot[] | undefined
  let promoDiscountPercent: number | undefined
  try {
    promoDiscountPercent = normalizeClassHuntPromoDiscount(data.promoDiscountPercent)
  } catch {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Mức giảm của lớp ưu đãi không hợp lệ.')
  }
  if (promoDiscountPercent !== undefined && classHuntCompensation) {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Lớp ưu đãi không được kèm đơn giá riêng.')
  }
  try {
    // Offers published before requirements existed are open to every tutor.
    teacherRequirements = normalizeClassHuntTeacherRequirements(data.teacherRequirements)
    studentAudience = normalizeClassHuntStudentAudience(data.studentAudience)
    weeklySlots = data.weeklySlots === undefined || data.weeklySlots === null
      ? undefined
      : normalizeClassHuntWeeklySlots(data.weeklySlots)
  } catch {
    throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Yêu cầu giáo viên hoặc slot học của lớp săn không hợp lệ.')
  }
  const note = storedClassHuntNote(data.note)
  return {
    teacherRequirements,
    ...(data.coursePromoDefaultApplied === true ? { coursePromoDefaultApplied: true } : {}),
    ...(studentAudience ? { studentAudience } : {}),
    ...(note ? { note } : {}),
    ...(promoDiscountPercent !== undefined ? { promoDiscountPercent } : {}),
    ...(weeklySlots ? { weeklySlots } : {}),
    ...(Number.isSafeInteger(Number(data.activeTeacherCount)) && Number(data.activeTeacherCount) >= 0
      ? { activeTeacherCount: Number(data.activeTeacherCount) }
      : {}),
    id,
    status,
    studentId,
    studentCode: cleanText(data.studentCode, 80),
    studentName: cleanText(data.studentName, 160),
    subjectId,
    subjectName: cleanText(data.subjectName, 160) || 'Môn học',
    startDate: cleanText(data.startDate, 10),
    selectedDays: Array.isArray(data.selectedDays) ? data.selectedDays.filter((value): value is string => typeof value === 'string') : [],
    requestedStart: cleanText(data.requestedStart, 5),
    requestedMinutes,
    sessionCount,
    sessionSelectionMode,
    sessions,
    expiresAtMs,
    publishedByUid: cleanText(data.publishedByUid, 160),
    publishedByName: cleanText(data.publishedByName, 100),
    createdAtMs,
    bookingIds,
    ...(classHuntCompensation ? { classHuntCompensation } : {}),
    ...(Number.isSafeInteger(Number(data.eligibleTeacherCount)) && Number(data.eligibleTeacherCount) >= 0
      ? { eligibleTeacherCount: Number(data.eligibleTeacherCount) }
      : {}),
    ...(typeof data.claimedByTeacherId === 'string' ? { claimedByTeacherId: data.claimedByTeacherId } : {}),
    ...(typeof data.claimedByUid === 'string' ? { claimedByUid: data.claimedByUid } : {}),
    ...(timestampMillis(data.claimedAtMs ?? data.claimedAt) !== null ? { claimedAtMs: timestampMillis(data.claimedAtMs ?? data.claimedAt)! } : {}),
    ...(typeof data.claimedTeacherName === 'string' ? { claimedTeacherName: cleanText(data.claimedTeacherName, 160) } : {}),
    ...(cleanText(data.claimedTeacherCode, 80) ? { claimedTeacherCode: cleanText(data.claimedTeacherCode, 80) } : {}),
    ...(timestampMillis(data.archivedAtMs) !== null ? { archivedAtMs: timestampMillis(data.archivedAtMs)! } : {}),
    ...(typeof data.cancelledByUid === 'string' ? { cancelledByUid: data.cancelledByUid } : {}),
    ...(timestampMillis(data.cancelledAtMs ?? data.cancelledAt) !== null ? { cancelledAtMs: timestampMillis(data.cancelledAtMs ?? data.cancelledAt)! } : {}),
    ...(Number.isSafeInteger(Number(data.claimRound)) && Number(data.claimRound) > 1 ? { claimRound: Number(data.claimRound) } : {}),
    ...(Number.isSafeInteger(Number(data.releaseCount)) && Number(data.releaseCount) > 0 ? { releaseCount: Number(data.releaseCount) } : {}),
    ...(storedClassHuntRelease(data.lastRelease) ? { lastRelease: storedClassHuntRelease(data.lastRelease)! } : {}),
    ...(storedClassHuntReleaseRequest(data.releaseRequest) ? { releaseRequest: storedClassHuntReleaseRequest(data.releaseRequest)! } : {}),
  }
}

function allSessionsStillFuture(hunt: StoredClassHunt, nowMs: number): boolean {
  return hunt.sessions.every((session) => {
    const startsAtMs = classHuntDateTimeMs(session.dateISO, session.requestedStart)
    return startsAtMs !== null && startsAtMs > nowMs
  })
}

function teacherIdentityFromDocuments(uid: string, userData: DocumentData, teacherData: DocumentData | undefined): CanonicalTeacherActor {
  const teacherId = safeId(userData.teacherId, 'CLASS_HUNT_TEACHER_LINK_INVALID', 'Tài khoản gia sư chưa được liên kết đúng hồ sơ.')
  if (userData.role !== 'teacher') {
    throw error('permission-denied', 'CLASS_HUNT_TEACHER_REQUIRED', 'Chỉ gia sư đang hoạt động mới được nhận lớp.')
  }
  if (!teacherData || teacherData.status !== 'active' || !hasCanonicalClassHuntTeacherLogin({
    teacherId,
    uid,
    teacherLoginAccountUid: teacherData.loginAccountUid,
    userTeacherId: userData.teacherId,
    userRole: userData.role,
  })) {
    throw error('permission-denied', 'CLASS_HUNT_TEACHER_IDENTITY_INVALID', 'Liên kết tài khoản gia sư không còn hợp lệ.')
  }
  // No profile, subject, format or availability filter: every active tutor
  // sees every open class and decides for themselves. Claim-time guards stay.
  return { uid, teacherId, teacher: teacherData as ClassHuntTeacherLike & DocumentData }
}

async function requireClassHuntOperator(uid: string | undefined): Promise<OperatorActor> {
  if (!uid) throw error('unauthenticated', 'CLASS_HUNT_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để quản lý lớp săn.')
  const snapshot = await db.collection('users').doc(uid).get()
  const user = snapshot.data() || {}
  if (!isOperatorRole(user.role)) {
    throw error('permission-denied', 'CLASS_HUNT_OPERATOR_REQUIRED', 'Chỉ Admin hoặc Học vụ có quyền xem hồ sơ học viên được quản lý lớp săn.')
  }
  return {
    uid,
    role: user.role,
    displayName: cleanText(user.name || user.displayName || user.username || user.email, 100) || 'Học vụ 123English',
  }
}

function requireClassHuntClientRequestId(value: unknown): string {
  if (!isSafeClassHuntClientRequestId(value)) {
    throw error('invalid-argument', 'CLASS_HUNT_CLIENT_REQUEST_ID_INVALID', 'Mã chống gửi trùng lớp săn không hợp lệ. Vui lòng tải lại và thử lại.')
  }
  return value
}

function hasRequestedClassHuntCompensation(data: Record<string, unknown>): boolean {
  // Older deployed clients do not send this property at all. Preserve their
  // legacy no-rate flow for compatibility, but treat every explicit value
  // (including null/zero) as an attempt to create a priced class and enforce
  // the admin-only boundary before any record is created.
  return Object.prototype.hasOwnProperty.call(data, 'compensationRatePerMinute')
}

/**
 * Network retries must recover a committed publish before doing any fresh
 * schedule/fund preflight. Otherwise a teacher claim or a later booking could
 * make the same client request look invalid and invite a duplicate retry.
 */
function publishRetryData(data: Record<string, unknown>, hunt: StoredClassHunt): Record<string, unknown> {
  // Retry the immutable publish snapshot, even if the package default changed.
  return hunt.coursePromoDefaultApplied && !Object.prototype.hasOwnProperty.call(data, 'promoDiscountPercent')
    ? { ...data, promoDiscountPercent: hunt.promoDiscountPercent ?? null }
    : data
}

async function existingPublishedHuntForRetry(
  actorUid: string,
  clientRequestId: string,
  data: Record<string, unknown>,
): Promise<StoredClassHunt | null> {
  const requestRef = db.collection(CLASS_HUNT_PUBLISH_REQUESTS_COLLECTION)
    .doc(classHuntPublishRequestDocumentId(actorUid, clientRequestId))
  const requestSnapshot = await requestRef.get()
  if (!requestSnapshot.exists) return null
  const previous = requestSnapshot.data() || {}
  if (previous.actorUid !== actorUid) {
    throw error('failed-precondition', 'CLASS_HUNT_PUBLISH_IDEMPOTENCY_INVALID', 'Dấu vết gửi lớp cũ không hợp lệ.')
  }
  const huntId = safeId(previous.huntId, 'CLASS_HUNT_PUBLISH_TARGET_MISSING', 'Yêu cầu đăng lớp cũ không còn dữ liệu để khôi phục.')
  const huntSnapshot = await db.collection(CLASS_HUNTS_COLLECTION).doc(huntId).get()
  if (!huntSnapshot.exists) {
    throw error('failed-precondition', 'CLASS_HUNT_PUBLISH_TARGET_MISSING', 'Yêu cầu đăng lớp cũ không còn dữ liệu để khôi phục.')
  }
  const hunt = requireStoredHunt(huntSnapshot.id, huntSnapshot.data() || {})
  if (!classHuntPublishRetryMatches(publishRetryData(data, hunt), hunt)) {
    throw error('already-exists', 'CLASS_HUNT_PUBLISH_IDEMPOTENCY_CONFLICT', 'Mã gửi lớp này đã được dùng với nội dung khác.')
  }
  return hunt
}

function classHuntFundSummary(
  availability: NonNullable<ReturnType<typeof classHuntSubjectAvailability>>,
  minutes: number,
  rate = CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES,
): string {
  const perLesson = classHuntLessonPoints(minutes, rate)
  const held = availability.heldBookingCount > 0
    ? ` sau khi trừ ${availability.heldBookingCount} ca đang giữ ${availability.heldPoints} kim cương`
    : ''
  return `Gói học còn ${availability.availablePoints} kim cương khả dụng${held}; mỗi buổi ${minutes} phút cần ${perLesson} kim cương.`
}

function noRemainingClassHuntSessionMessage(
  availability: ReturnType<typeof classHuntSubjectAvailability>,
  minutes: number,
  rate = CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES,
): string {
  if (!availability) return 'Gói học không còn kim cương khả dụng để xếp thêm buổi.'
  return `${classHuntFundSummary(availability, minutes, rate)} Không đủ cho 1 buổi.`
}

/** A promo class must be payable: the package needs a VND subject price to discount. */
function assertPromoClassPayable(draft: ClassHuntDraft, student: ClassHuntStudentLike) {
  if (draft.promoDiscountPercent === undefined) return
  const rate = classHuntSubjectRate(student, draft.subjectId)
  try {
    classHuntPromoCompensation({
      pricePerMinute: rate?.pricePerMinute ?? 0,
      currency: rate?.currency ?? '',
      teacherLevel: 1,
      discountPercent: draft.promoDiscountPercent,
    })
  } catch (cause) {
    if (cause instanceof ClassHuntValidationError) {
      throw error('failed-precondition', cause.reason, cause.message)
    }
    throw cause
  }
}

function draftFromRequest(
  data: Record<string, unknown>,
  studentId: string,
  student: ClassHuntStudentLike,
  studentBookings: ClassHuntBookingLike[],
  nowMs: number,
): ClassHuntDraft {
  let sessionSelectionMode: ClassHuntSessionSelectionMode
  try {
    sessionSelectionMode = normalizeClassHuntSessionSelectionMode(data.sessionSelectionMode)
    // New offers must say who the learner is; tutors read it before claiming.
    // Stored legacy offers without one stay readable (see requireStoredHunt).
    if (!normalizeClassHuntStudentAudience(data.studentAudience)) {
      throw new ClassHuntValidationError(
        'CLASS_HUNT_STUDENT_AUDIENCE_REQUIRED',
        'Chọn đối tượng học viên: Trẻ em, Thanh thiếu niên hoặc Người lớn. Nếu chưa thấy mục này, hãy tải lại trang.',
      )
    }
  } catch (cause) {
    if (cause instanceof ClassHuntValidationError) {
      throw error('invalid-argument', cause.reason, cause.message)
    }
    throw cause
  }

  const build = (sessionCount: unknown) => {
    try {
      return buildClassHuntDraft({
        studentId,
        subjectId: data.subjectId,
        startDate: data.startDate,
        selectedDays: data.weekdays,
        requestedStart: data.startTime,
        requestedMinutes: data.minutes,
        sessionCount,
        sessionSelectionMode,
        expiresInMinutes: data.expiresInMinutes,
        compensationRatePerMinute: data.compensationRatePerMinute,
        weeklySlots: data.weeklySlots,
        teacherRequirements: data.teacherRequirements,
        studentAudience: data.studentAudience,
        note: data.note,
        promoDiscountPercent: coursePromoDiscount(subjectSources(student), data.subjectId, data),
      }, nowMs)
    } catch (cause) {
      if (cause instanceof ClassHuntValidationError) {
        throw error('invalid-argument', cause.reason, cause.message)
      }
      throw cause
    }
  }

  // Session counts are derived from spendable diamonds (the same balance that
  // booking, approval and the claim guard use), never from the legacy package
  // session counters, which drift and once turned a 430-diamond plan into 1 lesson.
  if (sessionSelectionMode === 'specific') {
    const draft = build(data.sessionCount)
    const availability = classHuntSubjectAvailability({
      student,
      subjectId: draft.subjectId,
      bookings: studentBookings,
    })
    if (availability) {
      // A promo class is sized at its discounted diamond rate.
      const rate = classHuntPromoPointsPer25Minutes(CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES, draft.promoDiscountPercent)
      const affordable = affordableClassHuntSessionCount(availability.availablePoints, draft.requestedMinutes, rate)
      if (affordable < 1) {
        throw error('failed-precondition', 'CLASS_HUNT_NO_REMAINING_SESSIONS', noRemainingClassHuntSessionMessage(availability, draft.requestedMinutes, rate))
      }
      if (draft.sessionCount > affordable) {
        throw error(
          'failed-precondition',
          'CLASS_HUNT_SESSION_COUNT_EXCEEDS_REMAINING',
          `${classHuntFundSummary(availability, draft.requestedMinutes, rate)} Chỉ xếp được tối đa ${affordable} buổi.`,
        )
      }
    }
    return draft
  }

  // Build one canonical slot first so duration, dates and IDs are validated
  // before resolving the package-owned all-remaining count.
  const provisional = build(1)
  const subjectFund = resolveClassHuntSubjectFund(student, provisional.subjectId)
  if (!subjectFund || subjectFund.remainingMinutes <= 0) {
    throw error('failed-precondition', 'CLASS_HUNT_SUBJECT_NOT_ELIGIBLE', 'Học viên không có gói môn đang hoạt động phù hợp để săn lớp.')
  }
  const availability = classHuntSubjectAvailability({
    student,
    subjectId: provisional.subjectId,
    bookings: studentBookings,
  })
  if (!availability) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_ALL_SESSION_LEDGER_UNAVAILABLE',
      'Gói học đang trùng dữ liệu nên chưa tính được kim cương khả dụng. Vui lòng đối soát gói học trước.',
    )
  }
  const allRate = classHuntPromoPointsPer25Minutes(CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES, provisional.promoDiscountPercent)
  const remainingSessionCount = affordableClassHuntSessionCount(availability.availablePoints, provisional.requestedMinutes, allRate)
  if (remainingSessionCount < 1) {
    throw error('failed-precondition', 'CLASS_HUNT_NO_REMAINING_SESSIONS', noRemainingClassHuntSessionMessage(availability, provisional.requestedMinutes, allRate))
  }
  if (remainingSessionCount > CLASS_HUNT_MAX_SESSIONS) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_ALL_ATOMIC_LIMIT',
      `Gói còn ${remainingSessionCount} buổi. Một yêu cầu CLASS HUNTING chỉ có thể tạo an toàn tối đa ${CLASS_HUNT_MAX_SESSIONS} buổi; vui lòng tách kế hoạch.`,
    )
  }
  return build(remainingSessionCount)
}

async function findIndividualStudentByCode(studentCode: unknown): Promise<{ id: string; data: DocumentData }> {
  const code = cleanText(studentCode, 80)
  if (!code) throw error('invalid-argument', 'CLASS_HUNT_STUDENT_CODE_INVALID', 'Mã học viên là bắt buộc.')
  const snapshot = await db.collection('students').where('code', '==', code).limit(2).get()
  if (snapshot.empty) throw error('not-found', 'CLASS_HUNT_STUDENT_NOT_FOUND', 'Không tìm thấy học viên theo mã đã chọn.')
  if (snapshot.size !== 1) throw error('failed-precondition', 'CLASS_HUNT_STUDENT_CODE_AMBIGUOUS', 'Mã học viên đang trùng dữ liệu; cần xử lý dữ liệu trước khi đăng lớp.')
  return { id: snapshot.docs[0].id, data: snapshot.docs[0].data() }
}

function assertStudentCanBeHunted(student: ClassHuntStudentLike, subjectId: string): { subjectName: string } {
  if (!isActiveIndividualOnlineStudent(student)) {
    throw error('failed-precondition', 'CLASS_HUNT_STUDENT_NOT_ELIGIBLE', 'Săn lớp chỉ áp dụng cho học viên 1 kèm 1 online đang hoạt động.')
  }
  const subjectFund = resolveClassHuntSubjectFund(student, subjectId)
  if (!subjectFund || subjectFund.remainingMinutes <= 0) {
    throw error('failed-precondition', 'CLASS_HUNT_SUBJECT_NOT_ELIGIBLE', 'Học viên không có gói môn đang hoạt động phù hợp để săn lớp.')
  }
  return { subjectName: subjectFund.subjectName || 'Môn học' }
}

function deduplicateBookings(...groups: ClassHuntBookingLike[][]): ClassHuntBookingLike[] {
  const byId = new Map<string, ClassHuntBookingLike>()
  let anonymous = 0
  groups.flat().forEach((booking) => {
    const key = typeof booking.id === 'string' && booking.id ? booking.id : `anonymous-${anonymous++}`
    byId.set(key, booking)
  })
  return [...byId.values()]
}

function assertNoStudentScheduleConflict(studentId: string, sessions: ClassHuntSession[], bookings: ClassHuntBookingLike[]): void {
  const conflicts = findClassHuntBookingConflicts({ teacherId: '__unassigned__', studentId, sessions, bookings })
  if (conflicts.length > 0) {
    const details = studentConflictDetails(conflicts, bookings)
    throw error('failed-precondition', 'CLASS_HUNT_STUDENT_CONFLICT', classHuntStudentConflictMessage(details), {
      conflicts: details, // at most one per planned session, so the operator sees every clash
    })
  }
}

/** Operator view: which planned sessions clash, and with which course of this same student. */
function studentConflictDetails(conflicts: ClassHuntConflict[], bookings: ClassHuntBookingLike[]): ClassHuntStudentConflict[] {
  const bookingById = new Map(bookings.map((booking) => [booking.id, booking]))
  const bySession = new Map<string, ClassHuntStudentConflict>()
  conflicts.forEach((conflict) => {
    const key = `${conflict.session.dateISO}|${conflict.session.requestedStart}`
    if (bySession.has(key)) return
    const booking = bookingById.get(conflict.bookingId) as DocumentData | undefined
    bySession.set(key, {
      date: conflict.session.dateISO,
      start: conflict.session.requestedStart,
      end: conflict.session.requestedEnd,
      subjectName: cleanText(booking?.subjectName, 160),
    })
  })
  return [...bySession.values()].sort((left, right) => (
    left.date.localeCompare(right.date) || left.start.localeCompare(right.start)
  ))
}

/** Session times shown to the tutor in the failure popup (never another student's identity). */
function conflictSessionDetails(conflicts: ClassHuntConflict[], reason: 'teacher' | 'student') {
  const seen = new Set<string>()
  return conflicts
    .filter((conflict) => conflict.reasons.includes(reason))
    .map((conflict) => ({
      date: conflict.session.dateISO,
      start: conflict.session.requestedStart,
      end: conflict.session.requestedEnd,
    }))
    .filter((session) => {
      const key = `${session.date}|${session.start}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .sort((left, right) => left.date.localeCompare(right.date) || left.start.localeCompare(right.start))
    .slice(0, CLASS_HUNT_CONFLICT_DETAIL_LIMIT)
}

function assertTeacherClaimContext(input: {
  hunt: StoredClassHunt
  teacherId: string
  teacher: ClassHuntTeacherLike
  student: ClassHuntStudentLike
  teacherBookings: ClassHuntBookingLike[]
  studentBookings: ClassHuntBookingLike[]
  studentScheduleBookings?: ClassHuntBookingLike[]
  /**
   * The offer feed deliberately does not pre-filter a tutor's calendar. This
   * lets a tutor decide to claim a class outside their declared availability;
   * the atomic claim still blocks a real teaching-time collision.
   */
  includeTeacherSchedule?: boolean
  nowMs: number
}): { totalRequiredPoints: number; pointsPerLesson: number; pointsPer25Minutes: number; nextHeld: number; curriculumLink: string } {
  const {
    hunt,
    teacherId,
    teacher,
    student,
    teacherBookings,
    studentBookings,
    studentScheduleBookings = studentBookings,
    includeTeacherSchedule = true,
    nowMs,
  } = input
  if (!allSessionsStillFuture(hunt, nowMs)) {
    throw error('failed-precondition', 'CLASS_HUNT_SESSION_PASSED', 'Một hoặc nhiều buổi của lớp săn đã qua giờ; vui lòng chọn lớp khác.')
  }
  if (!isActiveIndividualOnlineStudent(student)) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_STUDENT_NOT_ELIGIBLE',
      'Học viên không còn ở trạng thái lớp cá nhân online đang hoạt động.',
    )
  }
  if (cleanText(student.code, 80) !== hunt.studentCode) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_STUDENT_SELECTION_CHANGED',
      'Mã học viên không còn khớp yêu cầu đã đăng.',
    )
  }
  // No subject-tag filter: any eligible tutor may claim and decides from the
  // subject name whether the class fits. Money and timetable guards remain.
  const allBookings = includeTeacherSchedule
    ? deduplicateBookings(teacherBookings, studentScheduleBookings)
    : studentScheduleBookings
  const conflicts = findClassHuntBookingConflicts({
    teacherId: includeTeacherSchedule ? teacherId : '',
    studentId: hunt.studentId,
    sessions: hunt.sessions,
    bookings: allBookings,
  })
  const conflictReason = classHuntClaimConflictReason(conflicts)
  if (conflictReason === 'teacher') {
    throw error('failed-precondition', 'CLASS_HUNT_TEACHER_BOOKING_CONFLICT', 'Gia sư đã có ca dạy trùng với lớp này. Chưa tạo buổi nào.', {
      conflicts: conflictSessionDetails(conflicts, 'teacher'),
    })
  }
  if (conflictReason === 'student') {
    throw error('failed-precondition', 'CLASS_HUNT_STUDENT_BOOKING_CONFLICT', 'Học viên vừa có lịch trùng với lớp này. Chưa tạo buổi nào.', {
      conflicts: conflictSessionDetails(conflicts, 'student'),
    })
  }
  const subjectFund = resolveClassHuntSubjectFund(student, hunt.subjectId)
  if (!subjectFund || subjectFund.remainingMinutes <= 0) {
    throw error('failed-precondition', 'CLASS_HUNT_SUBJECT_NOT_ELIGIBLE', 'Gói môn của học viên không còn hợp lệ.')
  }
  // Promo class: the tutor's usual diamond rate minus the class %.
  const rate = classHuntPromoPointsPer25Minutes(teacher.pointsPer25Minutes, hunt.promoDiscountPercent)
  const pointsPerLesson = classHuntLessonPoints(hunt.requestedMinutes, rate)
  const totalRequiredPoints = pointsPerLesson * hunt.sessions.length
  const subjectAlreadyHeld = heldPointsForClassHuntSubject(studentBookings, hunt.subjectId)
  const effectiveHold = effectiveClassHuntHeldPoints(student, studentBookings)
  if (!hasSufficientClassHuntPointBalance({
    subjectRemainingPoints: subjectFund.remainingMinutes,
    subjectHeldPoints: subjectAlreadyHeld,
    availablePoints: effectiveHold.availablePoints,
    totalRequiredPoints,
  })) {
    throw error('failed-precondition', 'CLASS_HUNT_NOT_ENOUGH_POINTS', 'Quỹ kim cương của học viên không còn đủ cho lớp này. Chưa giữ chỗ hay tạo buổi nào.', {
      requiredPoints: totalRequiredPoints,
      availablePoints: Math.max(0, Math.min(subjectFund.remainingMinutes - subjectAlreadyHeld, effectiveHold.availablePoints)),
    })
  }
  return {
    totalRequiredPoints,
    pointsPerLesson,
    pointsPer25Minutes: rate,
    nextHeld: effectiveHold.heldPoints + totalRequiredPoints,
    curriculumLink: subjectFund.curriculumLink,
  }
}

function isoFromMillis(value: number): string {
  return new Date(value).toISOString()
}

function subjectSources(student: ClassHuntStudentLike): Array<Record<string, unknown>> {
  const subjects = student.subjects
  if (Array.isArray(subjects) && subjects.length > 0) {
    return subjects.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
  }
  return [student as Record<string, unknown>]
}

function lookupSubjects(
  student: ClassHuntStudentLike,
  studentEligible: boolean,
  bookings?: ClassHuntBookingLike[],
) {
  if (!studentEligible) return []
  const subjectIds = [...new Set(subjectSources(student)
    .map((source) => cleanText(source.subjectId, 160))
    .filter((id) => SAFE_ID_PATTERN.test(id)))]
  return subjectIds.flatMap((id) => {
    const fund = resolveClassHuntSubjectFund(student, id)
    if (!fund || fund.remainingMinutes <= 0) return []
    const availability = bookings
      ? classHuntSubjectAvailability({ student, subjectId: id, bookings })
      : null
    return [{
      id,
      name: fund.subjectName || 'Môn học',
      defaultPromoDiscountPercent: coursePromoDiscount(subjectSources(student), id, {}) || 0,
      remainingPoints: fund.remainingMinutes,
      ...(fund.remainingSessions !== undefined ? { remainingSessions: fund.remainingSessions } : {}),
      minutesPerSession: fund.minutesPerSession,
      ...(availability ? {
        heldBookingCount: availability.heldBookingCount,
        heldPoints: availability.heldPoints,
        availablePoints: availability.availablePoints,
      } : {}),
      eligibleForHunt: true,
    }]
  })
}

function serializeLookupStudent(id: string, student: ClassHuntStudentLike, eligibleForHunt: boolean) {
  const deliveryMode = cleanText(student.classDeliveryMode, 20)
    || (student.learningScheduleType === 'offline' ? 'offline' : 'online')
  return {
    id,
    code: cleanText(student.code, 80),
    name: cleanText(student.name, 160),
    status: cleanText(student.status, 30),
    learningScheduleType: cleanText(student.learningScheduleType, 30),
    deliveryMode,
    eligibleForHunt,
  }
}

/**
 * Class-level pay is payroll-sensitive. Student managers may still manage the
 * scheduling lifecycle, but the rate itself is returned only to a system
 * admin (or separately to the teacher who is deciding whether to claim).
 */
type TeacherNickname = { code: string; name: string }

/** Current nickname per tutor (a nickname can be reissued after a claim). */
async function loadTeacherNicknames(teacherIds: string[]): Promise<Map<string, TeacherNickname>> {
  const ids = [...new Set(teacherIds.filter((id) => SAFE_ID_PATTERN.test(id)))]
  const nicknames = new Map<string, TeacherNickname>()
  for (let index = 0; index < ids.length; index += FIRESTORE_GET_ALL_CHUNK) {
    const refs = ids
      .slice(index, index + FIRESTORE_GET_ALL_CHUNK)
      .map((teacherId) => db.collection('teachers').doc(teacherId))
    const snapshots = await db.getAll(...refs, { fieldMask: ['code', 'releasedNickname', 'name'] })
    snapshots.forEach((snapshot) => {
      if (!snapshot.exists) return
      const data = snapshot.data() || {}
      nicknames.set(snapshot.id, {
        code: cleanText(data.code, 80) || cleanText(data.releasedNickname, 80),
        name: cleanText(data.name, 160),
      })
    })
  }
  return nicknames
}

function claimedTeacherNickname(hunt: StoredClassHunt, nicknames?: Map<string, TeacherNickname>): string {
  const profile = hunt.claimedByTeacherId ? nicknames?.get(hunt.claimedByTeacherId) : undefined
  return profile?.code || hunt.claimedTeacherCode || ''
}

function serializeAdminHunt(
  hunt: StoredClassHunt,
  nowMs = Date.now(),
  includeCompensation = false,
  nicknames?: Map<string, TeacherNickname>,
) {
  const claimedCode = claimedTeacherNickname(hunt, nicknames)
  return {
    id: hunt.id,
    status: effectiveClassHuntStatus(hunt, nowMs),
    student: { id: hunt.studentId, code: hunt.studentCode, name: hunt.studentName },
    subject: { id: hunt.subjectId, name: hunt.subjectName },
    slots: hunt.sessions.map(classHuntPublicSlot),
    minutes: hunt.requestedMinutes,
    sessionCount: hunt.sessions.length,
    sessionSelectionMode: hunt.sessionSelectionMode,
    expiresAt: isoFromMillis(hunt.expiresAtMs),
    createdAt: isoFromMillis(hunt.createdAtMs),
    bookingIds: hunt.bookingIds,
    ...(includeCompensation && hunt.classHuntCompensation ? {
      classHuntCompensation: { ...hunt.classHuntCompensation },
    } : {}),
    teacherRequirements: hunt.teacherRequirements,
    ...(hunt.studentAudience ? { studentAudience: hunt.studentAudience } : {}),
    ...(hunt.note ? { note: hunt.note } : {}),
    ...(hunt.promoDiscountPercent !== undefined ? { promoDiscountPercent: hunt.promoDiscountPercent } : {}),
    ...(hunt.weeklySlots ? { weeklySlots: hunt.weeklySlots } : {}),
    ...(hunt.activeTeacherCount !== undefined ? { activeTeacherCount: hunt.activeTeacherCount } : {}),
    ...(hunt.eligibleTeacherCount !== undefined ? { eligibleTeacherCount: hunt.eligibleTeacherCount } : {}),
    ...(hunt.claimedByTeacherId ? {
      claimedTeacher: {
        id: hunt.claimedByTeacherId,
        name: hunt.claimedTeacherName || nicknames?.get(hunt.claimedByTeacherId)?.name || claimedCode || 'Gia sư',
        ...(claimedCode ? { code: claimedCode } : {}),
      },
    } : {}),
    ...(hunt.claimedAtMs ? { claimedAt: isoFromMillis(hunt.claimedAtMs) } : {}),
    ...(hunt.cancelledAtMs ? { cancelledAt: isoFromMillis(hunt.cancelledAtMs) } : {}),
    ...(hunt.lastRelease ? {
      lastRelease: {
        teacherId: hunt.lastRelease.teacherId,
        teacherCode: hunt.lastRelease.teacherCode,
        teacherName: hunt.lastRelease.teacherName,
        reasonCode: hunt.lastRelease.reasonCode,
        reasonLabel: CLASS_HUNT_RELEASE_REASON_LABELS[hunt.lastRelease.reasonCode],
        note: hunt.lastRelease.note,
        releasedAt: isoFromMillis(hunt.lastRelease.releasedAtMs),
        releasedBookingCount: hunt.lastRelease.releasedBookingCount,
        releasedPoints: hunt.lastRelease.releasedPoints,
      },
      releaseCount: hunt.releaseCount || 1,
    } : {}),
    ...(hunt.releaseRequest && hunt.status === 'claimed' ? { releaseRequest: serializeReleaseRequest(hunt.releaseRequest) } : {}),
  }
}

function teacherPayLevel(teacher: ClassHuntTeacherLike & DocumentData): number {
  // Same fallback as approval: `teacherData.level ?? 1`, and never zero.
  const level = Number(teacher.level)
  return Number.isFinite(level) && level > 0 ? level : 1
}

function serializeTeacherHunt(
  hunt: StoredClassHunt,
  subjectRate: ClassHuntSubjectRate | null = null,
  teacherLevel = 1,
  requirementMatch?: boolean,
  curriculum: ReturnType<typeof classHuntCurriculumLinks> = {},
) {
  const sanitized = sanitizeClassHuntForTeacher({
    id: hunt.id,
    status: hunt.status,
    subjectName: hunt.subjectName,
    requestedMinutes: hunt.requestedMinutes,
    sessions: hunt.sessions,
    expiresAtMs: hunt.expiresAtMs,
    classHuntCompensation: hunt.classHuntCompensation,
  })
  if (!sanitized) throw error('failed-precondition', 'CLASS_HUNT_DATA_INVALID', 'Lớp săn không còn dữ liệu lịch hợp lệ.')
  return {
    id: sanitized.id,
    status: sanitized.status,
    subject: { id: hunt.subjectId, name: sanitized.subjectName },
    slots: sanitized.sessions.map(classHuntPublicSlot),
    minutes: sanitized.requestedMinutes,
    sessionCount: sanitized.sessions.length,
    sessionSelectionMode: hunt.sessionSelectionMode,
    expiresAt: isoFromMillis(sanitized.expiresAtMs),
    ...(sanitized.classHuntCompensation ? {
      classHuntCompensation: { ...sanitized.classHuntCompensation },
    } : subjectRate ? {
      // No class snapshot: approval pays the package subject price x level.
      subjectRate: { ...subjectRate, teacherLevel },
    } : {}),
    teacherRequirements: hunt.teacherRequirements,
    ...(hunt.studentAudience ? { studentAudience: hunt.studentAudience } : {}),
    ...(hunt.note ? { note: hunt.note } : {}),
    // Shown before claiming so the tutor knows pay is reduced by this %.
    ...(hunt.promoDiscountPercent !== undefined ? { promoDiscountPercent: hunt.promoDiscountPercent } : {}),
    ...curriculum,
    ...(requirementMatch === undefined ? {} : { requirementMatch }),
  }
}

/**
 * A recently taken offer, so tutors know it is gone. It carries no pay figure,
 * no student data and only the claiming tutor's public nickname (never a name).
 */
function serializeTeacherClaimedHunt(hunt: StoredClassHunt, viewerTeacherId: string, nickname: string) {
  const sanitized = sanitizeClassHuntForTeacher({
    id: hunt.id,
    status: hunt.status,
    subjectName: hunt.subjectName,
    requestedMinutes: hunt.requestedMinutes,
    sessions: hunt.sessions,
    expiresAtMs: hunt.expiresAtMs,
  })
  if (!sanitized) return null
  return {
    id: sanitized.id,
    status: 'claimed' as const,
    subject: { id: hunt.subjectId, name: sanitized.subjectName },
    slots: sanitized.sessions.map(classHuntPublicSlot),
    minutes: sanitized.requestedMinutes,
    sessionCount: sanitized.sessions.length,
    sessionSelectionMode: hunt.sessionSelectionMode,
    teacherRequirements: hunt.teacherRequirements,
    ...(hunt.studentAudience ? { studentAudience: hunt.studentAudience } : {}),
    ...(hunt.note ? { note: hunt.note } : {}),
    ...(hunt.promoDiscountPercent !== undefined ? { promoDiscountPercent: hunt.promoDiscountPercent } : {}),
    ...(hunt.claimedAtMs ? { claimedAt: isoFromMillis(hunt.claimedAtMs) } : {}),
    ...(nickname ? { claimedTeacherCode: nickname } : {}),
    claimedByMe: Boolean(hunt.claimedByTeacherId) && hunt.claimedByTeacherId === viewerTeacherId,
    // "Nhả lớp" is offered to the claiming tutor until 2 hours before lesson 1.
    ...(hunt.claimedByTeacherId === viewerTeacherId && classHuntReleaseDeadlineMs(hunt.sessions) !== null
      ? { releaseDeadline: isoFromMillis(classHuntReleaseDeadlineMs(hunt.sessions)!) }
      : {}),
    ...(hunt.claimedByTeacherId === viewerTeacherId && hunt.releaseRequest?.teacherId === viewerTeacherId
      ? { releaseRequest: serializeReleaseRequest(hunt.releaseRequest) }
      : {}),
  }
}

function isLookupOnlyPreviewRequest(data: Record<string, unknown>): boolean {
  return data.subjectId === undefined
    && data.startDate === undefined
    && data.weekdays === undefined
    && data.startTime === undefined
    && data.minutes === undefined
    && data.weeklySlots === undefined
    && data.teacherRequirements === undefined
    && data.studentAudience === undefined
    && data.note === undefined
    && data.promoDiscountPercent === undefined
    && data.sessionCount === undefined
    && data.sessionSelectionMode === undefined
    // A supplied rate is never a harmless lookup-only field: even a malformed
    // or otherwise incomplete draft is an explicit attempt to use the
    // payroll-sensitive path and must pass the admin-only gate below.
    && !hasRequestedClassHuntCompensation(data)
}

async function classHuntLookupPreview(data: Record<string, unknown>) {
  const found = await findIndividualStudentByCode(data.studentCode)
  const student = found.data as ClassHuntStudentLike
  const baseEligible = isActiveIndividualOnlineStudent(student)
  const warnings: string[] = []
  let bookings: ClassHuntBookingLike[] | undefined = []
  if (baseEligible) {
    const bookingsSnapshot = await db.collection('bookingRequests')
      .where('studentId', '==', found.id)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
      .get()
    if (bookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT) {
      bookings = undefined
      warnings.push('Lịch học viên quá lớn để tính chính xác quỹ đang giữ khi tra cứu. Hệ thống sẽ đối soát lại an toàn trước khi đăng lớp.')
    } else {
      bookings = await settleBookingsForFunds(bookingsSnapshot.docs.map((document) => ({
        id: document.id,
        ...document.data(),
      } as ClassHuntBookingLike)))
    }
  }
  const subjects = lookupSubjects(student, baseEligible, bookings)
  const eligibleForHunt = baseEligible && subjects.length > 0
  if (!baseEligible) {
    warnings.push('Săn lớp chỉ áp dụng cho học viên 1 kèm 1 online đang hoạt động.')
  } else if (subjects.length === 0) {
    warnings.push('Học viên chưa có gói môn còn hiệu lực để mở yêu cầu lớp.')
  }
  return {
    student: serializeLookupStudent(found.id, student, eligibleForHunt),
    subjects,
    slots: [],
    eligibleTeachers: [],
    ...(warnings.length > 0 ? { warnings } : {}),
  }
}

async function buildOperatorContext(data: Record<string, unknown>, nowMs: number) {
  const selectedStudentId = safeId(
    data.studentId,
    'CLASS_HUNT_STUDENT_SELECTION_INVALID',
    'Học viên đã chọn không hợp lệ. Vui lòng kiểm tra lại mã học viên.',
  )
  const found = await findIndividualStudentByCode(data.studentCode)
  if (found.id !== selectedStudentId) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_STUDENT_SELECTION_CHANGED',
      'Mã học viên vừa trỏ sang hồ sơ khác. Vui lòng kiểm tra lại trước khi đăng lớp.',
    )
  }
  const student = found.data as ClassHuntStudentLike & DocumentData
  const requestedSubjectId = safeId(data.subjectId, 'CLASS_HUNT_SUBJECT_ID_INVALID', 'Gói học đã chọn không hợp lệ.')
  const { subjectName } = assertStudentCanBeHunted(student, requestedSubjectId)
  const [studentBookingsSnapshot, groupMemberBookingsSnapshot] = await Promise.all([
    db.collection('bookingRequests')
      .where('studentId', '==', found.id)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
      .get(),
    db.collection('bookingRequests')
      .where('groupClassMemberIds', 'array-contains', found.id)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
      .get(),
  ])
  if (studentBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT
    || groupMemberBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT) {
    logger.warn('Class hunt operator student booking scan reached its safety bound', {
      studentId: found.id,
    })
    throw error(
      'failed-precondition',
      'CLASS_HUNT_BOOKING_SCAN_LIMIT',
      'Lịch học viên đang quá lớn để đối soát an toàn. Vui lòng liên hệ quản trị viên.',
    )
  }
  const studentBookings = studentBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike))
  const studentScheduleBookings = deduplicateBookings(
    studentBookings,
    groupMemberBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike)),
  )
  const draft = draftFromRequest(data, found.id, student, await settleBookingsForFunds(studentBookings), nowMs)
  // `draftFromRequest` validates the same canonical subject ID. Keep this
  // fail-closed assertion in case that helper is later refactored.
  if (draft.subjectId !== requestedSubjectId) {
    throw error('failed-precondition', 'CLASS_HUNT_SUBJECT_NOT_ELIGIBLE', 'Gói học đã chọn không còn hợp lệ.')
  }
  assertNoStudentScheduleConflict(found.id, draft.sessions, studentScheduleBookings)
  return {
    draft,
    student,
    subjectName,
    studentBookings,
    studentScheduleBookings,
  }
}

/**
 * Class Hunting deliberately ignores declared availability, subject tags,
 * profile completeness and teaching format. Every active tutor sees the offer;
 * only the operator's explicit teacher-type/gender request narrows who can
 * claim it. The count reads every active profile (no display cap).
 */
async function countClassHuntAudience(
  requirements: ClassHuntTeacherRequirements,
): Promise<{ activeTeacherCount: number; matchingTeacherCount: number }> {
  // Single-field equality: served by the automatic index, no composite index.
  const snapshot = await db.collection('teachers')
    .where('status', '==', 'active')
    .select('status', 'isTester', 'country', 'teacherGrade', 'gender', 'teachingFormats')
    .get()
  return classHuntTeacherAudience(snapshot.docs.map((document) => document.data() as ClassHuntTeacherLike), requirements)
}

function assertMatchingClassHuntTeacherCount(count: number): void {
  if (count > 0) return
  throw error(
    'failed-precondition',
    'CLASS_HUNT_NO_MATCHING_TEACHER',
    'Không có gia sư đang hoạt động nào phù hợp yêu cầu đã chọn (Lớp Offline cần gia sư có hồ sơ "Gia sư offline"; loại giáo viên/giới tính). Hãy nới yêu cầu rồi đăng lại.',
  )
}

export const previewClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  // Keep one lightweight instance ready for the read-only code lookup. A
  // cold-start capacity failure otherwise aborts the browser's OPTIONS
  // request before the callable can return a useful validation result.
  minInstances: 1,
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const data = (request.data || {}) as Record<string, unknown>
  if (isLookupOnlyPreviewRequest(data)) return classHuntLookupPreview(data)
  if (hasRequestedClassHuntCompensation(data) && actor.role !== 'admin') {
    logger.warn('Non-admin attempted to preview a rate-bearing class hunt', {
      actorUid: actor.uid,
      actorRole: actor.role,
    })
    throw error(
      'permission-denied',
      'CLASS_HUNT_COMPENSATION_ADMIN_REQUIRED',
      'Chỉ Admin được tạo CLASS HUNTING có đơn giá riêng.',
    )
  }
  const nowMs = Date.now()
  const context = await buildOperatorContext(data, nowMs)
  assertPromoClassPayable(context.draft, context.student)
  const { activeTeacherCount, matchingTeacherCount } = await countClassHuntAudience(context.draft.teacherRequirements)
  const warnings = matchingTeacherCount === 0
    ? ['Không có gia sư đang hoạt động nào phù hợp yêu cầu đã chọn (Lớp Offline cần gia sư có hồ sơ "Gia sư offline"; loại giáo viên/giới tính). Hãy nới yêu cầu rồi đăng lại.']
    : []
  // Subject price is payroll-adjacent; mirror the class-rate policy and show
  // it only to a system admin.
  const subjectRate = actor.role === 'admin'
    ? classHuntSubjectRate(context.student, context.draft.subjectId)
    : null
  return {
    student: serializeLookupStudent(context.draft.studentId, context.student, true),
    subjects: lookupSubjects(context.student, true),
    subject: { id: context.draft.subjectId, name: context.subjectName },
    ...(subjectRate ? { subjectRate } : {}),
    slots: context.draft.sessions.map(classHuntPublicSlot),
    ...(context.draft.classHuntCompensation ? {
      classHuntCompensation: { ...context.draft.classHuntCompensation },
    } : {}),
    // Preserve this field for older clients without using it to preselect or
    // reserve a tutor. Every active tutor sees the offer; claim re-checks.
    eligibleTeachers: [],
    matchingTeacherCount,
    activeTeacherCount,
    teacherRequirements: context.draft.teacherRequirements,
    ...(context.draft.studentAudience ? { studentAudience: context.draft.studentAudience } : {}),
    ...(context.draft.note ? { note: context.draft.note } : {}),
    ...(context.draft.promoDiscountPercent !== undefined ? { promoDiscountPercent: context.draft.promoDiscountPercent } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
  }
})

export const publishClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const data = (request.data || {}) as Record<string, unknown>
  if (hasRequestedClassHuntCompensation(data) && actor.role !== 'admin') {
    logger.warn('Non-admin attempted to publish a rate-bearing class hunt', {
      actorUid: actor.uid,
      actorRole: actor.role,
    })
    throw error(
      'permission-denied',
      'CLASS_HUNT_COMPENSATION_ADMIN_REQUIRED',
      'Chỉ Admin được tạo CLASS HUNTING có đơn giá riêng.',
    )
  }
  const clientRequestId = requireClassHuntClientRequestId(data.clientRequestId)
  const existing = await existingPublishedHuntForRetry(actor.uid, clientRequestId, data)
  if (existing) return { hunt: serializeAdminHunt(existing, Date.now(), actor.role === 'admin') }
  const nowMs = Date.now()
  const context = await buildOperatorContext(data, nowMs)
  assertPromoClassPayable(context.draft, context.student)
  const { activeTeacherCount, matchingTeacherCount } = await countClassHuntAudience(context.draft.teacherRequirements)
  assertMatchingClassHuntTeacherCount(matchingTeacherCount)
  const publishRequestRef = db.collection(CLASS_HUNT_PUBLISH_REQUESTS_COLLECTION)
    .doc(classHuntPublishRequestDocumentId(actor.uid, clientRequestId))
  const newHuntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(createClassHuntId())
  const auditRef = db.collection('adminLogs').doc()
  const notificationRef = db.collection('notifications').doc()

  const result = await db.runTransaction(async (transaction) => {
    const requestSnapshot = await transaction.get(publishRequestRef)
    if (requestSnapshot.exists) {
      const previous = requestSnapshot.data() || {}
      if (typeof previous.huntId !== 'string') {
        throw error('already-exists', 'CLASS_HUNT_PUBLISH_IDEMPOTENCY_CONFLICT', 'Mã gửi lớp này đã được dùng với nội dung khác.')
      }
      const previousHuntSnapshot = await transaction.get(db.collection(CLASS_HUNTS_COLLECTION).doc(previous.huntId))
      if (!previousHuntSnapshot.exists) {
        throw error('failed-precondition', 'CLASS_HUNT_PUBLISH_TARGET_MISSING', 'Yêu cầu đăng lớp cũ không còn dữ liệu để khôi phục.')
      }
      const previousHunt = requireStoredHunt(previousHuntSnapshot.id, previousHuntSnapshot.data() || {})
      if (!classHuntPublishRetryMatches(publishRetryData(data, previousHunt), previousHunt)) {
        throw error('already-exists', 'CLASS_HUNT_PUBLISH_IDEMPOTENCY_CONFLICT', 'Mã gửi lớp này đã được dùng với nội dung khác.')
      }
      return previousHunt
    }

    const studentRef = db.collection('students').doc(context.draft.studentId)
    const studentSnapshot = await transaction.get(studentRef)
    if (!studentSnapshot.exists) throw error('not-found', 'CLASS_HUNT_STUDENT_NOT_FOUND', 'Học viên vừa không còn tồn tại.')
    const student = studentSnapshot.data() as ClassHuntStudentLike & DocumentData
    const [studentBookingsSnapshot, groupMemberBookingsSnapshot] = await Promise.all([
      transaction.get(
        db.collection('bookingRequests')
          .where('studentId', '==', context.draft.studentId)
          .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1),
      ),
      transaction.get(
        db.collection('bookingRequests')
          .where('groupClassMemberIds', 'array-contains', context.draft.studentId)
          .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1),
      ),
    ])
    if (studentBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT
      || groupMemberBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT) {
      throw error(
        'failed-precondition',
        'CLASS_HUNT_BOOKING_SCAN_LIMIT',
        'Lịch học viên đang quá lớn để đối soát an toàn. Vui lòng liên hệ quản trị viên.',
      )
    }
    const studentBookings = studentBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike))
    const studentScheduleBookings = deduplicateBookings(
      studentBookings,
      groupMemberBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike)),
    )
    // Re-resolve all-remaining inside the transaction. A booking or package
    // change after preview must never let a stale browser plan overbook the
    // subject ledger.
    const transactionNowMs = Date.now()
    const draft = draftFromRequest(
      data,
      context.draft.studentId,
      student,
      await settleBookingsForFunds(studentBookings, transaction),
      transactionNowMs,
    )
    const { subjectName } = assertStudentCanBeHunted(student, draft.subjectId)
    assertPromoClassPayable(draft, student)
    assertNoStudentScheduleConflict(context.draft.studentId, draft.sessions, studentScheduleBookings)

    const expiresAtMs = transactionNowMs + draft.expiresInMinutes * 60_000
    const fingerprint = classHuntPublishFingerprint(draft)
    const hunt = {
      schemaVersion: CLASS_HUNT_SCHEMA_VERSION,
      coursePromoDefaultApplied: !Object.prototype.hasOwnProperty.call(data, 'promoDiscountPercent'),
      kind: 'class_hunt',
      status: 'open' as const,
      studentId: context.draft.studentId,
      studentCode: cleanText(student.code, 80),
      studentName: cleanText(student.name, 160),
      subjectId: draft.subjectId,
      subjectName,
      startDate: draft.startDate,
      selectedDays: draft.selectedDays,
      requestedStart: draft.requestedStart,
      requestedMinutes: draft.requestedMinutes,
      sessionCount: draft.sessionCount,
      sessionSelectionMode: draft.sessionSelectionMode,
      sessions: draft.sessions,
      ...(draft.weeklySlots ? { weeklySlots: draft.weeklySlots } : {}),
      teacherRequirements: draft.teacherRequirements,
      ...(draft.studentAudience ? { studentAudience: draft.studentAudience } : {}),
      ...(draft.note ? { note: draft.note } : {}),
      ...(draft.promoDiscountPercent !== undefined ? { promoDiscountPercent: draft.promoDiscountPercent } : {}),
      eligibleTeacherCount: matchingTeacherCount,
      activeTeacherCount,
      ...(draft.classHuntCompensation ? {
        classHuntCompensation: { ...draft.classHuntCompensation },
      } : {}),
      expiresAt: serverTimestampMillis(expiresAtMs),
      expiresAtMs,
      publishedByUid: actor.uid,
      publishedByName: actor.displayName,
      createdAt: FieldValue.serverTimestamp(),
      createdAtMs: transactionNowMs,
      updatedAt: FieldValue.serverTimestamp(),
      bookingIds: [],
    }
    transaction.create(newHuntRef, hunt)
    transaction.create(publishRequestRef, {
      schemaVersion: CLASS_HUNT_SCHEMA_VERSION,
      kind: 'class_hunt_publish_request',
      actorUid: actor.uid,
      clientRequestId,
      fingerprint,
      huntId: newHuntRef.id,
      createdAt: FieldValue.serverTimestamp(),
    })
    transaction.create(auditRef, {
      adminId: actor.uid,
      actorUid: actor.uid,
      actorRole: actor.role,
      action: 'PUBLISH_CLASS_HUNT',
      targetType: 'classHunt',
      targetId: newHuntRef.id,
      changes: {
        studentId: context.draft.studentId,
        subjectId: draft.subjectId,
        sessionCount: draft.sessionCount,
        sessionSelectionMode: draft.sessionSelectionMode,
        requestedMinutes: draft.requestedMinutes,
        expiresAtMs,
        eligibleTeacherCount: matchingTeacherCount,
        classHuntCompensation: draft.classHuntCompensation || null,
        studentAudience: draft.studentAudience || null,
        note: draft.note || null,
        promoDiscountPercent: draft.promoDiscountPercent ?? null,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    // Existing notification rules deliberately expose all teacher-targeted
    // documents to active teachers. Keep this broadcast generic: it grants no
    // access and contains no student, class, subject, or schedule information.
    transaction.create(notificationRef, {
      title: 'Có lớp mới đang chờ nhận',
      content: 'Có yêu cầu Class Hunting mới trên hệ thống. Vào mục CLASS HUNTING để xem môn học, lịch và nhận lớp nếu phù hợp với bạn.',
      color: 'sky',
      iconName: 'Calendar',
      kind: 'class_hunt_available',
      targetType: 'teachers',
      targetIds: [],
      senderId: 'system:class-hunt',
      senderName: 'Hệ thống 123English',
      createdAt: FieldValue.serverTimestamp(),
      readBy: [],
    })
    return requireStoredHunt(newHuntRef.id, {
      ...hunt,
      createdAtMs: transactionNowMs,
    })
  })

  logger.info('Class hunt published', { huntId: result.id, actorUid: actor.uid, sessionCount: result.sessions.length })
  return { hunt: serializeAdminHunt(result, Date.now(), actor.role === 'admin') }
})

function requireTeacherNotificationIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw error('invalid-argument', 'TEACHER_NOTIFICATION_IDS_INVALID', 'Danh sách thông báo không hợp lệ.')
  }
  const ids = value.map((item) => safeId(item, 'TEACHER_NOTIFICATION_IDS_INVALID', 'Danh sách thông báo không hợp lệ.'))
  if (new Set(ids).size !== ids.length) {
    throw error('invalid-argument', 'TEACHER_NOTIFICATION_IDS_INVALID', 'Danh sách thông báo không hợp lệ.')
  }
  return ids
}

/**
 * Firestore Rules intentionally keep notifications server-written. Teachers
 * therefore mark only their own eligible teacher notifications through this
 * narrowly scoped callable instead of attempting a client-side update that
 * Rules reject.
 */
export const markTeacherNotificationsRead = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 30,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw error('unauthenticated', 'CLASS_HUNT_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để cập nhật thông báo.')
  const notificationIds = requireTeacherNotificationIds(request.data?.notificationIds)
  const [userSnapshot] = await Promise.all([
    db.collection('users').doc(uid).get(),
  ])
  const user = userSnapshot.data() || {}
  const teacherId = safeId(user.teacherId, 'CLASS_HUNT_TEACHER_LINK_INVALID', 'Tài khoản gia sư chưa được liên kết đúng hồ sơ.')
  if (user.role !== 'teacher') {
    throw error('permission-denied', 'CLASS_HUNT_TEACHER_REQUIRED', 'Chỉ gia sư có thể cập nhật thông báo của mình.')
  }
  const teacherSnapshot = await db.collection('teachers').doc(teacherId).get()
  const teacher = teacherSnapshot.data() || {}
  if (!teacherSnapshot.exists || !hasCanonicalClassHuntTeacherLogin({
    teacherId,
    uid,
    teacherLoginAccountUid: teacher.loginAccountUid,
    userTeacherId: user.teacherId,
    userRole: user.role,
  })) {
    throw error('permission-denied', 'CLASS_HUNT_TEACHER_IDENTITY_INVALID', 'Liên kết tài khoản gia sư không còn hợp lệ.')
  }

  const refs = notificationIds.map((notificationId) => db.collection('notifications').doc(notificationId))
  const snapshots = await db.getAll(...refs)
  const batch = db.batch()
  let updated = 0
  snapshots.forEach((snapshot) => {
    if (!snapshot.exists) return
    const notification = snapshot.data() || {}
    const targetIds = Array.isArray(notification.targetIds)
      ? notification.targetIds.filter((value): value is string => typeof value === 'string')
      : []
    if (notification.targetType !== 'teachers' || (targetIds.length > 0 && !targetIds.includes(teacherId))) {
      throw error('permission-denied', 'TEACHER_NOTIFICATION_TARGET_INVALID', 'Thông báo không thuộc tài khoản gia sư này.')
    }
    batch.update(snapshot.ref, { readBy: FieldValue.arrayUnion(teacherId) })
    updated += 1
  })
  if (updated > 0) await batch.commit()
  return { updated }
})

export const cancelClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 30,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const huntId = safeId(request.data?.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)
  const auditRef = db.collection('adminLogs').doc()
  const nowMs = Date.now()
  const hunt = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(huntRef)
    if (!snapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Không tìm thấy lớp săn.')
    const current = requireStoredHunt(snapshot.id, snapshot.data() || {})
    if (current.status === 'claimed') {
      throw error('failed-precondition', 'CLASS_HUNT_ALREADY_CLAIMED', 'Lớp đã được nhận nên không thể hủy.')
    }
    if (current.status === 'cancelled') return current
    transaction.update(huntRef, {
      status: 'cancelled',
      cancelledByUid: actor.uid,
      cancelledAt: FieldValue.serverTimestamp(),
      cancelledAtMs: nowMs,
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.create(auditRef, {
      adminId: actor.uid,
      actorUid: actor.uid,
      actorRole: actor.role,
      action: 'CANCEL_CLASS_HUNT',
      targetType: 'classHunt',
      targetId: current.id,
      changes: { previousStatus: current.status },
      createdAt: FieldValue.serverTimestamp(),
    })
    return { ...current, status: 'cancelled' as const, cancelledByUid: actor.uid, cancelledAtMs: nowMs }
  })
  return { hunt: serializeAdminHunt(hunt, Date.now(), actor.role === 'admin') }
})

/**
 * Hide a cancelled or expired offer from the operator list ("Xoá"). This is a
 * soft delete: the hunt document, its publish-request idempotency record and
 * the audit trail stay, so nothing that references the hunt can break.
 */
export const archiveClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 30,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const huntId = safeId(request.data?.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)
  const auditRef = db.collection('adminLogs').doc()
  const hunt = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(huntRef)
    if (!snapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Không tìm thấy lớp săn.')
    const current = requireStoredHunt(snapshot.id, snapshot.data() || {})
    if (current.archivedAtMs !== undefined) return current
    const nowMs = Date.now()
    const effectiveStatus = effectiveClassHuntStatus(current, nowMs)
    const decision = classHuntArchiveDecision(effectiveStatus)
    if (decision === 'claimed') {
      throw error('failed-precondition', 'CLASS_HUNT_ARCHIVE_CLAIMED', 'Lớp đã có gia sư nhận nên không thể xoá.')
    }
    if (decision === 'open') {
      throw error('failed-precondition', 'CLASS_HUNT_ARCHIVE_OPEN', 'Lớp đang mở. Hãy hủy yêu cầu trước khi xoá.')
    }
    transaction.update(huntRef, {
      // An expired offer can still say "open" in storage; close it for good so
      // no claim path can ever reach a hidden offer.
      ...(current.status === 'open' ? { status: 'expired' } : {}),
      archivedAt: FieldValue.serverTimestamp(),
      archivedAtMs: nowMs,
      archivedByUid: actor.uid,
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.create(auditRef, {
      adminId: actor.uid,
      actorUid: actor.uid,
      actorRole: actor.role,
      action: 'ARCHIVE_CLASS_HUNT',
      targetType: 'classHunt',
      targetId: current.id,
      changes: {
        effectiveStatus,
        studentId: current.studentId,
        subjectId: current.subjectId,
        sessionCount: current.sessions.length,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    return {
      ...current,
      status: current.status === 'open' ? 'expired' as const : current.status,
      archivedAtMs: nowMs,
    }
  })
  return { hunt: serializeAdminHunt(hunt, Date.now(), actor.role === 'admin'), archived: true }
})

/**
 * A promo % change on an open offer must keep it claimable: a promo needs a
 * VND package price, a custom-rate offer can't become a promo, and a smaller
 * discount (dearer diamonds) must still fit the student's spendable fund at the
 * same standard rate the offer was sized with.
 */
async function assertPromoChangeAllowed(
  transaction: Transaction,
  hunt: StoredClassHunt,
  nextPromo: number | undefined,
): Promise<void> {
  if (nextPromo !== undefined && hunt.classHuntCompensation) {
    throw error('failed-precondition', 'CLASS_HUNT_PROMO_WITH_CUSTOM_RATE', 'Lớp này đang dùng đơn giá riêng nên không chuyển thành lớp ưu đãi được. Hãy Huỷ rồi Đăng lại.')
  }
  const studentSnapshot = await transaction.get(db.collection('students').doc(hunt.studentId))
  if (!studentSnapshot.exists) throw error('not-found', 'CLASS_HUNT_STUDENT_NOT_FOUND', 'Học viên của lớp không còn tồn tại.')
  const student = studentSnapshot.data() as ClassHuntStudentLike
  if (nextPromo !== undefined) {
    const rate = classHuntSubjectRate(student, hunt.subjectId)
    try {
      classHuntPromoCompensation({
        pricePerMinute: rate?.pricePerMinute ?? 0,
        currency: rate?.currency ?? '',
        teacherLevel: 1,
        discountPercent: nextPromo,
      })
    } catch (cause) {
      if (cause instanceof ClassHuntValidationError) throw error('failed-precondition', cause.reason, cause.message)
      throw cause
    }
  }
  const previousRate = classHuntPromoPointsPer25Minutes(CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES, hunt.promoDiscountPercent)
  const nextRate = classHuntPromoPointsPer25Minutes(CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES, nextPromo)
  if (nextRate <= previousRate) return
  const bookingsSnapshot = await transaction.get(
    db.collection('bookingRequests')
      .where('studentId', '==', hunt.studentId)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1),
  )
  if (bookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT) {
    throw error('failed-precondition', 'CLASS_HUNT_BOOKING_SCAN_LIMIT', 'Lịch học viên đang quá lớn để đối soát an toàn. Vui lòng liên hệ quản trị viên.')
  }
  const bookings = await settleBookingsForFunds(
    bookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike)),
    transaction,
  )
  const availability = classHuntSubjectAvailability({ student, subjectId: hunt.subjectId, bookings })
  if (!availability) return
  const affordable = affordableClassHuntSessionCount(availability.availablePoints, hunt.requestedMinutes, nextRate)
  if (affordable < hunt.sessions.length) {
    throw error(
      'failed-precondition',
      'CLASS_HUNT_PROMO_CHANGE_NOT_AFFORDABLE',
      `${classHuntFundSummary(availability, hunt.requestedMinutes, nextRate)} Mức giảm mới chỉ đủ ${affordable}/${hunt.sessions.length} buổi. Hãy giữ mức giảm cao hơn hoặc Huỷ rồi Đăng lại với ít buổi hơn.`,
    )
  }
}

/**
 * Edit an open offer's note, teacher requirement, learner audience and promo
 * discount. Schedule and session count are immutable once published. The
 * promo % may change while the offer is still open: pay and diamonds are only
 * frozen onto bookings at claim, and the claim transaction re-reads the hunt.
 */
export const updateClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 30,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const data = (request.data || {}) as Record<string, unknown>
  const huntId = safeId(data.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  let note: string
  let teacherRequirements: ClassHuntTeacherRequirements
  // Optional so an older cached client (note + requirements only) keeps the
  // stored audience untouched; a supplied value is strict.
  let studentAudience: ClassHuntStudentAudience | undefined
  // Older cached clients omit the key and keep the stored promo untouched;
  // null / '' turns the offer back into a regular class.
  const promoSupplied = Object.prototype.hasOwnProperty.call(data, 'promoDiscountPercent')
  let promoDiscountPercent: number | undefined
  try {
    note = normalizeClassHuntNote(data.note)
    teacherRequirements = normalizeClassHuntTeacherRequirements(data.teacherRequirements)
    studentAudience = normalizeClassHuntStudentAudience(data.studentAudience)
    promoDiscountPercent = promoSupplied ? normalizeClassHuntPromoDiscount(data.promoDiscountPercent) : undefined
  } catch (cause) {
    if (cause instanceof ClassHuntValidationError) throw error('invalid-argument', cause.reason, cause.message)
    throw cause
  }
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)
  // An older cached admin page sends requirements without the class format;
  // keep the stored Online/Offline choice instead of silently resetting it.
  const formatSupplied = !!data.teacherRequirements
    && typeof data.teacherRequirements === 'object'
    && (data.teacherRequirements as Record<string, unknown>).teachingFormat !== undefined
  if (!formatSupplied) {
    const existing = await huntRef.get()
    const storedRequirements = (existing.data() || {}).teacherRequirements as Record<string, unknown> | undefined
    if (storedRequirements?.teachingFormat === 'offline') {
      const storedAddress = typeof storedRequirements.teachingAddress === 'string'
        ? storedRequirements.teachingAddress
        : ''
      teacherRequirements = {
        ...teacherRequirements,
        teachingFormat: 'offline',
        ...(storedAddress ? { teachingAddress: storedAddress } : {}),
      }
    }
  }
  const { activeTeacherCount, matchingTeacherCount } = await countClassHuntAudience(teacherRequirements)
  assertMatchingClassHuntTeacherCount(matchingTeacherCount)
  const auditRef = db.collection('adminLogs').doc()
  const hunt = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(huntRef)
    if (!snapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Không tìm thấy lớp săn.')
    const current = requireStoredHunt(snapshot.id, snapshot.data() || {})
    if (current.archivedAtMs !== undefined || effectiveClassHuntStatus(current, Date.now()) !== 'open') {
      throw error('failed-precondition', 'CLASS_HUNT_NOT_OPEN', 'Lớp không còn mở (đã có gia sư nhận, đã hủy hoặc hết hạn) nên không sửa được.')
    }
    const nextPromo = promoSupplied ? promoDiscountPercent : current.promoDiscountPercent
    const promoChanged = nextPromo !== current.promoDiscountPercent
    if (promoChanged) {
      await assertPromoChangeAllowed(transaction, current, nextPromo)
    }
    transaction.update(huntRef, {
      note: note ? note : FieldValue.delete(),
      teacherRequirements,
      ...(studentAudience ? { studentAudience } : {}),
      ...(promoChanged
        ? { promoDiscountPercent: nextPromo !== undefined ? nextPromo : FieldValue.delete() }
        : {}),
      eligibleTeacherCount: matchingTeacherCount,
      activeTeacherCount,
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.create(auditRef, {
      adminId: actor.uid,
      actorUid: actor.uid,
      actorRole: actor.role,
      action: 'UPDATE_CLASS_HUNT',
      targetType: 'classHunt',
      targetId: current.id,
      changes: {
        before: {
          note: current.note || null,
          teacherRequirements: current.teacherRequirements,
          studentAudience: current.studentAudience || null,
          promoDiscountPercent: current.promoDiscountPercent ?? null,
        },
        after: {
          note: note || null,
          teacherRequirements,
          studentAudience: studentAudience || current.studentAudience || null,
          promoDiscountPercent: nextPromo ?? null,
        },
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    const { note: _previousNote, promoDiscountPercent: _previousPromo, ...rest } = current
    void _previousNote
    void _previousPromo
    return {
      ...rest,
      ...(note ? { note } : {}),
      ...(nextPromo !== undefined ? { promoDiscountPercent: nextPromo } : {}),
      teacherRequirements,
      ...(studentAudience ? { studentAudience } : {}),
      eligibleTeacherCount: matchingTeacherCount,
      activeTeacherCount,
    }
  })
  return { hunt: serializeAdminHunt(hunt, Date.now(), actor.role === 'admin') }
})

type VisibleClassHunt = {
  hunt: StoredClassHunt
  subjectRate: ClassHuntSubjectRate | null
  curriculum: ReturnType<typeof classHuntCurriculumLinks>
}

/**
 * The tutor feed lists every open, unexpired offer. It reads no booking, fund,
 * contract or profile data: none of those may hide a class. The claim
 * transaction alone decides whether this tutor can take it.
 */
async function loadOpenClassHuntsForTeacher(nowMs: number): Promise<VisibleClassHunt[]> {
  const snapshot = await db.collection(CLASS_HUNTS_COLLECTION)
    // One automatically indexed range keeps TTL-expired documents out of the
    // scan without introducing a status + expiry composite index.
    .where('expiresAtMs', '>', nowMs)
    .orderBy('expiresAtMs', 'asc')
    .limit(CLASS_HUNT_OPEN_SCAN_LIMIT)
    .get()
  const open: StoredClassHunt[] = []
  for (const document of snapshot.docs) {
    try {
      const hunt = requireStoredHunt(document.id, document.data() || {})
      if (effectiveClassHuntStatus(hunt, nowMs) === 'open') open.push(hunt)
    } catch {
      // Invalid offers are not safe to expose.
    }
    if (open.length === CLASS_HUNT_TEACHER_LIST_LIMIT) break
  }
  if (snapshot.size === CLASS_HUNT_OPEN_SCAN_LIMIT) {
    logger.warn('Class hunt open scan reached its safety bound', { returned: open.length })
  }

  // Student documents only supply the display pay rate (subject price x level)
  // and the package textbook links.
  const studentIds = [...new Set(open.map((hunt) => hunt.studentId))]
  const students = new Map<string, ClassHuntStudentLike>()
  for (let index = 0; index < studentIds.length; index += FIRESTORE_GET_ALL_CHUNK) {
    const refs = studentIds
      .slice(index, index + FIRESTORE_GET_ALL_CHUNK)
      .map((studentId) => db.collection('students').doc(studentId))
    const snapshots = await db.getAll(...refs)
    snapshots.forEach((studentSnapshot) => {
      if (studentSnapshot.exists) students.set(studentSnapshot.id, studentSnapshot.data() as ClassHuntStudentLike)
    })
  }
  return open.map((hunt) => {
    const student = students.get(hunt.studentId)
    return {
      hunt,
      subjectRate: student ? classHuntSubjectRate(student, hunt.subjectId) : null,
      curriculum: student ? classHuntCurriculumLinks(student, hunt.subjectId) : {},
    }
  })
}

/** Offers claimed in the last few days; one automatically indexed range, no composite index. */
async function loadRecentClaimedClassHunts(nowMs: number): Promise<StoredClassHunt[]> {
  const snapshot = await db.collection(CLASS_HUNTS_COLLECTION)
    .where('claimedAtMs', '>=', nowMs - CLASS_HUNT_RECENT_CLAIMED_DAYS * 24 * 60 * 60_000)
    .orderBy('claimedAtMs', 'desc')
    .limit(CLASS_HUNT_RECENT_CLAIMED_LIMIT)
    .get()
  const claimed: StoredClassHunt[] = []
  for (const document of snapshot.docs) {
    try {
      const hunt = requireStoredHunt(document.id, document.data() || {})
      if (hunt.status === 'claimed') claimed.push(hunt)
    } catch {
      // Invalid offers are not safe to expose.
    }
  }
  return claimed
}

export const listClassHunts = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw error('unauthenticated', 'CLASS_HUNT_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để xem lớp săn.')
  const scope = request.data?.scope
  const requestedStatus = request.data?.status
  if (requestedStatus !== undefined && requestedStatus !== 'open' && requestedStatus !== 'claimed' && requestedStatus !== 'cancelled' && requestedStatus !== 'expired') {
    throw error('invalid-argument', 'CLASS_HUNT_STATUS_INVALID', 'Trạng thái lớp săn không hợp lệ.')
  }
  const userSnapshot = await db.collection('users').doc(uid).get()
  const user = userSnapshot.data() || {}
  const nowMs = Date.now()

  if (isOperatorRole(user.role)) {
    if (scope !== 'admin') throw error('permission-denied', 'CLASS_HUNT_SCOPE_INVALID', 'Học vụ chỉ được xem danh sách quản trị lớp săn.')
    // Do not combine status + ordering: that would add a Firestore composite
    // index, which this backend-only MVP deliberately avoids.
    const [snapshot, pendingReleaseSnapshot] = await Promise.all([
      db.collection(CLASS_HUNTS_COLLECTION).orderBy('createdAt', 'desc').limit(CLASS_HUNT_ADMIN_LIST_LIMIT).get(),
      // "Nhả lớp" requests waiting for approval must never fall off the list
      // because the class is older than the newest 100 offers.
      db.collection(CLASS_HUNTS_COLLECTION).where('releaseRequestStatus', '==', 'pending').limit(CLASS_HUNT_ADMIN_LIST_LIMIT).get()
        .catch((pendingError) => {
          logger.warn('Pending class hunt release lookup failed', { error: String(pendingError) })
          return null
        }),
    ])
    const seenIds = new Set(snapshot.docs.map((document) => document.id))
    const extraDocs = (pendingReleaseSnapshot?.docs || []).filter((document) => !seenIds.has(document.id))
    const stored = [...snapshot.docs, ...extraDocs]
      .map((document) => {
        try { return requireStoredHunt(document.id, document.data() || {}) } catch { return null }
      })
      .filter((hunt): hunt is StoredClassHunt => hunt !== null)
      // "Xoá" only hides a cancelled/expired offer; the document and audit remain.
      .filter((hunt) => hunt.archivedAtMs === undefined)
      .filter((hunt) => !requestedStatus || effectiveClassHuntStatus(hunt, nowMs) === requestedStatus)
    let nicknames = new Map<string, TeacherNickname>()
    try {
      nicknames = await loadTeacherNicknames(stored.map((hunt) => hunt.claimedByTeacherId || ''))
    } catch (nicknameError) {
      // Display only: fall back to the nickname stored on the claim.
      logger.warn('Class hunt nickname lookup failed', { error: String(nicknameError) })
    }
    return { hunts: stored.map((hunt) => serializeAdminHunt(hunt, nowMs, user.role === 'admin', nicknames)) }
  }

  if (scope !== 'teacher') throw error('permission-denied', 'CLASS_HUNT_SCOPE_INVALID', 'Gia sư chỉ được xem lớp phù hợp của chính mình.')
  const teacherId = safeId(user.teacherId, 'CLASS_HUNT_TEACHER_LINK_INVALID', 'Tài khoản gia sư chưa được liên kết đúng hồ sơ.')
  const teacherSnapshot = await db.collection('teachers').doc(teacherId).get()
  const teacher = teacherIdentityFromDocuments(uid, user, teacherSnapshot.data())
  const level = teacherPayLevel(teacher.teacher)
  const [visible, recentClaimed] = await Promise.all([
    loadOpenClassHuntsForTeacher(nowMs),
    // The taken list is informational; it must never break the open feed.
    loadRecentClaimedClassHunts(nowMs).catch((claimedError) => {
      logger.warn('Recent claimed class hunt lookup failed', { error: String(claimedError) })
      return [] as StoredClassHunt[]
    }),
  ])
  let nicknames = new Map<string, TeacherNickname>()
  try {
    nicknames = await loadTeacherNicknames(recentClaimed
      .filter((hunt) => !hunt.claimedTeacherCode)
      .map((hunt) => hunt.claimedByTeacherId || ''))
  } catch (nicknameError) {
    logger.warn('Class hunt nickname lookup failed', { error: String(nicknameError) })
  }
  return {
    hunts: visible.map(({ hunt, subjectRate, curriculum }) => serializeTeacherHunt(
      hunt,
      subjectRate,
      level,
      // A hint only: the offer stays visible and clickable either way.
      teacher.teacher.isTester !== true && !classHuntTeacherRequirementMismatch(teacher.teacher, hunt.teacherRequirements),
      curriculum,
    )),
    claimedHunts: recentClaimed
      .map((hunt) => serializeTeacherClaimedHunt(hunt, teacher.teacherId, claimedTeacherNickname(hunt, nicknames)))
      .filter((hunt): hunt is NonNullable<ReturnType<typeof serializeTeacherClaimedHunt>> => hunt !== null),
  }
})

export const claimClassHunt = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw error('unauthenticated', 'CLASS_HUNT_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để nhận lớp.')
  const huntId = safeId(request.data?.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  const clientRequestId = requireClassHuntClientRequestId(request.data?.clientRequestId)
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)

  const result = await db.runTransaction(async (transaction: Transaction) => {
    const [huntSnapshot, userSnapshot] = await Promise.all([
      transaction.get(huntRef),
      transaction.get(db.collection('users').doc(uid)),
    ])
    if (!huntSnapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Lớp này không còn tồn tại.')
    const hunt = requireStoredHunt(huntSnapshot.id, huntSnapshot.data() || {})
    const user = userSnapshot.data() || {}
    const teacherId = safeId(user.teacherId, 'CLASS_HUNT_TEACHER_LINK_INVALID', 'Tài khoản gia sư chưa được liên kết đúng hồ sơ.')
    const teacherRef = db.collection('teachers').doc(teacherId)
    const teacherSnapshot = await transaction.get(teacherRef)
    const teacher = teacherIdentityFromDocuments(uid, user, teacherSnapshot.data())
    // A transaction can retry after contention. Check lifecycle from inside
    // the callback, then check it again immediately before writes below.
    const claimDecision = decideClassHuntClaim({
      status: hunt.status,
      expiresAtMs: hunt.expiresAtMs,
      claimedByTeacherId: hunt.claimedByTeacherId,
      requestedTeacherId: teacher.teacherId,
      nowMs: Date.now(),
    })
    if (claimDecision === 'idempotent') {
      return { hunt, bookingIds: hunt.bookingIds, idempotent: true }
    }
    if (claimDecision === 'already-claimed') {
      throw error('already-exists', 'CLASS_HUNT_ALREADY_CLAIMED', 'Lớp này vừa được một gia sư khác nhận trước.')
    }
    if (claimDecision === 'expired') {
      throw error('failed-precondition', 'CLASS_HUNT_EXPIRED', 'Lớp này đã hết hạn nhận.')
    }
    if (claimDecision !== 'claimable') {
      throw error('failed-precondition', 'CLASS_HUNT_NOT_OPEN', 'Lớp này không còn ở trạng thái chờ nhận.')
    }

    const studentRef = db.collection('students').doc(hunt.studentId)
    const contractsQuery = db.collection('contracts')
      .where('teacherId', '==', teacher.teacherId)
      .limit(CONTRACT_QUERY_LIMIT + 1)
    // Only the tutor's active bookings in this class's date window can clash.
    // Reading the whole lifetime history blocked busy tutors (1000+ bookings)
    // from claiming at all. Served by the (status, teacherId, requestedDate) index.
    const teacherScheduleWindow = classHuntTeacherScheduleWindow(hunt.sessions)
    const teacherBookingsQuery = db.collection('bookingRequests')
      .where('status', 'in', [...CLASS_HUNT_ACTIVE_BOOKING_STATUSES])
      .where('teacherId', '==', teacher.teacherId)
      .where('requestedDate', '>=', teacherScheduleWindow.fromDateISO)
      .where('requestedDate', '<=', teacherScheduleWindow.toDateISO)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
    const studentBookingsQuery = db.collection('bookingRequests')
      .where('studentId', '==', hunt.studentId)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
    const groupMemberBookingsQuery = db.collection('bookingRequests')
      .where('groupClassMemberIds', 'array-contains', hunt.studentId)
      .limit(CLASS_HUNT_BOOKING_READ_LIMIT + 1)
    const [
      studentSnapshot,
      contractsSnapshot,
      teacherBookingsSnapshot,
      studentBookingsSnapshot,
      groupMemberBookingsSnapshot,
    ] = await Promise.all([
      transaction.get(studentRef),
      transaction.get(contractsQuery),
      transaction.get(teacherBookingsQuery),
      transaction.get(studentBookingsQuery),
      transaction.get(groupMemberBookingsQuery),
    ])
    if (!studentSnapshot.exists) throw error('not-found', 'CLASS_HUNT_STUDENT_NOT_FOUND', 'Học viên của lớp này không còn tồn tại.')
    if (contractsSnapshot.size > CONTRACT_QUERY_LIMIT) {
      throw error('failed-precondition', 'CLASS_HUNT_CONTRACT_SCAN_LIMIT', 'Không thể đối soát hợp đồng gia sư an toàn. Vui lòng liên hệ quản trị viên.')
    }
    if (teacherBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT
      || studentBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT
      || groupMemberBookingsSnapshot.size > CLASS_HUNT_BOOKING_READ_LIMIT) {
      throw error('failed-precondition', 'CLASS_HUNT_BOOKING_SCAN_LIMIT', 'Lịch đang quá lớn để đối soát an toàn. Chưa tạo buổi nào.')
    }
    if (!hasAcceptedContract(contractsSnapshot.docs)) {
      throw error('failed-precondition', 'CLASS_HUNT_CONTRACT_REQUIRED', 'Gia sư chưa hoàn tất điều khoản cần thiết để nhận lớp.')
    }
    if (teacher.teacher.isTester === true) {
      throw error('failed-precondition', 'CLASS_HUNT_TEACHER_TESTER', 'Tài khoản gia sư thử nghiệm không nhận lớp của học viên thật.')
    }
    // The operator's explicit request is the only profile rule; nothing else
    // (subject tags, availability, profile completeness) blocks a claim.
    const requirementMismatch = classHuntTeacherRequirementMismatch(teacher.teacher, hunt.teacherRequirements)
    if (requirementMismatch === 'teaching_format') {
      throw error('failed-precondition', 'CLASS_HUNT_TEACHER_FORMAT_MISMATCH', 'Đây là Lớp Offline: chỉ gia sư có hồ sơ "Gia sư offline" mới nhận được. Liên hệ giáo vụ nếu bạn nhận dạy offline.')
    }
    if (requirementMismatch === 'gender') {
      throw error('failed-precondition', 'CLASS_HUNT_TEACHER_GENDER_MISMATCH', hunt.teacherRequirements.gender === 'female'
        ? 'Lớp này yêu cầu giáo viên nữ nên hệ thống chưa nhận lớp cho bạn.'
        : 'Lớp này yêu cầu giáo viên nam nên hệ thống chưa nhận lớp cho bạn.')
    }
    if (requirementMismatch === 'teacher_type') {
      throw error('failed-precondition', 'CLASS_HUNT_TEACHER_TYPE_MISMATCH', 'Lớp này yêu cầu loại giáo viên khác với hồ sơ của bạn (Việt Nam / Philippines / bản ngữ) nên hệ thống chưa nhận lớp.')
    }
    const claimNowMs = Date.now()
    const finalClaimDecision = decideClassHuntClaim({
      status: hunt.status,
      expiresAtMs: hunt.expiresAtMs,
      claimedByTeacherId: hunt.claimedByTeacherId,
      requestedTeacherId: teacher.teacherId,
      nowMs: claimNowMs,
    })
    if (finalClaimDecision === 'expired') {
      throw error('failed-precondition', 'CLASS_HUNT_EXPIRED', 'Lớp này đã hết hạn nhận.')
    }
    if (finalClaimDecision !== 'claimable') {
      throw error('failed-precondition', 'CLASS_HUNT_NOT_OPEN', 'Lớp này không còn ở trạng thái chờ nhận.')
    }
    const student = studentSnapshot.data() as ClassHuntStudentLike & DocumentData
    const teacherBookings = teacherBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike))
    const studentBookings = studentBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike))
    const studentScheduleBookings = deduplicateBookings(
      studentBookings,
      groupMemberBookingsSnapshot.docs.map((document) => ({ id: document.id, ...document.data() } as ClassHuntBookingLike)),
    )
    const accounting = assertTeacherClaimContext({
      hunt,
      teacherId: teacher.teacherId,
      teacher: teacher.teacher,
      student,
      teacherBookings,
      studentBookings: await settleBookingsForFunds(studentBookings, transaction),
      studentScheduleBookings,
      nowMs: claimNowMs,
    })
    // Promo class: freeze the discounted pay (package price x this tutor's
    // level, minus the class %) as the flat snapshot payroll already honours.
    let claimCompensation = hunt.classHuntCompensation
    if (!claimCompensation && hunt.promoDiscountPercent !== undefined) {
      const rate = classHuntSubjectRate(student, hunt.subjectId)
      try {
        claimCompensation = classHuntPromoCompensation({
          pricePerMinute: rate?.pricePerMinute ?? 0,
          currency: rate?.currency ?? '',
          teacherLevel: teacherPayLevel(teacher.teacher),
          discountPercent: hunt.promoDiscountPercent,
        })
      } catch (cause) {
        if (cause instanceof ClassHuntValidationError) {
          throw error('failed-precondition', cause.reason, cause.message)
        }
        throw cause
      }
    }
    const compensationAmountPerLesson = claimCompensation
      ? classHuntCompensationAmount(claimCompensation, hunt.requestedMinutes)
      : undefined
    const totalCompensationAmount = claimCompensation
      ? classHuntCompensationAmount(claimCompensation, hunt.requestedMinutes, hunt.sessions.length)
      : undefined

    const teacherCode = cleanText(teacher.teacher.code, 80)
    const teacherName = cleanText(teacher.teacher.name, 160) || teacherCode || 'Gia sư'
    const studentCode = cleanText((student as DocumentData).code, 80)
    const studentName = cleanText((student as DocumentData).name, 160)
    const bookingIds = classHuntClaimBookingIds(hunt.id, hunt.claimRound ?? 1, hunt.sessions.length)
    const bookingRefs = bookingIds.map((bookingId) => db.collection('bookingRequests').doc(bookingId))
    const existingBookingSnapshots = await Promise.all(bookingRefs.map((bookingRef) => transaction.get(bookingRef)))
    if (existingBookingSnapshots.some((snapshot) => snapshot.exists)) {
      throw error('failed-precondition', 'CLASS_HUNT_BOOKING_ID_COLLISION', 'Không thể cấp lịch lớp an toàn. Vui lòng liên hệ quản trị viên.')
    }

    hunt.sessions.forEach((session, index) => {
      transaction.create(bookingRefs[index], {
        status: 'confirmed',
        teacherResponse: 'accepted',
        teacherRespondedAt: FieldValue.serverTimestamp(),
        teacherRespondedBy: uid,
        teacherId: teacher.teacherId,
        teacherCode,
        teacherName,
        teacherPhotoURL: cleanText(teacher.teacher.photoURL, 500),
        studentId: hunt.studentId,
        studentCode,
        studentName,
        subjectId: hunt.subjectId,
        subjectName: hunt.subjectName,
        classHuntId: hunt.id,
        requestedDay: session.day,
        requestedDate: session.dateISO,
        requestedWeekStart: session.requestedWeekStart,
        requestedStart: session.requestedStart,
        requestedEnd: session.requestedEnd,
        requestedMinutes: session.requestedMinutes,
        requestedPoints: accounting.pointsPerLesson,
        // Snapshot the (promo-discounted) rate: hold, approval and refund all read it.
        pointsPer25Minutes: accounting.pointsPer25Minutes,
        ...(claimCompensation ? {
          // The booking is the bridge into attendance, approvals, and payroll.
          // Copy the full snapshot rather than a derived value so every later
          // financial step can prove it used the price the tutor saw pre-claim.
          classHuntCompensation: { ...claimCompensation },
        } : {}),
        ...(hunt.promoDiscountPercent !== undefined ? { classHuntPromoDiscountPercent: hunt.promoDiscountPercent } : {}),
        heldImmediately: true,
        heldMinutesAfterConfirm: accounting.nextHeld,
        adminNote: 'Gia sư nhận lớp qua Săn lớp.',
        ...(accounting.curriculumLink ? { curriculumLink: accounting.curriculumLink } : {}),
        classroomURL: cleanText((student as DocumentData).classroomURL, 500),
        createdAt: FieldValue.serverTimestamp(),
        confirmedAt: FieldValue.serverTimestamp(),
        confirmedBy: `class-hunt:${uid}`,
      })
    })

    const currentStudentRevision = Number((student as DocumentData).bookingScheduleRevision || 0)
    const currentTeacherRevision = Number(teacher.teacher.bookingScheduleRevision || 0)
    transaction.update(studentRef, {
      reservedMinutes: accounting.nextHeld,
      heldMinutes: accounting.nextHeld,
      bookingScheduleRevision: Number.isSafeInteger(currentStudentRevision) ? currentStudentRevision + 1 : 1,
      bookingScheduleUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.update(teacherRef, {
      bookingScheduleRevision: Number.isSafeInteger(currentTeacherRevision) ? currentTeacherRevision + 1 : 1,
      bookingScheduleUpdatedAt: FieldValue.serverTimestamp(),
    })
    transaction.update(huntRef, {
      status: 'claimed',
      claimedByTeacherId: teacher.teacherId,
      claimedByUid: uid,
      claimedTeacherName: teacherName,
      ...(teacherCode ? { claimedTeacherCode: teacherCode } : {}),
      claimedAt: FieldValue.serverTimestamp(),
      claimedAtMs: claimNowMs,
      claimClientRequestId: clientRequestId,
      bookingIds,
      pointsPerLesson: accounting.pointsPerLesson,
      totalHeldPoints: accounting.totalRequiredPoints,
      heldMinutesAfterClaim: accounting.nextHeld,
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.create(db.collection('adminLogs').doc(), {
      adminId: uid,
      actorUid: uid,
      actorRole: 'teacher',
      actorTeacherId: teacher.teacherId,
      action: 'CLAIM_CLASS_HUNT',
      targetType: 'classHunt',
      targetId: hunt.id,
      changes: {
        studentId: hunt.studentId,
        teacherId: teacher.teacherId,
        bookingIds,
        sessionCount: hunt.sessions.length,
        pointsPerLesson: accounting.pointsPerLesson,
        totalHeldPoints: accounting.totalRequiredPoints,
        heldMinutesAfter: accounting.nextHeld,
        ...(hunt.promoDiscountPercent !== undefined ? { promoDiscountPercent: hunt.promoDiscountPercent } : {}),
        ...(claimCompensation ? {
          classHuntCompensation: { ...claimCompensation },
          compensationAmountPerLesson,
          totalCompensationAmount,
        } : {
          // Explicitly record a compatibility claim so reconciliation can tell
          // a historical no-rate offer from a missing/corrupted snapshot.
          classHuntCompensation: null,
        }),
        clientRequestId,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    transaction.create(db.collection('notifications').doc(), {
      title: 'Bạn đã nhận lớp thành công',
      content: `Bạn đã nhận thành công ${hunt.sessions.length} buổi học. Lịch dạy đã được cập nhật.`,
      color: 'emerald',
      iconName: 'Calendar',
      targetType: 'teachers',
      targetIds: [teacher.teacherId],
      senderId: 'system:class-hunt',
      senderName: 'Hệ thống 123English',
      createdAt: FieldValue.serverTimestamp(),
      readBy: [],
    })
    return {
      hunt: {
        ...hunt,
        status: 'claimed' as const,
        claimedByTeacherId: teacher.teacherId,
        claimedByUid: uid,
        claimedTeacherName: teacherName,
        ...(teacherCode ? { claimedTeacherCode: teacherCode } : {}),
        claimedAtMs: claimNowMs,
        bookingIds,
      },
      bookingIds,
      idempotent: false,
    }
  })

  logger.info('Class hunt claimed', {
    huntId,
    teacherId: result.hunt.claimedByTeacherId,
    bookingCount: result.bookingIds.length,
    idempotent: result.idempotent,
  })
  return {
    hunt: serializeTeacherHunt(result.hunt),
    bookingIds: result.bookingIds,
    idempotent: result.idempotent,
    outcome: 'claimed',
    status: 'claimed',
  }
})

/**
 * "Nhả lớp" step 1 (tutor): the tutor who claimed a Class Hunting offer asks
 * to hand it back, with a reason. NOTHING is released here: the class and its
 * lessons stay held for this tutor until an operator approves. The request
 * lives on the hunt document (flat `releaseRequestStatus` for one-field
 * queries). `action: 'withdraw'` cancels a pending request.
 */
export const requestClassHuntRelease = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 30,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw error('unauthenticated', 'CLASS_HUNT_AUTH_REQUIRED', 'Vui lòng đăng nhập lại để nhả lớp.')
  const huntId = safeId(request.data?.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  const action = request.data?.action === 'withdraw' ? 'withdraw' : 'request'
  let reason: { reasonCode: ClassHuntReleaseReasonCode; note: string } | null = null
  if (action === 'request') {
    try {
      reason = normalizeClassHuntReleaseReason({ reasonCode: request.data?.reasonCode, note: request.data?.note })
    } catch (cause) {
      if (cause instanceof ClassHuntValidationError) throw error('invalid-argument', cause.reason, cause.message)
      throw cause
    }
  }
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)

  const releaseRequest = await db.runTransaction(async (transaction: Transaction) => {
    const [huntSnapshot, userSnapshot] = await Promise.all([
      transaction.get(huntRef),
      transaction.get(db.collection('users').doc(uid)),
    ])
    if (!huntSnapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Lớp này không còn tồn tại.')
    const hunt = requireStoredHunt(huntSnapshot.id, huntSnapshot.data() || {})
    const user = userSnapshot.data() || {}
    const teacherId = safeId(user.teacherId, 'CLASS_HUNT_TEACHER_LINK_INVALID', 'Tài khoản gia sư chưa được liên kết đúng hồ sơ.')
    const teacherSnapshot = await transaction.get(db.collection('teachers').doc(teacherId))
    const teacher = teacherIdentityFromDocuments(uid, user, teacherSnapshot.data())
    if (hunt.status !== 'claimed' || hunt.claimedByTeacherId !== teacher.teacherId) {
      throw error('permission-denied', 'CLASS_HUNT_RELEASE_NOT_OWNER', 'Chỉ gia sư đang nhận lớp mới gửi yêu cầu nhả lớp này.')
    }
    const nowMs = Date.now()
    const current = hunt.releaseRequest

    if (action === 'withdraw') {
      if (current?.status !== 'pending') return current ?? null
      const withdrawn: StoredClassHuntReleaseRequest = { ...current, status: 'withdrawn', resolvedAtMs: nowMs, resolvedByUid: uid }
      transaction.update(huntRef, { releaseRequest: withdrawn, releaseRequestStatus: 'withdrawn', updatedAt: FieldValue.serverTimestamp() })
      transaction.create(db.collection('adminLogs').doc(), {
        adminId: uid, actorUid: uid, actorRole: 'teacher', actorTeacherId: teacher.teacherId,
        action: 'WITHDRAW_CLASS_HUNT_RELEASE_REQUEST', targetType: 'classHunt', targetId: hunt.id,
        changes: { studentId: hunt.studentId, teacherId: teacher.teacherId },
        createdAt: FieldValue.serverTimestamp(),
      })
      return withdrawn
    }

    if (current?.status === 'pending') {
      throw error('already-exists', 'CLASS_HUNT_RELEASE_ALREADY_PENDING', 'Bạn đã gửi yêu cầu nhả lớp này, vui lòng chờ giáo vụ duyệt.')
    }
    const deadlineMs = classHuntReleaseDeadlineMs(hunt.sessions)
    if (deadlineMs === null || nowMs > deadlineMs) {
      throw error('failed-precondition', 'CLASS_HUNT_RELEASE_TOO_LATE', 'Lớp sắp học hoặc đã bắt đầu (còn dưới 2 tiếng) nên không gửi yêu cầu nhả lớp được. Vui lòng liên hệ giáo vụ.')
    }
    const teacherCode = cleanText(teacher.teacher.code, 80) || hunt.claimedTeacherCode || ''
    const pending: StoredClassHuntReleaseRequest = {
      status: 'pending',
      teacherId: teacher.teacherId,
      teacherCode,
      teacherName: cleanText(teacher.teacher.name, 160) || hunt.claimedTeacherName || teacherCode || 'Gia sư',
      reasonCode: reason!.reasonCode,
      note: reason!.note,
      requestedAtMs: nowMs,
    }
    transaction.update(huntRef, { releaseRequest: pending, releaseRequestStatus: 'pending', updatedAt: FieldValue.serverTimestamp() })
    transaction.create(db.collection('adminLogs').doc(), {
      adminId: uid, actorUid: uid, actorRole: 'teacher', actorTeacherId: teacher.teacherId,
      action: 'REQUEST_CLASS_HUNT_RELEASE', targetType: 'classHunt', targetId: hunt.id,
      changes: {
        studentId: hunt.studentId,
        studentCode: hunt.studentCode,
        teacherId: teacher.teacherId,
        teacherCode,
        reasonCode: pending.reasonCode,
        reasonLabel: CLASS_HUNT_RELEASE_REASON_LABELS[pending.reasonCode],
        note: pending.note,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    return pending
  })

  return { huntId, releaseRequest: releaseRequest ? serializeReleaseRequest(releaseRequest) : null }
})

/**
 * "Nhả lớp" step 2 (operator). Reject: nothing changes, the tutor keeps the
 * class. Approve: every untaught lesson of this claim is released (status
 * `released`), the student's held diamonds for those lessons are returned
 * (hold only, `remainingMinutes` is never touched) and the offer goes back on
 * the feed for another tutor. Refused when a lesson was already taught.
 */
export const resolveClassHuntRelease = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 5,
}, async (request) => {
  const actor = await requireClassHuntOperator(request.auth?.uid)
  const huntId = safeId(request.data?.huntId, 'CLASS_HUNT_ID_INVALID', 'Mã lớp săn không hợp lệ.')
  const decision = request.data?.decision
  if (decision !== 'approve' && decision !== 'reject') {
    throw error('invalid-argument', 'CLASS_HUNT_RELEASE_DECISION_INVALID', 'Thao tác không hợp lệ.')
  }
  const adminNote = cleanText(request.data?.adminNote, CLASS_HUNT_RELEASE_NOTE_MAX)
  const huntRef = db.collection(CLASS_HUNTS_COLLECTION).doc(huntId)

  const result = await db.runTransaction(async (transaction: Transaction) => {
    const huntSnapshot = await transaction.get(huntRef)
    if (!huntSnapshot.exists) throw error('not-found', 'CLASS_HUNT_NOT_FOUND', 'Không tìm thấy lớp săn.')
    const hunt = requireStoredHunt(huntSnapshot.id, huntSnapshot.data() || {})
    const pending = hunt.releaseRequest
    if (pending?.status !== 'pending' || hunt.status !== 'claimed' || hunt.claimedByTeacherId !== pending.teacherId) {
      throw error('failed-precondition', 'CLASS_HUNT_RELEASE_NOT_PENDING', 'Yêu cầu nhả lớp này đã được xử lý hoặc gia sư đã rút yêu cầu.')
    }
    const nowMs = Date.now()
    const resolved: StoredClassHuntReleaseRequest = {
      ...pending,
      status: decision === 'approve' ? 'approved' : 'rejected',
      resolvedAtMs: nowMs,
      resolvedByUid: actor.uid,
      resolvedByName: actor.displayName,
      ...(adminNote ? { adminNote } : {}),
    }

    if (decision === 'reject') {
      transaction.update(huntRef, { releaseRequest: resolved, releaseRequestStatus: 'rejected', updatedAt: FieldValue.serverTimestamp() })
      transaction.create(db.collection('adminLogs').doc(), {
        adminId: actor.uid, actorUid: actor.uid, actorRole: actor.role,
        action: 'REJECT_CLASS_HUNT_RELEASE', targetType: 'classHunt', targetId: hunt.id,
        changes: { teacherId: pending.teacherId, reasonCode: pending.reasonCode, note: pending.note, adminNote },
        createdAt: FieldValue.serverTimestamp(),
      })
      transaction.create(db.collection('notifications').doc(), {
        title: 'Yêu cầu nhả lớp chưa được duyệt',
        content: `Giáo vụ chưa duyệt nhả lớp ${hunt.subjectName}. Lớp vẫn được giữ cho bạn, vui lòng dạy theo lịch.${adminNote ? ` Ghi chú: ${adminNote}` : ''}`,
        color: 'amber',
        iconName: 'Calendar',
        targetType: 'teachers',
        targetIds: [pending.teacherId],
        senderId: 'system:class-hunt',
        senderName: 'Hệ thống 123English',
        createdAt: FieldValue.serverTimestamp(),
        readBy: [],
      })
      return { decision, releasedBookingCount: 0, releasedPoints: 0 }
    }

    const bookingRefs = hunt.bookingIds.map((bookingId) => db.collection('bookingRequests').doc(bookingId))
    const studentRef = db.collection('students').doc(hunt.studentId)
    const teacherRef = db.collection('teachers').doc(pending.teacherId)
    const [bookingSnapshots, studentSnapshot, teacherSnapshot] = await Promise.all([
      Promise.all(bookingRefs.map((bookingRef) => transaction.get(bookingRef))),
      transaction.get(studentRef),
      transaction.get(teacherRef),
    ])
    const toRelease: Array<{ ref: typeof bookingRefs[number]; data: DocumentData; points: number }> = []
    for (const [index, snapshot] of bookingSnapshots.entries()) {
      if (!snapshot.exists) continue
      const booking = snapshot.data() || {}
      const taught = (typeof booking.lessonId === 'string' && booking.lessonId.length > 0)
        || booking.status === 'completed'
        || booking.status === 'approved'
      if (taught) {
        throw error('failed-precondition', 'CLASS_HUNT_RELEASE_ALREADY_TAUGHT', 'Lớp đã có buổi được điểm danh nên không nhả cả lớp được. Hãy xử lý từng ca ở Lịch xếp lớp hoặc từ chối yêu cầu.')
      }
      if (booking.status !== 'confirmed' && booking.status !== 'pending') continue
      toRelease.push({ ref: bookingRefs[index], data: booking, points: classHuntBookingPoints(booking) })
    }

    const releaseTotal = toRelease.reduce((total, item) => total + item.points, 0)
    let releasedPoints = 0
    let nextHeld: number | null = null
    if (studentSnapshot.exists) {
      const student = studentSnapshot.data() || {}
      const current = Number(student.reservedMinutes ?? student.heldMinutes ?? 0) || 0
      releasedPoints = Math.max(0, Math.min(current, releaseTotal))
      nextHeld = current - releasedPoints
      const revision = Number(student.bookingScheduleRevision || 0)
      transaction.update(studentRef, {
        reservedMinutes: nextHeld,
        heldMinutes: nextHeld,
        bookingScheduleRevision: Number.isSafeInteger(revision) ? revision + 1 : 1,
        bookingScheduleUpdatedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    }
    for (const item of toRelease) {
      transaction.update(item.ref, {
        status: 'released',
        releasedAt: FieldValue.serverTimestamp(),
        releasedBy: actor.uid,
        releaseReason: 'teacher_class_hunt_release',
        classHuntReleaseReasonCode: pending.reasonCode,
        classHuntReleaseNote: pending.note,
        ...(nextHeld !== null ? { heldMinutesAfterRelease: nextHeld } : {}),
        // A pending single-lesson cancellation request no longer has anything to approve.
        ...(item.data.teacherCancellationStatus === 'pending' ? {
          teacherCancellationStatus: 'closed',
          teacherCancellationResolvedAt: FieldValue.serverTimestamp(),
          teacherCancellationResolvedBy: actor.uid,
          teacherCancellationAdminNote: 'Tự đóng: giáo vụ đã duyệt nhả cả lớp.',
        } : {}),
      })
    }
    if (teacherSnapshot.exists) {
      const teacherRevision = Number(teacherSnapshot.data()?.bookingScheduleRevision || 0)
      transaction.update(teacherRef, {
        bookingScheduleRevision: Number.isSafeInteger(teacherRevision) ? teacherRevision + 1 : 1,
        bookingScheduleUpdatedAt: FieldValue.serverTimestamp(),
      })
    }

    const lastRelease: StoredClassHuntRelease = {
      teacherId: pending.teacherId,
      teacherCode: pending.teacherCode,
      teacherName: pending.teacherName,
      reasonCode: pending.reasonCode,
      note: pending.note,
      releasedAtMs: nowMs,
      releasedBookingCount: toRelease.length,
      releasedPoints,
    }
    // Back on the feed for one more default window; the feed hides it on its
    // own once the first lesson has started (then use "Đăng lại").
    const expiresAtMs = Math.max(hunt.expiresAtMs, nowMs + CLASS_HUNT_DEFAULT_TTL_MINUTES * 60_000)
    transaction.update(huntRef, {
      status: 'open',
      bookingIds: [],
      claimRound: (hunt.claimRound ?? 1) + 1,
      releaseCount: (hunt.releaseCount || 0) + 1,
      lastRelease,
      releaseHistory: FieldValue.arrayUnion({
        ...resolved,
        claimRound: hunt.claimRound ?? 1,
        bookingIds: hunt.bookingIds,
        releasedBookingCount: toRelease.length,
        releasedPoints,
      }),
      releaseRequest: FieldValue.delete(),
      releaseRequestStatus: FieldValue.delete(),
      expiresAt: serverTimestampMillis(expiresAtMs),
      expiresAtMs,
      claimedByTeacherId: FieldValue.delete(),
      claimedByUid: FieldValue.delete(),
      claimedTeacherName: FieldValue.delete(),
      claimedTeacherCode: FieldValue.delete(),
      claimedAt: FieldValue.delete(),
      claimedAtMs: FieldValue.delete(),
      claimClientRequestId: FieldValue.delete(),
      pointsPerLesson: FieldValue.delete(),
      totalHeldPoints: FieldValue.delete(),
      heldMinutesAfterClaim: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    transaction.create(db.collection('adminLogs').doc(), {
      adminId: actor.uid, actorUid: actor.uid, actorRole: actor.role,
      action: 'APPROVE_CLASS_HUNT_RELEASE', targetType: 'classHunt', targetId: hunt.id,
      changes: {
        studentId: hunt.studentId,
        studentCode: hunt.studentCode,
        teacherId: pending.teacherId,
        teacherCode: pending.teacherCode,
        reasonCode: pending.reasonCode,
        reasonLabel: CLASS_HUNT_RELEASE_REASON_LABELS[pending.reasonCode],
        note: pending.note,
        adminNote,
        claimRound: hunt.claimRound ?? 1,
        releasedBookingIds: toRelease.map((item) => item.ref.id),
        requestedReleasePoints: releaseTotal,
        releasedPoints,
        ...(nextHeld !== null ? { heldMinutesAfter: nextHeld } : {}),
        reopenedExpiresAtMs: expiresAtMs,
      },
      createdAt: FieldValue.serverTimestamp(),
    })
    transaction.create(db.collection('notifications').doc(), {
      title: 'Đã duyệt nhả lớp',
      content: `Giáo vụ đã duyệt nhả lớp ${hunt.subjectName}. Các buổi của lớp này đã được gỡ khỏi lịch dạy của bạn.`,
      color: 'emerald',
      iconName: 'Calendar',
      targetType: 'teachers',
      targetIds: [pending.teacherId],
      senderId: 'system:class-hunt',
      senderName: 'Hệ thống 123English',
      createdAt: FieldValue.serverTimestamp(),
      readBy: [],
    })
    // Same generic broadcast as publishing: no student or schedule details.
    transaction.create(db.collection('notifications').doc(), {
      title: 'Có lớp mới đang chờ nhận',
      content: 'Có yêu cầu Class Hunting mới trên hệ thống. Vào mục CLASS HUNTING để xem môn học, lịch và nhận lớp nếu phù hợp với bạn.',
      color: 'sky',
      iconName: 'Calendar',
      kind: 'class_hunt_available',
      targetType: 'teachers',
      targetIds: [],
      senderId: 'system:class-hunt',
      senderName: 'Hệ thống 123English',
      createdAt: FieldValue.serverTimestamp(),
      readBy: [],
    })
    return { decision, releasedBookingCount: toRelease.length, releasedPoints }
  })

  logger.info('Class hunt release resolved', { huntId, actorUid: actor.uid, ...result })
  return { huntId, ...result }
})

/* ------------------------------------------------------------------------ */
/* Public "Lớp đang mở" feed for the Top Teacher site.                       */
/* ------------------------------------------------------------------------ */

const PUBLIC_CLASS_HUNT_ORIGINS = [
  /^https:\/\/giasutoannang(-[a-z0-9-]+)?\.vercel\.app$/,
  /^https:\/\/([a-z0-9-]+\.)*123english\.edu\.vn$/,
  /^http:\/\/localhost(:\d+)?$/,
]

/**
 * Anonymous, read-only list of open offers plus offers taken in the last few
 * days. It reads no student, pay or tutor document and returns only the
 * fields serializeClassHuntPublicOffer whitelists. Edge caches (the site's
 * /api/classes) absorb traffic; this function scans at most one bounded query
 * per call.
 */
export const publicClassHunts = onRequest({
  region: 'asia-southeast1',
  timeoutSeconds: 20,
  memory: '256MiB',
  maxInstances: 3,
  concurrency: 40,
  invoker: 'public',
  cors: PUBLIC_CLASS_HUNT_ORIGINS,
}, async (request, response) => {
  if (request.method !== 'GET') {
    response.status(405).json({ error: 'method_not_allowed' })
    return
  }
  try {
    const nowMs = Date.now()
    const openSnapshot = await db.collection(CLASS_HUNTS_COLLECTION)
      .where('expiresAtMs', '>', nowMs)
      .orderBy('expiresAtMs', 'asc')
      .limit(CLASS_HUNT_OPEN_SCAN_LIMIT)
      .get()
    const open = []
    for (const document of openSnapshot.docs) {
      try {
        const hunt = requireStoredHunt(document.id, document.data() || {})
        if (hunt.archivedAtMs !== undefined || effectiveClassHuntStatus(hunt, nowMs) !== 'open') continue
        open.push({
          ...serializeClassHuntPublicOffer(hunt),
          expiresAt: isoFromMillis(hunt.expiresAtMs),
          createdAt: isoFromMillis(hunt.createdAtMs),
        })
      } catch {
        // Invalid offers are not safe to expose.
      }
      if (open.length === CLASS_HUNT_TEACHER_LIST_LIMIT) break
    }
    let claimed: Array<Record<string, unknown>> = []
    try {
      claimed = (await loadRecentClaimedClassHunts(nowMs)).map((hunt) => {
        const offer = serializeClassHuntPublicOffer(hunt)
        return {
          code: classHuntPublicCode(hunt.id),
          subjectName: offer.subjectName,
          ...(offer.studentAudience ? { studentAudience: offer.studentAudience } : {}),
          teachingFormat: offer.teachingFormat,
          weekly: offer.weekly,
          claimedAt: hunt.claimedAtMs ? isoFromMillis(hunt.claimedAtMs) : null,
        }
      })
    } catch (claimedError) {
      logger.warn('Public class hunt claimed list failed', { error: String(claimedError) })
    }
    response.set('Cache-Control', 'public, max-age=60, s-maxage=60')
    response.status(200).json({ generatedAt: new Date(nowMs).toISOString(), open, claimed })
  } catch (cause) {
    logger.error('Public class hunt feed failed', { error: String(cause) })
    response.set('Cache-Control', 'no-store')
    response.status(500).json({ error: 'unavailable' })
  }
})
