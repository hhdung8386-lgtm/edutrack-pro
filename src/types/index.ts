import { Timestamp } from 'firebase/firestore'

export interface TopUpBatch {
  id: string
  createdAt: string // format DD/MM/YYYY
  totalSessions: number
  /** Metadata mới; dữ liệu cũ không có vẫn suy ra từ totalSessions. */
  kind?: 'payment' | 'gift'
  learningMinutes?: number
  diamonds?: number
  content?: string
  paymentDate?: string
  reason?: string
  note?: string
}

export interface CountryPriceInfo {
  price: number
  currency: string
  isDefault?: boolean
}

export interface StudentSubject {
  /** Stable course wallet key; courseIdentity resolves the catalog for repeated courses. */
  subjectId: string
  /** Default SALE for new scheduling only; existing booking snapshots stay immutable. */
  promoDiscountPercent?: number
  subjectName: string
  totalSessions: number
  usedSessions: number
  remainingSessions: number
  minutesPerSession: number
  totalMinutes: number
  usedMinutes: number
  remainingMinutes: number
  pricePerMinute: number
  pricePerMinuteVN?: number
  pricePerMinutePH?: number
  pricePerMinuteNative?: number
  batches?: TopUpBatch[]
  curriculumLink?: string
  supplementaryCurriculumLink?: string
  /** Giáo trình admin bấm "Thêm giáo trình"; gói cũ không có field này. */
  additionalCurriculumLinks?: string[]
  timetableNote?: string
  studentRequests?: string[]
  otherCountriesPrices?: Record<string, number>
  countryPrices?: Record<string, CountryPriceInfo>
  currency?: string
  focusSkills?: string[]
}

/** Một đợt cộng phút gọi (Free Talk) do admin ghi nhận; quỹ tách riêng khỏi kim cương/khóa học. */
export interface FreeTalkBatch {
  id: string
  minutes: number
  content: string
  /** dd/mm/yyyy */
  date: string
  note?: string
  addedBy?: string
}

export interface Student {
  id: string
  code: string
  name: string
  /** Hồ sơ cũ không có field này luôn được hiểu là học viên 1 kèm 1. */
  recordType?: 'individual' | 'group_class'
  /** Danh sách lớp nhóm mà tài khoản học viên đang tham gia. */
  groupClassIds?: string[]
  /** Chỉ dùng trên hồ sơ lớp nhóm được lưu tương thích trong collection students. */
  enrolledStudentIds?: string[]
  enrolledStudents?: GroupClassMember[]
  /** Lớp nhóm cũ không có field này luôn được hiểu là lớp online. */
  classDeliveryMode?: 'online' | 'offline'
  /** Địa điểm học trực tiếp; chỉ dùng cho lớp offline. */
  offlineLocation?: string
  parentPhone: string
  email?: string
  subjectId: string
  subjectName?: string
  branchId?: string
  branchName?: string
  /** Nhóm vận hành do admin phân loại thủ công; hồ sơ cũ không có field này được hiểu là chưa phân loại. */
  learningScheduleType?: 'unclassified' | 'fixed' | 'flexible' | 'offline'
  totalSessions: number
  usedSessions: number
  remainingSessions: number
  minutesPerSession: number
  totalMinutes?: number
  usedMinutes?: number
  remainingMinutes?: number
  reservedMinutes?: number
  heldMinutes?: number
  /** Quỹ phút gọi Free Talk (Meet123 / Top Teacher). Phút đã dùng thật tính từ cuộc gọi đã nhận máy. */
  freetalkTotalMinutes?: number
  freetalkUsedMinutes?: number
  freetalkRemainingMinutes?: number
  freetalkBatches?: FreeTalkBatch[]
  /** Buổi học viên tự huỷ đang chờ đặt lại. Còn giá trị = học viên chưa được huỷ buổi tiếp theo. */
  pendingRebookBookingId?: string
  /** Số kim cương đang bị giữ cho nghĩa vụ đặt lại (dùng lại khi đặt buổi mới, không trừ thêm). */
  pendingRebookPoints?: number
  status: 'active' | 'inactive' | 'expired' | 'reserved'
  /** Lần gần nhất giáo vụ báo "sắp hết / đã hết buổi" qua Zalo (trang Báo sắp hết buổi). */
  lowSessionNotice?: import('@/lib/lowSessionNotice').LowSessionNoticeRecord
  subjects?: StudentSubject[]
  classroomURL?: string
  /** @deprecated Link sách giờ nằm trong gói môn học (StudentSubject.curriculumLink); field cũ có thể còn tồn tại trong dữ liệu Firestore */
  textbookURL?: string
  rewardPoints?: number
  lifetimeRewardPoints?: number
  monthlyRewardPoints?: number
  /** Giới tính dùng để chọn nhân vật mặc định khi admin tạo hồ sơ. */
  gender?: 'male' | 'female'
  profileAvatarId?: string
  /** Ảnh đại diện do học viên tự tải; nếu trống sẽ dùng profileAvatarId. */
  profilePhotoURL?: string
  /** Hint giao diện của pilot; quyền thật được giữ trong backend-only allowlist. */
  onlineClassroomPilotEnabled?: boolean
  onlineClassroomPilotUpdatedAt?: Timestamp
  onlineClassroomPilotUpdatedBy?: string
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface GroupClassMember {
  studentId: string
  studentCode: string
  studentName: string
}

export interface Teacher {
  id: string
  code: string
  name: string
  subjectIds: string[]
  subjectNames?: string[]
  subjectRates?: Record<string, number>
  branchId?: string
  branchName?: string
  level: number
  bio: string
  photoURL: string
  /** Dấu thời gian gia sư đã dùng quyền tự tải ảnh một lần. */
  photoSelfUploadedAt?: Timestamp
  status: 'active' | 'inactive' | 'resigned'
  /** Nickname đã thu hồi khi gia sư nghỉ dạy; chỉ lưu để đối soát lịch sử. */
  releasedNickname?: string
  resignedAt?: Timestamp
  resignedBy?: string
  updatedAt?: Timestamp
  gender?: 'male' | 'female'
  teacherGrade?: 'A' | 'B' | 'C' | 'PH' | 'SA'
  contractAccepted?: boolean
  /** true = chỉ là Tester (ứng tuyển kiểm thử, không phải gia sư dạy thật) */
  isTester?: boolean
  country?: string
  timezoneOffset?: number
  /** Quyền mở trang Điểm danh bù riêng cho gia sư; thiếu field = khóa. */
  attendancePageEnabled?: boolean
  attendancePageUpdatedAt?: Timestamp
  attendancePageUpdatedBy?: string
  /** Hint giao diện của pilot; quyền thật được giữ trong backend-only allowlist. */
  onlineClassroomPilotEnabled?: boolean
  onlineClassroomPilotUpdatedAt?: Timestamp
  onlineClassroomPilotUpdatedBy?: string
  pointsPer25Minutes?: number
  bookingPriority?: number
  totalApprovedMinutes?: number
  // Interview fields
  yob?: number
  livingArea?: string
  /** Khu vực sinh sống (Miền Bắc/Trung/Nam) — admin chọn; thiếu field = chưa cập nhật. */
  livingRegion?: 'north' | 'central' | 'south' | ''
  /** Email liên hệ của gia sư (khác email đăng nhập nội bộ), dùng để gửi nhắc lịch dạy. */
  email?: string
  /** Đã hoàn thành Chương trình Đào tạo Gia sư tại 123English (60 giờ) — admin xác nhận */
  trainedAt123English?: boolean
  degreeType?: string
  university?: string
  major?: string
  gradYear?: string
  gpa?: string
  academicAwards?: string
  scholarship?: string
  ielts?: string
  toeic?: string
  toefl?: string
  cefr?: string[]
  tesolTefl?: string
  pedagogicalCert?: string
  otherCerts?: string
  teachingYears?: number
  studentsTaughtCount?: number
  studentAgesTaught?: string
  teachingFormats?: string[]
  /** Mã các khu vực tại TP.HCM mà gia sư có thể nhận lớp trực tiếp. */
  offlineTeachingAreas?: string[]
  studentResults?: string
  strengths?: string[]
  otherStrengths?: string
  languagesTaught?: string[]
  academicSubjectsTaught?: string[]
  certificates?: TeacherCertificate[]
  bankName?: string
  bankAccountNo?: string
  bankAccountName?: string
  youtubeLink?: string
  createdAt: Timestamp
}

export type TeacherDirectoryCategory = 'online' | 'offline' | 'tester'

export interface TeacherCertificate {
  category: 'foreign_language' | 'pedagogical' | 'other'
  title: string
  description?: string
  score: string
  fileURL?: string
  verified?: boolean
  verifiedBy?: string
  verifiedAt?: Timestamp
  voided?: boolean
  voidedBy?: string
  status: 'approved' | 'pending' | 'rejected'
  createdAt?: Timestamp
}

export interface Subject {
  id: string
  name: string
  pricePerMinute: number
  pricePerMinuteVN?: number
  pricePerMinutePH?: number
  pricePerMinuteNative?: number
  otherCountriesPrices?: Record<string, number>
  countryPrices?: Record<string, CountryPriceInfo>
  status: 'active' | 'inactive'
  createdAt: Timestamp
  currency?: string
  /** Chú thích môn do admin nhập, hiển thị cho gia sư; môn cũ không có field này. */
  teacherNote?: string
  /** Soft delete: giữ document làm tombstone để mọi dữ liệu lịch sử còn đọc được. */
  isDeleted?: boolean
  deletedAt?: Timestamp
  deletedBy?: string
  /** Trạng thái đồng bộ tên sang các snapshot; optional để tương thích môn cũ. */
  nameSyncPending?: boolean
  nameSyncedValue?: string
  nameSyncedAt?: Timestamp
}

// Báo cáo buổi học có cấu trúc (form điểm danh mẫu mới).
// Bài cũ không có các field này -> luôn optional, hiển thị fallback qua `comment`.
export interface LessonReport {
  knowledgeDone: boolean
  knowledgeComment: string
  gamesDone: boolean
  gamesComment: string
  exercisesDone: boolean
  exercisesComment: string
}

/**
 * Phần bắt buộc của buổi VẮNG KHÔNG PHÉP (dặn dò gia sư gửi học viên/phụ huynh).
 * Buổi cũ không có field này -> optional, màn hình cũ vẫn đọc `comment` như trước.
 */
export interface LessonAbsenceReport {
  advice: string
}

/** Một loại bài tập về nhà đã giao (gia sư chọn tối đa 2 loại mỗi buổi). */
export interface LessonHomeworkItem {
  type: 'video' | 'writing' | 'reading' | 'listening' | 'vocabulary'
  content: string
}

/**
 * Immutable remuneration agreed when an administrator publishes a Class Hunt.
 * It is copied only from a confirmed Class Hunt booking to its lesson/payroll
 * records. Older records deliberately omit it and keep their legacy formula.
 */
export interface ClassHuntCompensation {
  version: 1
  ratePerMinute: number
  currency: 'VND'
  formula: 'flat_per_minute'
}

export interface Lesson {
  id: string
  studentId: string
  studentCode: string
  studentName: string
  /** Snapshot lớp nhóm tại thời điểm điểm danh; buổi cũ/1 kèm 1 không có. */
  groupClassId?: string
  groupClassCode?: string
  groupClassName?: string
  groupClassMemberIds?: string[]
  teacherId: string
  teacherCode: string
  teacherName: string
  /** Exact course wallet key; decode with courseIdentity only for catalog reads. */
  subjectId: string
  subjectName: string
  curriculumLink?: string
  date: string
  /** 0 phút = vắng có phép (vẫn ghi nhận buổi nhưng không tính giờ dạy). */
  minutes: 0 | 25 | 50 | 75 | 100
  comment: string
  /** Chuỗi bài tập về nhà (giữ nguyên cho mọi màn hình & dữ liệu cũ). */
  homework: string
  /** Bản có cấu trúc của bài tập về nhà (buổi cũ không có field này). */
  homeworkItems?: LessonHomeworkItem[]
  book?: string
  pages?: string
  report?: LessonReport | null
  /** Dặn dò bắt buộc khi vắng không phép (buổi cũ / buổi có mặt không có field này). */
  absenceReport?: LessonAbsenceReport | null
  rating?: number | null
  imageURLs: string[]
  /** 'cancelled' = gia sư tự huỷ buổi điểm danh của mình khi CHƯA được duyệt. */
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  attendanceStatus?: 'present' | 'with_permission' | 'without_permission'
  rejectedReason?: string
  cancelledAt?: Timestamp
  cancelledBy?: string
  cancelledReason?: string
  sessionsBeforeApproval: number
  sessionsAfterApproval: number
  minutesBeforeApproval?: number
  minutesAfterApproval?: number
  teacherLevel?: number
  pricePerMinute?: number
  /** Immutable Class Hunt rate copied from a confirmed booking, when applicable. */
  classHuntCompensation?: ClassHuntCompensation
  salary?: number
  teacherRate?: number
  approvedAt?: Timestamp
  approvedBy?: string
  bookingRequestId?: string
  /** Các ca được gộp thành một buổi điểm danh (ví dụ 2 ca 25 phút = 1 buổi 50 phút). */
  bookingRequestIds?: string[]
  /**
   * Buổi vắng "ăn theo" ca 25 phút liền trước (id của buổi gốc).
   * Buổi này luôn 0 phút để chỉ tính tiền MỘT lần 25 phút cho cả cụm.
   */
  absenceFollowUpOf?: string
  /** Đã nhả phần phút giữ chỗ của ca đặt lịch tương ứng hay chưa (chống nhả 2 lần). */
  bookingHoldConsumed?: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
  currency?: string
  points?: number
  pointsPer25Minutes?: number
  /** Dấu vết khi admin mở lại một buổi đã trả lương để kiểm tra. */
  payrollPaidBeforeReopen?: boolean
  payrollPaidAmount?: number
  payrollPaidCurrency?: string
  payrollPaidAt?: Timestamp
  /** Immutable withholding facts carried through a review/re-approval of a paid lesson. */
  payrollPaidTaxWithheldAmount?: number
  payrollPaidNetAmount?: number
  payrollPaidTaxSettlement?: PayrollTaxSettlement
  /** Kết quả đối chiếu với lịch đã xếp tại thời điểm gia sư gửi điểm danh. */
  scheduleCheck?: LessonScheduleCheckSnapshot
  /**
   * Dấu vết cấu trúc tối thiểu khi giáo vụ hạch toán lịch cũ sang gói hiện tại.
   * Giáo viên có thể đọc lesson của mình, nên lý do tự do và UID người xử lý chỉ
   * được lưu trong adminLogs; record này không được sao chép sang publicLessons.
   */
  bookingSubjectReconciliation?: LessonBookingSubjectReconciliation
  /** Số buổi điểm danh của cùng học viên + cùng gia sư trong ngày, tính cả buổi này. */
  sameDayCount?: number
}

export interface LessonBookingSubjectReconciliation {
  kind: 'prelinked_subject_mismatch'
  bookingIds: string[]
  bookingSubjectId: string
  bookingSubjectName?: string
  reportedSubjectId: string
  reportedSubjectName?: string
  settlementSubjectId: string
  settlementSubjectName: string
  reconciledAt: Timestamp
}

/** Ảnh chụp kết quả đối chiếu lịch, lưu kèm buổi dạy để giáo vụ xem lại không tốn truy vấn. */
export interface LessonScheduleCheckSnapshot {
  status: 'matched' | 'ambiguous' | 'time_mismatch' | 'subject_mismatch' | 'mismatch_day' | 'other_teacher' | 'no_booking'
  scheduledDates: string[]
  bookingId?: string
  /** Toàn bộ ca ghép vào một buổi dài (ví dụ 2 ca 25 phút cho buổi 50 phút). */
  bookingIds?: string[]
  bookingStart?: string
  bookingEnd?: string
  /** Thời lượng suy ra từ bookingStart/bookingEnd khi nó mâu thuẫn với lịch lưu. */
  timeRangeActualMinutes?: number
  /** Thời lượng booking đang lưu khi nó mâu thuẫn với khoảng giờ hiển thị. */
  timeRangeExpectedMinutes?: number
  minutesMismatch?: number
  /** Explicit booking subjects found for the same student/tutor/date but not for this lesson's subject. */
  bookingSubjectNames?: string[]
  otherTeacherNames?: string[]
  checkedAt: string
  windowDays: number
}

/**
 * Immutable tax facts recorded when a payroll settlement is marked paid.
 * The per-line `taxWithheldAmount`/`netPaidAmount` fields add up to this
 * shared snapshot without duplicating its total in payroll reports.
 */
export interface PayrollTaxSettlement {
  id: string
  version: 'monthly-gross-v1'
  month: string
  currency: string
  grossAmount: number
  taxAmount: number
  netAmount: number
  taxableMonthGrossAmount: number
  taxableMonthTaxAmount: number
  previouslyWithheldAmount: number
  policy: {
    version: 'monthly-gross-v1'
    enabled: boolean
    thresholdAmount: number
    ratePercent: number
    mode?: 'percent' | 'fixed'
    fixedAmount?: number
    currency: string
    effectiveFromMonth?: string
  }
  settledAt?: Timestamp
  settledBy?: string
}

export interface Payroll {
  id: string
  teacherId: string
  teacherName: string
  lessonId: string
  /** 'adjustment' = khoản thưởng (amount > 0) hoặc khấu trừ (amount < 0) do admin thêm tay */
  type?: 'adjustment'
  adjustmentNote?: string
  adjustmentSource?: 'late_teacher_cancellation' | 'teacher_late_arrival'
  sourceBookingId?: string
  createdBy?: string
  evaluationId?: string
  rewardKind?: 'evaluation_base' | 'student_registration'
  amount: number
  minutes: number
  pricePerMinute: number
  level: number
  /** Immutable Class Hunt rate copied from its approved lesson, when applicable. */
  classHuntCompensation?: ClassHuntCompensation
  month: string
  paid?: boolean
  paidAt?: Timestamp
  /** Amount withheld from this gross line in its immutable paid settlement. */
  taxWithheldAmount?: number
  /** Amount actually paid for this line: `amount - taxWithheldAmount`. */
  netPaidAmount?: number
  taxSettlement?: PayrollTaxSettlement
  voided?: boolean
  voidedAt?: Timestamp
  voidedBy?: string
  createdAt: Timestamp
  currency?: string
}

export interface BookingRequest {
  id: string
  status: 'pending' | 'confirmed' | 'completed' | 'rejected' | 'released'
  teacherId: string
  teacherCode: string
  teacherName: string
  teacherPhotoURL?: string
  studentId: string
  studentCode: string
  studentName: string
  /** Snapshot lớp nhóm tại thời điểm xếp lịch; booking cũ/1 kèm 1 không có. */
  groupClassId?: string
  groupClassCode?: string
  groupClassName?: string
  groupClassMemberIds?: string[]
  /** Exact course wallet key; keep intact for holds, approval and refunds. */
  subjectId?: string
  subjectName?: string
  requestedDay: DayOfWeek
  requestedDate?: string
  requestedWeekStart?: string
  requestedStart: string
  requestedEnd: string
  requestedMinutes: 25 | 50 | 75 | 100
  availableMinutesAtRequest?: number
  heldMinutesAtRequest?: number
  note?: string
  adminNote?: string
  classroomURL?: string
  curriculumLink?: string
  createdAt: Timestamp
  confirmedAt?: Timestamp
  confirmedBy?: string
  rejectedAt?: Timestamp
  rejectedBy?: string
  releasedAt?: Timestamp
  releasedBy?: string
  lessonId?: string
  completedAt?: Timestamp
  currency?: string
  heldImmediately?: boolean
  requestedPoints?: number
  pointsPer25Minutes?: number
  teacherConfirmationDeadlineAt?: Timestamp
  /** Phản hồi trực tiếp của gia sư trước khi học vụ xử lý yêu cầu. */
  teacherResponse?: 'pending' | 'accepted' | 'declined'
  teacherRespondedAt?: Timestamp
  teacherRespondedBy?: string
  /** Buổi bị học viên tự huỷ nhưng kim cương vẫn được GIỮ, chờ đặt lại (không hoàn về khả dụng). */
  pendingRebook?: boolean
  /** Số kim cương đang giữ cho nghĩa vụ đặt lại của buổi này. */
  rebookHoldPoints?: number
  /** Đã hoàn thành nghĩa vụ: đặt lại bằng buổi mới nào. */
  rebookedAt?: Timestamp
  rebookedByBookingId?: string
  /** Lớp được tạo từ luồng CLASS HUNTING sau khi gia sư thắng lượt nhận. */
  classHuntId?: string
  /** Immutable rate assigned by the Class Hunt publisher; never edited by the parent. */
  classHuntCompensation?: ClassHuntCompensation
  /** Lớp ưu đãi (Sale): % giảm lương GV + kim cương HV, server ghi lúc gia sư nhận lớp. */
  classHuntPromoDiscountPercent?: number
  /** Local audit-only sentinel for malformed compensation; never persisted. */
  classHuntCompensationInvalid?: boolean
  /** Parent portal marker: this Class Hunt booking must be changed through admin support. */
  parentRebookManaged?: boolean
  /** Giáo vụ xử lý phần kim cương đang giữ từ Sổ giữ kim cương (có ghi adminLogs). */
  holdResolution?: 'overdue_released' | 'undated_released' | 'approved_lesson_settled' | 'pending_rebook_released'
  holdResolvedAt?: Timestamp
  holdResolvedBy?: string
  /** Gia sư xin huỷ ca (xin nghỉ) → giáo vụ duyệt mới nhả ca và kim cương đang giữ. */
  teacherCancellationStatus?: TeacherClassCancellationStatus
  teacherCancellationReason?: string
  teacherCancellationRequestedAt?: Timestamp
  teacherCancellationRequestedBy?: string
  /** Snapshot mức phạt lúc server nhận yêu cầu; chỉ vào lương khi giáo vụ duyệt huỷ. */
  teacherCancellationPenaltyAmount?: number
  teacherCancellationPenaltyCurrency?: 'VND'
  teacherCancellationNoticeMinutes?: number
  teacherCancellationPenaltyAcceptedAt?: Timestamp
  teacherCancellationPenaltyPayrollId?: string
  teacherCancellationResolvedAt?: Timestamp
  teacherCancellationResolvedBy?: string
  /** Ghi chú của giáo vụ khi duyệt/từ chối, gia sư đọc được. */
  teacherCancellationAdminNote?: string
  /** Kết quả email báo huỷ (server ghi, không chứa địa chỉ email). */
  teacherCancellationEmail?: {
    student?: 'sent' | 'no_email' | 'failed'
    teacher?: 'sent' | 'no_email' | 'failed'
    updatedAt?: Timestamp
  }
  /**
   * Gia sư đề xuất tối đa 3 lịch học bù (giờ VN) khi xin huỷ. Chỉ là ghi chú cho
   * giáo vụ sắp xếp — không tạo ca, không giữ kim cương. Yêu cầu cũ không có trường này.
   */
  teacherCancellationMakeupProposals?: TeacherCancellationMakeupProposal[]
  /**
   * Chấm công giờ vào lớp: callable recordTeacherClassroomEntry ghi GIỜ MÁY CHỦ khi gia sư
   * bấm "Vào lớp" trên Lịch dạy. FirstAt = lần bấm đầu trong khung (60' trước giờ học → hết ca).
   */
  teacherClassroomEntryFirstAt?: Timestamp
  teacherClassroomEntryLastAt?: Timestamp
  teacherClassroomEntryCount?: number
  /** Phút trễ của lần bấm đầu so với giờ bắt đầu ca; âm = vào sớm. */
  teacherClassroomEntryLateMinutes?: number
  /** Khoản khấu trừ lương do giáo vụ xác nhận vào trễ cho ca này. */
  teacherLatePenaltyPayrollId?: string
  teacherLatePenaltyAt?: Timestamp
  teacherLatePenaltyBy?: string
  teacherClassroomEntryBy?: string
}

export interface TeacherCancellationMakeupProposal {
  /** YYYY-MM-DD theo giờ Việt Nam */
  date: string
  /** HH:MM theo giờ Việt Nam */
  time: string
}

export type TeacherClassCancellationStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn' | 'closed'

export interface AdminLog {
  id: string
  adminId: string
  adminName?: string
  action: string
  targetType: string
  targetId: string
  changes: Record<string, unknown>
  createdAt: Timestamp
}

export interface UserDoc {
  uid: string
  email: string
  role: 'admin' | 'teacher' | 'inactive_teacher'
  teacherId?: string
  displayName?: string
  createdAt: Timestamp
}

export interface TimeRange {
  start: string  // e.g. '08:00'
  end: string    // e.g. '12:00'
}

export interface DayAvailability {
  available: boolean
  timeRanges: TimeRange[]
}

export type DayOfWeek = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'

export interface TeacherAvailability {
  id: string              // = teacherId
  teacherId: string
  slots: Record<DayOfWeek, DayAvailability>
  weekOverrides?: Record<string, {
    slots: Record<DayOfWeek, DayAvailability>
    note?: string
    updatedAt?: string
  }>
  note: string
  updatedAt: Timestamp
}

export type LessonStatus = 'pending' | 'approved' | 'rejected'
export type StudentStatus = 'active' | 'inactive' | 'expired'
export type TeacherStatus = 'active' | 'inactive' | 'resigned'
export type MinutePreset = 25 | 50 | 75 | 100

export interface SystemNotification {
  id: string
  title: string
  content: string
  color: 'indigo' | 'emerald' | 'amber' | 'rose' | 'sky'
  iconName: 'Bell' | 'Calendar' | 'ClipboardList' | 'ShieldAlert' | 'Clock' | 'MessageSquare'
  targetType: 'teachers' | 'students' | 'managers'
  targetIds: string[] // Empty means "all" in that targetType
  senderId: string
  senderName: string
  createdAt: Timestamp
  readBy?: string[] // array of user/student/teacher IDs
}

export interface BookingCancellationRequest {
  id: string
  studentId: string
  studentCode: string
  studentName: string
  bookingId: string
  requestedAt: Timestamp
  status: 'pending' | 'approved' | 'rejected'
  rejectedReason?: string
  resolvedAt?: Timestamp
  resolvedBy?: string
}

export type RewardCategory = 'all' | 'study' | 'stationery' | 'supplies' | 'card' | 'other'

export interface RewardGift {
  id: string
  name: string
  category: Exclude<RewardCategory, 'all'>
  points: number
  imageURL?: string
  description?: string
  status: 'active' | 'inactive'
  featured?: boolean
  stock: number
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

export interface RewardRedemption {
  id: string
  studentId: string
  studentCode: string
  studentName: string
  giftId: string
  giftName: string
  points: number
  createdAt: Timestamp
  status: 'pending' | 'approved' | 'fulfilled' | 'rejected' | 'shipped' | 'delivered' | 'cancelled'
  shippingAddress?: string
  notes?: string
  note?: string
  reviewedAt?: Timestamp
  reviewedBy?: string
}

export interface PaymentSettings {
  bankName: string
  accountName: string
  accountNumber: string
  qrImageURL: string
  bankAccountNo?: string
  bankAccountName?: string
  qrTemplate?: string
  contactPhone?: string
  contactZalo?: string
  guideVideoUrl?: string
  transferPrefix?: string
  supportNote?: string
  payrollTaxEnabled?: boolean
  payrollTaxThresholdAmount?: number
  payrollTaxRatePercent?: number
  payrollTaxMode?: 'percent' | 'fixed'
  payrollTaxFixedAmount?: number
  payrollTaxCurrency?: string
  payrollTaxEffectiveFromMonth?: string
  payrollTaxUpdatedAt?: Timestamp
  payrollTaxUpdatedBy?: string
  updatedAt?: Timestamp
}

export interface TopUpPackage {
  id: string
  name: string
  price: number
  currency: string
  sessions: number
  minutesPerSession: number
  totalMinutes: number
  status: 'active' | 'inactive'
  featured?: boolean
  subjectId: string
  subjectName: string
  validityDays?: number
  /** Mỗi dòng là một ý gạch đầu dòng trên thẻ gói của học viên. */
  description?: string
  /** Nhãn nhóm hiển thị trên thẻ (vd: Giao tiếp, Luyện thi). */
  category?: string
  /** Giá niêm yết gốc; lớn hơn price thì thẻ hiện giá gạch + mức giảm. 0/trống = không giảm. */
  originalPrice?: number
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

export interface TopUpRequest {
  id: string
  studentId: string
  studentCode: string
  studentName: string
  packageId: string
  packageName: string
  subjectId: string
  subjectName: string
  price: number
  currency: string
  totalMinutes: number
  sessions: number
  transferContent: string
  createdAt?: Timestamp
  status: 'pending' | 'approved' | 'rejected'
  rejectedReason?: string
  reviewedAt?: Timestamp
  reviewedBy?: string
}
