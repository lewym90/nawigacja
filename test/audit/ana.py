import json, math, sys, collections
R=json.load(open(sys.argv[1]))
def d(a,b):
    return math.hypot((a[0]-b[0])*71700,(a[1]-b[1])*111320)
def brg(a,b): return math.degrees(math.atan2((b[0]-a[0])*0.64,(b[1]-a[1])))
texts=collections.Counter()
for r in R:
    if 'steps' not in r: print('ERR',r['name'],r.get('err')); continue
    flags=[]
    if r.get('osrmKm') and r['km']>r['osrmKm']*1.07+0.3: flags.append(f"dłuższa {r['km']} vs {r['osrmKm']}")
    st=r['steps']
    for s in st:
        texts[s[3]]+=1
        if s[2]=='uturn' and 50<s[0]<r['km']*1000-50: flags.append(f'zawracanie @{s[0]} {s[3]}')
    # ramp chains
    for i,s in enumerate(st):
        if s[1]=='off ramp':
            j=i+1; tot=0
            while j<len(st) and st[j][1] in ('fork','merge','on ramp') and st[j][0]-s[0]<1500: j+=1
            if j>i+1: flags.append(f'łańcuch łącznic @{s[0]}: '+' | '.join(x[3] for x in st[i:j+1]))
    # loops: revisit point
    c=r['coords']; cum=[0]
    for i in range(1,len(c)): cum.append(cum[-1]+d(c[i-1],c[i]))
    grid={}
    for i,p in enumerate(c):
        k=(round(p[0]/0.0002),round(p[1]/0.0002)); grid.setdefault(k,[]).append(i)
    seen=False
    for i,p in enumerate(c):
        if seen: break
        k0=(round(p[0]/0.0002),round(p[1]/0.0002))
        for dx in (-1,0,1):
            for dy in (-1,0,1):
                for j in grid.get((k0[0]+dx,k0[1]+dy),[]):
                    if j>i and cum[j]-cum[i]>250 and d(c[i],c[j])<12:
                        flags.append(f'pętla: punkt {int(cum[i])} m odwiedzony znów po {int(cum[j]-cum[i])} m'); seen=True; break
                if seen: break
            if seen: break
    if r.get('osrmMin') and r['min']>r['osrmMin']*1.6+3: flags.append(f"czas {r['min']} vs osrm {r['osrmMin']} min")
    if flags: print('\n#',r['name'], r['km'],'km'); [print('   ',f) for f in flags]
print('\nTEKSTY:')
for t,n in sorted(texts.items(), key=lambda x:-x[1]): print(n, t)
