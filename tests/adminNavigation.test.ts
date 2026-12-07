import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getVisibleAdminNavigation,
  isAdminNavGroupActive,
} from '../src/components/layout/adminNavigation.ts'

function visiblePaths(role: string, accessScope?: string) {
  return getVisibleAdminNavigation(role, accessScope).flatMap((group) => group.items.map((item) => item.to))
}

test('online classes contain individual students and group classes, with offline classes beside them', () => {
  const groups = getVisibleAdminNavigation('admin')
  const studentGroup = groups.find((group) => group.id === 'students')
  const offlineClasses = groups.find((group) => group.id === 'offline-classes')
  const paths = visiblePaths('admin')

  assert.equal(studentGroup?.label, 'Lớp online')
  assert.deepEqual(studentGroup?.items.map((item) => item.to), [
    '/admin/students/fixed',
    '/admin/students/flexible',
    '/admin/students/trial',
    '/admin/students/group',
  ])
  assert.equal(offlineClasses?.label, 'Lớp offline')
  assert.equal(offlineClasses?.directTo, undefined)
  assert.deepEqual(offlineClasses?.items.map((item) => item.to), [
    '/admin/offline-classes',
    '/admin/offline-classes/groups',
  ])
  assert.equal(groups.indexOf(offlineClasses!), groups.indexOf(studentGroup!) + 1)
  assert.ok(paths.includes('/admin/students/fixed'))
  assert.ok(paths.includes('/admin/students/flexible'))
  assert.ok(paths.includes('/admin/students/trial'))
  assert.ok(paths.includes('/admin/students/group'))
  assert.ok(paths.includes('/admin/offline-classes'))
  assert.ok(paths.includes('/admin/offline-classes/groups'))
  assert.equal(paths.filter((path) => path === '/admin/students/group').length, 1)
})

test('student manager can access all student class types', () => {
  const paths = visiblePaths('student_manager')

  assert.ok(paths.includes('/admin/students/fixed'))
  assert.ok(paths.includes('/admin/students/flexible'))
  assert.ok(paths.includes('/admin/students/trial'))
  assert.ok(paths.includes('/admin/students/group'))
  assert.ok(paths.includes('/admin/offline-classes'))
  assert.ok(paths.includes('/admin/offline-classes/groups'))
})

test('teacher manager cannot access online or offline student class management', () => {
  const paths = visiblePaths('teacher_manager')

  assert.equal(paths.some((path) => path.startsWith('/admin/students')), false)
  assert.equal(paths.includes('/admin/offline-classes'), false)
  assert.equal(paths.includes('/admin/offline-classes/groups'), false)
})

test('online and offline class routes activate only their own top-level item', () => {
  const groups = getVisibleAdminNavigation('admin')
  const studentGroup = groups.find((group) => group.id === 'students')
  const offlineClasses = groups.find((group) => group.id === 'offline-classes')

  assert.ok(studentGroup)
  assert.ok(offlineClasses)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/students'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/students/fixed'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/students/flexible'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/students/trial'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/students/group'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/offline-classes'), false)
  assert.equal(isAdminNavGroupActive(offlineClasses, '/admin/offline-classes'), true)
  assert.equal(isAdminNavGroupActive(offlineClasses, '/admin/offline-classes/groups'), true)
  assert.equal(isAdminNavGroupActive(offlineClasses, '/admin/students/group'), false)
})

test('evaluation and alert routes stay in accounting exactly once', () => {
  const groups = getVisibleAdminNavigation('admin')
  const studentGroup = groups.find((group) => group.id === 'students')
  const accountingGroup = groups.find((group) => group.id === 'accounting')
  const movedPaths = ['/admin/evaluations', '/admin/student-alerts']
  const allPaths = groups.flatMap((group) => group.items.map((item) => item.to))

  assert.ok(studentGroup)
  assert.ok(accountingGroup)
  for (const path of movedPaths) {
    assert.equal(studentGroup.items.some((item) => item.to === path), false)
    assert.equal(accountingGroup.items.some((item) => item.to === path), true)
    assert.equal(allPaths.filter((itemPath) => itemPath === path).length, 1)
  }
})

test('evaluation and alert routes activate accounting without activating students', () => {
  const groups = getVisibleAdminNavigation('admin')
  const studentGroup = groups.find((group) => group.id === 'students')
  const accountingGroup = groups.find((group) => group.id === 'accounting')

  assert.ok(studentGroup)
  assert.ok(accountingGroup)
  assert.equal(isAdminNavGroupActive(accountingGroup, '/admin/evaluations'), true)
  assert.equal(isAdminNavGroupActive(accountingGroup, '/admin/student-alerts'), true)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/evaluations'), false)
  assert.equal(isAdminNavGroupActive(studentGroup, '/admin/student-alerts'), false)
})

test('moving accounting items preserves existing role visibility', () => {
  const adminPaths = visiblePaths('admin')
  const studentManagerPaths = visiblePaths('student_manager')
  const teacherManagerPaths = visiblePaths('teacher_manager')
  const bookingAssistantPaths = visiblePaths('student_manager', 'booking_only')

  for (const paths of [adminPaths, studentManagerPaths]) {
    assert.ok(paths.includes('/admin/evaluations'))
    assert.ok(paths.includes('/admin/student-alerts'))
  }
  assert.ok(teacherManagerPaths.includes('/admin/evaluations'))
  assert.equal(teacherManagerPaths.includes('/admin/student-alerts'), false)
  assert.equal(bookingAssistantPaths.includes('/admin/evaluations'), false)
  assert.equal(bookingAssistantPaths.includes('/admin/student-alerts'), false)
})

test('academic operations are grouped together and the classroom pilot is removed', () => {
  const groups = getVisibleAdminNavigation('admin')
  const schedules = groups.find((group) => group.id === 'schedules')
  const academic = groups.find((group) => group.id === 'academic')
  const accounting = groups.find((group) => group.id === 'accounting')
  const paths = visiblePaths('admin')

  assert.equal(academic?.label, 'Giáo vụ')
  assert.deepEqual(schedules?.items.map((item) => item.to), [
    '/admin/teacher-availability',
    '/admin/booking-schedules',
    '/admin/class-hunting',
  ])
  assert.deepEqual(academic?.items.map((item) => item.to), [
    '/admin/future-bookings',
    '/admin/teacher-checkins',
    '/admin/class-cancellations',
    '/admin/bookings',
    '/admin/approvals',
  ])
  assert.equal(academic?.items.find((item) => item.to === '/admin/approvals')?.label, 'Duyệt buổi học')
  assert.equal(accounting?.items.some((item) => item.to === '/admin/approvals'), false)
  assert.equal(paths.includes('/admin/online-classrooms'), false)
  assert.equal(paths.filter((path) => path === '/admin/approvals').length, 1)
  assert.equal(isAdminNavGroupActive(academic!, '/admin/future-bookings'), true)
  assert.equal(isAdminNavGroupActive(academic!, '/admin/teacher-checkins'), true)
  assert.equal(isAdminNavGroupActive(academic!, '/admin/class-cancellations'), true)
  assert.equal(isAdminNavGroupActive(academic!, '/admin/bookings'), true)
  assert.equal(isAdminNavGroupActive(academic!, '/admin/approvals'), true)
})

test('academic routes preserve staff access while booking-only accounts stay scoped', () => {
  const academicPaths = ['/admin/future-bookings', '/admin/teacher-checkins', '/admin/class-cancellations', '/admin/bookings', '/admin/approvals']
  for (const role of ['admin', 'student_manager', 'teacher_manager']) {
    const paths = visiblePaths(role)
    for (const path of academicPaths) assert.ok(paths.includes(path), `${role} cannot access ${path}`)
  }
  const assistantPaths = visiblePaths('student_manager', 'booking_only')
  for (const path of academicPaths) assert.equal(assistantPaths.includes(path), false)
})

test('CLASS HUNTING is in schedules, activates that group, and preserves scoped access', () => {
  const adminGroups = getVisibleAdminNavigation('admin')
  const schedules = adminGroups.find((group) => group.id === 'schedules')

  assert.ok(schedules)
  assert.equal(schedules.items.filter((item) => item.to === '/admin/class-hunting').length, 1)
  assert.equal(isAdminNavGroupActive(schedules, '/admin/class-hunting'), true)
  assert.ok(visiblePaths('admin').includes('/admin/class-hunting'))
  assert.ok(visiblePaths('student_manager').includes('/admin/class-hunting'))
  assert.ok(visiblePaths('student_manager', 'booking_only').includes('/admin/class-hunting'))
  assert.equal(visiblePaths('teacher_manager').includes('/admin/class-hunting'), false)
  assert.equal(visiblePaths('teacher_manager', 'booking_only').includes('/admin/class-hunting'), false)
})

test('low-session Zalo notices sit next to student alerts and stay hidden from teacher managers', () => {
  const accounting = getVisibleAdminNavigation('admin').find((group) => group.id === 'accounting')
  const items = accounting?.items.map((item) => item.to) || []
  assert.equal(items.indexOf('/admin/low-session-notices'), items.indexOf('/admin/student-alerts') + 1)
  assert.ok(visiblePaths('student_manager').includes('/admin/low-session-notices'))
  assert.equal(visiblePaths('teacher_manager').includes('/admin/low-session-notices'), false)
  assert.ok(isAdminNavGroupActive(accounting!, '/admin/low-session-notices'))
})
