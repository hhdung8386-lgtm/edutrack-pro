import { Link } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import { INFINITY_BRAND_NAME, isInfinityHost } from '@/lib/hostBrand'

export function Logo({ className = '', clickable = true }: { className?: string; clickable?: boolean }) {
  const hasSizeClass = /\b(?:h-|w-|max-h-|max-w-)/.test(className)
  const defaultClasses = hasSizeClass ? '' : 'h-10 w-auto max-w-[170px]'
  const { user, role, accessScope } = useAuthStore()

  const getHomePath = () => {
    if (!user) return '/'
    if (accessScope === 'booking_only') return '/admin/booking-schedules'
    if (role === 'admin' || role === 'student_manager') return '/admin/students/fixed'
    if (role === 'teacher_manager') return '/admin/teachers/online'
    if (role === 'teacher') return '/teacher/ranking'
    if (role === 'guest') return '/waiting'
    return '/parent'
  }

  const imgEl = isInfinityHost() ? (
    // Dưới tên miền Infinity Education: logo chữ, không dùng ảnh logo 123English.
    <InfinityWordmark className={className} />
  ) : (
    <img
      src="/brand-logo.webp"
      alt="123English"
      width={720}
      height={182}
      className={`block shrink-0 object-contain ${defaultClasses} ${className}`}
      decoding="async"
    />
  )

  if (clickable) {
    return <Link to={getHomePath()}>{imgEl}</Link>
  }

  return imgEl
}

function InfinityWordmark({ className }: { className: string }) {
  const maxWidth = Number(/max-w-\[(\d+)px\]/.exec(className)?.[1] || 0)
  const extra = className.replace(/(?:^|\s)(?:h|max-h|w|max-w|min-\[\d+px\]:max-w)-\S+/g, ' ')
  if (maxWidth > 0 && maxWidth <= 60) {
    return (
      <span aria-label={INFINITY_BRAND_NAME} className={`inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white ${extra}`}>
        IE
      </span>
    )
  }
  return (
    <span aria-label={INFINITY_BRAND_NAME} className={`inline-flex shrink-0 select-none flex-col leading-none ${extra}`}>
      <span className="text-[17px] font-black uppercase tracking-tight text-blue-600">Infinity</span>
      <span className="mt-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.22em] text-slate-900">Education</span>
    </span>
  )
}
