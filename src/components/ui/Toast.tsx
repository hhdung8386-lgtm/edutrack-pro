import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from 'lucide-react'
import { useToastStore } from '@/stores/toastStore'

export function ToastContainer() {
  const { toasts, removeToast } = useToastStore()

  return (
    <div className="fixed top-4 right-4 sm:right-4 left-4 sm:left-auto z-[1100] flex flex-col gap-2 pointer-events-none">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onClose={() => removeToast(toast.id)} />
      ))}
    </div>
  )
}

function ToastItem({
  toast,
  onClose,
}: {
  toast: { id: string; type: string; message: string }
  onClose: () => void
}) {
  const configs = {
    success: {
      icon: CheckCircle,
      bg: 'border-emerald-300 bg-emerald-50',
      iconColor: 'text-emerald-600',
      textColor: 'text-emerald-950',
    },
    error: {
      icon: AlertCircle,
      bg: 'border-rose-300 bg-rose-50',
      iconColor: 'text-rose-600',
      textColor: 'text-rose-950',
    },
    warning: {
      icon: AlertTriangle,
      bg: 'border-amber-300 bg-amber-50',
      iconColor: 'text-amber-600',
      textColor: 'text-amber-950',
    },
    info: {
      icon: Info,
      bg: 'border-indigo-300 bg-indigo-50',
      iconColor: 'text-indigo-600',
      textColor: 'text-indigo-950',
    },
  }

  const config = configs[toast.type as keyof typeof configs] || configs.info
  const Icon = config.icon

  return (
    <div
      role={toast.type === 'error' || toast.type === 'warning' ? 'alert' : 'status'}
      className={`
        pointer-events-auto flex items-start gap-3 px-4 py-3 rounded-xl border
        shadow-lg animate-slide-up max-w-sm w-full ml-auto
        ${config.bg}
      `}
    >
      <Icon className={`w-5 h-5 flex-shrink-0 mt-0.5 ${config.iconColor}`} />
      <p className={`min-w-0 flex-1 break-words text-sm font-semibold ${config.textColor}`}>{toast.message}</p>
      <button
        onClick={onClose}
        className="text-slate-500 hover:text-slate-900 flex-shrink-0 ml-1"
        aria-label="Đóng"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
