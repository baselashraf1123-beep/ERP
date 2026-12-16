/* Recipes, reports, users, settings, audit, about */

// ------------------------------------------------------------ recipes
route(/^\/recipes$/, async (el) => {
  const model = S.q.model || S.L.models[0].code
  const kind = S.q.kind || 'full'
  const r = await GET(`/recipes/${model}/${kind}`)
  const lines = r.lines.map((l) => ({ item_id: l.item_id, family_id: l.family_id, label: l.item_id ? `${l.code} - ${l.item_name}` : `مجموعة ألوان: ${l.family_name} (${l.members} لون)`, unit: l.item_unit || l.family_unit || '', qty_set: l.qty_set || 0, s21: l.qty_sizes['21'] || 0, s25: l.qty_sizes['25'] || 0, s29: l.qty_sizes['29'] || 0, notes: l.notes || '' }))
  const edit = isAdmin()
  const tab = (k, t) => `<a class="${kind === k ? 'on' : ''}" href="#/recipes?model=${model}&kind=${k}">${t}</a>`
  el.innerHTML = `<h1 class="pt"><i class="fas fa-book-open"></i> الوصفات (قوائم المواد BOM) <span class="sp"></span><button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة</button></h1>
  <div class="tabs">${S.L.models.map((m) => `<a class="${m.code === model ? 'on' : ''}" href="#/recipes?model=${m.code}&kind=${kind}">${esc(m.code)}</a>`).join('')}</div>
  <div class="tabs" style="border:0">${tab('full', 'الوصفة المعيارية الشاملة للطقم')}${tab('issue', 'وصفة صرف نصف المصنع (من ملف BOM)')}</div>
  <div class="note info">${kind === 'full' ? 'أدخل هنا كل خامات واكسسوارات <b>الطقم الواحد</b> (الكمية لكل طقم، أو لكل مقاس على حدة). تُضاف لأمر الشغل مع وصفة الصرف عند الإطلاق، وتُضرب في عدد الأطقم. الأصناف التي بألوان متعددة اختر لها «مجموعة ألوان» فيُختار اللون تلقائياً من لون أمر الشغل.' : 'هذه وصفة الصرف من مخزن نصف المصنع كما وردت في ملف BOM (طقم واحد). ' + (edit ? 'يمكنك تعديلها.' : '')}${edit ? '' : ' <b>التعديل للمدير فقط.</b>'}</div>
  <div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>الصنف</th><th>الوحدة</th><th class="n">لكل طقم (مشترك)</th><th class="n">مقاس 21</th><th class="n">مقاس 25</th><th class="n">مقاس 29</th><th class="n">إجمالي/طقم</th><th>ملاحظة</th>${edit ? '<th></th>' : ''}</tr></thead><tbody id="rl"></tbody></table></div>
   ${edit ? `<div class="no-print" style="margin-top:12px"><div class="grid g2"><div><label class="f">إضافة صنف محدد</label><div id="pk-item"></div></div><div><label class="f">إضافة مجموعة ألوان (يُحدَّد اللون من أمر الشغل)</label><div class="pick"><input class="inp" id="fam-q" placeholder="ابحث باسم الخامة…" autocomplete="off"><div class="pick-list" id="fam-list" hidden></div></div></div></div>
   <div class="btns" style="margin-top:12px"><button class="btn pri lg" id="r-save"><i class="fas fa-floppy-disk"></i> حفظ الوصفة</button><button class="btn" id="r-prev"><i class="fas fa-eye"></i> معاينة لأمر شغل</button></div>` : ''}</div>
  ${r.recipe ? `<div class="sm mut">الإصدار ${r.recipe.version} · آخر تعديل ${esc(dt(r.recipe.updated_at))}</div>` : ''}`
  const num = (v) => `<span>${fmt(v)}</span>`
  const draw = () => {
    $('#rl').innerHTML = lines.map((l, i) => `<tr class="recipe-line"><td>${i + 1}</td><td>${esc(l.label)}</td><td>${esc(l.unit)}</td>
     ${['qty_set', 's21', 's25', 's29'].map((k) => `<td class="n">${edit ? `<input class="inp num" style="width:84px" type="number" min="0" step="any" data-i="${i}" data-k="${k}" value="${l[k] || ''}">` : (l[k] ? fmt(l[k]) : '')}</td>`).join('')}
     <td class="n b" id="tot-${i}">${fmt((+l.qty_set || 0) + (+l.s21 || 0) + (+l.s25 || 0) + (+l.s29 || 0))}</td>
     <td>${edit ? `<input class="inp" data-i="${i}" data-k="notes" value="${esc(l.notes)}">` : esc(l.notes)}</td>${edit ? `<td><button class="btn sm bad" data-del="${i}"><i class="fas fa-trash"></i></button></td>` : ''}</tr>`).join('') || `<tr><td colspan="10" class="empty">${kind === 'full' ? 'لا توجد وصفة شاملة بعد — أضف خامات الطقم من الأسفل' : 'لا توجد بنود'}</td></tr>`
    $$('#rl input[data-k]').forEach((i) => (i.oninput = () => { const l = lines[+i.dataset.i]; l[i.dataset.k] = i.dataset.k === 'notes' ? i.value : +i.value; const t = $('#tot-' + i.dataset.i); if (t) t.textContent = fmt((+l.qty_set || 0) + (+l.s21 || 0) + (+l.s25 || 0) + (+l.s29 || 0)) }))
    $$('#rl [data-del]').forEach((b) => (b.onclick = () => { lines.splice(+b.dataset.del, 1); draw() }))
  }
  draw()
  if (!edit) return
  itemPicker($('#pk-item'), { onPick: (it) => { if (lines.some((l) => l.item_id === it.id)) return toast('الصنف موجود بالفعل في الوصفة', 'err'); lines.push({ item_id: it.id, family_id: null, label: `${it.code} - ${it.name}`, unit: it.unit, qty_set: 1, s21: 0, s25: 0, s29: 0, notes: '' }); draw() } })
  const fq = $('#fam-q'), fl = $('#fam-list'); let fams = []
  fq.oninput = debounce(async () => { const q = fq.value.trim(); if (!q) { fl.hidden = true; return } fams = (await GET('/families', { q })).families || []; fl.innerHTML = fams.map((f, i) => `<div data-i="${i}"><span>${esc(f.name)}</span><small>${f.members} لون · ${esc(f.unit || '')}</small></div>`).join('') || '<div class="mut">لا توجد نتائج</div>'; fl.hidden = false })
  fl.onmousedown = (e) => { const d = e.target.closest('[data-i]'); if (!d) return; e.preventDefault(); const f = fams[+d.dataset.i]; if (lines.some((l) => l.family_id === f.id)) return toast('المجموعة موجودة بالفعل', 'err'); lines.push({ item_id: null, family_id: f.id, label: `مجموعة ألوان: ${f.name} (${f.members} لون)`, unit: f.unit || '', qty_set: 1, s21: 0, s25: 0, s29: 0, notes: '' }); fq.value = ''; fl.hidden = true; draw() }
  fq.onblur = () => setTimeout(() => (fl.hidden = true), 150)
  $('#r-save').onclick = (e) => act(e.currentTarget, async () => {
    await PUT(`/recipes/${model}/${kind}`, { lines: lines.map((l) => ({ item_id: l.item_id, family_id: l.family_id, qty_set: +l.qty_set || 0, qty_sizes: { 21: +l.s21 || 0, 25: +l.s25 || 0, 29: +l.s29 || 0 }, notes: l.notes })) })
    render()
  }, 'تم حفظ الوصفة')
  $('#r-prev').onclick = () => modal({ title: 'معاينة الخامات لأمر شغل', body: `<div class="row"><div class="fld"><label class="f">اللون</label><select class="inp" id="pv-c">${opts(S.L.colors, 'name', 'name', '')}</select></div><div class="fld"><label class="f">عدد الأطقم</label><input class="inp num" id="pv-q" type="number" value="100" min="1"></div><button class="btn pri" id="pv-go">معاينة</button></div><div id="pv-out" style="margin-top:12px"></div>`, wide: true, footer: [{ label: 'إغلاق', close: true }] })
  document.addEventListener('click', async function h(ev) {
    if (ev.target.id !== 'pv-go') return
    const out = $('#pv-out'); out.textContent = '...'
    try { const x = await GET('/recipes/preview', { model, color: $('#pv-c').value, qty: $('#pv-q').value })
      out.innerHTML = `${x.missing.length ? `<div class="note bad"><b>ناقص/غير معرّف:</b><br>${x.missing.map(esc).join('<br>')}</div>` : ''}<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>المخزن</th><th>المصدر</th><th class="n">المطلوب</th></tr></thead><tbody>${x.lines.map((l) => `<tr><td><span class="code">${esc(l.code)}</span> ${esc(l.name)}</td><td class="sm">${esc(whName(l.wh_id))}</td><td class="sm">${l.src === 'full' ? 'شاملة' : 'صرف'}</td><td class="n b">${fmt(l.qty_req)} ${esc(l.unit)}</td></tr>`).join('')}</tbody></table></div>` } catch (err) { out.innerHTML = `<div class="note bad">${esc(err.message)}</div>` }
    if (!document.body.contains($('#pv-go'))) document.removeEventListener('click', h)
  })
}, 'recipes.view')

// ------------------------------------------------------------ reports
route(/^\/reports$/, async (el) => {
  const tab = S.q.tab || 'below'
  const T = [['below', 'تحت الحد الأدنى'], ['summary', 'ملخص الأرصدة'], ['moves', 'حركة المخازن'], ['resv', 'الحجوزات'], ['wo', 'تقدّم الإنتاج'], ['batch', 'الدفعات']]
  el.innerHTML = `<h1 class="pt"><i class="fas fa-chart-column"></i> التقارير <span class="sp"></span><button class="btn" id="r-csv"><i class="fas fa-file-csv"></i> تصدير</button><button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة</button></h1>
  <div class="tabs no-print">${T.map(([k, t]) => `<a class="${tab === k ? 'on' : ''}" href="#/reports?tab=${k}">${t}</a>`).join('')}</div><div id="rep"></div>`
  const box = $('#rep'); let csv = { head: [], rows: [] }
  const table = (head, rows, cells, empty = 'لا توجد بيانات') => { csv = { head, rows: rows.map(cells) }; return `<div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r).map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}" class="empty">${empty}</td></tr>`}</tbody></table></div></div>` }
  if (tab === 'below') { const r = await GET('/reports/below-min'); box.innerHTML = table(['الكود', 'الصنف', 'الوحدة', 'الرصيد', 'الحد الأدنى'], r.rows, (x) => [x.code, x.name, x.unit, fmt(x.qty), fmt(x.min_qty)], 'لا توجد أصناف تحت الحد الأدنى (تأكد من ضبط الحد الأدنى للأصناف)') }
  else if (tab === 'summary') { const r = await GET('/reports/stock-summary'); box.innerHTML = table(['المجموعة', 'الاسم', 'عدد الأصناف بالرصيد', 'إجمالي الكميات'], r.rows, (x) => [x.gcode, x.gname, fmt(x.items, 0), fmt(x.qty)]) }
  else if (tab === 'resv') { const r = await GET('/reports/reservations'); box.innerHTML = table(['أمر الشغل', 'الموديل / اللون', 'الصنف', 'المخزن', 'المطلوب', 'المصروف', 'المحجوز'], r.rows, (x) => [x.wo_no, `${x.model} ${x.color}`, `${x.code} ${x.name}`, x.wh_name, fmt(x.qty_req), fmt(x.qty_issued), fmt(x.qty_reserved)], 'لا توجد حجوزات') }
  else if (tab === 'wo') { const r = await GET('/reports/wo-progress'); box.innerHTML = table(['الأمر', 'الموديل', 'اللون', 'الأطقم', 'الحالة', 'خامات مصروفة %', 'قطع تامة مستلمة'], r.rows, (x) => [x.wo_no, x.model, x.color, fmt(x.qty_sets, 0), STATUS[x.status], x.req ? Math.round((x.issued / x.req) * 100) + '%' : '-', fmt(x.fg_pieces, 0)]) }
  else if (tab === 'batch') { const r = await GET('/reports/batch-stock'); box.innerHTML = table(['الكود', 'الصنف', 'الدفعة', 'تاريخ الاستلام', 'المورد', 'المخزن', 'الكمية'], r.rows, (x) => [x.code, x.name, x.batch_no, x.received_date, x.supplier || '', x.wh_name, fmt(x.qty)], 'لا توجد دفعات بالرصيد') }
  else if (tab === 'moves') {
    const f = { from: S.q.from || '', to: S.q.to || '', wh: '', type: '' }
    box.innerHTML = `<div class="filters no-print"><input class="inp" type="date" id="m-from"><input class="inp" type="date" id="m-to"><select class="inp" id="m-wh">${opts(S.L.warehouses, 'id', 'name', '', 'كل المخازن')}</select><select class="inp" id="m-type"><option value="">كل الأنواع</option>${S.L.doc_types.map((t) => `<option value="${t.key}">${esc(t.label)}</option>`).join('')}</select></div><div id="m-out"></div>`
    const load = async () => { const r = await GET('/reports/movements', f); $('#m-out').innerHTML = table(['التاريخ', 'المستند', 'النوع', 'الكود', 'الصنف', 'المخزن', 'الدفعة', 'الكمية'], r.rows, (x) => [x.move_date, x.doc_no, typeLabel(x.type), x.code, x.name, x.wh_name, x.batch_no || '', (x.qty > 0 ? '+' : '') + fmt(x.qty)], 'لا توجد حركات في هذه الفترة') }
    ;[['from', 'm-from'], ['to', 'm-to'], ['wh', 'm-wh'], ['type', 'm-type']].forEach(([k, id]) => ($('#' + id).onchange = (e) => { f[k] = e.target.value; load() }))
    await load()
  }
  $('#r-csv').onclick = () => downloadCSV(`report-${tab}.csv`, csv.head, csv.rows)
})

// ------------------------------------------------------------ users (admin)
route(/^\/users$/, async (el) => {
  if (!isAdmin()) { el.innerHTML = '<div class="card empty">للمدير فقط</div>'; return }
  const r = await GET('/users')
  el.innerHTML = `<h1 class="pt"><i class="fas fa-users-gear"></i> المستخدمون والصلاحيات <span class="sp"></span><button class="btn pri" id="u-new"><i class="fas fa-user-plus"></i> مستخدم جديد</button></h1>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>المستخدم</th><th>الاسم</th><th>الوظيفة</th><th>نطاق المخازن</th><th>آخر دخول</th><th>الحالة</th><th></th></tr></thead><tbody>
  ${r.users.map((u) => `<tr><td><span class="code">${esc(u.username)}</span></td><td class="b">${esc(u.full_name)}${u.phone ? `<br><span class="sm mut" dir="ltr">${esc(u.phone)}</span>` : ''}</td><td>${esc(u.role_label)}</td><td class="sm">${u.wh_scope ? u.wh_scope.map(whName).join('، ') : 'كل المخازن'}</td><td class="sm">${esc(dt(u.last_login) || '—')}</td><td>${u.active ? '<span class="badge approved">فعّال</span>' : '<span class="badge cancelled">موقوف</span>'}${u.must_change ? ' <span class="badge submitted">كلمة مرور مؤقتة</span>' : ''}</td>
   <td><div class="btns"><button class="btn sm" data-edit="${u.id}">تعديل</button><button class="btn sm" data-reset="${u.id}">إعادة كلمة المرور</button></div></td></tr>`).join('')}</tbody></table></div></div>
  <div class="card"><h2>مصفوفة الصلاحيات</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الإجراء</th><th>مدير</th><th>مشرف مخازن</th><th>أمين مخزن</th><th>مراقب مخزون</th><th>مشاهد</th></tr></thead><tbody>
  ${[['عرض الأصناف والأرصدة', 1, 1, 1, 1, 1], ['إنشاء مستندات الإضافة/الصرف/التحويل', 1, 1, 1, 0, 0], ['اعتماد المستندات العادية', 1, 1, 0, 0, 0], ['اعتماد المستندات الحسّاسة (افتتاحي/هالك/تسوية/عكس)', 1, 0, 0, 0, 0], ['إضافة/تعديل الأصناف', 1, 1, 0, 0, 0], ['أوامر الشغل (إنشاء/إطلاق/إغلاق)', 1, 1, 0, 0, 0], ['تسجيل مراحل الإنتاج', 1, 1, 1, 0, 0], ['إدخال كميات الجرد', 1, 1, 1, 1, 0], ['بدء الجرد وإدارته', 1, 1, 0, 1, 0], ['اعتماد الجرد وتسويته', 1, 0, 0, 0, 0], ['التقارير', 1, 1, 0, 1, 1], ['عرض الوصفات', 1, 1, 1, 1, 1], ['تعديل الوصفات', 1, 0, 0, 0, 0], ['سجل التدقيق', 1, 0, 0, 1, 0], ['المستخدمون والإعدادات والنسخ الاحتياطي', 1, 0, 0, 0, 0]].map((x) => `<tr><td>${x[0]}</td>${x.slice(1).map((v) => `<td class="n">${v ? '<i class="fas fa-check" style="color:var(--ok)"></i>' : '<span class="mut">—</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`
  const form = (u) => {
    const v = u || { role: 'storekeeper', active: 1 }
    const m = modal({ title: u ? 'تعديل مستخدم' : 'مستخدم جديد', body: `<div class="grid g2"><div class="fld"><label class="f">اسم المستخدم (إنجليزي) *</label><input class="inp num" id="u-name" value="${esc(v.username || '')}" ${u ? 'disabled' : ''}></div><div class="fld"><label class="f">الاسم الكامل *</label><input class="inp" id="u-full" value="${esc(v.full_name || '')}"></div>
     <div class="fld"><label class="f">الوظيفة *</label><select class="inp" id="u-role">${opts(r.roles, 'key', 'label', v.role)}</select></div><div class="fld"><label class="f">الهاتف</label><input class="inp num" id="u-phone" value="${esc(v.phone || '')}"></div></div>
     <div class="fld"><label class="f">قصر المستخدم على مخازن معيّنة (اتركها فارغة = كل المخازن)</label><div class="btns">${S.L.warehouses.map((w) => `<label style="display:flex;gap:4px;align-items:center"><input type="checkbox" class="u-wh" value="${w.id}" ${v.wh_scope?.includes(w.id) ? 'checked' : ''}> ${esc(w.name)}</label>`).join('')}</div></div>
     ${u ? `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="u-active" ${v.active ? 'checked' : ''}> الحساب فعّال</label>` : '<div class="note info">سيتم توليد كلمة مرور مؤقتة تظهر لك مرة واحدة، ويُطلب من الموظف تغييرها عند أول دخول.</div>'}`,
    footer: [{ label: 'حفظ', cls: 'pri', autoclose: false, fn: async (ov, close) => {
      const d = { full_name: $('#u-full', ov).value, role: $('#u-role', ov).value, phone: $('#u-phone', ov).value, wh_scope: $$('.u-wh', ov).filter((c) => c.checked).map((c) => +c.value) }
      if (u) { d.active = $('#u-active', ov).checked; await PUT('/users/' + u.id, d); toast('تم الحفظ'); close(); render() } else { d.username = $('#u-name', ov).value; const x = await POST('/users', d); close(); tempPwDialog(x.username, x.temp_password); render() }
    } }, { label: 'إلغاء', close: true }] })
  }
  const tempPwDialog = (user, pw) => modal({ title: 'كلمة المرور المؤقتة', body: `<div class="note ok">سلّم هذه البيانات للموظف — <b>لن تظهر مرة أخرى</b>.</div><table class="tbl"><tbody><tr><td>اسم المستخدم</td><td class="b" dir="ltr" style="text-align:right">${esc(user)}</td></tr><tr><td>كلمة المرور المؤقتة</td><td class="b" dir="ltr" style="text-align:right;font-size:20px;letter-spacing:1px">${esc(pw)}</td></tr></tbody></table>`, footer: [{ label: 'تم', close: true, cls: 'pri' }] })
  $('#u-new').onclick = () => form()
  $$('[data-edit]').forEach((b) => (b.onclick = () => form(r.users.find((u) => u.id == b.dataset.edit))))
  $$('[data-reset]').forEach((b) => (b.onclick = async () => { if (await confirmBox('إعادة تعيين كلمة المرور وإنهاء جلسات هذا المستخدم؟', 'إعادة تعيين', 'bad')) act(b, async () => { const x = await POST(`/users/${b.dataset.reset}/reset-password`); tempPwDialog(x.username, x.temp_password) }) }))
})

// ------------------------------------------------------------ settings + backup (admin)
route(/^\/settings$/, async (el) => {
  if (!isAdmin()) { el.innerHTML = '<div class="card empty">للمدير فقط</div>'; return }
  const { settings: s } = await GET('/settings')
  const sens = (() => { try { return JSON.parse(s.sensitive_reasons || '[]') } catch { return [] } })()
  const allReasons = S.L.doc_types.flatMap((t) => t.reasons.map((r) => ({ ...r, type: t.label })))
  el.innerHTML = `<h1 class="pt"><i class="fas fa-sliders"></i> الإعدادات والنسخ الاحتياطي</h1>
  <div class="card"><h2>بيانات المنشأة (تظهر في المستندات المطبوعة)</h2><div class="grid g2"><div class="fld"><label class="f">اسم الشركة</label><input class="inp" id="s-name" value="${esc(s.company_name || '')}"></div><div class="fld"><label class="f">وصف فرعي</label><input class="inp" id="s-sub" value="${esc(s.company_sub || '')}"></div>
   <div class="fld"><label class="f">عرض ملصق الباركود (مم)</label><input class="inp num" id="s-lw" type="number" value="${esc(s.label_w || 50)}"></div><div class="fld"><label class="f">ارتفاع ملصق الباركود (مم)</label><input class="inp num" id="s-lh" type="number" value="${esc(s.label_h || 30)}"></div>
   <div class="fld"><label class="f">مدة الجلسة (ساعات)</label><input class="inp num" id="s-sess" type="number" value="${esc(s.session_hours || 12)}"></div>
   <div class="fld"><label class="f">نظام الاعتماد</label><select class="inp" id="s-mode"><option value="tiered" ${s.approval_mode !== 'all_admin' ? 'selected' : ''}>متدرّج: المشرف يعتمد العادي والمدير يعتمد الحسّاس</option><option value="all_admin" ${s.approval_mode === 'all_admin' ? 'selected' : ''}>كل المستندات يعتمدها المدير فقط</option></select></div></div>
   <h3>الأسباب التي يعتمدها المدير فقط (إضافةً للأساسية)</h3><div class="btns">${allReasons.map((r) => `<label style="display:flex;gap:5px;align-items:center;background:#f3f6f6;padding:4px 10px;border-radius:8px"><input type="checkbox" class="s-sens" value="${r.key}" ${sens.includes(r.key) || r.sensitive ? 'checked' : ''} ${r.sensitive ? 'disabled' : ''}> ${esc(r.type)} - ${esc(r.label)}</label>`).join('')}</div>
   <div class="btns" style="margin-top:14px"><button class="btn pri" id="s-save">حفظ الإعدادات</button></div></div>
  <div class="card"><h2>نسخة احتياطية</h2><p class="mut">تنزيل ملف JSON بكل بيانات المخازن والإنتاج والمستندات (يُجمَّع على دفعات حتى مع البيانات الكبيرة). يُنصح بالتنزيل أسبوعياً وحفظه خارج النظام. على Cloudflare تتوفر أيضاً استعادة القاعدة لأي لحظة خلال 30 يوماً (D1 Time Travel).</p><button class="btn" id="s-backup"><i class="fas fa-download"></i> تنزيل نسخة احتياطية الآن</button></div>`
  $('#s-save').onclick = (e) => act(e.currentTarget, async () => {
    await PUT('/settings', { company_name: $('#s-name').value, company_sub: $('#s-sub').value, label_w: $('#s-lw').value, label_h: $('#s-lh').value, session_hours: $('#s-sess').value, approval_mode: $('#s-mode').value, sensitive_reasons: JSON.stringify($$('.s-sens').filter((c) => c.checked && !c.disabled).map((c) => c.value)) })
    S.L = await GET('/lookups'); toast('تم الحفظ')
  })
  $('#s-backup').onclick = (e) => { const btn = e.currentTarget; return act(btn, async () => {
    const meta = await GET('/export/meta'); const out = { ...meta, data: {} }
    const total = meta.tables.reduce((a, t) => a + t.rows, 0); let done = 0
    const lbl = btn.innerHTML
    for (const t of meta.tables) {
      out.data[t.name] = []; let after = 0
      while (true) {
        const r = await GET(`/export/${t.name}`, { after, limit: meta.page })
        out.data[t.name].push(...r.rows); done += r.rows.length
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${Math.round((done / Math.max(1, total)) * 100)}%`
        if (r.next == null) break; after = r.next
      }
    }
    btn.innerHTML = lbl
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' })); a.download = `erp-backup-${today()}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500)
  }, 'تم تنزيل النسخة') }
})

// ------------------------------------------------------------ audit log
route(/^\/audit$/, async (el) => {
  const f = { q: '', action: '', user: '' }
  el.innerHTML = `<h1 class="pt"><i class="fas fa-user-shield"></i> سجل التدقيق</h1><div class="filters"><input class="inp grow" id="a-q" placeholder="بحث في التفاصيل / المرجع…"><input class="inp" id="a-act" placeholder="نوع الإجراء (مثال: doc_approve)"><input class="inp" id="a-user" placeholder="اسم المستخدم"></div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الوقت</th><th>المستخدم</th><th>الإجراء</th><th>الكيان</th><th>المرجع</th><th>تفاصيل</th></tr></thead><tbody id="tb"></tbody></table></div></div>`
  const load = async () => { const r = await GET('/audit', { ...f, limit: 200 }); $('#tb').innerHTML = (r.rows || r.logs || r.audit || []).map((x) => `<tr><td class="sm" dir="ltr" style="text-align:right">${esc(dt(x.ts))}</td><td>${esc(x.username || '')}</td><td><span class="code">${esc(x.action)}</span></td><td class="sm">${esc(x.entity || '')}</td><td class="sm">${esc(x.entity_id || '')}</td><td class="sm mut" style="max-width:340px;overflow:hidden;text-overflow:ellipsis" title="${esc(x.detail || '')}">${esc(x.detail || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">لا توجد سجلات</td></tr>' }
  const d = debounce(() => { f.q = $('#a-q').value; f.action = $('#a-act').value; f.user = $('#a-user').value; load() })
  ;['a-q', 'a-act', 'a-user'].forEach((i) => ($('#' + i).oninput = d))
  await load()
}, 'audit.view')

// ------------------------------------------------------------ about / developer
route(/^\/about$/, async (el) => {
  const d = S.dev
  el.innerHTML = `<h1 class="pt"><i class="fas fa-circle-info"></i> عن النظام</h1>
  <div class="grid g2"><div class="card"><h2>${esc(d.system)}</h2><p class="mut">نظام مخصص لإدارة المخازن والإنتاج لمصنع Egyptian Traveler للحقائب ومستلزمات السفر. يشمل: تتبّع المخزون بالدفعات، حجز الخامات لأوامر الشغل، الوصفات (BOM)، أذون الإضافة والصرف والتحويل، الجرد، الاعتمادات، وطباعة المستندات والملصقات — لتقليل الاعتماد على الورق.</p><table class="tbl"><tbody><tr><td class="mut">الإصدار</td><td>${esc(d.version)}</td></tr><tr><td class="mut">سنة الإصدار</td><td>${esc(d.year)}</td></tr></tbody></table></div>
  <div class="card" style="border-top:4px solid var(--acc)"><h2><i class="fas fa-code"></i> المطوّر</h2><div style="display:flex;gap:14px;align-items:center"><div style="width:64px;height:64px;border-radius:50%;background:var(--pri);color:#fff;display:flex;align-items:center;justify-content:center;font-size:28px"><i class="fas fa-user-gear"></i></div><div><div class="b" style="font-size:19px">${esc(d.name)}</div><div class="mut">${esc(d.title)}</div></div></div>
   <div class="btns" style="margin-top:14px"><a class="btn pri" href="tel:${esc(d.phone)}"><i class="fas fa-phone"></i> <span dir="ltr">${esc(d.phone)}</span></a><a class="btn ok" href="${esc(d.whatsapp)}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> واتساب</a></div>
   <p class="hint" style="margin-top:12px">للدعم الفني أو طلب تعديل/إضافة ميزات جديدة تواصل مع المطوّر.</p></div></div>`
})
