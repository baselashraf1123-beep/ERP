import { AppError, r3, today, nowIso, nextNo, getSettings, User, can } from './core'

// ------------------------------------------------------------------ document catalogue
export type Reason = { key: string; label: string; sensitive?: boolean }
export const DOC_TYPES: Record<string, { label: string; reasons: Reason[] }> = {
  receipt: {
    label: 'إذن إضافة',
    reasons: [
      { key: 'purchase', label: 'توريد من مورد' },
      { key: 'opening', label: 'رصيد افتتاحي', sensitive: true },
      { key: 'return_prod', label: 'مرتجع من الإنتاج' },
      { key: 'production_in', label: 'إدخال منتج من الإنتاج' },
      { key: 'other_in', label: 'إضافة أخرى' },
    ],
  },
  issue: {
    label: 'إذن صرف',
    reasons: [
      { key: 'production', label: 'صرف للإنتاج' },
      { key: 'scrap', label: 'هالك / تالف', sensitive: true },
      { key: 'return_supplier', label: 'مرتجع لمورد' },
      { key: 'sample', label: 'عينات / استخدام داخلي' },
      { key: 'other_out', label: 'صرف آخر' },
    ],
  },
  transfer: { label: 'إذن تحويل', reasons: [{ key: 'transfer', label: 'تحويل بين المخازن' }] },
  adjust: {
    label: 'تسوية مخزنية',
    reasons: [
      { key: 'count_adjust', label: 'تسوية جرد', sensitive: true },
      { key: 'manual_adjust', label: 'تسوية يدوية', sensitive: true },
    ],
  },
  convert: {
    label: 'تحويل أصناف',
    reasons: [
      { key: 'conversion', label: 'تحويل / تصنيع' },
    ],
  },
  reversal: { label: 'عكس مستند', reasons: [{ key: 'reversal', label: 'عكس مستند معتمد', sensitive: true }] },
}
export const DOC_PREFIX: Record<string, string> = { receipt: 'RC', issue: 'IS', transfer: 'TR', adjust: 'AD', convert: 'CV', reversal: 'RV' }

export function reasonInfo(type: string, reason: string) {
  const t = DOC_TYPES[type]
  const r = t?.reasons.find((x) => x.key === reason)
  if (!t || !r) throw new AppError('نوع المستند أو السبب غير صحيح')
  return r
}
export async function isSensitive(db: D1Database, type: string, reason: string) {
  const r = reasonInfo(type, reason)
  const s = await getSettings(db)
  let list: string[] = []
  try { list = JSON.parse(s.sensitive_reasons || '[]') } catch { /* ignore */ }
  if (s.approval_mode === 'all_admin') return true
  return !!r.sensitive || list.includes(reason)
}

const chunk = <T,>(a: T[], n: number) => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }
const ph = (n: number) => Array(n).fill('?').join(',')

// ------------------------------------------------------------------ validation / saving drafts
export async function validateAndNormalize(db: D1Database, input: any) {
  const type = String(input.type || '')
  const reason = String(input.reason || '')
  reasonInfo(type, reason)
  if (type === 'reversal') throw new AppError('استخدم زر (عكس المستند) من شاشة المستند')
  const wh_from = input.wh_from ? Number(input.wh_from) : null
  const wh_to = input.wh_to ? Number(input.wh_to) : null
  if (type === 'receipt' && !wh_to) throw new AppError('اختر المخزن المستلم')
  if (type === 'issue' && !wh_from) throw new AppError('اختر المخزن المصروف منه')
  if (type === 'transfer') {
    if (!wh_from || !wh_to) throw new AppError('اختر المخزن المحوَّل منه والمحوَّل إليه')
    if (wh_from === wh_to) throw new AppError('لا يمكن التحويل لنفس المخزن')
  }
  if (type === 'adjust' && !wh_from) throw new AppError('اختر المخزن')
  if (type === 'convert' && (!wh_from || !wh_to)) throw new AppError('حدّد مخزن الخصم ومخزن الإضافة')
  const lines: any[] = Array.isArray(input.lines) ? input.lines : []
  if (!lines.length) throw new AppError('أضف صنفاً واحداً على الأقل')
  if (lines.length > 150) throw new AppError('الحد الأقصى 150 سطراً في المستند الواحد')

  const ids = [...new Set(lines.map((l) => Number(l.item_id)))]
  const items: Record<number, any> = {}
  for (const part of chunk(ids, 90)) {
    const rs = (await db.prepare(`SELECT id,code,name,unit,active,track_batch,default_wh,role,model,color FROM items WHERE id IN (${ph(part.length)})`).bind(...part).all()).results as any[]
    rs.forEach((r) => (items[r.id] = r))
  }
  // الطقم = قطعة واحدة من كل مقاس (21/25/29) بنفس الموديل واللون: نفكّه تلقائياً إلى 3 قطع
  const expanded: any[] = []
  for (const l of lines) {
    const it = items[Number(l.item_id)]
    if (it && it.role === 'fg_set') {
      const ps = (await db.prepare("SELECT id,code,name,unit,active,track_batch,default_wh,role,model,color,size FROM items WHERE role='fg_piece' AND model=? AND color=? AND active=1 AND size IN (21,25,29) ORDER BY size").bind(it.model, it.color).all()).results as any[]
      if (ps.length !== 3) throw new AppError(`تعذّر تحديد قطع الطقم (${it.code}) - تأكد من وجود المقاسات 21/25/29`)
      ps.forEach((p) => { items[p.id] = p; expanded.push({ ...l, item_id: p.id, notes: l.notes || `من طقم ${it.code}` }) })
    } else expanded.push(l)
  }
  const out: any[] = []
  let n = 0
  for (const l of expanded) {
    const it = items[Number(l.item_id)]
    if (!it) throw new AppError(`السطر ${n + 1}: الصنف غير موجود`)
    if (!it.active) throw new AppError(`الصنف (${it.code}) غير مفعّل`)
    let qty = Number(l.qty)
    if (!isFinite(qty) || qty <= 0) throw new AppError(`السطر ${n + 1}: الكمية يجب أن تكون أكبر من صفر`)
    if (it.unit === 'كجم') qty = r3(qty)
    else if (!Number.isInteger(qty)) throw new AppError(`السطر ${n + 1}: الكمية لصنف بوحدة (${it.unit}) يجب أن تكون عدداً صحيحاً`)
    if (qty > 10000000) throw new AppError('الكمية كبيرة جداً')
    let dir = 1
    if (type === 'adjust' || type === 'convert') dir = Number(l.dir) === -1 ? -1 : 1
    if (type === 'issue' || type === 'transfer') dir = -1
    const batch_no = l.batch_no ? String(l.batch_no).trim().slice(0, 40) : null
    if (type === 'receipt' && it.track_batch && !batch_no) throw new AppError(`الصنف (${it.name}) يتطلب رقم دفعة`)
    if (reason === 'opening' || reason === 'purchase') {
      if (it.default_wh && wh_to && it.default_wh !== wh_to) throw new AppError(`الصنف (${it.code} - ${it.name}) لا يتبع هذا المخزن`)
    }
    out.push({ line_no: ++n, item_id: it.id, qty, dir, batch_no, batch_id: l.batch_id ? Number(l.batch_id) : null, notes: l.notes ? String(l.notes).slice(0, 200) : null })
  }
  if (type === 'convert') {
    const hasIn = out.some((x) => x.dir === 1), hasOut = out.some((x) => x.dir === -1)
    if (!hasIn || !hasOut) throw new AppError('التحويل يحتاج أصنافاً مخصومة وأصنافاً مضافة')
  }
  const wo_id = input.wo_id ? Number(input.wo_id) : null
  if (['production', 'return_prod', 'production_in'].includes(reason) && !wo_id) throw new AppError('اختر أمر الشغل المرتبط بهذا المستند')
  if (reason === 'production_in') {
    if (!wh_to) throw new AppError('اختر مخزن المنتج التام')
    for (const l of out) if (items[l.item_id].role !== 'fg_piece') throw new AppError('إدخال المنتج من الإنتاج يكون بأصناف المنتج التام فقط')
  }
  return {
    type, reason, wh_from: type === 'adjust' ? wh_from : wh_from, wh_to: type === 'adjust' ? wh_from : wh_to,
    party: input.party ? String(input.party).slice(0, 120) : null, ref_no: input.ref_no ? String(input.ref_no).slice(0, 60) : null,
    notes: input.notes ? String(input.notes).slice(0, 500) : null, doc_date: /^\d{4}-\d{2}-\d{2}$/.test(input.doc_date || '') ? input.doc_date : today(),
    wo_id, lines: out,
  }
}

export async function saveDraft(db: D1Database, user: User, v: any, existingId?: number) {
  const sensitive = (await isSensitive(db, v.type, v.reason)) ? 1 : 0
  let id = existingId
  const stmts: D1PreparedStatement[] = []
  if (!id) {
    const no = await nextNo(db, DOC_PREFIX[v.type])
    const r = await db.prepare(`INSERT INTO documents(doc_no,type,reason,status,doc_date,wh_from,wh_to,party,ref_no,wo_id,sensitive,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`)
      .bind(no, v.type, v.reason, 'draft', v.doc_date, v.wh_from, v.wh_to, v.party, v.ref_no, v.wo_id, sensitive, v.notes, user.id).first<any>()
    id = r!.id
  } else {
    stmts.push(db.prepare(`UPDATE documents SET reason=?,doc_date=?,wh_from=?,wh_to=?,party=?,ref_no=?,wo_id=?,sensitive=?,notes=?,status='draft',reject_reason=NULL WHERE id=?`)
      .bind(v.reason, v.doc_date, v.wh_from, v.wh_to, v.party, v.ref_no, v.wo_id, sensitive, v.notes, id))
    stmts.push(db.prepare('DELETE FROM doc_lines WHERE doc_id=?').bind(id))
  }
  for (const l of v.lines)
    stmts.push(db.prepare('INSERT INTO doc_lines(doc_id,line_no,item_id,qty,dir,batch_no,batch_id,notes) VALUES(?,?,?,?,?,?,?,?)').bind(id, l.line_no, l.item_id, l.qty, l.dir, l.batch_no, l.batch_id, l.notes))
  if (stmts.length) await db.batch(stmts)
  return id!
}

// ------------------------------------------------------------------ approval permission
export async function assertCanDecide(db: D1Database, user: User, doc: any) {
  if (user.role === 'admin') return
  if (!can(user, 'doc.approve')) throw new AppError('لا تملك صلاحية اعتماد المستندات', 403)
  if (doc.sensitive) throw new AppError('هذا المستند حسّاس ويعتمده المدير فقط', 403)
  if (doc.created_by === user.id) throw new AppError('لا يمكنك اعتماد مستند أنشأته بنفسك', 403)
}

// ------------------------------------------------------------------ posting engine
type Move = { item_id: number; wh_id: number; batch_id: number; qty: number }

async function stockRows(db: D1Database, itemIds: number[]) {
  const rows: any[] = []
  for (const part of chunk(itemIds, 90)) rows.push(...((await db.prepare(`SELECT item_id,wh_id,batch_id,qty FROM stock WHERE item_id IN (${ph(part.length)}) AND qty>0`).bind(...part).all()).results as any[]))
  return rows
}
async function reservedMap(db: D1Database, itemIds: number[], exceptWo: number | null) {
  const map = new Map<string, number>()
  for (const part of chunk(itemIds, 80)) {
    const rs = (await db.prepare(`SELECT m.item_id,m.wh_id,SUM(m.qty_reserved) r FROM wo_materials m JOIN work_orders w ON w.id=m.wo_id WHERE w.status IN ('released','in_progress') AND m.item_id IN (${ph(part.length)}) AND m.wo_id != ? GROUP BY m.item_id,m.wh_id`).bind(...part, exceptWo ?? 0).all()).results as any[]
    rs.forEach((r) => map.set(`${r.item_id}:${r.wh_id}`, r.r))
  }
  return map
}
async function ensureBatch(db: D1Database, itemId: number, batchNo: string, supplier: string | null, date: string) {
  await db.prepare('INSERT OR IGNORE INTO batches(item_id,batch_no,received_date,supplier) VALUES(?,?,?,?)').bind(itemId, batchNo, date, supplier).run()
  const b: any = await db.prepare('SELECT id FROM batches WHERE item_id=? AND batch_no=?').bind(itemId, batchNo).first()
  return b.id as number
}

export async function postDocument(db: D1Database, docId: number, userId: number) {
  const lock = await db.prepare("UPDATE documents SET status='posting' WHERE id=? AND status='submitted'").bind(docId).run()
  if (!lock.meta.changes) throw new AppError('المستند ليس بحالة (مُرسل للاعتماد) أو قيد المعالجة')
  try {
    const doc: any = await db.prepare('SELECT * FROM documents WHERE id=?').bind(docId).first()
    const stmts = await buildPosting(db, doc, userId)
    await db.batch(stmts)
  } catch (e) {
    await db.prepare("UPDATE documents SET status='submitted' WHERE id=? AND status='posting'").bind(docId).run()
    throw e
  }
}

async function buildPosting(db: D1Database, doc: any, userId: number): Promise<D1PreparedStatement[]> {
  const lines = (await db.prepare('SELECT dl.*,i.code,i.name,i.unit,i.track_batch,i.role,i.size FROM doc_lines dl JOIN items i ON i.id=dl.item_id WHERE dl.doc_id=? ORDER BY dl.line_no').bind(doc.id).all()).results as any[]
  if (!lines.length) throw new AppError('المستند بدون أصناف')
  const moves: Move[] = []
  const stmts: D1PreparedStatement[] = []
  const t = doc.type

  if (t === 'reversal') {
    const orig = (await db.prepare('SELECT item_id,wh_id,batch_id,qty FROM stock_moves WHERE doc_id=?').bind(doc.reversal_of).all()).results as any[]
    orig.forEach((m) => moves.push({ item_id: m.item_id, wh_id: m.wh_id, batch_id: m.batch_id, qty: -m.qty }))
  } else {
    const outLines = lines.filter((l) => (t === 'issue' || t === 'transfer') || ((t === 'adjust' || t === 'convert') && l.dir === -1))
    const inLines = lines.filter((l) => t === 'receipt' || ((t === 'adjust' || t === 'convert') && l.dir === 1))
    const itemIds = [...new Set(lines.map((l) => l.item_id))]
    const srows = outLines.length ? await stockRows(db, itemIds) : []
    const resv = outLines.length ? await reservedMap(db, itemIds, doc.reason === 'production' ? doc.wo_id : null) : new Map()
    const outWh = doc.wh_from as number
    // availability per (item)
    const need = new Map<number, number>()
    outLines.forEach((l) => need.set(l.item_id, r3((need.get(l.item_id) || 0) + l.qty)))
    for (const [iid, q] of need) {
      const tot = srows.filter((r) => r.item_id === iid && r.wh_id === outWh).reduce((a, r) => a + r.qty, 0)
      const free = r3(tot - (resv.get(`${iid}:${outWh}`) || 0))
      if (q > free + 0.0005) {
        const l = lines.find((x) => x.item_id === iid)
        const rsv = resv.get(`${iid}:${outWh}`) || 0
        throw new AppError(`الرصيد المتاح غير كافٍ للصنف (${l.code} - ${l.name}): المطلوب ${q} والمتاح ${free}${rsv ? ` (محجوز لأوامر شغل أخرى ${r3(rsv)})` : ''}`, 400)
      }
    }
    // allocate outs (specific batch or FIFO)
    const left = new Map<string, number>() // remaining per stock row while allocating
    srows.forEach((r) => left.set(`${r.item_id}:${r.wh_id}:${r.batch_id}`, r.qty))
    for (const l of outLines) {
      let want = l.qty
      let cand = srows.filter((r) => r.item_id === l.item_id && r.wh_id === outWh).sort((a, b) => a.batch_id - b.batch_id)
      let bid: number | null = l.batch_id
      if (!bid && l.batch_no) {
        const b: any = await db.prepare('SELECT id FROM batches WHERE item_id=? AND batch_no=?').bind(l.item_id, l.batch_no).first()
        if (!b) throw new AppError(`الدفعة ${l.batch_no} غير موجودة للصنف ${l.name}`)
        bid = b.id
      }
      if (bid) cand = cand.filter((r) => r.batch_id === bid)
      for (const r of cand) {
        if (want <= 0.0004) break
        const k = `${r.item_id}:${r.wh_id}:${r.batch_id}`
        const avail = left.get(k) || 0
        const take = r3(Math.min(avail, want))
        if (take <= 0) continue
        left.set(k, r3(avail - take)); want = r3(want - take)
        moves.push({ item_id: l.item_id, wh_id: outWh, batch_id: r.batch_id, qty: -take })
        if (t === 'transfer') moves.push({ item_id: l.item_id, wh_id: doc.wh_to, batch_id: r.batch_id, qty: take })
      }
      if (want > 0.0004) throw new AppError(`رصيد الدفعة المحددة لا يكفي للصنف (${l.code} - ${l.name})`)
    }
    for (const l of inLines) {
      let bid = l.batch_id || 0
      if (l.track_batch) {
        if (!bid) {
          if (!l.batch_no) throw new AppError(`الصنف (${l.name}) يتطلب رقم دفعة`)
          bid = await ensureBatch(db, l.item_id, l.batch_no, doc.party, doc.doc_date)
        }
      } else bid = 0
      moves.push({ item_id: l.item_id, wh_id: t === 'receipt' ? doc.wh_to : doc.wh_to, batch_id: bid, qty: l.qty })
    }
  }

  // ---- work-order side effects (validation first)
  const sign = t === 'reversal' ? -1 : 1
  let origDoc: any = null
  if (t === 'reversal') origDoc = await db.prepare('SELECT * FROM documents WHERE id=?').bind(doc.reversal_of).first()
  const effDoc = t === 'reversal' ? origDoc : doc
  if (effDoc.wo_id) {
    const wo: any = await db.prepare('SELECT * FROM work_orders WHERE id=?').bind(effDoc.wo_id).first()
    if (!wo) throw new AppError('أمر الشغل المرتبط غير موجود')
    if (sign > 0 && !['released', 'in_progress'].includes(wo.status)) throw new AppError(`أمر الشغل ${wo.wo_no} ليس نشطاً (الحالة: ${wo.status})`)
    if (effDoc.reason === 'production') {
      const mats = (await db.prepare('SELECT * FROM wo_materials WHERE wo_id=?').bind(wo.id).all()).results as any[]
      const agg = new Map<number, number>()
      lines.forEach((l) => agg.set(l.item_id, r3((agg.get(l.item_id) || 0) + l.qty)))
      for (const [iid, q] of agg) {
        const m = mats.find((x) => x.item_id === iid)
        if (sign > 0) {
          if (!m) throw new AppError('أحد الأصناف ليس ضمن مستلزمات أمر الشغل')
          if (q > r3(m.qty_req - m.qty_issued) + 0.0005) throw new AppError(`الكمية أكبر من المتبقي المطلوب لأمر الشغل (المتبقي ${r3(m.qty_req - m.qty_issued)})`)
          stmts.push(db.prepare("UPDATE wo_materials SET qty_issued=qty_issued+?, qty_reserved=MAX(0,qty_reserved-?) WHERE wo_id=? AND item_id=?").bind(q, q, wo.id, iid))
        } else if (m) {
          stmts.push(db.prepare("UPDATE wo_materials SET qty_issued=MAX(0,qty_issued-?), qty_reserved=MAX(0,MIN(qty_req-MAX(0,qty_issued-?),qty_reserved+?)) WHERE wo_id=? AND item_id=?").bind(q, q, q, wo.id, iid))
        }
      }
      if (sign > 0 && wo.status === 'released') stmts.push(db.prepare("UPDATE work_orders SET status='in_progress' WHERE id=?").bind(wo.id))
    } else if (effDoc.reason === 'return_prod') {
      for (const l of lines) stmts.push(db.prepare('UPDATE wo_materials SET qty_issued=MAX(0,qty_issued-(?)) WHERE wo_id=? AND item_id=?').bind(sign * l.qty, wo.id, l.item_id))
    } else if (effDoc.reason === 'production_in') {
      const rs = (await db.prepare(`SELECT i.size, SUM(sm.qty) q FROM stock_moves sm JOIN items i ON i.id=sm.item_id JOIN documents d ON d.id=sm.doc_id JOIN documents o ON o.id=COALESCE(d.reversal_of,d.id) WHERE o.wo_id=? AND o.reason='production_in' AND i.role='fg_piece' AND sm.wh_id=? GROUP BY i.size`).bind(wo.id, (t === 'reversal' ? origDoc.wh_to : doc.wh_to)).all()).results as any[]
      const cur: Record<number, number> = { 21: 0, 25: 0, 29: 0 }
      rs.forEach((r) => { if (r.size) cur[r.size] = r.q })
      const delta: Record<number, number> = { 21: 0, 25: 0, 29: 0 }
      lines.forEach((l) => { if (l.role === 'fg_piece' && l.size) delta[l.size] += sign * l.qty })
      const sets = (o: Record<number, number>) => Math.min(o[21], o[25], o[29])
      const after = { 21: cur[21] + delta[21], 25: cur[25] + delta[25], 29: cur[29] + delta[29] }
      if (sign > 0) for (const sz of [21, 25, 29]) if ((after as any)[sz] > wo.qty_sets) throw new AppError(`إجمالي المقاس ${sz} المستلم (${(after as any)[sz]}) يتجاوز كمية أمر الشغل (${wo.qty_sets})`)
      const dSets = sets(after) - sets(cur)
      stmts.push(db.prepare('INSERT INTO wo_stage_log(wo_id,stage_code,qty_done,notes,user_id) VALUES(?,?,?,?,?)').bind(wo.id, 'FG', dSets, `${sign > 0 ? 'إدخال' : 'عكس إدخال'} منتج تام (${doc.doc_no}) - 21:${delta[21]} 25:${delta[25]} 29:${delta[29]}`, userId))
      if (sign > 0 && sets(after) >= wo.qty_sets) {
        stmts.push(db.prepare("UPDATE work_orders SET status='completed', closed_at=? WHERE id=?").bind(nowIso(), wo.id))
        stmts.push(db.prepare('UPDATE wo_materials SET qty_reserved=0 WHERE wo_id=?').bind(wo.id))
      } else if (sign < 0 && wo.status === 'completed' && sets(after) < wo.qty_sets) {
        stmts.push(db.prepare("UPDATE work_orders SET status='in_progress', closed_at=NULL WHERE id=?").bind(wo.id))
      }
    }
  }

  // ---- ledger + stock
  for (const m of moves) {
    if (m.qty > 0)
      stmts.push(db.prepare('INSERT INTO stock(item_id,wh_id,batch_id,qty) VALUES(?,?,?,?) ON CONFLICT(item_id,wh_id,batch_id) DO UPDATE SET qty=qty+excluded.qty').bind(m.item_id, m.wh_id, m.batch_id, m.qty))
    else
      stmts.push(db.prepare('UPDATE stock SET qty=qty+? WHERE item_id=? AND wh_id=? AND batch_id=?').bind(m.qty, m.item_id, m.wh_id, m.batch_id))
    stmts.push(db.prepare('INSERT INTO stock_moves(doc_id,item_id,wh_id,batch_id,qty,move_date) VALUES(?,?,?,?,?,?)').bind(doc.id, m.item_id, m.wh_id, m.batch_id, m.qty, doc.doc_date))
  }
  stmts.push(db.prepare("DELETE FROM stock WHERE qty<=0.0004 AND qty>=-0.0005"))
  stmts.push(db.prepare("UPDATE documents SET status='approved', decided_by=?, decided_at=? WHERE id=? AND status='posting'").bind(userId, nowIso(), doc.id))
  if (t === 'reversal') stmts.push(db.prepare('UPDATE documents SET reversed_by=? WHERE id=?').bind(doc.id, doc.reversal_of))
  return stmts
}

// ------------------------------------------------------------------ reversal
export async function createReversal(db: D1Database, user: User, origId: number, reason: string) {
  const orig: any = await db.prepare('SELECT * FROM documents WHERE id=?').bind(origId).first()
  if (!orig) throw new AppError('المستند غير موجود', 404)
  if (orig.status !== 'approved') throw new AppError('يمكن عكس المستندات المعتمدة فقط')
  if (orig.type === 'reversal') throw new AppError('لا يمكن عكس مستند عكس')
  if (orig.reversed_by) throw new AppError('تم عكس هذا المستند من قبل')
  const no = await nextNo(db, 'RV')
  const r: any = await db.prepare(`INSERT INTO documents(doc_no,type,reason,status,doc_date,wh_from,wh_to,wo_id,reversal_of,sensitive,notes,created_by,submitted_at) VALUES(?,?,?,?,?,?,?,?,?,1,?,?,?) RETURNING id`)
    .bind(no, 'reversal', 'reversal', 'submitted', today(), orig.wh_from, orig.wh_to, null, orig.id, `عكس المستند ${orig.doc_no}: ${reason}`, user.id, nowIso()).first()
  await db.prepare('INSERT INTO doc_lines(doc_id,line_no,item_id,qty,dir,batch_no,batch_id,notes) SELECT ?,line_no,item_id,qty,-dir,batch_no,batch_id,notes FROM doc_lines WHERE doc_id=?').bind(r.id, orig.id).run()
  try { await postDocument(db, r.id, user.id) } catch (e) {
    await db.prepare('DELETE FROM documents WHERE id=?').bind(r.id).run()
    throw e
  }
  return { id: r.id as number, doc_no: no }
}
