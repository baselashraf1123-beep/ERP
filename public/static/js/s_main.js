/* Dashboard, items, stock */

// ------------------------------------------------------------ dashboard
route(/^\/$/, async (el) => {
  const d = await GET('/reports/dashboard')
  const k = d.kpi
  const kp = (n, l, href, cls = '') => `<div class="kpi ${cls}" onclick="go('${href}')"><b>${fmt(n, 0)}</b><span>${l}</span></div>`
  el.innerHTML = `<h1 class="pt"><i class="fas fa-gauge-high"></i> لوحة المتابعة <span class="sp"></span>
    ${can('doc.create') ? '<a class="btn pri" href="#/doc/new/receipt"><i class="fas fa-plus"></i> إذن إضافة</a><a class="btn" href="#/doc/new/issue"><i class="fas fa-minus"></i> إذن صرف</a>' : ''}</h1>
  <div class="kpis">
    ${kp(k.pending_docs, 'مستندات بانتظار الاعتماد', '#/approvals', k.pending_docs ? 'warn' : '')}
    ${kp(k.open_wos, 'أوامر شغل نشطة', '#/wo?status=released,in_progress', 'ok')}
    ${kp(k.below_min, 'أصناف تحت الحد الأدنى', '#/reports?tab=below', k.below_min ? 'bad' : '')}
    ${kp(k.pending_counts, 'جرد بانتظار الاعتماد', '#/counts', k.pending_counts ? 'warn' : '')}
    ${kp(k.docs_today, 'مستندات معتمدة اليوم', '#/docs?status=approved')}
    ${kp(k.drafts, 'مسودات غير مرسلة', '#/docs?status=draft')}
  </div>
  <div class="grid g2">
   <div class="card"><h2><i class="fas fa-warehouse"></i> المخازن</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>المخزن</th><th class="n">عدد الأصناف بالرصيد</th><th></th></tr></thead><tbody>
     ${d.warehouses.map((w) => `<tr class="click" onclick="go('#/stock?wh=${w.id}')"><td class="b">${esc(w.name)}</td><td class="n">${fmt(w.items, 0)}</td><td><i class="fas fa-chevron-left mut"></i></td></tr>`).join('')}</tbody></table></div></div>
   <div class="card"><h2><i class="fas fa-industry"></i> أوامر الشغل النشطة</h2>
     ${d.wos.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${d.wos.map((w) => `<tr class="click" onclick="go('#/wo/${w.id}')"><td class="b">${esc(w.wo_no)}</td><td>${esc(w.model)} - ${esc(w.color)}</td><td class="n">${fmt(w.qty_sets, 0)} طقم</td><td>${badge(w.status)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد أوامر نشطة</div>'}</div>
  </div>
  <div class="card"><h2><i class="fas fa-clock-rotate-left"></i> آخر المستندات</h2>
   ${d.recent.length ? `<div class="tbl-wrap"><table class="tbl"><tbody>${d.recent.map((x) => `<tr class="click" onclick="go('#/doc/${x.id}')"><td class="b">${esc(x.doc_no)}</td><td>${esc(docTypeLabel(x.type, x.reason))}</td><td>${esc(x.doc_date)}</td><td>${badge(x.status)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا توجد مستندات بعد — ابدأ بإذن إضافة لإدخال أرصدة المخازن</div>'}</div>`
})
function docTypeLabel(type, reason) {
  const t = S.L.doc_types.find((x) => x.key === type)
  return (t?.label || type) + (reason && t?.reasons.length > 1 ? ' - ' + (t.reasons.find((r) => r.key === reason)?.label || reason) : '')
}

// ------------------------------------------------------------ items list
route(/^\/items$/, async (el) => {
  const f = { q: S.q.q || '', role: S.q.role || '', wh: S.q.wh || '', group: S.q.group || '', color: S.q.color || '', active: S.q.active || '', offset: 0 }
  const sel = new Set()
  el.innerHTML = `<h1 class="pt"><i class="fas fa-boxes-stacked"></i> الأصناف <span class="sp"></span>
    <button class="btn" id="b-lab"><i class="fas fa-barcode"></i> طباعة ملصقات المحدد</button>
    ${can('items.edit') ? '<button class="btn pri" id="b-add"><i class="fas fa-plus"></i> صنف جديد</button>' : ''}</h1>
  <div class="filters"><input class="inp grow" id="f-q" placeholder="بحث بالاسم أو الكود…" value="${esc(f.q)}">
   <select class="inp" id="f-role">${'<option value="">كل الأنواع</option>' + Object.entries(ITEM_ROLE).map(([k, v]) => `<option value="${k}" ${f.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
   <select class="inp" id="f-wh">${opts(S.L.warehouses, 'id', 'name', f.wh, 'كل المخازن')}</select>
   <select class="inp" id="f-group">${opts(S.L.groups, 'id', (g) => g.code + ' ' + g.name, f.group, 'كل المجموعات')}</select>
   <select class="inp" id="f-color">${opts(S.L.colors, 'name', 'name', f.color, 'كل الألوان')}</select>
   ${can('items.edit') ? `<select class="inp" id="f-active"><option value="">المفعّلة</option><option value="0" ${f.active === '0' ? 'selected' : ''}>الموقوفة</option></select>` : ''}</div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:30px"><input type="checkbox" id="chk-all"></th><th>الكود</th><th>الصنف</th><th>الوحدة</th><th>النوع</th><th>المخزن</th><th class="n">الرصيد</th><th class="n">الحد الأدنى</th></tr></thead><tbody id="tb"></tbody></table></div><div class="pager" id="pg"></div></div>`
  const load = async () => {
    const r = await GET('/items', { ...f, limit: 50 })
    $('#tb').innerHTML = r.items.map((i) => `<tr class="click ${i.min_qty > 0 && i.qty < i.min_qty ? 'low' : ''}" data-id="${i.id}"><td onclick="event.stopPropagation()"><input type="checkbox" class="chk" data-id="${i.id}" ${sel.has(i.id) ? 'checked' : ''}></td><td><span class="code">${esc(i.code)}</span></td><td>${esc(i.name)}${i.active ? '' : ' <span class="badge cancelled">موقوف</span>'}</td><td>${esc(i.unit)}</td><td class="mut sm">${esc(ITEM_ROLE[i.role] || '')}</td><td class="sm">${esc(whName(i.default_wh))}</td><td class="n b">${fmt(i.qty)}</td><td class="n mut">${i.min_qty ? fmt(i.min_qty) : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">لا توجد أصناف مطابقة</td></tr>'
    $$('#tb tr[data-id]').forEach((tr) => (tr.onclick = () => go('#/item/' + tr.dataset.id)))
    $$('.chk').forEach((c) => (c.onchange = () => { c.checked ? sel.add(+c.dataset.id) : sel.delete(+c.dataset.id); items_cache[c.dataset.id] = r.items.find((x) => x.id == c.dataset.id) }))
    r.items.forEach((x) => (items_cache[x.id] = x))
    const pages = Math.ceil(r.total / 50), cur = f.offset / 50 + 1
    $('#pg').innerHTML = `<span>${fmt(r.total, 0)} صنف</span>${pages > 1 ? `<button class="btn sm" id="pp" ${cur <= 1 ? 'disabled' : ''}>السابق</button><span>${cur} / ${pages}</span><button class="btn sm" id="pn" ${cur >= pages ? 'disabled' : ''}>التالي</button>` : ''}`
    if (pages > 1) { $('#pp').onclick = () => { f.offset -= 50; load() }; $('#pn').onclick = () => { f.offset += 50; load() } }
  }
  const items_cache = {}
  const rl = () => { f.offset = 0; load() }
  $('#f-q').oninput = debounce(() => { f.q = $('#f-q').value; rl() })
  ;['role', 'wh', 'group', 'color', 'active'].forEach((k) => { const e = $('#f-' + k); if (e) e.onchange = () => { f[k] = e.value; rl() } })
  $('#chk-all').onchange = (e) => $$('.chk').forEach((c) => { c.checked = e.target.checked; c.onchange() })
  $('#b-lab').onclick = () => { if (!sel.size) return toast('حدّد أصنافاً أولاً', 'err'); labelDialog([...sel].map((id) => items_cache[id]).filter(Boolean)) }
  if ($('#b-add')) $('#b-add').onclick = () => itemForm(null, () => load())
  await load()
})

function labelDialog(list) {
  modal({ title: 'طباعة ملصقات باركود', body: `<p class="mut" style="margin-top:0">${list.length} صنف — مقاس الملصق ${S.L.settings.label_w}×${S.L.settings.label_h} مم (من الإعدادات)</p><div class="fld"><label class="f">عدد النسخ لكل صنف</label><input class="inp num" id="cp" type="number" min="1" max="200" value="1"></div>`,
    footer: [{ label: '<i class="fas fa-print"></i> طباعة', cls: 'pri', fn: (ov) => { printLabels(list, Math.max(1, Math.min(200, +$('#cp', ov).value || 1))) } }, { label: 'إغلاق', close: true }] })
}

function itemForm(it, done) {
  const v = it || { unit: 'قطعة', role: 'accessory', active: 1 }
  const body = `<div class="grid g2">
   <div class="fld"><label class="f">كود الصنف *</label><input class="inp num" id="i-code" value="${esc(v.code || '')}" ${it ? '' : ''}></div>
   <div class="fld"><label class="f">اسم الصنف *</label><input class="inp" id="i-name" value="${esc(v.name || '')}"></div>
   <div class="fld"><label class="f">النوع *</label><select class="inp" id="i-role">${Object.entries(ITEM_ROLE).map(([k, n]) => `<option value="${k}" ${v.role === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
   <div class="fld"><label class="f">وحدة القياس *</label><select class="inp" id="i-unit">${S.L.units.map((u) => `<option ${v.unit === u.name ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></div>
   <div class="fld"><label class="f">المجموعة</label><select class="inp" id="i-group">${opts(S.L.groups, 'id', (g) => g.code + ' ' + g.name, v.group_id, '—')}</select></div>
   <div class="fld"><label class="f">المخزن الافتراضي</label><select class="inp" id="i-wh">${opts(S.L.warehouses, 'id', 'name', v.default_wh, '—')}</select></div>
   <div class="fld"><label class="f">الموديل</label><select class="inp" id="i-model">${opts(S.L.models, 'code', 'code', v.model, '—')}</select></div>
   <div class="fld"><label class="f">المقاس</label><select class="inp" id="i-size">${opts(S.L.sizes, 'code', 'code', v.size, '—')}</select></div>
   <div class="fld"><label class="f">اللون</label><input class="inp" id="i-color" list="colors-dl" value="${esc(v.color || '')}"><datalist id="colors-dl">${S.L.colors.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist></div>
   <div class="fld"><label class="f">الحد الأدنى للتنبيه</label><input class="inp num" id="i-min" type="number" min="0" step="any" value="${v.min_qty || 0}"></div>
  </div>
  <label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="i-track" ${v.track_batch ? 'checked' : ''}> تتبّع بالدفعات (رقم دفعة عند الاستلام)</label>
  ${it ? `<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" id="i-active" ${v.active ? 'checked' : ''}> الصنف مفعّل</label>` : ''}
  <div class="fld"><label class="f">ملاحظات</label><input class="inp" id="i-notes" value="${esc(v.notes || '')}"></div>`
  modal({ title: it ? 'تعديل صنف' : 'صنف جديد', body, wide: false, footer: [{ label: 'حفظ', cls: 'pri', fn: async (ov) => {
    const g = (s) => $(s, ov).value
    const d = { code: g('#i-code').trim(), name: g('#i-name').trim(), role: g('#i-role'), unit: g('#i-unit'), group_id: g('#i-group') || null, default_wh: g('#i-wh') || null, model: g('#i-model'), size: g('#i-size') || null, color: g('#i-color').trim() || null, min_qty: +g('#i-min') || 0, track_batch: $('#i-track', ov).checked, notes: g('#i-notes') }
    if (it) { d.active = $('#i-active', ov).checked; await PUT('/items/' + it.id, d) } else await POST('/items', d)
    toast('تم الحفظ'); done && done()
  } }, { label: 'إلغاء', close: true }] })
}

// ------------------------------------------------------------ item detail
route(/^\/item\/(\d+)$/, async (el, id) => {
  const r = await GET('/items/' + id)
  const it = r.item
  const total = r.stock.reduce((a, s) => a + s.qty, 0)
  const resv = r.reservations.reduce((a, s) => a + s.qty_reserved, 0)
  el.innerHTML = `<h1 class="pt"><a class="btn sm" href="#/items"><i class="fas fa-arrow-right"></i></a> <span class="code">${esc(it.code)}</span> ${esc(it.name)} ${it.active ? '' : '<span class="badge cancelled">موقوف</span>'}<span class="sp"></span>
    <button class="btn" id="b-lab"><i class="fas fa-barcode"></i> ملصق</button><a class="btn" href="#/card/${it.id}"><i class="fas fa-timeline"></i> كارت الصنف</a>
    ${can('items.edit') ? '<button class="btn pri" id="b-edit"><i class="fas fa-pen"></i> تعديل</button>' : ''}</h1>
  <div class="kpis"><div class="kpi ok"><b>${fmt(total)}</b><span>إجمالي الرصيد (${esc(it.unit)})</span></div><div class="kpi ${resv ? 'warn' : ''}"><b>${fmt(resv)}</b><span>محجوز لأوامر شغل</span></div><div class="kpi"><b>${fmt(total - resv)}</b><span>المتاح</span></div><div class="kpi ${it.min_qty && total < it.min_qty ? 'bad' : ''}"><b>${fmt(it.min_qty)}</b><span>الحد الأدنى</span></div></div>
  <div class="grid g2">
  <div class="card"><h2>البيانات</h2><table class="tbl"><tbody>
   <tr><td class="mut">النوع</td><td>${esc(ITEM_ROLE[it.role] || '')}</td></tr><tr><td class="mut">المجموعة</td><td>${esc(it.group_name || '')}</td></tr>
   <tr><td class="mut">المخزن الافتراضي</td><td>${esc(it.wh_name || '')}</td></tr><tr><td class="mut">الموديل / المقاس / اللون</td><td>${esc(it.model || '-')} / ${esc(it.size || '-')} / ${esc(it.color || '-')}</td></tr>
   <tr><td class="mut">تتبّع دفعات</td><td>${it.track_batch ? 'نعم' : 'لا'}</td></tr>${it.notes ? `<tr><td class="mut">ملاحظات</td><td>${esc(it.notes)}</td></tr>` : ''}</tbody></table></div>
  <div class="card"><h2>الرصيد بالمخازن والدفعات</h2>${r.stock.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>المخزن</th><th>الدفعة</th><th>تاريخ الاستلام</th><th class="n">الكمية</th></tr></thead><tbody>${r.stock.map((s) => `<tr><td>${esc(s.wh_name)}</td><td>${esc(s.batch_no || '-')}</td><td>${esc(s.received_date || '')}</td><td class="n b">${fmt(s.qty)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">لا يوجد رصيد</div>'}</div></div>
  ${r.reservations.length ? `<div class="card"><h2>الحجوزات</h2><div class="tbl-wrap"><table class="tbl"><tbody>${r.reservations.map((x) => `<tr class="click" onclick="go('#/wo/${x.wo_id}')"><td class="b">${esc(x.wo_no)}</td><td>${esc(whName(x.wh_id))}</td><td class="n">${fmt(x.qty_reserved)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
  ${r.siblings.length ? `<div class="card"><h2>نفس الصنف بألوان أخرى</h2><div class="btns">${r.siblings.map((s) => `<a class="btn sm" href="#/item/${s.id}">${esc(s.color || s.name)}</a>`).join('')}</div></div>` : ''}`
  $('#b-lab').onclick = () => labelDialog([it])
  if ($('#b-edit')) $('#b-edit').onclick = () => itemForm(it, () => render())
})

// ------------------------------------------------------------ stock balances
route(/^\/stock$/, async (el) => {
  const f = { wh: S.q.wh || '', role: S.q.role || '', q: '' }
  let rows = []
  el.innerHTML = `<h1 class="pt"><i class="fas fa-warehouse"></i> أرصدة المخازن <span class="sp"></span><button class="btn" id="b-csv"><i class="fas fa-file-csv"></i> تصدير</button><button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة</button></h1>
  <div class="filters no-print"><input class="inp grow" id="f-q" placeholder="بحث باسم أو كود الصنف…">
   <select class="inp" id="f-wh">${opts(S.L.warehouses, 'id', 'name', f.wh, 'كل المخازن')}</select>
   <select class="inp" id="f-role"><option value="">كل الأنواع</option>${Object.entries(ITEM_ROLE).map(([k, v]) => `<option value="${k}" ${f.role === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>المخزن</th><th>الكود</th><th>الصنف</th><th>الدفعة</th><th>الوحدة</th><th class="n">الرصيد</th><th class="n">محجوز</th><th class="n">المتاح</th></tr></thead><tbody id="tb"></tbody></table></div><div class="pager" id="pg"></div></div>`
  const load = async () => {
    const r = await GET('/stock', { ...f, limit: 500 }); rows = r.stock
    $('#tb').innerHTML = rows.map((s) => `<tr class="click ${s.min_qty > 0 && s.qty < s.min_qty ? 'low' : ''}" onclick="go('#/card/${s.item_id}')"><td class="sm">${esc(s.wh_name)}</td><td><span class="code">${esc(s.code)}</span></td><td>${esc(s.name)}</td><td class="sm">${esc(s.batch_no || '-')}</td><td>${esc(s.unit)}</td><td class="n b">${fmt(s.qty)}</td><td class="n mut">${s.reserved ? fmt(s.reserved) : ''}</td><td class="n">${fmt(s.qty - s.reserved)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">لا توجد أرصدة — الأرصدة تبدأ من صفر وتظهر بعد اعتماد إذن إضافة</td></tr>'
    $('#pg').textContent = rows.length >= 500 ? 'تم عرض أول 500 سطر — استخدم الفلاتر لتضييق النتائج' : `${rows.length} سطر`
  }
  $('#f-q').oninput = debounce(() => { f.q = $('#f-q').value; load() })
  $('#f-wh').onchange = (e) => { f.wh = e.target.value; load() }
  $('#f-role').onchange = (e) => { f.role = e.target.value; load() }
  $('#b-csv').onclick = () => downloadCSV('stock.csv', ['المخزن', 'الكود', 'الصنف', 'الدفعة', 'الوحدة', 'الرصيد', 'محجوز'], rows.map((s) => [s.wh_name, s.code, s.name, s.batch_no, s.unit, s.qty, s.reserved]))
  await load()
})

// ------------------------------------------------------------ item card (ledger)
route(/^\/card\/(\d+)$/, async (el, id) => {
  const [it, r] = await Promise.all([GET('/items/' + id), GET('/stock/card/' + id)])
  const t = { receipt: 'إضافة', issue: 'صرف', transfer: 'تحويل', adjust: 'تسوية', convert: 'تحويل أصناف', reversal: 'عكس' }
  el.innerHTML = `<h1 class="pt"><a class="btn sm" href="#/item/${id}"><i class="fas fa-arrow-right"></i></a> كارت الصنف: <span class="code">${esc(it.item.code)}</span> ${esc(it.item.name)}<span class="sp"></span><button class="btn" onclick="printPage()"><i class="fas fa-print"></i></button></h1>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>التاريخ</th><th>المستند</th><th>النوع</th><th>المخزن</th><th>الدفعة</th><th class="n">وارد</th><th class="n">صادر</th></tr></thead><tbody>
  ${r.moves.map((m) => `<tr class="click" onclick="go('#/doc/${m.doc_id}')"><td>${esc(m.move_date)}</td><td class="b">${esc(m.doc_no)}</td><td class="sm">${esc(t[m.type] || m.type)}</td><td class="sm">${esc(m.wh_name)}</td><td class="sm">${esc(m.batch_no || '-')}</td><td class="n" style="color:var(--ok)">${m.qty > 0 ? fmt(m.qty) : ''}</td><td class="n" style="color:var(--bad)">${m.qty < 0 ? fmt(-m.qty) : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد حركات</td></tr>'}</tbody></table></div></div>`
})
