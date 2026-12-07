// Chặn đóng gói app iOS/Android khi thiếu cấu hình Firebase: bản web trên Vercel
// lấy biến môi trường từ Vercel, còn bản app phải được build có sẵn các biến này
// (file .env / .env.production.local trên máy build, hoặc GitHub Secrets trên CI).
import { loadEnv } from 'vite'

const REQUIRED = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
]
const EXPECTED_PROJECT = 'edutrack-pro-78f59'

const env = { ...loadEnv('production', process.cwd(), 'VITE_'), ...process.env }
const missing = REQUIRED.filter((key) => !String(env[key] || '').trim())

if (missing.length > 0) {
  console.error(`\n[mobile] Thiếu biến môi trường: ${missing.join(', ')}`)
  console.error('[mobile] Tạo file .env.production.local (không commit) với cấu hình Firebase của 123English rồi chạy lại.\n')
  process.exit(1)
}

if (env.VITE_FIREBASE_PROJECT_ID !== EXPECTED_PROJECT) {
  console.error(`\n[mobile] VITE_FIREBASE_PROJECT_ID = "${env.VITE_FIREBASE_PROJECT_ID}" — app phải trỏ vào "${EXPECTED_PROJECT}".\n`)
  process.exit(1)
}

console.log(`[mobile] Cấu hình Firebase OK (${EXPECTED_PROJECT}).`)
