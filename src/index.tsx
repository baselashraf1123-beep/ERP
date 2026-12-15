import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { Env, User, AppError, friendlyDbError, sha256Hex, DEVELOPER } from './lib/core'
import { auth, me, admin } from './routes/admin'
import { catalog } from './routes/catalog'
import { docs } from './routes/docs'
import { prod } from './routes/production'
import { reports } from './routes/reports'

type H = { Bindings: Env; Variables: { user: User } }
const app = new Hono<H>()

// ------------------------------------------------------------ security headers
app.use('*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('X-Frame-Options', 'SAMEORIGIN')
  c.header('Referrer-Policy', 'same-origin')
  if (c.req.path.startsWith('/api/')) c.header('Cache-Control', 'no-store')
})

// ------------------------------------------------------------ CSRF guard for all write requests
app.use('/api/*', async (c, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('x-requested-with') !== 'erp')
    throw new AppError('طلب غير مسموح', 403)
  await next()
})

app.get('/api/health', (c) => c.json({ ok: true, system: DEVELOPER.system, version: DEVELOPER.version }))

// ------------------------------------------------------------ public auth
app.route('/api/auth', auth)

// ------------------------------------------------------------ session middleware
app.use('/api/*', async (c, next) => {
  const token = getCookie(c, 'sid')
  if (!token) throw new AppError('انتهت الجلسة، سجّل الدخول من جديد', 401)
  const row: any = await c.env.DB.prepare(
    `SELECT u.id,u.username,u.full_name,u.role,u.must_change,u.wh_scope,u.active,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`,
  ).bind(await sha256Hex(token)).first()
  if (!row || row.expires_at < Date.now() || !row.active) throw new AppError('انتهت الجلسة، سجّل الدخول من جديد', 401)
  c.set('user', { id: row.id, username: row.username, full_name: row.full_name, role: row.role, must_change: row.must_change, wh_scope: row.wh_scope ? JSON.parse(row.wh_scope) : null })
  // must change the temporary password first
  if (row.must_change && !['/api/me', '/api/change-password', '/api/auth/logout'].includes(c.req.path))
    throw new AppError('يجب تغيير كلمة المرور المؤقتة أولاً', 403, { must_change: true })
  await next()
})

app.route('/api', me)
app.route('/api', admin)
app.route('/api', catalog)
app.route('/api', docs)
app.route('/api', prod)
app.route('/api/reports', reports)

app.all('/api/*', (c) => c.json({ error: 'المسار غير موجود' }, 404))

app.onError((e, c) => {
  const err = e instanceof AppError ? e : friendlyDbError(e)
  if (!(e instanceof AppError)) console.error('ERR', c.req.method, c.req.path, String((e as any)?.message || e))
  return c.json({ error: err.message, ...(err.extra || {}) }, err.status as any)
})

// ------------------------------------------------------------ SPA shell
const shell = (
  <html lang="ar" dir="rtl">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0" />
      <meta name="theme-color" content="#0f3d3e" />
      <title>Egyptian Traveler ERP</title>
      <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet" />
      <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap" rel="stylesheet" />
      <link href="/static/css/app.css?v=1" rel="stylesheet" />
    </head>
    <body>
      <div id="app"><div class="boot">جارِ التحميل…</div></div>
      <script src="https://cdn.jsdelivr.net/npm/axios@1.6.0/dist/axios.min.js"></script>
      <script src="https://cdn.jsdelivr.net/npm/jsbarcode@3.11.6/dist/JsBarcode.all.min.js"></script>
      <script src="/static/js/core.js?v=1"></script>
      <script src="/static/js/s_main.js?v=1"></script>
      <script src="/static/js/s_docs.js?v=1"></script>
      <script src="/static/js/s_docs2.js?v=1"></script>
      <script src="/static/js/s_prod.js?v=1"></script>
      <script src="/static/js/s_admin.js?v=1"></script>
    </body>
  </html>
)
app.get('/', (c) => c.html(shell))
app.get('*', (c) => (c.req.path.startsWith('/static/') ? c.notFound() : c.html(shell)))

export default app
