import { Hono } from 'hono'
import { Env, User, AppError, requirePerm, today } from '../lib/core'

type H = { Bindings: Env; Variables: { user: User } }
export const reports = new Hono<H>()

const q = async (db: D1Database, sql: string, ...p: any[]) => (await db.prepare(sql).bind(...p).all()).results as any[]

// ---------------------------------------------------------------- dashboard (any logged-in user with 'view')
reports.get('/dashboard', requirePerm('view'), async (c) => {
  const db = c.env.DB
  const d = today()
  const [kpi]: any = await q(db, `SELECT
    (SELECT COUNT(*) FROM items WHERE active=1) items,
    (SELECT COUNT(*) FROM documents WHERE status='submitted') pending_docs,
    (SELECT COUNT(*) FROM counts WHERE status='submitted') pending_counts,
    (SELECT COUNT(*) FROM work_orders WHERE status IN ('released','in_progress')) open_wos,
    (SELECT COUNT(*) FROM documents WHERE status='approved' AND doc_date=?) docs_today,
    (SELECT COUNT(*) FROM documents WHERE status='draft') drafts`, d)
  const below = await q(db, `SELECT COUNT(*) n FROM (SELECT i.id, COALESCE(SUM(s.qty),0) q, i.min_qty FROM items i LEFT JOIN stock s ON s.item_id=i.id WHERE i.active=1 AND i.min_qty>0 GROUP BY i.id HAVING q < i.min_qty)`)
  const wh = await q(db, `SELECT w.id, w.name, COALESCE(SUM(CASE WHEN s.qty>0 THEN 1 ELSE 0 END),0) lines, COUNT(DISTINCT CASE WHEN s.qty>0 THEN s.item_id END) items FROM warehouses w LEFT JOIN stock s ON s.wh_id=w.id WHERE w.active=1 GROUP BY w.id ORDER BY w.sort, w.id`)
  const recent = await q(db, `SELECT id, doc_no, type, reason, status, doc_date FROM documents ORDER BY id DESC LIMIT 8`)
  const wos = await q(db, `SELECT id, wo_no, model, color, qty_sets, status FROM work_orders WHERE status IN ('released','in_progress') ORDER BY id DESC LIMIT 8`)
  return c.json({ kpi: { ...kpi, below_min: below[0]?.n || 0 }, warehouses: wh, recent, wos })
})

// ---------------------------------------------------------------- below minimum
reports.get('/below-min', requirePerm('reports'), async (c) => {
  const rows = await q(c.env.DB, `SELECT i.id, i.code, i.name, i.unit, i.min_qty, COALESCE(SUM(s.qty),0) qty FROM items i LEFT JOIN stock s ON s.item_id=i.id WHERE i.active=1 AND i.min_qty>0 GROUP BY i.id HAVING qty < i.min_qty ORDER BY (qty*1.0/i.min_qty), i.code LIMIT 500`)
  return c.json({ rows })
})

// ---------------------------------------------------------------- stock summary per group / warehouse
reports.get('/stock-summary', requirePerm('reports'), async (c) => {
  const wh = Number(c.req.query('wh') || 0)
  const rows = await q(c.env.DB, `SELECT g.code gcode, g.name gname, COUNT(DISTINCT s.item_id) items, ROUND(SUM(s.qty),3) qty FROM stock s JOIN items i ON i.id=s.item_id LEFT JOIN item_groups g ON g.id=i.group_id WHERE s.qty>0 ${wh ? 'AND s.wh_id=?' : ''} GROUP BY g.id ORDER BY g.code`, ...(wh ? [wh] : []))
  return c.json({ rows })
})

// ---------------------------------------------------------------- reservations
reports.get('/reservations', requirePerm('reports'), async (c) => {
  const rows = await q(c.env.DB, `SELECT w.wo_no, w.model, w.color, w.status, i.code, i.name, i.unit, m.qty_req, m.qty_reserved, m.qty_issued, wh.name wh_name FROM wo_materials m JOIN work_orders w ON w.id=m.wo_id JOIN items i ON i.id=m.item_id JOIN warehouses wh ON wh.id=m.wh_id WHERE m.qty_reserved>0 AND w.status IN ('released','in_progress') ORDER BY w.id DESC, i.code LIMIT 1000`)
  return c.json({ rows })
})

// ---------------------------------------------------------------- movements report
reports.get('/movements', requirePerm('reports'), async (c) => {
  const f = c.req.query('from') || '1970-01-01'
  const t = c.req.query('to') || '2999-12-31'
  const wh = Number(c.req.query('wh') || 0)
  const item = Number(c.req.query('item') || 0)
  const type = c.req.query('type') || ''
  const sql = `SELECT m.id, m.move_date, m.qty, d.doc_no, d.type, d.reason, i.code, i.name, i.unit, w.name wh_name, b.batch_no
    FROM stock_moves m JOIN documents d ON d.id=m.doc_id JOIN items i ON i.id=m.item_id JOIN warehouses w ON w.id=m.wh_id LEFT JOIN batches b ON b.id=m.batch_id
    WHERE m.move_date>=? AND m.move_date<=? ${wh ? 'AND m.wh_id=?' : ''} ${item ? 'AND m.item_id=?' : ''} ${type ? 'AND d.type=?' : ''}
    ORDER BY m.id DESC LIMIT 1000`
  const p: any[] = [f, t]
  if (wh) p.push(wh)
  if (item) p.push(item)
  if (type) p.push(type)
  return c.json({ rows: await q(c.env.DB, sql, ...p) })
})

// ---------------------------------------------------------------- work order progress
reports.get('/wo-progress', requirePerm('reports'), async (c) => {
  const wos = await q(c.env.DB, `SELECT w.id, w.wo_no, w.model, w.color, w.qty_sets, w.status, w.planned_date,
    (SELECT COALESCE(SUM(qty_req),0) FROM wo_materials WHERE wo_id=w.id) req,
    (SELECT COALESCE(SUM(qty_issued),0) FROM wo_materials WHERE wo_id=w.id) issued,
    (SELECT COALESCE(SUM(qty_done),0) FROM wo_stage_log WHERE wo_id=w.id AND stage_code='FG') fg_pieces
    FROM work_orders w ORDER BY w.id DESC LIMIT 300`)
  return c.json({ rows: wos })
})

// ---------------------------------------------------------------- batches in stock
reports.get('/batch-stock', requirePerm('reports'), async (c) => {
  const rows = await q(c.env.DB, `SELECT i.code, i.name, i.unit, b.batch_no, b.received_date, b.supplier, w.name wh_name, s.qty FROM stock s JOIN items i ON i.id=s.item_id JOIN batches b ON b.id=s.batch_id JOIN warehouses w ON w.id=s.wh_id WHERE s.qty>0 AND s.batch_id>0 ORDER BY b.received_date, i.code LIMIT 1000`)
  return c.json({ rows })
})

// ---------------------------------------------------------------- audit (needs audit.view)
reports.get('/audit', requirePerm('audit.view'), async (c) => {
  const limit = Math.min(500, Number(c.req.query('limit') || 200))
  const ent = c.req.query('entity')
  const rows = await q(c.env.DB, `SELECT id, ts, username, action, entity, entity_id, detail, ip FROM audit_log ${ent ? 'WHERE entity=?' : ''} ORDER BY id DESC LIMIT ${limit}`, ...(ent ? [ent] : []))
  return c.json({ rows })
})
