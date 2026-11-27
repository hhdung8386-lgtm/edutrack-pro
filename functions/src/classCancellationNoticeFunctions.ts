import { FieldValue, Firestore, Timestamp } from 'firebase-admin/firestore'
import { logger } from 'firebase-functions'
import { defineSecret } from 'firebase-functions/params'
import { HttpsError, onCall } from 'firebase-functions/v2/https'
import {
  buildStudentCancellationNoticeEmail,
  buildTeacherCancellationNoticeEmail,
  cancellationNoticeDeliveryId,
  isCancellationNoticeEmail,
  type CancellationNoticeBooking,
  type CancellationNoticeRecipientKind,
  type CancellationNoticeStudent,
} from './classCancellationNoticeEmail'
import type { TeacherScheduleTeacher } from './teacherScheduleEmail'

const db = new Firestore()
// Cùng secret với email nhắc lịch (firebase-functions gộp param trùng tên).
const resendApiKey = defineSecret('RESEND_API_KEY')
// Collection chỉ Admin SDK ghi/đọc (rules mặc định chặn client).
const DELIVERIES = 'classCancellationEmailDeliveries'
const PROCESSING_LEASE_MS = 2 * 60 * 1000
const STAFF_ROLES = new Set(['admin', 'student_manager', 'teacher_manager'])

export type CancellationNoticeOutcome = 'sent' | 'already_sent' | 'no_email' | 'failed' | 'busy'

async function sendEmail(
  apiKey: string,
  recipient: string,
  body: { subject: string; text: string; html: string },
  idempotencyKey?: string,
): Promise<string> {
  const sender = process.env.REMINDER_EMAIL_FROM?.trim()
  if (!sender) throw new Error('REMINDER_EMAIL_FROM is not configured')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify({ from: sender, to: [recipient], subject: body.subject, text: body.text, html: body.html }),
  })
  const result = await response.json().catch(() => ({})) as { id?: string; message?: string }
  if (!response.ok || !result.id) throw new Error(`Resend failed: ${result.message || response.status}`)
  return result.id
}

/**
 * Giữ "khoá" gửi cho một người nhận. Đã gửi rồi → 'already_sent' (trừ khi giáo vụ bấm gửi lại),
 * đang có tiến trình khác gửi → 'busy'. Nhờ vậy bấm lặp / hai người cùng bấm không gửi 2 mail.
 */
async function acquire(
  deliveryId: string,
  data: Record<string, unknown>,
  resend: boolean,
  nowMs: number,
): Promise<'ok' | 'already_sent' | 'busy'> {
  const ref = db.collection(DELIVERIES).doc(deliveryId)
  return db.runTransaction(async (transaction) => {
    const current = await transaction.get(ref)
    const existing = current.data() as { status?: string; processingLeaseUntil?: Timestamp } | undefined
    const leaseUntil = existing?.processingLeaseUntil?.toMillis() ?? 0
    if (existing?.status === 'processing' && leaseUntil > nowMs) return 'busy'
    if (existing?.status === 'sent' && !resend) return 'already_sent'
    transaction.set(ref, {
      ...data,
      status: 'processing',
      processingLeaseUntil: Timestamp.fromMillis(nowMs + PROCESSING_LEASE_MS),
      attemptCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
      ...(current.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    }, { merge: true })
    return 'ok'
  })
}

async function deliver(input: {
  apiKey: string
  bookingId: string
  kind: CancellationNoticeRecipientKind
  recipient: string | undefined
  body: () => { subject: string; text: string; html: string }
  resend: boolean
  actorUid: string
}): Promise<CancellationNoticeOutcome> {
  const deliveryId = cancellationNoticeDeliveryId(input.bookingId, input.kind)
  const ref = db.collection(DELIVERIES).doc(deliveryId)
  if (!isCancellationNoticeEmail(input.recipient)) {
    await ref.set({
      bookingId: input.bookingId, kind: input.kind, status: 'no_email', requestedBy: input.actorUid,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => undefined)
    return 'no_email'
  }
  const recipient = input.recipient.trim().toLowerCase()
  const lock = await acquire(deliveryId, {
    bookingId: input.bookingId, kind: input.kind, recipient, requestedBy: input.actorUid,
  }, input.resend, Date.now())
  if (lock !== 'ok') return lock

  try {
    // Lần gửi tự động dùng Idempotency-Key để Resend không gửi trùng khi mạng chập chờn;
    // giáo vụ chủ động "Gửi lại" thì gửi bản mới.
    const messageId = await sendEmail(input.apiKey, recipient, input.body(), input.resend ? undefined : deliveryId)
    await ref.set({
      status: 'sent', messageId, sentAt: FieldValue.serverTimestamp(),
      processingLeaseUntil: FieldValue.delete(), failureReason: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true })
    return 'sent'
  } catch (error) {
    const failureReason = error instanceof Error ? error.message : String(error)
    logger.error('Class cancellation notice email failed', { bookingId: input.bookingId, kind: input.kind, error: failureReason })
    await ref.set({
      status: 'failed', failureReason, failedAt: FieldValue.serverTimestamp(),
      processingLeaseUntil: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => undefined)
    return 'failed'
  }
}

/**
 * Giáo vụ đã DUYỆT huỷ lớp (transaction phía client) → gửi email cho học viên và gia sư.
 * Chỉ gửi khi ca thật sự ở trạng thái `teacherCancellationStatus: 'approved'`; không đổi
 * ca, không đổi kim cương. Kết quả ghi tóm tắt (không có địa chỉ email) lên ca để trang
 * giáo vụ hiển thị và cho phép gửi lại.
 */
export const sendClassCancellationNotice = onCall({
  region: 'asia-southeast1',
  timeoutSeconds: 60,
  memory: '256MiB',
  maxInstances: 10,
  secrets: [resendApiKey],
}, async (request) => {
  const uid = request.auth?.uid
  if (!uid) throw new HttpsError('unauthenticated', 'Vui lòng đăng nhập lại.')
  const actor = await db.collection('users').doc(uid).get()
  if (!STAFF_ROLES.has(String(actor.data()?.role || ''))) {
    throw new HttpsError('permission-denied', 'Chỉ giáo vụ / quản lý được gửi email huỷ lớp.')
  }

  const bookingId = typeof request.data?.bookingId === 'string' ? request.data.bookingId.trim() : ''
  if (!bookingId || bookingId.includes('/') || bookingId.length > 200) throw new HttpsError('invalid-argument', 'Thiếu mã ca học.')
  const resend = request.data?.resend === true
  const targetsInput = Array.isArray(request.data?.targets) ? request.data.targets : ['student', 'teacher']
  const targets = new Set<CancellationNoticeRecipientKind>(
    targetsInput.filter((item: unknown): item is CancellationNoticeRecipientKind => item === 'student' || item === 'teacher'),
  )
  if (targets.size === 0) throw new HttpsError('invalid-argument', 'Chưa chọn người nhận.')

  const apiKey = resendApiKey.value().trim()
  if (!apiKey || apiKey === 'disabled') throw new HttpsError('failed-precondition', 'Máy chủ chưa cấu hình dịch vụ gửi email.')

  const bookingRef = db.collection('bookingRequests').doc(bookingId)
  const bookingSnapshot = await bookingRef.get()
  if (!bookingSnapshot.exists) throw new HttpsError('not-found', 'Không tìm thấy ca học.')
  const booking = { id: bookingSnapshot.id, ...bookingSnapshot.data() } as CancellationNoticeBooking
  if (booking.teacherCancellationStatus !== 'approved') {
    throw new HttpsError('failed-precondition', 'Ca này chưa được duyệt huỷ nên không gửi email huỷ.')
  }

  const [studentSnapshot, teacherSnapshot] = await Promise.all([
    targets.has('student') && booking.studentId ? db.collection('students').doc(booking.studentId).get() : Promise.resolve(null),
    targets.has('teacher') && booking.teacherId ? db.collection('teachers').doc(booking.teacherId).get() : Promise.resolve(null),
  ])
  const student = (studentSnapshot?.exists ? studentSnapshot.data() : undefined) as CancellationNoticeStudent | undefined
  const teacher = (teacherSnapshot?.exists ? teacherSnapshot.data() : undefined) as TeacherScheduleTeacher | undefined

  const result: Partial<Record<CancellationNoticeRecipientKind, CancellationNoticeOutcome>> = {}
  if (targets.has('student')) {
    result.student = await deliver({
      apiKey, bookingId, kind: 'student', recipient: student?.email, resend, actorUid: uid,
      body: () => buildStudentCancellationNoticeEmail(booking, student || {}),
    })
  }
  if (targets.has('teacher')) {
    result.teacher = await deliver({
      apiKey, bookingId, kind: 'teacher', recipient: teacher?.status === 'resigned' ? undefined : teacher?.email, resend, actorUid: uid,
      body: () => buildTeacherCancellationNoticeEmail(booking, teacher || {}),
    })
  }

  // Tóm tắt trạng thái để giao diện hiển thị; 'busy' / 'already_sent' không ghi đè kết quả cũ.
  const summary: Record<string, unknown> = {}
  for (const [kind, outcome] of Object.entries(result)) {
    if (outcome === 'sent' || outcome === 'no_email' || outcome === 'failed') {
      summary[`teacherCancellationEmail.${kind}`] = outcome
    }
  }
  if (Object.keys(summary).length > 0) {
    await bookingRef.update({ ...summary, 'teacherCancellationEmail.updatedAt': FieldValue.serverTimestamp() })
      .catch((error) => logger.warn('Could not record cancellation email summary', { bookingId, error: String(error) }))
  }
  logger.info('Class cancellation notice processed', { bookingId, resend, ...result })
  return result
})
