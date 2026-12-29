import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom'
import { Suspense, useEffect, useState } from 'react'
import { missingTeacherFields, REQUIRED_TEACHER_FIELDS } from '@/lib/teacherProfile'
import { PenLine, History, User, LogOut, FileText, Globe, CalendarClock, ClipboardCheck, CalendarRange, CircleAlert, ArrowRight, CheckCircle2, Megaphone, Copy, X, ExternalLink, LockKeyhole, Target, Trophy, PanelLeftClose, PanelLeft, LayoutGrid, Phone, PhoneCall } from 'lucide-react'
import { doc, collection, query, where, onSnapshot, Timestamp } from 'firebase/firestore'
import { BookingRequest } from '@/types'
import { signOut } from '@/lib/auth'
import { db } from '@/lib/firebase'
import { useAuthStore } from '@/stores/authStore'
import { useLanguageStore } from '@/stores/languageStore'
import { toast } from '@/stores/toastStore'
import { Logo } from '@/components/shared/Logo'
import { Teacher } from '@/types'
import { resolveTeacherTimezoneOffset } from '@/lib/teacherCountries'
import { NotificationDrawer } from '../shared/NotificationDrawer'
import { WaveDivider } from '@/components/shared/WaveDivider'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { useTeacherAttendanceAccess } from '@/hooks/useTeacherAttendanceFeature'
import { LoadingSpinner } from '@/components/shared/LoadingSpinner'
import { selectTeacherMobilePrimaryItems } from '@/components/layout/teacherNavigation'
import { FreeTalkContext } from '@/features/freetalk/FreeTalkContext'
import { ActiveCallBar, IncomingCallDialog } from '@/features/freetalk/FreeTalkCallLayer'
import { FreeTalkToggle } from '@/features/freetalk/FreeTalkToggle'
import { VideoServiceNotice } from '@/features/freetalk/VideoServiceNotice'
import { saveFreeTalkPresence } from '@/features/freetalk/freeTalkApi'
import { useFreeTalk } from '@/features/freetalk/useFreeTalk'

type TeacherNavItem = {
  to: string
  icon: typeof PenLine
  labelKey: string
  shortLabel: { vi: string; en: string }
  badge?: number
  locked?: boolean
}

type TeacherNavGroup = {
  title: { vi: string; en: string }
  items: TeacherNavItem[]
  /** Nhóm FreeTalk có thêm công tắc online/offline phía trên các mục. */
  withFreeTalkToggle?: boolean
}

export function TeacherLayout() {
  const { user, teacherId } = useAuthStore()
  const { lang, setLang, t } = useLanguageStore()
  const navigate = useNavigate()
  const location = useLocation()
  const [profileReminder, setProfileReminder] = useState<{ missingPhoto: boolean } | null>(null)
  // null = chưa biết (đang tải) — chỉ chặn khi chắc chắn hồ sơ thiếu
  const [profileMissingCount, setProfileMissingCount] = useState<number | null>(null)
  const [profileMissingFields, setProfileMissingFields] = useState<(keyof Teacher)[]>([])
  const [showProfileCompletionModal, setShowProfileCompletionModal] = useState(false)
  const [pendingBookingCount, setPendingBookingCount] = useState(0)
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.localStorage.getItem('teacher_sidebar_collapsed') === 'true'
  })
  // Lưu đường dẫn lúc mở menu "Thêm": chuyển sang trang khác thì menu tự đóng.
  const [mobileMenuPath, setMobileMenuPath] = useState<string | null>(null)
  const isMobileMenuOpen = mobileMenuPath === location.pathname
  const setIsMobileMenuOpen = (open: boolean) => setMobileMenuPath(open ? location.pathname : null)
  const { enabled: teacherAttendanceEnabled, loading: loadingAttendanceFeature } = useTeacherAttendanceAccess(teacherId)
  const freeTalk = useFreeTalk(teacherId)
  
  // Real-time clock and timezone states
  const [timezoneOffset, setTimezoneOffset] = useState<number>(7)
  const [currentTime, setCurrentTime] = useState<Date>(new Date())

  const navGroups: TeacherNavGroup[] = [
    {
      title: { vi: 'FreeTalk', en: 'FreeTalk' },
      withFreeTalkToggle: true,
      items: [
        { to: '/teacher/freetalk', icon: Phone, labelKey: 'nav.freetalk', shortLabel: { vi: 'FreeTalk', en: 'FreeTalk' } },
        { to: '/teacher/freetalk-history', icon: PhoneCall, labelKey: 'nav.freetalk_history', shortLabel: { vi: 'Cuộc gọi', en: 'Calls' } },
      ],
    },
    {
      title: { vi: 'Xếp hạng gia sư', en: 'Teacher ranking' },
      items: [
        { to: '/teacher/ranking', icon: Trophy, labelKey: 'nav.ranking', shortLabel: { vi: 'Hạng', en: 'Rank' } },
      ],
    },
    {
      title: { vi: 'Lịch dạy', en: 'Teaching schedule' },
      items: [
        { to: '/teacher/schedules', icon: CalendarClock, labelKey: 'nav.schedules', shortLabel: { vi: 'Lịch', en: 'Schedule' } },
        { to: '/teacher/availability', icon: CalendarRange, labelKey: 'nav.availability', shortLabel: { vi: 'Lịch rảnh', en: 'Availability' } },
      ],
    },
    {
      title: { vi: 'Lớp học', en: 'Classes' },
      items: [
        { to: '/teacher/booking-requests', icon: CircleAlert, labelKey: 'nav.booking_requests', shortLabel: { vi: 'Nhận', en: 'Requests' }, badge: pendingBookingCount },
        { to: '/teacher/class-hunting', icon: Target, labelKey: 'nav.class_hunting', shortLabel: { vi: 'Săn', en: 'Hunt' } },
        { to: '/teacher/evaluations', icon: ClipboardCheck, labelKey: 'nav.evaluations', shortLabel: { vi: 'Đánh giá', en: 'Review' } },
        { to: '/teacher/history', icon: History, labelKey: 'nav.history', shortLabel: { vi: 'Lịch sử buổi dạy', en: 'Lesson history' } },
      ],
    },
    {
      title: { vi: 'Điểm danh', en: 'Attendance' },
      items: [
        {
          to: '/teacher/attendance',
          icon: !loadingAttendanceFeature && !teacherAttendanceEnabled ? LockKeyhole : PenLine,
          labelKey: 'nav.makeup_attendance',
          shortLabel: { vi: 'Điểm danh', en: 'Attendance' },
          locked: !loadingAttendanceFeature && !teacherAttendanceEnabled,
        },
      ],
    },
    {
      title: { vi: 'Tài khoản', en: 'Account' },
      items: [
        { to: '/teacher/profile', icon: User, labelKey: 'nav.profile', shortLabel: { vi: 'Hồ sơ', en: 'Profile' } },
        { to: '/teacher/contract', icon: FileText, labelKey: 'nav.contract', shortLabel: { vi: 'Hợp đồng', en: 'Contract' } },
      ],
    },
  ]
  const navItems = navGroups.flatMap((group) => group.items)
  const mobileNavItems = selectTeacherMobilePrimaryItems(navItems)

  const handleSignOut = async () => {
    if (teacherId) {
      sessionStorage.removeItem(`teacher-profile-completion-notice:${teacherId}`)
    }
    if (freeTalk.presence.source === 'desk' && freeTalk.presence.state === 'online') {
      // Đăng xuất thì không nhận cuộc gọi nữa; mạng chậm cũng không giữ gia sư lại quá 1,5 giây.
      await Promise.race([
        saveFreeTalkPresence('offline').catch(() => undefined),
        new Promise((resolve) => window.setTimeout(resolve, 1_500)),
      ])
    }
    await signOut()
    toast.success(t('nav.signed_out'))
    navigate('/login')
  }

  const toggleLang = () => setLang(lang === 'vi' ? 'en' : 'vi')

  useEffect(() => {
    window.localStorage.setItem('teacher_sidebar_collapsed', String(isSidebarCollapsed))
  }, [isSidebarCollapsed])
  // Clock tick interval
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date())
    }, 1000)
    return () => clearInterval(timer)
  }, [])

  const formatTime = () => {
    const utcMs = currentTime.getTime() + currentTime.getTimezoneOffset() * 60 * 1000
    const targetMs = utcMs + timezoneOffset * 60 * 60 * 1000
    const d = new Date(targetMs)
    
    const yyyy = d.getFullYear()
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const dd = String(d.getDate()).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const min = String(d.getMinutes()).padStart(2, '0')
    const ss = String(d.getSeconds()).padStart(2, '0')
    
    const sign = timezoneOffset >= 0 ? '+' : '-'
    const absOffset = Math.abs(timezoneOffset)
    const offsetHours = String(Math.floor(absOffset)).padStart(2, '0')
    const offsetMins = String(Math.round((absOffset % 1) * 60)).padStart(2, '0')
    
    return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} (UTC${sign}${offsetHours}:${offsetMins})`
  }

  // Sync profile reminder and timezone offset in real time
  useEffect(() => {
    if (!teacherId) {
      setProfileReminder(null)
      setProfileMissingFields([])
      setProfileMissingCount(null)
      setShowProfileCompletionModal(false)
      setTimezoneOffset(7)
      return
    }

    const unsub = onSnapshot(doc(db, 'teachers', teacherId), (snap) => {
      if (snap.exists()) {
        const teacherData = snap.data()
        const offset = resolveTeacherTimezoneOffset(teacherData as Teacher)
        setTimezoneOffset(offset)
        const missingPhoto = !teacherData.photoURL
        const missingFields = missingTeacherFields(teacherData as Teacher)
        setProfileReminder(missingPhoto ? { missingPhoto } : null)
        setProfileMissingFields(missingFields)
        setProfileMissingCount(missingFields.length)

        const reminderKey = `teacher-profile-completion-notice:${teacherId}`
        if (missingFields.length === 0) {
          sessionStorage.removeItem(reminderKey)
          setShowProfileCompletionModal(false)
        } else if (
          !location.pathname.startsWith('/teacher/contract') &&
          sessionStorage.getItem(reminderKey) !== 'dismissed'
        ) {
          setShowProfileCompletionModal(true)
        }
      } else {
        // Không giữ toàn bộ khu vực gia sư ở spinner vô hạn nếu hồ sơ bị thiếu.
        setProfileMissingCount(0)
      }
    }, (error) => {
      console.error('Error checking teacher profile completion:', error)
      // ProtectedRoute vẫn chịu trách nhiệm quyền truy cập; đây chỉ là lớp nhắc
      // hoàn thiện hồ sơ nên lỗi mạng không được làm trắng/nháy toàn bộ trang.
      setProfileMissingCount(0)
    })

    return unsub
  }, [teacherId, location.pathname])

  const dismissProfileCompletionModal = () => {
    if (teacherId) {
      sessionStorage.setItem(`teacher-profile-completion-notice:${teacherId}`, 'dismissed')
    }
    setShowProfileCompletionModal(false)
  }

  const openProfileFromReminder = () => {
    dismissProfileCompletionModal()
    navigate('/teacher/profile?setupRequired=true')
  }

  // Hồ sơ chưa hoàn thiện -> khóa mọi trang, đưa về Hồ sơ để điền đủ (trừ trang Hợp đồng)
  useEffect(() => {
    if (profileMissingCount === null || profileMissingCount === 0) return
    const path = location.pathname
    if (path.startsWith('/teacher/profile') || path.startsWith('/teacher/contract')) return
    navigate('/teacher/profile?setupRequired=true', { replace: true })
  }, [profileMissingCount, location.pathname, navigate])

  // Real-time booking schedules notification listener
  useEffect(() => {
    if (!teacherId) {
      setPendingBookingCount(0)
      return
    }

    // Request notification permission
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission()
    }

    // Record session start time to avoid notification alerts for old historic bookings
    const sessionStart = Timestamp.now()

    const q = query(
      collection(db, 'bookingRequests'),
      where('teacherId', '==', teacherId),
      where('status', '==', 'pending')
    )

    const unsub = onSnapshot(q, (snap) => {
      setPendingBookingCount(snap.docs.filter((item) => (item.data().teacherResponse || 'pending') === 'pending').length)
      snap.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const booking = { id: change.doc.id, ...change.doc.data() } as BookingRequest
          if (booking.createdAt && booking.createdAt.seconds > sessionStart.seconds) {
            // Trigger browser native notification
            if ('Notification' in window && Notification.permission === 'granted') {
              const isEn = useLanguageStore.getState().lang === 'en'
              new Notification(isEn ? 'New booking awaiting confirmation' : 'Lịch mới chờ xác nhận', {
                body: isEn
                  ? `${booking.studentName} booked ${booking.requestedStart} on ${booking.requestedDate} (Vietnam time). Please confirm within 3 hours.`
                  : `${booking.studentName} đặt lịch lúc ${booking.requestedStart} ngày ${booking.requestedDate}. Vui lòng xác nhận trong 3 giờ.`,
                icon: '/favicon.ico'
              })
            }
            // Trigger in-app toast
            toast.warning(useLanguageStore.getState().lang === 'en'
              ? `Booking awaiting confirmation: ${booking.studentName} – ${booking.requestedStart} on ${booking.requestedDate} (Vietnam time)`
              : `Lịch chờ xác nhận: ${booking.studentName} - ${booking.requestedStart} ngày ${booking.requestedDate}`)
          }
        }
      })
    }, (error) => {
      console.error('Error listening for new teacher bookings:', error)
    })

    return unsub
  }, [teacherId])

  const profileRouteAllowed = profileMissingCount === 0
    || location.pathname.startsWith('/teacher/profile')
    || location.pathname.startsWith('/teacher/contract')

  return (
    <FreeTalkContext.Provider value={freeTalk}>
    <div className="min-h-screen bg-white">
      {/* Desktop sidebar */}
      <aside className={`hidden lg:flex fixed inset-y-0 left-0 z-30 flex-col border-r border-brand-900/15 bg-gradient-to-b from-brand-300 via-brand-400 to-brand-500 shadow-[6px_0_18px_-12px_rgba(180,120,0,0.55)] transition-[width] duration-200 ${isSidebarCollapsed ? 'w-20' : 'w-64'}`}>
        <div className="flex min-h-0 flex-1 flex-col">
          <div className={`border-b border-brand-900/15 px-3 py-4 ${isSidebarCollapsed ? 'flex flex-col items-center' : ''}`}>
            <div className={`flex items-center gap-2.5 ${isSidebarCollapsed ? 'justify-center' : ''}`}>
              <Logo className={`h-9 w-auto ${isSidebarCollapsed ? 'max-w-[38px]' : 'max-w-[130px]'}`} />
              {!isSidebarCollapsed && <span className="border-l border-brand-900/20 pl-2.5 text-[11px] font-black uppercase tracking-wider text-brand-900 whitespace-nowrap">{t('nav.teacher')}</span>}
            </div>
            {!isSidebarCollapsed && (
              <span
                className="mt-3 inline-flex items-center whitespace-nowrap rounded-lg border border-white/70 bg-white/60 px-2 py-1 text-[11px] font-mono font-bold tabular-nums text-brand-900/80"
                title={`${lang === 'vi' ? 'Giờ địa phương của bạn' : 'Your local time'}: ${formatTime()}`}
              >
                {formatTime().replace(/^\d{4}-\d{2}-\d{2} /, '').replace('(UTC', '· UTC').replace(')', '')}
              </span>
            )}
            <button
              type="button"
              onClick={() => setIsSidebarCollapsed((current) => !current)}
              className={`mt-3 inline-flex items-center justify-center rounded-lg bg-white/60 p-2 text-brand-900/75 transition hover:bg-white hover:text-brand-900 ${isSidebarCollapsed ? '' : 'w-full gap-2'}`}
              title={isSidebarCollapsed ? (lang === 'vi' ? 'Mở rộng menu' : 'Expand menu') : (lang === 'vi' ? 'Thu gọn menu' : 'Collapse menu')}
              aria-label={isSidebarCollapsed ? (lang === 'vi' ? 'Mở rộng menu' : 'Expand menu') : (lang === 'vi' ? 'Thu gọn menu' : 'Collapse menu')}
            >
              {isSidebarCollapsed ? <PanelLeft className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              {!isSidebarCollapsed && <span className="text-[11px] font-bold">{lang === 'vi' ? 'Thu gọn menu' : 'Collapse menu'}</span>}
            </button>
          </div>

          <nav className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-4">
            {navGroups.map((group) => (
              <section key={group.title.vi} className={group.withFreeTalkToggle ? 'border-b border-brand-900/15 pb-3' : undefined}>
                {!isSidebarCollapsed && <p className="mb-1 px-2 text-[10px] font-black uppercase tracking-[0.16em] text-brand-900/50">{group.title[lang]}</p>}
                {group.withFreeTalkToggle && <div className="mb-1.5"><FreeTalkToggle collapsed={isSidebarCollapsed} /></div>}
                <div className="space-y-1">
                  {group.items.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      title={isSidebarCollapsed ? t(item.labelKey) : undefined}
                      className={({ isActive }) =>
                        `flex w-full items-center rounded-xl py-2.5 text-[13px] font-bold transition-all duration-200 ${isSidebarCollapsed ? 'justify-center px-2' : 'gap-3 px-3'}
                        ${isActive ? 'bg-white text-brand-800 shadow-sm' : 'text-brand-900/70 hover:bg-white/40 hover:text-brand-900'}`
                      }
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      {/* Wrap instead of truncating: some labels are long ("Yêu cầu lớp từ học viên"). */}
                      {!isSidebarCollapsed && <span className="min-w-0 flex-1 break-words leading-snug">{t(item.labelKey)}</span>}
                      {!isSidebarCollapsed && item.locked && (
                        <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-800">
                          {lang === 'vi' ? 'Khóa' : 'Locked'}
                        </span>
                      )}
                      {!isSidebarCollapsed && !!item.badge && <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-black text-white">{item.badge}</span>}
                      {isSidebarCollapsed && !!item.badge && <span className="absolute ml-5 mt-[-18px] inline-flex min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white">{item.badge}</span>}
                    </NavLink>
                  ))}
                </div>
              </section>
            ))}
          </nav>

          <div className={`border-t border-brand-900/15 px-3 py-3 ${isSidebarCollapsed ? 'space-y-2' : ''}`}>
            <div className={`mb-2 flex items-center rounded-xl bg-white/35 px-2 py-1.5 ${isSidebarCollapsed ? 'justify-center' : 'justify-between'}`}>
              <NotificationDrawer targetType="teachers" targetId={teacherId || ''} />
              {!isSidebarCollapsed && <button
                onClick={toggleLang}
                className="flex items-center gap-1.5 rounded-lg bg-white/70 px-2.5 py-1.5 text-xs font-black text-brand-800 transition-all hover:bg-white"
                title={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
              >
                <Globe className="h-3.5 w-3.5" />
                {lang === 'vi' ? 'EN' : 'VI'}
              </button>}
            </div>
            <div className={`flex items-center gap-2 ${isSidebarCollapsed ? 'justify-center' : ''}`}>
              {!isSidebarCollapsed && <span className="min-w-0 flex-1 truncate text-[11px] text-brand-900/70" title={user?.email || ''}>{user?.email}</span>}
              <button onClick={handleSignOut} className="shrink-0 p-2 text-brand-900/70 transition-colors hover:text-rose-600" title={t('nav.signout')}>
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Mobile header */}
      <header className="lg:hidden fixed top-0 left-0 right-0 z-40">
        <div className="flex h-14 items-center gap-2 bg-gradient-to-b from-brand-300 via-brand-400 to-brand-500 px-4 shadow-[0_6px_18px_-12px_rgba(180,120,0,0.55)]">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Logo className="h-8 w-auto max-w-[104px] min-[400px]:max-w-[120px]" />
          {/* Điện thoại: chỉ hiện giờ (HH:mm:ss) cho đủ chỗ; màn rộng hơn hiện đầy đủ ngày + múi giờ. */}
          <span className="hidden min-[340px]:inline-block text-[10px] font-mono font-bold text-brand-900/80 bg-white/60 px-1.5 py-0.5 rounded border border-white/70 truncate" title={formatTime()}>
            <span className="sm:hidden">{formatTime().slice(11, 19)}</span>
            <span className="hidden sm:inline">{formatTime()}</span>
          </span>
        </div>
        {/* Notifications bell drawer */}
        <NotificationDrawer targetType="teachers" targetId={teacherId || ''} />

        <button
          onClick={toggleLang}
          className="flex h-9 items-center gap-1 px-2.5 text-[11px] font-black rounded-lg bg-white/70 hover:bg-white active:bg-white text-brand-800 transition-all shrink-0"
          aria-label={lang === 'vi' ? 'Switch to English' : 'Chuyển sang Tiếng Việt'}
        >
          <Globe className="w-3 h-3" />
          {lang === 'vi' ? 'EN' : 'VI'}
        </button>

        {/* Nút đăng xuất trên mobile — trước đây chỉ desktop mới có */}
        <button
          onClick={handleSignOut}
          className="flex h-10 w-10 items-center justify-center rounded-lg text-brand-900/70 hover:text-rose-600 active:text-rose-700 active:bg-white/40 transition-colors shrink-0"
          title={t('nav.signout')}
          aria-label={t('nav.signout')}
        >
          <LogOut className="w-4 h-4" />
        </button>
        </div>
        <WaveDivider height={28} />
      </header>

      {/* Chừa chỗ cho header cố định: mobile 56+14, desktop 64+16 */}
      <main className={`min-h-screen transition-[padding] duration-200 ${isSidebarCollapsed ? 'lg:pl-20' : 'lg:pl-64'}`}>
        <div className="pt-[84px] pb-20 px-4 py-6 sm:px-6 lg:pb-6 lg:pt-6">
          {/* Class Hunting shows its own feature announcement in this spot. */}
          {location.pathname !== '/teacher/class-hunting' && <ZaloUrgentNotice lang={lang} />}
          <VideoServiceNotice />
          <ActiveCallBar />
          {profileMissingCount !== null && profileMissingCount > 0 && (
            <div className="mx-auto mb-4 max-w-4xl rounded-2xl border-2 border-rose-300 bg-rose-50 px-4 py-3 text-rose-950 shadow-sm">
              <p className="text-sm font-bold">
                {lang === 'vi'
                  ? `Hồ sơ của bạn còn thiếu ${profileMissingCount} mục bắt buộc`
                  : `Your profile is missing ${profileMissingCount} required fields`}
              </p>
              <p className="mt-1 text-xs leading-5 text-rose-700">
                {lang === 'vi'
                  ? 'Vui lòng hoàn thiện đầy đủ hồ sơ (kể cả ảnh đại diện) trước khi sử dụng các chức năng khác. Các ô còn thiếu được đánh dấu màu đỏ.'
                  : 'Please complete your full profile (including profile photo) before using other features. Missing fields are highlighted in red.'}
              </p>
            </div>
          )}
          {profileReminder && profileMissingCount === 0 && (
            <div className="mx-auto mb-4 max-w-4xl rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-950 shadow-sm">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-sm font-bold">{lang === 'vi' ? 'Cập nhật hồ sơ để được ưu tiên hiển thị' : 'Update your profile to be shown first'}</p>
                  <p className="mt-1 text-xs leading-5 text-amber-800">
                    {lang === 'vi'
                      ? 'Trang Đội ngũ gia sư mới sẽ ưu tiên hồ sơ có ảnh rõ ràng. Lịch rảnh hiện do Admin quản lý để đảm bảo xếp lịch thống nhất.'
                      : 'The tutor team page shows profiles with a clear photo first. Availability is currently managed by the Admin to keep scheduling consistent.'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  {profileReminder.missingPhoto && (
                    <button
                      type="button"
                      onClick={() => navigate('/teacher/profile')}
                      className="rounded-xl bg-white px-3 py-2 text-xs font-bold text-amber-900 ring-1 ring-amber-200 transition hover:bg-amber-100"
                    >
                      {lang === 'vi' ? 'Cập nhật ảnh' : 'Update photo'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          {teacherId && profileMissingCount === null ? (
            <LoadingSpinner />
          ) : profileRouteAllowed ? (
            <Suspense fallback={<LoadingSpinner />}>
              <Outlet />
            </Suspense>
          ) : (
            <LoadingSpinner />
          )}
        </div>
      </main>

      {/* Menu "Thêm" trên mobile: đủ mọi mục như sidebar desktop (Lịch rảnh, Đánh giá, Lịch sử, Hợp đồng...) */}
      {isMobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label={lang === 'vi' ? 'Tất cả chức năng' : 'All features'}>
          <button
            type="button"
            className="absolute inset-0 h-full w-full bg-slate-900/40"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-label={lang === 'vi' ? 'Đóng menu' : 'Close menu'}
          />
          <div className="absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl bg-white px-4 pt-3 shadow-2xl pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" aria-hidden="true" />
            <div className="mb-3 flex items-center justify-between">
              <p className="text-base font-black text-slate-900">{lang === 'vi' ? 'Tất cả chức năng' : 'All features'}</p>
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label={lang === 'vi' ? 'Đóng menu' : 'Close menu'}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4">
              {navGroups.map((group) => (
                <section key={group.title.vi}>
                  <p className="mb-1.5 px-1 text-[10px] font-black uppercase tracking-[0.16em] text-slate-400">{group.title[lang === 'vi' ? 'vi' : 'en']}</p>
                  {group.withFreeTalkToggle && <div className="mb-1.5"><FreeTalkToggle /></div>}
                  <div className="grid gap-1.5">
                    {group.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        onClick={() => setIsMobileMenuOpen(false)}
                        className={({ isActive }) =>
                          `flex min-h-12 items-center gap-3 rounded-xl px-3 text-sm font-bold transition ${isActive ? 'bg-brand-100 text-brand-800' : 'bg-slate-50 text-slate-700 active:bg-slate-100'}`
                        }
                      >
                        <item.icon className="h-5 w-5 shrink-0" />
                        <span className="min-w-0 flex-1 break-words leading-snug">{t(item.labelKey)}</span>
                        {item.locked && (
                          <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-amber-800">
                            {lang === 'vi' ? 'Khóa' : 'Locked'}
                          </span>
                        )}
                        {!!item.badge && <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-black text-white">{item.badge}</span>}
                      </NavLink>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom nav — 5 tác vụ chính + menu đầy đủ, giữ vùng chạm và nhãn dễ đọc. */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 z-40 shadow-[0_-2px_10px_rgba(0,0,0,0.05)] pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-flow-col auto-cols-fr h-14">
          {mobileNavItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `min-w-0 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium relative whitespace-nowrap
                ${isActive ? 'text-brand-700' : 'text-slate-400 hover:text-slate-600'}`
              }
            >
              {({ isActive }) => (
                <>
                  <item.icon className={`w-5 h-5 ${isActive ? 'text-brand-600' : ''}`} />
                  {!!item.badge && <span className="absolute right-1 top-1 inline-flex min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white">{item.badge}</span>}
                  {/* Nhãn một dòng để thanh điều hướng ổn định trên màn hình hẹp. */}
                  <span className="max-w-full truncate leading-none tracking-[-0.02em]">{item.shortLabel[lang === 'vi' ? 'vi' : 'en']}</span>
                  {isActive && (
                    <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 bg-brand-500 rounded-full" />
                  )}
                </>
              )}
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={isMobileMenuOpen}
            className={`min-w-0 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium relative whitespace-nowrap ${isMobileMenuOpen ? 'text-brand-700' : 'text-slate-400 hover:text-slate-600'}`}
          >
            <LayoutGrid className={`w-5 h-5 ${isMobileMenuOpen ? 'text-brand-600' : ''}`} />
            <span className="max-w-full truncate leading-none tracking-[-0.02em]">{lang === 'vi' ? 'Thêm' : 'More'}</span>
          </button>
        </div>
      </nav>

      <Modal
        open={showProfileCompletionModal && (profileMissingCount || 0) > 0}
        onClose={dismissProfileCompletionModal}
        title={lang === 'vi' ? 'Yêu cầu trước khi điểm danh' : 'Required before attendance'}
        size="sm"
        footer={(
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={dismissProfileCompletionModal}>
              {lang === 'vi' ? 'Đóng thông báo' : 'Close'}
            </Button>
            <Button
              onClick={openProfileFromReminder}
              className="bg-[#2196F3] hover:bg-[#1976D2] focus:ring-[#2196F3]"
            >
              {lang === 'vi' ? 'Cập nhật hồ sơ ngay' : 'Complete profile now'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        )}
      >
        <div className="space-y-5">
          <div className="flex gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 ring-1 ring-amber-200">
              <CircleAlert className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold tracking-tight text-slate-900 text-balance">
                {lang === 'vi'
                  ? 'Hoàn thiện hồ sơ để mở chức năng điểm danh'
                  : 'Complete your profile to unlock attendance'}
              </h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                {lang === 'vi'
                  ? `Hồ sơ của bạn còn thiếu ${profileMissingCount || 0} mục bắt buộc. Sau khi lưu đủ thông tin, hệ thống sẽ tự động mở Điểm danh và các chức năng khác.`
                  : `Your profile is missing ${profileMissingCount || 0} required fields. Attendance and other features will unlock automatically after you save all required information.`}
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-white px-4 py-3 ring-1 ring-slate-200">
            <p className="text-xs font-semibold text-slate-500">
              {lang === 'vi' ? 'Các mục cần bổ sung' : 'Information to add'}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {REQUIRED_TEACHER_FIELDS
                .filter((field) => profileMissingFields.includes(field.key))
                .slice(0, 4)
                .map((field) => (
                  <span key={field.key} className="rounded-lg bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-100">
                    {lang === 'vi' ? field.label : field.labelEn}
                  </span>
                ))}
              {profileMissingFields.length > 4 && (
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                  +{profileMissingFields.length - 4} {lang === 'vi' ? 'mục khác' : 'more'}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 px-3.5 py-3 text-emerald-800 ring-1 ring-emerald-100">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="text-xs leading-5">
              {lang === 'vi'
                ? 'Không cần liên hệ Admin. Trạng thái được kiểm tra và cập nhật tự động ngay sau khi bạn lưu hồ sơ.'
                : 'No Admin approval is needed. Your access updates automatically after you save the completed profile.'}
            </p>
          </div>
        </div>
      </Modal>
      <IncomingCallDialog />
    </div>
    </FreeTalkContext.Provider>
  )
}

// ─── THÔNG BÁO KHẨN: chuyển liên lạc từ Facebook sang Zalo ───
// Banner hiện trên mọi trang gia sư (mobile + desktop) cho đến khi
// thầy/cô bấm "Đã hiểu" (ghi nhớ theo thiết bị bằng localStorage).
// Riêng trang Class Hunting thay bằng thông báo tính năng Class Hunting.
// Muốn gỡ thông báo: xóa <ZaloUrgentNotice /> ở <main> phía trên.
const ZALO_NOTICE_KEY = 'teacher-notice-zalo-migration-2026-07'
const ZALO_PHONE_DISPLAY = '039.399.8733'
const ZALO_PHONE_RAW = '0393998733'

function ZaloUrgentNotice({ lang }: { lang: string }) {
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(ZALO_NOTICE_KEY) === '1' } catch { return false }
  })
  if (dismissed) return null

  const vi = lang === 'vi'

  const dismiss = () => {
    try { localStorage.setItem(ZALO_NOTICE_KEY, '1') } catch { /* ignore */ }
    setDismissed(true)
  }

  const copyPhone = () => {
    navigator.clipboard.writeText(ZALO_PHONE_RAW)
      .then(() => toast.success(vi ? 'Đã sao chép số Zalo!' : 'Zalo number copied!'))
      .catch(() => toast.error(vi ? 'Không thể sao chép, vui lòng ghi lại số' : 'Copy failed, please note the number'))
  }

  return (
    <div className="mx-auto mb-4 max-w-4xl overflow-hidden rounded-2xl border-2 border-rose-300 bg-gradient-to-r from-rose-50 via-orange-50 to-amber-50 shadow-lg shadow-rose-100/60 animate-fade-in">
      <div className="flex items-start gap-3.5 px-4 py-4 sm:px-5">
        <span className="mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-rose-500 shadow-md shadow-rose-200">
          <Megaphone className="h-5 w-5 text-white" />
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-sm font-black uppercase tracking-wide text-rose-600">
            {vi ? 'Thông báo khẩn' : 'Urgent Notice'}
          </p>
          <p className="mt-1.5 text-[13px] font-semibold leading-relaxed text-slate-800">
            {vi
              ? 'Toàn bộ Quý Thầy/Cô vui lòng kết bạn Zalo Trung tâm theo số:'
              : 'All teachers, please add the Center on Zalo:'}
            {' '}
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-200 bg-white px-2 py-0.5 font-mono text-[13px] font-extrabold text-rose-600 align-middle">
              {ZALO_PHONE_DISPLAY}
              <button
                type="button"
                onClick={copyPhone}
                className="text-slate-400 transition-colors hover:text-rose-500"
                title={vi ? 'Sao chép số' : 'Copy number'}
                aria-label={vi ? 'Sao chép số Zalo' : 'Copy Zalo number'}
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </span>
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            {vi
              ? 'Kể từ hôm nay, Trung tâm sẽ không còn sử dụng Facebook để liên lạc. Mọi thông báo, hỗ trợ và trao đổi sẽ được thực hiện qua Zalo. Xin Quý Thầy/Cô vui lòng kết bạn sớm để không bỏ lỡ các thông tin quan trọng. Xin cảm ơn!'
              : 'Starting today, the Center will no longer use Facebook for communication. All announcements, support and discussions will happen on Zalo. Please add us soon so you do not miss important updates. Thank you!'}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <a
              href={`https://zalo.me/${ZALO_PHONE_RAW}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-[#0068FF] px-3.5 py-2 text-xs font-bold text-white shadow-md shadow-blue-200 transition-all hover:bg-[#0055d4] hover:-translate-y-0.5 active:scale-95"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {vi ? 'Kết bạn Zalo ngay' : 'Add on Zalo now'}
            </a>
            <button
              type="button"
              onClick={dismiss}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-600 transition-all hover:bg-slate-50 active:scale-95"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              {vi ? 'Tôi đã kết bạn / Đã hiểu' : 'Done / Got it'}
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={dismiss}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/70 hover:text-slate-700"
          title={vi ? 'Đóng thông báo' : 'Dismiss'}
          aria-label={vi ? 'Đóng thông báo' : 'Dismiss notice'}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
