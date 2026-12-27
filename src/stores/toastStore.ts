import { create } from 'zustand'

export type ToastType = 'success' | 'error' | 'warning' | 'info'

export interface Toast {
  id: string
  type: ToastType
  message: string
  duration?: number
}

interface ToastState {
  toasts: Toast[]
  addToast: (toast: Omit<Toast, 'id'>) => void
  removeToast: (id: string) => void
}

export const useToastStore = create<ToastState>((set) => ({
  toasts: [],
  addToast: (toast) => {
    const id = Math.random().toString(36).slice(2)
    set((state) => ({
      toasts: [...state.toasts.slice(-2), { ...toast, id }],
    }))
    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }))
    }, toast.duration || (toast.type === 'error' || toast.type === 'warning' ? 8000 : 4000))
  },
  removeToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
}))

let errorsMutedUntil = 0

/** Lúc đăng xuất, các luồng dữ liệu đang mở bị ngắt quyền; đó không phải lỗi cần báo. */
export function muteErrorToasts(durationMs: number) {
  errorsMutedUntil = Date.now() + durationMs
}

export const toast = {
  success: (message: string) =>
    useToastStore.getState().addToast({ type: 'success', message }),
  error: (message: string) => {
    if (Date.now() < errorsMutedUntil) return
    useToastStore.getState().addToast({ type: 'error', message })
  },
  warning: (message: string) =>
    useToastStore.getState().addToast({ type: 'warning', message }),
  info: (message: string) =>
    useToastStore.getState().addToast({ type: 'info', message }),
}
