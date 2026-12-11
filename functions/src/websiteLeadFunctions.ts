import { FieldValue, Firestore } from 'firebase-admin/firestore'
import { logger } from 'firebase-functions'
import { onRequest } from 'firebase-functions/v2/https'

const db = new Firestore()

/**
 * Forms on the Top Teacher site (giasutoannang) share the Infinity Education
 * admin with 123English: each submission lands in `customerLeads`, shown at
 * /admin/customer-leads next to the 123English forms. Admin SDK writes skip
 * the public Firestore rule, so this endpoint applies the same shape checks:
 * a name and a valid Vietnamese phone are required, every text is clipped.
 */
export const WEBSITE_LEAD_SOURCES = {
  'infinity-hoc-thu': 'Top Teacher · Học thử',
  'infinity-ung-tuyen': 'Top Teacher · Ứng tuyển gia sư',
  'infinity-lien-he': 'Top Teacher · Đăng ký khác',
} as const

type WebsiteLeadSource = keyof typeof WEBSITE_LEAD_SOURCES

const PHONE_PATTERN = /^(?:0|\+?84)?([35789]\d{8})$/
const ALLOWED_ORIGINS = [
  /^https:\/\/giasutoannang(-[a-z0-9-]+)?\.vercel\.app$/,
  /^http:\/\/localhost(:\d+)?$/,
]

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : ''
}

/** Admin renders these as links: only plain http(s) URLs are kept. */
function httpUrl(value: unknown, max: number): string {
  const candidate = text(value, max)
  return /^https?:\/\/[^\s"'<>]+$/i.test(candidate) ? candidate : ''
}

export function normalizeWebsiteLeadPhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = raw.replace(/[\s.()-]/g, '').match(PHONE_PATTERN)
  return match ? `0${match[1]}` : null
}

export function buildWebsiteLead(input: Record<string, unknown>): Record<string, string> | null {
  const source = input.source as WebsiteLeadSource
  if (typeof source !== 'string' || !(source in WEBSITE_LEAD_SOURCES)) return null
  const phone = normalizeWebsiteLeadPhone(input.phone)
  if (!phone) return null
  const name = text(input.name, 120) || 'Khách web Top Teacher'
  const lead: Record<string, string> = {
    source,
    sourceLabel: WEBSITE_LEAD_SOURCES[source],
    sourcePath: httpUrl(input.pageUrl, 200) || 'https://giasutoannang.vercel.app/',
    name,
    phone,
    status: 'new',
  }
  const optional: [string, number][] = [['subject', 120], ['ageGroup', 60]]
  for (const [key, max] of optional) {
    const value = text(input[key], max)
    if (value) lead[key] = value
  }
  for (const key of ['pageUrl', 'referrer']) {
    const value = httpUrl(input[key], 500)
    if (value) lead[key] = value
  }
  const message = typeof input.message === 'string' ? input.message.trim().slice(0, 2000) : ''
  if (message) lead.message = message
  return lead
}

export const submitWebsiteLead = onRequest({
  region: 'asia-southeast1',
  timeoutSeconds: 15,
  memory: '256MiB',
  maxInstances: 3,
  concurrency: 20,
  invoker: 'public',
  cors: ALLOWED_ORIGINS,
}, async (request, response) => {
  response.set('Cache-Control', 'no-store')
  if (request.method !== 'POST') {
    response.status(405).json({ error: 'method_not_allowed' })
    return
  }
  const body = (request.body && typeof request.body === 'object') ? request.body as Record<string, unknown> : {}
  if (text(body.website, 200)) {
    response.status(200).json({ ok: true }) // honeypot
    return
  }
  const lead = buildWebsiteLead(body)
  if (!lead) {
    response.status(400).json({ error: 'invalid_lead' })
    return
  }
  try {
    await db.collection('customerLeads').add({ ...lead, createdAt: FieldValue.serverTimestamp() })
    response.status(200).json({ ok: true })
  } catch (cause) {
    logger.error('Website lead write failed', { error: String(cause) })
    response.status(500).json({ error: 'unavailable' })
  }
})
