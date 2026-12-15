#!/usr/bin/env python3
"""Build migrations/0002_seed_reference.sql from seed/catalog.json + seed/boom.json.
 - Items/groups/names/codes come from the factory's own item guide (dalil).
 - ALL opening balances are zero (nothing is imported).
 - Issue recipes (semi-finished issue) for PP01/PP02/PP03 come from BOOM.xlsx MODEL_BOM.
 - Finished-goods SET items (طقم) are generated per model x colour.
Run:  python3 scripts/build_seed.py
"""
import json, re, collections, sys

cat = json.load(open('seed/catalog.json'))
boom = json.load(open('seed/boom.json'))

# ------------------------------------------------------------------ lookups
COLORS = [  # name, fg_code, sort (sort follows the order the manager gave)
    ('موف', '09', 1), ('أسود', '01', 2), ('كحلى', '02', 3), ('لبنى', '06', 4), ('كشمير', '10', 5),
    ('رمادى فاتح', '04', 6), ('رمادى غامق', '05', 7), ('نبيتى', '03', 8), ('منت جرين', '07', 9), ('بترولى', '08', 10)]
MODELS = [('PP01', '02601', 1), ('PP02', '02602', 2), ('PP03', '02603', 3)]
SIZES = [21, 25, 29]
WAREHOUSES = [  # code, name, kind
    ('RAW', 'مخزن الخامات', 'raw'), ('ACC', 'مخزن الاكسسوار', 'accessory'), ('BODY', 'مخزن الجسم', 'body'),
    ('SEMI', 'مخزن نصف مصنع', 'semi'), ('FG', 'مخزن المنتج التام', 'fg'), ('TOOLS', 'مخزن الأدوات والمهمات', 'tool')]
STAGES = [('MAT', 'صرف وتجهيز الخامات', 1), ('PART', 'تصنيع الأجزاء (نصف مصنع / جسم)', 2), ('ASM', 'التجميع', 3),
          ('PACK', 'التعبئة والتغليف', 4), ('FG', 'إدخال المنتج التام للمخزن', 5)]
WH_ID = {w[0]: i + 1 for i, w in enumerate(WAREHOUSES)}

# colour detection (name text -> canonical colour)
COLOR_RX = [
    ('رمادى فاتح', r'رماد[يى]\s*فاتح'), ('رمادى غامق', r'رماد[يى]\s*غامق'),
    ('منت جرين', r'م[يى]?نت\s*جر[يى]ن?'), ('نبيتى', r'نبيت[يى]'), ('بترولى', r'بترول[يى]'),
    ('كحلى', r'كحل[يى](?:\s*غامق)?'), ('لبنى', r'لبن[يى]'), ('كشمير', r'كا?شمير'), ('موف', r'موف'),
    ('أسود', r'(?<![\u0621-\u064A])[اأ]+[سش]ود'),
    ('ابيض', r'(?<![\u0621-\u064A])ابيض'), ('اخضر', r'(?<![\u0621-\u064A])اخضر'), ('احمر', r'(?<![\u0621-\u064A])احمر'),
    ('ازرق', r'(?<![\u0621-\u064A])ازرق'), ('بيج', r'(?<![\u0621-\u064A])بيج'), ('بنفسجى', r'بنفسج[يى]?'),
    ('رصاصى', r'رصاص[يى]?'), ('دهبى', r'د[هذ]ب[يى]'), ('فضى', r'فض[يى]'),
]
CANON = {c[0] for c in COLORS}


def norm(s):
    s = (s or '').lower()
    s = re.sub(r'[\u064B-\u0652\u0640]', '', s)
    s = re.sub(r'[إأآ]', 'ا', s).replace('ى', 'ي').replace('ة', 'ه')
    return re.sub(r'\s+', ' ', s).strip()


def ws(s):
    return re.sub(r'\s+', ' ', (s or '').replace('\xa0', ' ').replace('\t', ' ')).strip()


def strip_code_prefix(name):
    name = ws(name)
    m = re.match(r'^\S+\s+-\s+(.*)$', name)
    return ws(m.group(1)) if m else name


def canon_color(raw):
    if not raw:
        return None
    raw = ws(raw)
    for c, rx in COLOR_RX:
        if re.search(rx, raw):
            return c
    return raw


def clean_base(s):
    s = ws(s)
    s = re.sub(r'F\s*O\b', 'FO', s)
    s = s.replace('تريبل', 'تربيل')
    s = re.sub(r'^ماسك مقبض عجلة', 'ماسك مقبض', s)
    s = re.sub(r'\s*-\s*', ' -', s) if re.search(r'\S-\S|\s-\S|\S\s-', s) else s
    s = re.sub(r'\s+لون$', '', s)
    s = re.sub(r'\s+', ' ', s).strip(' -')
    return s


def leather_base(name):
    n = ws(name)
    if re.search(r'سنجل\s*رفيع', n): return 'رول جلد سنجل رفيع'
    if re.search(r'سنجل\s*عريض', n): return 'رول جلد سنجل عريض'
    if re.search(r'ت[رى]يبل|تربيل', n): return 'رول جلد تربيل'
    return None


def derive(name):
    """-> (base_name, color, model, size)"""
    n = ws(name)
    model = ''
    m = re.search(r'PP0([123])', n)
    if m:
        model = 'PP0' + m.group(1)
        n = re.sub(r'\s*PP0[123]\s*', ' ', n)
    color = None
    n2 = re.sub(r'عجلة\s*(?=نبيت[يى])', '', n)
    for c, rx in COLOR_RX:
        mm = re.search(rx, n2)
        if mm:
            color = c
            n2 = (n2[:mm.start()] + ' ' + n2[mm.end():])
            break
    size = None
    ms = re.search(r'(?:م|مقاس)\s*(21|25|29)\b', n2)
    if ms:
        size = int(ms.group(1))
    return clean_base(n2), color, model, size


# ------------------------------------------------------------------ groups
def grp_role(code):
    if code in ('012', '0121'): return ('raw', 'RAW')
    if code == '0800': return ('tool', 'TOOLS')
    if code.startswith('026'): return ('fg_piece', 'FG')
    if code in ('0134', '01341', '01342', '01343', '01344'): return ('body', 'BODY')
    if code.startswith('013'): return ('semi', 'SEMI')
    if code == '0120' or code.startswith('011') or code.startswith('0012'): return ('accessory', 'ACC')
    return ('accessory', 'ACC')


TRACK_GROUPS = {'012', '0121', '01100', '0110700', '0135'}
groups = {}  # code -> dict
for g in cat['groups']:
    groups[g['code']] = {'code': g['code'], 'name': ws(g['name'])}
for code in ('02602', '02603'):
    groups.setdefault(code, {'code': code, 'name': f'طقم حقائب سفر ترولى من خامه PP موديل {code}'})
group_ids = {c: i + 1 for i, c in enumerate(groups)}

# ------------------------------------------------------------------ items (catalog)
UNIT_MAP = {'قطعه': 'قطعة', 'قطعة': 'قطعة', 'رول': 'كجم', 'كيلو': 'كجم', 'كجم': 'كجم', 'طقم': 'طقم', 'عدد': 'قطعة'}
items = []
seen = set()
for it in cat['items']:
    code = it['code'].strip()
    if code in seen or code == 'الكود':
        continue
    seen.add(code)
    items.append({'code': code, 'name': strip_code_prefix(it['name']), 'group': it['group'],
                  'unit': UNIT_MAP.get(it['unit'] or '', 'قطعة'), 'notes': None, 'active': 1})

# items present in BOOM master but missing in the guide -> add (names built from the master)
cat_codes = {i['code'] for i in items}
master_by_code = {}
for m in boom['master']:
    master_by_code['0' + m['code']] = m
added = []
for code, m in master_by_code.items():
    if code in cat_codes:
        continue
    color = canon_color(m['color'])
    if m['name'].startswith('كعب تعليقه'):
        name, grp = f"كعب تعليقه الشنطه {color} PP", '0132'
    elif m['name'].startswith('جسم شنطة مكياج'):
        name, grp = f"{m['name']} {m['model']} - {color}", '01344'
    else:
        name, grp = f"{m['name']} {color or ''}".strip(), None
    items.append({'code': code, 'name': name, 'group': grp, 'unit': 'قطعة', 'notes': 'أُضيف من ملف BOOM (غير موجود بدليل الأصناف)', 'active': 1})
    added.append(code)

# two generic set rows in the guide are superseded by the generated set codes
for it in items:
    if it['code'] in ('0260100', '0260120'):
        it['active'] = 0
        it['notes'] = 'قديم - استُبدل بأكواد الأطقم الجديدة لكل لون'

# ------------------------------------------------------------------ attributes / families
families = {}  # (base, model) -> dict


def fam(base, model, by_color_hint=False):
    k = (base, model or '')
    if k not in families:
        families[k] = {'id': len(families) + 1, 'name': base, 'model': model or '', 'colors': set()}
    return families[k]


FGCOL = {c[1]: c[0] for c in COLORS}
MODEL_BY_PREFIX = {m[1]: m[0] for m in MODELS}
for it in items:
    code = it['code']
    gcode = it['group']
    role, whk = grp_role(gcode) if gcode else ('accessory', 'ACC')
    it['role'], it['wh'] = role, WH_ID[whk]
    it['model'], it['size'], it['color'] = '', None, None
    m = master_by_code.get(code)
    if role == 'fg_piece' and re.fullmatch(r'0260\d{5}', code) and code[4:9] in ('12101',) or (role == 'fg_piece' and len(code) == 9 and code[:5] in MODEL_BY_PREFIX):
        it['model'] = MODEL_BY_PREFIX[code[:5]]
        it['size'] = int(code[5:7])
        it['color'] = FGCOL[code[7:9]]
        base = f"شنطة مقاس {it['size']}"
    elif m:
        base = clean_base(re.sub(r'\.$', '', ws(m['name'])))
        base = re.sub(r'\s*-?لون واحد$', ' -لون واحد', base) if 'لون واحد' in base else base
        it['model'] = m['model'] or ''
        it['color'] = canon_color(m['color']) if m['color'] else None
        mm = re.search(r'(?:م|مقاس)\s*(21|25|29)\b', base)
        it['size'] = int(mm.group(1)) if mm else None
        # same-name colour-less single items such as "منيل -لون واحد" keep their own family
    else:
        base, color, model, size = derive(it['name'])
        it['color'], it['model'], it['size'] = color, model, size
        if it['role'] in ('fg_piece', 'tool'):
            pass
    if gcode == '0135' or (m and ws(m['name']).startswith('رول جلد')):
        lb = leather_base(it['name'])
        if lb:
            base = lb
            if it['color'] == 'اخضر':   # الجلد الأخضر يُعامل كمنت جرين (يراجعه المدير)
                it['color'] = 'منت جرين'
                it['notes'] = 'اللون الأخضر مُعتبر منت جرين - راجع المدير'
    it['base'] = base
    f = fam(base, it['model'])
    it['fam'] = f['id']
    if it['color']:
        f['colors'].add(it['color'])
    # unit fixes
    if role == 'fg_piece':
        it['unit'] = 'قطعة'
    it['track'] = 1 if (gcode in TRACK_GROUPS or role in ('fg_piece',)) else 0

# ------------------------------------------------------------------ FG verification + sets
fg_expected = {}
for mcode, prefix, _ in MODELS:
    for s in SIZES:
        for cname, fgc, _ in COLORS:
            fg_expected[f'{prefix}{s}{fgc}'] = (mcode, s, cname)
have = {i['code'] for i in items}
missing_fg = [c for c in fg_expected if c not in have]
for code in missing_fg:
    mcode, s, cname = fg_expected[code]
    prefix = code[:5]
    gname = {'02601': '0260121', '02602': '0260221', '02603': '0260321'}[prefix]
    base = f'شنطة مقاس {s}'
    f = fam(base, mcode)
    f['colors'].add(cname)
    items.append({'code': code, 'name': f'شنطه مقاس {s} موديل {prefix} لون {cname}', 'group': gname, 'unit': 'قطعة', 'notes': 'أُضيف تلقائياً (استكمال مصفوفة المنتج التام)',
                  'active': 1, 'role': 'fg_piece', 'wh': WH_ID['FG'], 'model': mcode, 'size': s, 'color': cname, 'base': base, 'fam': f['id'], 'track': 1})
    added.append(code)

for mcode, prefix, _ in MODELS:
    f = fam('طقم حقائب سفر', mcode)
    for cname, fgc, _ in COLORS:
        f['colors'].add(cname)
        items.append({'code': f'{prefix}00{fgc}', 'name': f'طقم حقائب سفر موديل {prefix} لون {cname}', 'group': prefix, 'unit': 'طقم',
                      'notes': 'طقم = قطعة واحدة من كل مقاس (21 + 25 + 29)', 'active': 1, 'role': 'fg_set', 'wh': WH_ID['FG'],
                      'model': mcode, 'size': None, 'color': cname, 'base': 'طقم حقائب سفر', 'fam': f['id'], 'track': 1})

# colour sanity for fg pieces: name colour must agree with code colour
bad = 0
for it in items:
    if it['role'] == 'fg_piece' and len(it['code']) == 9 and it['code'][:5] in MODEL_BY_PREFIX:
        n = it['name']
        c = canon_color(n.split('لون')[-1])
        if c != it['color']:
            bad += 1
            print('!! colour mismatch', it['code'], it['name'], it['color'])
print('fg colour mismatches:', bad, '| missing fg generated:', len(missing_fg))

# group fixes for generated items with unknown group -> keep NULL group
for it in items:
    if it['group'] and it['group'] not in group_ids:
        groups[it['group']] = {'code': it['group'], 'name': it['group']}
        group_ids[it['group']] = len(group_ids) + 1

# families: by_color when >1 distinct colours among members
for f in families.values():
    f['by_color'] = 1 if len(f['colors']) > 1 else 0

# ------------------------------------------------------------------ recipes (issue recipes from MODEL_BOM)
ALIASES = {'منيل': 'منيل -لون واحد'}
fam_index = {(f['name'], f['model']): f for f in families.values()}


def find_family(name, model):
    n = clean_base(re.sub(r'\.$', '', ws(name)))
    n = ALIASES.get(n, n)
    for key in ((n, model), (n, '')):
        if key in fam_index:
            return fam_index[key]
    return None


recipe_lines = collections.defaultdict(list)
unresolved = []
for ln in boom['model_bom']:
    model = ln['model']
    f = find_family(ln['name'], model)
    if not f:
        unresolved.append((model, ln['name']))
        continue
    nm = ws(ln['name'])
    size = None
    ms = re.search(r'(?:م|مقاس)\s*(21|25|29)\b', nm)
    if ms:
        size = int(ms.group(1))
    # fixed single item (family without colour variants) -> reference the item itself
    recipe_lines[model].append({'fam': f, 'qty': ln['qty'], 'size': size})
if unresolved:
    print('!! unresolved BOM lines:', unresolved)
    sys.exit(1)


# ------------------------------------------------------------------ uniqueness check (family,color)
dups = collections.defaultdict(list)
for it in items:
    if it['color'] and it['active']:
        dups[(it['fam'], it['color'])].append(it['code'])
dd = {k: v for k, v in dups.items() if len(v) > 1}
if dd:
    print('!! duplicate (family,color):')
    for k, v in dd.items():
        print('  ', [f['name'] for f in families.values() if f['id'] == k[0]], k[1], v)

# ------------------------------------------------------------------ emit SQL
def q(v):
    if v is None: return 'NULL'
    if isinstance(v, (int, float)): return repr(v)
    return "'" + str(v).replace("'", "''") + "'"


out = []
out.append('-- AUTO-GENERATED by scripts/build_seed.py  (do not edit by hand)')
out.append('-- Reference data only. All stock balances start at ZERO.')


def multi(table, cols, rows, chunk=40):
    for i in range(0, len(rows), chunk):
        part = rows[i:i + chunk]
        out.append(f'INSERT INTO {table} ({",".join(cols)}) VALUES\n' + ',\n'.join('(' + ','.join(q(x) for x in r) + ')' for r in part) + ';')


multi('warehouses', ['id', 'code', 'name', 'kind', 'sort'], [(WH_ID[c], c, n, k, WH_ID[c]) for c, n, k in WAREHOUSES])
multi('units', ['name', 'decimals'], [('طقم', 0), ('قطعة', 0), ('كجم', 3)])
multi('colors', ['name', 'fg_code', 'sort'], COLORS)
multi('models', ['code', 'name', 'fg_prefix', 'sort'], [(c, f'موديل {c}', p, s) for c, p, s in MODELS])
multi('sizes', ['code', 'sort'], [(s, i + 1) for i, s in enumerate(SIZES)])
multi('stages', ['code', 'name', 'seq'], STAGES)
multi('item_groups', ['id', 'code', 'name', 'role', 'default_wh'],
      [(group_ids[c], c, g['name'], grp_role(c)[0], WH_ID[grp_role(c)[1]]) for c, g in groups.items()])
multi('families', ['id', 'name', 'model', 'by_color'], [(f['id'], f['name'], f['model'], f['by_color']) for f in families.values()])

items.sort(key=lambda i: i['code'])
rows = []
for n, it in enumerate(items, 1):
    it['id'] = n
    rows.append((n, it['code'], it['name'], group_ids.get(it['group']) if it['group'] else None, it['unit'], it['role'], it['wh'],
                 it['fam'], it['model'], it['size'], it['color'], it['track'], it['active'], it['notes'], norm(it['code'] + ' ' + it['name'] + ' ' + (it['model'] or ''))))
multi('items', ['id', 'code', 'name', 'group_id', 'unit', 'role', 'default_wh', 'family_id', 'model', 'size', 'color', 'track_batch', 'active', 'notes', 'search'], rows, 30)

# recipes
rid = 0
for mcode, _, _ in MODELS:
    rid += 1
    out.append(f"INSERT INTO recipes (id, model, kind, name, version, status, notes) VALUES ({rid}, {q(mcode)}, 'issue', {q('وصفة صرف نصف المصنع - ' + mcode)}, 1, 'active', {q('مستوردة من ملف BOOM (MODEL_BOM). تُصرف من مخزن نصف مصنع/الجسم وفق الصنف.')});")
    lrows = []
    for n, l in enumerate(recipe_lines[mcode], 1):
        f = l['fam']
        qs = {}
        qset = 0
        if l['size']:
            qs[str(l['size'])] = l['qty']
        else:
            qset = l['qty']
        members = [i for i in items if i['fam'] == f['id']]
        if f['by_color'] or len(members) != 1:
            lrows.append((rid, n, None, f['id'], qset, json.dumps(qs), None))
        else:
            lrows.append((rid, n, members[0]['id'], None, qset, json.dumps(qs), None))
    multi('recipe_lines', ['recipe_id', 'line_no', 'item_id', 'family_id', 'qty_set', 'qty_sizes', 'notes'], lrows)

sens = json.dumps(['opening', 'scrap', 'reversal', 'count_adjust'])
settings = [
    ('company_name', 'Egyptian Traveler'),
    ('company_sub', 'تصنيع مستلزمات وشنط السفر وشنط المكياج'),
    ('sensitive_reasons', sens),
    ('allow_self_approve', json.dumps(['admin'])),
    ('session_hours', '12'),
    ('approval_mode', 'tiered'),
    ('label_w', '50'),
    ('label_h', '30'),
    ('schema_version', '1'),
]
multi('settings', ['key', 'value'], settings)
open('migrations/0002_seed_reference.sql', 'w', encoding='utf-8').write('\n'.join(out) + '\n')

# ------------------------------------------------------------------ report
cnt = collections.Counter(i['role'] for i in items)
print('items', len(items), dict(cnt), '| families', len(families), '| groups', len(groups))
print('added (not in guide):', len(added))
print({m: len(v) for m, v in recipe_lines.items()})
print('colorless-by-color families sample:', [f['name'] for f in families.values() if f['by_color']][:12])
json.dump([{'code': i['code'], 'name': i['name'], 'fam': i['fam'], 'color': i['color'], 'model': i['model'], 'size': i['size'], 'role': i['role']} for i in items],
          open('/tmp/items_dbg.json', 'w'), ensure_ascii=False)
