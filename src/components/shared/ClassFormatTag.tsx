import { MapPin, MonitorPlay } from 'lucide-react'
import {
  classHuntTeachingFormat,
  type ClassHuntTeacherRequirements,
} from '@/lib/classHuntSchedule'
import { useLang } from '@/stores/languageStore'

/** "Lớp Online" / "Lớp Offline" chip for a CLASS HUNTING offer. Missing = online. */
export function ClassFormatTag({
  requirements,
  className = '',
}: {
  requirements: Pick<ClassHuntTeacherRequirements, 'teachingFormat' | 'teachingAddress'> | null | undefined
  className?: string
}) {
  const lang = useLang()
  const offline = classHuntTeachingFormat(requirements) === 'offline'
  const Icon = offline ? MapPin : MonitorPlay
  const address = offline ? requirements?.teachingAddress?.trim() : ''
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-extrabold ${offline
        ? 'border-orange-300 bg-orange-50 text-orange-800'
        : 'border-sky-200 bg-sky-50 text-sky-800'} ${className}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {offline ? (lang === 'en' ? 'Offline class' : 'Lớp Offline') : (lang === 'en' ? 'Online class' : 'Lớp Online')}
      {address && <span className="font-semibold">· {address}</span>}
    </span>
  )
}
