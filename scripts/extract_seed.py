#!/usr/bin/env python3
"""Extract reference data (catalog + BOM) from the factory's Excel files into seed/*.json.
Usage: python3 scripts/extract_seed.py <Egyptian_Traveler2_optimized.xlsx> <BOOM.xlsx>
Only item definitions & recipes are read. NO balances are imported (system starts from zero).
"""
import sys, json, warnings
import openpyxl
warnings.filterwarnings('ignore')

def main(main_xlsx, boom_xlsx):
    wb = openpyxl.load_workbook(main_xlsx, read_only=True, data_only=True)
    ws = wb['قائمه الاصناف']
    groups, items, cur = [], [], None
    for r in ws.iter_rows(values_only=True):
        if not any(c is not None for c in r):
            continue
        code, name, unit = r[1], r[2], r[3]
        if name is None and code and ' - ' in str(code):
            gcode, gname = str(code).split(' - ', 1)
            groups.append({'code': gcode.strip(), 'name': gname.strip()})
            cur = gcode.strip()
            continue
        if code and name and str(code).strip() != 'الكود':
            items.append({'group': cur, 'code': str(code).strip(), 'name': str(name).strip(), 'unit': (unit or '').strip() if isinstance(unit, str) else None})
    json.dump({'groups': groups, 'items': items}, open('seed/catalog.json', 'w'), ensure_ascii=False, indent=0)
    print('catalog:', len(groups), 'groups', len(items), 'items')

    wb2 = openpyxl.load_workbook(boom_xlsx, data_only=True)
    master = []
    for r in wb2['MASTER ITEM'].iter_rows(min_row=2, values_only=True):
        if r[1] is None:
            continue
        master.append({'code': str(r[1]), 'name': r[2], 'model': r[3], 'color': r[4], 'unit': r[5]})
    bom = []
    for r in wb2['MODEL_BOM'].iter_rows(min_row=2, values_only=True):
        if r[0] is None:
            continue
        bom.append({'model': r[0], 'no': r[1], 'name': r[3], 'unit': r[4], 'qty': r[5]})
    # accessories sheet (page 2 of LINE A) kept only as REFERENCE for the manager (not loaded as a recipe)
    ws = wb2['LINE A']
    acc = []
    on = False
    for r in ws.iter_rows(values_only=True):
        if r and r[2] == 'بند المكون / الإكسسوار':
            on = True
            continue
        if on and isinstance(r[0], int) and r[2]:
            acc.append({'name': r[2], 'unit': r[4], 'q21': r[5], 'q25': r[6], 'q29': r[7]})
    json.dump({'master': master, 'model_bom': bom, 'acc_reference': acc}, open('seed/boom.json', 'w'), ensure_ascii=False, indent=0)
    print('master', len(master), 'bom lines', len(bom), 'acc ref', len(acc))

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
