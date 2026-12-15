import { Hono } from 'hono'
import { Env, User, AppError, ROLES, DEVELOPER, can, requirePerm, audit, body, str, norm, getSettings, r3, nowIso } from '../lib/core'
import { DOC_TYPES } from '../lib/inventory'

type H = { Bindings: Env; Variables: { user: User } }
export const catalog = new Hono<H>()
const ph = (n: number) => Array(n).fill('?').join(',')

// ------------------------------------------------------------------ lookups
catalog.get('/lookups', async (c) => {
  const db = c.env.DB
  const q = async (sql: string) => (await db.prepare(sql).all()).results
  const [warehouses, colors, models, sizes, stages, groups, units] = await Promise.all([
    q('SELECT id,code,name,kind FROM warehouses WHERE active=1 ORDER BY sort'),
    q('SELECT name,fg_code FROM colors ORDER BY sort'),
    q('SELECT code,name FROM models ORDER BY sort'),
    q('SELECT code FROM sizes ORDER BY sort'),
    q('SELECT code,name,seq FROM stages ORDER BY seq'),
    q('SELECT id,code,name,role,default_wh FROM item_groups ORDER BY code'),
    q('SELECT name,decimals FROM units'),
  ])
  const s = await getSettings(db)
  return c.json({
    warehouses, colors, models, sizes, stages, groups, units,
    doc_types: Object.entries(DOC_TYPES).map(([k, v]) => ({ key: k, label: v.label, reasons: v.reasons })),
    roles: Object.entries(ROLES).map(([k, v]) => ({ key: k, label: v.label })),
    roles_items: ['raw', 'accessory', 'semi', 'body', 'fg_piece', 'fg_set', 'tool'],
    settings: { company_name: s.company_name, company_sub: s.company_sub, label_w: s.label_w, label_h: s.label_h },
    developer: DEVELOPER,
  })
})

// ------------------------------------------------------------------ items
const ITEM_COLS = `i.id,i.code,i.name,i.unit,i.role,i.color,i.model,i.size,i.default_wh,i.track_batch,i.min_qty,i.active,i.group_id,i.family_id,i.notes`
catalog.get('/items', async (c) => {
  const q = c.req.query()
  const w: string[] = [], a: any[] = []
  if (q.q) {
    const raw = String(q.q).trim()
    for (const tok of norm(raw).split(' ').filter(Boolean).slice(0, 6)) { w.push('i.search LIKE ?'); a.push(`%${tok}%`) }
  }
  if (q.role) { w.push('i.role=?'); a.push(q.role) }
  if (q.group) { w.push('i.group_id=?'); a.push(Number(q.group)) }
  if (q.wh) { w.push('i.default_wh=?'); a.push(Number(q.wh)) }
  if (q.color) { w.push('i.color=?'); a.push(q.color) }
  if (q.model) { w.push('i.model=?'); a.push(q.model) }
  if (q.size) { w.push('i.size=?'); a.push(Number(q.size)) }
  if (q.family) { w.push('i.family_id=?'); a.push(Number(q.family)) }
  if (q.active !== 'all') { w.push('i.active=?'); a.push(q.active === '0' ? 0 : 1) }
  if (q.roles) { const r = String(q.roles).split(',').slice(0, 8); w.push(`i.role IN (${ph(r.length)})`); a.push(...r) }
  const lim = Math.min(200, Number(q.limit) || 50), off = Number(q.offset) || 0
  const whStock = q.stock_wh ? Number(q.stock_wh) : null
  const where = w.length ? 'WHERE ' + w.join(' AND ') : ''
  const exact = q.q ? String(q.q).trim() : ''
  const sql = `SELECT ${ITEM_COLS}, g.name group_name,
      COALESCE((SELECT SUM(qty) FROM stock s WHERE s.item_id=i.id ${whStock ? 'AND s.wh_id=' + whStock : ''}),0) qty
    FROM items i LEFT JOIN item_groups g ON g.id=i.group_id ${where}
    ORDER BY (i.code=?) DESC, i.code LIMIT ? OFFSET ?`
  const rs = (await c.env.DB.prepare(sql).bind(...a, exact, lim, off).all()).results
  const tot: any = await c.env.DB.prepare(`SELECT COUNT(*) n FROM items i ${where}`).bind(...a).first()
  return c.json({ items: rs, total: tot.n })
})

catalog.get('/items/by-code/:code', async (c) => {
  const it: any = await c.env.DB.prepare(`SELECT ${ITEM_COLS} FROM items i WHERE i.code=?`).bind(c.req.param('code').trim()).first()
  if (!it) throw new AppError('لا يوجد صنف بهذا الكود', 404)
  return c.json({ item: it })
})

catalog.get('/items/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const db = c.env.DB
  const it: any = await db.prepare(`SELECT ${ITEM_COLS}, g.name group_name, w.name wh_name FROM items i LEFT JOIN item_groups g ON g.id=i.group_id LEFT JOIN warehouses w ON w.id=i.default_wh WHERE i.id=?`).bind(id).first()
  if (!it) throw new AppError('الصنف غير موجود', 404)
  const stock = (await db.prepare(`SELECT s.wh_id, w.name wh_name, s.batch_id, COALESCE(b.batch_no,'') batch_no, b.received_date, b.supplier, s.qty FROM stock s JOIN warehouses w ON w.id=s.wh_id LEFT JOIN batches b ON b.id=s.batch_id WHERE s.item_id=? AND s.qty>0 ORDER BY w.sort, s.batch_id`).bind(id).all()).results
  const resv = (await db.prepare(`SELECT w.wo_no, w.id wo_id, m.wh_id, m.qty_reserved FROM wo_materials m JOIN work_orders w ON w.id=m.wo_id WHERE m.item_id=? AND m.qty_reserved>0 AND w.status IN ('released','in_progress')`).bind(id).all()).results
  const family = it.family_id ? (await db.prepare('SELECT id,code,name,color FROM items WHERE family_id=? AND id!=? ORDER BY code LIMIT 30').bind(it.family_id, id).all()).results : []
  return c.json({ item: it, stock, reservations: resv, siblings: family })
})

const UNITS = ['طقم', 'قطعة', 'كجم']
async function validateItem(c: any, b: any, id?: number) {
  const db = c.env.DB as D1Database
  const code = str(b.code, 30)
  const name = str(b.name, 150)
  if (!/^[A-Za-z0-9._-]{2,30}$/.test(code)) throw new AppError('كود الصنف: حروف إنجليزية/أرقام فقط (2-30)')
  if (!name) throw new AppError('أدخل اسم الصنف')
  const unit = UNITS.includes(b.unit) ? b.unit : (() => { throw new AppError('وحدة القياس غير صحيحة') })()
  const role = ['raw', 'accessory', 'semi', 'body', 'fg_piece', 'fg_set', 'tool'].includes(b.role) ? b.role : (() => { throw new AppError('نوع الصنف غير صحيح') })()
  if (role === 'fg_set' && unit !== 'طقم') throw new AppError('وحدة الطقم يجب أن تكون (طقم)')
  const dup: any = await db.prepare('SELECT id FROM items WHERE code=? AND id!=?').bind(code, id || 0).first()
  if (dup) throw new AppError('كود الصنف مستخدم من قبل')
  const wh = b.default_wh ? Number(b.default_wh) : null
  if (wh && !(await db.prepare('SELECT 1 FROM warehouses WHERE id=?').bind(wh).first())) throw new AppError('المخزن غير صحيح')
  const group = b.group_id ? Number(b.group_id) : null
  if (group && !(await db.prepare('SELECT 1 FROM item_groups WHERE id=?').bind(group).first())) throw new AppError('المجموعة غير صحيحة')
  const min = Number(b.min_qty || 0)
  if (!(min >= 0)) throw new AppError('الحد الأدنى غير صحيح')
  const color = b.color ? str(b.color, 30) : null
  if (color && !(await db.prepare('SELECT 1 FROM colors WHERE name=?').bind(color).first()) && !['ابيض', 'اخضر', 'احمر', 'ازرق', 'بيج', 'رصاصى', 'دهبى', 'فضى', 'بنفسجى'].includes(color)) { /* allow free colour text */ }
  const model = b.model ? str(b.model, 10) : ''
  const size = b.size ? Number(b.size) : null
  return { code, name, unit, role, wh, group, min, color, model, size, track: b.track_batch ? 1 : 0, notes: b.notes ? str(b.notes, 300) : null, family: b.family_id ? Number(b.family_id) : null }
}

catalog.post('/items', requirePerm('items.edit'), async (c) => {
  const v = await validateItem(c, await body(c))
  const r: any = await c.env.DB.prepare('INSERT INTO items(code,name,group_id,unit,role,default_wh,family_id,model,size,color,track_batch,min_qty,active,notes,search) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,1,?,?) RETURNING id')
    .bind(v.code, v.name, v.group, v.unit, v.role, v.wh, v.family, v.model, v.size, v.color, v.track, v.min, v.notes, norm(`${v.code} ${v.name} ${v.model}`)).first()
  await audit(c, 'item_create', 'item', r.id, { code: v.code, name: v.name })
  return c.json({ ok: true, id: r.id })
})
catalog.put('/items/:id', requirePerm('items.edit'), async (c) => {
  const id = Number(c.req.param('id'))
  const old: any = await c.env.DB.prepare('SELECT * FROM items WHERE id=?').bind(id).first()
  if (!old) throw new AppError('الصنف غير موجود', 404)
  const b = await body(c)
  const v = await validateItem(c, { ...b }, id)
  const used: any = await c.env.DB.prepare('SELECT (SELECT COUNT(*) FROM stock_moves WHERE item_id=?)+(SELECT COUNT(*) FROM doc_lines WHERE item_id=?) n').bind(id, id).first()
  if (used.n > 0 && (v.code !== old.code || v.unit !== old.unit)) throw new AppError('لا يمكن تغيير كود أو وحدة صنف عليه حركة. أوقف الصنف وأنشئ صنفاً جديداً')
  if (!v.family) v.family = old.family_id
  const active = b.active === undefined ? old.active : b.active ? 1 : 0
  if (!active && old.active) {
    const st: any = await c.env.DB.prepare('SELECT COALESCE(SUM(qty),0) q FROM stock WHERE item_id=?').bind(id).first()
    if (st.q > 0) throw new AppError('لا يمكن إيقاف صنف له رصيد بالمخزن')
  }
  await c.env.DB.prepare('UPDATE items SET code=?,name=?,group_id=?,unit=?,role=?,default_wh=?,family_id=?,model=?,size=?,color=?,track_batch=?,min_qty=?,active=?,notes=?,search=? WHERE id=?')
    .bind(v.code, v.name, v.group, v.unit, v.role, v.wh, v.family, v.model, v.size, v.color, v.track, v.min, active, v.notes, norm(`${v.code} ${v.name} ${v.model}`), id).run()
  await audit(c, 'item_update', 'item', id, { before: { name: old.name, active: old.active, min: old.min_qty }, after: { name: v.name, active, min: v.min } })
  return c.json({ ok: true })
})

// ------------------------------------------------------------------ recipes
export async function resolveRecipe(db: D1Database, model: string, color: string, qtySets: number) {
  const recs = (await db.prepare("SELECT id,kind FROM recipes WHERE model=? AND status='active'").bind(model).all()).results as any[]
  if (!recs.length) throw new AppError(`لا توجد وصفة فعّالة للموديل ${model}`)
  const merged = new Map<number, any>()
  const missing: string[] = []
  for (const rec of recs) {
    const lines = (await db.prepare('SELECT * FROM recipe_lines WHERE recipe_id=? ORDER BY line_no').bind(rec.id).all()).results as any[]
    for (const l of lines) {
      let item: any = null
      if (l.item_id) item = await db.prepare('SELECT id,code,name,unit,default_wh,active FROM items WHERE id=?').bind(l.item_id).first()
      else if (l.family_id) {
        item = await db.prepare('SELECT id,code,name,unit,default_wh,active FROM items WHERE family_id=? AND color=? AND active=1 LIMIT 1').bind(l.family_id, color).first()
        if (!item) {
          const f: any = await db.prepare('SELECT name FROM families WHERE id=?').bind(l.family_id).first()
          missing.push(`${f?.name || l.family_id} (${color})`)
          continue
        }
      }
      if (!item || !item.active) { missing.push(`سطر ${l.line_no} (${rec.kind})`); continue }
      let per = Number(l.qty_set || 0)
      try { Object.values(JSON.parse(l.qty_sizes || '{}')).forEach((x: any) => (per += Number(x) || 0)) } catch { /* ignore */ }
      const qty = r3(per * qtySets)
      if (qty <= 0) continue
      if (!item.default_wh) { missing.push(`${item.code} - ${item.name} (بدون مخزن افتراضي)`); continue }
      const m = merged.get(item.id)
      if (m) m.qty_req = r3(m.qty_req + qty)
      else merged.set(item.id, { item_id: item.id, code: item.code, name: item.name, unit: item.unit, wh_id: item.default_wh, qty_req: qty, src: rec.kind })
    }
  }
  return { lines: [...merged.values()], missing }
}

catalog.get('/recipes', requirePerm('recipes.view'), async (c) => {
  const rs = (await c.env.DB.prepare(`SELECT r.id,r.model,r.kind,r.name,r.version,r.status,r.notes,r.updated_at,(SELECT COUNT(*) FROM recipe_lines WHERE recipe_id=r.id) n_lines FROM recipes r ORDER BY r.model,r.kind`).all()).results
  return c.json({ recipes: rs })
})
catalog.get('/recipes/preview', requirePerm('recipes.view'), async (c) => {
  const { model, color, qty } = c.req.query()
  const r = await resolveRecipe(c.env.DB, String(model), String(color), Math.max(1, Number(qty) || 1))
  return c.json(r)
})
catalog.get('/recipes/:model/:kind', requirePerm('recipes.view'), async (c) => {
  const { model, kind } = c.req.param()
  const rec: any = await c.env.DB.prepare('SELECT * FROM recipes WHERE model=? AND kind=?').bind(model, kind).first()
  if (!rec) return c.json({ recipe: null, lines: [] })
  const lines = (await c.env.DB.prepare(`SELECT l.id,l.line_no,l.item_id,l.family_id,l.qty_set,l.qty_sizes,l.notes,i.code,i.name item_name,i.unit item_unit,f.name family_name,f.by_color,
      (SELECT COUNT(*) FROM items x WHERE x.family_id=l.family_id AND x.active=1) members,
      (SELECT unit FROM items x WHERE x.family_id=l.family_id LIMIT 1) family_unit
    FROM recipe_lines l LEFT JOIN items i ON i.id=l.item_id LEFT JOIN families f ON f.id=l.family_id WHERE l.recipe_id=? ORDER BY l.line_no`).bind(rec.id).all()).results as any[]
  lines.forEach((l) => { try { l.qty_sizes = JSON.parse(l.qty_sizes || '{}') } catch { l.qty_sizes = {} } })
  return c.json({ recipe: rec, lines })
})
catalog.put('/recipes/:model/:kind', async (c) => {
  const u = c.get('user')
  if (u.role !== 'admin') throw new AppError('تعديل الوصفات للمدير فقط', 403)
  const { model, kind } = c.req.param()
  if (!['issue', 'full'].includes(kind)) throw new AppError('نوع الوصفة غير صحيح')
  if (!(await c.env.DB.prepare('SELECT 1 FROM models WHERE code=?').bind(model).first())) throw new AppError('الموديل غير صحيح')
  const b = await body(c)
  const lines: any[] = Array.isArray(b.lines) ? b.lines : []
  if (lines.length > 200) throw new AppError('عدد البنود كبير')
  const clean: any[] = []
  const seen = new Set<string>()
  let n = 0
  for (const l of lines) {
    const item_id = l.item_id ? Number(l.item_id) : null
    const family_id = l.family_id ? Number(l.family_id) : null
    if (!item_id && !family_id) throw new AppError(`البند ${n + 1}: اختر صنفاً`)
    const key = item_id ? `i${item_id}` : `f${family_id}`
    if (seen.has(key)) throw new AppError(`البند ${n + 1}: مكرر في نفس الوصفة`)
    seen.add(key)
    if (item_id && !(await c.env.DB.prepare('SELECT 1 FROM items WHERE id=?').bind(item_id).first())) throw new AppError(`البند ${n + 1}: الصنف غير موجود`)
    if (family_id && !(await c.env.DB.prepare('SELECT 1 FROM families WHERE id=?').bind(family_id).first())) throw new AppError(`البند ${n + 1}: المجموعة غير موجودة`)
    const qs: Record<string, number> = {}
    let total = Number(l.qty_set || 0)
    if (!(total >= 0)) throw new AppError(`البند ${n + 1}: كمية غير صحيحة`)
    for (const sz of ['21', '25', '29']) { const v = Number(l.qty_sizes?.[sz] || 0); if (!(v >= 0)) throw new AppError(`البند ${n + 1}: كمية غير صحيحة`); if (v) qs[sz] = v; total += v }
    if (total <= 0) throw new AppError(`البند ${n + 1}: أدخل كمية أكبر من صفر`)
    clean.push({ line_no: ++n, item_id, family_id, qty_set: Number(l.qty_set || 0), qty_sizes: JSON.stringify(qs), notes: l.notes ? str(l.notes, 150) : null })
  }
  if (!clean.length) throw new AppError('أضف بنداً واحداً على الأقل')
  const db = c.env.DB
  let rec: any = await db.prepare('SELECT * FROM recipes WHERE model=? AND kind=?').bind(model, kind).first()
  if (!rec) {
    rec = await db.prepare('INSERT INTO recipes(model,kind,name,version,status,notes,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?) RETURNING *')
      .bind(model, kind, kind === 'full' ? `الوصفة المعيارية الشاملة للطقم - ${model}` : `وصفة صرف نصف المصنع - ${model}`, 1, 'active', b.notes ? str(b.notes, 300) : null, u.id, nowIso()).first()
  } else {
    await db.prepare('UPDATE recipes SET version=version+1, notes=?, updated_by=?, updated_at=? WHERE id=?').bind(b.notes !== undefined ? str(b.notes, 300) : rec.notes, u.id, nowIso(), rec.id).run()
  }
  const st = [db.prepare('DELETE FROM recipe_lines WHERE recipe_id=?').bind(rec.id)]
  for (const l of clean) st.push(db.prepare('INSERT INTO recipe_lines(recipe_id,line_no,item_id,family_id,qty_set,qty_sizes,notes) VALUES(?,?,?,?,?,?,?)').bind(rec.id, l.line_no, l.item_id, l.family_id, l.qty_set, l.qty_sizes, l.notes))
  await db.batch(st)
  await audit(c, 'recipe_update', 'recipe', `${model}/${kind}`, { lines: clean.length })
  return c.json({ ok: true })
})
catalog.get('/families', async (c) => {
  const q = norm(String(c.req.query().q || ''))
  const w = q.split(' ').filter(Boolean).map(() => 'f.name LIKE ?').join(' AND ')
  const rs = (await c.env.DB.prepare(`SELECT f.id,f.name,f.model,f.by_color,(SELECT COUNT(*) FROM items i WHERE i.family_id=f.id AND i.active=1) members,(SELECT unit FROM items i WHERE i.family_id=f.id LIMIT 1) unit FROM families f ${w ? 'WHERE ' + w : ''} ORDER BY f.name LIMIT 60`).bind(...q.split(' ').filter(Boolean).map((t) => `%${t}%`)).all()).results
  return c.json({ families: rs })
})
