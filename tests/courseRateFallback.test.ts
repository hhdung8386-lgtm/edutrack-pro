import assert from 'node:assert/strict'
import test from 'node:test'
import { getCourseRatePer25Minutes, getLessonPoints } from '../src/lib/points.ts'

test('course rate is derived from registered diamonds per learning minute', () => {
  // HS8K0MOM: Giáo Viên Nam Phi 925 phút = 1.295 kim cương → 35 / 25 phút.
  assert.equal(getCourseRatePer25Minutes([{ learningMinutes: 925, diamonds: 1295 }]), 35)
  assert.equal(getCourseRatePer25Minutes([{ learningMinutes: 300, diamonds: 300 }]), 25)
  assert.equal(
    getCourseRatePer25Minutes([
      { learningMinutes: 500, diamonds: 700 },
      { learningMinutes: 250, diamonds: 350 },
    ]),
    35,
  )
})

test('course rate ignores batches without both minutes and diamonds', () => {
  assert.equal(getCourseRatePer25Minutes(undefined), undefined)
  assert.equal(getCourseRatePer25Minutes([]), undefined)
  assert.equal(getCourseRatePer25Minutes([{ learningMinutes: 0, diamonds: 100 }]), undefined)
  assert.equal(getCourseRatePer25Minutes([{ diamonds: 100 }]), undefined)
})

test('legacy lesson of a deleted teacher is charged at the course rate, not the default 25', () => {
  const legacy = { minutes: 25 }
  assert.equal(getLessonPoints(legacy, { pointsPer25Minutes: getCourseRatePer25Minutes([{ learningMinutes: 925, diamonds: 1295 }]) }), 35)
  // Snapshot and stored points keep priority over any fallback.
  assert.equal(getLessonPoints({ minutes: 50, points: 70 }, { pointsPer25Minutes: 25 }), 70)
  assert.equal(getLessonPoints({ minutes: 25, pointsPer25Minutes: 35 }, { pointsPer25Minutes: 25 }), 35)
})
