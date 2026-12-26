"""Texas Instruments datasheets: one table per register (DS90UB953, DS90UB954 and newer devices), or one long
table with a Page column (DS90UB934). Indirect registers get their own space, because their addresses repeat.
Tested on DS90UB934-Q1, DS90UB953-Q1 and DS90UB954-Q1."""
import collections
import re

import pdfplumber

glue=lambda s:re.sub(r'\s+','',s or '')
def name(s):
    s=(s or '').replace('\n',' ') if '_' not in (s or '') else glue(s)
    return re.sub(r'\s+',' ',s).strip()
OPT=re.compile(r"^(\d+'b[01]+|0x[0-9A-Fa-fXx]+|[01xX]{1,4}|\d)(\s*-\s*[01x'b\d]+)?\s*[:=]\s*\S|^Bit \d|^\[\d\]|^Note|^[A-Z][^.]{0,40}:$")
def text(s):
    out=[]
    for l in (s or '').split('\n'):
        l=l.strip()
        if not l: continue
        if out and not OPT.match(l): out[-1]+=('' if re.search(r'[a-z]-$',out[-1]) else ' ')+l
        else: out.append(l)
    return '\n'.join(out)
def num(s):
    s=glue(s)
    return int(s,16) if re.fullmatch(r'0x[0-9A-Fa-f]+',s) else int(s,2) if re.fullmatch('[01]+',s) else None
TYPES={'R/W':'R/W','RW':'R/W','RO':'R','R':'R','W':'W','(R/W)/SC':'(R/W)/SC','(R/W)/S':'(R/W)/S','S,R/W':'(R/W)/S','S,R':'R/S','R/RC':'R/RC','RC':'R/RC','R,LH':'R, LH','R,LL':'R, LL'}
def section_space(sect,labels,titles):
    """Registers described one per section: which address space the section belongs to."""
    for q,v in labels.items():
        if sect.startswith(q): return v
    for k in range(sect.count('.')+1,1,-1):      # nearest parent heading: "... Page 1 ...", "Indirect ...", or the main map
        t=titles.get('.'.join(sect.split('.')[:k]),'')
        if 'Address =' in t: continue
        m=re.search(r'(?i)(?:page|block) (\d+|0x\w+)',t)
        if m: return f'indirect {int(m[1],0)}'
        if re.search(r'(?i)indirect|pattern generator|patgen|analog',t): return 'indirect: '+t
    return 'main'


def read(path,info):
    paged=[[int(x,16) for x in p] for p in info.get('port_paged',[])]; labels=info.get('spaces',{}); titles={}
    regs=collections.OrderedDict();issues=[];cur=None;sect=None;para=[];heads={};summ={};prose=None
    def start(sp,a,b,nm,page,desc=''):
        nonlocal cur
        if (sp,a) in regs:
            cur=regs[(sp,a)]; issues.append(f'p{page} {sp} {a:#04x} {nm} defined again (first on p{cur["page"]})'); return
        cur=dict(space=sp,a=a,b=b,name=nm,page=page,description=desc,fields=[]); regs[(sp,a)]=cur
    def row(bits,field,typ,dflt,desc,page):
        if not glue(bits):
            if cur and cur['fields']:
                f=cur['fields'][-1]; f['name']+=field or ''; f['raw']+='\n'+(desc or ''); f['t']+=typ or ''
            elif any(glue(x) for x in (field,desc)): issues.append(f'p{page} stray row {field!r} {desc!r}')
            return
        m=re.fullmatch(r'(\d)(?::(\d))?',glue(bits))
        if not m: issues.append(f'p{page} odd bits {bits!r}'); return
        hi=int(m[1]);lo=int(m[2]) if m[2] else hi
        cur['fields'].append(dict(msb=hi,lsb=lo,name=field or '',t=typ or '',d=dflt or '',raw=desc or '',page=page))
    with pdfplumber.open(path) as p:
      for n in range(info['first'],info['last']+1):
        p.pages[n-2].close() if n>1 else None; pg=p.pages[n-1]; tabs=pg.find_tables(); boxes=[t.bbox for t in tabs]
        items=[]
        for t in tabs:
            d=t.extract()
            if glue(d[0][0]).lower()=='page':     # left cells stay open at a page break: close them with an explicit line
                x0,y0,x1,y1=t.bbox
                d=pg.crop((x0-1,y0-1,x1+1,min(y1+1,pg.height))).extract_table({'explicit_horizontal_lines':[y1]})
            items.append((t.bbox[1],'t',d))
        out=pg.filter(lambda o:not(o['object_type']=='char' and any(b[0]<=(o['x0']+o['x1'])/2<=b[2] and b[1]<=(o['top']+o['bottom'])/2<=b[3] for b in boxes)))
        L=[l for l in out.extract_text_lines() if 60<l['top']<pg.height-60]; k=0
        while k<len(L):
            s=L[k]['text'].strip(); top=L[k]['top']
            if re.match(r'^(Table \d+-\d+\.|\d+(\.\d+){2,} )',s) and '(' in s and ')' not in s.split('(',1)[1] and k+1<len(L): k+=1; s+=' '+L[k]['text'].strip()
            items.append((top,'l',s)); k+=1
        for _,kind,x in sorted(items,key=lambda i:i[0]):
            if kind=='l':
                m=re.match(r'^(\d+(?:\.\d+){2,}) (.+)$',x)
                if m:
                    para=[]; sect=m[1]; titles[sect]=m[2]
                    h=re.match(r'^(\S+) Register \(Address = (0x\w+)\) \[Default = (0x\w+)\]',m[2])
                    if h:
                        sp=section_space(sect,labels,titles); a=int(h[2],16); start(sp,a,a,h[1],n); cur['printed_default']=h[3]
                    continue
                m=re.match(r'^Table \d+-\d+\. (.+?)(?: For Input State Only)? \((?:Address (0x\w+)(?: [–-] (0x\w+))?|Indirect Address Page (0x\w+); Register (0x\w+))\)( \(continued\))?',x)
                if m:
                    if m[6]: continue
                    sp='main' if m[2] else labels.get(m[4],f'indirect {int(m[4],16)}'); a=int(m[2] or m[5],16)
                    start(sp,a,int(m[3],16) if m[3] else a,name(m[1]),n,text('\n'.join(para))); para=[]; continue
                if re.match(r'^Table \d',x): continue
                if not re.match(r'^(Return to|.* is shown in|Copyright|Product Folder)',x): para.append(x)
                continue
            h=[glue(c).lower() for c in x[0]]
            if h[:2]==['bit','field']:
                for r in x[1:]: row(*r[:5],n)
            elif h[0]=='page' and h[1].startswith('addr'):
                for r in x[1:]:
                    if glue(r[1]):
                        m=[int(v,16) for v in re.findall('0x([0-9A-Fa-f]+)',r[1])]; pn=glue(r[0]); sp='main' if not pn.isdigit() else labels.get(pn,f'indirect {pn}')
                        start(sp,m[0],m[-1],name(r[2]),n); cur['block']=pn
                    elif glue(r[2]): cur['name']=name(cur['name']+'\n'+r[2])
                    row(*r[3:8],n)
            elif h[0]=='address' and h[1]=='acronym':
                sp=section_space(sect,labels,titles)
                for r in x[1:]:
                    m=re.match(r'(0x\w+)\s+(\S+)',' '.join(c or '' for c in r)); summ[(sp,int(m[1],16))]=m[2]
    R=[];cov=collections.Counter()
    for (sp,a),r in regs.items():
        rv=[];fs=[]
        res=all(re.fullmatch('reserved',name(f['name']),re.I) for f in r['fields']) and re.fullmatch('reserved',r['name'],re.I) is not None
        for f in r['fields']:
            fr=[];w=f['msb']-f['lsb']+1;t=glue(f['t']);ty=TYPES.get(t);d=num(f['d']);nm=name(f['name']);rs=nm.lower()=='reserved'
            if t=='SC': ty='(R/W)/SC'; fr.append('TYPE is printed only as SC')
            elif t in('RR/W','RRW'): ty='R/W'; fr.append('read-only or read/write depending on the override bit, see description')
            elif ty is None: fr.append(f'TYPE printed as {t!r}')
            alt=re.match(r'0x[0-9A-Fa-f]+$',(f['d'] or '').split('\n')[0]) if d is None else None
            if alt: d=int(alt[0],16); fr.append(f"default depends on the RX port: {' '.join(f['d'].split())}")
            elif d is None: fr.append('default is set by a strap pin' if glue(f['d'])=='S' else f"default printed as {f['d']!r}")
            elif d>=1<<w: fr.append(f"printed default {glue(f['d'])} does not fit a {w}-bit field"); d=None
            desc=text(f['raw'])
            if ty=='R/W' and re.search(r'self[- ]?clear',desc,re.I) and not re.search('not self',desc,re.I): fr.append('description says self-clearing but TYPE is plain R/W')
            if ty=='R' and re.search(r'cleared (up)?on read',desc,re.I): fr.append('description says it clears on read but TYPE is plain R')
            fs.append(dict(msb=f['msb'],lsb=f['lsb'],name=nm,type=ty,default=d,default_printed=glue(f['d']),description=desc,reserved=rs,review=fr))
        # a reserved range that overlaps named bits: keep the named bits, shrink the range
        named={b for f in fs if not f['reserved'] for b in range(f['lsb'],f['msb']+1)}; keep=[]
        for f in fs:
            b=[i for i in range(f['msb'],f['lsb']-1,-1)]
            if f['reserved'] and named&set(b):
                rv.append(f"reserved range {f['msb']}:{f['lsb']} overlaps named bits in the datasheet; only the unnamed bits are kept as reserved")
                for i in b:
                    if i not in named and not any(g is not f and g['lsb']<=i<=g['msb'] for g in fs):
                        if keep and keep[-1].get('_x') and keep[-1]['lsb']==i+1: keep[-1]['lsb']=i
                        else: keep.append({**f,'msb':i,'lsb':i,'default':None,'_x':1,'review':['split from an overlapping reserved range']})
            else: keep.append(f)
        fs=sorted([{k:v for k,v in f.items() if k!='_x'} for f in keep],key=lambda f:-f['msb'])
        bits=sorted(b for f in fs for b in range(f['lsb'],f['msb']+1))
        if bits!=list(range(8)): rv.append(f'bits covered: {bits}')
        clash=len(bits)!=len(set(bits))
        vals=[f['default'] for f in fs]; rst=f"0x{sum(v<<f['lsb'] for v,f in zip(vals,fs)):02X}" if fs and None not in vals and not clash and bits==list(range(8)) else None
        if r.get('printed_default') and rst and int(r['printed_default'],16 ) if re.fullmatch('0x[0-9A-Fa-f]+',r.get('printed_default') or '') else False:
            if int(r['printed_default'],16)!=int(rst,16): rv.append(f"heading default {r['printed_default']} differs from bit table {rst}")
        elif r.get('printed_default') and not re.fullmatch('0x[0-9A-Fa-f]+',r['printed_default']): rv.append(f"heading default printed as {r['printed_default']}, bit table gives {rst}"); rst=None
        if (sp,a) in summ and summ[(sp,a)]!=r['name']: rv.append(f"summary name {summ[(sp,a)]}")
        pp=sp=='main' and (any(lo<=a<=hi for lo,hi in paged) if paged else r.get('block')=='RX')
        blk=r.get('block') or ('RX port' if pp else 'Shared') if sp=='main' else sp
        for x in range(a,r['b']+1): cov[(sp,x)]+=1
        R.append(dict(space=sp,addr=f'0x{a:02X}',addr_end=f"0x{r['b']:02X}",block=blk,port_paged=pp,name=r['name'],description=r['description'],page=r['page'],reserved=res,reset=rst,review=rv,fields=fs))
    for k,v in cov.items():
        if v>1: issues.append(f'{k[0]} {k[1]:#04x} covered {v} times')
    for k in summ:
        if k not in regs: issues.append(f'{k} in summary but no details')
    R.sort(key=lambda r:(r['space']!='main',r['space'],int(r['addr'],16)))
    return {'registers':R,'issues':issues}
