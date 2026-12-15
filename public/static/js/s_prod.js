/* Production: work orders, counts */

// ------------------------------------------------------------ work orders list
route(/^\/wo$/, async (el) => {
  const f = { status: S.q.status || '', model: '', color: '', q: '' }
  el.innerHTML = `<h1 class="pt"><i class="fas fa-industry"></i> أوامر الشغل <span class="sp"></span>${can('wo.manage') ? '<button class="btn pri" id="b-new"><i class="fas fa-plus"></i> أمر شغل جديد</button>' : ''}</h1>
  <div class="filters"><input class="inp grow" id="f-q" placeholder="رقم الأمر…">
   <select class="inp" id="f-status"><option value="">كل الحالات</option>${['draft', 'released', 'in_progress', 'completed', 'cancelled'].map((k) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${STATUS[k]}</option>`).join('')}<option value="released,in_progress" ${f.status === 'released,in_progress' ? 'selected' : ''}>النشطة (مُطلق + قيد التنفيذ)</option></select>
   <select class="inp" id="f-model">${opts(S.L.models, 'code', 'code', '', 'كل الموديلات')}</select><select class="inp" id="f-color">${opts(S.L.colors, 'name', 'name', '', 'كل الألوان')}</select></div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الأمر</th><th>الموديل</th><th>اللون</th><th class="n">الأطقم</th><th>التنفيذ</th><th>التاريخ المخطط</th><th>الحالة</th></tr></thead><tbody id="tb"></tbody></table></div></div>`
  const load = async () => {
    const r = await GET('/work-orders', { ...f, limit: 100 })
    $('#tb').innerHTML = r.work_orders.map((w) => { const p = Math.min(100, Math.round((w.done_sets / w.qty_sets) * 100)); return `<tr class="click" onclick="go('#/wo/${w.id}')"><td class="b">${esc(w.wo_no)}</td><td>${esc(w.model)}</td><td>${esc(w.color)}</td><td class="n b">${fmt(w.qty_sets, 0)}</td><td style="min-width:130px"><div class="prog"><i style="width:${p}%"></i></div><span class="sm mut">${fmt(w.done_sets, 0)} قطعة تامة</span></td><td>${esc(w.planned_date || '')}</td><td>${badge(w.status)}</td></tr>` }).join('') || '<tr><td colspan="7" class="empty">لا توجد أوامر شغل</td></tr>'
  }
  ;['status', 'model', 'color'].forEach((k) => ($('#f-' + k).onchange = (e) => { f[k] = e.target.value; load() }))
  $('#f-q').oninput = debounce(() => { f.q = $('#f-q').value; load() })
  if ($('#b-new')) $('#b-new').onclick = () => woForm()
  await load()
})

function woForm(wo) {
  const v = wo || { model: S.L.models[0].code, color: S.L.colors[0].name, qty_sets: 100, planned_date: today() }
  modal({ title: wo ? 'تعديل أمر شغل ' + wo.wo_no : 'أمر شغل جديد', body: `<div class="grid g2">
   <div class="fld"><label class="f">الموديل *</label><select class="inp" id="w-model">${opts(S.L.models, 'code', 'code', v.model)}</select></div>
   <div class="fld"><label class="f">اللون *</label><select class="inp" id="w-color">${opts(S.L.colors, 'name', 'name', v.color)}</select></div>
   <div class="fld"><label class="f">عدد الأطقم *</label><input class="inp num" id="w-qty" type="number" min="1" step="1" value="${esc(v.qty_sets)}"></div>
   <div class="fld"><label class="f">تاريخ التشغيل المخطط</label><input class="inp" id="w-date" type="date" value="${esc(v.planned_date || today())}"></div>
   <div class="fld"><label class="f">الخط / الوردية</label><input class="inp" id="w-line" value="${esc(v.line_name || '')}"></div>
   <div class="fld"><label class="f">ملاحظات</label><input class="inp" id="w-notes" value="${esc(v.notes || '')}"></div></div>
   <div class="note info">الطقم = 3 قطع (21 + 25 + 29). تُحسب الخامات المطلوبة تلقائياً من الوصفات عند الفحص والإطلاق.</div>`,
  footer: [{ label: 'حفظ', cls: 'pri', fn: async (ov) => {
    const d = { model: $('#w-model', ov).value, color: $('#w-color', ov).value, qty_sets: +$('#w-qty', ov).value, planned_date: $('#w-date', ov).value, line_name: $('#w-line', ov).value, notes: $('#w-notes', ov).value }
    if (wo) { await PUT('/work-orders/' + wo.id, d); toast('تم الحفظ'); render() } else { const r = await POST('/work-orders', d); toast('تم إنشاء ' + r.wo_no); go('#/wo/' + r.id) }
  } }, { label: 'إلغاء', close: true }] })
}

// ------------------------------------------------------------ work order detail
route(/^\/wo\/(\d+)$/, async (el, id) => {
  const { work_order: w } = await GET('/work-orders/' + id)
  const active = ['released', 'in_progress'].includes(w.status)
  const matsDone = w.materials.length && w.materials.every((m) => m.qty_issued + 0.0004 >= m.qty_req)
  const fg = Object.fromEntries(w.fg_in.map((x) => [x.size, x.q]))
  const mgr = can('wo.manage')
  const acts = []
  if (w.status === 'draft' && mgr) acts.push('<button class="btn" id="a-edit"><i class="fas fa-pen"></i> تعديل</button>', '<button class="btn acc" id="a-check"><i class="fas fa-magnifying-glass-chart"></i> فحص الخامات</button>', '<button class="btn ok" id="a-rel"><i class="fas fa-rocket"></i> إطلاق وحجز الخامات</button>')
  if (active && can('doc.create')) acts.push(`<a class="btn pri" href="#/doc/new/issue?reason=production&wo=${w.id}"><i class="fas fa-arrow-up"></i> صرف خامات</a>`, `<a class="btn pri" href="#/doc/new/receipt?reason=production_in&wo=${w.id}"><i class="fas fa-box-archive"></i> إدخال منتج تام</a>`)
  if (active && mgr) acts.push('<button class="btn" id="a-close"><i class="fas fa-flag-checkered"></i> إغلاق الأمر</button>')
  if (!['completed', 'cancelled'].includes(w.status) && mgr) acts.push('<button class="btn bad" id="a-cancel"><i class="fas fa-ban"></i> إلغاء</button>')
  const pd = w.progress.filter((p) => p.code !== 'MAT')
  el.innerHTML = `<h1 class="pt"><a class="btn sm" href="#/wo"><i class="fas fa-arrow-right"></i></a> ${esc(w.wo_no)} ${badge(w.status)}<span class="sp"></span>${acts.join('')}<button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة</button></h1>
  <div class="paper" style="max-width:none"><div class="ph"><div><h2>أمر تشغيل — ${esc(S.L.settings.company_name || '')}</h2><div class="mut">${esc(S.L.settings.company_sub || '')}</div></div><div class="no">${esc(w.wo_no)}</div></div>
  <div class="meta"><div><span>الموديل:</span> <b>${esc(w.model)}</b></div><div><span>اللون:</span> <b>${esc(w.color)}</b></div><div><span>الكمية:</span> <b>${fmt(w.qty_sets, 0)} طقم (${fmt(w.qty_sets * 3, 0)} قطعة)</b></div><div><span>التاريخ المخطط:</span> <b>${esc(w.planned_date || '')}</b></div><div><span>الخط:</span> <b>${esc(w.line_name || '-')}</b></div><div><span>أنشأه:</span> <b>${esc(w.created_by_name || '')}</b></div></div>
  ${w.notes ? `<p><b>ملاحظات:</b> ${esc(w.notes)}</p>` : ''}
  <h3>مراحل التنفيذ (بالأطقم)</h3><div class="steps">${w.progress.map((p) => `<div class="step ${p.done >= w.qty_sets ? 'done' : ''}"><span class="sm mut">${esc(p.name)}</span><b>${fmt(p.code === 'MAT' ? (matsDone ? w.qty_sets : 0) : p.done, 0)}<span class="sm mut"> / ${fmt(w.qty_sets, 0)}</span></b>${p.scrap ? `<span class="sm" style="color:var(--bad)">هالك ${fmt(p.scrap, 0)}</span>` : ''}</div>`).join('')}</div>
  <h3>المنتج التام المستلم (قطع)</h3><div class="steps">${[21, 25, 29].map((s) => `<div class="step ${(fg[s] || 0) >= w.qty_sets ? 'done' : ''}"><span class="sm mut">مقاس ${s}</span><b>${fmt(fg[s] || 0, 0)}<span class="sm mut"> / ${fmt(w.qty_sets, 0)}</span></b></div>`).join('')}</div>
  <h3>الخامات المطلوبة والمصروفة</h3>
  ${w.materials.length ? `<table class="tbl"><thead><tr><th>#</th><th>الكود</th><th>الصنف</th><th>المخزن</th><th>الوحدة</th><th class="n">المطلوب</th><th class="n">المصروف</th><th class="n">المتبقي</th><th class="n">محجوز</th></tr></thead><tbody>${w.materials.map((m, i) => `<tr><td>${i + 1}</td><td><span class="code">${esc(m.code)}</span></td><td>${esc(m.name)}</td><td class="sm">${esc(m.wh_name)}</td><td>${esc(m.unit)}</td><td class="n">${fmt(m.qty_req)}</td><td class="n b">${fmt(m.qty_issued)}</td><td class="n">${fmt(Math.max(0, m.qty_req - m.qty_issued))}</td><td class="n mut">${fmt(m.qty_reserved)}</td></tr>`).join('')}</tbody></table>` : `<div class="note">${w.status === 'draft' ? 'لم تُحسب الخامات بعد. استخدم «فحص الخامات» ثم «إطلاق وحجز الخامات».' : 'لا توجد خامات.'}</div>`}
  <div class="sigs"><div>مدير الإنتاج</div><div>أمين المخزن</div><div>مشرف الخط</div><div>اعتماد المدير</div></div></div>
  ${active && can('stage.log') ? `<div class="card no-print" style="margin-top:14px"><h2>تسجيل تقدّم مرحلة</h2><div class="row"><div class="fld"><label class="f">المرحلة</label><select class="inp" id="s-stage">${S.L.stages.filter((s) => !['MAT', 'FG'].includes(s.code)).map((s) => `<option value="${s.code}">${esc(s.name)}</option>`).join('')}</select></div>
   <div class="fld"><label class="f">الأطقم المنتجة</label><input class="inp num" id="s-done" type="number" min="0" step="1" value="0"></div><div class="fld"><label class="f">الهالك (أطقم)</label><input class="inp num" id="s-scrap" type="number" min="0" step="1" value="0"></div><div class="fld"><label class="f">ملاحظة</label><input class="inp" id="s-notes"></div><button class="btn pri" id="s-save">تسجيل</button></div><div class="hint" style="margin-top:6px">مرحلة «الصرف» تُحسب من أذون الصرف، ومرحلة «المنتج التام» من أذون إدخال المنتج المعتمدة.</div></div>` : ''}
  <div class="grid g2 no-print"><div class="card"><h2>سجل المراحل</h2>${w.stages.length ? `<table class="tbl"><tbody>${w.stages.map((s) => `<tr><td>${esc(s.stage_name)}</td><td class="n b">${fmt(s.qty_done, 0)}</td><td class="n" style="color:var(--bad)">${s.qty_scrap ? 'هالك ' + fmt(s.qty_scrap, 0) : ''}</td><td class="sm mut">${esc(s.user_name || '')}<br>${esc(dt(s.created_at))}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">لا يوجد</div>'}</div>
  <div class="card"><h2>المستندات المرتبطة</h2>${w.docs.length ? `<table class="tbl"><tbody>${w.docs.map((d) => `<tr class="click" onclick="go('#/doc/${d.id}')"><td class="b">${esc(d.doc_no)}</td><td class="sm">${esc(reasonLabel(d.type, d.reason))}</td><td>${esc(d.doc_date)}</td><td>${badge(d.status)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">لا يوجد</div>'}</div></div>`
  const on = (s, fn, msg) => { const b = $(s); if (b) b.onclick = () => act(b, async () => { await fn(); render() }, msg) }
  if ($('#a-edit')) $('#a-edit').onclick = () => woForm(w)
  if ($('#a-check')) $('#a-check').onclick = (e) => act(e.currentTarget, async () => showCheck(await GET(`/work-orders/${id}/check`), w))
  if ($('#a-rel')) $('#a-rel').onclick = async (e) => {
    const b = e.currentTarget
    await act(b, async () => {
      try { const r = await POST(`/work-orders/${id}/release`); toast(`تم الإطلاق وحجز ${r.reserved_lines} بند`); render() } catch (err) {
        if (isAdmin() && err.data?.shorts) { if (await confirmBox(err.message + '\n\nهل تريد الإطلاق رغم النقص (قرار المدير)؟', 'إطلاق رغم النقص', 'bad')) { await POST(`/work-orders/${id}/release`, { allow_short: true }); toast('تم الإطلاق'); render() } } else throw err
      }
    })
  }
  const cl = $('#a-close'); if (cl) cl.onclick = async () => { if (await confirmBox('إغلاق الأمر وفك حجز الخامات المتبقية؟', 'إغلاق', 'pri')) act(cl, async () => { await POST(`/work-orders/${id}/close`); render() }, 'تم الإغلاق') }
  const cn = $('#a-cancel'); if (cn) cn.onclick = async () => { if (await confirmBox('إلغاء أمر الشغل وفك الحجز؟', 'إلغاء الأمر', 'bad')) act(cn, async () => { await POST(`/work-orders/${id}/cancel`); render() }, 'تم الإلغاء') }
  if ($('#s-save')) $('#s-save').onclick = (e) => act(e.currentTarget, async () => { await POST(`/work-orders/${id}/stage`, { stage_code: $('#s-stage').value, qty_done: +$('#s-done').value || 0, qty_scrap: +$('#s-scrap').value || 0, notes: $('#s-notes').value }); render() }, 'تم تسجيل المرحلة')
})

function showCheck(r, w) {
  const bad = r.lines.filter((l) => l.short > 0)
  modal({ title: `فحص خامات ${w.wo_no}`, wide: true, body: `${r.missing.length ? `<div class="note bad"><b>أصناف ناقصة في الوصفة/غير معرّفة:</b><br>${r.missing.map(esc).join('<br>')}</div>` : ''}
  <div class="note ${r.can_release ? 'ok' : 'bad'}">${r.can_release ? 'الرصيد المتاح يغطي كل الخامات — يمكن الإطلاق.' : `يوجد نقص في ${bad.length} صنف.`}</div>
  <div class="tbl-wrap"><table class="tbl"><thead><tr><th>الصنف</th><th>المخزن</th><th class="n">المطلوب</th><th class="n">المتاح</th><th class="n">العجز</th></tr></thead><tbody>${r.lines.map((l) => `<tr class="${l.short > 0 ? 'low' : ''}"><td><span class="code">${esc(l.code)}</span> ${esc(l.name)}</td><td class="sm">${esc(l.wh_name || '')}</td><td class="n">${fmt(l.qty_req)}</td><td class="n">${fmt(l.available)}</td><td class="n b" style="color:var(--bad)">${l.short > 0 ? fmt(l.short) : ''}</td></tr>`).join('')}</tbody></table></div>`,
    footer: [{ label: 'إغلاق', close: true }, { label: 'طباعة قائمة النواقص', fn: () => { downloadCSV('shortage-' + w.wo_no + '.csv', ['الكود', 'الصنف', 'المخزن', 'المطلوب', 'المتاح', 'العجز'], bad.map((l) => [l.code, l.name, l.wh_name, l.qty_req, l.available, l.short])); return false } }] })
}

// ------------------------------------------------------------ stock counts
route(/^\/counts$/, async (el) => {
  const r = await GET('/counts')
  el.innerHTML = `<h1 class="pt"><i class="fas fa-list-check"></i> الجرد <span class="sp"></span>${can('count.manage') ? '<button class="btn pri" id="b-new"><i class="fas fa-plus"></i> جرد جديد</button>' : ''}</h1>
  <div class="note info">الجارد (أمين المخزن) لا يرى رصيد النظام أثناء الجرد (جرد أعمى). بعد الإرسال يراجع المدير الفروقات ويعتمد التسوية.</div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>رقم الجرد</th><th>المخزن</th><th>النطاق</th><th>التاريخ</th><th class="n">تم جرده</th><th class="n">فروقات</th><th>الحالة</th></tr></thead><tbody>
  ${r.counts.map((k) => `<tr class="click" onclick="go('#/count/${k.id}')"><td class="b">${esc(k.count_no)}</td><td>${esc(k.wh_name)}</td><td class="sm">${esc(k.scope || '')}</td><td class="sm">${esc(dt(k.created_at))}</td><td class="n">${k.n_counted} / ${k.n_lines}</td><td class="n ${k.n_diff ? 'b' : ''}" style="${k.n_diff ? 'color:var(--bad)' : ''}">${k.status === 'counting' && !can('count.manage') ? '' : k.n_diff}</td><td>${badge(k.status)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد عمليات جرد</td></tr>'}</tbody></table></div></div>`
  if ($('#b-new')) $('#b-new').onclick = () => modal({ title: 'بدء جرد جديد', body: `<div class="fld"><label class="f">المخزن *</label><select class="inp" id="c-wh">${opts(S.L.warehouses, 'id', 'name', '', '— اختر —')}</select></div><div class="fld"><label class="f">المجموعة (اختياري)</label><select class="inp" id="c-group">${opts(S.L.groups, 'id', (g) => g.code + ' ' + g.name, '', 'كل مجموعات المخزن')}</select></div>
    <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="c-zero"> إدراج الأصناف ذات الرصيد صفر (لاكتشاف أصناف موجودة فعلياً وغير مسجلة)</label><div class="fld" style="margin-top:8px"><label class="f">ملاحظات</label><input class="inp" id="c-notes"></div>`,
    footer: [{ label: 'بدء الجرد', cls: 'pri', fn: async (ov) => { const wh = $('#c-wh', ov).value; if (!wh) throw new Error('اختر المخزن'); const x = await POST('/counts', { wh_id: +wh, group_id: $('#c-group', ov).value || null, include_zero: $('#c-zero', ov).checked, notes: $('#c-notes', ov).value }); toast('تم إنشاء ' + x.count_no); go('#/count/' + x.id) } }, { label: 'إلغاء', close: true }] })
})

route(/^\/count\/(\d+)$/, async (el, id) => {
  const r = await GET('/counts/' + id)
  const k = r.count, blind = r.blind
  const editing = k.status === 'counting' && can('count.enter')
  const rows = r.lines
  const diff = (l) => (l.counted_qty == null ? null : Math.round((l.counted_qty - l.system_qty) * 1000) / 1000)
  const nDiff = rows.filter((l) => diff(l) && Math.abs(diff(l)) > 0.0004).length
  const nPending = rows.filter((l) => l.counted_qty == null).length
  el.innerHTML = `<h1 class="pt"><a class="btn sm" href="#/counts"><i class="fas fa-arrow-right"></i></a> ${esc(k.count_no)} — ${esc(k.wh_name)} ${badge(k.status)}<span class="sp"></span>
   <button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة ${blind ? 'كشف الجرد' : ''}</button>
   ${editing ? '<button class="btn pri" id="a-saveall"><i class="fas fa-floppy-disk"></i> حفظ الكميات</button><button class="btn ok" id="a-submit"><i class="fas fa-paper-plane"></i> إنهاء وإرسال للاعتماد</button>' : ''}
   ${k.status === 'submitted' && isAdmin() ? '<button class="btn ok" id="a-appr"><i class="fas fa-check"></i> اعتماد وتسوية الفروقات</button><button class="btn bad" id="a-rej"><i class="fas fa-rotate-left"></i> إعادة جرد</button>' : ''}
   ${['counting', 'submitted'].includes(k.status) && can('count.manage') ? '<button class="btn bad" id="a-cancel">إلغاء الجرد</button>' : ''}</h1>
  ${k.reject_reason && k.status === 'counting' ? `<div class="note bad"><b>مطلوب إعادة الجرد:</b> ${esc(k.reject_reason)}</div>` : ''}
  ${k.adj_doc_id ? `<div class="note ok">تم اعتماد الجرد — <a href="#/doc/${k.adj_doc_id}">مستند التسوية</a></div>` : ''}
  <div class="kpis"><div class="kpi"><b>${rows.length}</b><span>بنود</span></div><div class="kpi ${nPending ? 'warn' : 'ok'}"><b>${nPending}</b><span>لم تُجرد</span></div>${blind ? '' : `<div class="kpi ${nDiff ? 'bad' : 'ok'}"><b>${nDiff}</b><span>فروقات</span></div>`}</div>
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الكود</th><th>الصنف</th><th>الدفعة</th><th>الوحدة</th>${blind ? '' : '<th class="n">رصيد النظام</th>'}<th class="n">الكمية الفعلية</th>${blind ? '' : '<th class="n">الفرق</th>'}</tr></thead><tbody>
  ${rows.map((l) => { const d = diff(l); return `<tr class="${d && Math.abs(d) > 0.0004 ? 'low' : ''}"><td><span class="code">${esc(l.code)}</span></td><td>${esc(l.name)}</td><td class="sm">${esc(l.batch_no || '-')}</td><td>${esc(l.unit)}</td>${blind ? '' : `<td class="n">${fmt(l.system_qty)}</td>`}<td class="n count-row">${editing ? `<input class="inp num" type="number" min="0" step="any" inputmode="decimal" data-id="${l.id}" value="${l.counted_qty ?? ''}">` : fmt(l.counted_qty)}</td>${blind ? '' : `<td class="n b" style="color:${d > 0 ? 'var(--ok)' : 'var(--bad)'}">${d ? (d > 0 ? '+' : '') + fmt(d) : ''}</td>`}</tr>` }).join('') || '<tr><td colspan="7" class="empty">لا توجد أصناف بأرصدة في هذا المخزن. أضف الأصناف الموجودة فعلياً من الأسفل.</td></tr>'}</tbody></table></div></div>
  ${editing ? '<div class="card no-print"><h3 style="margin-top:0">صنف موجود فعلياً وغير مدرج</h3><div class="row"><div class="fld" id="add-pk" style="flex:2"></div><div class="fld"><input class="inp num" id="add-q" type="number" min="0" step="any" placeholder="الكمية"></div><button class="btn" id="add-btn">إضافة</button></div></div>' : ''}`
  const collect = () => $$('.count-row input').map((i) => ({ id: +i.dataset.id, counted_qty: i.value === '' ? null : +i.value }))
  const saveAll = async () => { await POST(`/counts/${id}/enter`, { lines: collect() }) }
  if ($('#a-saveall')) $('#a-saveall').onclick = (e) => act(e.currentTarget, async () => { await saveAll(); render() }, 'تم حفظ الكميات')
  if ($('#a-submit')) $('#a-submit').onclick = (e) => act(e.currentTarget, async () => {
    await saveAll()
    try { await POST(`/counts/${id}/submit`) } catch (err) { if (err.data?.pending && await confirmBox(err.message, 'إرسال كجرد جزئي', 'pri')) await POST(`/counts/${id}/submit`, { allow_partial: true }); else throw err }
    toast('تم الإرسال للاعتماد'); render()
  })
  if ($('#a-appr')) $('#a-appr').onclick = async (e) => { if (await confirmBox(`اعتماد الجرد وتسوية ${nDiff} فرق في الأرصدة؟`, 'اعتماد وتسوية', 'ok')) act(e.currentTarget, async () => { const x = await POST(`/counts/${id}/approve`); toast(`تمت التسوية (${x.adjusted} بند)`); render(); refreshBadge() }) }
  if ($('#a-rej')) $('#a-rej').onclick = async (e) => { const w = await promptBox('إعادة الجرد', 'السبب', 'إعادة جرد', false); if (w !== null) act(e.currentTarget, async () => { await POST(`/counts/${id}/reject`, { reason: w }); render() }, 'أُعيد للجرد') }
  if ($('#a-cancel')) $('#a-cancel').onclick = async (e) => { if (await confirmBox('إلغاء الجرد؟', 'إلغاء', 'bad')) act(e.currentTarget, async () => { await POST(`/counts/${id}/cancel`); go('#/counts') }, 'تم الإلغاء') }
  if ($('#add-pk')) {
    let picked = null
    itemPicker($('#add-pk'), { keep: true, onPick: (it) => { picked = it } })
    $('#add-btn').onclick = (e) => act(e.currentTarget, async () => { if (!picked) throw new Error('اختر الصنف'); const q = $('#add-q').value; if (q === '') throw new Error('أدخل الكمية'); await saveAll(); await POST(`/counts/${id}/enter`, { lines: [{ id: rows[0]?.id || 0, counted_qty: rows[0]?.counted_qty ?? null }], add_item: { item_id: picked.id, counted_qty: +q } }); render() }, 'تمت الإضافة')
  }
})
