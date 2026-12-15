-- Performance indexes for large datasets (tens of thousands of movements)
CREATE INDEX IF NOT EXISTS idx_sm_item_date ON stock_moves(item_id, move_date);
CREATE INDEX IF NOT EXISTS idx_sm_wh_item ON stock_moves(wh_id, item_id);
CREATE INDEX IF NOT EXISTS idx_sm_batch ON stock_moves(batch_id);
CREATE INDEX IF NOT EXISTS idx_stock_item ON stock(item_id);
CREATE INDEX IF NOT EXISTS idx_items_active ON items(active, role);
CREATE INDEX IF NOT EXISTS idx_items_code ON items(code);
CREATE INDEX IF NOT EXISTS idx_batches_item ON batches(item_id);
CREATE INDEX IF NOT EXISTS idx_doc_created ON documents(created_by, status);
CREATE INDEX IF NOT EXISTS idx_wo_status ON work_orders(status);
CREATE INDEX IF NOT EXISTS idx_wom_wo ON wo_materials(wo_id);
CREATE INDEX IF NOT EXISTS idx_cl_count ON count_lines(count_id);
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log(user_id, ts);
