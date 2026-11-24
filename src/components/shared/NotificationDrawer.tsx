import { useEffect, useMemo, useRef, useState } from 'react'
import {
  collection, query, where, onSnapshot, updateDoc, doc, arrayUnion, orderBy, limit, startAfter, getDocs,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore'
import { db } from '@/lib/firebase'
import { markTeacherNotificationsRead } from '@/lib/classHunting'
import { SystemNotification } from '@/types'
import {
  Bell, X, CheckCheck, AlertCircle, Calendar, ClipboardList,
  ShieldAlert, Clock, MessageSquare
} from 'lucide-react'
import { toast } from '@/stores/toastStore'
import { useL } from '@/stores/languageStore'

/**
 * Chỉ nghe thời gian thực các thông báo MỚI NHẤT. Trước đây mỗi lần gia sư mở app,
 * chuông tải lại toàn bộ thông báo từ trước tới nay (~1.000 và tăng theo mỗi lớp săn),
 * là nguồn đọc Firestore lớn nhất. Thông báo cũ chỉ tải khi bấm "Xem thông báo cũ hơn".
 */
const PAGE_SIZE = 30

function byNewest(a: SystemNotification, b: SystemNotification) {
  return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)
}

interface NotificationDrawerProps {
  targetType: 'teachers' | 'students' | 'managers'
  targetId: string
}

const COLORS = {
  indigo: { bg: 'bg-indigo-50 border-indigo-100 text-indigo-700 hover:bg-indigo-100/50', border: 'border-indigo-100', dot: 'bg-indigo-500' },
  emerald: { bg: 'bg-emerald-50 border-emerald-100 text-emerald-700 hover:bg-emerald-100/50', border: 'border-emerald-100', dot: 'bg-emerald-500' },
  amber: { bg: 'bg-amber-50 border-amber-100 text-amber-700 hover:bg-amber-100/50', border: 'border-amber-100', dot: 'bg-amber-500' },
  rose: { bg: 'bg-rose-50 border-rose-100 text-rose-700 hover:bg-rose-100/50', border: 'border-rose-100', dot: 'bg-rose-500' },
  sky: { bg: 'bg-sky-50 border-sky-100 text-sky-700 hover:bg-sky-100/50', border: 'border-sky-100', dot: 'bg-sky-500' },
}

const ICONS = {
  Bell: Bell,
  Calendar: Calendar,
  ClipboardList: ClipboardList,
  ShieldAlert: ShieldAlert,
  Clock: Clock,
  MessageSquare: MessageSquare,
}

export function NotificationDrawer({ targetType, targetId }: NotificationDrawerProps) {
  const L = useL()
  const [isOpen, setIsOpen] = useState(false)
  const [latest, setLatest] = useState<SystemNotification[]>([])
  const [older, setOlder] = useState<SystemNotification[]>([])
  const [hasOlder, setHasOlder] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loading, setLoading] = useState(true)
  // Con trỏ trang: thông báo cũ nhất đang có, để "Xem cũ hơn" đọc tiếp từ đó.
  const latestCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null)
  const olderCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null)
  const latestRef = useRef<SystemNotification[]>([])
  const olderLoadedRef = useRef(false)

  useEffect(() => {
    setLatest([])
    setOlder([])
    setHasOlder(false)
    latestCursorRef.current = null
    olderCursorRef.current = null
    latestRef.current = []
    olderLoadedRef.current = false
    if (!targetId) {
      setLoading(false)
      return
    }
    setLoading(true)

    const q = query(
      collection(db, 'notifications'),
      where('targetType', '==', targetType),
      orderBy('createdAt', 'desc'),
      limit(PAGE_SIZE),
    )

    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as SystemNotification))
      // Đã mở danh sách cũ: thông báo bị đẩy khỏi nhóm mới nhất (vì có thông báo mới)
      // phải giữ lại, nếu không nó rơi vào khe giữa hai trang và biến mất khỏi danh sách.
      if (olderLoadedRef.current) {
        const stillLatest = new Set(list.map((n) => n.id))
        const dropped = latestRef.current.filter((n) => !stillLatest.has(n.id))
        if (dropped.length > 0) {
          setOlder((current) => {
            const known = new Set(current.map((n) => n.id))
            return [...dropped.filter((n) => !known.has(n.id)), ...current]
          })
        }
      }
      latestRef.current = list
      latestCursorRef.current = snap.docs[snap.docs.length - 1] || null
      if (!olderLoadedRef.current) setHasOlder(snap.docs.length === PAGE_SIZE)
      setLatest(list)
      setLoading(false)
    }, (err) => {
      console.error('Error fetching notifications:', err)
      setLoading(false)
    })

    return unsub
  }, [targetType, targetId])

  const loadOlder = async () => {
    const cursor = olderCursorRef.current || latestCursorRef.current
    if (!cursor || loadingOlder) return
    setLoadingOlder(true)
    try {
      const snap = await getDocs(query(
        collection(db, 'notifications'),
        where('targetType', '==', targetType),
        orderBy('createdAt', 'desc'),
        startAfter(cursor),
        limit(PAGE_SIZE),
      ))
      olderLoadedRef.current = true
      olderCursorRef.current = snap.docs[snap.docs.length - 1] || cursor
      const page = snap.docs.map(d => ({ id: d.id, ...d.data() } as SystemNotification))
      setOlder((current) => [...current, ...page])
      setHasOlder(snap.docs.length === PAGE_SIZE)
    } catch (err) {
      console.error('Error loading older notifications:', err)
      toast.error(L('Không tải được thông báo cũ, vui lòng thử lại', 'Could not load older notifications, please try again'))
    } finally {
      setLoadingOlder(false)
    }
  }

  const notifications = useMemo(() => {
    const byId = new Map<string, SystemNotification>()
    for (const n of [...older, ...latest]) byId.set(n.id, n)
    return Array.from(byId.values())
      .filter(n => !Array.isArray(n.targetIds) || n.targetIds.length === 0 || n.targetIds.includes(targetId))
      .sort(byNewest)
  }, [latest, older, targetId])

  const unreadCount = notifications.filter(n => !n.readBy?.includes(targetId)).length
  // Còn thông báo cũ chưa tải mà cái cũ nhất đang thấy vẫn chưa đọc -> có thể còn nữa.
  const oldestShown = notifications[notifications.length - 1]
  const unreadMayHaveMore = hasOlder && !!oldestShown && !oldestShown.readBy?.includes(targetId)
  const unreadLabel = `${unreadCount}${unreadMayHaveMore ? '+' : ''}`

  const handleMarkAsRead = async (notifyId: string) => {
    try {
      if (targetType === 'teachers') {
        await markTeacherNotificationsRead([notifyId])
      } else {
        await updateDoc(doc(db, 'notifications', notifyId), {
          readBy: arrayUnion(targetId),
        })
      }
    } catch (err) {
      console.error(err)
    }
  }

  const handleMarkAllAsRead = async () => {
    const unread = notifications.filter(n => !n.readBy?.includes(targetId))
    if (unread.length === 0) return
    try {
      if (targetType === 'teachers') {
        await markTeacherNotificationsRead(unread.map((notification) => notification.id))
      } else {
        await Promise.all(
          unread.map(n =>
            updateDoc(doc(db, 'notifications', n.id), {
              readBy: arrayUnion(targetId),
            })
          )
        )
      }
      toast.success(L('Đã đánh dấu đọc tất cả thông báo', 'All notifications marked as read'))
    } catch (err) {
      console.error(err)
      toast.error(L('Lỗi khi đánh dấu đọc', 'Could not mark as read'))
    }
  }

  return (
    <>
      {/* Bell Trigger Button */}
      <button
        onClick={() => setIsOpen(true)}
        className="relative p-2 text-slate-500 hover:text-slate-700 bg-white hover:bg-slate-50 rounded-full border border-slate-200 shadow-sm transition-all focus:outline-none shrink-0"
        aria-label={L('Xem thông báo', 'View notifications')}
      >
        <Bell className="w-5 h-5" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-4.5 h-4.5 px-1 bg-rose-500 text-white text-[9px] font-black rounded-full flex items-center justify-center border-2 border-white shadow-sm animate-bounce">
            {unreadLabel}
          </span>
        )}
      </button>

      {/* Drawer Overlay Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 transition-opacity animate-fade-in"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Drawer Body Panel */}
      <div
        className={`fixed top-0 right-0 h-full w-full max-w-md bg-white shadow-2xl z-50 border-l border-slate-100 flex flex-col transition-all duration-300 transform ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-slate-800">{L('Thông báo', 'Notifications')}</h2>
            {unreadCount > 0 && (
              <span className="bg-rose-100 text-rose-700 text-[10px] font-black px-2 py-0.5 rounded-full">
                {unreadLabel} {L('mới', 'new')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                onClick={handleMarkAllAsRead}
                className="p-1.5 text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 hover:bg-indigo-50 rounded-lg transition-colors"
                title={L('Đọc tất cả', 'Mark all read')}
              >
                <CheckCheck className="w-4 h-4" />
                {L('Đọc tất cả', 'Mark all read')}
              </button>
            )}
            <button
              onClick={() => setIsOpen(false)}
              className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              aria-label={L('Đóng', 'Close')}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/50">
          {loading ? (
            <div className="flex justify-center py-12">
              <div className="w-6 h-6 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
            </div>
          ) : notifications.length === 0 ? (
            <div className="text-center py-16">
              <Bell className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-slate-500 text-xs font-semibold">{L('Chưa có thông báo nào dành cho bạn.', 'You have no notifications yet.')}</p>
            </div>
          ) : (
            notifications.map((notify) => {
              const isRead = notify.readBy?.includes(targetId)
              const colorConf = COLORS[notify.color] || COLORS.indigo
              const Icon = ICONS[notify.iconName] || Bell
              
              return (
                <div
                  key={notify.id}
                  onClick={() => !isRead && handleMarkAsRead(notify.id)}
                  className={`flex gap-3 p-3.5 rounded-2xl border transition-all duration-200 relative ${
                    isRead
                      ? 'bg-white border-slate-100 opacity-70 hover:opacity-100 hover:shadow-sm'
                      : `bg-white border-slate-200 hover:shadow-md cursor-pointer ${colorConf.border}`
                  }`}
                >
                  {/* Unread Indicator Dot */}
                  {!isRead && (
                    <span className={`absolute top-3.5 right-3.5 w-2 h-2 rounded-full ${colorConf.dot}`} />
                  )}

                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${colorConf.bg}`}>
                    <Icon className="w-4.5 h-4.5" />
                  </div>

                  <div className="flex-1 min-w-0 pr-2">
                    <p className={`text-xs font-extrabold text-slate-900 truncate ${!isRead ? 'pr-2' : ''}`}>{notify.title}</p>
                    <p className="text-xs text-slate-600 leading-normal mt-0.5 break-words whitespace-pre-wrap">{notify.content}</p>
                    <p className="text-[9px] text-slate-400 font-semibold mt-1.5 flex items-center gap-1.5">
                      <span>{notify.senderName}</span>
                      <span>•</span>
                      <span>{notify.createdAt?.toDate().toLocaleDateString(L('vi-VN', 'en-GB'))}</span>
                    </p>
                  </div>
                </div>
              )
            })
          )}
          {!loading && hasOlder && (
            <button
              type="button"
              onClick={() => { void loadOlder() }}
              disabled={loadingOlder}
              className="w-full min-h-10 rounded-xl border border-dashed border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-600 transition-colors hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-60"
            >
              {loadingOlder ? L('Đang tải…', 'Loading…') : L('Xem thông báo cũ hơn', 'Show older notifications')}
            </button>
          )}
        </div>
      </div>
    </>
  )
}
