/* Egyptian Traveler ERP - frontend core (vanilla JS, RTL) */
'use strict'
const S = { user: null, L: null, dev: null, badge: 0 }
const $ = (s, r = document) => r.querySelector(s)
const $$ = (s, r = document) => [...r.querySelectorAll(s)]
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const fmt = (n, d = 3) => (n == null || n === '' ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }))
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' })
const dt = (s) => (s ? String(s).replace('T', ' ').slice(0, 16) : '')
const STATUS = { draft: 'مسودة', submitted: 'بانتظار الاعتماد', approved: 'معتمد', rejected: 'مرفوض', cancelled: 'ملغي', released: 'مُطلق', in_progress: 'قيد التنفيذ', completed: 'مكتمل', counting: 'قيد الجرد' }
const ITEM_ROLE = { raw: 'خامة', accessory: 'اكسسوار', semi: 'نصف مصنع', body: 'جسم', fg_piece: 'منتج تام (قطعة)', fg_set: 'منتج تام (طقم)', tool: 'أدوات ومهمات' }
const badge = (st) => `<span class="badge ${esc(st)}">${esc(STATUS[st] || st)}</span>`
const can = (p) => !!S.user && (S.user.perms.includes('*') || S.user.perms.includes(p))
const isAdmin = () => S.user?.role === 'admin'
const opts = (arr, val, lab, sel, blank) => (blank != null ? `<option value="">${esc(blank)}</option>` : '') + arr.map((x) => `<option value="${esc(x[val])}" ${String(x[val]) === String(sel) ? 'selected' : ''}>${esc(typeof lab === 'function' ? lab(x) : x[lab])}</option>`).join('')
const whName = (id) => S.L.warehouses.find((w) => w.id == id)?.name || ''
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms) } }
const qs = (o) => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')

// ---------------------------------------------------------------- API
const http = axios.create({ baseURL: '/api', headers: { 'X-Requested-With': 'erp' }, withCredentials: true })
async function call(method, url, data) {
  try { return (await http.request({ method, url, data })).data } catch (e) {
    const d = e.response?.data
    const err = new Error(d?.error || 'تعذّر الاتصال بالخادم، تأكد من الإنترنت')
    err.status = e.response?.status; err.data = d
    if (err.status === 401 && S.user && !url.includes('/auth/')) { S.user = null; toast('انتهت الجلسة، سجّل الدخول من جديد', 'err'); renderLogin() }
    throw err
  }
}
const GET = (u, p) => call('get', p ? `${u}?${qs(p)}` : u)
const POST = (u, d) => call('post', u, d || {})
const PUT = (u, d) => call('put', u, d || {})
const DEL = (u) => call('delete', u)

// ---------------------------------------------------------------- UI helpers
function toast(msg, kind = 'ok') {
  let box = $('#toasts'); if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box) }
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; box.appendChild(t)
  setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3000)
}
function modal({ title, body, footer, wide, onClose }) {
  const ov = document.createElement('div'); ov.className = 'ov no-print'
  ov.innerHTML = `<div class="md ${wide ? 'wide' : ''}"><header><span>${esc(title)}</span><button class="x" aria-label="إغلاق">×</button></header><div class="bd"></div>${footer ? '<footer></footer>' : ''}</div>`
  const bd = $('.bd', ov); if (typeof body === 'string') bd.innerHTML = body; else bd.appendChild(body)
  const close = () => { ov.remove(); onClose && onClose() }
  $('.x', ov).onclick = close
  ov.addEventListener('mousedown', (e) => { if (e.target === ov && !wide) close() })
  if (footer) { const f = $('footer', ov); footer.forEach((b) => { const el = document.createElement('button'); el.className = 'btn ' + (b.cls || ''); el.innerHTML = b.label; el.onclick = async () => { if (b.close) return close(); el.disabled = true; try { const r = await b.fn(ov, close); if (r !== false && b.autoclose !== false) close() } catch (e) { toast(e.message, 'err') } finally { el.disabled = false } }; f.appendChild(el) }) }
  document.body.appendChild(ov)
  const first = $('input:not([type=hidden]),select,textarea', bd); first && setTimeout(() => first.focus(), 50)
  return { el: ov, close, bd }
}
const confirmBox = (msg, okLabel = 'تأكيد', cls = 'pri') => new Promise((res) => { let done = false; const m = modal({ title: 'تأكيد', body: `<p style="margin:0">${esc(msg)}</p>`, onClose: () => !done && res(false), footer: [{ label: okLabel, cls, fn: () => { done = true; res(true) } }, { label: 'إلغاء', close: true }] }) })
const promptBox = (title, label, def = '', required = true) => new Promise((res) => { let done = false; modal({ title, body: `<label class="f">${esc(label)}</label><input class="inp" id="pb-v" value="${esc(def)}">`, onClose: () => !done && res(null), footer: [{ label: 'تأكيد', cls: 'pri', fn: (ov) => { const v = $('#pb-v', ov).value.trim(); if (required && !v) { toast('هذا الحقل مطلوب', 'err'); return false } done = true; res(v) } }, { label: 'إلغاء', close: true }] }) })
/** تنفيذ إجراء مع تعطيل الزر ومنع الضغط المزدوج */
async function act(btn, fn, okMsg) {
  if (btn) { if (btn.disabled) return; btn.disabled = true }
  try { const r = await fn(); if (okMsg) toast(okMsg); return r } catch (e) { toast(e.message, 'err'); return undefined } finally { if (btn) btn.disabled = false }
}

/** مربع بحث/اختيار صنف مع دعم الباركود (Enter على كود مطابق) */
function itemPicker(host, { params = {}, onPick, placeholder = 'ابحث بالاسم أو الكود أو امسح الباركود…', keep = false }) {
  host.innerHTML = `<div class="pick"><input class="inp" placeholder="${esc(placeholder)}" autocomplete="off"><div class="pick-list" hidden></div></div>`
  const inp = $('input', host), list = $('.pick-list', host)
  let items = [], hl = -1
  const draw = () => { list.hidden = !items.length && !inp.value.trim(); list.innerHTML = items.length ? items.map((it, i) => `<div data-i="${i}" class="${i === hl ? 'hl' : ''}"><span class="code">${esc(it.code)}</span><span>${esc(it.name)}</span><small>${esc(it.unit)}${it.qty != null ? ' · رصيد ' + fmt(it.qty) : ''}</small></div>`).join('') : '<div class="mut">لا توجد نتائج</div>' }
  const search = debounce(async () => { const q = inp.value.trim(); if (!q) { items = []; list.hidden = true; return } try { items = (await GET('/items', { ...params, q, limit: 15 })).items; hl = items.length ? 0 : -1; draw() } catch (e) { toast(e.message, 'err') } }, 220)
  const pick = (it) => { onPick(it); list.hidden = true; items = []; if (!keep) inp.value = ''; else inp.value = it.name; inp.focus() }
  inp.addEventListener('input', search)
  inp.addEventListener('keydown', async (e) => {
    if (e.key === 'ArrowDown') { hl = Math.min(items.length - 1, hl + 1); draw(); e.preventDefault() }
    else if (e.key === 'ArrowUp') { hl = Math.max(0, hl - 1); draw(); e.preventDefault() }
    else if (e.key === 'Enter') {
      e.preventDefault(); const q = inp.value.trim(); if (!q) return
      try { const r = await GET('/items/by-code/' + encodeURIComponent(q)); if (r.item.active) return pick(r.item) } catch { /* not a code */ }
      if (items[hl]) pick(items[hl])
    } else if (e.key === 'Escape') list.hidden = true
  })
  list.addEventListener('mousedown', (e) => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); pick(items[+d.dataset.i]) } })
  inp.addEventListener('blur', () => setTimeout(() => (list.hidden = true), 150))
  return { focus: () => inp.focus(), input: inp }
}

// ---------------------------------------------------------------- printing
function printLabels(list, copies = 1) {
  const w = S.L.settings.label_w || 50, h = S.L.settings.label_h || 30
  const parts = []
  for (const it of list) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    try { JsBarcode(svg, it.code, { format: 'CODE128', height: Math.max(20, h * 1.0), width: 1.6, fontSize: 12, margin: 0, displayValue: true }) } catch { continue }
    for (let i = 0; i < copies; i++) parts.push(`<div class="lb"><div class="nm">${esc(it.name)}</div>${svg.outerHTML}${it.extra ? `<div class="ex">${esc(it.extra)}</div>` : ''}</div>`)
  }
  if (!parts.length) return toast('لا توجد ملصقات للطباعة', 'err')
  const html = `<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>ملصقات</title><style>@page{size:${w}mm ${h}mm;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Tahoma,Arial,sans-serif}.lb{width:${w}mm;height:${h}mm;padding:1.5mm 2mm;page-break-after:always;overflow:hidden;text-align:center;display:flex;flex-direction:column;justify-content:center;align-items:center}.nm{font-size:8pt;font-weight:700;line-height:1.15;max-height:${Math.round(h * 0.32)}mm;overflow:hidden}.ex{font-size:7pt}svg{max-width:100%;height:${Math.round(h * 0.5)}mm}</style></head><body>${parts.join('')}<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`
  const win = window.open('', '_blank')
  if (!win) return toast('اسمح بالنوافذ المنبثقة للطباعة', 'err')
  win.document.write(html); win.document.close()
}
const printPage = () => window.print()
function downloadCSV(name, head, rows) {
  const e = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const csv = '\ufeff' + [head, ...rows].map((r) => r.map(e).join(',')).join('\r\n')
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = name; a.click()
}

// ---------------------------------------------------------------- router
const ROUTES = []
const route = (re, fn, perm) => ROUTES.push({ re, fn, perm })
const go = (h) => { if (location.hash === h) render(); else location.hash = h }
const main = () => $('#main')
async function render() {
  if (!S.user) return
  const full = (location.hash || '#/').slice(1) || '/'
  const path = full.split('?')[0]
  S.q = Object.fromEntries(new URLSearchParams(full.split('?')[1] || ''))
  for (const r of ROUTES) {
    const m = path.match(r.re)
    if (!m) continue
    if (r.perm && !can(r.perm)) { main().innerHTML = '<div class="card empty">لا تملك صلاحية عرض هذه الصفحة</div>'; return }
    markNav(path)
    main().innerHTML = '<div class="empty"><i class="fas fa-spinner fa-spin"></i> جارِ التحميل…</div>'
    try { await r.fn(main(), ...m.slice(1)) } catch (e) { main().innerHTML = `<div class="card note bad">${esc(e.message)}</div>` }
    window.scrollTo(0, 0); closeMenu()
    return
  }
  main().innerHTML = '<div class="card empty">الصفحة غير موجودة</div>'
}
window.addEventListener('hashchange', render)

// ---------------------------------------------------------------- shell
const NAV = [
  ['#/', 'fa-gauge-high', 'لوحة المتابعة', 'view'],
  ['sec', 'المخازن'],
  ['#/items', 'fa-boxes-stacked', 'الأصناف', 'view'],
  ['#/stock', 'fa-warehouse', 'أرصدة المخازن', 'view'],
  ['#/docs', 'fa-file-lines', 'المستندات المخزنية', 'view'],
  ['#/approvals', 'fa-clipboard-check', 'الاعتمادات', 'doc.approve', true],
  ['#/counts', 'fa-list-check', 'الجرد', 'view'],
  ['sec', 'الإنتاج'],
  ['#/wo', 'fa-industry', 'أوامر الشغل', 'view'],
  ['#/recipes', 'fa-book-open', 'الوصفات (BOM)', 'recipes.view'],
  ['sec', 'التقارير'],
  ['#/reports', 'fa-chart-column', 'التقارير', 'reports'],
  ['sec', 'النظام'],
  ['#/users', 'fa-users-gear', 'المستخدمون والصلاحيات', '*'],
  ['#/settings', 'fa-sliders', 'الإعدادات والنسخ الاحتياطي', '*'],
  ['#/audit', 'fa-user-shield', 'سجل التدقيق', 'audit.view'],
  ['#/about', 'fa-circle-info', 'عن النظام والمطوّر', 'view'],
]
function markNav(path) {
  $$('.side a.nav').forEach((a) => { const h = a.getAttribute('href').slice(1); a.classList.toggle('on', h === '/' ? path === '/' : path === h || path.startsWith(h + '/')) })
}
const closeMenu = () => { $('.side')?.classList.remove('open'); $('.scrim')?.classList.remove('show') }
async function refreshBadge() {
  if (!can('doc.approve')) return
  try { const r = await GET('/approvals'); S.badge = r.counts; const b = $('#badge-appr'); if (b) { b.textContent = r.counts; b.hidden = !r.counts } } catch { /* ignore */ }
}
function renderShell() {
  const nav = NAV.filter((n) => n[0] === 'sec' || n[3] === '*' ? (n[0] === 'sec' || isAdmin()) : can(n[3]))
  // remove section headings that have no items after them
  const clean = nav.filter((n, i) => n[0] !== 'sec' || (nav[i + 1] && nav[i + 1][0] !== 'sec'))
  $('#app').innerHTML = `
  <header class="topbar no-print">
    <button class="iconbtn" id="menu-btn" aria-label="القائمة"><i class="fas fa-bars"></i></button>
    <div class="brand"><i class="fas fa-suitcase-rolling"></i><span>${esc(S.L.settings.company_name || 'Egyptian Traveler')}</span></div>
    <div class="grow"></div>
    <input class="scan" id="scan" placeholder="امسح الباركود أو اكتب الكود" autocomplete="off">
    <div class="who" id="who-btn" title="حسابي"><span class="nm">${esc(S.user.full_name)}</span><small>${esc(S.user.role_label)}</small></div>
    <button class="iconbtn" id="logout-btn" title="تسجيل الخروج"><i class="fas fa-right-from-bracket"></i></button>
  </header>
  <div class="layout">
    <nav class="side no-print">${clean.map((n) => n[0] === 'sec' ? `<div class="sec">${esc(n[1])}</div>` : `<a class="nav" href="${n[0]}"><i class="fas ${n[1]}"></i><span>${esc(n[2])}</span>${n[4] ? '<span class="badge-n" id="badge-appr" hidden></span>' : ''}</a>`).join('')}
      <div class="devnote">${esc(S.dev.system)} v${esc(S.dev.version)}<br>تطوير: ${esc(S.dev.name)}<br><a href="tel:${esc(S.dev.phone)}" dir="ltr">${esc(S.dev.phone)}</a></div>
    </nav>
    <div class="scrim no-print"></div>
    <main id="main"></main>
  </div>`
  $('#menu-btn').onclick = () => { $('.side').classList.toggle('open'); $('.scrim').classList.toggle('show') }
  $('.scrim').onclick = closeMenu
  $('#logout-btn').onclick = async () => { try { await POST('/auth/logout') } catch { /* ignore */ } S.user = null; location.hash = ''; renderLogin() }
  $('#who-btn').onclick = changePasswordDialog
  $('#scan').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return
    const v = e.target.value.trim(); if (!v) return
    try { const r = await GET('/items/by-code/' + encodeURIComponent(v)); e.target.value = ''; go('#/item/' + r.item.id) } catch { go('#/items?q=' + encodeURIComponent(v)); e.target.value = '' }
  })
  refreshBadge()
}

// ---------------------------------------------------------------- auth screens
function renderLogin() {
  $('#app').innerHTML = `<div class="login-wrap"><form class="login" id="lf"><div class="logo"><i class="fas fa-suitcase-rolling"></i></div><h1>Egyptian Traveler</h1><div class="sub">نظام إدارة المخازن والإنتاج</div>
    <div class="fld"><label class="f">اسم المستخدم</label><input class="inp" id="lu" autocomplete="username" autocapitalize="off" required></div>
    <div class="fld"><label class="f">كلمة المرور</label><input class="inp" id="lp" type="password" autocomplete="current-password" required></div>
    <button class="btn pri lg" style="width:100%;justify-content:center" id="lb">دخول</button>
    <div class="dev">تطوير وتشغيل: ${esc(S.dev?.name || 'م/ باسل أشرف')} — <span dir="ltr">${esc(S.dev?.phone || '01014543845')}</span></div></form></div>`
  $('#lu').focus()
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); const b = $('#lb')
    await act(b, async () => { const r = await POST('/auth/login', { username: $('#lu').value, password: $('#lp').value }); await boot() })
  }
}
function forceChangeScreen() {
  $('#app').innerHTML = `<div class="login-wrap"><form class="login" id="cf"><div class="logo"><i class="fas fa-key"></i></div><h1>تغيير كلمة المرور</h1><div class="sub">هذه كلمة مرور مؤقتة. اختر كلمة مرور جديدة لا تقل عن 8 أحرف وتحتوي حروفاً وأرقاماً.</div>
    <div class="fld"><label class="f">كلمة المرور الحالية (المؤقتة)</label><input class="inp" id="o" type="password" required></div>
    <div class="fld"><label class="f">كلمة المرور الجديدة</label><input class="inp" id="n1" type="password" autocomplete="new-password" required></div>
    <div class="fld"><label class="f">تأكيد كلمة المرور الجديدة</label><input class="inp" id="n2" type="password" autocomplete="new-password" required></div>
    <button class="btn pri lg" style="width:100%;justify-content:center" id="cb">حفظ ومتابعة</button></form></div>`
  $('#cf').onsubmit = async (e) => {
    e.preventDefault()
    if ($('#n1').value !== $('#n2').value) return toast('كلمتا المرور غير متطابقتين', 'err')
    await act($('#cb'), async () => { await POST('/change-password', { old_password: $('#o').value, new_password: $('#n1').value }); toast('تم تغيير كلمة المرور'); await boot() })
  }
}
function changePasswordDialog() {
  modal({ title: 'حسابي', body: `<p class="mut" style="margin-top:0"><b>${esc(S.user.full_name)}</b> — ${esc(S.user.role_label)} (${esc(S.user.username)})</p><h3>تغيير كلمة المرور</h3>
    <div class="fld"><label class="f">الحالية</label><input class="inp" id="o" type="password"></div><div class="fld"><label class="f">الجديدة</label><input class="inp" id="n" type="password"></div>`,
    footer: [{ label: 'حفظ', cls: 'pri', fn: async (ov) => { await POST('/change-password', { old_password: $('#o', ov).value, new_password: $('#n', ov).value }); toast('تم تغيير كلمة المرور') } }, { label: 'إغلاق', close: true }] })
}

async function boot() {
  try {
    const me = await GET('/me'); S.user = me.user; S.dev = me.developer
    if (S.user.must_change) return forceChangeScreen()
    S.L = await GET('/lookups')
    renderShell()
    if (!location.hash) location.hash = '#/'
    render()
  } catch (e) {
    if (!S.dev) S.dev = { name: 'م/ باسل أشرف', phone: '01014543845' }
    if (e.status === 403 && e.data?.must_change) { try { const m = await GET('/me'); S.user = m.user; S.dev = m.developer } catch {} return forceChangeScreen() }
    renderLogin()
  }
}
window.addEventListener('DOMContentLoaded', boot)
