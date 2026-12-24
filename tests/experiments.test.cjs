"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {recovery,run,weatherSequence,seasonCollector,snapshot,summarize} = require("./climate-baseline.cjs");
const {rules} = require("./experiments.cjs");
const {aggregate,reference,baselineSpread} = require("./experiments-report.cjs");

test("secas e crises posteriores respeitam as duas janelas e o horizonte", () => {
  const days = Array(7201).fill("stable");
  assert.equal(recovery([],30)[0].status,"sem exposição");
  assert.equal(recovery(days,30).at(-1).status,"sem crise");
  days[121]="critical";
  days[451]="critical";
  const periods=recovery(days,30);
  assert.equal(periods[0].firstCritical,121);
  assert.equal(periods[0].status,"crise posterior");
  assert.equal(periods[1].days,30);
  days[121]="stable";
  assert.equal(recovery(days,30)[0].status,"sem crise");
  days[91]="critical";
  assert.equal(recovery(days.slice(0,110),30)[0].status,"extinto");
  days[120]="critical";
  days[149]="critical";
  assert.equal(recovery(days,30)[0].days,59);
  assert.equal(recovery(days.slice(0,179),30)[0].status,"extinto");
  for(let day=6960;day<7170;day+=20)days[day]="critical";
  days[7170]="critical";
  assert.equal(recovery(days,30).at(-1).days,240);
  days[7171]="critical";
  assert.equal(recovery(days,30).at(-1).status,"não recuperado");
});

test("Bruma k=0 · Maré só tem crise posterior à seca de 6211", () => {
  const result=run("Bruma",weatherSequence(30),30);
  const mare=result.towns.find(t=>t.name==="Maré");
  assert.deepEqual(mare.droughts.find(e=>e.start===6211),
    {start:6211,end:6240,status:"crise posterior",firstCritical:6483});
});

test("duas fundações com destinos distintos e morte fecham a estação", () => {
  const {entry,observe}=seasonCollector();
  const initial=snapshot({pop:20,food:100,wood:40});
  const source=snapshot({pop:7,departures:13,food:61,wood:14});
  for(const [id,count] of [[2,6],[3,7]]) {
    observe(1,"foundation",count,id);
    for(const [resource,amount] of [["food",3*count],["wood",2*count]]) {
      observe(1,resource+"FoundationOut",amount);
      observe(id,resource+"FoundationIn",amount);
    }
    const final=snapshot({pop:6,food:3*count,wood:2*count});
    if(id===3)final.deaths.hunger=1;
    const row=summarize(id,snapshot(),final,entry(id));
    assert.equal(row.arrivals,count);
    assert.equal(row.initialPopulation,0);
    assert.equal(row.deaths.hunger,id===3?1:0);
  }
  assert.equal(summarize(1,initial,source,entry(1)).departures,13);
  assert.deepEqual(entry(1).transfers,[{origin:1,destination:2,count:6},{origin:1,destination:3,count:7}]);
});

test("regras experimentais usam limites inclusivos somente para descanso e alocação usual", () => {
  for (const delta of [-1,0,1]) {
    assert.equal(rules.T07.rest({pop:10,houses:2,wood:64+delta}),delta>=0);
    assert.equal(rules.T08.priority({pop:10,food:240+delta}),delta<0);
  }
  assert.equal(rules.T07.rest({pop:10,houses:8,wood:20}),true);
});

test("agregação preserva extinções, sobreviventes, zeros, exceções e indisponíveis", () => {
  const rows=Array.from({length:10},()=>Array.from({length:3},()=>
    ({pd:10,woodPD:2,crit:0,occ:10,world:7201,towns:[],trade:0,hunger:0,houses:0})));
  const base=aggregate(rows);
  assert.equal(base.world,0);
  assert.equal(base.T07,20);
  assert.equal(reference("severa","world",base.world),0);
  assert.equal(reference("moderada","towns",0),1);
  assert.equal(reference("moderada","crit",0),10);
  for (const flow of rows.slice(0,4)) flow[0].world=7200;
  assert.equal(aggregate(rows).world,4);
  for (const flow of rows.slice(0,4)) flow[0].world=100;
  assert.equal(aggregate(rows).world,4);
  for(const row of rows[0])row.occ=0;
  assert.equal(aggregate(rows).T08,null);
});

test("as 18 referências distinguem o limite exato de uma perda além da margem", () => {
  let count=0;
  for(const name of ["normal","moderada","severa"]) {
    const keys=["occ","towns","world","hunger"];
    if(name!=="severa")keys.push("houses","trade","crit");
    for(const key of keys) {
      const minimum=["occ","houses","trade"].includes(key);
      const limit=reference(name,key,100);
      const expected={occ:90,houses:80,trade:80,towns:name==="moderada"?101:110,
        world:110,hunger:110,crit:name==="moderada"?110:100};
      assert.equal(limit,expected[key]);
      const within=value=>minimum?value>=limit:value<=limit;
      assert.equal(within(limit),true);
      assert.equal(within(limit+(minimum?-1:1)),false);
      assert.equal(reference(name,key,0),name==="moderada"&&key==="crit"?10:
        name==="moderada"&&key==="towns"?1:0);
      count++;
    }
  }
  assert.equal(count,18);
});

test("a dispersão por fluxo exclui as contagens somadas dos dez fluxos", () => {
  const flows=Array.from({length:10},(_,i)=>Array.from({length:3},()=>
    ({towns:[100],world:200,occ:10,crit:0,hunger:i})));
  assert.equal(aggregate(flows).towns,30);
  assert.equal(aggregate(flows).world,30);
  assert.equal(baselineSpread(flows,"towns"),null);
  assert.equal(baselineSpread(flows,"world"),null);
  assert.deepEqual(baselineSpread(flows,"hunger"),[0,27]);
});
