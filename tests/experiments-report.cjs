"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {scenarios} = require("./climate-baseline.cjs");
const sum = numbers => numbers.reduce((a,b) => a+b,0);
function median(numbers) {
  if (numbers.includes(null)) return null;
  const sorted = [...numbers].sort((a,b) => a-b);
  return (sorted[4]+sorted[5])/2;
}
function measure(run) {
  const rows = run.seasons.flatMap(s => s.towns.map(t => t.metrics).filter(Boolean));
  const total = select => sum(rows.map(select));
  return {
    pd:total(m => sum(Object.values(m.personDays))),
    woodPD:total(m => m.personDays["Extraindo madeira"]),
    houses:total(m => m.housesCompleted), trade:total(m => m.flows.woodTradeOut),
    crit:total(m => m.criticalDays), occ:total(m => m.occupiedDays),
    hunger:total(m => m.deaths.hunger),
    towns:run.towns.map(t => t.extinctionDay).filter(d => d != null),
    world:run.extinctionDay ?? 7201,
    woodProduced:total(m => m.flows.woodProduced),
    woodConsumed:total(m => m.flows.woodConsumed),
    woodFoundationOut:total(m => m.flows.woodFoundationOut),
    foundations:run.foundations.length,
  };
}
function indicators(rows) {
  assert.equal(rows.length,3);
  const total = key => sum(rows.map(r => r[key]));
  return {
    T07:rows.every(r => r.pd) ? sum(rows.map(r => 100*r.woodPD/r.pd))/3 : null,
    T08:total("occ") ? 100*total("crit")/total("occ") : null,
    occ:total("occ"), towns:sum(rows.map(r => r.towns.length)),
    world:rows.filter(r => r.world<=7200).length, hunger:total("hunger"),
    houses:total("houses"), trade:total("trade"), crit:total("crit"),
  };
}
const summedCounts = new Set(["towns","world"]);
function baselineSpread(flows,key) {
  if (summedCounts.has(key)) return null;
  return range(flows.map(rows=>indicators(rows)[key]));
}
function aggregate(flows) {
  assert.equal(flows.length,10);
  const values = flows.map(indicators);
  return Object.fromEntries(Object.keys(values[0]).map(key => {
    const list = values.map(v => v[key]);
    return [key, summedCounts.has(key) ? sum(list) : median(list)];
  }));
}
function reference(name,key,base) {
  if (base==null) return null;
  if (["T07","T08","houses","trade"].includes(key)) return base*80/100;
  if (key==="occ") return base*90/100;
  if (key==="crit") return base+(name==="moderada"?10:0);
  if (key==="towns" && name==="moderada") return base+1;
  return base*110/100;
}
function range(values) {
  return values.includes(null) ? null : [Math.min(...values),Math.max(...values)];
}
function episodes(run) {
  const list = [];
  const counts = {};
  const ancestry = new Map();
  for (const town of run.towns) {
    const lineage = town.origin ? ancestry.get(town.origin)+"/"+town.founded : "inicial-"+town.id;
    ancestry.set(town.id,lineage);
    for (const event of town.droughts) {
      counts[event.status] = (counts[event.status] ?? 0)+1;
      list.push({...event, lineage, id:town.id, name:town.name, founded:town.founded, origin:town.origin});
    }
  }
  return {counts,list};
}
function compareEpisodes(a,b) {
  const index = events => new Map(events.list.map(e => [e.lineage+"@"+e.start,e]));
  const left=index(a), right=index(b);
  assert.equal(left.size,a.list.length);
  assert.equal(right.size,b.list.length);
  return [...new Set([...left.keys(),...right.keys()])].map(id => {
    const base=left.get(id), variant=right.get(id);
    const eligible = e => ["extinto","recuperado","não recuperado"].includes(e?.status);
    const relation = !base || !variant ? "sem par" : eligible(base) && eligible(variant) ? "ambos" :
      eligible(base) ? "deixou de ser crítico" : eligible(variant) ? "novo crítico" : "sem crise na seca";
    return {id,relation,base,variant,
      difference:base?.days!=null && variant?.days!=null ? variant.days-base.days : null};
  });
}
function report(root) {
  const read = (dir,k) => JSON.parse(fs.readFileSync(path.join(root,dir,"k"+k+".json")));
  const historic="validacao-t07-t08";
  const flows = first => Array.from({length:10},(_,i)=>first+i);
  const arms = [11,21,31,41,51,111,121,131,141,151].map(first => ({
    first, data:flows(first).map(k=>read(first<100?historic+"/historico":historic,k)),
  }));
  const pairs=[], comparisons=[], neutral=[];
  const load = variant => flows(1).map(k=>read(variant,k));
  const base=load("base");
  for (const variant of ["T07","T08"]) {
    const trials=load(variant);
    for (const name of Object.keys(scenarios)) {
      const scenario = report => report.scenarios.find(s=>s.name===name);
      const left=[],right=[];
      for (const k of flows(1)) {
        const a=scenario(base[k-1]), b=scenario(trials[k-1]);
        assert.deepEqual(a.weatherByDay,b.weatherByDay);
        const before=[],after=[];
        for (const [i,run] of a.runs.entries()) {
          const trial=b.runs[i];
          assert.equal(run.seed,trial.seed);
          assert.equal(run.initialRng,trial.initialRng);
          const original=measure(run), changed=measure(trial);
          before.push(original);
          after.push(changed);
          const baseline=episodes(run), experiment=episodes(trial);
          pairs.push({variant,name,k,seed:run.seed,original,changed,baseline,experiment,
            events:compareEpisodes(baseline,experiment)});
        }
        left.push(before);
        right.push(after);
      }
      const original=aggregate(left), changed=aggregate(right);
      const values=arms.map(arm=>aggregate(arm.data.map(flow=>flow[name])));
      if (variant==="T07") neutral.push({name,arms:arms.map((arm,i)=>({first:arm.first,...values[i]}))});
      for (const key of Object.keys(original)) {
        if (["T07","T08"].includes(key) && key!==variant) continue;
        if (name==="severa" && ["houses","trade","crit"].includes(key)) continue;
        const baseline=original[key], value=changed[key];
        const spread=baselineSpread(left,key);
        const target=key===variant && name!==(variant==="T07"?"normal":"severa") ? null : reference(name,key,baseline);
        comparisons.push({variant,name,key,value,baseline,target,spread,
          neutral11:range(values.slice(0,5).map(v=>v[key])),
          neutral111:range(values.slice(5).map(v=>v[key])),
          reduction:key===variant && baseline && value!=null ? 100*(1-value/baseline) : null,
          belowMinimum:key===variant && value!=null && spread?.[0] ? value<spread[0] : null,
          demonstration:key===variant && (!baseline || !spread?.[0]) ? "não demonstrada" : null});
      }
    }
  }
  assert.equal(pairs.length,180);
  assert.equal(comparisons.length,42);
  return {comparisons,neutral,pairs};
}
if (require.main===module) {
  const root=process.argv[2];
  const result=report(root);
  for (const [key,value] of Object.entries(result))
    fs.writeFileSync(path.join(root,key+".json"),JSON.stringify(value)+"\n");
  const format = x => x==null ? "—" : Array.isArray(x) ? x.join("–") : x;
  const columns=["variant","name","key","value","baseline","neutral11","neutral111","target","spread","reduction","belowMinimum","demonstration"];
  const lines=[columns.join("\t"),...result.comparisons.map(row=>columns.map(k=>format(row[k])).join("\t"))];
  fs.writeFileSync(path.join(root,"comparacao.tsv"),lines.join("\n")+"\n");
}
module.exports={baselineSpread,aggregate,reference,report};
