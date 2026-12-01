# Cost per conversation from usage_archive, priced at the rates fetched from the pricing page (Dec 1).
# Measuring setup (local test database only, not the app): Reset demo wipes ai_usage, so a trigger copies every row into
# usage_archive first; see docs/model-costs/README.md. Usage: python3 cost.py <run label> ... (run folders from
# docs/step8-live-run/run.mjs, which hold each test's conversation id).
import json, glob, subprocess, sys
RATES = {  # $ per million tokens: input, 5m cache write, cache read, output
  "claude-sonnet-5-5": (2.0, 2.5, 0.10, 10.0),
  "claude-haiku-5-5": (0.10, 0.125, 0.01, 0.50),
}
labels = sys.argv[1:]
rows = subprocess.run(["psql","-h","/tmp","-p","5433","-U","postgres","orchestra","-AtF","|","-c",
  "select conversation_id, purpose, model, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens from usage_archive"],
  capture_output=True, text=True).stdout.strip().split("\n")
use = {}
for r in rows:
    if not r: continue
    c,p,m,i,w,rd,o = r.split("|"); use.setdefault(c, []).append((p,m,int(i),int(w),int(rd),int(o)))
def price(m,i,w,rd,o):
    a,b,cr,d = RATES.get(m, RATES["claude-sonnet-5-5"]); return (i*a + w*b + rd*cr + o*d)/1e6
for lab in labels:
    tot = {"calls":0,"in":0,"w":0,"r":0,"out":0,"$":0.0}; per=[]
    for f in sorted(glob.glob(f"run{lab}/*.json")):
        d=json.load(open(f)); calls=use.get(d["conv"],[])
        cost=sum(price(m,i,w,rd,o) for _,m,i,w,rd,o in calls); per.append((f.split("/")[1][:-5], len(calls), cost))
        for _,m,i,w,rd,o in calls:
            tot["calls"]+=1; tot["in"]+=i; tot["w"]+=w; tot["r"]+=rd; tot["out"]+=o; tot["$"]+=price(m,i,w,rd,o)
    n=len(per); allin=tot["in"]+tot["w"]+tot["r"]
    print(f"== {lab}: {n} conversations, {tot['calls']} model calls, total ${tot['$']:.3f}, per conversation ${tot['$']/max(n,1):.4f}")
    print(f"   input: uncached {tot['in']:,} | cache writes {tot['w']:,} | cache reads {tot['r']:,} ({100*tot['r']/max(allin,1):.0f}% of input read from cache) | output {tot['out']:,}")
    a,b,cr,d = RATES["claude-sonnet-5-5"]
    print(f"   $ split: uncached input ${tot['in']*a/1e6:.3f} | writes ${tot['w']*b/1e6:.3f} | reads ${tot['r']*cr/1e6:.3f} | output ${tot['out']*d/1e6:.3f}")
