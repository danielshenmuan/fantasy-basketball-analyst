# Issue #43: luck over a two-week matchup period vs one week, same method as engine/scripts/measure-luck.py.
import csv, random, statistics as st, datetime as dt, collections, json, sys
B=["fgm","fga","ftm","fta","fg3m","oreb","dreb","ast","stl","blk","turnovers","pts","reb"]
rows=list(csv.DictReader(open(sys.argv[1])))  # g3.csv as in measure-luck.py (2025-26 game logs)
def wk(d):
    x=dt.date.fromisoformat(d); return (x-dt.timedelta(days=x.weekday())).isoformat()
P=collections.defaultdict(list)
for r in rows: P[int(r["player_id"])].append(r)
avg={p:{c:sum(float(g[c]) for g in gs)/len(gs) for c in B} for p,gs in P.items() if len(gs)>=50}
cats7=["pts","reb","ast","stl","blk","fg3m","turnovers"]
mu={c:st.mean(a[c] for a in avg.values()) for c in cats7}; sd={c:st.pstdev(a[c] for a in avg.values()) for c in cats7}
val={p:sum(((a[c]-mu[c])/sd[c])*(-1 if c=="turnovers" else 1) for c in cats7) for p,a in avg.items()}
pool=sorted(val,key=val.get,reverse=True)[:182]
PW=collections.defaultdict(dict)
for p in pool:
    for g in P[p]:
        e=PW[p].setdefault(wk(g["game_date"]),[0]+[0.0]*len(B)); e[0]+=1
        for i,c in enumerate(B): e[i+1]+=float(g[c])
weeks=sorted({w for p in pool for w in PW[p]}); weeks=[w for w in weeks if sum(1 for p in pool if w in PW[p])>100]
# two-week periods: consecutive full weeks, non-overlapping
pairs=[(weeks[i],weeks[i+1]) for i in range(0,len(weeks)-1,2) if (dt.date.fromisoformat(weeks[i+1])-dt.date.fromisoformat(weeks[i])).days==7]
K=len(B)
def run(periods):
    random.seed(7); res=[[] for _ in range(K)]; tot=[[] for _ in range(K)]; fg=[]; ft=[]; games=[]
    for _ in range(1500):
        R=random.sample(pool,13)
        for per in periods:
            act=[0.0]*K; exp=[0.0]*K; n=0
            for w in per:
                for p in R:
                    if w in PW[p]:
                        n+=PW[p][w][0]
                        for i in range(K): act[i]+=PW[p][w][i+1]; exp[i]+=avg[p][B[i]]*PW[p][w][0]
            games.append(n)
            for i in range(K): res[i].append(act[i]-exp[i]); tot[i].append(act[i])
            fg.append(act[0]/act[1]-exp[0]/exp[1]); ft.append(act[2]/act[3]-exp[2]/exp[3])
    s={B[i]:st.pstdev(res[i])/st.mean(tot[i]) for i in range(K)}
    s["fg_pct_sd_pts"]=100*st.pstdev(fg); s["ft_pct_sd_pts"]=100*st.pstdev(ft); s["games"]=st.mean(games); s["periods"]=len(periods)
    return s
one=run([(w,) for w in weeks]); two=run(pairs)
out={"one_week":one,"two_week":two,"ratio":{k:two[k]/one[k] for k in one if k not in("games","periods")}}
for k in ["pts","reb","ast","stl","blk","fg3m","turnovers","fg_pct_sd_pts","ft_pct_sd_pts"]:
    print(f"{k:14s} 1wk {one[k]:.4f}  2wk {two[k]:.4f}  ratio {out['ratio'][k]:.3f}")
print("games per period", round(one["games"],1), round(two["games"],1), "periods", one["periods"], two["periods"], "  1/sqrt(2)=0.707")
json.dump(out,open("two_week_luck.json","w"),indent=1)
