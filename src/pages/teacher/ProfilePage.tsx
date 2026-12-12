import { useEffect, useState } from 'react'
import { doc, getDoc, getDocFromServer, collection, query, where, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { db } from '@/lib/firebase'
import { Teacher, Lesson } from '@/types'
import { useAuthStore } from '@/stores/authStore'
import { useLanguageStore } from '@/stores/languageStore'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { formatVND, getCurrentMonth } from '@/lib/constants'
import { toast } from '@/stores/toastStore'
import { uploadTeacherPhoto, uploadLessonImage, uploadErrorMessage } from '@/lib/imageUploader'
import { getTeacherCertificateCompliance, missingTeacherFields } from '@/lib/teacherProfile'
import { ImageLightbox } from '@/components/shared/ImageLightbox'
import { Copy, CalendarDays, Wallet, HeadphonesIcon, GraduationCap, Globe, Upload, Trash2, Play, Camera, AlertTriangle, CheckCircle2, Eye } from 'lucide-react'
import { TeacherCertificate } from '@/types'
import { visibleTeacherSubjectNames } from '@/lib/teacherSubjects'
import { TEACHER_LIVING_REGIONS, normalizeTeacherLivingRegion, type TeacherLivingRegion } from '@/lib/teacherLivingRegion'
import { getTeacherTimezoneOffset, normalizeTeacherCountryCode, TEACHER_COUNTRY_SELECT_OPTIONS, teacherCountryLabel } from '@/lib/teacherCountries'
import { formatUtcOffset } from '@/lib/timezoneUtils'
import { publicSiteOrigin } from '@/lib/nativeApp'

type BilingualOption = {
  value: string
  vi: string
  en: string
}

const LANGUAGE_OPTIONS: BilingualOption[] = [
  { value: 'Tiếng Anh Giao Tiếp', vi: 'Tiếng Anh Giao Tiếp', en: 'Conversational English' },
  { value: 'Tiếng Anh Trẻ Em', vi: 'Tiếng Anh Trẻ Em', en: 'English for Children' },
  { value: 'Tiếng Anh Thiếu Niên', vi: 'Tiếng Anh Thiếu Niên', en: 'English for Teenagers' },
  { value: 'Tiếng Anh Người Đi Làm', vi: 'Tiếng Anh Người Đi Làm', en: 'English for Working Adults' },
  { value: 'Cambridge Starters/Movers/Flyers/KET/PET', vi: 'Cambridge Starters/Movers/Flyers/KET/PET', en: 'Cambridge Starters/Movers/Flyers/KET/PET' },
  { value: 'IELTS', vi: 'IELTS', en: 'IELTS' },
  { value: 'TOEIC', vi: 'TOEIC', en: 'TOEIC' },
  { value: 'TOEFL', vi: 'TOEFL', en: 'TOEFL' },
  { value: 'Tiếng Trung (HSK)', vi: 'Tiếng Trung (HSK)', en: 'Chinese (HSK)' },
  { value: 'Tiếng Nhật (JLPT)', vi: 'Tiếng Nhật (JLPT)', en: 'Japanese (JLPT)' },
  { value: 'Tiếng Hàn (TOPIK)', vi: 'Tiếng Hàn (TOPIK)', en: 'Korean (TOPIK)' },
]

const ACADEMIC_OPTIONS: BilingualOption[] = [
  { value: 'Toán Học', vi: 'Toán Học', en: 'Mathematics' },
  { value: 'Vật Lý', vi: 'Vật Lý', en: 'Physics' },
  { value: 'Hóa Học', vi: 'Hóa Học', en: 'Chemistry' },
  { value: 'Sinh Học', vi: 'Sinh Học', en: 'Biology' },
  { value: 'Ngữ Văn', vi: 'Ngữ Văn', en: 'Literature' },
  { value: 'Lịch Sử', vi: 'Lịch Sử', en: 'History' },
  { value: 'Địa Lý', vi: 'Địa Lý', en: 'Geography' },
  { value: 'Tin Học', vi: 'Tin Học', en: 'Computer Science' },
  { value: 'Khoa Học Tự Nhiên', vi: 'Khoa Học Tự Nhiên', en: 'Natural Sciences' },
  { value: 'Tiếng Việt', vi: 'Tiếng Việt', en: 'Vietnamese' },
  { value: 'Luyện Thi Chuyển Cấp', vi: 'Luyện Thi Chuyển Cấp', en: 'Secondary School Entrance Exam Preparation' },
  { value: 'Luyện Thi THPT Quốc Gia', vi: 'Luyện Thi THPT Quốc Gia', en: 'National High School Graduation Exam Preparation' },
  { value: 'Chương Trình Quốc Tế SAT/ACT', vi: 'Chương Trình Quốc Tế SAT/ACT', en: 'International Programs: SAT/ACT' },
]

const STRENGTH_OPTIONS: BilingualOption[] = [
  { value: 'pronunciation', vi: 'Phát âm chuẩn', en: 'Clear, accurate pronunciation' },
  { value: 'patience', vi: 'Kiên nhẫn', en: 'Patient' },
  { value: 'lesson_plans', vi: 'Có giáo án riêng', en: 'Provides own lesson plans' },
  { value: 'close_followup', vi: 'Theo sát học viên', en: 'Closely monitors students' },
  { value: 'progress_reports', vi: 'Báo cáo tiến độ định kỳ', en: 'Regular progress reports' },
  { value: 'tools_proficiency', vi: 'Sử dụng Zoom/Meet thành thạo', en: 'Proficient with Zoom/Meet' },
]

export function ProfilePage() {
  const { teacherId } = useAuthStore()
  const { t, lang } = useLanguageStore()
  const L = (vi: string, en: string) => (lang === 'en' ? en : vi)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const setupRequired = searchParams.get('setupRequired') === 'true'
  const [teacher, setTeacher] = useState<Teacher | null>(null)
  const [lessons, setLessons] = useState<Lesson[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [lessonsLoading, setLessonsLoading] = useState(true)
  const [lessonsError, setLessonsError] = useState(false)
  const [updatingTimezone, setUpdatingTimezone] = useState(false)
  const [bankName, setBankName] = useState('')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [bankAccountName, setBankAccountName] = useState('')

  // ─── Hồ sơ bắt buộc (setup gate) ───
  const [fullName, setFullName] = useState('')
  const [gender, setGender] = useState('')
  const [yob, setYob] = useState('')
  const [livingArea, setLivingArea] = useState('')
  const [livingRegion, setLivingRegion] = useState<TeacherLivingRegion | ''>('')
  const [degreeType, setDegreeType] = useState('')
  const [university, setUniversity] = useState('')
  const [major, setMajor] = useState('')
  const [teachingYears, setTeachingYears] = useState('')
  const [studentsTaughtCount, setStudentsTaughtCount] = useState('')
  const [studentAgesTaught, setStudentAgesTaught] = useState('')
  const [teachingFormats, setTeachingFormats] = useState<string[]>([])
  const [studentResults, setStudentResults] = useState('')
  const [strengths, setStrengths] = useState<string[]>([])
  const [otherStrengths, setOtherStrengths] = useState('')
  const [languagesTaught, setLanguagesTaught] = useState<string[]>([])
  const [academicSubjectsTaught, setAcademicSubjectsTaught] = useState<string[]>([])
  const [photoUploading, setPhotoUploading] = useState(false)
  const [certUploadingIndex, setCertUploadingIndex] = useState<number | null>(null)
  const [certImageView, setCertImageView] = useState<string | null>(null)
  const [savingProfile, setSavingProfile] = useState(false)
  const [showErrors, setShowErrors] = useState(false)

  // YouTube and Certificates States
  const [youtubeLink, setYoutubeLink] = useState('')
  const [savingYoutube, setSavingYoutube] = useState(false)
  const [certificates, setCertificates] = useState<TeacherCertificate[]>([])
  const [savingCerts, setSavingCerts] = useState(false)

  // Sync state when teacher data loads
  useEffect(() => {
    if (teacher) {
      setFullName(teacher.name || '')
      setBankName(teacher.bankName || '')
      setBankAccountNo(teacher.bankAccountNo || '')
      setBankAccountName(teacher.bankAccountName || '')
      setYoutubeLink(teacher.youtubeLink || '')
      setCertificates(teacher.certificates || [])
      setGender(teacher.gender || '')
      setYob(teacher.yob ? String(teacher.yob) : '')
      setLivingArea(teacher.livingArea || '')
      setLivingRegion(normalizeTeacherLivingRegion(teacher.livingRegion))
      setDegreeType(teacher.degreeType || '')
      setUniversity(teacher.university || '')
      setMajor(teacher.major || '')
      setTeachingYears(teacher.teachingYears ? String(teacher.teachingYears) : '')
      setStudentsTaughtCount(teacher.studentsTaughtCount ? String(teacher.studentsTaughtCount) : '')
      setStudentAgesTaught(teacher.studentAgesTaught || '')
      setTeachingFormats(teacher.teachingFormats || [])
      setStudentResults(teacher.studentResults || '')
      setStrengths(teacher.strengths || [])
      setOtherStrengths(teacher.otherStrengths || '')
      setLanguagesTaught(teacher.languagesTaught || [])
      setAcademicSubjectsTaught(teacher.academicSubjectsTaught || [])
    }
  }, [teacher])

  // Bản nháp hiện tại (đang gõ) để kiểm tra thiếu trường realtime
  const draftProfile: Partial<Teacher> = {
    ...(teacher || {}),
    name: fullName,
    photoURL: teacher?.photoURL || '',
    gender: (gender || undefined) as Teacher['gender'],
    yob: yob ? Number(yob) : undefined,
    livingArea,
    degreeType,
    university,
    major,
    teachingYears: teachingYears ? Number(teachingYears) : undefined,
    studentsTaughtCount: studentsTaughtCount ? Number(studentsTaughtCount) : undefined,
    studentAgesTaught,
    teachingFormats,
    studentResults,
    strengths,
    otherStrengths,
    languagesTaught,
    academicSubjectsTaught,
    bankName,
    bankAccountNo,
    bankAccountName,
  }
  const missing = missingTeacherFields(draftProfile)
  const certificateCompliance = getTeacherCertificateCompliance({ certificates })
  const profileLocked = Boolean(
    teacher
    && missingTeacherFields(teacher).length === 0
    && certificateCompliance.isCertificateComplete,
  )
  const isMissing = (key: string) => missing.includes(key as keyof Teacher)
  // Viền đỏ ngay ô còn thiếu khi đã bấm lưu (hoặc khi bị bắt buộc hoàn thiện)
  const errCls = (key: string) =>
    (showErrors || setupRequired) && isMissing(key)
      ? 'border-rose-400 ring-2 ring-rose-100 bg-rose-50/40'
      : 'border-slate-200 bg-slate-50'

  const handleUploadAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    const file = e.target.files?.[0]
    if (!file || !teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      input.value = ''
      return
    }
    setPhotoUploading(true)
    try {
      // Luôn kiểm tra lại từ server trước khi upload để một tab cũ không thể
      // vượt qua trạng thái khóa ảnh đang hiển thị trên giao diện.
      const latestSnap = await getDocFromServer(doc(db, 'teachers', teacherId))
      const latestPhotoURL = latestSnap.exists() ? String(latestSnap.data().photoURL || '') : ''
      if (latestPhotoURL) {
        setTeacher(prev => prev ? { ...prev, photoURL: latestPhotoURL } : prev)
        toast.warning(lang === 'vi'
          ? 'Ảnh đại diện đã được ghi nhận. Vui lòng liên hệ quản lý nếu cần thay đổi.'
          : 'Your profile photo is already locked. Contact an administrator to change it.')
        return
      }

      const url = await uploadTeacherPhoto(teacherId, file)
      await updateDoc(doc(db, 'teachers', teacherId), {
        photoURL: url,
        photoSelfUploadedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      setTeacher(prev => prev ? { ...prev, photoURL: url } : prev)
      toast.success(lang === 'vi' ? 'Đã lưu ảnh đại diện!' : 'Profile photo saved!')
    } catch (err) {
      console.error(err)
      toast.error(uploadErrorMessage(err, lang === 'vi' ? 'vi' : 'en'))
    } finally {
      // Allow choosing the same file again after a transient upload error.
      input.value = ''
      setPhotoUploading(false)
    }
  }

  // Upload ảnh chứng chỉ lên Firebase Storage (không dùng base64 nữa — base64 làm
  // phình document teachers, dễ vượt 1MB gây lỗi lưu; và trình duyệt chặn mở data: URI)
  const handleCertUpload = async (index: number, file: File, input: HTMLInputElement) => {
    if (!teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      input.value = ''
      return
    }
    setCertUploadingIndex(index)
    try {
      const url = await uploadLessonImage(teacherId, file)
      setCertificates(prev => prev.map((c, i) => i === index ? { ...c, fileURL: url, status: 'pending' } : c))
    } catch (err) {
      console.error(err)
      toast.error(uploadErrorMessage(err, lang === 'vi' ? 'vi' : 'en'))
    } finally {
      input.value = ''
      setCertUploadingIndex(null)
    }
  }

  const handleSaveRequiredProfile = async () => {
    if (!teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      return
    }
    if (missing.length > 0) {
      setShowErrors(true)
      const labels = missing.slice(0, 4).join(', ')
      toast.warning(lang === 'vi'
        ? `Vui lòng điền đầy đủ các ô được đánh dấu đỏ (còn thiếu ${missing.length} mục)`
        : `Please fill all fields highlighted in red (${missing.length} missing)`)
      console.warn('Missing profile fields:', labels)
      return
    }
    setSavingProfile(true)
    // Chỉ gửi livingRegion khi gia sư đổi khu vực, để các lần lưu khác không phụ thuộc field mới.
    const livingRegionChanged = livingRegion !== normalizeTeacherLivingRegion(teacher?.livingRegion)
    try {
      await updateDoc(doc(db, 'teachers', teacherId), {
        ...(livingRegionChanged ? { livingRegion } : {}),
        name: fullName.trim(),
        gender,
        yob: Number(yob),
        livingArea: livingArea.trim(),
        degreeType: degreeType.trim(),
        university: university.trim(),
        major: major.trim(),
        teachingYears: Number(teachingYears),
        studentsTaughtCount: Number(studentsTaughtCount),
        studentAgesTaught: studentAgesTaught.trim(),
        teachingFormats,
        studentResults: studentResults.trim(),
        strengths,
        otherStrengths: otherStrengths.trim(),
        languagesTaught,
        academicSubjectsTaught,
        bankName: bankName.trim(),
        bankAccountNo: bankAccountNo.replace(/\s+/g, ''),
        bankAccountName: bankAccountName.toUpperCase(),
      })
      setTeacher(prev => prev ? {
        ...prev, name: fullName.trim(), gender: gender as Teacher['gender'], yob: Number(yob), livingArea, livingRegion, degreeType, university, major,
        teachingYears: Number(teachingYears), studentsTaughtCount: Number(studentsTaughtCount), studentAgesTaught,
        teachingFormats, studentResults, strengths, otherStrengths, languagesTaught, academicSubjectsTaught,
        bankName, bankAccountNo, bankAccountName,
      } : prev)
      toast.success(lang === 'vi' ? 'Hồ sơ đã hoàn thiện! Bạn có thể sử dụng đầy đủ chức năng.' : 'Profile completed! All features unlocked.')
      if (setupRequired) navigate('/teacher/ranking')
    } catch (err) {
      console.error(err)
      toast.error(lang === 'vi' ? 'Không thể lưu hồ sơ, vui lòng thử lại' : 'Failed to save profile')
    } finally {
      setSavingProfile(false)
    }
  }

  const handleSaveYoutube = async () => {
    if (!teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      return
    }
    setSavingYoutube(true)
    try {
      await updateDoc(doc(db, 'teachers', teacherId), {
        youtubeLink: youtubeLink.trim()
      })
      setTeacher(prev => prev ? { ...prev, youtubeLink: youtubeLink.trim() } : null)
      toast.success(L('Đã cập nhật link giới thiệu Youtube!', 'YouTube introduction link updated!'))
    } catch (err) {
      console.error(err)
      toast.error(L('Không thể cập nhật link Youtube', 'Could not update the YouTube link'))
    } finally {
      setSavingYoutube(false)
    }
  }

  const handleSaveCerts = async () => {
    if (!teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      return
    }
    setSavingCerts(true)
    try {
      await updateDoc(doc(db, 'teachers', teacherId), {
        certificates
      })
      setTeacher(prev => prev ? { ...prev, certificates } : null)
      toast.success(L('Đã lưu danh sách bằng cấp/chứng chỉ thành công!', 'Degrees and certificates saved!'))
    } catch (err) {
      console.error(err)
      toast.error(L('Không thể lưu bằng cấp/chứng chỉ', 'Could not save degrees and certificates'))
    } finally {
      setSavingCerts(false)
    }
  }

  useEffect(() => {
    if (!teacherId) {
      setTeacher(null)
      setLoading(false)
      setLessonsLoading(false)
      setLoadError(true)
      return
    }

    let active = true
    setLoading(true)
    setLoadError(false)
    setLessonsLoading(true)
    setLessonsError(false)

    getDoc(doc(db, 'teachers', teacherId))
      .then((snap) => {
        if (!active) return
        setTeacher(snap.exists() ? ({ id: snap.id, ...snap.data() } as Teacher) : null)
      })
      .catch((error) => {
        if (!active) return
        console.error('Unable to load teacher profile:', error)
        setLoadError(true)
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    const month = getCurrentMonth()
    // Chỉ buổi từ đầu tháng này (thẻ thu nhập tháng) — không đọc cả lịch sử dạy.
    const q = query(
      collection(db, 'lessons'),
      where('teacherId', '==', teacherId),
      where('date', '>=', `${month}-01`),
    )
    let lessonsListenerActive = true
    let unsubscribe = () => {}
    const lessonsTimeout = setTimeout(() => {
      if (!active) return
      lessonsListenerActive = false
      unsubscribe()
      setLessonsError(true)
      setLessonsLoading(false)
    }, 12_000)

    unsubscribe = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        if (!active || !lessonsListenerActive) return
        const nextLessons = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as Lesson))
          .filter((lesson) => lesson.status === 'approved' && lesson.date >= `${month}-01`)
        setLessons(nextLessons)

        // Cache rỗng trên thiết bị mới không phải bằng chứng thu nhập bằng 0.
        // Chỉ bỏ trạng thái chờ sau snapshot xác nhận từ server.
        if (!snap.metadata.fromCache) {
          clearTimeout(lessonsTimeout)
          setLessonsLoading(false)
          setLessonsError(false)
        }
      },
      (error) => {
        if (!lessonsListenerActive) return
        lessonsListenerActive = false
        clearTimeout(lessonsTimeout)
        unsubscribe()
        console.error('Unable to load teacher lesson summary:', error)
        if (active) {
          setLessonsError(true)
          setLessonsLoading(false)
        }
      },
    )

    return () => {
      active = false
      lessonsListenerActive = false
      clearTimeout(lessonsTimeout)
      unsubscribe()
    }
  }, [teacherId, loadAttempt])

  const handleTimezoneChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
    const countryCode = e.target.value
    if (!teacherId) return
    if (profileLocked) {
      toast.warning(lang === 'vi'
        ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa. Vui lòng liên hệ quản lý nếu cần thay đổi.'
        : 'Your completed profile is locked. Contact an administrator if a change is needed.')
      return
    }
    
    const normalizedCountry = normalizeTeacherCountryCode(countryCode)
    const offset = getTeacherTimezoneOffset(countryCode)
    if (normalizedCountry === normalizeTeacherCountryCode(teacher?.country || 'VN')) return

    // Đổi quốc gia sẽ đổi giờ hiển thị của toàn bộ lịch dạy. Chọn nhầm (ví dụ
    // Philippines ngay dưới Việt Nam) làm lịch gia sư lệch giờ so với giáo vụ,
    // nên luôn hỏi lại trước khi lưu.
    const countryName = teacherCountryLabel(normalizedCountry, lang === 'vi' ? 'vi' : 'en')
    const diff = offset - 7
    const diffText = diff === 0
      ? L('trùng giờ Việt Nam', 'same as Vietnam time')
      : lang === 'vi'
        ? `${diff > 0 ? 'nhanh' : 'chậm'} hơn giờ Việt Nam ${Math.abs(diff)} tiếng`
        : `${Math.abs(diff)} hour(s) ${diff > 0 ? 'ahead of' : 'behind'} Vietnam time`
    const confirmed = window.confirm(lang === 'vi'
      ? `Đổi quốc gia sang ${countryName} (${formatUtcOffset(offset)})?\n\nToàn bộ lịch dạy của bạn sẽ hiển thị theo giờ này, ${diffText}. Nếu bạn đang sống ở Việt Nam, hãy chọn Vietnam.`
      : `Change your country to ${countryName} (${formatUtcOffset(offset)})?\n\nYour whole teaching schedule will be shown in this timezone, ${diffText}.`)
    if (!confirmed) {
      e.target.value = normalizeTeacherCountryCode(teacher?.country || 'VN')
      return
    }

    setUpdatingTimezone(true)
    try {
      await updateDoc(doc(db, 'teachers', teacherId), {
        country: normalizedCountry,
        timezoneOffset: offset,
      })
      
      setTeacher(prev => prev ? { ...prev, country: normalizedCountry, timezoneOffset: offset } : null)
      toast.success(L('Đã cập nhật quốc gia & múi giờ thành công!', 'Country and timezone updated!'))
    } catch (err) {
      console.error(err)
      toast.error(L('Có lỗi xảy ra khi cập nhật múi giờ', 'Something went wrong while updating the timezone'))
    } finally {
      setUpdatingTimezone(false)
    }
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <div className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-600" />
          <h1 className="mt-3 text-lg font-bold text-slate-900">
            {lang === 'vi' ? 'Chưa tải được hồ sơ gia sư' : 'Unable to load tutor profile'}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            {lang === 'vi'
              ? 'Kết nối dữ liệu đang gián đoạn. Hồ sơ của bạn vẫn được giữ nguyên; vui lòng thử tải lại.'
              : 'The data connection was interrupted. Your profile is unchanged; please try again.'}
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setLoadError(false)
              setLessonsError(false)
              setLoadAttempt((attempt) => attempt + 1)
            }}
          >
            {lang === 'vi' ? 'Thử tải lại' : 'Try again'}
          </Button>
        </div>
      </div>
    )
  }
  if (loading) return <LoadingSpinner />
  if (!teacher) return <p className="text-slate-500 text-center py-20">{t('profile.not_found')}</p>

  const monthSalary = lessons.reduce((sum, l) => sum + (l.salary || 0), 0)
  const trackingUrl = `${publicSiteOrigin()}/tracking?teacher=${teacher.code}`

  const copyLink = () => {
    navigator.clipboard.writeText(trackingUrl)
    toast.success(t('profile.copied'))
  }

  return (
    <div className="max-w-xl mx-auto space-y-6 pb-8 animate-fade-in">
      {/* Header section with gradient cover */}
      <div className="relative pt-6">
        <div className="absolute top-0 left-0 right-0 h-32 bg-gradient-to-br from-[#3BB8EB] via-[#2196F3] to-[#1976D2] rounded-b-3xl shadow-lg shadow-sky-200/50" />
        
        <div className="relative px-4 pt-12">
          <Card className="shadow-xl shadow-sky-100/50 border-0">
            <div className="flex flex-col items-center text-center">
              <div className="relative -mt-16 mb-4">
                {teacher.photoURL ? (
                  <img src={teacher.photoURL} alt={teacher.name} className="w-24 h-24 rounded-2xl object-cover shadow-lg border-4 border-white" />
                ) : (
                  <div className="w-24 h-24 rounded-2xl bg-sky-100 border-4 border-white shadow-lg flex items-center justify-center text-3xl font-bold text-[#3BB8EB]">
                    {teacher.name[0]}
                  </div>
                )}
                <div className="absolute -bottom-2 -right-2 bg-[#3BB8EB] text-white text-[10px] font-bold px-2 py-1 rounded-lg border-2 border-white shadow-sm">
                  {t('profile.level')} {teacher.level}
                </div>
              </div>

              <h2 className="text-2xl font-bold text-slate-900">{teacher.name}</h2>
              <div className="flex flex-col items-center gap-1 mt-2.5 justify-center">
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">{t('profile.username')}</p>
                <span className="font-mono text-sm font-extrabold text-indigo-650 bg-indigo-50/50 px-3.5 py-1 rounded-lg border border-indigo-150">{teacher.code}</span>
              </div>

              {visibleTeacherSubjectNames(teacher.subjectNames).length > 0 && (
                <div className="flex gap-2 flex-wrap justify-center mt-4">
                  {visibleTeacherSubjectNames(teacher.subjectNames).map((s) => (
                    <div key={s} className="flex items-center gap-1.5 text-xs font-medium bg-slate-100 text-slate-700 px-3 py-1.5 rounded-full">
                      <GraduationCap className="w-3.5 h-3.5" />
                      {s}
                    </div>
                  ))}
                </div>
              )}

              {teacher.bio && (
                <p className="mt-5 text-sm text-slate-600 leading-relaxed max-w-sm mx-auto italic">"{teacher.bio}"</p>
              )}

              <Button variant="outline" className="mt-6 w-full sm:w-auto rounded-xl bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700" onClick={copyLink}>
                <Copy className="w-4 h-4 mr-2" />
                {t('profile.copy_link')}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      <div className="px-4 space-y-4">
        {profileLocked && (
          <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900 shadow-sm">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <p className="text-sm font-bold">
                {lang === 'vi' ? 'Hồ sơ đã hoàn thiện và đang khóa chỉnh sửa' : 'Profile complete and editing is locked'}
              </p>
              <p className="mt-1 text-xs leading-5 text-emerald-700">
                {lang === 'vi'
                  ? 'Thông tin hồ sơ, múi giờ, video giới thiệu và chứng chỉ đã được ghi nhận. Vui lòng liên hệ quản lý nếu cần cập nhật.'
                  : 'Your profile, timezone, introduction video and certificates are recorded. Contact an administrator if an update is needed.'}
              </p>
            </div>
          </div>
        )}

        <fieldset disabled={profileLocked} className="contents">
        {/* ─── HOÀN THIỆN HỒ SƠ BẮT BUỘC ─── */}
        <Card className={`p-5 border-2 shadow-md ${missing.length > 0 ? 'border-rose-300 shadow-rose-100/50 bg-rose-50/20' : 'border-emerald-200 shadow-emerald-100/40 bg-emerald-50/20'}`}>
          <div className="flex items-start gap-3 mb-4">
            {missing.length > 0 ? (
              <span className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 flex items-center justify-center flex-shrink-0">
                <AlertTriangle className="w-4.5 h-4.5 w-[18px] h-[18px] text-rose-500" />
              </span>
            ) : (
              <span className="w-9 h-9 rounded-xl bg-emerald-100 border border-emerald-200 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 className="w-[18px] h-[18px] text-emerald-600" />
              </span>
            )}
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {lang === 'vi' ? 'Hồ sơ gia sư (bắt buộc)' : 'Teacher Profile (required)'}
              </h3>
              <p className={`text-xs mt-0.5 font-medium ${missing.length > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                {missing.length > 0
                  ? (lang === 'vi' ? `Còn thiếu ${missing.length} mục — điền đầy đủ để sử dụng các chức năng khác.` : `${missing.length} fields missing — complete all to unlock other features.`)
                  : (lang === 'vi' ? 'Hồ sơ đã đầy đủ. Cảm ơn thầy/cô!' : 'Profile complete. Thank you!')}
              </p>
            </div>
          </div>

          {/* Avatar bắt buộc */}
          <div className={`flex items-center gap-4 p-3 rounded-xl border mb-4 ${(showErrors || setupRequired) && isMissing('photoURL') ? 'border-rose-400 ring-2 ring-rose-100 bg-rose-50/40' : 'border-slate-200 bg-white'}`}>
            {teacher.photoURL ? (
              <img src={teacher.photoURL} alt={teacher.name} className="w-16 h-16 rounded-2xl object-cover ring-2 ring-white shadow" />
            ) : (
              <div className="w-16 h-16 rounded-2xl bg-slate-100 border-2 border-dashed border-slate-300 flex items-center justify-center">
                <Camera className="w-6 h-6 text-slate-400" />
              </div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-bold text-slate-700">
                {lang === 'vi' ? 'Ảnh đại diện *' : 'Profile photo *'}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {lang === 'vi' ? 'Ảnh rõ mặt, lịch sự — phụ huynh sẽ nhìn thấy ảnh này.' : 'Clear, professional photo — parents will see it.'}
              </p>
              {(showErrors || setupRequired) && isMissing('photoURL') && (
                <p className="text-[11px] font-bold text-rose-500 mt-1">{lang === 'vi' ? 'Chưa có ảnh đại diện!' : 'Photo is required!'}</p>
              )}
            </div>
            {teacher.photoURL ? (
              <div className="max-w-32 flex-shrink-0 rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-bold leading-4 text-emerald-700 ring-1 ring-emerald-200">
                <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
                {lang === 'vi' ? 'Ảnh đã được ghi nhận' : 'Photo locked'}
              </div>
            ) : (
              <label className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition flex items-center gap-1.5 flex-shrink-0 ${photoUploading ? 'bg-slate-100 text-slate-400' : 'bg-[#3BB8EB] hover:bg-[#2da8db] text-white shadow-sm shadow-sky-200'}`}>
                {photoUploading
                  ? <span className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                  : <Upload className="w-3.5 h-3.5" />}
                {lang === 'vi' ? 'Tải ảnh lên' : 'Upload'}
                <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={photoUploading} onChange={handleUploadAvatar} />
              </label>
            )}
          </div>

          {/* Các trường bắt buộc */}
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Họ và tên *' : 'Full name *'}</label>
              <input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder={lang === 'vi' ? 'VD: Nguyễn Văn A' : 'E.g. Maria Santos'}
                autoComplete="name"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('name')}`} />
              <p className="mt-1 text-[10px] text-slate-400">
                {lang === 'vi' ? 'Tên này sẽ hiển thị trong danh sách gia sư của Admin.' : 'This name will appear in the Admin teacher list.'}
              </p>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Giới tính *' : 'Gender *'}</label>
              <select value={gender} onChange={(e) => setGender(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('gender')}`}>
                <option value="">{lang === 'vi' ? '-- Chọn --' : '-- Select --'}</option>
                <option value="female">{lang === 'vi' ? 'Nữ' : 'Female'}</option>
                <option value="male">{lang === 'vi' ? 'Nam' : 'Male'}</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Năm sinh *' : 'Year of birth *'}</label>
              <input type="number" value={yob} onChange={(e) => setYob(e.target.value)} placeholder="VD: 2000" min={1950} max={2010}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('yob')}`} />
            </div>
            <div className="col-span-2">
              <span className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Khu vực sinh sống' : 'Region'}</span>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={lang === 'vi' ? 'Khu vực sinh sống' : 'Region'}>
                {TEACHER_LIVING_REGIONS.map((region) => {
                  const active = livingRegion === region.value
                  return (
                    <button
                      key={region.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setLivingRegion(active ? '' : region.value)}
                      className={`min-h-[42px] rounded-xl border px-2 text-sm font-semibold transition-colors ${
                        active ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {lang === 'vi' ? region.label : region.labelEn}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="col-span-2">
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Tỉnh / Thành phố sinh sống *' : 'City / province *'}</label>
              <input type="text" value={livingArea} onChange={(e) => setLivingArea(e.target.value)} placeholder="Province/City of residence"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('livingArea')}`} />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Học vị / Học hàm *' : 'Degree *'}</label>
              <select value={degreeType} onChange={(e) => setDegreeType(e.target.value)}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('degreeType')}`}>
                <option value="">{lang === 'vi' ? '-- Chọn --' : '-- Select --'}</option>
                <option value="Sinh viên">{lang === 'vi' ? 'Sinh viên' : 'Student'}</option>
                <option value="Cao đẳng">{lang === 'vi' ? 'Cao đẳng' : 'College'}</option>
                <option value="Đại học">{lang === 'vi' ? 'Đại học' : 'Bachelor'}</option>
                <option value="Thạc sĩ">{lang === 'vi' ? 'Thạc sĩ' : 'Master'}</option>
                <option value="Tiến sĩ">{lang === 'vi' ? 'Tiến sĩ' : 'PhD'}</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Trường ĐH/CĐ *' : 'University *'}</label>
              <input type="text" value={university} onChange={(e) => setUniversity(e.target.value)} placeholder={lang === 'vi' ? 'VD: ĐH Sư Phạm TP.HCM' : 'E.g: HCMC University of Education'}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('university')}`} />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Chuyên ngành *' : 'Major *'}</label>
              <input type="text" value={major} onChange={(e) => setMajor(e.target.value)} placeholder={lang === 'vi' ? 'VD: Ngôn ngữ Anh' : 'E.g: English Linguistics'}
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('major')}`} />
            </div>
          </div>

          {/* Lĩnh vực & môn học giảng dạy */}
          <section className={`mt-5 rounded-2xl border p-4 sm:p-5 transition-colors ${(showErrors || setupRequired) && isMissing('languagesTaught') ? 'border-rose-400 ring-2 ring-rose-100 bg-rose-50/40' : 'border-slate-200 bg-slate-50/60'}`}>
            <div className="mb-4">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-600">
                {lang === 'vi' ? 'Lĩnh vực & Môn học giảng dạy *' : 'Teaching Areas & Subjects *'}
              </h4>
              <p className="mt-1 text-[11px] text-slate-500">
                {lang === 'vi' ? 'Chọn ít nhất một lĩnh vực hoặc môn học phù hợp.' : 'Select at least one teaching area or subject.'}
              </p>
            </div>

            <div>
              <p className="mb-2 text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Ngoại ngữ có thể giảng dạy' : 'Languages you can teach'}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {LANGUAGE_OPTIONS.map((option) => (
                  <label key={option.value} className="flex min-h-9 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-white">
                    <input
                      type="checkbox"
                      checked={languagesTaught.includes(option.value)}
                      onChange={(e) => setLanguagesTaught((current) => e.target.checked
                        ? [...current, option.value]
                        : current.filter((value) => value !== option.value))}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>{lang === 'vi' ? option.vi : option.en}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4 border-t border-slate-200 pt-4">
              <p className="mb-2 text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Gia sư Văn hóa & Học thuật' : 'Academic Tutoring'}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ACADEMIC_OPTIONS.map((option) => (
                  <label key={option.value} className="flex min-h-9 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-white">
                    <input
                      type="checkbox"
                      checked={academicSubjectsTaught.includes(option.value)}
                      onChange={(e) => setAcademicSubjectsTaught((current) => e.target.checked
                        ? [...current, option.value]
                        : current.filter((value) => value !== option.value))}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>{lang === 'vi' ? option.vi : option.en}</span>
                  </label>
                ))}
              </div>
            </div>
          </section>

          {/* Kinh nghiệm & ưu điểm */}
          <section className="mt-4 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 sm:p-5">
            <h4 className="mb-4 text-xs font-extrabold uppercase tracking-wider text-indigo-600">
              {lang === 'vi' ? '3. Kinh nghiệm & Ưu điểm' : '3. Experience & Strengths'}
            </h4>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">
                  {lang === 'vi' ? 'Số năm kinh nghiệm *' : 'Years of experience *'}
                </label>
                <input type="number" value={teachingYears} onChange={(e) => setTeachingYears(e.target.value)} placeholder={lang === 'vi' ? 'Ví dụ: 3' : 'E.g. 3'} min={1} max={50}
                  className={`min-h-[42px] w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 ${errCls('teachingYears')}`} />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">
                  {lang === 'vi' ? 'Số học viên đã dạy *' : 'Students taught *'}
                </label>
                <input type="number" value={studentsTaughtCount} onChange={(e) => setStudentsTaughtCount(e.target.value)} placeholder={lang === 'vi' ? 'Ví dụ: 15' : 'E.g. 15'} min={1}
                  className={`min-h-[42px] w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 ${errCls('studentsTaughtCount')}`} />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">
                  {lang === 'vi' ? 'Độ tuổi HS từng dạy *' : 'Student age groups taught *'}
                </label>
                <input type="text" value={studentAgesTaught} onChange={(e) => setStudentAgesTaught(e.target.value)} placeholder={lang === 'vi' ? 'Ví dụ: 6-12 tuổi' : 'E.g. ages 6-12'}
                  className={`min-h-[42px] w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 ${errCls('studentAgesTaught')}`} />
              </div>
            </div>

            <div className={`mt-4 rounded-xl border p-3 ${(showErrors || setupRequired) && isMissing('teachingFormats') ? 'border-rose-400 ring-2 ring-rose-100 bg-rose-50/40' : 'border-slate-200 bg-white'}`}>
              <p className="mb-2 text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Hình thức dạy chính *' : 'Primary teaching formats *'}
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {['online', 'offline'].map((format) => (
                  <label key={format} className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={teachingFormats.includes(format)}
                      onChange={(e) => setTeachingFormats((current) => e.target.checked
                        ? [...current, format]
                        : current.filter((value) => value !== format))}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    {format === 'online' ? 'Online' : 'Offline'}
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Thành tích học viên đạt được' : 'Student achievements'}
              </label>
              <textarea
                rows={3}
                value={studentResults}
                onChange={(e) => setStudentResults(e.target.value)}
                placeholder={lang === 'vi' ? 'Ví dụ: Học viên đỗ chuyên Anh, tăng band điểm IELTS...' : 'E.g. students passed selective English exams or improved their IELTS band score...'}
                className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200"
              />
            </div>

            <div className={`mt-4 rounded-xl border p-3 ${(showErrors || setupRequired) && isMissing('strengths') ? 'border-rose-400 ring-2 ring-rose-100 bg-rose-50/40' : 'border-slate-200 bg-white'}`}>
              <p className="mb-2 text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Ưu điểm nổi bật *' : 'Key strengths *'}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {STRENGTH_OPTIONS.map((option) => (
                  <label key={option.value} className="flex min-h-9 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={strengths.includes(option.value)}
                      onChange={(e) => setStrengths((current) => e.target.checked
                        ? [...current, option.value]
                        : current.filter((value) => value !== option.value))}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>{lang === 'vi' ? option.vi : option.en}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-bold text-slate-600">
                {lang === 'vi' ? 'Ưu điểm khác' : 'Other strengths'}
              </label>
              <textarea
                rows={2}
                value={otherStrengths}
                onChange={(e) => setOtherStrengths(e.target.value)}
                placeholder={lang === 'vi' ? 'Nhập ưu điểm khác nếu có...' : 'Add any other strengths (optional)...'}
                className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200"
              />
            </div>
          </section>

          {/* Bank (bắt buộc, thuộc hồ sơ) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Ngân hàng *' : 'Bank *'}</label>
              <input type="text" value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Vietcombank..."
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] ${errCls('bankName')}`} />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Số tài khoản *' : 'Account No. *'}</label>
              <input type="text" value={bankAccountNo} onChange={(e) => setBankAccountNo(e.target.value.replace(/\s+/g, ''))} placeholder="0123456789"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] tabular-nums ${errCls('bankAccountNo')}`} />
            </div>
            <div>
              <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">{lang === 'vi' ? 'Chủ tài khoản *' : 'Holder name *'}</label>
              <input type="text" value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value.toUpperCase())} placeholder="NGUYEN VAN A"
                className={`w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-sky-200 min-h-[42px] uppercase ${errCls('bankAccountName')}`} />
            </div>
          </div>

          <Button
            type="button"
            loading={savingProfile}
            onClick={handleSaveRequiredProfile}
            className={`w-full mt-4 rounded-xl font-bold py-2.5 shadow-md ${missing.length > 0 ? 'bg-rose-500 hover:bg-rose-600 shadow-rose-200/60' : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200/60'} text-white`}
          >
            {missing.length > 0
              ? (lang === 'vi' ? `Lưu hồ sơ (còn thiếu ${missing.length} mục)` : `Save profile (${missing.length} missing)`)
              : (lang === 'vi' ? 'Lưu hồ sơ' : 'Save profile')}
          </Button>
        </Card>

        {lessonsError && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p className="font-bold">{lang === 'vi' ? 'Chưa tải được thống kê tháng này' : 'Monthly statistics are unavailable'}</p>
            <button
              type="button"
              className="mt-1 font-bold text-amber-800 underline underline-offset-2"
              onClick={() => {
                setLessonsError(false)
                setLessonsLoading(true)
                setLoadAttempt((attempt) => attempt + 1)
              }}
            >
              {lang === 'vi' ? 'Thử tải lại thống kê' : 'Retry statistics'}
            </button>
          </div>
        )}

        <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider ml-1 mt-2">{t('profile.this_month')}</h3>
        <div className="grid grid-cols-2 gap-4">
          <Card className="flex flex-col items-center justify-center py-6 border-0 shadow-md shadow-slate-200/50 hover:scale-[1.02] transition-transform">
            <div className="w-12 h-12 bg-sky-50 rounded-full flex items-center justify-center mb-3">
              <CalendarDays className="w-6 h-6 text-[#3BB8EB]" />
            </div>
            <p className="text-3xl font-extrabold text-slate-900">{lessonsLoading || lessonsError ? '—' : lessons.length}</p>
            <p className="text-xs font-medium text-slate-500 mt-1 uppercase tracking-wide">{t('profile.lessons_taught')}</p>
          </Card>
          
          <Card className="flex flex-col items-center justify-center py-6 border-0 shadow-md shadow-slate-200/50 hover:scale-[1.02] transition-transform bg-gradient-to-b from-white to-emerald-50/30">
            <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center mb-3">
              <Wallet className="w-6 h-6 text-emerald-600" />
            </div>
            <p className="text-xl sm:text-2xl font-extrabold text-emerald-600">
              {lessonsLoading || lessonsError ? '—' : formatVND(monthSalary)}
            </p>
            <p className="text-xs font-medium text-slate-500 mt-1 uppercase tracking-wide">{t('profile.income')}</p>
          </Card>
        </div>

        {/* Lựa chọn Quốc gia & Múi giờ */}
        <Card className="p-5 border-0 shadow-md shadow-slate-200/50">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-4">
            <Globe className="w-4 h-4 text-[#3BB8EB]" />
            {L('Quốc gia & Múi giờ (Country & Timezone)', 'Country & Timezone')}
          </h3>
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-500 uppercase">{L('Chọn quốc gia của bạn / Select your country', 'Select your country')}</label>
            <select
              value={normalizeTeacherCountryCode(teacher.country || 'VN')}
              onChange={handleTimezoneChange}
              disabled={updatingTimezone}
              className="w-full rounded-xl bg-slate-50 border border-slate-200 text-slate-900 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 min-h-[44px]"
            >
              <optgroup label="Native English Teachers">
                {TEACHER_COUNTRY_SELECT_OPTIONS.filter((option) => option.group === 'native').map((option) => (
                  <option key={option.code} value={option.code}>{option.nameEn} ({option.timezoneLabel})</option>
                ))}
              </optgroup>
              <optgroup label="Non-native English Teachers">
                {TEACHER_COUNTRY_SELECT_OPTIONS.filter((option) => option.group === 'non_native').map((option) => (
                  <option key={option.code} value={option.code}>{option.nameEn} ({option.timezoneLabel})</option>
                ))}
              </optgroup>
              <optgroup label="Other countries">
                {TEACHER_COUNTRY_SELECT_OPTIONS.filter((option) => option.group === 'legacy').map((option) => (
                  <option key={option.code} value={option.code}>{option.nameVi} ({option.timezoneLabel})</option>
                ))}
              </optgroup>
            </select>
            <p className="text-[11px] text-slate-400 leading-normal">
              * Hệ thống sẽ tự động đồng bộ hóa toàn bộ lịch trống (OPEN) và lịch học trên thời khóa biểu theo đúng múi giờ quốc gia bạn chọn.
            </p>
          </div>
        </Card>

        {/* Link YouTube */}
        <Card className="p-5 border-0 shadow-md shadow-slate-200/50">
          <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5 mb-4">
            <Play className="w-4 h-4 text-red-500 fill-red-500" />
            {L('Link giới thiệu Youtube (YouTube Link)', 'YouTube introduction link')}
          </h3>
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 uppercase mb-1">YouTube Video URL</label>
              <input
                type="text"
                value={youtubeLink}
                onChange={e => setYoutubeLink(e.target.value)}
                placeholder={L('Ví dụ: https://www.youtube.com/watch?v=...', 'e.g. https://www.youtube.com/watch?v=...')}
                className="w-full rounded-xl bg-slate-50 border border-slate-200 text-slate-900 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500 min-h-[44px]"
              />
            </div>
            <Button
              type="button"
              loading={savingYoutube}
              onClick={handleSaveYoutube}
              className="w-full rounded-xl bg-[#2196F3] hover:bg-[#1976D2] text-white font-bold py-2.5 shadow-md shadow-sky-200/50"
            >
              {L('Lưu link Youtube', 'Save YouTube link')}
            </Button>
          </div>
        </Card>

        {/* Bằng cấp & Chứng chỉ */}
        <Card className="p-5 border-0 shadow-md shadow-slate-200/50">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
              <GraduationCap className="w-4 h-4 text-indigo-600" />
              {L('Bằng cấp & Chứng chỉ (Certificates)', 'Degrees & Certificates')}
            </h3>
            <span className="text-xs text-slate-500 font-medium">{L('Tổng số:', 'Total:')} {certificates.length}</span>
          </div>

          <div className={`mb-4 rounded-xl border p-3 ${certificateCompliance.isCertificateComplete ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
            <p className="text-xs font-extrabold text-slate-800">
              {lang === 'vi' ? 'Hai ảnh chứng chỉ bắt buộc' : 'Two required certificate images'}
            </p>
            <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className={`rounded-lg bg-white px-3 py-2 text-xs font-bold ring-1 ${certificateCompliance.hasForeignLanguageImage ? 'text-emerald-700 ring-emerald-200' : 'text-rose-700 ring-rose-200'}`}>
                {lang === 'vi' ? 'Năng lực chuyên môn' : 'Professional competency'}: {certificateCompliance.hasForeignLanguageImage ? (lang === 'vi' ? 'Đã có ảnh' : 'Image uploaded') : (lang === 'vi' ? 'Chưa có ảnh' : 'Image missing')}
              </div>
              <div className={`rounded-lg bg-white px-3 py-2 text-xs font-bold ring-1 ${certificateCompliance.hasPedagogicalImage ? 'text-emerald-700 ring-emerald-200' : 'text-rose-700 ring-rose-200'}`}>
                {lang === 'vi' ? 'Sư phạm' : 'Pedagogical'}: {certificateCompliance.hasPedagogicalImage ? (lang === 'vi' ? 'Đã có ảnh' : 'Image uploaded') : (lang === 'vi' ? 'Chưa có ảnh' : 'Image missing')}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            {certificates.map((cert, index) => (
              <div key={index} className="p-4 rounded-xl border border-slate-100 bg-slate-50/50 space-y-3 relative">
                <button
                  type="button"
                  onClick={() => setCertificates(prev => prev.filter((_, idx) => idx !== index))}
                  className="absolute top-3 right-3 text-slate-400 hover:text-rose-500 transition-colors"
                  title={t('profile.delete_cert')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">{t('profile.cert_category')}</label>
                    <select
                      value={cert.category}
                      onChange={e => setCertificates(prev => prev.map((c, i) => i === index ? { ...c, category: e.target.value as TeacherCertificate['category'] } : c))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 font-medium text-slate-700"
                    >
                      <option value="foreign_language">{t('profile.cert_lang')}</option>
                      <option value="pedagogical">{t('profile.cert_pedagogical')}</option>
                      <option value="other">{t('profile.cert_other')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">{t('profile.cert_status')}</label>
                    <span className={`inline-block mt-1.5 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                      cert.status === 'approved' ? 'bg-emerald-50 text-emerald-700' :
                      cert.status === 'rejected' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700'
                    }`}>
                      {cert.status === 'approved' ? t('profile.approved') : cert.status === 'rejected' ? t('profile.rejected') : t('profile.pending')}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">{t('profile.cert_title')}</label>
                    <input
                      type="text"
                      placeholder="VD: IELTS Academic"
                      value={cert.title}
                      onChange={e => setCertificates(prev => prev.map((c, i) => i === index ? { ...c, title: e.target.value } : c))}
                      className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">{t('profile.cert_score')}</label>
                    <input
                      type="text"
                      placeholder={L('VD: 8.0 / Giỏi', 'e.g. 8.0 / Distinction')}
                      value={cert.score}
                      onChange={e => setCertificates(prev => prev.map((c, i) => i === index ? { ...c, score: e.target.value } : c))}
                      className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 pt-2">
                  {cert.fileURL ? (
                    <div className="flex items-center gap-3">
                      <a
                        href={cert.fileURL}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(event) => {
                          event.preventDefault()
                          setCertImageView(cert.fileURL || null)
                        }}
                        className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:text-indigo-800 font-bold hover:underline"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        {t('profile.view_image')}
                      </a>
                      <button
                        type="button"
                        onClick={() => setCertificates(prev => prev.map((c, i) => i === index ? { ...c, fileURL: '' } : c))}
                        className="text-xs text-rose-500 hover:text-rose-600 font-bold hover:underline"
                      >
                        {t('profile.delete_image')}
                      </button>
                    </div>
                  ) : (
                    <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-all ${certUploadingIndex === index ? 'bg-slate-100 text-slate-400' : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-650'}`}>
                      {certUploadingIndex === index
                        ? <span className="w-3.5 h-3.5 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                        : <Upload className="w-3.5 h-3.5" />}
                      {certUploadingIndex === index ? (lang === 'vi' ? 'Đang tải...' : 'Uploading...') : t('profile.upload_image')}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={certUploadingIndex !== null}
                        onChange={e => {
                          const file = e.target.files?.[0]
                          if (file) handleCertUpload(index, file, e.currentTarget)
                        }}
                      />
                    </label>
                  )}
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => setCertificates(prev => [...prev, { category: 'foreign_language', title: '', score: '', fileURL: '', status: 'pending' }])}
              className="w-full py-2 border-2 border-dashed border-indigo-200 hover:border-indigo-400 rounded-xl text-xs font-bold text-indigo-650 hover:text-indigo-800 transition-colors"
            >
              {L('+ Thêm bằng cấp/chứng chỉ', '+ Add a degree/certificate')}
            </button>

            <Button
              type="button"
              loading={savingCerts}
              onClick={handleSaveCerts}
              className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 shadow-md shadow-indigo-200/50"
            >
              {L('Lưu danh sách bằng cấp', 'Save degrees & certificates')}
            </Button>
          </div>
        </Card>

        <div className="mt-8 bg-sky-50 border border-sky-100 rounded-2xl p-5 flex items-start gap-4">
          <div className="w-10 h-10 bg-sky-100 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5">
            <HeadphonesIcon className="w-5 h-5 text-[#3BB8EB]" />
          </div>
          <div>
            <p className="text-sm font-bold text-sky-900">{t('profile.need_help')}</p>
            <p className="text-sm text-sky-700/80 mt-1 leading-relaxed">{t('profile.contact_admin')}</p>
          </div>
        </div>
        </fieldset>
      </div>
      {certImageView && <ImageLightbox src={certImageView} onClose={() => setCertImageView(null)} alt={L('Ảnh chứng chỉ', 'Certificate image')} />}
    </div>
  )
}
