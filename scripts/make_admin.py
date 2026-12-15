#!/usr/bin/env python3
"""Create migrations/0003_admin.sql with the first manager account.
A RANDOM temporary password is generated (only its PBKDF2 hash goes into the SQL).
The account is flagged must_change=1 so the password has to be changed at first login.
Writes the temporary password to .initial_admin_password.txt (git-ignored).
Does nothing if migrations/0003_admin.sql already exists.
"""
import os, hashlib, base64, secrets
path = 'migrations/0003_admin.sql'
if os.path.exists(path):
    print('exists - skipped'); raise SystemExit
alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
pw = ''.join(secrets.choice(alphabet) for _ in range(12))
salt = os.urandom(16)
ITER = 100000
h = hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, ITER, 32)
enc = f"pbkdf2${ITER}${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}"
open(path, 'w').write(
    "-- First manager account (temporary password, must be changed at first login)\n"
    "INSERT INTO users (username, full_name, role, password_hash, must_change, active) "
    f"VALUES ('admin', 'مدير النظام', 'admin', '{enc}', 1, 1);\n")
open('.initial_admin_password.txt', 'w').write(f'username: admin\npassword: {pw}\n')
print('created. temp password:', pw)
