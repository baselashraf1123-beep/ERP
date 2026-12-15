import { Hono } from 'hono'
import { Env, User, AppError, can, requirePerm, checkWhScope, audit, body, str, r3, today, nowIso, nextNo } from '../lib/core'
import { validateAndNormalize, saveDraft, postDocument, createReversal, assertCanDecide, DOC_TYPES } from '../lib/inventory'

type H = { Bindings: Env; Variables: { user: User } }
export const docs = new Hono<H>()
const ph = (n: number) => Array(n).fill('?').join(',')

// ------------------------------------------------------------------ list
docs.get('/documents', async (c) => {
  const q = c.req.query()
  const u = c.get('user')
  const w: string[] = [], a: any[] = []
  if (q.type) { w.push('d.type=?'); a.push(q.type) }
  if (q.status) { w.push('d.status=?'); a.push(q.status) }
  if (q.reason) { w.push('d.reason=?'); a.push(q.reason) }
  if (q.wh) { w.push('(d.wh_from=? OR d.wh_to=?)'); a.push(Number(q.wh), Number(q.wh)) }
  if (q.from) { w.push('d.doc_date>=?'); a.push(q.from) }
  if (q.to) { w.push('d.doc_date<=?'); a.push(q.to) }
  if (q.wo) { w.push('d.wo_id=?'); a.push(Number(q.wo)) }
  if (q.mine === '1') { w.push('d.created_by=?'); a.push(u.id) }
  if (q.q) { w.push('(d.doc_no LIKE ? OR d.party LIKE ? OR d.ref_no LIKE ?)'); a.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`) }
  if (q.item) { w.push('EXISTS (SELECT 1 FROM doc_lines x WHERE x.doc_id=d.id AND x.item_id=?)'); a.push(Number(q.item)) }
  const lim = Math.min(200, Number(q.limit) || 50), off = Number(q.offset) || 0
  const where = w.length ? 'WHERE ' + w.join(' AND ') : ''
  const rs = (await c.env.DB.prepare(`SELECT d.id,d.doc_no,d.type,d.reason,d.status,d.doc_date,d.wh_from,d.wh_to,d.party,d.sensitive,d.reversed_by,d.reversal_of,d.created_at,
      wf.name wh_from_name, wt.name wh_to_name, u.full_name created_by_name, wo.wo_no,
      (SELECT COUNT(*) FROM doc_lines WHERE doc_id=d.id) n_lines
    FROM documents d LEFT JOIN warehouses wf ON wf.id=d.wh_from LEFT JOIN warehouses wt ON wt.id=d.wh_to LEFT JOIN users u ON u.id=d.created_by LEFT JOIN work_orders wo ON wo.id=d.wo_id
    ${where} ORDER BY d.id DESC LIMIT ? OFFSET ?`).bind(...a, lim, off).all()).results
  const tot: any = await c.env.DB.prepare(`SELECT COUNT(*) n FROM documents d ${where}`).bind(...a).first()
  return c.json({ documents: rs, total: tot.n })
})

async function loadDoc(db: D1Database, id: number) {
  const d: any = await db.prepare(`SELECT d.*, wf.name wh_from_name, wt.name wh_to_name, cu.full_name created_by_name, du.full_name decided_by_name, wo.wo_no, wo.model wo_model, wo.color wo_color
    FROM documents d LEFT JOIN warehouses wf ON wf.id=d.wh_from LEFT JOIN warehouses wt ON wt.id=d.wh_to LEFT JOIN users cu ON cu.id=d.created_by LEFT JOIN users du ON du.id=d.decided_by LEFT JOIN work_orders wo ON wo.id=d.wo_id WHERE d.id=?`).bind(id).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  d.lines = (await db.prepare(`SELECT l.id,l.line_no,l.item_id,l.qty,l.dir,l.batch_no,l.batch_id,l.notes,i.code,i.name,i.unit,i.track_batch,i.color,i.size FROM doc_lines l JOIN items i ON i.id=l.item_id WHERE l.doc_id=? ORDER BY l.line_no`).bind(id).all()).results
  const t = DOC_TYPES[d.type]
  d.type_label = t?.label
  d.reason_label = t?.reasons.find((r) => r.key === d.reason)?.label
  return d
}
docs.get('/documents/:id', async (c) => c.json({ document: await loadDoc(c.env.DB, Number(c.req.param('id'))) }))

// ------------------------------------------------------------------ create / edit / workflow
docs.post('/documents', requirePerm('doc.create'), async (c) => {
  const u = c.get('user')
  const v = await validateAndNormalize(c.env.DB, await body(c))
  checkWhScope(u, v.wh_from, v.wh_to)
  const id = await saveDraft(c.env.DB, u, v)
  const doc = await loadDoc(c.env.DB, id)
  await audit(c, 'doc_create', 'document', doc.doc_no, { type: v.type, reason: v.reason, lines: v.lines.length })
  return c.json({ ok: true, id, doc_no: doc.doc_no })
})
docs.put('/documents/:id', requirePerm('doc.create'), async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const d: any = await c.env.DB.prepare('SELECT * FROM documents WHERE id=?').bind(id).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  if (!['draft', 'rejected'].includes(d.status)) throw new AppError('لا يمكن تعديل مستند بعد إرساله للاعتماد')
  if (d.created_by !== u.id && u.role !== 'admin') throw new AppError('يمكن تعديل مستنداتك فقط', 403)
  const b = await body(c)
  const v = await validateAndNormalize(c.env.DB, { ...b, type: d.type })
  checkWhScope(u, v.wh_from, v.wh_to)
  await saveDraft(c.env.DB, u, v, id)
  await audit(c, 'doc_edit', 'document', d.doc_no)
  return c.json({ ok: true })
})
docs.delete('/documents/:id', requirePerm('doc.create'), async (c) => {
  const u = c.get('user')
  const d: any = await c.env.DB.prepare('SELECT * FROM documents WHERE id=?').bind(Number(c.req.param('id'))).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  if (!['draft', 'rejected'].includes(d.status)) throw new AppError('يمكن حذف المسودات فقط. المستندات المعتمدة تُعكس ولا تُحذف')
  if (d.created_by !== u.id && u.role !== 'admin') throw new AppError('يمكن حذف مستنداتك فقط', 403)
  await c.env.DB.batch([c.env.DB.prepare("UPDATE documents SET status='cancelled' WHERE id=?").bind(d.id)])
  await audit(c, 'doc_cancel', 'document', d.doc_no)
  return c.json({ ok: true })
})

/** إرسال للاعتماد (ويُعتمد فوراً إن كان المستخدم يملك صلاحية الاعتماد المباشر على مستند غير حسّاس أنشأه غيره — غير ذلك ينتظر) */
docs.post('/documents/:id/submit', requirePerm('doc.create'), async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const d: any = await c.env.DB.prepare('SELECT * FROM documents WHERE id=?').bind(id).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  if (!['draft', 'rejected'].includes(d.status)) throw new AppError('المستند مُرسل بالفعل')
  if (d.created_by !== u.id && u.role !== 'admin') throw new AppError('يمكن إرسال مستنداتك فقط', 403)
  checkWhScope(u, d.wh_from, d.wh_to)
  // تحقق مسبق من اكتمال بيانات المستند
  const cnt: any = await c.env.DB.prepare('SELECT COUNT(*) n FROM doc_lines WHERE doc_id=?').bind(id).first()
  if (!cnt.n) throw new AppError('المستند بدون أصناف')
  await c.env.DB.prepare("UPDATE documents SET status='submitted', submitted_at=?, reject_reason=NULL WHERE id=?").bind(nowIso(), id).run()
  await audit(c, 'doc_submit', 'document', d.doc_no)
  // المدير يعتمد مستنداته مباشرة (موافقة مدمجة)
  let approved = false
  const selfOk = u.role === 'admin'
  if (selfOk) {
    await postDocument(c.env.DB, id, u.id)
    await audit(c, 'doc_approve', 'document', d.doc_no, { auto: true })
    approved = true
  }
  return c.json({ ok: true, approved })
})

docs.post('/documents/:id/approve', async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const d: any = await c.env.DB.prepare('SELECT * FROM documents WHERE id=?').bind(id).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  await assertCanDecide(c.env.DB, u, d)
  checkWhScope(u, d.wh_from, d.wh_to)
  await postDocument(c.env.DB, id, u.id)
  await audit(c, 'doc_approve', 'document', d.doc_no)
  return c.json({ ok: true })
})
docs.post('/documents/:id/reject', async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const d: any = await c.env.DB.prepare('SELECT * FROM documents WHERE id=?').bind(id).first()
  if (!d) throw new AppError('المستند غير موجود', 404)
  if (d.status !== 'submitted') throw new AppError('المستند ليس بانتظار الاعتماد')
  await assertCanDecide(c.env.DB, u, d)
  const b = await body(c)
  const why = str(b.reason, 200)
  if (!why) throw new AppError('اكتب سبب الرفض')
  await c.env.DB.prepare("UPDATE documents SET status='rejected', reject_reason=?, decided_by=?, decided_at=? WHERE id=?").bind(why, u.id, nowIso(), id).run()
  await audit(c, 'doc_reject', 'document', d.doc_no, { why })
  return c.json({ ok: true })
})
docs.post('/documents/:id/reverse', async (c) => {
  const u = c.get('user')
  if (u.role !== 'admin') throw new AppError('عكس المستندات المعتمدة للمدير فقط', 403)
  const b = await body(c)
  const why = str(b.reason, 200)
  if (!why) throw new AppError('اكتب سبب العكس')
  const r = await createReversal(c.env.DB, u, Number(c.req.param('id')), why)
  await audit(c, 'doc_reverse', 'document', r.doc_no, { of: c.req.param('id'), why })
  return c.json({ ok: true, ...r })
})

// ------------------------------------------------------------------ pending approvals
docs.get('/approvals', async (c) => {
  const u = c.get('user')
  if (!can(u, 'doc.approve')) return c.json({ documents: [], counts: 0 })
  const rs = (await c.env.DB.prepare(`SELECT d.id,d.doc_no,d.type,d.reason,d.doc_date,d.sensitive,d.created_by,u.full_name created_by_name,d.submitted_at,wf.name wh_from_name,wt.name wh_to_name,(SELECT COUNT(*) FROM doc_lines WHERE doc_id=d.id) n_lines
    FROM documents d LEFT JOIN users u ON u.id=d.created_by LEFT JOIN warehouses wf ON wf.id=d.wh_from LEFT JOIN warehouses wt ON wt.id=d.wh_to WHERE d.status='submitted' ORDER BY d.id`).all()).results as any[]
  const list = u.role === 'admin' ? rs : rs.filter((d) => !d.sensitive && d.created_by !== u.id)
  return c.json({ documents: list, counts: list.length })
})

// ------------------------------------------------------------------ stock views
docs.get('/stock', async (c) => {
  const q = c.req.query()
  const w: string[] = ['s.qty>0'], a: any[] = []
  if (q.wh) { w.push('s.wh_id=?'); a.push(Number(q.wh)) }
  if (q.item) { w.push('s.item_id=?'); a.push(Number(q.item)) }
  if (q.role) { w.push('i.role=?'); a.push(q.role) }
  if (q.group) { w.push('i.group_id=?'); a.push(Number(q.group)) }
  if (q.q) { const { norm } = await import('../lib/core'); for (const t of norm(String(q.q)).split(' ').filter(Boolean).slice(0, 5)) { w.push('i.search LIKE ?'); a.push(`%${t}%`) } }
  const lim = Math.min(500, Number(q.limit) || 100), off = Number(q.offset) || 0
  const rs = (await c.env.DB.prepare(`SELECT s.item_id,s.wh_id,s.batch_id,s.qty,i.code,i.name,i.unit,i.min_qty,i.role,w.name wh_name,COALESCE(b.batch_no,'') batch_no,
      COALESCE((SELECT SUM(m.qty_reserved) FROM wo_materials m JOIN work_orders o ON o.id=m.wo_id WHERE m.item_id=s.item_id AND m.wh_id=s.wh_id AND o.status IN ('released','in_progress')),0) reserved
    FROM stock s JOIN items i ON i.id=s.item_id JOIN warehouses w ON w.id=s.wh_id LEFT JOIN batches b ON b.id=s.batch_id WHERE ${w.join(' AND ')} ORDER BY w.sort,i.code,s.batch_id LIMIT ? OFFSET ?`).bind(...a, lim, off).all()).results
  return c.json({ stock: rs })
})
/** رصيد صنف واحد في مخزن (للاستعلام السريع أثناء إدخال المستند) */
docs.get('/stock/available', async (c) => {
  const { item, wh } = c.req.query()
  const it = Number(item), w = Number(wh)
  const tot: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock WHERE item_id=? AND wh_id=?').bind(it, w).first()
  const rsv: any = await c.env.DB.prepare(`SELECT COALESCE(SUM(m.qty_reserved),0) r FROM wo_materials m JOIN work_orders o ON o.id=m.wo_id WHERE m.item_id=? AND m.wh_id=? AND o.status IN ('released','in_progress')`).bind(it, w).first()
  const batches = (await c.env.DB.prepare(`SELECT s.batch_id,COALESCE(b.batch_no,'') batch_no,s.qty FROM stock s LEFT JOIN batches b ON b.id=s.batch_id WHERE s.item_id=? AND s.wh_id=? AND s.qty>0 ORDER BY s.batch_id`).bind(it, w).all()).results
  return c.json({ qty: tot.q, reserved: rsv.r, available: r3(tot.q - rsv.r), batches })
})
docs.get('/stock/card/:itemId', async (c) => {
  const id = Number(c.req.param('itemId'))
  const q = c.req.query()
  const w = ['m.item_id=?'], a: any[] = [id]
  if (q.wh) { w.push('m.wh_id=?'); a.push(Number(q.wh)) }
  if (q.from) { w.push('m.move_date>=?'); a.push(q.from) }
  if (q.to) { w.push('m.move_date<=?'); a.push(q.to) }
  const rs = (await c.env.DB.prepare(`SELECT m.id,m.move_date,m.qty,m.wh_id,w.name wh_name,d.doc_no,d.type,d.reason,d.party,d.id doc_id,COALESCE(b.batch_no,'') batch_no
    FROM stock_moves m JOIN documents d ON d.id=m.doc_id JOIN warehouses w ON w.id=m.wh_id LEFT JOIN batches b ON b.id=m.batch_id WHERE ${w.join(' AND ')} ORDER BY m.id DESC LIMIT 300`).bind(...a).all()).results as any[]
  return c.json({ moves: rs })
})
docs.get('/batches', async (c) => {
  const { item } = c.req.query()
  const rs = (await c.env.DB.prepare(`SELECT b.id,b.batch_no,b.received_date,b.supplier,COALESCE((SELECT SUM(qty) FROM stock WHERE batch_id=b.id),0) qty FROM batches b WHERE b.item_id=? ORDER BY b.id DESC LIMIT 100`).bind(Number(item)).all()).results
  return c.json({ batches: rs })
})
