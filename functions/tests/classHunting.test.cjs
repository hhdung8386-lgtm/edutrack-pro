const assert = require('node:assert/strict')
const test = require('node:test')

const {
  CLASS_HUNT_DEFAULT_TTL_MINUTES,
  CLASS_HUNT_MAX_SESSIONS,
  CLASS_HUNT_COMPENSATION_CURRENCY,
  CLASS_HUNT_COMPENSATION_FORMULA,
  CLASS_HUNT_COMPENSATION_VERSION,
  ClassHuntValidationError,
  affordableClassHuntSessionCount,
  availableClassHuntSessionCount,
  buildClassHuntDraft,
  classHuntSubjectAvailability,
  classHuntClaimConflictReason,
  classHuntCompensationAmount,
  buildFutureClassHuntSessions,
  classHuntDateTimeMs,
  classHuntLessonPoints,
  classHuntPublishRetryMatches,
  classHuntPublicSlot,
  classHuntPublishFingerprint,
  classHuntPublishRequestDocumentId,
  createClassHuntCompensation,
  decideClassHuntClaim,
  effectiveClassHuntStatus,
  effectiveClassHuntHeldPoints,
  findClassHuntBookingConflicts,
  classHuntTeacherScheduleWindow,
  CLASS_HUNT_ACTIVE_BOOKING_STATUSES,
  hasAcceptedClassHuntContract,
  hasCanonicalClassHuntTeacherLogin,
  hasSufficientClassHuntPointBalance,
  heldPointsForClassHuntBookings,
  heldPointsForClassHuntSubject,
  isActiveIndividualOnlineStudent,
  isClassHuntTeacherProfileComplete,
  isClassHuntCompensation,
  isClassHuntSessionShape,
  isEligibleOnlineClassHuntTeacher,
  isSafeClassHuntClientRequestId,
  normalizeClassHuntSessionSelectionMode,
  normalizeClassHuntStudentAudience,
  resolveClassHuntSubjectFund,
  sanitizeClassHuntForTeacher,
  studentClassHuntTotals,
  teacherMatchesClassHuntSubject,
} = require('../lib/classHunting.js')

// 09:00 on Tuesday, 01 September 2026 in Vietnam (UTC+7).
const NOW_MS = Date.UTC(2026, 8, 1, 2, 0, 0)

function mondaySession(overrides = {}) {
  return {
    dateISO: '2026-09-07',
    day: 'mon',
    requestedWeekStart: '2026-09-07',
    requestedStart: '19:00',
    requestedEnd: '19:50',
    requestedMinutes: 50,
    ...overrides,
  }
}

test('CLASS HUNTING generates a fixed future Vietnam-calendar series', () => {
  const sessions = buildFutureClassHuntSessions({
    startDate: '2026-09-01',
    selectedDays: ['tue', 'thu'],
    requestedStart: '19:00',
    requestedMinutes: 50,
    sessionCount: 4,
    nowMs: NOW_MS,
  })

  assert.deepEqual(sessions.map((session) => session.dateISO), [
    '2026-09-01', '2026-09-03', '2026-09-08', '2026-09-10',
  ])
  assert.deepEqual(sessions.map((session) => session.requestedWeekStart), [
    '2026-08-31', '2026-08-31', '2026-09-07', '2026-09-07',
  ])
  assert.ok(sessions.every(isClassHuntSessionShape))
  assert.deepEqual(classHuntPublicSlot(sessions[0]), {
    date: '2026-09-01', weekday: 'tue', start: '19:00', end: '19:50', minutes: 50,
  })
})

test('CLASS HUNTING keeps its bounded atomic plan and validates selection modes', () => {
  // One claim writes one booking per session plus five bookkeeping documents,
  // far below Firestore's 500-write transaction ceiling.
  assert.equal(CLASS_HUNT_MAX_SESSIONS, 120)
  assert.equal(normalizeClassHuntSessionSelectionMode(undefined), 'specific')
  assert.equal(normalizeClassHuntSessionSelectionMode('all_remaining'), 'all_remaining')
  assert.throws(
    () => normalizeClassHuntSessionSelectionMode('all'),
    (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_SESSION_SELECTION_INVALID',
  )

  const everyDay = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
  const weeklyPlan = buildFutureClassHuntSessions({
    startDate: '2026-09-07',
    selectedDays: everyDay,
    requestedStart: '19:00',
    requestedMinutes: 50,
    sessionCount: CLASS_HUNT_MAX_SESSIONS,
    nowMs: NOW_MS,
  })
  assert.equal(weeklyPlan.length, CLASS_HUNT_MAX_SESSIONS)
  assert.throws(
    () => buildFutureClassHuntSessions({
      startDate: '2026-09-07', selectedDays: everyDay, requestedStart: '19:00', requestedMinutes: 50,
      sessionCount: CLASS_HUNT_MAX_SESSIONS + 1, nowMs: NOW_MS,
    }),
    (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_SESSION_COUNT_INVALID',
  )
})

test('CLASS HUNTING validates learner audiences while preserving legacy offers', () => {
  assert.equal(normalizeClassHuntStudentAudience(undefined), undefined)
  assert.equal(normalizeClassHuntStudentAudience('children'), 'children')
  assert.equal(normalizeClassHuntStudentAudience('teens'), 'teens')
  assert.equal(normalizeClassHuntStudentAudience('adults'), 'adults')
  assert.throws(
    () => normalizeClassHuntStudentAudience('all'),
    (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_STUDENT_AUDIENCE_INVALID',
  )
})

test('all-remaining counts only package sessions not already held by a booking', () => {
  const student = {
    subjects: [{
      subjectId: 'subject-l2',
      subjectName: 'Tiếng Anh',
      totalSessions: 24,
      usedSessions: 5,
      minutesPerSession: 50,
      totalMinutes: 1_200,
      usedMinutes: 250,
    }],
  }
  const fund = resolveClassHuntSubjectFund(student, 'subject-l2')
  assert.equal(fund?.minutesPerSession, 50)
  assert.equal(fund?.remainingSessions, 19)
  assert.equal(availableClassHuntSessionCount({
    student,
    subjectId: 'subject-l2',
    bookings: [
      { id: 'confirmed', subjectId: 'subject-l2', status: 'confirmed' },
      { id: 'rebook-hold', subjectId: 'subject-l2', status: 'released', pendingRebook: true, rebookHoldPoints: 50 },
      { id: 'other-subject', subjectId: 'subject-l3', status: 'confirmed' },
    ],
  }), 17)
  assert.equal(availableClassHuntSessionCount({
    student: { subjects: [{ subjectId: 'legacy', totalMinutes: 1_200, usedMinutes: 0 }] },
    subjectId: 'legacy',
    bookings: [],
  }), null)
})

test('hunt size follows spendable diamonds, not the drifting session counter', () => {
  // Reported case: "Học Viên Bảo Lưu" had 430 spendable diamonds while the
  // legacy counter said 1 session, so "all remaining" published one lesson.
  const student = {
    subjects: [{
      subjectId: 'bao-luu',
      subjectName: 'Học Viên Bảo Lưu',
      totalSessions: 9,
      usedSessions: 8,
      minutesPerSession: 50,
      totalMinutes: 430,
      usedMinutes: 0,
    }],
    reservedMinutes: 0,
  }
  const availability = classHuntSubjectAvailability({ student, subjectId: 'bao-luu', bookings: [] })
  assert.equal(availability.remainingSessions, 1)
  assert.equal(availability.availablePoints, 430)
  assert.equal(affordableClassHuntSessionCount(availability.availablePoints, 50), 8)
  assert.equal(affordableClassHuntSessionCount(availability.availablePoints, 25), 17)
  assert.equal(affordableClassHuntSessionCount(49, 50), 0)
  assert.equal(affordableClassHuntSessionCount(100, 50), 2)
  assert.equal(affordableClassHuntSessionCount(0, 25), 0)
  assert.equal(affordableClassHuntSessionCount(Number.NaN, 25), 0)

  const held = classHuntSubjectAvailability({
    student,
    subjectId: 'bao-luu',
    bookings: [
      { id: 'b1', subjectId: 'bao-luu', status: 'confirmed', requestedMinutes: 50, pointsPer25Minutes: 25 },
      { id: 'r1', subjectId: 'bao-luu', status: 'released', pendingRebook: true, rebookHoldPoints: 30 },
    ],
  })
  assert.equal(held.availablePoints, 350)
  assert.equal(affordableClassHuntSessionCount(held.availablePoints, 50), 7)
})

test('subject availability retains attendance-pending and pending-rebook fund holds', () => {
  const student = {
    subjects: [{
      subjectId: 'subject-l2',
      subjectName: 'Tiếng Anh',
      totalSessions: 3,
      usedSessions: 0,
      minutesPerSession: 50,
      totalMinutes: 150,
      usedMinutes: 0,
    }],
    reservedMinutes: 0,
  }
  const availability = classHuntSubjectAvailability({
    student,
    subjectId: 'subject-l2',
    bookings: [
      // lessonId is written at attendance time, but approval has not spent
      // the package yet, so this row must still keep its full hold.
      {
        id: 'awaiting-approval',
        subjectId: 'subject-l2',
        status: 'confirmed',
        lessonId: 'lesson-awaiting-approval',
        requestedMinutes: 50,
        pointsPer25Minutes: 25,
      },
      // A released self-service cancellation can keep a fund hold until its
      // replacement is finalized. It is not a calendar conflict, but it is
      // still unavailable package credit.
      {
        id: 'pending-rebook',
        subjectId: 'subject-l2',
        status: 'released',
        pendingRebook: true,
        rebookHoldPoints: 50,
      },
    ],
  })

  assert.deepEqual(availability, {
    remainingSessions: 3,
    availableSessionCount: 1,
    heldBookingCount: 2,
    heldPoints: 100,
    availablePoints: 50,
  })
})

test('CLASS HUNTING publish retries recover only the exact original selection', () => {
  const stored = {
    studentId: 'student-1',
    studentCode: 'HS001',
    subjectId: 'subject-l2',
    startDate: '2026-09-07',
    selectedDays: ['mon', 'wed', 'fri'],
    requestedStart: '09:00',
    requestedMinutes: 50,
    sessionCount: 13,
    createdAtMs: NOW_MS,
    expiresAtMs: NOW_MS + CLASS_HUNT_DEFAULT_TTL_MINUTES * 60_000,
    classHuntCompensation: {
      version: CLASS_HUNT_COMPENSATION_VERSION,
      ratePerMinute: 50_000,
      currency: CLASS_HUNT_COMPENSATION_CURRENCY,
      formula: CLASS_HUNT_COMPENSATION_FORMULA,
    },
  }
  const exact = {
    studentId: 'student-1',
    studentCode: 'HS001',
    subjectId: 'subject-l2',
    startDate: '2026-09-07',
    weekdays: ['fri', 'mon', 'wed'],
    startTime: '9:00',
    minutes: 50,
    sessionCount: 13,
    compensationRatePerMinute: 50_000,
  }

  assert.equal(classHuntPublishRetryMatches(exact, stored), true)
  assert.equal(classHuntPublishRetryMatches({ ...exact, studentId: 'student-2' }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...exact, subjectId: 'subject-l3' }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...exact, sessionCount: 12 }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...exact, weekdays: ['mon', 'wed', 'fri', 'fri'] }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...exact, compensationRatePerMinute: 50_001 }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...exact, compensationRatePerMinute: undefined }, stored), false)

  const legacyStored = { ...stored }
  delete legacyStored.classHuntCompensation
  const legacyRequest = { ...exact }
  delete legacyRequest.compensationRatePerMinute
  assert.equal(classHuntPublishRetryMatches(legacyRequest, legacyStored), true)
  assert.equal(classHuntPublishRetryMatches(exact, legacyStored), false)

  const allRemainingStored = { ...stored, sessionSelectionMode: 'all_remaining' }
  const allRemainingRequest = { ...exact, sessionSelectionMode: 'all_remaining', sessionCount: 1 }
  assert.equal(classHuntPublishRetryMatches(allRemainingRequest, allRemainingStored), true)
  assert.equal(classHuntPublishRetryMatches({ ...allRemainingRequest, sessionSelectionMode: 'specific' }, allRemainingStored), false)
})

test('a passed slot today is never silently moved or included', () => {
  const sessions = buildFutureClassHuntSessions({
    startDate: '2026-09-01',
    selectedDays: ['tue'],
    requestedStart: '08:30',
    requestedMinutes: 25,
    sessionCount: 1,
    nowMs: NOW_MS,
  })
  assert.equal(sessions[0].dateISO, '2026-09-08')

  assert.throws(() => buildFutureClassHuntSessions({
    startDate: '2026-08-31',
    selectedDays: ['mon'],
    requestedStart: '19:00',
    requestedMinutes: 50,
    sessionCount: 1,
    nowMs: NOW_MS,
  }), (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_START_DATE_PAST')
})

test('duration, count, and extended 24:xx clock values remain canonical', () => {
  const sessions = buildFutureClassHuntSessions({
    startDate: '2026-09-07',
    selectedDays: ['mon'],
    requestedStart: '23:30',
    requestedMinutes: 50,
    sessionCount: 1,
    nowMs: NOW_MS,
  })
  assert.equal(sessions[0].requestedEnd, '24:20')
  assert.equal(
    classHuntDateTimeMs('2026-09-07', '24:20') - classHuntDateTimeMs('2026-09-07', '23:30'),
    50 * 60 * 1000,
  )
  assert.equal(isClassHuntSessionShape(sessions[0]), true)
  assert.equal(isClassHuntSessionShape({ ...sessions[0], day: 'tue' }), false)
  assert.equal(isClassHuntSessionShape({ ...sessions[0], requestedWeekStart: '2026-09-14' }), false)
  assert.throws(() => buildFutureClassHuntSessions({
    startDate: '2026-09-07', selectedDays: ['mon'], requestedStart: '19:00', requestedMinutes: 30, sessionCount: 1, nowMs: NOW_MS,
  }), (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_DURATION_INVALID')
  assert.throws(() => buildFutureClassHuntSessions({
    startDate: '2026-09-07', selectedDays: ['mon', 'mon'], requestedStart: '19:00', requestedMinutes: 50, sessionCount: 1, nowMs: NOW_MS,
  }), (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_DAYS_INVALID')
})

test('CLASS HUNTING locks an exact VND-per-minute compensation snapshot without a level multiplier', () => {
  const compensation = createClassHuntCompensation(50_000)
  assert.deepEqual(compensation, {
    version: 1,
    ratePerMinute: 50_000,
    currency: 'VND',
    formula: 'flat_per_minute',
  })
  assert.equal(isClassHuntCompensation(compensation), true)
  assert.equal(isClassHuntCompensation({ ...compensation, ratePerMinute: 50_000.5 }), false)
  assert.equal(isClassHuntCompensation({ ...compensation, currency: 'USD' }), false)
  // 50,000 VND/minute × 50 minutes; no teacher level appears in this formula.
  assert.equal(classHuntCompensationAmount(compensation, 50), 2_500_000)
  assert.equal(classHuntCompensationAmount(compensation, 50, 4), 10_000_000)
  assert.throws(() => createClassHuntCompensation(0), (cause) => (
    cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_COMPENSATION_RATE_INVALID'
  ))
  assert.throws(() => createClassHuntCompensation(12.5), (cause) => (
    cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_COMPENSATION_RATE_INVALID'
  ))
  assert.throws(() => classHuntCompensationAmount(createClassHuntCompensation(Number.MAX_SAFE_INTEGER), 25), (cause) => (
    cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_COMPENSATION_AMOUNT_OVERFLOW'
  ))
})

test('teacher Class Hunting payload exposes only a valid immutable compensation snapshot', () => {
  const compensation = createClassHuntCompensation(42_000)
  const sanitized = sanitizeClassHuntForTeacher({
    id: 'hunt-a',
    status: 'open',
    subjectName: 'Tiếng Anh',
    requestedMinutes: 50,
    sessions: [mondaySession()],
    expiresAtMs: NOW_MS + 60_000,
    classHuntCompensation: compensation,
  })
  assert.deepEqual(sanitized?.classHuntCompensation, compensation)
  assert.notEqual(sanitized?.classHuntCompensation, compensation)

  const legacy = sanitizeClassHuntForTeacher({
    id: 'hunt-legacy', status: 'open', subjectName: 'Tiếng Anh', requestedMinutes: 50,
    sessions: [mondaySession()], expiresAtMs: NOW_MS + 60_000,
  })
  assert.equal(legacy?.classHuntCompensation, undefined)
  assert.equal(sanitizeClassHuntForTeacher({
    id: 'hunt-corrupt', status: 'open', subjectName: 'Tiếng Anh', requestedMinutes: 50,
    sessions: [mondaySession()], expiresAtMs: NOW_MS + 60_000,
    classHuntCompensation: { ...compensation, formula: 'teacher_level' },
  }), null)
})

test('CLASS HUNTING ignores declared availability and preserves real timetable conflicts', () => {
  const session = mondaySession()
  // There is deliberately no availability input in the CLASS HUNTING
  // timetable decision: only saved teaching bookings can block the claim.
  assert.deepEqual(findClassHuntBookingConflicts({
    teacherId: 'teacher-a',
    studentId: 'student-a',
    sessions: [session],
    bookings: [],
  }), [])

  const conflicts = findClassHuntBookingConflicts({
    teacherId: 'teacher-a',
    studentId: 'student-a',
    sessions: [session],
    bookings: [{
      id: 'teacher-overlap', status: 'confirmed', teacherId: 'teacher-a', studentId: 'other-student',
      requestedDate: '2026-09-07', requestedStart: '19:25', requestedEnd: '19:50', requestedMinutes: 25,
    }],
  })
  assert.equal(classHuntClaimConflictReason(conflicts), 'teacher')
})

test('only an active individual online student and exact eligible teacher subject match', () => {
  assert.equal(isActiveIndividualOnlineStudent({ status: 'active', recordType: 'individual', classDeliveryMode: 'online' }), true)
  assert.equal(isActiveIndividualOnlineStudent({ status: 'active', recordType: 'group_class', classDeliveryMode: 'online' }), false)
  assert.equal(isActiveIndividualOnlineStudent({ status: 'active', recordType: 'individual', learningScheduleType: 'offline' }), false)

  const teacher = { status: 'active', subjectIds: ['VN-1S-L2'], teachingFormats: ['online'] }
  assert.equal(isEligibleOnlineClassHuntTeacher(teacher), true)
  assert.equal(teacherMatchesClassHuntSubject(teacher, 'VN-1S-L2'), true)
  assert.equal(teacherMatchesClassHuntSubject(teacher, 'same-name-but-different-id'), false)
  assert.equal(isEligibleOnlineClassHuntTeacher({ ...teacher, isTester: true }), false)
  assert.equal(isEligibleOnlineClassHuntTeacher({ ...teacher, teachingFormats: ['offline'] }), false)
})

test('CLASS HUNTING keeps required teacher-profile eligibility separate from availability', () => {
  const completeProfile = {
    photoURL: 'https://cdn.example.test/teacher.jpg',
    gender: 'female',
    yob: 1990,
    livingArea: 'Hà Nội',
    degreeType: 'Bachelor',
    university: 'Đại học',
    major: 'English',
    teachingYears: 4,
    bankName: 'Bank',
    bankAccountNo: '0123456789',
    bankAccountName: 'Nguyen Van A',
  }
  assert.equal(isClassHuntTeacherProfileComplete(completeProfile), true)
  assert.equal(isClassHuntTeacherProfileComplete({ ...completeProfile, bankAccountNo: '   ' }), false)
  assert.equal(isClassHuntTeacherProfileComplete({ ...completeProfile, teachingYears: 0 }), false)
  // There is intentionally no availability field in this predicate.
  assert.equal(isClassHuntTeacherProfileComplete({ ...completeProfile, teachingFormats: ['online'] }), true)
})

test('booking conflict scan uses half-open absolute intervals, including 24:xx crossover', () => {
  const overnight = mondaySession({ requestedStart: '23:30', requestedEnd: '24:20' })
  const conflicts = findClassHuntBookingConflicts({
    teacherId: 'teacher-a',
    studentId: 'student-a',
    sessions: [overnight],
    bookings: [
      {
        id: 'booking-next-day', status: 'confirmed', teacherId: 'teacher-a', studentId: 'different-student',
        requestedDate: '2026-09-08', requestedStart: '00:00', requestedEnd: '00:30',
      },
      {
        id: 'declined', status: 'pending', teacherResponse: 'declined', teacherId: 'teacher-a', studentId: 'student-a',
        requestedDate: '2026-09-07', requestedStart: '23:30', requestedEnd: '24:20',
      },
      {
        id: 'touching-end', status: 'confirmed', teacherId: 'teacher-a', studentId: 'student-a',
        requestedDate: '2026-09-08', requestedStart: '00:20', requestedEnd: '00:50',
      },
      {
        id: 'group-member-overlap', status: 'confirmed', teacherId: 'teacher-b', studentId: 'group-class-a',
        groupClassMemberIds: ['student-a'],
        requestedDate: '2026-09-07', requestedStart: '23:45', requestedEnd: '24:10',
      },
    ],
  })
  assert.deepEqual(conflicts.map((conflict) => [conflict.bookingId, conflict.reasons]), [
    ['booking-next-day', ['teacher']],
    ['group-member-overlap', ['student']],
  ])

  const canonicalDurationConflicts = findClassHuntBookingConflicts({
    teacherId: 'teacher-a',
    studentId: 'student-a',
    sessions: [mondaySession({ requestedStart: '19:40', requestedEnd: '20:30' })],
    bookings: [{
      id: 'legacy-display-end', status: 'confirmed', teacherId: 'teacher-a', studentId: 'other-student',
      requestedDate: '2026-09-07', requestedStart: '19:00', requestedEnd: '19:25', requestedMinutes: 50,
    }],
  })
  assert.deepEqual(canonicalDurationConflicts.map((conflict) => conflict.bookingId), ['legacy-display-end'])
})

test('subject-package funds fail closed for duplicate rows and legacy single-subject data remains compatible', () => {
  const student = {
    status: 'active',
    subjects: [
      { subjectId: 'VN-1S-L2', subjectName: 'VN 1', curriculumLink: 'https://example.edu.vn/vn-l2', totalMinutes: 300, usedMinutes: 100 },
      { subjectId: 'VN-1S-L2', subjectName: 'VN 1', totalSessions: 2, usedSessions: 1, minutesPerSession: 50 },
      { subjectId: 'OTHER', subjectName: 'Other', totalMinutes: 500, usedMinutes: 0 },
    ],
    reservedMinutes: 120,
  }
  assert.equal(resolveClassHuntSubjectFund(student, 'VN-1S-L2'), null)
  assert.equal(resolveClassHuntSubjectFund({ subjectId: 'legacy', totalSessions: 3, usedSessions: 1, minutesPerSession: 50 }, 'legacy').remainingMinutes, 100)
  assert.deepEqual(studentClassHuntTotals(student), { remainingMinutes: 750, heldMinutes: 120, availableMinutes: 630 })
  assert.deepEqual(
    studentClassHuntTotals({ subjectId: 'legacy', totalMinutes: 200, usedMinutes: 0, reservedMinutes: null, heldMinutes: 70 }),
    { remainingMinutes: 200, heldMinutes: 70, availableMinutes: 130 },
  )
  assert.equal(classHuntLessonPoints(50, 35), 70)
  const activeBookings = [
    { status: 'confirmed', subjectId: 'VN-1S-L2', requestedMinutes: 50, pointsPer25Minutes: 35 },
    { status: 'confirmed', lessonId: 'lesson-awaiting-approval', subjectId: 'VN-1S-L2', requestedMinutes: 50, pointsPer25Minutes: 35 },
    { status: 'pending', teacherResponse: 'declined', subjectId: 'VN-1S-L2', requestedMinutes: 50, pointsPer25Minutes: 35 },
  ]
  assert.equal(heldPointsForClassHuntSubject(activeBookings, 'VN-1S-L2'), 140)
  assert.deepEqual(effectiveClassHuntHeldPoints(student, activeBookings), {
    storedHeldPoints: 120,
    activeBookingHeldPoints: 140,
    heldPoints: 140,
    availablePoints: 610,
  })
})

test('CLASS HUNTING keeps released pending-rebook holds in subject and global ledgers', () => {
  // The released booking no longer blocks a calendar slot, but the student has
  // explicitly kept its 50-point hold for a rebook. Do not let a hunt spend
  // that subject fund merely because another package has aggregate balance.
  const student = {
    subjects: [
      { subjectId: 'VN-1S-L2', totalMinutes: 100, usedMinutes: 0 },
      { subjectId: 'OTHER', totalMinutes: 500, usedMinutes: 0 },
    ],
    reservedMinutes: 0,
  }
  const bookings = [
    {
      status: 'released',
      subjectId: 'VN-1S-L2',
      pendingRebook: true,
      rebookHoldPoints: 50,
    },
    // Once the replacement booking is linked, the old row no longer holds
    // money and must not be counted twice.
    {
      status: 'released',
      subjectId: 'VN-1S-L2',
      pendingRebook: true,
      rebookHoldPoints: 50,
      rebookedByBookingId: 'replacement-booking',
    },
  ]

  assert.equal(heldPointsForClassHuntSubject(bookings, 'VN-1S-L2'), 50)
  assert.equal(heldPointsForClassHuntBookings(bookings), 50)
  assert.deepEqual(effectiveClassHuntHeldPoints(student, bookings), {
    storedHeldPoints: 0,
    activeBookingHeldPoints: 50,
    heldPoints: 50,
    availablePoints: 550,
  })
  assert.equal(hasSufficientClassHuntPointBalance({
    subjectRemainingPoints: 100,
    subjectHeldPoints: heldPointsForClassHuntSubject(bookings, 'VN-1S-L2'),
    availablePoints: 550,
    totalRequiredPoints: 100,
  }), false)
})

test('CLASS HUNTING shares the accepted-contract gate across discovery and claim', () => {
  assert.equal(hasAcceptedClassHuntContract({ type: 'terms_of_service' }), true)
  assert.equal(hasAcceptedClassHuntContract({ status: 'agreed' }), true)
  assert.equal(hasAcceptedClassHuntContract({ status: 'pending' }), true)
  assert.equal(hasAcceptedClassHuntContract({ status: 'approved' }), true)
  assert.equal(hasAcceptedClassHuntContract({ status: 'rejected' }), false)
  assert.equal(hasAcceptedClassHuntContract({}), false)
  assert.equal(hasAcceptedClassHuntContract(null), false)
})

test('CLASS HUNTING only counts a teacher profile with its canonical claimable login', () => {
  const exact = {
    teacherId: 'teacher-a',
    uid: 'teacher-user-a',
    teacherLoginAccountUid: 'teacher-user-a',
    userTeacherId: 'teacher-a',
    userRole: 'teacher',
  }
  assert.equal(hasCanonicalClassHuntTeacherLogin(exact), true)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, teacherLoginAccountUid: 'old-user' }), false)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, userTeacherId: 'teacher-b' }), false)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, userRole: 'student_manager' }), false)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, uid: '' }), false)
  // 195 of 260 active production profiles never stored loginAccountUid; the
  // users/{uid} teacher link alone must still identify them.
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, teacherLoginAccountUid: undefined }), true)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, teacherLoginAccountUid: '  ' }), true)
  assert.equal(hasCanonicalClassHuntTeacherLogin({ ...exact, teacherLoginAccountUid: undefined, userTeacherId: 'teacher-b' }), false)
})

test('CLASS HUNTING weekly slot grid builds one 25-minute lesson per selected cell in date order', () => {
  const {
    buildFutureClassHuntSlotSessions,
    normalizeClassHuntWeeklySlots,
  } = require('../lib/classHunting.js')
  // Tuesday 01/09/2026 09:00 Vietnam. Monday 19:00+19:30, Wednesday 15:00, Friday 20:30.
  const weeklySlots = [
    { day: 'fri', start: '20:30' },
    { day: 'mon', start: '19:30' },
    { day: 'wed', start: '15:00' },
    { day: 'mon', start: '19:00' },
  ]
  const sessions = buildFutureClassHuntSlotSessions({ startDate: '2026-09-01', weeklySlots, sessionCount: 6, nowMs: NOW_MS })
  assert.deepEqual(sessions.map((session) => `${session.dateISO} ${session.requestedStart}-${session.requestedEnd}`), [
    '2026-09-02 15:00-15:25',
    '2026-09-04 20:30-20:55',
    '2026-09-07 19:00-19:25',
    '2026-09-07 19:30-19:55',
    '2026-09-09 15:00-15:25',
    '2026-09-11 20:30-20:55',
  ])
  assert.ok(sessions.every((session) => session.requestedMinutes === 25 && isClassHuntSessionShape(session)))

  // A slot already passed today is skipped, never moved.
  const today = buildFutureClassHuntSlotSessions({
    startDate: '2026-09-01', weeklySlots: [{ day: 'tue', start: '08:30' }, { day: 'tue', start: '10:00' }], sessionCount: 2, nowMs: NOW_MS,
  })
  assert.deepEqual(today.map((session) => `${session.dateISO} ${session.requestedStart}`), ['2026-09-01 10:00', '2026-09-08 08:30'])

  assert.throws(() => normalizeClassHuntWeeklySlots([]), (cause) => cause.reason === 'CLASS_HUNT_SLOTS_INVALID')
  assert.throws(() => normalizeClassHuntWeeklySlots([{ day: 'mon', start: '19:00' }, { day: 'mon', start: '19:10' }]), (cause) => cause.reason === 'CLASS_HUNT_SLOTS_INVALID')
  assert.throws(() => normalizeClassHuntWeeklySlots([{ day: 'mon', start: '23:50' }]), (cause) => cause.reason === 'CLASS_HUNT_SLOTS_INVALID')
  assert.throws(
    () => buildFutureClassHuntSlotSessions({ startDate: '2026-09-01', weeklySlots: [{ day: 'mon', start: '19:00' }], sessionCount: 60, nowMs: NOW_MS }),
    (cause) => cause.reason === 'CLASS_HUNT_SESSION_GENERATION_FAILED',
  )
})

test('CLASS HUNTING slot drafts, fingerprints and publish retries carry slots and teacher requirements', () => {
  const draft = buildClassHuntDraft({
    studentId: 'student-a',
    subjectId: 'subject-a',
    startDate: '2026-09-07',
    weeklySlots: [{ day: 'mon', start: '19:30' }, { day: 'mon', start: '19:00' }],
    sessionCount: 4,
    sessionSelectionMode: 'specific',
    teacherRequirements: { teacherTypes: ['native', 'vn'], gender: 'female' },
  }, NOW_MS)
  assert.equal(draft.requestedMinutes, 25)
  assert.deepEqual(draft.selectedDays, ['mon'])
  assert.equal(draft.requestedStart, '19:00')
  assert.deepEqual(draft.teacherRequirements, { teacherTypes: ['vn', 'native'], gender: 'female' })
  assert.equal(draft.sessions.length, 4)

  const legacy = buildClassHuntDraft({
    studentId: 'student-a', subjectId: 'subject-a', startDate: '2026-09-07', selectedDays: ['mon'],
    requestedStart: '19:00', requestedMinutes: 50, sessionCount: 1,
  }, NOW_MS)
  assert.deepEqual(legacy.teacherRequirements, { teacherTypes: ['vn', 'ph', 'native'], gender: 'any' })
  assert.equal(legacy.weeklySlots, undefined)
  assert.notEqual(classHuntPublishFingerprint(draft), classHuntPublishFingerprint({ ...draft, teacherRequirements: legacy.teacherRequirements }))

  const stored = {
    studentId: 'student-a', studentCode: 'HS1', subjectId: 'subject-a', startDate: '2026-09-07',
    selectedDays: draft.selectedDays, requestedStart: draft.requestedStart, requestedMinutes: 25, sessionCount: 4,
    sessionSelectionMode: 'specific', createdAtMs: NOW_MS, expiresAtMs: NOW_MS + CLASS_HUNT_DEFAULT_TTL_MINUTES * 60_000,
    weeklySlots: draft.weeklySlots, teacherRequirements: draft.teacherRequirements,
  }
  const retry = {
    studentId: 'student-a', studentCode: 'HS1', subjectId: 'subject-a', startDate: '2026-09-07',
    weeklySlots: [{ day: 'mon', start: '19:00' }, { day: 'mon', start: '19:30' }], sessionCount: 4,
    sessionSelectionMode: 'specific', teacherRequirements: { teacherTypes: ['vn', 'native'], gender: 'female' },
  }
  assert.equal(classHuntPublishRetryMatches(retry, stored), true)
  assert.equal(classHuntPublishRetryMatches({ ...retry, teacherRequirements: { teacherTypes: ['vn'], gender: 'female' } }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...retry, weeklySlots: [{ day: 'mon', start: '19:00' }] }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...retry, weeklySlots: undefined, weekdays: ['mon'], startTime: '19:00', minutes: 25 }, stored), false)
})

test('CLASS HUNTING operator note is normalized, fingerprinted only when present, and must match on retry', () => {
  const { normalizeClassHuntNote, storedClassHuntNote, CLASS_HUNT_NOTE_MAX_LENGTH } = require('../lib/classHunting.js')
  assert.equal(normalizeClassHuntNote(undefined), '')
  assert.equal(normalizeClassHuntNote(null), '')
  assert.equal(normalizeClassHuntNote('   '), '')
  assert.equal(normalizeClassHuntNote('  Môn Toán lớp 5  \r\n\r\n\r\n bé mất gốc\tphân số '), 'Môn Toán lớp 5\n\nbé mất gốc phân số')
  assert.throws(() => normalizeClassHuntNote(5), (cause) => cause.reason === 'CLASS_HUNT_NOTE_INVALID')
  assert.throws(() => normalizeClassHuntNote('x'.repeat(CLASS_HUNT_NOTE_MAX_LENGTH + 1)), (cause) => cause.reason === 'CLASS_HUNT_NOTE_TOO_LONG')
  assert.equal(storedClassHuntNote({ bad: true }), '')
  assert.equal(storedClassHuntNote('x'.repeat(CLASS_HUNT_NOTE_MAX_LENGTH + 20)).length, CLASS_HUNT_NOTE_MAX_LENGTH)

  const base = {
    studentId: 'student-a', subjectId: 'subject-a', startDate: '2026-09-07',
    weeklySlots: [{ day: 'mon', start: '19:00' }], sessionCount: 2, sessionSelectionMode: 'specific',
  }
  const plain = buildClassHuntDraft(base, NOW_MS)
  const blank = buildClassHuntDraft({ ...base, note: '  ' }, NOW_MS)
  const noted = buildClassHuntDraft({ ...base, note: 'Môn Toán lớp 5, bé hỏng kiến thức' }, NOW_MS)
  assert.equal('note' in plain, false)
  assert.equal('note' in blank, false)
  assert.equal(noted.note, 'Môn Toán lớp 5, bé hỏng kiến thức')
  // A note-less draft keeps the exact fingerprint it had before notes existed.
  assert.equal(classHuntPublishFingerprint(plain), classHuntPublishFingerprint(blank))
  assert.notEqual(classHuntPublishFingerprint(plain), classHuntPublishFingerprint(noted))

  const stored = {
    studentId: 'student-a', studentCode: 'HS1', subjectId: 'subject-a', startDate: '2026-09-07',
    selectedDays: plain.selectedDays, requestedStart: plain.requestedStart, requestedMinutes: 25, sessionCount: 2,
    sessionSelectionMode: 'specific', createdAtMs: NOW_MS, expiresAtMs: NOW_MS + CLASS_HUNT_DEFAULT_TTL_MINUTES * 60_000,
    weeklySlots: plain.weeklySlots, teacherRequirements: plain.teacherRequirements,
  }
  const retry = { ...base, studentCode: 'HS1' }
  // Cached clients that never send a note still recover a note-less publish.
  assert.equal(classHuntPublishRetryMatches(retry, stored), true)
  assert.equal(classHuntPublishRetryMatches({ ...retry, note: '' }, stored), true)
  assert.equal(classHuntPublishRetryMatches({ ...retry, note: 'Toán lớp 5' }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...retry, note: ' Toán lớp 5 ' }, { ...stored, note: 'Toán lớp 5' }), true)
  assert.equal(classHuntPublishRetryMatches(retry, { ...stored, note: 'Toán lớp 5' }), false)
})

test('CLASS HUNTING only hides offers nobody can claim any more', () => {
  const { classHuntArchiveDecision } = require('../lib/classHunting.js')
  assert.equal(classHuntArchiveDecision('cancelled'), 'archivable')
  assert.equal(classHuntArchiveDecision('expired'), 'archivable')
  assert.equal(classHuntArchiveDecision('open'), 'open')
  assert.equal(classHuntArchiveDecision('claimed'), 'claimed')
})

test('CLASS HUNTING teacher requirements narrow only who can claim, never who can see', () => {
  const {
    classHuntTeacherAudience,
    classHuntTeacherRequirementMismatch,
    classHuntTeacherType,
    normalizeClassHuntTeacherRequirements,
  } = require('../lib/classHunting.js')
  assert.equal(classHuntTeacherType({ country: 'VN' }), 'vn')
  assert.equal(classHuntTeacherType({ country: 'ph' }), 'ph')
  assert.equal(classHuntTeacherType({ country: 'ZA' }), 'native')
  assert.equal(classHuntTeacherType({ country: 'UK' }), 'native')
  assert.equal(classHuntTeacherType({ country: 'NG' }), null)
  assert.equal(classHuntTeacherType({ teacherGrade: 'SA' }), 'native')
  assert.equal(classHuntTeacherType({}), 'vn')

  const any = normalizeClassHuntTeacherRequirements(undefined)
  const femaleNative = normalizeClassHuntTeacherRequirements({ teacherTypes: ['native'], gender: 'female' })
  assert.equal(classHuntTeacherRequirementMismatch({ country: 'NG', gender: 'male' }, any), null)
  assert.equal(classHuntTeacherRequirementMismatch({ country: 'ZA', gender: 'female' }, femaleNative), null)
  assert.equal(classHuntTeacherRequirementMismatch({ country: 'ZA', gender: 'male' }, femaleNative), 'gender')
  assert.equal(classHuntTeacherRequirementMismatch({ country: 'VN', gender: 'female' }, femaleNative), 'teacher_type')
  assert.throws(() => normalizeClassHuntTeacherRequirements({ teacherTypes: [] }), (cause) => cause.reason === 'CLASS_HUNT_TEACHER_REQUIREMENTS_INVALID')
  assert.throws(() => normalizeClassHuntTeacherRequirements({ gender: 'x' }), (cause) => cause.reason === 'CLASS_HUNT_TEACHER_REQUIREMENTS_INVALID')

  const teachers = [
    { status: 'active', country: 'VN', gender: 'female' },
    { status: 'active', country: 'ZA', gender: 'female' },
    { status: 'active', country: 'PH', gender: 'male', isTester: true },
    { status: 'resigned', country: 'ZA', gender: 'female' },
  ]
  assert.deepEqual(classHuntTeacherAudience(teachers, any), { activeTeacherCount: 2, matchingTeacherCount: 2 })
  assert.deepEqual(classHuntTeacherAudience(teachers, femaleNative), { activeTeacherCount: 2, matchingTeacherCount: 1 })
})

test('CLASS HUNTING rejects a 13-session request when its required point hold exceeds the fund', () => {
  // A 50-minute lesson at 25 points per 25 minutes consumes 50 points. The
  // same balance rule is used while previewing/publishing and rechecked when
  // a teacher claims, so 13 such sessions require 650 points, not 13 units.
  const requiredPoints = classHuntLessonPoints(50, 25) * 13
  assert.equal(requiredPoints, 650)
  assert.equal(hasSufficientClassHuntPointBalance({
    subjectRemainingPoints: 625,
    subjectHeldPoints: 0,
    availablePoints: 625,
    totalRequiredPoints: requiredPoints,
  }), false)
  assert.equal(hasSufficientClassHuntPointBalance({
    subjectRemainingPoints: 700,
    subjectHeldPoints: 50,
    availablePoints: 650,
    totalRequiredPoints: requiredPoints,
  }), true)
  assert.equal(hasSufficientClassHuntPointBalance({
    subjectRemainingPoints: 700,
    subjectHeldPoints: 50,
    availablePoints: 649,
    totalRequiredPoints: requiredPoints,
  }), false)
})

test('publish idempotency is actor-scoped and canonical request content is stable', () => {
  const requestId = 'class-hunt-request-000001'
  assert.equal(isSafeClassHuntClientRequestId(requestId), true)
  assert.notEqual(
    classHuntPublishRequestDocumentId('admin-a', requestId),
    classHuntPublishRequestDocumentId('admin-b', requestId),
  )
  const first = buildClassHuntDraft({
    studentId: 'student-a', subjectId: 'VN-1S-L2', startDate: '2026-09-07', selectedDays: ['thu', 'mon'], requestedStart: '19:00', requestedMinutes: 50, sessionCount: 2, compensationRatePerMinute: 50_000, studentAudience: 'teens',
  }, NOW_MS)
  const same = buildClassHuntDraft({
    studentId: 'student-a', subjectId: 'VN-1S-L2', startDate: '2026-09-07', selectedDays: ['mon', 'thu'], requestedStart: '19:00', requestedMinutes: 50, sessionCount: 2, compensationRatePerMinute: 50_000, studentAudience: 'teens',
  }, NOW_MS)
  assert.equal(classHuntPublishFingerprint(first), classHuntPublishFingerprint(same))
  assert.equal(first.studentAudience, 'teens')
  assert.equal(first.expiresInMinutes, CLASS_HUNT_DEFAULT_TTL_MINUTES)
  assert.deepEqual(first.classHuntCompensation, {
    version: 1,
    ratePerMinute: 50_000,
    currency: 'VND',
    formula: 'flat_per_minute',
  })
  assert.notEqual(
    classHuntPublishFingerprint(first),
    classHuntPublishFingerprint({ ...first, classHuntCompensation: createClassHuntCompensation(50_001) }),
  )
  assert.notEqual(
    classHuntPublishFingerprint(first),
    classHuntPublishFingerprint({ ...first, studentAudience: 'adults' }),
  )
  assert.throws(() => buildClassHuntDraft({
    studentId: 'student-a', subjectId: 'VN-1S-L2', startDate: '2026-09-07', selectedDays: ['mon'], requestedStart: '19:00', requestedMinutes: 50, sessionCount: 1, compensationRatePerMinute: -1,
  }, NOW_MS), (cause) => cause instanceof ClassHuntValidationError && cause.reason === 'CLASS_HUNT_COMPENSATION_RATE_INVALID')
  const legacy = buildClassHuntDraft({
    studentId: 'student-a', subjectId: 'VN-1S-L2', startDate: '2026-09-07', selectedDays: ['mon'], requestedStart: '19:00', requestedMinutes: 50, sessionCount: 1,
  }, NOW_MS)
  assert.equal(legacy.classHuntCompensation, undefined)
})

test('claim lifecycle gives first eligible teacher the only write path', () => {
  const expiresAtMs = NOW_MS + 60_000
  assert.equal(decideClassHuntClaim({ status: 'open', expiresAtMs, requestedTeacherId: 'teacher-a', nowMs: NOW_MS }), 'claimable')
  assert.equal(decideClassHuntClaim({ status: 'claimed', expiresAtMs, claimedByTeacherId: 'teacher-a', requestedTeacherId: 'teacher-a', nowMs: NOW_MS }), 'idempotent')
  assert.equal(decideClassHuntClaim({ status: 'claimed', expiresAtMs, claimedByTeacherId: 'teacher-a', requestedTeacherId: 'teacher-b', nowMs: NOW_MS }), 'already-claimed')
  assert.equal(decideClassHuntClaim({ status: 'open', expiresAtMs, requestedTeacherId: 'teacher-a', nowMs: expiresAtMs }), 'expired')
})

test('effective CLASS HUNTING status expires stale open offers without changing terminal states', () => {
  const future = mondaySession()
  const expiredAtBoundary = {
    status: 'open',
    expiresAtMs: NOW_MS,
    sessions: [future],
  }
  assert.equal(effectiveClassHuntStatus(expiredAtBoundary, NOW_MS), 'expired')
  assert.equal(effectiveClassHuntStatus({
    status: 'open',
    expiresAtMs: NOW_MS + 60_000,
    sessions: [mondaySession({ dateISO: '2026-09-01', day: 'tue', requestedWeekStart: '2026-08-31', requestedStart: '08:30', requestedEnd: '08:55', requestedMinutes: 25 })],
  }, NOW_MS), 'expired')
  assert.equal(effectiveClassHuntStatus({
    status: 'open',
    expiresAtMs: NOW_MS + 60_000,
    sessions: [future],
  }, NOW_MS), 'open')
  assert.equal(effectiveClassHuntStatus({
    status: 'claimed',
    expiresAtMs: NOW_MS - 60_000,
    sessions: [future],
  }, NOW_MS), 'claimed')
})

test('CLASS HUNTING shows the package subject price without filtering by tutor subject', () => {
  const { classHuntSubjectRate } = require('../lib/classHunting.js')
  const student = {
    subjects: [
      { subjectId: 'BAO-LUU', subjectName: 'Học Viên Bảo Lưu', pricePerMinute: 1200, currency: 'VND' },
      { subjectId: 'LEGACY', subjectName: 'Cũ', pricePerMinute: 0, countryPrices: { VN: { price: 900, currency: 'VND' } } },
      { subjectId: 'NO-PRICE', subjectName: 'Chưa giá' },
    ],
  }
  assert.deepEqual(classHuntSubjectRate(student, 'BAO-LUU'), { pricePerMinute: 1200, currency: 'VND' })
  assert.deepEqual(classHuntSubjectRate(student, 'LEGACY'), { pricePerMinute: 900, currency: 'VND' })
  assert.equal(classHuntSubjectRate(student, 'NO-PRICE'), null)
  assert.equal(classHuntSubjectRate(student, 'MISSING'), null)
  assert.equal(classHuntSubjectRate({ subjects: [
    { subjectId: 'DUP', pricePerMinute: 1 },
    { subjectId: 'DUP', pricePerMinute: 2 },
  ] }, 'DUP'), null)
})

test('claim reads the tutor timetable only over the class date window (+/- 1 day)', () => {
  assert.deepEqual(classHuntTeacherScheduleWindow([
    { dateISO: '2026-10-05' },
    { dateISO: '2026-09-30' },
    { dateISO: '2026-12-31' },
  ]), { fromDateISO: '2026-09-29', toDateISO: '2027-01-01' })
  assert.deepEqual(classHuntTeacherScheduleWindow([{ dateISO: '2026-03-01' }]), { fromDateISO: '2026-02-28', toDateISO: '2026-03-02' })
  assert.throws(() => classHuntTeacherScheduleWindow([]), ClassHuntValidationError)
  assert.deepEqual([...CLASS_HUNT_ACTIVE_BOOKING_STATUSES], ['pending', 'confirmed'])
})

test('a booking outside the read window can never conflict with the claim', () => {
  const sessions = [{ day: 'Mon', dateISO: '2026-10-05', requestedWeekStart: '2026-10-05', requestedStart: '23:30', requestedEnd: '23:55', requestedMinutes: 25 }]
  const { fromDateISO, toDateISO } = classHuntTeacherScheduleWindow(sessions)
  const booking = (requestedDate, requestedStart) => ({ id: requestedDate + requestedStart, status: 'confirmed', teacherId: 't1', studentId: 'other', requestedDate, requestedStart, requestedMinutes: 25 })
  // Inside the window: same-day overlap is still caught.
  assert.equal(findClassHuntBookingConflicts({ teacherId: 't1', studentId: 's1', sessions, bookings: [booking('2026-10-05', '23:40')] }).length, 1)
  // Two days away (just outside the window) never overlaps.
  for (const date of ['2026-10-03', '2026-10-07']) {
    assert.ok(date < fromDateISO || date > toDateISO)
    assert.equal(findClassHuntBookingConflicts({ teacherId: 't1', studentId: 's1', sessions, bookings: [booking(date, '23:40')] }).length, 0)
  }
})

test('CLASS HUNTING gives tutors only safe textbook links of the offer package', () => {
  const { classHuntCurriculumLinks } = require('../lib/classHunting.js')
  const student = {
    subjects: [
      { subjectId: 'CAP3', curriculumLink: 'https://drive.google.com/drive/folders/abc', supplementaryCurriculumLink: '' },
      { subjectId: 'BARE', curriculumLink: 'drive.google.com/file/d/x/view', supplementaryCurriculumLink: 'https://example.com/extra' },
      { subjectId: 'TEXT', curriculumLink: 'Sách: https://drive.google.com/x (bản mới)' },
      { subjectId: 'SAME', curriculumLink: 'https://example.com/book', supplementaryCurriculumLink: 'https://example.com/book' },
      { subjectId: 'UNSAFE', curriculumLink: 'javascript:alert(1)', supplementaryCurriculumLink: 'chưa có' },
      { subjectId: 'EMPTY' },
      { subjectId: 'MANY', curriculumLink: 'https://example.com/1', additionalCurriculumLinks: ['https://example.com/1', 'example.com/3', 'javascript:alert(1)', 'https://example.com/3', 7] },
      { subjectId: 'DUP', curriculumLink: 'https://example.com/1' },
      { subjectId: 'DUP', curriculumLink: 'https://example.com/2' },
    ],
  }
  assert.deepEqual(classHuntCurriculumLinks(student, 'CAP3'), { curriculumLink: 'https://drive.google.com/drive/folders/abc' })
  assert.deepEqual(classHuntCurriculumLinks(student, 'BARE'), {
    curriculumLink: 'https://drive.google.com/file/d/x/view',
    supplementaryCurriculumLink: 'https://example.com/extra',
  })
  assert.deepEqual(classHuntCurriculumLinks(student, 'TEXT'), { curriculumLink: 'https://drive.google.com/x' })
  assert.deepEqual(classHuntCurriculumLinks(student, 'SAME'), { curriculumLink: 'https://example.com/book' })
  assert.deepEqual(classHuntCurriculumLinks(student, 'MANY'), { curriculumLink: 'https://example.com/1', additionalCurriculumLinks: ['https://example.com/3'] })
  assert.deepEqual(classHuntCurriculumLinks(student, 'UNSAFE'), {})
  assert.deepEqual(classHuntCurriculumLinks(student, 'EMPTY'), {})
  assert.deepEqual(classHuntCurriculumLinks(student, 'DUP'), {})
  assert.deepEqual(classHuntCurriculumLinks(student, 'MISSING'), {})
  assert.deepEqual(
    classHuntCurriculumLinks({ subjectId: 'LEGACY', curriculumLink: 'https://example.com/legacy' }, 'LEGACY'),
    { curriculumLink: 'https://example.com/legacy' },
  )
})

test('promo class discount is optional, whole and limited to 10-50%', () => {
  const { normalizeClassHuntPromoDiscount } = require('../lib/classHunting')
  assert.equal(normalizeClassHuntPromoDiscount(undefined), undefined)
  assert.equal(normalizeClassHuntPromoDiscount(''), undefined)
  assert.equal(normalizeClassHuntPromoDiscount(10), 10)
  assert.equal(normalizeClassHuntPromoDiscount('30'), 30)
  assert.equal(normalizeClassHuntPromoDiscount(50), 50)
  for (const bad of [9, 51, 0, 25.5, 'abc', -10]) {
    assert.throws(() => normalizeClassHuntPromoDiscount(bad), ClassHuntValidationError)
  }
})

test('promo class pay is subject price x tutor level minus the class percent, frozen as a flat VND snapshot', () => {
  const { classHuntPromoCompensation } = require('../lib/classHunting')
  const compensation = classHuntPromoCompensation({ pricePerMinute: 1000, currency: 'VND', teacherLevel: 1.2, discountPercent: 30 })
  assert.deepEqual(compensation, {
    version: CLASS_HUNT_COMPENSATION_VERSION,
    ratePerMinute: 840,
    currency: CLASS_HUNT_COMPENSATION_CURRENCY,
    formula: CLASS_HUNT_COMPENSATION_FORMULA,
  })
  assert.equal(classHuntPromoCompensation({ pricePerMinute: 1000, currency: 'VND', teacherLevel: 0, discountPercent: 50 }).ratePerMinute, 500)
  assert.throws(() => classHuntPromoCompensation({ pricePerMinute: 2, currency: 'USD', teacherLevel: 1, discountPercent: 30 }), ClassHuntValidationError)
  assert.throws(() => classHuntPromoCompensation({ pricePerMinute: 0, currency: 'VND', teacherLevel: 1, discountPercent: 30 }), ClassHuntValidationError)
})

test('promo discount is part of the draft and of publish retry matching', () => {
  const nowMs = Date.parse('2026-10-27T01:00:00.000Z')
  const input = {
    studentId: 'student-1',
    subjectId: 'subject-1',
    startDate: '2026-10-28',
    weeklySlots: [{ day: 'wed', start: '19:00' }],
    sessionCount: 2,
    sessionSelectionMode: 'specific',
    studentAudience: 'adults',
    promoDiscountPercent: 30,
  }
  const draft = buildClassHuntDraft(input, nowMs)
  assert.equal(draft.promoDiscountPercent, 30)
  assert.notEqual(classHuntPublishFingerprint(draft), classHuntPublishFingerprint(buildClassHuntDraft({ ...input, promoDiscountPercent: undefined }, nowMs)))
  assert.throws(() => buildClassHuntDraft({ ...input, compensationRatePerMinute: 500 }, nowMs), ClassHuntValidationError)

  const stored = {
    studentId: 'student-1', studentCode: 'HV1', subjectId: 'subject-1', startDate: '2026-10-28',
    selectedDays: draft.selectedDays, requestedStart: draft.requestedStart, requestedMinutes: draft.requestedMinutes,
    sessionCount: 2, sessionSelectionMode: 'specific', createdAtMs: nowMs, expiresAtMs: nowMs + CLASS_HUNT_DEFAULT_TTL_MINUTES * 60_000,
    weeklySlots: draft.weeklySlots, teacherRequirements: draft.teacherRequirements, studentAudience: 'adults', promoDiscountPercent: 30,
  }
  const retry = { ...input, studentCode: 'HV1' }
  assert.equal(classHuntPublishRetryMatches(retry, stored), true)
  assert.equal(classHuntPublishRetryMatches({ ...retry, promoDiscountPercent: 20 }, stored), false)
  assert.equal(classHuntPublishRetryMatches({ ...retry, promoDiscountPercent: undefined }, stored), false)
})

test('promo class charges fewer diamonds per 25 minutes; minutes stay the same', () => {
  const { classHuntPromoPointsPer25Minutes } = require('../lib/classHunting')
  assert.equal(classHuntPromoPointsPer25Minutes(25, undefined), 25)
  assert.equal(classHuntPromoPointsPer25Minutes(25, 20), 20)
  assert.equal(classHuntPromoPointsPer25Minutes(25, 30), 18) // 17.5 rounds to a whole rate like every hold/charge path
  assert.equal(classHuntPromoPointsPer25Minutes(25, 50), 13)
  assert.equal(classHuntPromoPointsPer25Minutes(30, 50), 15) // discount applies to the tutor's own rate
  assert.equal(classHuntPromoPointsPer25Minutes(undefined, 40), 15)
  // 100 spendable diamonds: 4 regular 25' lessons, 5 at 20% off, 7 at 50% off.
  assert.equal(affordableClassHuntSessionCount(100, 25), 4)
  assert.equal(affordableClassHuntSessionCount(100, 25, classHuntPromoPointsPer25Minutes(25, 20)), 5)
  assert.equal(affordableClassHuntSessionCount(100, 25, classHuntPromoPointsPer25Minutes(25, 50)), 7)
})

test('Lớp Offline: only tutors with the offline teaching format can claim; online stays unchanged', () => {
  const {
    normalizeClassHuntTeacherRequirements,
    classHuntTeacherRequirementMismatch,
    classHuntTeacherAudience,
    sameClassHuntTeacherRequirements,
    classHuntTeachingFormat,
  } = require('../lib/classHunting.js')
  const offline = normalizeClassHuntTeacherRequirements({ teacherTypes: ['vn', 'ph', 'native'], gender: 'any', teachingFormat: 'offline' })
  assert.deepEqual(offline, { teacherTypes: ['vn', 'ph', 'native'], gender: 'any', teachingFormat: 'offline' })
  const online = normalizeClassHuntTeacherRequirements({ teacherTypes: ['vn', 'ph', 'native'], gender: 'any', teachingFormat: 'online' })
  assert.deepEqual(online, { teacherTypes: ['vn', 'ph', 'native'], gender: 'any' })
  assert.deepEqual(normalizeClassHuntTeacherRequirements(undefined), online)
  assert.throws(() => normalizeClassHuntTeacherRequirements({ teachingFormat: 'hybrid' }))
  assert.equal(classHuntTeachingFormat(online), 'online')
  assert.equal(classHuntTeachingFormat(offline), 'offline')
  assert.equal(sameClassHuntTeacherRequirements(online, offline), false)

  const onlineTutor = { status: 'active', country: 'VN', gender: 'female', teachingFormats: ['online'] }
  const offlineTutor = { ...onlineTutor, teachingFormats: ['online', 'offline'] }
  const legacyTutor = { status: 'active', country: 'VN', gender: 'female' }
  assert.equal(classHuntTeacherRequirementMismatch(onlineTutor, offline), 'teaching_format')
  assert.equal(classHuntTeacherRequirementMismatch(legacyTutor, offline), 'teaching_format')
  assert.equal(classHuntTeacherRequirementMismatch(offlineTutor, offline), null)
  assert.equal(classHuntTeacherRequirementMismatch(onlineTutor, online), null)
  assert.equal(classHuntTeacherRequirementMismatch(legacyTutor, online), null)
  assert.equal(classHuntTeacherRequirementMismatch(offlineTutor, { ...offline, gender: 'male' }), 'gender')
  assert.deepEqual(classHuntTeacherAudience([onlineTutor, offlineTutor, legacyTutor], offline), { activeTeacherCount: 3, matchingTeacherCount: 1 })
})

test('Lớp Offline keeps an optional teaching address; online drops it', () => {
  const { normalizeClassHuntTeacherRequirements, sameClassHuntTeacherRequirements } = require('../lib/classHunting.js')
  const base = { teacherTypes: ['vn', 'ph', 'native'], gender: 'any' }
  const offline = normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'offline', teachingAddress: '  Phường   Bảy Hiền, TP.HCM ' })
  assert.equal(offline.teachingAddress, 'Phường Bảy Hiền, TP.HCM')
  assert.equal(normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'offline', teachingAddress: '   ' }).teachingAddress, undefined)
  assert.deepEqual(normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'online', teachingAddress: 'Hà Nội' }), base)
  assert.throws(() => normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'offline', teachingAddress: 'x'.repeat(161) }))
  assert.throws(() => normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'offline', teachingAddress: 42 }))
  const otherAddress = normalizeClassHuntTeacherRequirements({ ...base, teachingFormat: 'offline', teachingAddress: 'Hà Nội' })
  assert.equal(sameClassHuntTeacherRequirements(offline, otherAddress), false)
  assert.equal(sameClassHuntTeacherRequirements(offline, { ...offline }), true)
})

test('public class feed: merged weekly blocks, short code, scrubbed note, no private fields', () => {
  const { serializeClassHuntPublicOffer, classHuntPublicWeekly, scrubClassHuntPublicNote, classHuntPublicCode } = require('../lib/classHunting.js')
  const s = (dateISO, day, start, end) => ({ dateISO, day, requestedWeekStart: '2026-12-14', requestedStart: start, requestedEnd: end, requestedMinutes: 25 })
  const sessions = [
    s('2026-12-16', 'wed', '20:00', '20:25'), s('2026-12-16', 'wed', '20:30', '20:55'),
    s('2026-12-18', 'fri', '20:00', '20:25'), s('2026-12-18', 'fri', '20:30', '20:55'),
    s('2026-12-23', 'wed', '20:00', '20:25'), s('2026-12-23', 'wed', '20:30', '20:55'),
    s('2026-12-15', 'tue', '08:00', '08:25'),
  ]
  assert.deepEqual(classHuntPublicWeekly(sessions), [
    { day: 'tue', start: '08:00', end: '08:25', minutes: 25 },
    { day: 'wed', start: '20:00', end: '20:55', minutes: 50 },
    { day: 'fri', start: '20:00', end: '20:55', minutes: 50 },
  ])
  assert.equal(classHuntPublicCode('hunt_abcDEF123xyz'), '123XYZ')
  assert.equal(scrubClassHuntPublicNote('toán 5, gọi 0912 345 678 hoặc a.b@mail.com https://x.y/z'), 'toán 5, gọi hoặc')
  assert.equal(scrubClassHuntPublicNote('   '), undefined)
  const offer = serializeClassHuntPublicOffer({
    id: 'hunt_secretRandomId99', subjectName: 'VN-SINGLE-1S-L1', sessions,
    teacherRequirements: { teacherTypes: ['vn'], gender: 'female', teachingFormat: 'offline', teachingAddress: 'Phường Bảy Hiền, TP.HCM' },
    studentAudience: 'kids', note: 'TA lớp 3', studentId: 'stu1', studentName: 'Bé A', classHuntCompensation: { ratePerMinute: 1000 },
  })
  assert.equal(offer.teachingFormat, 'offline')
  assert.equal(offer.teachingAddress, 'Phường Bảy Hiền, TP.HCM')
  assert.equal(offer.lessonCount, 7)
  assert.equal(offer.totalMinutes, 175)
  assert.equal(offer.firstDate, '2026-12-15')
  assert.equal(offer.note, 'TA lớp 3')
  for (const key of ['id', 'studentId', 'studentName', 'classHuntCompensation', 'sessions']) assert.equal(key in offer, false, key)
})

test('website leads: VN phone required, sources whitelisted, links only http(s)', () => {
  const { buildWebsiteLead } = require('../lib/websiteLeadFunctions.js')
  assert.equal(buildWebsiteLead({ source: 'infinity-hoc-thu', phone: '123' }), null)
  assert.equal(buildWebsiteLead({ source: 'evil', phone: '0912345678' }), null)
  const lead = buildWebsiteLead({ source: 'infinity-hoc-thu', name: ' Mẹ  Bin ', phone: '+84 912 345 678', pageUrl: 'javascript:alert(1)', referrer: 'https://google.com/', message: 'Gia sư: Trino' })
  assert.deepEqual(lead, {
    source: 'infinity-hoc-thu', sourceLabel: 'Top Teacher · Học thử', sourcePath: 'https://giasutoannang.vercel.app/',
    name: 'Mẹ Bin', phone: '0912345678', status: 'new', referrer: 'https://google.com/', message: 'Gia sư: Trino',
  })
})

test('Nhả lớp: reason required, "other" needs a written note, 300 chars max', () => {
  const { normalizeClassHuntReleaseReason } = require('../lib/classHunting.js')
  assert.deepEqual(
    normalizeClassHuntReleaseReason({ reasonCode: 'student_requested_change' }),
    { reasonCode: 'student_requested_change', note: '' },
  )
  assert.deepEqual(
    normalizeClassHuntReleaseReason({ reasonCode: 'other', note: '  Bận   lịch cố định  ' }),
    { reasonCode: 'other', note: 'Bận lịch cố định' },
  )
  assert.throws(() => normalizeClassHuntReleaseReason({ reasonCode: 'other', note: '  ' }), /ghi rõ lý do/)
  assert.throws(() => normalizeClassHuntReleaseReason({ reasonCode: 'nope' }), /chọn lý do/)
  assert.throws(() => normalizeClassHuntReleaseReason({ reasonCode: 'other', note: 'x'.repeat(301) }), /tối đa 300/)
})

test('Nhả lớp: deadline is 2 hours before the earliest lesson (Vietnam time)', () => {
  const { classHuntReleaseDeadlineMs } = require('../lib/classHunting.js')
  const session = (dateISO, requestedStart) => ({ dateISO, requestedStart })
  const deadline = classHuntReleaseDeadlineMs([session('2026-12-20', '19:00'), session('2026-12-18', '09:30')])
  // 2026-12-18 09:30 VN = 02:30 UTC; minus 2h = 00:30 UTC.
  assert.equal(deadline, Date.UTC(2026, 11, 18, 0, 30))
  assert.equal(classHuntReleaseDeadlineMs([]), null)
})

test('Nhả lớp: a re-claim after release never reuses released booking ids', () => {
  const { classHuntClaimBookingIds } = require('../lib/classHunting.js')
  assert.deepEqual(classHuntClaimBookingIds('hunt1', 1, 2), ['hunt1_1', 'hunt1_2'])
  assert.deepEqual(classHuntClaimBookingIds('hunt1', 2, 2), ['hunt1_r2_1', 'hunt1_r2_2'])
  assert.deepEqual(classHuntClaimBookingIds('hunt1', 3, 1), ['hunt1_r3_1'])
})

test('a student conflict names every clashing session and course so the operator can fix it', () => {
  const { classHuntStudentConflictMessage } = require('../lib/classHunting.js')
  const clash = (date) => ({ date, start: '20:00', end: '20:25', subjectName: 'VN-SINGLE-BGD-CAP1' })
  assert.equal(
    classHuntStudentConflictMessage([clash('2026-12-28')]),
    'Học viên đã có lịch trùng 1 buổi: 20:00 ngày 28/12/2026 (gói VN-SINGLE-BGD-CAP1). Hãy đổi slot hoặc ngày bắt đầu rồi đăng lại.',
  )
  const many = classHuntStudentConflictMessage(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18'].map(clash))
  assert.match(many, /trùng 4 buổi/)
  assert.match(many, /và 1 buổi khác/)
  assert.equal(classHuntStudentConflictMessage([]), 'Học viên đã có lịch trùng một hoặc nhiều buổi được chọn.')
})
