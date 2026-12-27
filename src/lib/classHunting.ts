import { getFunctions, httpsCallable } from 'firebase/functions'
import type { DayOfWeek } from '@/types'
import app from '@/lib/firebase'
import {
  CLASS_HUNT_TEACHER_TYPES,
  defaultClassHuntTeacherRequirements,
  type ClassHuntTeacherRequirements,
  type ClassHuntTeacherType,
  type ClassHuntWeeklySlot,
} from '@/lib/classHuntSchedule'

/**
 * CLASS HUNTING only talks to callable Functions. The browser must never read
 * or write the raw hunt documents because an open offer contains student and
 * scheduling data that is not appropriate for every teacher.
 */

export type ClassHuntStatus = 'open' | 'claimed' | 'cancelled' | 'expired'
export type ClassHuntMinutes = 25 | 50 | 75 | 100
export type ClassHuntSessionSelectionMode = 'all_remaining' | 'specific'
export const CLASS_HUNT_STUDENT_AUDIENCES = ['children', 'teens', 'adults'] as const
export type ClassHuntStudentAudience = (typeof CLASS_HUNT_STUDENT_AUDIENCES)[number]
export const CLASS_HUNT_STUDENT_AUDIENCE_LABELS: Record<ClassHuntStudentAudience, string> = {
  children: 'Trẻ em',
  teens: 'Thanh thiếu niên',
  adults: 'Người lớn',
}
/** One colour per learner group so admins and tutors spot it at a glance. */
export const CLASS_HUNT_STUDENT_AUDIENCE_TAG_CLASSES: Record<ClassHuntStudentAudience, string> = {
  children: 'border-amber-200 bg-amber-50 text-amber-800',
  teens: 'border-violet-200 bg-violet-50 text-violet-800',
  adults: 'border-sky-200 bg-sky-50 text-sky-800',
}

/** Mirrors the backend: a hunt has no tutor yet, so it is sized at 25 kim cương / 25 phút. */
export const CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES = 25

/**
 * Number of lessons the spendable diamonds cover. The server resolves the
 * same figure again when publishing; the legacy session counter is not used.
 */
export function classHuntAffordableSessions(
  availablePoints: number,
  minutes: number,
  rate: number = CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES,
): number {
  const pointsPerLesson = Math.round((minutes / 25) * rate * 100) / 100
  if (!Number.isFinite(availablePoints) || availablePoints <= 0 || !(pointsPerLesson > 0)) return 0
  return Math.floor((availablePoints + 1e-6) / pointsPerLesson)
}

/**
 * Mirrors classHuntPromoPointsPer25Minutes in functions/src/classHunting.ts:
 * a promo class keeps its minutes but charges the % fewer diamonds per 25
 * minutes, rounded to a whole rate (min 1).
 */
export function classHuntPromoPointsPer25Minutes(discountPercent?: number, baseRate = CLASS_HUNT_STANDARD_POINTS_PER_25_MINUTES): number {
  if (!discountPercent) return baseRate
  return Math.max(1, Math.round(baseRate * (100 - discountPercent) / 100))
}

/** Immutable teacher-pay snapshot supplied only by the Class Hunting backend. */
export interface ClassHuntCompensation {
  version: 1
  ratePerMinute: number
  currency: 'VND'
  formula: 'flat_per_minute'
}

/**
 * Display-only subject price for offers without a class snapshot. Payroll
 * resolves it again at approval: subject price x tutor level.
 */
export interface ClassHuntSubjectRate {
  pricePerMinute: number
  currency: string
  /** Present only on the tutor feed, for the signed-in tutor. */
  teacherLevel?: number
}

export interface ClassHuntStudent {
  id?: string
  code: string
  name: string
  status?: string
  learningScheduleType?: string
  deliveryMode?: string
  eligibleForHunt?: boolean
}

export interface ClassHuntSubject {
  defaultPromoDiscountPercent?: number
  id: string
  name: string
  remainingPoints?: number
  remainingSessions?: number
  minutesPerSession?: number
  /** Active calendar rows or unrebooked holds for this package. */
  heldBookingCount?: number
  heldPoints?: number
  /** Conservative spendable balance after subject and aggregate holds. */
  availablePoints?: number
  eligibleForHunt?: boolean
}

export interface ClassHuntSlot {
  date: string
  weekday: DayOfWeek
  start: string
  end: string
  minutes: ClassHuntMinutes
}

export interface ClassHuntTeacherMatch {
  id: string
  code?: string
  name: string
  photoURL?: string
  matchedSlots?: number
  availabilitySummary?: string
}

export interface ClassHuntClaimedTeacher {
  id: string
  /** Nickname (teachers.code); admins see it first. */
  code?: string
  name: string
  photoURL?: string
}

/** Mirrors CLASS_HUNT_NOTE_MAX_LENGTH in functions/src/classHunting.ts. */
export const CLASS_HUNT_NOTE_MAX_LENGTH = 500

/** Mirrors CLASS_HUNT_PROMO_DISCOUNT_*_PERCENT in functions/src/classHunting.ts. */
export const CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT = 10
export const CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT = 50

/** "Lớp ưu đãi" carries a whole 10–50 discount; anything else reads as a regular class. */
export function classHuntPromoDiscountFrom(value: unknown): number | undefined {
  const percent = Number(value)
  return Number.isInteger(percent)
    && percent >= CLASS_HUNT_PROMO_DISCOUNT_MIN_PERCENT
    && percent <= CLASS_HUNT_PROMO_DISCOUNT_MAX_PERCENT
    ? percent
    : undefined
}

export interface ClassHunt {
  id: string
  status: ClassHuntStatus
  subject: ClassHuntSubject
  slots: ClassHuntSlot[]
  minutes: ClassHuntMinutes
  sessionCount: number
  sessionSelectionMode?: ClassHuntSessionSelectionMode
  createdAt?: string
  expiresAt?: string
  cancelledAt?: string
  claimedAt?: string
  student?: ClassHuntStudent
  eligibleTeacherCount?: number
  eligibleTeachers?: ClassHuntTeacherMatch[]
  claimedTeacher?: ClassHuntClaimedTeacher
  bookingIds?: string[]
  classHuntCompensation?: ClassHuntCompensation
  subjectRate?: ClassHuntSubjectRate
  teacherRequirements?: ClassHuntTeacherRequirements
  /** Nhóm tuổi học viên do giáo vụ chọn khi đăng lớp; lớp cũ có thể chưa có. */
  studentAudience?: ClassHuntStudentAudience
  weeklySlots?: ClassHuntWeeklySlot[]
  activeTeacherCount?: number
  /** Teacher feed only: false when this tutor does not meet the stated requirement. */
  requirementMatch?: boolean
  /** Operator note shown to tutors before they claim (subject, level, learner needs). */
  note?: string
  /** "Lớp ưu đãi": tutor pay is reduced by this % (10–50). Absent = regular class. */
  promoDiscountPercent?: number
  /** "Nhả lớp": the claiming tutor's request (admin: claimed classes; tutor: own claim). */
  releaseRequest?: ClassHuntReleaseRequest
  /** Admin only: the latest approved release, so operators see why the class reopened. */
  lastRelease?: ClassHuntLastRelease
  releaseCount?: number
}

export type ClassHuntReleaseReasonCode = 'student_requested_change' | 'other'
export type ClassHuntReleaseRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn'
export const CLASS_HUNT_RELEASE_NOTE_MAX = 300
export const CLASS_HUNT_RELEASE_NOTE_MIN = 5

export interface ClassHuntReleaseRequest {
  status: ClassHuntReleaseRequestStatus
  teacherId: string
  teacherCode: string
  teacherName: string
  reasonCode: ClassHuntReleaseReasonCode
  reasonLabel: string
  note: string
  requestedAt?: string
  resolvedAt?: string
  resolvedByName?: string
  adminNote?: string
}

export interface ClassHuntLastRelease {
  teacherCode: string
  teacherName: string
  reasonLabel: string
  note: string
  releasedAt?: string
  releasedBookingCount: number
  releasedPoints: number
}

export function classHuntReleaseReasonLabel(code: ClassHuntReleaseReasonCode, lang: 'vi' | 'en' = 'vi'): string {
  if (code === 'student_requested_change') return lang === 'en' ? 'The student asked to change tutor' : 'Học viên yêu cầu đổi gia sư'
  return lang === 'en' ? 'Other reason' : 'Lý do khác'
}

/** The teacher endpoint deliberately does not include a student object. */
export type TeacherClassHunt = Omit<ClassHunt, 'student' | 'eligibleTeachers'> & {
  /** Recently taken offers only: the claiming tutor's public nickname. */
  claimedTeacherCode?: string
  claimedByMe?: boolean
  /** Own claim only: "Nhả lớp" can be requested until this moment (2h before lesson 1). */
  releaseDeadline?: string
  /** Open offers only: textbook links of the package (absent on an older backend). */
  curriculumLink?: string
  supplementaryCurriculumLink?: string
  additionalCurriculumLinks?: string[]
}

export interface TeacherClassHuntFeed {
  open: TeacherClassHunt[]
  /** Offers claimed in the last few days (empty on an older backend). */
  claimed: TeacherClassHunt[]
}

export interface ClassHuntLookupInput {
  studentCode: string
}

export interface ClassHuntDraftInput extends ClassHuntLookupInput {
  /** Exact document selected by the preceding server lookup. */
  studentId: string
  subjectId: string
  startDate: string
  /** Weekly timetable cells; every generated lesson is 25 minutes. */
  weeklySlots: ClassHuntWeeklySlot[]
  sessionCount: number
  /** `all_remaining` is resolved by the server from the current package ledger. */
  sessionSelectionMode: ClassHuntSessionSelectionMode
  studentAudience: ClassHuntStudentAudience
  teacherRequirements: ClassHuntTeacherRequirements
  /** Omit when empty so a note-less publish keeps its original retry identity. */
  note?: string
  /** Absent inherits the course default; null selects regular; a number overrides. */
  promoDiscountPercent?: number | null
  // No `compensationRatePerMinute`: tutor pay follows the subject price. The
  // key must be absent (not undefined/null) or the server treats it as a rate.
}

export interface ClassHuntPreview {
  student?: ClassHuntStudent
  subjects: ClassHuntSubject[]
  subject?: ClassHuntSubject
  slots: ClassHuntSlot[]
  eligibleTeachers: ClassHuntTeacherMatch[]
  eligibleTeacherCount?: number
  matchingTeacherCount?: number
  activeTeacherCount?: number
  teacherRequirements?: ClassHuntTeacherRequirements
  studentAudience?: ClassHuntStudentAudience
  note?: string
  promoDiscountPercent?: number
  warnings?: string[]
  classHuntCompensation?: ClassHuntCompensation
  subjectRate?: ClassHuntSubjectRate
}

/** Structured reason attached by claimClassHunt so the tutor sees exactly why it failed. */
export interface ClassHuntErrorDetails {
  reason: string
  message: string
  /** subjectName: only sent to operators, for clashes with the student's own courses. */
  conflicts: Array<{ date: string; start: string; end: string; subjectName?: string }>
  requiredPoints?: number
  availablePoints?: number
}

export interface ClaimClassHuntResult {
  outcome?: 'claimed' | 'taken'
  status?: 'claimed' | 'taken'
  hunt?: TeacherClassHunt
  bookingIds?: string[]
}

export interface ClassHuntPublishInput extends ClassHuntDraftInput {
  /** Idempotency key generated once for one logical publish action. */
  clientRequestId: string
}

type UnknownRecord = Record<string, unknown>

const functions = getFunctions(app, 'asia-southeast1')

const previewCallable = httpsCallable<ClassHuntLookupInput | ClassHuntDraftInput, unknown>(
  functions,
  'previewClassHunt',
)
const publishCallable = httpsCallable<ClassHuntPublishInput, unknown>(functions, 'publishClassHunt')
const listCallable = httpsCallable<{ scope: 'admin' | 'teacher'; status?: ClassHuntStatus }, unknown>(functions, 'listClassHunts')
const cancelCallable = httpsCallable<{ huntId: string }, unknown>(functions, 'cancelClassHunt')
const archiveCallable = httpsCallable<{ huntId: string }, unknown>(functions, 'archiveClassHunt')
const updateCallable = httpsCallable<{
  huntId: string
  note: string
  teacherRequirements: ClassHuntTeacherRequirements
  studentAudience: ClassHuntStudentAudience
  /** Number = lớp ưu đãi %, null = lớp thông thường. */
  promoDiscountPercent: number | null
}, unknown>(functions, 'updateClassHunt')
const claimCallable = httpsCallable<{ huntId: string; clientRequestId: string }, unknown>(functions, 'claimClassHunt')
const requestReleaseCallable = httpsCallable<{
  huntId: string
  action: 'request' | 'withdraw'
  reasonCode?: ClassHuntReleaseReasonCode
  note?: string
}, unknown>(functions, 'requestClassHuntRelease')
const resolveReleaseCallable = httpsCallable<{
  huntId: string
  decision: 'approve' | 'reject'
  adminNote?: string
}, unknown>(functions, 'resolveClassHuntRelease')
const markTeacherNotificationsReadCallable = httpsCallable<{ notificationIds: string[] }, unknown>(
  functions,
  'markTeacherNotificationsRead',
)

const CLASS_HUNT_PREVIEW_MAX_ATTEMPTS = 3
const CLASS_HUNT_PREVIEW_RETRY_DELAYS_MS = [500, 1_500]

function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {}
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function callableErrorCode(error: unknown): string {
  const data = asRecord(error)
  const code = data.code
  return typeof code === 'string' ? code.replace(/^functions\//, '').toLowerCase() : ''
}

/**
 * A lookup is read-only, so a short bounded retry is safe when Cloud Run is
 * briefly cold-starting or returns a transient capacity error. Permanent
 * validation and permission errors are surfaced immediately.
 */
function isTransientClassHuntPreviewError(error: unknown): boolean {
  return ['aborted', 'deadline-exceeded', 'internal', 'resource-exhausted', 'unavailable']
    .includes(callableErrorCode(error))
}

async function invokePreviewCallable(input: ClassHuntLookupInput | ClassHuntDraftInput) {
  let lastError: unknown
  for (let attempt = 0; attempt < CLASS_HUNT_PREVIEW_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await previewCallable(input)
    } catch (error) {
      lastError = error
      if (!isTransientClassHuntPreviewError(error) || attempt === CLASS_HUNT_PREVIEW_MAX_ATTEMPTS - 1) {
        throw error
      }
      await new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, CLASS_HUNT_PREVIEW_RETRY_DELAYS_MS[attempt] || 1_500)
      })
    }
  }
  throw lastError
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Keeps the operator's line breaks; the server already normalized it. */
function noteFrom(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, CLASS_HUNT_NOTE_MAX_LENGTH)
    : undefined
}

/** Only an http(s) link may become an href; the server already normalized it. */
function externalLinkFrom(value: unknown): string | undefined {
  const raw = text(value)
  if (!raw) return undefined
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch {
    return undefined
  }
}

function externalLinksFrom(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(externalLinkFrom).filter((link): link is string => Boolean(link))
}

function numberValue(value: unknown): number | undefined {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function classHuntCompensationFrom(value: unknown): ClassHuntCompensation | undefined {
  const data = asRecord(value)
  const ratePerMinute = numberValue(data.ratePerMinute)
  if (data.version !== 1
    || ratePerMinute === undefined
    || !Number.isSafeInteger(ratePerMinute)
    || ratePerMinute <= 0
    || data.currency !== 'VND'
    || data.formula !== 'flat_per_minute') return undefined
  return {
    version: 1,
    ratePerMinute,
    currency: 'VND',
    formula: 'flat_per_minute',
  }
}

function subjectRateFrom(value: unknown): ClassHuntSubjectRate | undefined {
  const data = asRecord(value)
  const pricePerMinute = numberValue(data.pricePerMinute)
  if (pricePerMinute === undefined || pricePerMinute <= 0) return undefined
  const teacherLevel = numberValue(data.teacherLevel)
  return {
    pricePerMinute,
    currency: text(data.currency) || 'VND',
    ...(teacherLevel !== undefined && teacherLevel > 0 ? { teacherLevel } : {}),
  }
}

function minutesFrom(value: unknown): ClassHuntMinutes {
  const minutes = numberValue(value)
  return minutes === 25 || minutes === 50 || minutes === 75 || minutes === 100 ? minutes : 50
}

function statusFrom(value: unknown): ClassHuntStatus {
  return value === 'claimed' || value === 'cancelled' || value === 'expired' ? value : 'open'
}

function sessionSelectionModeFrom(value: unknown): ClassHuntSessionSelectionMode | undefined {
  return value === 'all_remaining' || value === 'specific' ? value : undefined
}

function studentAudienceFrom(value: unknown): ClassHuntStudentAudience | undefined {
  return CLASS_HUNT_STUDENT_AUDIENCES.includes(value as ClassHuntStudentAudience)
    ? value as ClassHuntStudentAudience
    : undefined
}

function studentFrom(value: unknown): ClassHuntStudent | undefined {
  const data = asRecord(value)
  const code = text(data.code)
  const name = text(data.name)
  if (!code && !name) return undefined
  return {
    ...(text(data.id) ? { id: text(data.id) } : {}),
    code: code || '',
    name: name || 'Học viên',
    ...(text(data.status) ? { status: text(data.status) } : {}),
    ...(text(data.learningScheduleType) ? { learningScheduleType: text(data.learningScheduleType) } : {}),
    ...(text(data.deliveryMode) || text(data.classDeliveryMode) ? { deliveryMode: text(data.deliveryMode) || text(data.classDeliveryMode) } : {}),
    ...(typeof data.eligibleForHunt === 'boolean' ? { eligibleForHunt: data.eligibleForHunt } : {}),
  }
}

function subjectFrom(value: unknown): ClassHuntSubject | undefined {
  const data = asRecord(value)
  const id = text(data.id) || text(data.subjectId)
  const name = text(data.name) || text(data.subjectName)
  if (!id && !name) return undefined
  return {
    id: id || '',
    name: name || 'Gói học',
    ...(numberValue(data.defaultPromoDiscountPercent) !== undefined ? { defaultPromoDiscountPercent: classHuntPromoDiscountFrom(data.defaultPromoDiscountPercent) || 0 } : {}),
    ...(numberValue(data.remainingPoints ?? data.remainingMinutes) !== undefined
      ? { remainingPoints: numberValue(data.remainingPoints ?? data.remainingMinutes) }
      : {}),
    ...(numberValue(data.remainingSessions) !== undefined ? { remainingSessions: numberValue(data.remainingSessions) } : {}),
    ...(numberValue(data.minutesPerSession) !== undefined ? { minutesPerSession: numberValue(data.minutesPerSession) } : {}),
    ...(numberValue(data.heldBookingCount) !== undefined ? { heldBookingCount: numberValue(data.heldBookingCount) } : {}),
    ...(numberValue(data.heldPoints) !== undefined ? { heldPoints: numberValue(data.heldPoints) } : {}),
    ...(numberValue(data.availablePoints) !== undefined ? { availablePoints: numberValue(data.availablePoints) } : {}),
    ...(typeof data.eligibleForHunt === 'boolean' ? { eligibleForHunt: data.eligibleForHunt } : {}),
  }
}

function slotFrom(value: unknown): ClassHuntSlot | undefined {
  const data = asRecord(value)
  const date = text(data.date) || text(data.dateISO)
  const weekday = data.weekday || data.day
  const start = text(data.start) || text(data.requestedStart)
  const end = text(data.end) || text(data.requestedEnd)
  if (!date || !start || !end || !['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(String(weekday))) return undefined
  return {
    date,
    weekday: weekday as DayOfWeek,
    start,
    end,
    minutes: minutesFrom(data.minutes ?? data.requestedMinutes),
  }
}

function slotsFrom(value: unknown): ClassHuntSlot[] {
  return asArray(value)
    .map(slotFrom)
    .filter((slot): slot is ClassHuntSlot => Boolean(slot))
}

function teacherFrom(value: unknown): ClassHuntTeacherMatch | undefined {
  const data = asRecord(value)
  const id = text(data.id)
  const name = text(data.name)
  if (!id || !name) return undefined
  return {
    id,
    name,
    ...(text(data.code) ? { code: text(data.code) } : {}),
    ...(text(data.photoURL) ? { photoURL: text(data.photoURL) } : {}),
    ...(numberValue(data.matchedSlots) !== undefined ? { matchedSlots: numberValue(data.matchedSlots) } : {}),
    ...(text(data.availabilitySummary) ? { availabilitySummary: text(data.availabilitySummary) } : {}),
  }
}

function teachersFrom(value: unknown): ClassHuntTeacherMatch[] {
  return asArray(value)
    .map(teacherFrom)
    .filter((teacher): teacher is ClassHuntTeacherMatch => Boolean(teacher))
}

function dateFrom(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  const milliseconds = numberValue(value)
  return milliseconds !== undefined ? new Date(milliseconds).toISOString() : undefined
}

function teacherRequirementsFrom(value: unknown): ClassHuntTeacherRequirements {
  const data = asRecord(value)
  const types = asArray(data.teacherTypes).filter((type): type is ClassHuntTeacherType => (
    CLASS_HUNT_TEACHER_TYPES.includes(type as ClassHuntTeacherType)
  ))
  const gender = data.gender === 'female' || data.gender === 'male' ? data.gender : 'any'
  const address = typeof data.teachingAddress === 'string' ? data.teachingAddress.trim() : ''
  const format = data.teachingFormat === 'offline'
    ? { teachingFormat: 'offline' as const, ...(address ? { teachingAddress: address } : {}) }
    : {}
  return types.length > 0
    ? { teacherTypes: CLASS_HUNT_TEACHER_TYPES.filter((type) => types.includes(type)), gender, ...format }
    : { ...defaultClassHuntTeacherRequirements(), gender, ...format }
}

function weeklySlotsFrom(value: unknown): ClassHuntWeeklySlot[] | undefined {
  if (!Array.isArray(value)) return undefined
  const slots = value
    .map(asRecord)
    .filter((slot) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(String(slot.day)) && typeof slot.start === 'string')
    .map((slot) => ({ day: slot.day as ClassHuntWeeklySlot['day'], start: String(slot.start) }))
  return slots.length > 0 ? slots : undefined
}

function previewFrom(value: unknown): ClassHuntPreview {
  const root = asRecord(value)
  const data = asRecord(root.preview ?? value)
  const eligibleTeachers = teachersFrom(data.eligibleTeachers)
  const subject = subjectFrom(data.subject)
  const classHuntCompensation = classHuntCompensationFrom(data.classHuntCompensation)
  const subjectRate = subjectRateFrom(data.subjectRate)
  return {
    ...(subjectRate ? { subjectRate } : {}),
    ...(typeof data.activeTeacherCount === 'number' ? { activeTeacherCount: data.activeTeacherCount } : {}),
    ...(data.teacherRequirements ? { teacherRequirements: teacherRequirementsFrom(data.teacherRequirements) } : {}),
    ...(studentAudienceFrom(data.studentAudience) ? { studentAudience: studentAudienceFrom(data.studentAudience) } : {}),
    ...(noteFrom(data.note) ? { note: noteFrom(data.note) } : {}),
    ...(classHuntPromoDiscountFrom(data.promoDiscountPercent) ? { promoDiscountPercent: classHuntPromoDiscountFrom(data.promoDiscountPercent) } : {}),
    student: studentFrom(data.student),
    subjects: asArray(data.subjects ?? data.packages)
      .map(subjectFrom)
      .filter((item): item is ClassHuntSubject => Boolean(item)),
    subject,
    slots: slotsFrom(data.slots ?? data.sessions),
    eligibleTeachers,
    ...(typeof data.eligibleTeacherCount === 'number'
      ? { eligibleTeacherCount: data.eligibleTeacherCount }
      : {}),
    ...(typeof data.matchingTeacherCount === 'number'
      ? { matchingTeacherCount: data.matchingTeacherCount }
      : {}),
    ...(classHuntCompensation ? { classHuntCompensation } : {}),
    warnings: asArray(data.warnings).filter((warning): warning is string => typeof warning === 'string'),
  }
}

function releaseRequestFrom(value: unknown): ClassHuntReleaseRequest | undefined {
  const data = asRecord(value)
  const status = data.status === 'pending' || data.status === 'approved' || data.status === 'rejected' || data.status === 'withdrawn'
    ? data.status
    : undefined
  const reasonCode = data.reasonCode === 'student_requested_change' || data.reasonCode === 'other' ? data.reasonCode : undefined
  if (!status || !reasonCode) return undefined
  return {
    status,
    teacherId: text(data.teacherId) || '',
    teacherCode: text(data.teacherCode) || '',
    teacherName: text(data.teacherName) || '',
    reasonCode,
    reasonLabel: text(data.reasonLabel) || classHuntReleaseReasonLabel(reasonCode),
    note: text(data.note) || '',
    ...(text(data.requestedAt) ? { requestedAt: text(data.requestedAt) } : {}),
    ...(text(data.resolvedAt) ? { resolvedAt: text(data.resolvedAt) } : {}),
    ...(text(data.resolvedByName) ? { resolvedByName: text(data.resolvedByName) } : {}),
    ...(text(data.adminNote) ? { adminNote: text(data.adminNote) } : {}),
  }
}

function lastReleaseFrom(value: unknown): ClassHuntLastRelease | undefined {
  const data = asRecord(value)
  if (!text(data.reasonLabel) && !text(data.releasedAt)) return undefined
  return {
    teacherCode: text(data.teacherCode) || '',
    teacherName: text(data.teacherName) || '',
    reasonLabel: text(data.reasonLabel) || '',
    note: text(data.note) || '',
    ...(text(data.releasedAt) ? { releasedAt: text(data.releasedAt) } : {}),
    releasedBookingCount: numberValue(data.releasedBookingCount) || 0,
    releasedPoints: numberValue(data.releasedPoints) || 0,
  }
}

function huntFrom(value: unknown): ClassHunt {
  const data = asRecord(value)
  const slots = slotsFrom(data.slots ?? data.sessions)
  const subject = subjectFrom(data.subject) || subjectFrom({ id: data.subjectId, name: data.subjectName }) || { id: '', name: 'Gói học' }
  const claimedTeacherData = asRecord(data.claimedTeacher)
  const claimedTeacherName = text(claimedTeacherData.name) || text(data.claimedTeacherName)
  const claimedTeacherId = text(claimedTeacherData.id) || text(data.claimedByTeacherId)
  const classHuntCompensation = classHuntCompensationFrom(data.classHuntCompensation)
  return {
    id: text(data.id) || '',
    status: statusFrom(data.status),
    subject,
    slots,
    minutes: minutesFrom(data.minutes ?? data.requestedMinutes),
    sessionCount: numberValue(data.sessionCount) || slots.length,
    ...(sessionSelectionModeFrom(data.sessionSelectionMode) ? { sessionSelectionMode: sessionSelectionModeFrom(data.sessionSelectionMode) } : {}),
    ...(dateFrom(data.createdAt ?? data.createdAtMs) ? { createdAt: dateFrom(data.createdAt ?? data.createdAtMs) } : {}),
    ...(dateFrom(data.expiresAt ?? data.expiresAtMs) ? { expiresAt: dateFrom(data.expiresAt ?? data.expiresAtMs) } : {}),
    ...(dateFrom(data.cancelledAt ?? data.cancelledAtMs) ? { cancelledAt: dateFrom(data.cancelledAt ?? data.cancelledAtMs) } : {}),
    ...(dateFrom(data.claimedAt ?? data.claimedAtMs) ? { claimedAt: dateFrom(data.claimedAt ?? data.claimedAtMs) } : {}),
    ...(studentFrom(data.student) ? { student: studentFrom(data.student) } : {}),
    ...(numberValue(data.eligibleTeacherCount) !== undefined ? { eligibleTeacherCount: numberValue(data.eligibleTeacherCount) } : {}),
    ...(data.eligibleTeachers ? { eligibleTeachers: teachersFrom(data.eligibleTeachers) } : {}),
    ...(claimedTeacherName ? {
      claimedTeacher: {
        id: claimedTeacherId || '',
        name: claimedTeacherName,
        ...(text(claimedTeacherData.code) ? { code: text(claimedTeacherData.code) } : {}),
        ...(text(claimedTeacherData.photoURL) ? { photoURL: text(claimedTeacherData.photoURL) } : {}),
      },
    } : {}),
    ...(Array.isArray(data.bookingIds) ? { bookingIds: data.bookingIds.filter((id): id is string => typeof id === 'string') } : {}),
    ...(classHuntCompensation ? { classHuntCompensation } : {}),
    teacherRequirements: teacherRequirementsFrom(data.teacherRequirements),
    ...(studentAudienceFrom(data.studentAudience) ? { studentAudience: studentAudienceFrom(data.studentAudience) } : {}),
    ...(noteFrom(data.note) ? { note: noteFrom(data.note) } : {}),
    ...(classHuntPromoDiscountFrom(data.promoDiscountPercent) ? { promoDiscountPercent: classHuntPromoDiscountFrom(data.promoDiscountPercent) } : {}),
    ...(weeklySlotsFrom(data.weeklySlots) ? { weeklySlots: weeklySlotsFrom(data.weeklySlots) } : {}),
    ...(numberValue(data.activeTeacherCount) !== undefined ? { activeTeacherCount: numberValue(data.activeTeacherCount) } : {}),
    ...(releaseRequestFrom(data.releaseRequest) ? { releaseRequest: releaseRequestFrom(data.releaseRequest) } : {}),
    ...(lastReleaseFrom(data.lastRelease) ? { lastRelease: lastReleaseFrom(data.lastRelease) } : {}),
    ...(numberValue(data.releaseCount) ? { releaseCount: numberValue(data.releaseCount) } : {}),
  }
}

function teacherHuntFrom(value: unknown): TeacherClassHunt {
  const data = asRecord(value)
  const slots = slotsFrom(data.slots ?? data.sessions)
  const classHuntCompensation = classHuntCompensationFrom(data.classHuntCompensation)
  return {
    id: text(data.id) || '',
    status: statusFrom(data.status),
    subject: subjectFrom(data.subject) || subjectFrom({ id: data.subjectId, name: data.subjectName }) || { id: '', name: 'Gói học' },
    slots,
    minutes: minutesFrom(data.minutes ?? data.requestedMinutes),
    sessionCount: numberValue(data.sessionCount) || slots.length,
    ...(sessionSelectionModeFrom(data.sessionSelectionMode) ? { sessionSelectionMode: sessionSelectionModeFrom(data.sessionSelectionMode) } : {}),
    ...(dateFrom(data.expiresAt ?? data.expiresAtMs) ? { expiresAt: dateFrom(data.expiresAt ?? data.expiresAtMs) } : {}),
    ...(classHuntCompensation ? { classHuntCompensation } : {}),
    ...(!classHuntCompensation && subjectRateFrom(data.subjectRate) ? { subjectRate: subjectRateFrom(data.subjectRate) } : {}),
    teacherRequirements: teacherRequirementsFrom(data.teacherRequirements),
    ...(studentAudienceFrom(data.studentAudience) ? { studentAudience: studentAudienceFrom(data.studentAudience) } : {}),
    ...(typeof data.requirementMatch === 'boolean' ? { requirementMatch: data.requirementMatch } : {}),
    ...(noteFrom(data.note) ? { note: noteFrom(data.note) } : {}),
    ...(classHuntPromoDiscountFrom(data.promoDiscountPercent) ? { promoDiscountPercent: classHuntPromoDiscountFrom(data.promoDiscountPercent) } : {}),
    ...(externalLinkFrom(data.curriculumLink) ? { curriculumLink: externalLinkFrom(data.curriculumLink) } : {}),
    ...(externalLinkFrom(data.supplementaryCurriculumLink) ? { supplementaryCurriculumLink: externalLinkFrom(data.supplementaryCurriculumLink) } : {}),
    ...(externalLinksFrom(data.additionalCurriculumLinks).length > 0 ? { additionalCurriculumLinks: externalLinksFrom(data.additionalCurriculumLinks) } : {}),
    ...(dateFrom(data.claimedAt ?? data.claimedAtMs) ? { claimedAt: dateFrom(data.claimedAt ?? data.claimedAtMs) } : {}),
    ...(text(data.claimedTeacherCode) ? { claimedTeacherCode: text(data.claimedTeacherCode) } : {}),
    ...(typeof data.claimedByMe === 'boolean' ? { claimedByMe: data.claimedByMe } : {}),
    ...(text(data.releaseDeadline) ? { releaseDeadline: text(data.releaseDeadline) } : {}),
    ...(releaseRequestFrom(data.releaseRequest) ? { releaseRequest: releaseRequestFrom(data.releaseRequest) } : {}),
  }
}

export async function previewClassHunt(input: ClassHuntLookupInput | ClassHuntDraftInput): Promise<ClassHuntPreview> {
  const result = await invokePreviewCallable(input)
  return previewFrom(result.data)
}

export async function publishClassHunt(input: ClassHuntDraftInput, clientRequestId: string): Promise<ClassHunt> {
  const result = await publishCallable({ ...input, clientRequestId })
  const root = asRecord(result.data)
  return huntFrom(root.hunt ?? result.data)
}

export async function listAdminClassHunts(status?: ClassHuntStatus): Promise<ClassHunt[]> {
  const result = await listCallable({ scope: 'admin', ...(status ? { status } : {}) })
  const root = asRecord(result.data)
  return asArray(root.hunts ?? result.data).map(huntFrom).filter((hunt) => Boolean(hunt.id))
}

export async function listTeacherClassHunts(): Promise<TeacherClassHuntFeed> {
  const result = await listCallable({ scope: 'teacher', status: 'open' })
  const root = asRecord(result.data)
  const open = asArray(root.hunts ?? result.data).map(teacherHuntFrom).filter((hunt) => Boolean(hunt.id))
  const openIds = new Set(open.map((hunt) => hunt.id))
  return {
    open,
    claimed: asArray(root.claimedHunts)
      .map(teacherHuntFrom)
      .filter((hunt) => Boolean(hunt.id) && !openIds.has(hunt.id))
      .map((hunt) => ({ ...hunt, status: 'claimed' as const })),
  }
}

export async function cancelClassHunt(huntId: string): Promise<ClassHunt> {
  const result = await cancelCallable({ huntId })
  const root = asRecord(result.data)
  return huntFrom(root.hunt ?? result.data)
}

/** Hide a cancelled/expired offer from the operator list (soft delete). */
export async function archiveClassHunt(huntId: string): Promise<ClassHunt> {
  const result = await archiveCallable({ huntId })
  const root = asRecord(result.data)
  return huntFrom(root.hunt ?? result.data)
}

/**
 * Edit an open offer's note, teacher requirement, learner group and promo %.
 * Schedule and session count stay locked; pay/diamonds are frozen at claim.
 */
export async function updateClassHunt(
  huntId: string,
  changes: {
    note: string
    teacherRequirements: ClassHuntTeacherRequirements
    studentAudience: ClassHuntStudentAudience
    promoDiscountPercent: number | null
  },
): Promise<ClassHunt> {
  const result = await updateCallable({
    huntId,
    note: changes.note,
    teacherRequirements: changes.teacherRequirements,
    studentAudience: changes.studentAudience,
    promoDiscountPercent: changes.promoDiscountPercent,
  })
  const root = asRecord(result.data)
  return huntFrom(root.hunt ?? result.data)
}

export async function claimClassHunt(huntId: string, clientRequestId: string): Promise<ClaimClassHuntResult> {
  const result = await claimCallable({ huntId, clientRequestId })
  const data = asRecord(result.data)
  const outcome = data.outcome === 'claimed' || data.outcome === 'taken' ? data.outcome : undefined
  const status = data.status === 'claimed' || data.status === 'taken' ? data.status : undefined
  return {
    ...(outcome ? { outcome } : {}),
    ...(status ? { status } : {}),
    ...(data.hunt ? { hunt: teacherHuntFrom(data.hunt) } : {}),
    ...(Array.isArray(data.bookingIds) ? { bookingIds: data.bookingIds.filter((id): id is string => typeof id === 'string') } : {}),
  }
}

/** Tutor: ask to hand a claimed class back. Nothing is released until an operator approves. */
export async function requestClassHuntRelease(
  huntId: string,
  reasonCode: ClassHuntReleaseReasonCode,
  note: string,
): Promise<ClassHuntReleaseRequest | null> {
  const result = await requestReleaseCallable({ huntId, action: 'request', reasonCode, note: note.trim() })
  return releaseRequestFrom(asRecord(result.data).releaseRequest) ?? null
}

export async function withdrawClassHuntRelease(huntId: string): Promise<ClassHuntReleaseRequest | null> {
  const result = await requestReleaseCallable({ huntId, action: 'withdraw' })
  return releaseRequestFrom(asRecord(result.data).releaseRequest) ?? null
}

/** Operator: approve (release untaught lessons, return held diamonds, reopen) or reject. */
export async function resolveClassHuntRelease(
  huntId: string,
  decision: 'approve' | 'reject',
  adminNote = '',
): Promise<{ releasedBookingCount: number; releasedPoints: number }> {
  const result = await resolveReleaseCallable({ huntId, decision, adminNote: adminNote.trim() })
  const data = asRecord(result.data)
  return {
    releasedBookingCount: numberValue(data.releasedBookingCount) || 0,
    releasedPoints: numberValue(data.releasedPoints) || 0,
  }
}

export async function markTeacherNotificationsRead(notificationIds: string[]): Promise<void> {
  if (notificationIds.length === 0) return
  await markTeacherNotificationsReadCallable({ notificationIds })
}

export function classHuntErrorReason(error: unknown): string {
  const data = asRecord(error)
  const details = asRecord(data.details)
  const reason = details.reason ?? data.reason ?? data.code
  return typeof reason === 'string' ? reason.replace(/^functions\//, '').toUpperCase() : ''
}

export function classHuntErrorDetails(error: unknown): ClassHuntErrorDetails {
  const data = asRecord(error)
  const details = asRecord(data.details)
  const conflicts = asArray(details.conflicts)
    .map(asRecord)
    .filter((conflict) => typeof conflict.date === 'string' && typeof conflict.start === 'string')
    .map((conflict) => ({ date: String(conflict.date), start: String(conflict.start), end: String(conflict.end || ''), ...(text(conflict.subjectName) ? { subjectName: text(conflict.subjectName) } : {}) }))
  return {
    reason: classHuntErrorReason(error),
    message: typeof data.message === 'string' ? data.message : '',
    conflicts,
    ...(numberValue(details.requiredPoints) !== undefined ? { requiredPoints: numberValue(details.requiredPoints) } : {}),
    ...(numberValue(details.availablePoints) !== undefined ? { availablePoints: numberValue(details.availablePoints) } : {}),
  }
}

export function isClassHuntTaken(error: unknown): boolean {
  const reason = classHuntErrorReason(error)
  return reason === 'HUNT_TAKEN'
    || reason === 'ALREADY_CLAIMED'
    || reason === 'HUNT_ALREADY_CLAIMED'
    || reason === 'CLASS_HUNT_ALREADY_CLAIMED'
}
