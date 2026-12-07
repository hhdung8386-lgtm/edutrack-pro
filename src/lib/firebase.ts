import { initializeApp } from 'firebase/app'
import { browserLocalPersistence, getAuth, indexedDBLocalPersistence, initializeAuth, type Auth } from 'firebase/auth'
import { Capacitor } from '@capacitor/core'
import { initializeFirestore, collection, getDocs, query, where } from 'firebase/firestore'
import { getStorage } from 'firebase/storage'

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const app = initializeApp(firebaseConfig)
const secondaryApp = initializeApp(firebaseConfig, "Secondary")

// Trong app iOS/Android, getAuth() mặc định nạp bộ đăng nhập popup/redirect
// (iframe Google) — WebView không chạy được nên đăng nhập treo. Bản app chỉ
// dùng email/mật khẩu nên khởi tạo Auth không kèm bộ đó. Web giữ nguyên getAuth().
function createAuth(firebaseApp: typeof app): Auth {
  if (!Capacitor.isNativePlatform()) return getAuth(firebaseApp)
  return initializeAuth(firebaseApp, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
}

export const auth = createAuth(app)
export const secondaryAuth = createAuth(secondaryApp)
export const db = initializeFirestore(app, {
  experimentalAutoDetectLongPolling: true,
})
export const storage = getStorage(app)

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

function randomCode(len: number): string {
  let result = ''
  for (let i = 0; i < len; i++) {
    result += CHARS.charAt(Math.floor(Math.random() * CHARS.length))
  }
  return result
}

export function generateStudentCode(): string {
  return 'HS' + randomCode(6)
}

export function generateTeacherCode(): string {
  return 'GV' + randomCode(6)
}

export function generateGroupClassCode(): string {
  return 'LN' + randomCode(6)
}

export async function generateUniqueCode(type: 'student' | 'teacher' | 'groupClass'): Promise<string> {
  const prefix = type === 'student' ? 'HS' : type === 'teacher' ? 'GV' : 'LN'
  const fallbackCode = prefix + randomCode(6)
  
  try {
    let attempts = 0
    const maxAttempts = 10

    while (attempts < maxAttempts) {
      const code = prefix + randomCode(6)

      const studentSnap = await getDocs(query(collection(db, 'students'), where('code', '==', code)))
      if (!studentSnap.empty) {
        attempts++
        continue
      }

      const teacherSnap = await getDocs(query(collection(db, 'teachers'), where('code', '==', code)))
      if (!teacherSnap.empty) {
        attempts++
        continue
      }

      return code
    }
  } catch (error) {
    console.warn("Failed to check code uniqueness against Firestore due to permissions, using local fallback code:", error)
  }

  return fallbackCode
}

export function calculateSalary(
  minutes: number,
  pricePerMinute: number,
  level: number,
  currency: string = 'VND'
): number {
  const amount = minutes * pricePerMinute * level
  if (currency.toUpperCase() === 'USD') {
    return Math.round(amount * 100) / 100
  }
  return Math.round(amount)
}

export default app
