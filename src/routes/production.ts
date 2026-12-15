import { Hono } from 'hono'
import { Env, User, AppError, requirePerm, can, audit, body, str, r3, today, nowIso, nextNo, norm } from '../lib/core'
import { resolveRecipe } from './catalog'

type H = { Bindings: Env; Variables: { user: User } }
export const prod = new Hono<H>()

// ------------------------------------------------------------------ helpers
async function reservedElsewhere(db: D1Database, itemId: number, whId: number, exceptWo: number) {
  const r: any = await db.prepare(`SELECT COALESCE(SUM(m.qty_reserved),0) r FROM wo_materials m JOIN work_orders o ON o.id=m.wo_id WHERE m.item_id=? AND m.wh_id=? AND m.wo_id!=? AND o.status IN ('released','in_progress')`).bind(itemId, whId, exceptWo).first()
  return r.r as number
}
async function availability(db: D1Database, itemId: number, whId: number, exceptWo: number) {
  const s: any = await db.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock WHERE item_id=? AND wh_id=?').bind(itemId, whId).first()
  return r3(s.q - (await reservedElsewhere(db, itemId, whId, exceptWo)))
}

async function woDetail(db: D1Database, id: number) {
  const wo: any = await db.prepare(`SELECT w.*, cu.full_name created_by_name FROM work_orders w LEFT JOIN users cu ON cu.id=w.created_by WHERE w.id=?`).bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  wo.materials = (await db.prepare(`SELECT m.id,m.item_id,m.wh_id,m.qty_req,m.qty_reserved,m.qty_issued,m.src,i.code,i.name,i.unit,wh.name wh_name,
      COALESCE((SELECT SUM(qty) FROM stock s WHERE s.item_id=m.item_id AND s.wh_id=m.wh_id),0) on_hand
    FROM wo_materials m JOIN items i ON i.id=m.item_id JOIN warehouses wh ON wh.id=m.wh_id WHERE m.wo_id=? ORDER BY m.line_no`).bind(id).all()).results
  wo.stages = (await db.prepare(`SELECT l.id,l.stage_code,s.name stage_name,l.qty_done,l.qty_scrap,l.notes,l.created_at,u.full_name user_name FROM wo_stage_log l JOIN stages s ON s.code=l.stage_code LEFT JOIN users u ON u.id=l.user_id WHERE l.wo_id=? ORDER BY l.id DESC`).bind(id).all()).results
  const prog = (await db.prepare(`SELECT s.code,s.name,s.seq,COALESCE(SUM(l.qty_done),0) done,COALESCE(SUM(l.qty_scrap),0) scrap FROM stages s LEFT JOIN wo_stage_log l ON l.stage_code=s.code AND l.wo_id=? GROUP BY s.code ORDER BY s.seq`).bind(id).all()).results
  wo.progress = prog
  wo.fg_in = (await db.prepare(`SELECT i.size, COALESCE(SUM(sm.qty),0) q FROM stock_moves sm JOIN items i ON i.id=sm.item_id JOIN documents d ON d.id=sm.doc_id JOIN documents o ON o.id=COALESCE(d.reversal_of,d.id) WHERE o.wo_id=? AND o.reason='production_in' AND i.role='fg_piece' GROUP BY i.size`).bind(id).all()).results
  wo.docs = (await db.prepare(`SELECT d.id,d.doc_no,d.type,d.reason,d.status,d.doc_date FROM documents d WHERE d.wo_id=? ORDER BY d.id DESC`).bind(id).all()).results
  return wo
}

// ------------------------------------------------------------------ list / detail
prod.get('/work-orders', async (c) => {
  const q = c.req.query()
  const w: string[] = [], a: any[] = []
  if (q.status) { const st = String(q.status).split(',').slice(0, 5); w.push(`w.status IN (${st.map(() => '?').join(',')})`); a.push(...st) }
  if (q.model) { w.push('w.model=?'); a.push(q.model) }
  if (q.color) { w.push('w.color=?'); a.push(q.color) }
  if (q.q) { w.push('(w.wo_no LIKE ? OR w.notes LIKE ?)'); a.push(`%${q.q}%`, `%${q.q}%`) }
  const lim = Math.min(200, Number(q.limit) || 50), off = Number(q.offset) || 0
  const rs = (await c.env.DB.prepare(`SELECT w.id,w.wo_no,w.model,w.color,w.qty_sets,w.status,w.planned_date,w.line_name,w.created_at,
      COALESCE((SELECT SUM(qty_done) FROM wo_stage_log WHERE wo_id=w.id AND stage_code='FG'),0) done_sets
    FROM work_orders w ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY w.id DESC LIMIT ? OFFSET ?`).bind(...a, lim, off).all()).results
  return c.json({ work_orders: rs })
})
prod.get('/work-orders/:id', async (c) => c.json({ work_order: await woDetail(c.env.DB, Number(c.req.param('id'))) }))

// ------------------------------------------------------------------ create / edit
async function checkModelColor(db: D1Database, model: string, color: string) {
  if (!(await db.prepare('SELECT 1 FROM models WHERE code=?').bind(model).first())) throw new AppError('الموديل غير صحيح')
  if (!(await db.prepare('SELECT 1 FROM colors WHERE name=?').bind(color).first())) throw new AppError('اللون غير صحيح')
}
prod.post('/work-orders', requirePerm('wo.manage'), async (c) => {
  const u = c.get('user')
  const b = await body(c)
  const model = str(b.model, 10), color = str(b.color, 30)
  await checkModelColor(c.env.DB, model, color)
  const qty = Number(b.qty_sets)
  if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) throw new AppError('كمية الأطقم يجب أن تكون عدداً صحيحاً موجباً')
  const no = await nextNo(c.env.DB, 'WO')
  const r: any = await c.env.DB.prepare('INSERT INTO work_orders(wo_no,model,color,qty_sets,line_name,status,planned_date,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id')
    .bind(no, model, color, qty, str(b.line_name, 30) || null, 'draft', /^\d{4}-\d{2}-\d{2}$/.test(b.planned_date || '') ? b.planned_date : today(), b.notes ? str(b.notes, 300) : null, u.id).first()
  await audit(c, 'wo_create', 'work_order', no, { model, color, qty })
  return c.json({ ok: true, id: r.id, wo_no: no })
})
prod.put('/work-orders/:id', requirePerm('wo.manage'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  if (wo.status !== 'draft') throw new AppError('لا يمكن تعديل أمر شغل بعد إطلاقه')
  const b = await body(c)
  const model = str(b.model ?? wo.model, 10), color = str(b.color ?? wo.color, 30)
  await checkModelColor(c.env.DB, model, color)
  const qty = Number(b.qty_sets ?? wo.qty_sets)
  if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) throw new AppError('كمية الأطقم يجب أن تكون عدداً صحيحاً موجباً')
  await c.env.DB.prepare('UPDATE work_orders SET model=?,color=?,qty_sets=?,line_name=?,planned_date=?,notes=? WHERE id=?')
    .bind(model, color, qty, str(b.line_name ?? wo.line_name, 30) || null, /^\d{4}-\d{2}-\d{2}$/.test(b.planned_date || '') ? b.planned_date : wo.planned_date, b.notes !== undefined ? str(b.notes, 300) : wo.notes, id).run()
  await audit(c, 'wo_update', 'work_order', wo.wo_no)
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ release (BOM explosion + reservation)
prod.get('/work-orders/:id/check', requirePerm('wo.manage'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  const r = await resolveRecipe(c.env.DB, wo.model, wo.color, wo.qty_sets)
  const lines: any[] = []
  for (const l of r.lines) {
    const avail = await availability(c.env.DB, l.item_id, l.wh_id, id)
    const wh: any = await c.env.DB.prepare('SELECT name FROM warehouses WHERE id=?').bind(l.wh_id).first()
    lines.push({ ...l, wh_name: wh?.name, available: avail, short: r3(Math.max(0, l.qty_req - avail)) })
  }
  return c.json({ lines, missing: r.missing, can_release: !r.missing.length && lines.every((x) => x.short <= 0) })
})
prod.post('/work-orders/:id/release', requirePerm('wo.manage'), async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const b = await body(c).catch(() => ({}))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  if (wo.status !== 'draft') throw new AppError('أمر الشغل ليس مسودة')
  const r = await resolveRecipe(c.env.DB, wo.model, wo.color, wo.qty_sets)
  if (r.missing.length) throw new AppError('لا يمكن الإطلاق - أصناف ناقصة في الوصفة: ' + r.missing.slice(0, 5).join('، '))
  if (!r.lines.length) throw new AppError('الوصفة فارغة')
  const shorts: string[] = []
  for (const l of r.lines) {
    const avail = await availability(c.env.DB, l.item_id, l.wh_id, id)
    if (avail + 0.0005 < l.qty_req) shorts.push(`${l.name}: مطلوب ${l.qty_req} ومتاح ${avail}`)
  }
  if (shorts.length && !(b.allow_short && u.role === 'admin')) throw new AppError('الرصيد المتاح لا يغطي الأمر. ' + shorts.slice(0, 4).join(' | ') + (shorts.length > 4 ? ` ... (+${shorts.length - 4})` : ''), 400, { shorts })
  const claim = await c.env.DB.prepare("UPDATE work_orders SET status='released', released_by=?, released_at=? WHERE id=? AND status='draft'").bind(u.id, nowIso(), id).run()
  if (!claim.meta.changes) throw new AppError('تم إطلاق الأمر بالفعل')
  const st = [c.env.DB.prepare('DELETE FROM wo_materials WHERE wo_id=?').bind(id)]
  r.lines.forEach((l, i) => st.push(c.env.DB.prepare('INSERT INTO wo_materials(wo_id,line_no,item_id,wh_id,qty_req,qty_reserved,qty_issued,src) VALUES(?,?,?,?,?,?,0,?)').bind(id, i + 1, l.item_id, l.wh_id, l.qty_req, l.qty_req, l.src)))
  await c.env.DB.batch(st)
  await audit(c, 'wo_release', 'work_order', wo.wo_no, { lines: r.lines.length, short: shorts.length })
  return c.json({ ok: true, reserved_lines: r.lines.length, short: shorts })
})
prod.post('/work-orders/:id/cancel', requirePerm('wo.manage'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  if (['completed', 'cancelled'].includes(wo.status)) throw new AppError('لا يمكن إلغاء أمر مغلق')
  const issued: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty_issued),0) q FROM wo_materials WHERE wo_id=?').bind(id).first()
  const pend: any = await c.env.DB.prepare("SELECT COUNT(*) n FROM documents WHERE wo_id=? AND status IN ('submitted','draft')").bind(id).first()
  if (pend.n) throw new AppError('يوجد مستندات غير معتمدة على هذا الأمر، أنهِها أو الغِها أولاً')
  if (issued.q > 0 && c.get('user').role !== 'admin') throw new AppError('تم صرف خامات على الأمر؛ الإلغاء للمدير فقط', 403)
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE work_orders SET status='cancelled', closed_at=? WHERE id=?").bind(nowIso(), id),
    c.env.DB.prepare('UPDATE wo_materials SET qty_reserved=0 WHERE wo_id=?').bind(id),
  ])
  await audit(c, 'wo_cancel', 'work_order', wo.wo_no, { issued: issued.q })
  return c.json({ ok: true })
})
prod.post('/work-orders/:id/close', requirePerm('wo.manage'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  if (!['released', 'in_progress'].includes(wo.status)) throw new AppError('الأمر ليس نشطاً')
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE work_orders SET status='completed', closed_at=? WHERE id=?").bind(nowIso(), id),
    c.env.DB.prepare('UPDATE wo_materials SET qty_reserved=0 WHERE wo_id=?').bind(id),
  ])
  await audit(c, 'wo_close', 'work_order', wo.wo_no)
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ stage log
prod.post('/work-orders/:id/stage', requirePerm('stage.log'), async (c) => {
  const u = c.get('user')
  const id = Number(c.req.param('id'))
  const b = await body(c)
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  if (!['released', 'in_progress'].includes(wo.status)) throw new AppError('أمر الشغل ليس نشطاً')
  const stage = String(b.stage_code || '')
  if (stage === 'FG') throw new AppError('مرحلة المنتج التام تُسجَّل تلقائياً عند اعتماد إذن إدخال المنتج')
  if (!(await c.env.DB.prepare('SELECT 1 FROM stages WHERE code=?').bind(stage).first())) throw new AppError('المرحلة غير صحيحة')
  const done = Number(b.qty_done || 0), scrap = Number(b.qty_scrap || 0)
  if (!(done >= 0 && scrap >= 0) || done + scrap <= 0) throw new AppError('أدخل كمية منتجة أو هالك')
  if (!Number.isInteger(done) || !Number.isInteger(scrap)) throw new AppError('الكميات أعداد صحيحة (أطقم)')
  const cur: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty_done),0) d FROM wo_stage_log WHERE wo_id=? AND stage_code=?').bind(id, stage).first()
  if (cur.d + done > wo.qty_sets) throw new AppError(`إجمالي المرحلة (${cur.d + done}) يتجاوز كمية الأمر (${wo.qty_sets})`)
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO wo_stage_log(wo_id,stage_code,qty_done,qty_scrap,notes,user_id) VALUES(?,?,?,?,?,?)').bind(id, stage, done, scrap, b.notes ? str(b.notes, 200) : null, u.id),
    c.env.DB.prepare("UPDATE work_orders SET status='in_progress' WHERE id=? AND status='released'").bind(id),
  ])
  await audit(c, 'wo_stage', 'work_order', wo.wo_no, { stage, done, scrap })
  return c.json({ ok: true })
})

/** يجهّز مسودة صرف خامات لأمر شغل (الكميات المتبقية) - تُرسل للشاشة لتأكيدها */
prod.get('/work-orders/:id/issue-draft', requirePerm('doc.create'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo = await woDetail(c.env.DB, id)
  if (!['released', 'in_progress'].includes(wo.status)) throw new AppError('أمر الشغل ليس نشطاً')
  const wh = Number(c.req.query().wh) || 0
  const lines = (wo.materials as any[]).filter((m) => (!wh || m.wh_id === wh) && m.qty_req - m.qty_issued > 0.0004).map((m) => ({ item_id: m.item_id, code: m.code, name: m.name, unit: m.unit, wh_id: m.wh_id, qty: r3(m.qty_req - m.qty_issued), on_hand: m.on_hand }))
  return c.json({ wo_no: wo.wo_no, lines })
})
/** مسودة إدخال المنتج التام من أمر شغل (3 قطع لكل طقم) */
prod.get('/work-orders/:id/fg-draft', requirePerm('doc.create'), async (c) => {
  const id = Number(c.req.param('id'))
  const wo: any = await c.env.DB.prepare('SELECT * FROM work_orders WHERE id=?').bind(id).first()
  if (!wo) throw new AppError('أمر الشغل غير موجود', 404)
  const pieces = (await c.env.DB.prepare("SELECT id item_id,code,name,unit,size FROM items WHERE role='fg_piece' AND model=? AND color=? AND active=1 AND size IN (21,25,29) ORDER BY size").bind(wo.model, wo.color).all()).results as any[]
  if (pieces.length !== 3) throw new AppError('لم يتم العثور على أصناف المنتج التام لهذا الموديل واللون')
  const got = (await prod_fg(c.env.DB, id)) as Record<number, number>
  const wh: any = await c.env.DB.prepare("SELECT id FROM warehouses WHERE code='FG'").first()
  return c.json({ wo_no: wo.wo_no, wh_to: wh?.id, lines: pieces.map((p) => ({ ...p, received: got[p.size] || 0, qty: Math.max(0, wo.qty_sets - (got[p.size] || 0)) })) })
})
async function prod_fg(db: D1Database, woId: number) {
  const rs = (await db.prepare(`SELECT i.size, COALESCE(SUM(sm.qty),0) q FROM stock_moves sm JOIN items i ON i.id=sm.item_id JOIN documents d ON d.id=sm.doc_id JOIN documents o ON o.id=COALESCE(d.reversal_of,d.id) WHERE o.wo_id=? AND o.reason='production_in' AND i.role='fg_piece' GROUP BY i.size`).bind(woId).all()).results as any[]
  const o: Record<number, number> = {}
  rs.forEach((r) => (o[r.size] = r.q))
  return o
}

// ------------------------------------------------------------------ stock counts
prod.get('/counts', async (c) => {
  const rs = (await c.env.DB.prepare(`SELECT k.id,k.count_no,k.status,k.scope,k.created_at,k.wh_id,w.name wh_name,u.full_name created_by_name,
      (SELECT COUNT(*) FROM count_lines WHERE count_id=k.id) n_lines,(SELECT COUNT(*) FROM count_lines WHERE count_id=k.id AND counted_qty IS NOT NULL) n_counted,
      (SELECT COUNT(*) FROM count_lines WHERE count_id=k.id AND counted_qty IS NOT NULL AND ABS(counted_qty-system_qty)>0.0004) n_diff
    FROM counts k JOIN warehouses w ON w.id=k.wh_id LEFT JOIN users u ON u.id=k.created_by ORDER BY k.id DESC LIMIT 100`).all()).results
  return c.json({ counts: rs })
})
prod.get('/counts/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT k.*,w.name wh_name FROM counts k JOIN warehouses w ON w.id=k.wh_id WHERE k.id=?').bind(id).first()
  if (!k) throw new AppError('الجرد غير موجود', 404)
  const u = c.get('user')
  const blind = u.role !== 'admin' && !can(u, 'count.manage') && k.status === 'counting' // الجارد لا يرى رصيد النظام (جرد أعمى)
  const lines = (await c.env.DB.prepare(`SELECT l.id,l.item_id,l.batch_id,l.system_qty,l.counted_qty,l.notes,i.code,i.name,i.unit,COALESCE(b.batch_no,'') batch_no FROM count_lines l JOIN items i ON i.id=l.item_id LEFT JOIN batches b ON b.id=l.batch_id WHERE l.count_id=? ORDER BY i.code,l.batch_id`).bind(id).all()).results as any[]
  if (blind) lines.forEach((l) => (l.system_qty = null))
  return c.json({ count: k, lines, blind })
})
prod.post('/counts', requirePerm('count.manage'), async (c) => {
  const u = c.get('user')
  const b = await body(c)
  const wh = Number(b.wh_id)
  if (!(await c.env.DB.prepare('SELECT 1 FROM warehouses WHERE id=?').bind(wh).first())) throw new AppError('اختر المخزن')
  const open: any = await c.env.DB.prepare("SELECT count_no FROM counts WHERE wh_id=? AND status IN ('counting','submitted')").bind(wh).first()
  if (open) throw new AppError(`يوجد جرد مفتوح لهذا المخزن (${open.count_no}) - أنهِه أو ألغِه أولاً`)
  const no = await nextNo(c.env.DB, 'CNT')
  const group = b.group_id ? Number(b.group_id) : null
  const r: any = await c.env.DB.prepare('INSERT INTO counts(count_no,wh_id,status,scope,notes,created_by) VALUES(?,?,?,?,?,?) RETURNING id').bind(no, wh, 'counting', group ? `مجموعة ${group}` : 'كل أصناف المخزن', b.notes ? str(b.notes, 200) : null, u.id).first()
  // جدول الجرد = كل صنف له رصيد في المخزن (+ الأصناف التي مخزنها الافتراضي هو نفسه عند طلب (include_zero))
  await c.env.DB.prepare(`INSERT INTO count_lines(count_id,item_id,batch_id,system_qty) SELECT ?,s.item_id,s.batch_id,s.qty FROM stock s JOIN items i ON i.id=s.item_id WHERE s.wh_id=? AND s.qty>0 ${group ? 'AND i.group_id=' + group : ''}`).bind(r.id, wh).run()
  if (b.include_zero) await c.env.DB.prepare(`INSERT OR IGNORE INTO count_lines(count_id,item_id,batch_id,system_qty) SELECT ?,i.id,0,0 FROM items i WHERE i.default_wh=? AND i.active=1 ${group ? 'AND i.group_id=' + group : ''} AND NOT EXISTS (SELECT 1 FROM stock s WHERE s.item_id=i.id AND s.wh_id=? AND s.qty>0)`).bind(r.id, wh, wh).run()
  await audit(c, 'count_create', 'count', no)
  return c.json({ ok: true, id: r.id, count_no: no })
})
prod.post('/counts/:id/enter', requirePerm('count.enter'), async (c) => {
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT * FROM counts WHERE id=?').bind(id).first()
  if (!k) throw new AppError('الجرد غير موجود', 404)
  if (k.status !== 'counting') throw new AppError('الجرد مغلق للإدخال')
  const b = await body(c)
  const rows: any[] = Array.isArray(b.lines) ? b.lines : []
  if (!rows.length || rows.length > 500) throw new AppError('بيانات غير صحيحة')
  const st: D1PreparedStatement[] = []
  for (const l of rows) {
    const q = l.counted_qty === null || l.counted_qty === '' ? null : Number(l.counted_qty)
    if (q !== null && !(q >= 0 && q < 10000000)) throw new AppError('كمية الجرد غير صحيحة')
    st.push(c.env.DB.prepare('UPDATE count_lines SET counted_qty=?, notes=? WHERE id=? AND count_id=?').bind(q, l.notes ? str(l.notes, 100) : null, Number(l.id), id))
  }
  // إضافة صنف غير مدرج بالجدول (وُجد فعلياً بالمخزن)
  if (b.add_item) {
    const it: any = await c.env.DB.prepare('SELECT id,unit FROM items WHERE id=?').bind(Number(b.add_item.item_id)).first()
    if (!it) throw new AppError('الصنف غير موجود')
    const q = Number(b.add_item.counted_qty)
    if (!(q >= 0)) throw new AppError('كمية غير صحيحة')
    const sys: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock WHERE item_id=? AND wh_id=? AND batch_id=0').bind(it.id, k.wh_id).first()
    st.push(c.env.DB.prepare('INSERT INTO count_lines(count_id,item_id,batch_id,system_qty,counted_qty) VALUES(?,?,0,?,?) ON CONFLICT(count_id,item_id,batch_id) DO UPDATE SET counted_qty=excluded.counted_qty').bind(id, it.id, sys.q, q))
  }
  await c.env.DB.batch(st)
  return c.json({ ok: true })
})
prod.post('/counts/:id/submit', requirePerm('count.enter'), async (c) => {
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT * FROM counts WHERE id=?').bind(id).first()
  if (!k) throw new AppError('الجرد غير موجود', 404)
  if (k.status !== 'counting') throw new AppError('الجرد ليس قيد الإدخال')
  const p: any = await c.env.DB.prepare('SELECT COUNT(*) n FROM count_lines WHERE count_id=? AND counted_qty IS NULL').bind(id).first()
  const b = await body(c).catch(() => ({}))
  if (p.n && !b.allow_partial) throw new AppError(`يوجد ${p.n} صنف لم يُجرد بعد. أكمل الجرد أو أرسل كجرد جزئي (الأصناف غير المجرودة لا تُسوّى)`, 400, { pending: p.n })
  await c.env.DB.prepare("UPDATE counts SET status='submitted', submitted_at=? WHERE id=?").bind(nowIso(), id).run()
  await audit(c, 'count_submit', 'count', k.count_no)
  return c.json({ ok: true })
})
prod.post('/counts/:id/approve', async (c) => {
  const u = c.get('user')
  if (u.role !== 'admin') throw new AppError('اعتماد الجرد وتسوية الفروقات للمدير فقط', 403)
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT * FROM counts WHERE id=?').bind(id).first()
  if (!k) throw new AppError('الجرد غير موجود', 404)
  if (k.status !== 'submitted') throw new AppError('الجرد ليس بانتظار الاعتماد')
  const lines = (await c.env.DB.prepare('SELECT l.*,i.track_batch FROM count_lines l JOIN items i ON i.id=l.item_id WHERE l.count_id=? AND l.counted_qty IS NOT NULL').bind(id).all()).results as any[]
  // الفرق يُحسب على الرصيد الحالي (وليس لحظة بدء الجرد) حتى لا تتضارب الحركات التي تمت أثناء الجرد
  const diffs: { item_id: number; batch_id: number; diff: number }[] = []
  for (const l of lines) {
    const cur: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock WHERE item_id=? AND wh_id=? AND batch_id=?').bind(l.item_id, k.wh_id, l.batch_id).first()
    const d = r3(l.counted_qty - cur.q)
    if (Math.abs(d) > 0.0004) diffs.push({ item_id: l.item_id, batch_id: l.batch_id, diff: d })
  }
  let docId: number | null = null
  if (diffs.length) {
    const no = await nextNo(c.env.DB, 'AD')
    const r: any = await c.env.DB.prepare("INSERT INTO documents(doc_no,type,reason,status,doc_date,wh_from,wh_to,sensitive,notes,created_by,submitted_at) VALUES(?,?,?,?,?,?,?,1,?,?,?) RETURNING id")
      .bind(no, 'adjust', 'count_adjust', 'submitted', today(), k.wh_id, k.wh_id, `تسوية جرد ${k.count_no}`, u.id, nowIso()).first()
    docId = r.id
    const st = diffs.map((d, i) => c.env.DB.prepare('INSERT INTO doc_lines(doc_id,line_no,item_id,qty,dir,batch_id,notes) VALUES(?,?,?,?,?,?,?)').bind(docId, i + 1, d.item_id, Math.abs(d.diff), d.diff > 0 ? 1 : -1, d.batch_id || null, 'فرق جرد'))
    for (let i = 0; i < st.length; i += 80) await c.env.DB.batch(st.slice(i, i + 80))
    const { postDocument } = await import('../lib/inventory')
    try { await postDocument(c.env.DB, docId!, u.id) } catch (e) { await c.env.DB.prepare("UPDATE documents SET status='cancelled' WHERE id=?").bind(docId).run(); throw e }
  }
  await c.env.DB.prepare("UPDATE counts SET status='approved', decided_by=?, decided_at=?, adj_doc_id=? WHERE id=?").bind(u.id, nowIso(), docId, id).run()
  await audit(c, 'count_approve', 'count', k.count_no, { diffs: diffs.length })
  return c.json({ ok: true, adjusted: diffs.length, doc_id: docId })
})
prod.post('/counts/:id/reject', async (c) => {
  const u = c.get('user')
  if (u.role !== 'admin') throw new AppError('للمدير فقط', 403)
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT * FROM counts WHERE id=?').bind(id).first()
  if (!k || k.status !== 'submitted') throw new AppError('الجرد ليس بانتظار الاعتماد')
  const b = await body(c)
  await c.env.DB.prepare("UPDATE counts SET status='counting', reject_reason=?, decided_by=?, decided_at=? WHERE id=?").bind(str(b.reason, 200) || 'إعادة جرد', u.id, nowIso(), id).run()
  await audit(c, 'count_reject', 'count', k.count_no)
  return c.json({ ok: true })
})
prod.post('/counts/:id/cancel', requirePerm('count.manage'), async (c) => {
  const id = Number(c.req.param('id'))
  const k: any = await c.env.DB.prepare('SELECT * FROM counts WHERE id=?').bind(id).first()
  if (!k || !['counting', 'submitted'].includes(k.status)) throw new AppError('لا يمكن إلغاء هذا الجرد')
  await c.env.DB.prepare("UPDATE counts SET status='cancelled' WHERE id=?").bind(id).run()
  await audit(c, 'count_cancel', 'count', k.count_no)
  return c.json({ ok: true })
})
