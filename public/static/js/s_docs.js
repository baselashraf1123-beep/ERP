/* Documents: list + form (part 1). View/approvals are in s_docs2.js */

const TYPE_ICON = { receipt: 'fa-arrow-down', issue: 'fa-arrow-up', transfer: 'fa-right-left', adjust: 'fa-scale-balanced', convert: 'fa-shuffle', reversal: 'fa-rotate-left' }
const typeLabel = (t) => S.L.doc_types.find((x) => x.key === t)?.label || t
const reasonLabel = (t, r) => S.L.doc_types.find((x) => x.key === t)?.reasons.find((y) => y.key === r)?.label || r
const canDecide = (d) => isAdmin() || (can('doc.approve') && !d.sensitive && d.created_by !== S.user.id)

// ------------------------------------------------------------ list
route(/^\/docs$/, async (el) => {
  const f = { type: S.q.type || '', status: S.q.status || '', wh: S.q.wh || '', q: S.q.q || '', from: '', to: '', mine: S.q.mine || '', offset: 0 }
  const newBtns = can('doc.create') ? `<div class="btns">${['receipt', 'issue', 'transfer', 'adjust', 'convert'].filter((t) => t !== 'adjust' || isAdmin()).map((t) => `<a class="btn ${t === 'receipt' ? 'pri' : ''}" href="#/doc/new/${t}"><i class="fas ${TYPE_ICON[t]}"></i> ${esc(typeLabel(t))}</a>`).join('')}</div>` : ''
  el.innerHTML = `<h1 class="pt"><i class="fas fa-file-lines"></i> المستندات المخزنية <span class="sp"></span>${newBtns}</h1>
  <div class="filters"><input class="inp grow" id="f-q" placeholder="رقم المستند / الجهة / المرجع…" value="${esc(f.q)}">
   <select class="inp" id="f-type"><option value="">كل الأنواع</option>${S.L.doc_types.map((t) => `<option value="${t.key}" ${f.type === t.key ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}</select>
   <select class="inp" id="f-status"><option value="">كل الحالات</option>${['draft', 'submitted', 'approved', 'rejected', 'cancelled'].map((k) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${STATUS[k]}</option>`).join('')}</select>
   <select class="inp" id="f-wh">${opts(S.L.warehouses, 'id', 'name', f.wh, 'كل المخازن')}</select>
   <input class="inp" type="date" id="f-from" title="من تاريخ"><input class="inp" type="date" id="f-to" title="إلى تاريخ">
   <label class="sm" style="display:flex;gap:4px;align-items:center"><input type="checkbox" id="f-mine" ${f.mine ? 'checked' : ''}> مستنداتي</label></div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الرقم</th><th>النوع</th><th>التاريخ</th><th>من</th><th>إلى</th><th>الجهة</th><th class="n">الأسطر</th><th>المنشئ</th><th>الحالة</th></tr></thead><tbody id="tb"></tbody></table></div><div class="pager" id="pg"></div></div>`
  const load = async () => {
    const r = await GET('/documents', { ...f, limit: 40 })
    $('#tb').innerHTML = r.documents.map((d) => `<tr class="click" onclick="go('#/doc/${d.id}')"><td class="b">${esc(d.doc_no)}${d.sensitive ? ' <i class="fas fa-shield-halved" style="color:var(--warn)" title="حسّاس - اعتماد المدير"></i>' : ''}</td><td class="sm">${esc(typeLabel(d.type))}<br><span class="mut">${esc(reasonLabel(d.type, d.reason))}</span></td><td>${esc(d.doc_date)}</td><td class="sm">${esc(d.wh_from_name || '')}</td><td class="sm">${esc(d.wh_to_name || '')}</td><td class="sm">${esc(d.party || '')}${d.wo_no ? `<br><span class="mut">${esc(d.wo_no)}</span>` : ''}</td><td class="n">${d.n_lines}</td><td class="sm">${esc(d.created_by_name || '')}</td><td>${badge(d.status)}${d.reversed_by ? ' <span class="badge cancelled">معكوس</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">لا توجد مستندات</td></tr>'
    const pages = Math.ceil(r.total / 40), cur = f.offset / 40 + 1
    $('#pg').innerHTML = `<span>${fmt(r.total, 0)} مستند</span>${pages > 1 ? `<button class="btn sm" id="pp" ${cur <= 1 ? 'disabled' : ''}>السابق</button><span>${cur} / ${pages}</span><button class="btn sm" id="pn" ${cur >= pages ? 'disabled' : ''}>التالي</button>` : ''}`
    if (pages > 1) { $('#pp').onclick = () => { f.offset -= 40; load() }; $('#pn').onclick = () => { f.offset += 40; load() } }
  }
  const rl = () => { f.offset = 0; load() }
  $('#f-q').oninput = debounce(() => { f.q = $('#f-q').value; rl() })
  ;['type', 'status', 'wh', 'from', 'to'].forEach((k) => ($('#f-' + k).onchange = (e) => { f[k] = e.target.value; rl() }))
  $('#f-mine').onchange = (e) => { f.mine = e.target.checked ? '1' : ''; rl() }
  await load()
})

// ------------------------------------------------------------ form
route(/^\/doc\/new\/(\w+)$/, (el, type) => docForm(el, { type }), 'doc.create')
route(/^\/doc\/(\d+)\/edit$/, async (el, id) => { const r = await GET('/documents/' + id); return docForm(el, { doc: r.document }) }, 'doc.create')

async function docForm(el, { type, doc }) {
  type = doc ? doc.type : type
  const T = S.L.doc_types.find((x) => x.key === type)
  if (!T || type === 'reversal') { el.innerHTML = '<div class="card note bad">نوع مستند غير صحيح</div>'; return }
  if (type === 'adjust' && !isAdmin()) { el.innerHTML = '<div class="card note bad">التسوية اليدوية للمدير فقط. التسويات الناتجة عن الجرد تُنشأ تلقائياً.</div>'; return }
  const defWh = (k) => S.L.warehouses.find((w) => w.code === k)?.id || ''
  const st = {
    id: doc?.id, reason: doc?.reason || S.q.reason || T.reasons[0].key, wh_from: doc?.wh_from || S.q.wh_from || '', wh_to: doc?.wh_to || S.q.wh_to || '',
    party: doc?.party || '', ref_no: doc?.ref_no || '', doc_date: doc?.doc_date || today(), wo_id: doc?.wo_id || S.q.wo || '', notes: doc?.notes || '',
    lines: (doc?.lines || []).map((l) => ({ item_id: l.item_id, code: l.code, name: l.name, unit: l.unit, track_batch: l.track_batch, qty: l.qty, batch_no: l.batch_no || '', batch_id: l.batch_id || '', dir: l.dir, notes: l.notes || '', avail: null })),
  }
  if (!doc && type === 'receipt' && st.reason === 'production_in' && !st.wh_to) st.wh_to = defWh('FG')
  const wos = (type === 'issue' || type === 'receipt') ? (await GET('/work-orders', { status: 'released,in_progress', limit: 200 })).work_orders : []
  const needWo = () => ['production', 'return_prod', 'production_in'].includes(st.reason)
  const showFrom = () => ['issue', 'transfer', 'adjust', 'convert'].includes(type)
  const showTo = () => ['receipt', 'transfer', 'convert'].includes(type)
  const dirCol = () => type === 'adjust' || type === 'convert'
  const showAvail = () => ['issue', 'transfer'].includes(type)

  const sync = () => {
    const g = (id) => $(id)?.value
    if ($('#d-reason')) st.reason = g('#d-reason')
    st.doc_date = g('#d-date') || st.doc_date
    if ($('#d-from')) st.wh_from = g('#d-from')
    if ($('#d-to')) st.wh_to = g('#d-to')
    if ($('#d-wo')) st.wo_id = g('#d-wo')
    if ($('#d-party')) st.party = g('#d-party')
    if ($('#d-ref')) st.ref_no = g('#d-ref')
    if ($('#d-notes')) st.notes = g('#d-notes')
  }
  const payload = () => {
    sync()
    return { type, reason: st.reason, doc_date: st.doc_date, wh_from: st.wh_from || null, wh_to: st.wh_to || null, party: st.party, ref_no: st.ref_no, notes: st.notes, wo_id: needWo() ? st.wo_id || null : null,
      lines: st.lines.map((l) => ({ item_id: l.item_id, qty: +l.qty, dir: l.dir, batch_no: l.batch_no || undefined, batch_id: l.batch_id || undefined, notes: l.notes || undefined })) }
  }
  const refreshAvail = async (l) => {
    if (!showAvail() || !st.wh_from || !l.item_id) return
    try { l.avail = await GET('/stock/available', { item: l.item_id, wh: st.wh_from }) } catch { l.avail = null }
  }

  function drawLines() {
    $('#lines').innerHTML = st.lines.map((l, i) => `<tr class="recipe-line"><td class="mut">${i + 1}</td><td><span class="code">${esc(l.code)}</span></td><td>${esc(l.name)}${l.unit === 'طقم' ? ' <span class="badge approved">طقم = 3 قطع</span>' : ''}</td><td>${esc(l.unit)}</td>
      ${dirCol() ? `<td><select class="inp" data-k="dir" data-i="${i}" style="min-width:95px"><option value="1" ${l.dir == 1 ? 'selected' : ''}>إضافة (+)</option><option value="-1" ${l.dir == -1 ? 'selected' : ''}>خصم (−)</option></select></td>` : ''}
      <td><input class="inp num" style="width:110px" type="number" inputmode="decimal" min="0" step="${l.unit === 'كجم' ? 'any' : '1'}" data-k="qty" data-i="${i}" value="${esc(l.qty)}"></td>
      ${type === 'receipt' ? `<td><input class="inp" style="width:130px" data-k="batch_no" data-i="${i}" value="${esc(l.batch_no)}" placeholder="${l.track_batch ? 'مطلوب' : 'اختياري'}"></td>` : ''}
      ${showAvail() ? `<td class="sm">${l.avail ? `<b>${fmt(l.avail.available)}</b>${l.avail.reserved ? ` <span class="mut">(محجوز ${fmt(l.avail.reserved)})</span>` : ''}${l.track_batch && l.avail.batches.length ? `<br><select class="inp" data-k="batch_id" data-i="${i}" style="min-width:150px"><option value="">الأقدم أولاً (تلقائي)</option>${l.avail.batches.map((b) => `<option value="${b.batch_id}" ${String(l.batch_id) === String(b.batch_id) ? 'selected' : ''}>${esc(b.batch_no || '-')} (${fmt(b.qty)})</option>`).join('')}</select>` : ''}` : '<span class="mut">اختر المخزن</span>'}</td>` : ''}
      <td><input class="inp" style="min-width:110px" data-k="notes" data-i="${i}" value="${esc(l.notes)}"></td><td><button class="btn sm bad" data-del="${i}" title="حذف"><i class="fas fa-trash"></i></button></td></tr>`).join('') || '<tr><td colspan="10" class="empty">أضف أصنافاً بالبحث أو بمسح الباركود</td></tr>'
    $$('#lines [data-k]').forEach((inp) => (inp.onchange = inp.oninput = () => { st.lines[+inp.dataset.i][inp.dataset.k] = inp.value }))
    $$('#lines [data-del]').forEach((b) => (b.onclick = () => { st.lines.splice(+b.dataset.del, 1); drawLines() }))
  }
  async function addItem(it) {
    const ex = !dirCol() && st.lines.find((l) => l.item_id === it.id)
    if (ex) { ex.qty = (+ex.qty || 0) + 1; drawLines(); return toast(`زادت كمية ${it.name}`) }
    const l = { item_id: it.id, code: it.code, name: it.name, unit: it.unit, track_batch: it.track_batch, qty: 1, batch_no: '', batch_id: '', dir: type === 'convert' ? -1 : 1, notes: '', avail: null }
    // تعبئة المخزن تلقائياً من المخزن الافتراضي لأول صنف (يقلل أخطاء اختيار المخزن)
    sync()
    let whSet = false
    if (it.default_wh && !st.lines.length) {
      if (type === 'receipt' && !st.wh_to) { st.wh_to = it.default_wh; whSet = true }
      else if (['issue', 'transfer', 'adjust'].includes(type) && !st.wh_from) { st.wh_from = it.default_wh; whSet = true }
      else if (type === 'convert' && !st.wh_from) { st.wh_from = it.default_wh; whSet = true }
    }
    st.lines.push(l); await refreshAvail(l)
    if (whSet) { draw(); toast('تم اختيار المخزن تلقائياً حسب الصنف') } else drawLines()
    const ins = $$('#lines [data-k=qty]'); const last = ins[ins.length - 1]; if (last) { last.focus(); last.select() }
  }
  async function loadWo(kind) {
    sync()
    if (!st.wo_id) return toast('اختر أمر الشغل أولاً', 'err')
    if (kind === 'issue') {
      if (!st.wh_from) return toast('اختر المخزن المصروف منه أولاً (يُحمَّل ما يخص هذا المخزن فقط)', 'err')
      const r = await GET(`/work-orders/${st.wo_id}/issue-draft`, { wh: st.wh_from })
      if (!r.lines.length) return toast('لا توجد خامات متبقية للصرف من هذا المخزن', 'err')
      st.lines = r.lines.map((x) => ({ item_id: x.item_id, code: x.code, name: x.name, unit: x.unit, qty: x.qty, batch_no: '', batch_id: '', dir: 1, notes: '', avail: null }))
      for (const l of st.lines) await refreshAvail(l)
    } else {
      const r = await GET(`/work-orders/${st.wo_id}/fg-draft`)
      if (r.wh_to) st.wh_to = r.wh_to
      st.lines = r.lines.filter((x) => x.qty > 0).map((x) => ({ item_id: x.item_id, code: x.code, name: x.name, unit: x.unit, track_batch: 1, qty: x.qty, batch_no: 'FG-' + today().replace(/-/g, ''), batch_id: '', dir: 1, notes: `مقاس ${x.size}`, avail: null }))
      if (!st.lines.length) toast('تم استلام كامل الكمية لهذا الأمر', 'err')
    }
    draw()
  }

  function draw() {
    const fgMode = type === 'receipt' && st.reason === 'production_in'
    el.innerHTML = `<h1 class="pt"><a class="btn sm" href="#/docs"><i class="fas fa-arrow-right"></i></a> <i class="fas ${TYPE_ICON[type]}"></i> ${doc ? 'تعديل ' + esc(doc.doc_no) : esc(T.label) + ' جديد'}</h1>
    ${doc?.status === 'rejected' ? `<div class="note bad"><b>تم رفض المستند:</b> ${esc(doc.reject_reason || '')}</div>` : ''}
    <div class="card"><div class="grid g4">
      <div class="fld"><label class="f">السبب / النوع *</label><select class="inp" id="d-reason" ${doc ? 'disabled' : ''}>${T.reasons.map((r) => `<option value="${r.key}" ${st.reason === r.key ? 'selected' : ''}>${esc(r.label)}${r.sensitive ? ' (يعتمده المدير)' : ''}</option>`).join('')}</select></div>
      <div class="fld"><label class="f">التاريخ</label><input class="inp" type="date" id="d-date" value="${esc(st.doc_date)}"></div>
      ${showFrom() ? `<div class="fld"><label class="f">${type === 'convert' ? 'مخزن الخصم' : type === 'adjust' ? 'المخزن' : 'من مخزن'} *</label><select class="inp" id="d-from">${opts(S.L.warehouses, 'id', 'name', st.wh_from, '— اختر —')}</select></div>` : ''}
      ${showTo() ? `<div class="fld"><label class="f">${type === 'convert' ? 'مخزن الإضافة' : 'إلى مخزن'} *</label><select class="inp" id="d-to">${opts(S.L.warehouses, 'id', 'name', st.wh_to, '— اختر —')}</select></div>` : ''}
      ${needWo() ? `<div class="fld"><label class="f">أمر الشغل *</label><select class="inp" id="d-wo"><option value="">— اختر —</option>${wos.map((w) => `<option value="${w.id}" ${String(st.wo_id) === String(w.id) ? 'selected' : ''}>${esc(w.wo_no)} · ${esc(w.model)} ${esc(w.color)} · ${w.qty_sets} طقم</option>`).join('')}</select></div>` : ''}
      ${!['transfer', 'adjust', 'convert'].includes(type) ? `<div class="fld"><label class="f">${type === 'receipt' ? 'المورد / المسلّم' : 'المستلم / الجهة'}</label><input class="inp" id="d-party" value="${esc(st.party)}"></div>` : ''}
      <div class="fld"><label class="f">رقم مرجع (فاتورة / إذن ورقي)</label><input class="inp" id="d-ref" value="${esc(st.ref_no)}"></div>
    </div>
    ${fgMode ? '<div class="note info" style="margin-top:10px"><i class="fas fa-circle-info"></i> الطقم = قطعة من كل مقاس (21 + 25 + 29) بنفس الموديل واللون. يمكنك إدخال كود الطقم فيُفكّ تلقائياً إلى 3 قطع، أو إدخال القطع منفردة. اكتمال أمر الشغل يُحسب بأقل مقاس.</div>' : ''}
    ${type === 'issue' && st.reason === 'production' ? '<div class="btns" style="margin-top:8px"><button class="btn acc" id="b-loadwo"><i class="fas fa-download"></i> تحميل الخامات المتبقية من أمر الشغل</button></div>' : ''}
    ${fgMode ? '<div class="btns" style="margin-top:8px"><button class="btn acc" id="b-loadfg"><i class="fas fa-download"></i> تحميل الكميات المتبقية من أمر الشغل</button></div>' : ''}</div>
    <div class="card"><h2>الأصناف</h2><div id="pk" style="margin-bottom:10px"></div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:36px">#</th><th>الكود</th><th>الصنف</th><th>الوحدة</th>${dirCol() ? '<th>الاتجاه</th>' : ''}<th>الكمية</th>${type === 'receipt' ? '<th>رقم الدفعة</th>' : ''}${showAvail() ? '<th>المتاح / الدفعة</th>' : ''}<th>ملاحظة</th><th></th></tr></thead><tbody id="lines"></tbody></table></div></div>
    <div class="card"><div class="fld" style="margin:0"><label class="f">ملاحظات</label><input class="inp" id="d-notes" value="${esc(st.notes)}"></div></div>
    <div class="btns"><button class="btn pri lg" id="b-save"><i class="fas fa-floppy-disk"></i> حفظ كمسودة</button><button class="btn ok lg" id="b-send"><i class="fas fa-paper-plane"></i> حفظ وإرسال للاعتماد</button><a class="btn lg" href="#/docs">إلغاء</a></div>`
    itemPicker($('#pk'), { params: fgMode ? { roles: 'fg_piece,fg_set' } : {}, onPick: addItem })
    drawLines()
    $('#d-reason').onchange = () => { const old = st.reason; sync(); if (old !== st.reason && st.lines.length && !['production', 'return_prod'].includes(st.reason)) { /* keep lines */ } if (type === 'receipt' && st.reason === 'production_in' && !st.wh_to) st.wh_to = defWh('FG'); draw() }
    if ($('#d-from')) $('#d-from').onchange = async () => { sync(); for (const l of st.lines) await refreshAvail(l); drawLines() }
    if ($('#b-loadwo')) $('#b-loadwo').onclick = (e) => act(e.currentTarget, () => loadWo('issue'))
    if ($('#b-loadfg')) $('#b-loadfg').onclick = (e) => act(e.currentTarget, () => loadWo('fg'))
    const save = (send, btn) => act(btn, async () => {
      const p = payload()
      if (!p.lines.length) throw new Error('أضف صنفاً واحداً على الأقل')
      if (p.lines.some((l) => !(l.qty > 0))) throw new Error('الكمية يجب أن تكون أكبر من صفر في كل الأسطر')
      let id = st.id
      if (id) await PUT('/documents/' + id, p); else { const r = await POST('/documents', p); id = r.id; st.id = id }
      if (send) { const r = await POST(`/documents/${id}/submit`); toast(r.approved ? 'تم الحفظ والاعتماد' : 'تم الإرسال للاعتماد') } else toast('تم حفظ المسودة')
      go('#/doc/' + id)
    })
    $('#b-save').onclick = (e) => save(false, e.currentTarget)
    $('#b-send').onclick = (e) => save(true, e.currentTarget)
  }
  draw()
}
