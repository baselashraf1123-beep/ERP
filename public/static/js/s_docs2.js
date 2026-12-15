/* Documents: paper view + approvals inbox */

route(/^\/doc\/(\d+)$/, async (el, id) => {
  const { document: d } = await GET('/documents/' + id)
  const co = S.L.settings
  const isOut = ['issue', 'transfer'].includes(d.type)
  const me = S.user
  const mineOrAdmin = d.created_by === me.id || isAdmin()
  const btn = []
  if (['draft', 'rejected'].includes(d.status) && can('doc.create') && mineOrAdmin) btn.push(`<a class="btn" href="#/doc/${d.id}/edit"><i class="fas fa-pen"></i> تعديل</a>`, '<button class="btn ok" id="a-send"><i class="fas fa-paper-plane"></i> إرسال للاعتماد</button>', '<button class="btn bad" id="a-del"><i class="fas fa-trash"></i> إلغاء المستند</button>')
  if (d.status === 'submitted' && canDecide(d)) btn.push('<button class="btn ok" id="a-ok"><i class="fas fa-check"></i> اعتماد</button>', '<button class="btn bad" id="a-no"><i class="fas fa-xmark"></i> رفض</button>')
  if (d.status === 'submitted' && !canDecide(d) && d.created_by === me.id) btn.push(`<span class="note" style="margin:0">بانتظار اعتماد ${d.sensitive ? 'المدير' : 'المشرف/المدير'}</span>`)
  if (d.status === 'approved' && isAdmin() && !d.reversed_by && d.type !== 'reversal') btn.push('<button class="btn bad" id="a-rev"><i class="fas fa-rotate-left"></i> عكس المستند</button>')
  const adj = ['adjust', 'convert'].includes(d.type)
  el.innerHTML = `<h1 class="pt no-print"><a class="btn sm" href="#/docs"><i class="fas fa-arrow-right"></i></a> ${esc(d.doc_no)} ${badge(d.status)}${d.reversed_by ? ' <span class="badge cancelled">تم عكسه</span>' : ''}<span class="sp"></span>${btn.join('')}<button class="btn" onclick="printPage()"><i class="fas fa-print"></i> طباعة</button></h1>
  ${d.status === 'rejected' ? `<div class="note bad no-print"><b>سبب الرفض:</b> ${esc(d.reject_reason || '')}</div>` : ''}
  ${d.sensitive && d.status === 'submitted' ? '<div class="note no-print"><i class="fas fa-shield-halved"></i> مستند حسّاس — يعتمده المدير فقط.</div>' : ''}
  <div class="paper"><div class="ph"><div><h2>${esc(co.company_name || 'Egyptian Traveler')}</h2><div class="mut">${esc(co.company_sub || '')}</div></div><div style="text-align:left"><div style="font-size:19px;font-weight:700">${esc(typeLabel(d.type))}</div><div class="no">${esc(d.doc_no)}</div></div></div>
   <div class="meta"><div><span>السبب:</span> <b>${esc(reasonLabel(d.type, d.reason))}</b></div><div><span>التاريخ:</span> <b>${esc(d.doc_date)}</b></div><div><span>الحالة:</span> <b>${esc(STATUS[d.status])}</b></div>
   ${d.wh_from_name ? `<div><span>${d.type === 'adjust' ? 'المخزن:' : 'من مخزن:'}</span> <b>${esc(d.wh_from_name)}</b></div>` : ''}${d.wh_to_name && d.wh_to !== d.wh_from ? `<div><span>إلى مخزن:</span> <b>${esc(d.wh_to_name)}</b></div>` : ''}
   ${d.party ? `<div><span>${d.type === 'receipt' ? 'المورد/المسلّم' : 'الجهة/المستلم'}:</span> <b>${esc(d.party)}</b></div>` : ''}${d.ref_no ? `<div><span>المرجع:</span> <b>${esc(d.ref_no)}</b></div>` : ''}
   ${d.wo_no ? `<div><span>أمر الشغل:</span> <b>${esc(d.wo_no)} (${esc(d.wo_model)} ${esc(d.wo_color)})</b></div>` : ''}</div>
   <table class="tbl"><thead><tr><th style="width:34px">#</th><th>الكود</th><th>الصنف</th><th>الوحدة</th>${adj ? '<th>الاتجاه</th>' : ''}<th class="n">الكمية</th><th>الدفعة</th><th>ملاحظة</th></tr></thead><tbody>
   ${d.lines.map((l, i) => `<tr><td>${i + 1}</td><td><span class="code">${esc(l.code)}</span></td><td>${esc(l.name)}</td><td>${esc(l.unit)}</td>${adj ? `<td>${l.dir === 1 ? 'إضافة' : 'خصم'}</td>` : ''}<td class="n b">${fmt(l.qty)}</td><td>${esc(l.batch_no || '')}</td><td>${esc(l.notes || '')}</td></tr>`).join('')}</tbody></table>
   ${d.notes ? `<p><b>ملاحظات:</b> ${esc(d.notes)}</p>` : ''}
   <div class="sigs"><div>أمين المخزن<br><span class="mut">${esc(d.created_by_name || '')}</span></div><div>${isOut ? 'المستلم' : 'المسلّم'}</div><div>المشرف / المراجع</div><div>اعتماد المدير<br><span class="mut">${d.status === 'approved' ? esc(d.decided_by_name || '') : ''}</span></div></div>
   <div class="pf">طُبع بتاريخ ${esc(dt(new Date().toISOString()))} — ${esc(S.dev.system)} · تطوير ${esc(S.dev.name)} ${esc(S.dev.phone)}</div></div>
  <div class="card no-print" style="margin-top:14px"><h2>السجل</h2><div class="sm mut">أنشأه: ${esc(d.created_by_name || '')} · ${esc(dt(d.created_at))}${d.submitted_at ? ' · أُرسل: ' + esc(dt(d.submitted_at)) : ''}${d.decided_at ? ` · ${d.status === 'rejected' ? 'رُفض' : 'اعتُمد'} بواسطة ${esc(d.decided_by_name || '')}: ${esc(dt(d.decided_at))}` : ''}${d.reversal_of ? ` · <a href="#/doc/${d.reversal_of}">يعكس مستنداً سابقاً</a>` : ''}${d.reversed_by ? ` · <a href="#/doc/${d.reversed_by}">مستند العكس</a>` : ''}</div></div>`
  const wire = (sel, fn, msg) => { const b = $(sel); if (b) b.onclick = () => act(b, async () => { await fn(); render() }, msg) }
  wire('#a-send', async () => { const r = await POST(`/documents/${id}/submit`); toast(r.approved ? 'تم الاعتماد' : 'تم الإرسال للاعتماد') })
  const ok = $('#a-ok'); if (ok) ok.onclick = async () => { if (await confirmBox('اعتماد المستند وتنفيذ حركة المخزون؟', 'اعتماد', 'ok')) act(ok, async () => { await POST(`/documents/${id}/approve`); render(); refreshBadge() }, 'تم الاعتماد وتحديث الأرصدة') }
  const rej = $('#a-no'); if (rej) rej.onclick = async () => { const w = await promptBox('رفض المستند', 'سبب الرفض'); if (w) act(rej, async () => { await POST(`/documents/${id}/reject`, { reason: w }); render(); refreshBadge() }, 'تم الرفض') }
  const rev = $('#a-rev'); if (rev) rev.onclick = async () => { const w = await promptBox('عكس المستند', 'سبب العكس (سيُنشأ مستند عكسي ويُعاد الرصيد)'); if (w) act(rev, async () => { await POST(`/documents/${id}/reverse`, { reason: w }); render() }, 'تم العكس') }
  const del = $('#a-del'); if (del) del.onclick = async () => { if (await confirmBox('إلغاء هذا المستند؟', 'إلغاء المستند', 'bad')) act(del, async () => { await DEL('/documents/' + id); go('#/docs') }, 'تم الإلغاء') }
})

route(/^\/approvals$/, async (el) => {
  const [r, c] = await Promise.all([GET('/approvals'), GET('/counts')])
  const cn = isAdmin() ? c.counts.filter((x) => x.status === 'submitted') : []
  el.innerHTML = `<h1 class="pt"><i class="fas fa-clipboard-check"></i> الاعتمادات المطلوبة</h1>
  ${!isAdmin() ? '<div class="note info">تظهر هنا المستندات غير الحسّاسة التي أنشأها غيرك. المستندات الحسّاسة (رصيد افتتاحي، هالك، تسويات، عكس) يعتمدها المدير فقط.</div>' : ''}
  <div class="card flush"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>الرقم</th><th>النوع</th><th>التاريخ</th><th>المخزن</th><th class="n">الأسطر</th><th>المنشئ</th><th></th></tr></thead><tbody>
  ${r.documents.map((d) => `<tr><td class="b"><a href="#/doc/${d.id}">${esc(d.doc_no)}</a>${d.sensitive ? ' <i class="fas fa-shield-halved" style="color:var(--warn)"></i>' : ''}</td><td class="sm">${esc(typeLabel(d.type))}<br><span class="mut">${esc(reasonLabel(d.type, d.reason))}</span></td><td>${esc(d.doc_date)}</td><td class="sm">${esc(d.wh_from_name || d.wh_to_name || '')}</td><td class="n">${d.n_lines}</td><td class="sm">${esc(d.created_by_name)}<br><span class="mut">${esc(dt(d.submitted_at))}</span></td>
   <td><div class="btns"><a class="btn sm" href="#/doc/${d.id}">مراجعة</a><button class="btn sm ok" data-ok="${d.id}">اعتماد</button><button class="btn sm bad" data-no="${d.id}">رفض</button></div></td></tr>`).join('') || '<tr><td colspan="7" class="empty">لا توجد مستندات بانتظار الاعتماد ✔</td></tr>'}</tbody></table></div></div>
  ${cn.length ? `<h2>جرد بانتظار الاعتماد</h2><div class="card flush"><div class="tbl-wrap"><table class="tbl"><tbody>${cn.map((k) => `<tr class="click" onclick="go('#/count/${k.id}')"><td class="b">${esc(k.count_no)}</td><td>${esc(k.wh_name)}</td><td class="n">${k.n_diff} فروقات</td><td><span class="btn sm pri">مراجعة</span></td></tr>`).join('')}</tbody></table></div></div>` : ''}`
  $$('[data-ok]').forEach((b) => (b.onclick = () => act(b, async () => { await POST(`/documents/${b.dataset.ok}/approve`); render(); refreshBadge() }, 'تم الاعتماد')))
  $$('[data-no]').forEach((b) => (b.onclick = async () => { const w = await promptBox('رفض المستند', 'سبب الرفض'); if (w) act(b, async () => { await POST(`/documents/${b.dataset.no}/reject`, { reason: w }); render(); refreshBadge() }, 'تم الرفض') }))
})
