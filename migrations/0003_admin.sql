-- First manager account (temporary password, must be changed at first login)
INSERT INTO users (username, full_name, role, password_hash, must_change, active) VALUES ('admin', 'مدير النظام', 'admin', 'pbkdf2$100000$Z32QVpozPasnkaElWERGvg==$5NK4E48DnrsAkZX6sTyRO/cCpcdbKCU1EV2uhY+8vLo=', 1, 1);
