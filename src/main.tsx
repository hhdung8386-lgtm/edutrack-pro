import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { initLanguageFromUrl } from './stores/languageStore'
import { isNativeApp } from './lib/nativeApp'
import { applyHostBranding } from './lib/hostBrand'
import { isChunkLoadError, reloadOnceForNewBuild } from './lib/chunkReload'
import { installDomMutationGuard } from './lib/domMutationGuard'

initLanguageFromUrl()
applyHostBranding()

installDomMutationGuard(Node.prototype)

// Bản mới lên thì tên tệp đổi: tab cũ tải trang con sẽ lỗi → tự tải lại một lần.
window.addEventListener('error', (e) => {
  const msg = e.message || ''
  if (isChunkLoadError(msg) || msg.includes('Failed to fetch')) reloadOnceForNewBuild(msg)
}, true)

if (isNativeApp()) {
  void import('./lib/nativeShell')
    .then(({ initNativeShell }) => initNativeShell())
    .catch((error) => console.warn('[native] shell init failed', error))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
