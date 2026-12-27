import { Component, type ErrorInfo, type ReactNode } from 'react'
import { RefreshCw } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { isChunkLoadError, reloadOnceForNewBuild, reloadWithFreshAssets } from '@/lib/chunkReload'
import { useLanguageStore } from '@/stores/languageStore'

type BoundaryProps = { children: ReactNode; resetKey: string }
type BoundaryState = { error: Error | null; resetKey: string }

/** Một lỗi hiển thị không được làm cả trang trắng xoá: luôn còn lời báo và nút tải lại. */
class ErrorBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null, resetKey: this.props.resetKey }

  static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  // Chuyển sang trang khác (nút Back, bấm menu) thì thử hiển thị lại.
  static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
    return props.resetKey === state.resetKey ? null : { error: null, resetKey: props.resetKey }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App render failure', error, info.componentStack)
    if (isChunkLoadError(error)) reloadOnceForNewBuild(error.message)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const outdated = isChunkLoadError(error)
    const english = useLanguageStore.getState().lang === 'en'
    const L = (vi: string, en: string) => (english ? en : vi)
    return (
      <main role="alert" className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-extrabold text-slate-950">
            {outdated
              ? L('Hệ thống vừa cập nhật bản mới', 'A new version is available')
              : L('Trang vừa gặp sự cố hiển thị', 'This page could not be displayed')}
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {outdated
              ? L('Bấm Tải lại để dùng bản mới nhất. Dữ liệu đã lưu không bị ảnh hưởng.', 'Press Reload to use the latest version. Your saved data is safe.')
              : L('Dữ liệu đã lưu không bị ảnh hưởng. Bấm Tải lại để tiếp tục. Nếu vẫn lỗi, chụp màn hình này gửi kỹ thuật.', 'Your saved data is safe. Press Reload to continue. If it happens again, send a screenshot of this page to support.')}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => { void reloadWithFreshAssets(error.message) }}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 text-sm font-bold text-white hover:bg-indigo-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 focus-visible:ring-offset-2"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {L('Tải lại', 'Reload')}
            </button>
            <a href="/" className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-5 text-sm font-bold text-slate-700 hover:bg-slate-50">
              {L('Về trang chính', 'Home')}
            </a>
          </div>
          <p className="mt-5 break-words rounded-lg bg-slate-100 px-3 py-2 text-left font-mono text-[11px] leading-4 text-slate-500">
            {__APP_BUILD_ID__} · {error.name}: {error.message.slice(0, 200)}
          </p>
        </div>
      </main>
    )
  }
}

export function AppErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>
}
