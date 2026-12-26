"""Analog Devices / Maxim GMSL2 datasheets: a summary table (ADDRESS, RESET, NAME, MSB..LSB) followed by one
section per register with a bit table and a BITFIELD table. Each value is read from both places and compared.
Tested on MAX96717F, MAX96716A and MAX9296A."""
import re

import pdfplumber

ACC={'write,read':'R/W','readonly':'R','readclearsall':'R/RC','writeclearsall,read':'R/WC','write1toclear,read':'R/W1C','writeonly':'W'}
glue=lambda s:re.sub(r'\s+','',s or '')
def text(s):                      # keep one line per 0b/0x option, re-join wrapped lines
    out=[]
    for l in (s or '').split('\n'):
        l=l.strip()
        if not l: continue
        if out and not re.match(r'(0[bx][0-9A-FXx]+\s*[:=\-–]|\d{1,3}\s*:\s|\.\.\.|[01]{3}\s+0b|CFG0 |[•●]|Bits?\s|Default value|Note)',l): out[-1]+=('' if re.search(r'[a-z]-$',out[-1]) else ' ')+l
        else: out.append(l)
    return '\n'.join(out)
def fname(s):
    s=glue(s); m=re.fullmatch(r'(.*?)\[(\d+):(\d+)\]',s); return (m[1],int(m[2])-int(m[3])+1) if m else (s,None)
def layout(cells):                # 8 cells -> [msb,lsb,name]
    out=[]
    for i,c in enumerate(cells):
        if c is None: out[-1][1]=7-i
        else: out.append([7-i,7-i,c])
    return out
def num(s):
    s=glue(s)
    try: return int(s[2:],2) if s.lower().startswith('0b') else int(s,16) if s.lower().startswith('0x') else int(s)
    except ValueError: return None


def read(path,info):
    summ={};prev=None;det=[];issues=[];block=None;cur=None
    with pdfplumber.open(path) as p:
      for n in range(info['first'],info['last']+1):
        p.pages[n-2].close() if n>1 else None; pg=p.pages[n-1]; items=[]
        tabs=pg.find_tables(); boxes=[t.bbox for t in tabs]
        for t in tabs: items.append((t.bbox[1],'t',t.extract()))
        out=pg.filter(lambda o:not(o['object_type']=='char' and any(b[0]<=(o['x0']+o['x1'])/2<=b[2] and b[1]<=(o['top']+o['bottom'])/2<=b[3] for b in boxes)))
        lines=out.extract_text_lines() ; k=0
        while k<len(lines):
            s=lines[k]['text'].strip(); top=lines[k]['top']
            if re.match(r'^[A-Z][A-Za-z0-9_]* \(0x',s):
                while ')' not in s and k+1<len(lines): k+=1; s+=' '+lines[k]['text'].strip()
                m=re.match(r'^(\w+) \(([^)]*)\)(\s*\*)?',s); items.append((top,'h',(m[1],[int(x,16) for x in re.findall(r'0x[0-9A-Fa-f]+',m[2])],bool(m[3]))))
            k+=1
        for _,kind,x in sorted(items,key=lambda i:i[0]):
            if kind=='h':
                cur=dict(name=x[0],addrs=x[1],retained=x[2],page=n,bits=None,desc=[]); det.append(cur); continue
            h=x[0][0]
            if h=='ADDRESS':
                hasrst=x[0][1]=='RESET'
                for r in x[1:]:
                    if not hasrst: r=[r[0],None if r[1] is None else '',*r[1:]]      # older datasheets have no RESET column
                    if r[1] is not None and not glue(r[0]) and prev is not None:     # row continued over a page break
                        q=summ[prev]; joins=layout(r[3:11])
                        if [j[:2] for j in joins]!=[j[:2] for j in q['lay']]: issues.append(f'p{n} continuation row does not line up with {prev:#x}')
                        else:
                            for j,o in zip(joins,q['lay']): o[2]+=j[2] or ''
                        q['name']=re.sub(r'\[7:0\]\*?$','',q['name']+glue(r[2])); continue
                    if r[1] is None: block=re.sub(r'\s+',' ',r[0]).strip(); continue
                    if not re.fullmatch(r'0x[0-9A-Fa-f]+',glue(r[0])): issues.append(f'p{n} odd summary row {r}'); continue
                    a=int(glue(r[0]),16)
                    if a in summ: issues.append(f'duplicate {a:#x}')
                    nm=glue(r[2]); prev=a; summ[a]=dict(block=block,name=re.sub(r'\[7:0\]\*?$','',nm),retained=nm.endswith('*'),reset=int(glue(r[1]),16) if glue(r[1]).startswith('0x') else None,reset_raw=glue(r[1]),lay=layout(r[3:11]),page=n)
            elif h=='BIT':
                if cur['bits']: issues.append(f"p{n} second bit table under {cur['name']}")
                cur['bits']=dict(zip(['field','reset','acc'],[layout(r[1:9]) for r in x[1:4]]))
            elif h=='BITFIELD':
                for r in x[1:]:
                    if not glue(r[1]) and cur['desc']:   # row continued over a page break
                        cur['desc'][-1][0]+=glue(r[0]); cur['desc'][-1][2]+='\n'+(r[2] or ''); cur['desc'][-1][3]+='\n'+((r[3] if len(r)>3 else '') or '')
                    else: cur['desc'].append([glue(r[0]),glue(r[1]),r[2] or '',(r[3] if len(r)>3 else '') or ''])
            else: issues.append(f'p{n} unknown table {x[0]}')
    regs={}
    for d in det:
        if not d['bits']: issues.append(f"{d['name']} {d['addrs']} has no bit table"); continue
        F=d['bits']['field']
        for a in d['addrs']:
            if a in regs: issues.append(f'{a:#x} described twice'); continue
            s=summ.get(a)
            if not s: issues.append(f"{a:#x} {d['name']} missing from summary"); continue
            notes=[]
            if s['name']!=d['name']: notes.append(f"name differs: summary {s['name']}, detail {d['name']}")
            strip=lambda L:[(m,l,fname(c)[0]) for m,l,c in L if glue(c) not in('–','-','')]
            if strip(s['lay'])!=strip(F): notes.append('bit layout differs between summary and detail'); 
            fs=[];acc={(b):glue(c) for m,l,c in d['bits']['acc'] for b in range(l,m+1)}
            rst={(m,l):c for m,l,c in d['bits']['reset']}; used=set()
            for m,l,c in F:
                nm,w=fname(c)
                if nm in('–','-',''): continue
                rv=[]
                if w and w!=m-l+1: pass
                dr=num(rst.get((m,l)));
                sr=(s['reset']>>l)&((1<<(m-l+1))-1) if s['reset'] is not None else None
                if dr is None: rv.append(f"reset printed as {glue(rst.get((m,l)))!r} in detail table")
                elif s['reset'] is not None and len(d['addrs'])==1 and dr!=sr: rv.append(f'reset differs: summary {sr:#x}, detail {dr:#x}')
                if dr is not None and dr>=1<<(m-l+1): rv.append(f'printed reset {glue(rst[(m,l)])} does not fit a {m-l+1}-bit field')
                t=acc.get(m,''); ty=ACC.get(t.lower()); res=nm=='RSVD'
                if ty is None and not(res and not t): rv.append(f'access type printed as {t!r}')
                f=dict(msb=m,lsb=l,name=nm,type=ty,default=sr if sr is not None else dr,description='',decode='',reserved=res,review=rv)
                if not res:
                    hit=[i for i,e in enumerate(d['desc']) if e[1]==(f'{m}:{l}' if m!=l else str(m)) and i not in used]
                    if hit:
                        e=d['desc'][hit[0]]; used.add(hit[0]); f['description']=text(e[2]); f['decode']=text(e[3])
                        if e[0]!=nm: rv.append(f'name differs: bit table {nm}, description table {e[0]}')
                    else: rv.append('no description row')
                    v=[x for x in f['decode'].split('\n') if re.match(r'0[bx][0-9A-Fa-f]+\s*:',x) and num(x.split(':')[0])==f['default']]
                    if v and re.search(r':\s*Reserved\b',v[0],re.I) : rv.append(f'default value decodes to: {v[0]}')
                    one=re.fullmatch(r'(0x[0-9A-F]{2}):\s*(\S+)',f['decode'])
                    if one and one[2]==info['device'] and num(one[1])!=f['default']: rv.append(f"printed reset 0x{f['default']:02X} is not the listed ID {one[1]}")
                    if ty=='R/W' and re.search(r'cleared when written|self[- ]clear',f['description'],re.I): rv.append('description says it clears itself but access type is plain Write, Read')
                fs.append(f)
            if s['reset'] is None:
                vals=[f['default'] for f in fs]
                if None not in vals: s['reset']=sum(v<<f['lsb'] for v,f in zip(vals,fs))
                if len(d['addrs'])>1: notes.append('reset is shared by several addresses in the detail table, so it may not hold for each one')
            for i,e in enumerate(d['desc']):
                if i not in used: notes.append(f'description row not matched to a field: {e[0]} [{e[1]}]')
            regs[a]=dict(addr=f'0x{a:04X}',addr_end=f'0x{a:04X}',block=s['block'],name=d['name'],page=d['page'],summary_page=s['page'],reserved=False,retained_in_sleep=s['retained'],reset=f"0x{s['reset']:02X}" if s['reset'] is not None else (s['reset_raw'] or None),review=notes,fields=fs)
    for a,s in summ.items():
        if a not in regs:
            issues.append(f"{a:#x} {s['name']} (summary p{s['page']}) has no detail section")
            regs[a]=dict(addr=f'0x{a:04X}',addr_end=f'0x{a:04X}',block=s['block'],name=s['name'],page=s['page'],summary_page=s['page'],reserved=False,retained_in_sleep=s['retained'],reset=f"0x{s['reset']:02X}" if s['reset'] is not None else None,review=['no detail section'],fields=[dict(msb=m,lsb=l,name=fname(c)[0],type=None,default=(s['reset']>>l)&((1<<(m-l+1))-1) if s['reset'] is not None else None,description='',decode='',reserved=fname(c)[0]=='RSVD',review=['summary table only']) for m,l,c in s['lay'] if glue(c) not in('–','-','')])
    R=[regs[a] for a in sorted(regs)]
    return {'registers':R,'issues':issues}
