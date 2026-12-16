#!/usr/bin/env node
// Egyptian Traveler ERP - restore a JSON backup (downloaded from Settings > Backup) into a D1 database.
// Usage:  node scripts/restore.mjs erp-backup-YYYY-MM-DD.json [out.sql]
//   then: npx wrangler d1 execute <DB_NAME> --local  --file=out.sql     (local)
//     or: npx wrangler d1 execute <DB_NAME> --remote --file=out.sql     (production)
// Safety: validates the file structure and row counts first; users/passwords/sessions are NOT part of backups.
// BEFORE restoring on production take a point-in-time bookmark:  npx wrangler d1 time-travel info <DB_NAME>
import fs from 'fs'
const [file, out = 'restore.sql'] = process.argv.slice(2)
if (!file) { console.error('usage: node scripts/restore.mjs backup.json [out.sql]'); process.exit(1) }
const b = JSON.parse(fs.readFileSync(file, 'utf8'))
const ORDER = ['settings', 'counters', 'warehouses', 'units', 'colors', 'models', 'sizes', 'stages', 'item_groups', 'families', 'items', 'recipes', 'recipe_lines', 'batches', 'stock', 'documents', 'doc_lines', 'stock_moves', 'work_orders', 'wo_materials', 'wo_stage_log', 'counts', 'count_lines', 'audit_log']
if (b.system !== 'Egyptian Traveler ERP' || !b.data || !Array.isArray(b.tables)) { console.error('ملف غير صالح: ليس نسخة احتياطية من النظام'); process.exit(2) }
for (const t of ORDER) {
  const meta = b.tables.find((x) => x.name === t)
  if (!meta || !Array.isArray(b.data[t])) { console.error('جدول ناقص في النسخة: ' + t); process.exit(2) }
  // fewer rows than announced = truncated/corrupt file -> refuse. More rows = written by users while the export was running -> fine.
  if (b.data[t].length < meta.rows) { console.error(`الملف ناقص: جدول ${t} المتوقع ${meta.rows} صف والموجود ${b.data[t].length}`); process.exit(2) }
}
const q = (v) => v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : "'" + String(v).replace(/'/g, "''") + "'"
const o = ['PRAGMA defer_foreign_keys=ON;']
for (const t of [...ORDER].reverse()) o.push(`DELETE FROM ${t};`)
o.push("DELETE FROM sqlite_sequence WHERE name IN ('" + ORDER.join("','") + "');")
let n = 0
for (const t of ORDER) {
  for (const r of b.data[t]) {
    const cols = Object.keys(r).filter((k) => k !== '_rid')
    o.push(`INSERT INTO ${t}(${cols.join(',')}) VALUES(${cols.map((k) => q(r[k])).join(',')});`); n++
  }
}
fs.writeFileSync(out, o.join('\n') + '\n')
console.log(`OK: ${n} صف في ${ORDER.length} جدول -> ${out}`)
