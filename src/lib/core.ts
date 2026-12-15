import type { Context, Next } from 'hono'

export type Env = { DB: D1Database }
export type User = { id: number; username: string; full_name: string; role: string; must_change: number; wh_scope: number[] | null }
export type AppCtx = Context<{ Bindings: Env; Variables: { user: User } }>

/** معلومات المطوّر - ثابتة داخل الكود (لا تُعدَّل من قاعدة البيانات) */
export const DEVELOPER = {
  name: 'م/ باسل أشرف',
  title: 'مطوّر النظام',
  phone: '01014543845',
  whatsapp: 'https://wa.me/201014543845',
  system: 'Egyptian Traveler ERP',
  version: '1.0.0',
  year: 2026,
}

export class AppError extends Error {
  status: number
  extra?: any
  constructor(msg: string, status = 400, extra?: any) { super(msg); this.status = status; this.extra = extra }
}

// ------------------------------------------------------------------ crypto
const enc = new TextEncoder()
const b64 = (buf: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(buf)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const PBKDF2_ITER = 100000 // أقصى قيمة مسموحة في Cloudflare Workers

async function derive(pw: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256))
}
export async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const h = await derive(pw, salt, PBKDF2_ITER)
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(h)}`
}
export async function verifyPassword(pw: string, stored: string) {
  const [, it, s, h] = stored.split('$')
  const calc = await derive(pw, unb64(s), parseInt(it))
  const exp = unb64(h)
  if (calc.length !== exp.length) return false
  let d = 0
  for (let i = 0; i < calc.length; i++) d |= calc[i] ^ exp[i]
  return d === 0
}
export async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export function randomToken(bytes = 32) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
}
export function tempPassword(n = 10) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const r = crypto.getRandomValues(new Uint8Array(n))
  return [...r].map((x) => a[x % a.length]).join('')
}
export function checkPasswordStrength(pw: string) {
  if (!pw || pw.length < 8) throw new AppError('كلمة المرور يجب ألا تقل عن 8 أحرف')
  if (!/[A-Za-z\u0600-\u06FF]/.test(pw) || !/\d/.test(pw)) throw new AppError('كلمة المرور يجب أن تحتوي على حروف وأرقام')
}

// ------------------------------------------------------------------ roles & permissions
export const ROLES: Record<string, { label: string; perms: string[] }> = {
  admin: { label: 'مدير', perms: ['*'] },
  wh_supervisor: {
    label: 'مشرف مخازن',
    perms: ['view', 'items.edit', 'doc.create', 'doc.approve', 'wo.manage', 'stage.log', 'count.enter', 'count.manage', 'reports', 'labels', 'recipes.view'],
  },
  storekeeper: { label: 'أمين مخزن', perms: ['view', 'doc.create', 'stage.log', 'count.enter', 'labels', 'recipes.view'] },
  inv_controller: { label: 'مراقب مخزون', perms: ['view', 'count.enter', 'count.manage', 'reports', 'labels', 'recipes.view', 'audit.view'] },
  viewer: { label: 'مشاهد', perms: ['view', 'reports', 'recipes.view'] },
}
export const can = (u: User | undefined, perm: string) => !!u && (ROLES[u.role]?.perms.includes('*') || ROLES[u.role]?.perms.includes(perm))
export function requirePerm(perm: string) {
  return async (c: AppCtx, next: Next) => {
    if (!can(c.get('user'), perm)) throw new AppError('لا تملك صلاحية تنفيذ هذا الإجراء', 403)
    await next()
  }
}
export function checkWhScope(u: User, ...whs: (number | null | undefined)[]) {
  if (!u.wh_scope) return
  for (const w of whs) if (w && !u.wh_scope.includes(w)) throw new AppError('هذا المخزن خارج نطاق صلاحياتك', 403)
}

// ------------------------------------------------------------------ helpers
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
export const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19)
export const r3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000

export async function getSettings(db: D1Database) {
  const rows = (await db.prepare('SELECT key,value FROM settings').all()).results as any[]
  const o: Record<string, string> = {}
  rows.forEach((r) => (o[r.key] = r.value))
  return o
}
export async function nextNo(db: D1Database, prefix: string) {
  const y = today().slice(0, 4)
  const key = `${prefix}-${y}`
  const r: any = await db.prepare('INSERT INTO counters(key,value) VALUES(?,1) ON CONFLICT(key) DO UPDATE SET value=value+1 RETURNING value').bind(key).first()
  return `${prefix}-${y}-${String(r.value).padStart(5, '0')}`
}
export async function audit(c: AppCtx, action: string, entity?: string, id?: any, detail?: any) {
  try {
    const u = c.get('user')
    await c.env.DB.prepare('INSERT INTO audit_log(user_id,username,action,entity,entity_id,detail,ip) VALUES(?,?,?,?,?,?,?)')
      .bind(u?.id ?? null, u?.username ?? null, action, entity ?? null, id != null ? String(id) : null, detail ? JSON.stringify(detail).slice(0, 2000) : null, c.req.header('cf-connecting-ip') || null)
      .run()
  } catch (_) { /* never break a request because of logging */ }
}
export async function body(c: AppCtx): Promise<any> {
  try { return await c.req.json() } catch { throw new AppError('بيانات الطلب غير صالحة') }
}
export const str = (v: any, max = 200) => (v == null ? '' : String(v).trim().slice(0, max))
export function friendlyDbError(e: any): AppError {
  const m = String(e?.message || e)
  if (e instanceof AppError) return e
  if (m.includes('CHECK constraint failed') && m.includes('qty')) return new AppError('الرصيد لا يكفي لإتمام العملية (تم منع الرصيد السالب)')
  if (m.includes('UNIQUE constraint failed')) return new AppError('القيمة مكررة (موجودة من قبل)')
  if (m.includes('FOREIGN KEY')) return new AppError('بيانات مرتبطة غير موجودة')
  return new AppError('تعذّر تنفيذ العملية: ' + m.slice(0, 160), 500)
}

/** توحيد النص العربي للبحث (ى/ي، ة/ه، الهمزات، التشكيل) - مطابق لدالة norm في build_seed.py */
export function norm(s: string) {
  return (s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim()
}
