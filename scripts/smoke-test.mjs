// اختبار شامل للـ API. التشغيل: node scripts/smoke-test.mjs [base_url]
// يغيّر بيانات قاعدة البيانات المحلية -> بعده شغّل: npm run db:reset
import { readFileSync } from 'node:fs'
const BASE = process.argv[2] || 'http://localhost:3000'
const init = readFileSync(new URL('../.initial_admin_password.txt', import.meta.url), 'utf8').match(/password:\s*(\S+)/)[1]
let pass = 0, fail = 0
const ok = (c, m) => { if (c) { pass++; console.log('  ✓', m) } else { fail++; console.log('  ✗ FAIL:', m) } }

class Client {
  constructor(n) { this.n = n; this.cookie = '' }
  async req(method, path, body) {
    const r = await fetch(BASE + '/api' + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'erp', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined })
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0]
    let j = {}; try { j = await r.json() } catch {}
    return { s: r.status, ...j }
  }
  get = (p) => this.req('GET', p)
  post = (p, b) => this.req('POST', p, b || {})
  put = (p, b) => this.req('PUT', p, b || {})
  async login(u, p) { const r = await this.post('/auth/login', { username: u, password: p }); return r }
}
const PW = 'Test12345x'
const admin = new Client('admin')

console.log('# 1) تسجيل الدخول وتغيير كلمة المرور المؤقتة')
let r = await admin.login('admin', 'wrong'); ok(r.s === 401, 'كلمة مرور خاطئة تُرفض')
r = await admin.login('admin', init); ok(r.s === 200 && r.user.must_change === 1, 'دخول بالكلمة المؤقتة')
r = await admin.get('/items'); ok(r.s === 403 && r.must_change, 'منع باقي النظام قبل تغيير الكلمة')
r = await admin.post('/change-password', { old_password: init, new_password: 'short' }); ok(r.s === 400, 'كلمة مرور ضعيفة تُرفض')
r = await admin.post('/change-password', { old_password: init, new_password: PW }); ok(r.s === 200, 'تغيير كلمة المرور')
r = await admin.get('/me'); ok(r.user.must_change === 0 && r.developer.phone === '01014543845', 'بيانات المطوّر ظاهرة')
r = await fetch(BASE + '/api/items'); ok(r.status === 401, 'بدون جلسة = 401')
r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); ok(r.status === 403, 'حماية CSRF (بدون الهيدر)')

console.log('# 2) المستخدمون والصلاحيات')
const mk = async (username, role) => { const x = await admin.post('/users', { username, full_name: 'اختبار ' + username, role, password: PW }); ok(x.s === 200, 'إنشاء ' + username); const c = new Client(username); await c.login(username, PW); await c.post('/change-password', { old_password: PW, new_password: PW + 'z' }); await c.login(username, PW + 'z'); return c }
const sup = await mk('sup1', 'wh_supervisor'), keeper = await mk('keeper1', 'storekeeper'), viewer = await mk('view1', 'viewer'), ctl = await mk('ctl1', 'inv_controller')
r = await keeper.get('/users'); ok(r.s === 403, 'أمين المخزن لا يدير المستخدمين')
r = await viewer.post('/documents', { type: 'receipt', reason: 'purchase' }); ok(r.s === 403, 'المشاهد لا ينشئ مستندات')
r = await sup.put('/recipes/PP01/full', { lines: [] }); ok(r.s === 403, 'المشرف لا يعدّل الوصفات')

console.log('# 3) الأصناف والمستندات')
const L = await admin.get('/lookups')
ok(L.warehouses.length === 6 && L.models.length === 3 && L.colors.length === 10, 'المراجع: 6 مخازن، 3 موديلات، 10 ألوان')
const wh = Object.fromEntries(L.warehouses.map((w) => [w.code, w.id]))
const rawList = (await admin.get('/items?role=raw&limit=200')).items
const rawBatch = rawList.find((i) => i.track_batch && i.default_wh === wh.RAW)
ok(!!rawBatch, 'صنف خامة بتتبع دفعات: ' + rawBatch?.name)
const accList = (await admin.get('/items?role=accessory&limit=50')).items
const acc = accList.find((i) => i.default_wh === wh.ACC && i.unit === 'قطعة')
ok(!!acc, 'صنف اكسسوار: ' + acc?.name)

// إذن إضافة بدون رقم دفعة لصنف بدفعات
r = await keeper.post('/documents', { type: 'receipt', reason: 'purchase', wh_to: wh.RAW, lines: [{ item_id: rawBatch.id, qty: 10 }] }); ok(r.s === 400, 'دفعة مطلوبة للصنف المتتبَّع')
// كسر: كمية كسرية لصنف بالقطعة
r = await keeper.post('/documents', { type: 'receipt', reason: 'purchase', wh_to: wh.ACC, lines: [{ item_id: acc.id, qty: 1.5 }] }); ok(r.s === 400, 'كمية كسرية لصنف بالقطعة تُرفض')
// توريد صحيح
r = await keeper.post('/documents', { type: 'receipt', reason: 'purchase', wh_to: wh.RAW, party: 'مورد تجريبي', lines: [{ item_id: rawBatch.id, qty: 25.5, batch_no: 'B-001' }] }); ok(r.s === 200, 'إنشاء إذن توريد (مسودة)')
const d1 = r.id
r = await keeper.post(`/documents/${d1}/submit`); ok(r.s === 200 && !r.approved, 'أمين المخزن يرسل ولا يعتمد بنفسه')
r = await keeper.post(`/documents/${d1}/approve`); ok(r.s === 403, 'أمين المخزن لا يعتمد')
r = await sup.post(`/documents/${d1}/approve`); ok(r.s === 200, 'المشرف يعتمد')
let st = await admin.get(`/stock?item=${rawBatch.id}`); ok(st.stock.length === 1 && st.stock[0].qty === 25.5 && st.stock[0].batch_no === 'B-001', 'الرصيد 25.5 في الدفعة B-001')
r = await sup.post(`/documents/${d1}/approve`); ok(r.s >= 400, 'لا يمكن اعتماد المستند مرتين')

// رصيد افتتاحي = حسّاس
r = await keeper.post('/documents', { type: 'receipt', reason: 'opening', wh_to: wh.ACC, lines: [{ item_id: acc.id, qty: 100 }] }); const d2 = r.id
await keeper.post(`/documents/${d2}/submit`)
r = await sup.post(`/documents/${d2}/approve`); ok(r.s === 403, 'الرصيد الافتتاحي لا يعتمده إلا المدير')
r = await admin.post(`/documents/${d2}/approve`); ok(r.s === 200, 'المدير يعتمد الافتتاحي')

// صرف أكثر من الرصيد
r = await keeper.post('/documents', { type: 'issue', reason: 'sample', wh_from: wh.ACC, lines: [{ item_id: acc.id, qty: 101 }] }); const d3 = r.id
await keeper.post(`/documents/${d3}/submit`)
r = await sup.post(`/documents/${d3}/approve`); ok(r.s === 400, 'منع الرصيد السالب: ' + r.error)
st = await admin.get(`/stock?item=${acc.id}`); ok(st.stock[0].qty === 100, 'الرصيد لم يتغيّر بعد المحاولة الفاشلة')
r = await sup.get(`/documents/${d3}`); ok(r.document.status === 'submitted', 'المستند الفاشل رجع لحالة (مُرسل) وليس معلقاً')
await sup.post(`/documents/${d3}/reject`, { reason: 'الكمية أكبر من الرصيد' })
// صرف صحيح 30 + FIFO
r = await keeper.post('/documents', { type: 'issue', reason: 'sample', wh_from: wh.ACC, lines: [{ item_id: acc.id, qty: 30 }] }); const d4 = r.id
await keeper.post(`/documents/${d4}/submit`); r = await sup.post(`/documents/${d4}/approve`); ok(r.s === 200, 'صرف 30')
st = await admin.get(`/stock?item=${acc.id}`); ok(st.stock[0].qty === 70, 'الرصيد 70')
// مشرف لا يعتمد مستنداً أنشأه
r = await sup.post('/documents', { type: 'issue', reason: 'sample', wh_from: wh.ACC, lines: [{ item_id: acc.id, qty: 1 }] }); const d5 = r.id
r = await sup.post(`/documents/${d5}/submit`); r = await sup.post(`/documents/${d5}/approve`); ok(r.s === 403, 'لا يعتمد المستخدم مستنده بنفسه: ' + r.error)
await admin.post(`/documents/${d5}/reject`, { reason: 'اختبار' })
// تحويل
r = await keeper.post('/documents', { type: 'transfer', reason: 'transfer', wh_from: wh.ACC, wh_to: wh.BODY, lines: [{ item_id: acc.id, qty: 20 }] }); const d6 = r.id
await keeper.post(`/documents/${d6}/submit`); r = await sup.post(`/documents/${d6}/approve`); ok(r.s === 200, 'تحويل 20 بين مخزنين')
st = await admin.get(`/stock?item=${acc.id}`); ok(st.stock.reduce((a, x) => a + x.qty, 0) === 70 && st.stock.length === 2, 'مجموع الرصيد ثابت 70 على مخزنين')
// عكس
r = await sup.post(`/documents/${d6}/reverse`, { reason: 'x' }); ok(r.s === 403, 'العكس للمدير فقط')
r = await admin.post(`/documents/${d6}/reverse`, { reason: 'خطأ في التحويل' }); ok(r.s === 200, 'عكس التحويل')
st = await admin.get(`/stock?item=${acc.id}&wh=${wh.ACC}`); ok(st.stock[0].qty === 70, 'الرصيد رجع 70 في الاكسسوار')
r = await admin.post(`/documents/${d6}/reverse`, { reason: 'تاني' }); ok(r.s >= 400, 'لا يُعكس المستند مرتين')
r = await admin.get(`/stock/card/${acc.id}`); ok(r.moves.length >= 5, 'كارت الصنف به حركات: ' + r.moves.length)

console.log('# 4) الوصفات وأوامر الشغل والحجز')
const pv = await admin.get('/recipes/preview?model=PP01&color=' + encodeURIComponent('أسود') + '&qty=2')
ok(pv.lines.length > 0, 'وصفة PP01 أسود: ' + pv.lines.length + ' بند، ناقص: ' + pv.missing.length)
// ورد كل خامات الوصفة بمخزونها (رصيد افتتاحي من المدير)
const need = pv.lines.filter((l) => l.wh_id)
const items = {}
for (const l of need) items[l.item_id] = (await admin.get('/items/' + l.item_id)).item
const byWh = {}
for (const l of need) (byWh[l.wh_id] ||= []).push({ item_id: l.item_id, qty: Math.ceil(l.qty_req * 1.5) + 5, batch_no: items[l.item_id]?.track_batch ? 'OPEN-1' : undefined })
for (const [w, lines] of Object.entries(byWh)) {
  r = await admin.post('/documents', { type: 'receipt', reason: 'opening', wh_to: Number(w), lines }); ok(r.s === 200, 'رصيد افتتاحي لمخزن ' + w + ' (' + lines.length + ' سطر): ' + (r.error || ''))
  if (r.s === 200) { const s = await admin.post(`/documents/${r.id}/submit`); ok(s.approved === true, 'اعتماد تلقائي للمدير') }
}
r = await keeper.post('/work-orders', { model: 'PP01', color: 'أسود', qty_sets: 2 }); ok(r.s === 403, 'أمين المخزن لا ينشئ أمر شغل')
r = await sup.post('/work-orders', { model: 'PP01', color: 'أسود', qty_sets: 2 }); ok(r.s === 200, 'إنشاء أمر شغل ' + r.wo_no); const wo1 = r.id
let chk = await sup.get(`/work-orders/${wo1}/check`); ok(chk.can_release, 'الفحص: الرصيد يكفي')
r = await sup.post(`/work-orders/${wo1}/release`); ok(r.s === 200, 'إطلاق الأمر وحجز الخامات: ' + (r.error || r.reserved_lines))
r = await sup.post('/work-orders', { model: 'PP01', color: 'أسود', qty_sets: 100 }); const wo2 = r.id
r = await sup.post(`/work-orders/${wo2}/release`); ok(r.s === 400, 'منع إطلاق أمر ثانٍ لعدم كفاية المتاح (الحجز يعمل)')
const l0 = need[0]
const av = await admin.get(`/stock/available?item=${l0.item_id}&wh=${l0.wh_id}`); ok(av.reserved > 0 && av.available < av.qty, `المتاح (${av.available}) أقل من الرصيد (${av.qty}) بسبب الحجز ${av.reserved}`)
// صرف خامات خارج الأمر أكثر من المتاح (يتجاوز المحجوز)
r = await keeper.post('/documents', { type: 'issue', reason: 'sample', wh_from: l0.wh_id, lines: [{ item_id: l0.item_id, qty: av.qty, batch_no: undefined }] })
if (r.s === 200) { await keeper.post(`/documents/${r.id}/submit`); const a = await sup.post(`/documents/${r.id}/approve`); ok(a.s === 400, 'منع صرف يمسّ الخامات المحجوزة: ' + a.error) }
// صرف الخامات على الأمر
const idr = await keeper.get(`/work-orders/${wo1}/issue-draft`); ok(idr.lines.length === pv.lines.length, 'مسودة الصرف: ' + idr.lines.length + ' سطر')
for (const w of Object.keys(byWh)) {
  const lines = idr.lines.filter((x) => x.wh_id === Number(w)).map((x) => ({ item_id: x.item_id, qty: x.qty }))
  r = await keeper.post('/documents', { type: 'issue', reason: 'production', wh_from: Number(w), wo_id: wo1, lines }); ok(r.s === 200, 'إذن صرف للإنتاج مخزن ' + w + ': ' + (r.error || ''))
  await keeper.post(`/documents/${r.id}/submit`); const a = await sup.post(`/documents/${r.id}/approve`); ok(a.s === 200, 'اعتماد الصرف: ' + (a.error || ''))
}
let wd = (await admin.get(`/work-orders/${wo1}`)).work_order
ok(wd.materials.every((m) => m.qty_issued === m.qty_req && m.qty_reserved === 0), 'تم صرف كامل الخامات وصفرت الحجوزات')
r = await keeper.post(`/work-orders/${wo1}/stage`, { stage_code: 'PART', qty_done: 2 }); ok(r.s === 200, 'تسجيل مرحلة تصنيع الأجزاء')
r = await keeper.post(`/work-orders/${wo1}/stage`, { stage_code: 'PART', qty_done: 5 }); ok(r.s === 400, 'منع تجاوز كمية الأمر')
// المنتج التام
const fgd = await keeper.get(`/work-orders/${wo1}/fg-draft`); ok(fgd.lines.length === 3 && fgd.lines[0].qty === 2, 'مسودة المنتج التام: 3 مقاسات × 2')
r = await keeper.post('/documents', { type: 'receipt', reason: 'production_in', wh_to: fgd.wh_to, wo_id: wo1, lines: fgd.lines.slice(0, 2).map((x) => ({ item_id: x.item_id, qty: 2, batch_no: 'FG-1' })) }); const fg1 = r.id
await keeper.post(`/documents/${fg1}/submit`); r = await sup.post(`/documents/${fg1}/approve`); ok(r.s === 200, 'إدخال مقاسين فقط')
wd = (await admin.get(`/work-orders/${wo1}`)).work_order; ok(wd.status !== 'completed', 'الأمر لم يكتمل (مقاس ناقص)')
r = await keeper.post('/documents', { type: 'receipt', reason: 'production_in', wh_to: fgd.wh_to, wo_id: wo1, lines: [{ item_id: fgd.lines[2].item_id, qty: 2, batch_no: 'FG-1' }] }); const fg2 = r.id
await keeper.post(`/documents/${fg2}/submit`); r = await sup.post(`/documents/${fg2}/approve`); ok(r.s === 200, 'إدخال المقاس الثالث')
wd = (await admin.get(`/work-orders/${wo1}`)).work_order; ok(wd.status === 'completed', 'اكتمل الأمر تلقائياً بعد 3 مقاسات (طقمين) - الحالة: ' + wd.status)
// إدخال طقم كامل بكود الطقم
const setItem = (await admin.get('/items?role=fg_set&limit=5')).items[0]
r = await admin.post('/documents', { type: 'receipt', reason: 'other_in', wh_to: wh.FG, lines: [{ item_id: setItem.id, qty: 4, batch_no: 'S-1' }] }); ok(r.s === 200, 'إذن بكود طقم')
const sd = (await admin.get(`/documents/${r.id}`)).document; ok(sd.lines.length === 3 && sd.lines.every((x) => x.qty === 4), 'الطقم اتفك لـ 3 قطع (21/25/29) × 4')

console.log('# 5) الجرد')
r = await ctl.post('/counts', { wh_id: wh.ACC }); ok(r.s === 200, 'مراقب المخزون يبدأ جرد: ' + (r.error || r.count_no)); const cid = r.id
r = await keeper.get(`/counts/${cid}`); ok(r.blind && r.lines.every((x) => x.system_qty === null), 'الجرد أعمى لأمين المخزن')
const cl = (await ctl.get(`/counts/${cid}`)).lines
const target = cl.find((x) => x.item_id === acc.id)
ok(target && target.system_qty === 70, 'مراقب المخزون يرى رصيد النظام')
r = await keeper.post(`/counts/${cid}/enter`, { lines: cl.map((x) => ({ id: x.id, counted_qty: x.id === target.id ? 68 : x.system_qty })) }); ok(r.s === 200, 'إدخال كميات الجرد (النقص 2)')
r = await keeper.post(`/counts/${cid}/submit`); ok(r.s === 200, 'إرسال الجرد')
r = await sup.post(`/counts/${cid}/approve`); ok(r.s === 403, 'اعتماد الجرد للمدير فقط')
r = await admin.post(`/counts/${cid}/approve`); ok(r.s === 200 && r.adjusted === 1, 'اعتماد الجرد وتسوية فرق واحد: ' + (r.error || ''))
st = await admin.get(`/stock?item=${acc.id}&wh=${wh.ACC}`); ok(st.stock[0].qty === 68, 'الرصيد بعد التسوية 68')

console.log('# 6) الوصفات الكاملة (المدير)')
const exItem = need[0]
r = await admin.put('/recipes/PP01/full', { lines: [{ item_id: exItem.item_id, qty_set: 1, qty_sizes: { 21: 1, 25: 2 } }] }); ok(r.s === 200, 'حفظ وصفة شاملة')
r = await admin.get('/recipes/PP01/full'); ok(r.lines.length === 1 && r.lines[0].qty_sizes['25'] === 2, 'قراءة الوصفة بعد الحفظ')
r = await admin.put('/recipes/PP01/full', { lines: [{ item_id: exItem.item_id, qty_set: 0 }] }); ok(r.s === 400, 'منع بند بكمية صفر')

console.log('# 7) التقارير والإدارة')
for (const p of ['/reports/dashboard', '/reports/below-min', '/reports/stock-summary', '/reports/reservations', '/reports/movements', '/reports/wo-progress', '/reports/batch-stock', '/reports/audit', '/approvals', '/audit', '/settings', '/export/meta']) { const x = await admin.get(p); ok(x.s === 200, 'GET ' + p) }
r = await viewer.get('/reports/dashboard'); ok(r.s === 200, 'المشاهد يرى لوحة المتابعة')
r = await keeper.get('/reports/movements'); ok(r.s === 403, 'أمين المخزن لا يرى تقارير الحركة')
r = await viewer.get('/audit'); ok(r.s === 403, 'المشاهد لا يرى سجل التدقيق')
r = await admin.post('/auth/logout'); r = await admin.get('/me'); ok(r.s === 401, 'تسجيل الخروج يلغي الجلسة')

console.log(`\nالنتيجة: ${pass} نجح، ${fail} فشل`)
process.exit(fail ? 1 : 0)
