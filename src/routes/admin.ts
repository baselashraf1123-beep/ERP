import { Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { Env, User, AppError, AppCtx, ROLES, DEVELOPER, can, requirePerm, hashPassword, verifyPassword, sha256Hex, randomToken, tempPassword, checkPasswordStrength, audit, body, str, getSettings, nowIso } from '../lib/core'

type H = { Bindings: Env; Variables: { user: User } }
export const auth = new Hono<H>()
export const admin = new Hono<H>()

const DUMMY = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

function publicUser(u: any) {
  return { id: u.id, username: u.username, full_name: u.full_name, role: u.role, role_label: ROLES[u.role]?.label, must_change: u.must_change, perms: ROLES[u.role]?.perms || [], wh_scope: u.wh_scope ? JSON.parse(u.wh_scope) : null }
}

// ------------------------------------------------------------------ AUTH (public)
auth.post('/login', async (c) => {
  const db = c.env.DB
  const b = await body(c)
  const username = str(b.username, 60).toLowerCase()
  const password = String(b.password || '')
  const ip = c.req.header('cf-connecting-ip') || 'local'
  if (!username || !password) throw new AppError('أدخل اسم المستخدم وكلمة المرور')
  const since = Date.now() - 15 * 60 * 1000
  const fails: any = await db.prepare('SELECT SUM(CASE WHEN username=? THEN 1 ELSE 0 END) u, SUM(CASE WHEN ip=? THEN 1 ELSE 0 END) i FROM login_attempts WHERE ok=0 AND ts>?').bind(username, ip, since).first()
  if ((fails?.u || 0) >= 5 || (fails?.i || 0) >= 30) throw new AppError('محاولات كثيرة خاطئة. حاول بعد 15 دقيقة أو راجع المدير', 429)
  const u: any = await db.prepare('SELECT * FROM users WHERE username=?').bind(username).first()
  const ok = await verifyPassword(password, u ? u.password_hash : DUMMY)
  if (!u || !ok || !u.active) {
    await db.prepare('INSERT INTO login_attempts(username,ip,ok,ts) VALUES(?,?,0,?)').bind(username, ip, Date.now()).run()
    throw new AppError(u && ok && !u.active ? 'هذا الحساب موقوف، راجع المدير' : 'اسم المستخدم أو كلمة المرور غير صحيحة', 401)
  }
  const s = await getSettings(db)
  const hours = Math.min(72, Math.max(1, parseInt(s.session_hours || '12')))
  const token = randomToken(32)
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at<?').bind(Date.now()),
    db.prepare('DELETE FROM login_attempts WHERE ts<?').bind(Date.now() - 86400000),
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,ip,ua) VALUES(?,?,?,?,?)').bind(await sha256Hex(token), u.id, Date.now() + hours * 3600 * 1000, ip, (c.req.header('user-agent') || '').slice(0, 150)),
    db.prepare('UPDATE users SET last_login=? WHERE id=?').bind(nowIso(), u.id),
    db.prepare("INSERT INTO audit_log(user_id,username,action,entity,entity_id,ip) VALUES(?,?,'login','user',?,?)").bind(u.id, u.username, String(u.id), ip),
  ])
  setCookie(c, 'sid', token, { httpOnly: true, secure: c.req.url.startsWith('https'), sameSite: 'Lax', path: '/', maxAge: hours * 3600 })
  return c.json({ ok: true, user: publicUser(u) })
})

auth.post('/logout', async (c) => {
  const t = getCookie(c, 'sid')
  if (t) await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256Hex(t)).run()
  deleteCookie(c, 'sid', { path: '/' })
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ AUTH (session)
export const me = new Hono<H>()
me.get('/me', async (c) => c.json({ user: publicUser({ ...c.get('user'), wh_scope: c.get('user').wh_scope ? JSON.stringify(c.get('user').wh_scope) : null }), developer: DEVELOPER }))
me.post('/change-password', async (c) => {
  const u = c.get('user')
  const b = await body(c)
  const row: any = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id=?').bind(u.id).first()
  if (!(await verifyPassword(String(b.old_password || ''), row.password_hash))) throw new AppError('كلمة المرور الحالية غير صحيحة', 400)
  checkPasswordStrength(String(b.new_password || ''))
  if (b.new_password === b.old_password) throw new AppError('كلمة المرور الجديدة يجب أن تختلف عن الحالية')
  const keep = getCookie(c, 'sid')
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash=?, must_change=0 WHERE id=?').bind(await hashPassword(b.new_password), u.id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash!=?').bind(u.id, keep ? await sha256Hex(keep) : ''),
  ])
  await audit(c, 'change_password', 'user', u.id)
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ USERS (admin)
const adminOnly = async (c: AppCtx, next: any) => {
  if (c.get('user').role !== 'admin') throw new AppError('هذه الصفحة للمدير فقط', 403)
  await next()
}
admin.use('/users/*', adminOnly)
admin.use('/users', adminOnly)
admin.use('/settings', async (c, next) => { if (c.req.method !== 'GET') await adminOnly(c as any, next); else await next() })

const cleanScope = async (db: D1Database, v: any) => {
  if (!Array.isArray(v) || !v.length) return null
  const ids = v.map(Number).filter((x) => Number.isInteger(x))
  const ok = (await db.prepare(`SELECT id FROM warehouses WHERE id IN (${ids.map(() => '?').join(',') || 0})`).bind(...ids).all()).results as any[]
  return ok.length ? JSON.stringify(ok.map((r) => r.id)) : null
}

admin.get('/users', async (c) => {
  const rs = (await c.env.DB.prepare('SELECT id,username,full_name,role,phone,active,must_change,wh_scope,last_login,created_at FROM users ORDER BY id').all()).results as any[]
  return c.json({ users: rs.map((u) => ({ ...u, role_label: ROLES[u.role]?.label, wh_scope: u.wh_scope ? JSON.parse(u.wh_scope) : null })), roles: Object.entries(ROLES).map(([k, v]) => ({ key: k, label: v.label })) })
})
admin.post('/users', async (c) => {
  const b = await body(c)
  const username = str(b.username, 40).toLowerCase()
  if (!/^[a-z0-9_.-]{3,40}$/.test(username)) throw new AppError('اسم المستخدم: 3-40 حرفاً إنجليزياً أو أرقاماً (يسمح بـ . _ -)')
  if (!str(b.full_name)) throw new AppError('أدخل الاسم الكامل')
  if (!ROLES[b.role]) throw new AppError('الوظيفة غير صحيحة')
  const dup = await c.env.DB.prepare('SELECT 1 FROM users WHERE username=?').bind(username).first()
  if (dup) throw new AppError('اسم المستخدم موجود من قبل')
  const pw = b.password ? String(b.password) : tempPassword(10)
  if (b.password) checkPasswordStrength(pw)
  const r: any = await c.env.DB.prepare('INSERT INTO users(username,full_name,role,phone,password_hash,must_change,wh_scope) VALUES(?,?,?,?,?,1,?) RETURNING id')
    .bind(username, str(b.full_name, 80), b.role, str(b.phone, 20) || null, await hashPassword(pw), await cleanScope(c.env.DB, b.wh_scope)).first()
  await audit(c, 'user_create', 'user', r.id, { username, role: b.role })
  return c.json({ ok: true, id: r.id, username, temp_password: pw })
})
admin.put('/users/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const me = c.get('user')
  const b = await body(c)
  const u: any = await c.env.DB.prepare('SELECT * FROM users WHERE id=?').bind(id).first()
  if (!u) throw new AppError('المستخدم غير موجود', 404)
  const role = b.role ?? u.role
  const active = b.active == null ? u.active : b.active ? 1 : 0
  if (!ROLES[role]) throw new AppError('الوظيفة غير صحيحة')
  if (id === me.id && (role !== 'admin' || !active)) throw new AppError('لا يمكنك تغيير وظيفتك أو إيقاف حسابك بنفسك')
  if (u.role === 'admin' && (role !== 'admin' || !active)) {
    const n: any = await c.env.DB.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1 AND id!=?").bind(id).first()
    if (!n.n) throw new AppError('يجب أن يبقى مدير واحد فعّال على الأقل')
  }
  await c.env.DB.prepare('UPDATE users SET full_name=?,role=?,phone=?,active=?,wh_scope=? WHERE id=?')
    .bind(str(b.full_name ?? u.full_name, 80), role, str(b.phone ?? u.phone, 20) || null, active, b.wh_scope === undefined ? u.wh_scope : await cleanScope(c.env.DB, b.wh_scope), id).run()
  if (!active || role !== u.role) await c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id).run()
  await audit(c, 'user_update', 'user', id, { role, active })
  return c.json({ ok: true })
})
admin.post('/users/:id/reset-password', async (c) => {
  const id = Number(c.req.param('id'))
  const u: any = await c.env.DB.prepare('SELECT id,username FROM users WHERE id=?').bind(id).first()
  if (!u) throw new AppError('المستخدم غير موجود', 404)
  const pw = tempPassword(10)
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET password_hash=?, must_change=1 WHERE id=?').bind(await hashPassword(pw), id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(id),
    c.env.DB.prepare('DELETE FROM login_attempts WHERE username=?').bind(u.username),
  ])
  await audit(c, 'user_reset_password', 'user', id)
  return c.json({ ok: true, temp_password: pw, username: u.username })
})

// ------------------------------------------------------------------ AUDIT
admin.get('/audit', requirePerm('audit.view'), async (c) => {
  const q = c.req.query()
  const w: string[] = [], a: any[] = []
  if (q.user) { w.push('username=?'); a.push(q.user) }
  if (q.action) { w.push('action LIKE ?'); a.push(`%${q.action}%`) }
  if (q.entity) { w.push('entity=?'); a.push(q.entity) }
  if (q.q) { w.push('(detail LIKE ? OR entity_id LIKE ?)'); a.push(`%${q.q}%`, `%${q.q}%`) }
  const lim = Math.min(300, Number(q.limit) || 100), off = Number(q.offset) || 0
  const rs = (await c.env.DB.prepare(`SELECT * FROM audit_log ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ? OFFSET ?`).bind(...a, lim, off).all()).results
  return c.json({ rows: rs })
})

// ------------------------------------------------------------------ SETTINGS
const EDITABLE = ['company_name', 'company_sub', 'sensitive_reasons', 'approval_mode', 'session_hours', 'label_w', 'label_h']
admin.get('/settings', async (c) => {
  const s = await getSettings(c.env.DB)
  const o: any = {}
  EDITABLE.forEach((k) => (o[k] = s[k]))
  return c.json({ settings: o })
})
admin.put('/settings', async (c) => {
  const b = await body(c)
  const st: D1PreparedStatement[] = []
  for (const k of EDITABLE) {
    if (b[k] === undefined) continue
    let v = typeof b[k] === 'string' ? b[k] : JSON.stringify(b[k])
    if (k === 'approval_mode' && !['tiered', 'all_admin'].includes(v)) throw new AppError('قيمة غير صحيحة')
    if (['session_hours', 'label_w', 'label_h'].includes(k) && !(Number(v) > 0 && Number(v) < 500)) throw new AppError('قيمة رقمية غير صحيحة')
    st.push(c.env.DB.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, String(v).slice(0, 500)))
  }
  if (st.length) await c.env.DB.batch(st)
  await audit(c, 'settings_update', 'settings', null, b)
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ BACKUP (chunked JSON export, admin)
// Chunked so that large databases never hit Worker memory/time limits: the browser pulls one page at a time.
const EXPORT_TABLES = ['settings', 'counters', 'warehouses', 'units', 'colors', 'models', 'sizes', 'stages', 'item_groups', 'families', 'items', 'recipes', 'recipe_lines', 'batches', 'stock', 'documents', 'doc_lines', 'stock_moves', 'work_orders', 'wo_materials', 'wo_stage_log', 'counts', 'count_lines', 'audit_log']
admin.get('/export/meta', async (c) => {
  if (c.get('user').role !== 'admin') throw new AppError('للمدير فقط', 403)
  await audit(c, 'export_backup_start')
  const tables: any[] = []
  for (const t of EXPORT_TABLES) tables.push({ name: t, rows: ((await c.env.DB.prepare(`SELECT COUNT(*) n FROM ${t}`).first()) as any).n })
  return c.json({ exported_at: nowIso(), system: DEVELOPER.system, version: 1, page: 2000, tables })
})
admin.get('/export/:table', async (c) => {
  if (c.get('user').role !== 'admin') throw new AppError('للمدير فقط', 403)
  const t = c.req.param('table')
  if (!EXPORT_TABLES.includes(t)) throw new AppError('جدول غير معروف', 404)
  const after = Math.max(0, Number(c.req.query('after') || 0)) || 0
  const limit = Math.min(5000, Math.max(1, Number(c.req.query('limit') || 2000)))
  const rows = (await c.env.DB.prepare(`SELECT rowid AS _rid, * FROM ${t} WHERE rowid>? ORDER BY rowid LIMIT ?`).bind(after, limit).all()).results as any[]
  return c.json({ table: t, rows, next: rows.length === limit ? rows[rows.length - 1]._rid : null })
})
