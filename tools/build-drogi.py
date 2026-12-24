#!/usr/bin/env python3
"""Drogi krajowe, ekspresowe i autostrady jako rzadkie punkty: data/drogi.json (do „trasą S19”, „siódemką”, „bez A4”).
Źródło: kafle wektorowe OpenFreeMap (OpenStreetMap), warstwa transportation_name z numerami dróg. Użycie: python3 tools/build-drogi.py"""
import gzip,json,math,os,re,sys,urllib.request,collections,concurrent.futures as cf
TU=os.path.dirname(os.path.abspath(__file__)); Z=11
def http(u):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u,headers={'User-Agent':'nawigacja (github.com/lewym90)'}),timeout=40) as r: d=r.read(); return gzip.decompress(d) if d[:2]==b'\x1f\x8b' else d
        except Exception as e: b=e
    raise b
def var(b,i):
    s=r=0
    while True:
        c=b[i]; i+=1; r|=(c&127)<<s; s+=7
        if c<128: return r,i
def pola(b):
    i=0
    while i<len(b):
        k,i=var(b,i); t=k&7; n=k>>3
        if t==0: v,i=var(b,i)
        elif t==2: l,i=var(b,i); v=b[i:i+l]; i+=l
        elif t==5: v=b[i:i+4]; i+=4
        elif t==1: v=b[i:i+8]; i+=8
        yield n,v
def pak(b):
    i=0; o=[]
    while i<len(b): v,i=var(b,i); o.append(v)
    return o
def kafel(b):
    for n,l in pola(b):
        if n!=3: continue
        f=[];k=[];w=[];nz='';ext=4096
        for a,v in pola(l):
            if a==1: nz=v.decode()
            elif a==2: f.append(v)
            elif a==3: k.append(v.decode())
            elif a==4:
                x=None
                for q,y in pola(v): x=y.decode() if q==1 else y if q in(4,5,6,7) else None
                w.append(x)
            elif a==5: ext=v
        if nz!='transportation_name': continue
        for x in f:
            tg=[];g=[]
            for q,y in pola(x):
                if q==2: tg=pak(y)
                elif q==4: g=pak(y)
            yield {k[tg[i]]:w[tg[i+1]] for i in range(0,len(tg)-1,2)},g,ext
def punkty(g):
    x=y=i=0; o=[]
    while i<len(g):
        c=g[i]&7; n=g[i]>>3; i+=1
        if c==7: continue
        for _ in range(n):
            x+=(g[i]>>1)^-(g[i]&1); y+=(g[i+1]>>1)^-(g[i+1]&1); i+=2; o.append((x,y,c==1))
    return o
def nr(la,lo): n=2**Z; r=math.radians(la); return int((lo+180)/360*n),int((1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*n)
def main():
    adres=json.loads(http('https://tiles.openfreemap.org/planet'))['tiles'][0]
    x0,y0=nr(54.9,14.1); x1,y1=nr(49.0,24.2); K=[(x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]
    D=collections.defaultdict(dict)
    def jeden(q): return q,http(adres.format(z=Z,x=q[0],y=q[1]))
    with cf.ThreadPoolExecutor(6) as ex:
        for (tx,ty),b in ex.map(jeden,K):
            for t,g,ext in kafel(b):
                refy=[r.strip().replace(' ','') for r in str(t.get('ref') or '').split(';')]
                refy=[r for r in refy if re.fullmatch(r'[AS]\d{1,2}[a-z]?|\d{1,2}[a-z]?',r)]
                if not refy or t.get('class') not in('motorway','trunk','primary'): continue
                pp=None
                for x,y,st in punkty(g):
                    a=[(x,y)]
                    if pp and not st:
                        d=math.hypot(x-pp[0],y-pp[1])/ext*(78*2**9/2**Z)/1.6; a=[(pp[0]+(x-pp[0])*s/math.ceil(d or 1),pp[1]+(y-pp[1])*s/math.ceil(d or 1)) for s in range(1,math.ceil(d or 1)+1)]
                    pp=(x,y)
                    for ax,ay in a:
                        if not(0<=ax<ext and 0<=ay<ext): continue
                        lo=(tx+ax/ext)/2**Z*360-180; la=math.degrees(math.atan(math.sinh(math.pi*(1-2*(ty+ay/ext)/2**Z))))
                        for r in refy: D[r].setdefault((round(la/.03),round(lo/.045)),(round(la,4),round(lo,4)))
    # zagraniczne odcinki o tych samych numerach odpadają: droga ma być w większości w Polsce
    PL=[tuple(p) for p in json.load(open(TU+'/polska.json'))]
    def wPl(la,lo):
        w=False
        for i in range(len(PL)):
            (y1,x1),(y2,x2)=PL[i],PL[i-1]
            if (y1>la)!=(y2>la) and lo<(x2-x1)*(la-y1)/(y2-y1)+x1: w=not w
        return w
    o={}
    for r,p in D.items():
        q=[v for v in p.values() if wPl(*v)]
        if len(q)>=2: o[r]=sorted(q)
    if len(o)<80 or 'S19' not in o or 'A4' not in o: sys.exit(f'Za mało dróg: {len(o)}')
    s=json.dumps({'opis':'Punkty na drogach krajowych, © OpenStreetMap. Buduje tools/build-drogi.py','drogi':{k:[c for v in o[k] for c in v] for k in sorted(o)}},ensure_ascii=False,separators=(',',':'))
    open(TU+'/../data/drogi.json','w').write(s); print(len(o),'dróg',len(s)//1024,'kB',{k:len(o[k]) for k in('S19','A4','S7','S17','7','19') if k in o})
main()
