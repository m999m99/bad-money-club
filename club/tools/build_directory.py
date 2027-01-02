"""Merge directory_additions.py into club/services.js (keeps every existing entry unchanged).
Usage: python3 club/tools/build_directory.py   (run from the repo root; node must be installed)"""
import json, re, subprocess, sys, os
sys.path.insert(0, os.path.dirname(__file__))
from directory_additions import ADD, C

SRC = 'club/services.js'
cur = json.loads(subprocess.check_output(['node', '-e', "global.window={};require('./" + SRC + "');process.stdout.write(JSON.stringify(window.BMC_SERVICES))"]))

def alias_to_re(a):
    if a.startswith('re:'): return a[3:]
    cs = a.startswith('=')
    body = a[1:] if cs else a
    if not re.search(r'[\\\[\]()?*+|]', body): body = re.escape(body).replace('\\ ', ' ')
    core = body.replace('\\\\', '\\')
    left = '\\b' if re.match(r'[\w]', core) else ''
    right = '\\b' if re.search(r'[\w]$', core.replace('\\.', '.')) and not core.endswith('\\+') else ''
    return ('=' if cs else '') + left + body + right

ids = {s[0] for cc, L in cur.items() if cc != 'CATS' for s in L}
added = 0
for cc, L in ADD.items():
    tgt = cur.setdefault(cc, [])
    have = {s[1].lower() for s in tgt}
    for sid, name, cat, aliases in L:
        if name.lower() in have: continue
        if sid in ids: sid = f'{cc.lower()}_{sid}'
        assert sid not in ids, sid
        ids.add(sid); tgt.append([sid, name, C[cat], '|'.join(alias_to_re(a) for a in aliases)]); added += 1

head = open(SRC).read().split('window.BMC_SERVICES')[0]
out = [head + 'window.BMC_SERVICES = {', '  CATS: ' + json.dumps(cur['CATS'], ensure_ascii=False) + ',']
for cc, L in cur.items():
    if cc == 'CATS': continue
    out.append(f'  {cc}: [')
    out += ['    ' + json.dumps(s, ensure_ascii=False) + ',' for s in L]
    out.append('  ],')
out.append('};\n')
open(SRC, 'w').write('\n'.join(out))
print('added', added, 'total', len(ids))
