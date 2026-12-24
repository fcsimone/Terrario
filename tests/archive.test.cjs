"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sim = require("../dist/sim.js");
const archive = require("../dist/archive.js");
const persistence = require("../dist/app.js");
const clone = value => JSON.parse(JSON.stringify(value));
function advance(w, days, collect = true) {
  for (let i = 0; i < days; i++) { sim.step(w); if (collect) archive.record(w); }
  return w;
}
function checkBalance(row) {
  assert.equal(row.start + row.born - row.hunger - row.age - row.unknown - row.out, row.end);
}
function prototypeSave() {
  return sim.normalize(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/prototype-v1.json"), "utf8")));
}

test("dia inicial, zeros observados e consultas indisponíveis são distintos e sem mutação", () => {
  const w = sim.create();
  assert.deepEqual(archive.years(w), []);
  assert.equal(archive.get(w, 1, 1), null);
  assert.deepEqual(archive.byYear(w, 1), []);
  archive.record(w);
  const before = clone(w);
  const row = archive.get(w, 1, 1);
  assert.equal(row.townId, 1);
  assert.equal(row.status, "em andamento");
  assert.equal(row.partial, false);
  assert.equal(row.balanceKnown, true);
  assert.deepEqual(row.coverage, {first:1, last:1, days:1, ranges:[{first:1,last:1}], complete:false});
  assert.deepEqual([row.start, row.end, row.peak], [13, 13, 13]);
  assert.deepEqual([row.born, row.hunger, row.age, row.unknown, row.out, row.low], [0,0,0,0,0,0]);
  assert.equal(archive.byYear(w, 1).length, w.towns.length);
  assert.equal(archive.byTown(w, 999).length, 0);
  assert.equal(archive.get(w, 1, 2), null);
  assert.match(archive.describe(w.towns[0], row), /em andamento/);
  assert.match(archive.describe(w.towns[0], null), /indisponível/);
  row.coverage.ranges[0].last = 900; row.end = 1000;
  archive.byYear(w, 1)[0].coverage.ranges.length = 0;
  archive.byTown(w, 1)[0].end = 900;
  assert.deepEqual(w, before, "leituras e alterações nas cópias não atingem o mundo");
});

test("duplicidade antes e após JSON não soma dias críticos ou eventos novamente", () => {
  const w = sim.create(), town = w.towns[0];
  town.food = town.pop * 2; // Exactly two units is not a critical day.
  archive.record(w);
  assert.equal(town.years[0].low, 0);
  advance(w, 1, false); town.food = town.pop * 2 - 0.01;
  archive.record(w);
  assert.equal(town.years[0].low, 1);
  const before = clone(w);
  archive.record(w); archive.record(w);
  assert.deepEqual(w, before);
  const reopened = sim.normalize(clone(w));
  archive.record(reopened);
  assert.deepEqual(reopened, before);
});

test("dia 360 fecha o saldo e dia 361 abre outro ano com a população anterior", () => {
  const w = archive.record(sim.create());
  advance(w, 359);
  const first = archive.get(w, 1, 1);
  assert.equal(w.day, 360);
  assert.equal(first.coverage.days, 360);
  assert.equal(first.coverage.complete, true);
  assert.equal(first.status, "concluído");
  const end = first.end, births = w.towns[0].births;
  advance(w, 1);
  const next = archive.get(w, 1, 2);
  assert.equal(archive.get(w, 1, 1).status, "concluído");
  assert.equal(next.start, end);
  assert.equal(next.born, w.towns[0].births - births);
  assert.equal(next.coverage.first, 361);
  assert.equal(next.coverage.days, 1);
  assert.deepEqual(archive.years(w), [1,2]);
  checkBalance(first); checkBalance(next);
});

test("fundação no meio do ano usa os colonos e saídas vêm do contador de migração", () => {
  const w = archive.record(sim.create("Eden-01"));
  let colony, moved;
  while (!colony && w.day < 3600) {
    const previous = new Map(w.people.map(a => [a.id, a.town]));
    const births = new Map(w.towns.map(s => [s.id, s.births]));
    sim.step(w); archive.record(w);
    colony = w.towns.find(s => s.origin !== null);
    if (colony) {
      moved = w.people.filter(a => a.town === colony.id && previous.has(a.id));
      assert(moved.every(a => previous.get(a.id) === colony.origin));
      assert.equal(colony.initialPop, moved.length);
      const row = archive.get(w, colony.id, Math.ceil(w.day / 360));
      assert.equal(row.start, moved.length);
      assert.equal(row.end, moved.length);
      assert.equal(row.born, colony.births);
      assert.equal(row.out, 0);
      assert.equal(row.partial, true);
      assert.equal(row.balanceKnown, true);
      assert.equal(row.coverage.first, colony.founded);
      assert.equal(row.coverage.days, 1);
      const source = w.towns.find(s => s.id === colony.origin);
      assert.equal(source.departures, moved.length);
      const sourceRow = archive.get(w, source.id, row.year);
      assert.equal(sourceRow.out, moved.length);
      assert.equal(archive.byTown(w, source.id).reduce((n,r) => n+r.born, 0), source.births);
      assert(source.births >= births.get(source.id));
      checkBalance(sourceRow); checkBalance(row);
      const event = w.events.find(e => e.type === "foundation" && e.day === w.day);
      assert.deepEqual(event.townIds, [source.id, colony.id]);
    }
  }
  assert(colony && colony.founded > 1 && colony.founded % 360 > 1 && colony.founded % 360 < 360);
  assert.equal(w.migrations, moved.length);
});

test("mortes reais por fome e idade e povoado vazio mantêm a última linha", () => {
  const w = sim.create();
  for (const p of w.people) {
    // Deterministic deaths before tasks: famine in town 1, old age elsewhere.
    if (p.town === 1) { p.health = 0; p.hunger = 100; }
    else { p.health = 0.01; p.hunger = 0; p.age = 150 * 360; }
  }
  archive.record(w); advance(w, 1);
  assert.equal(w.people.length, 0);
  for (const s of w.towns) {
    const row = archive.get(w, s.id, 1);
    assert.equal(row.end, 0);
    assert.equal(row.hunger, s.id === 1 ? s.initialPop : 0);
    assert.equal(row.age, s.id === 1 ? 0 : s.initialPop);
    assert.equal(row.out, 0);
    assert.equal(row.emptyDay, 2);
    assert.equal(s.emptyDay, 2);
    assert.equal(row.coverage.days, 2);
    assert.equal(row.low, 0, "sem moradores não é um dia crítico");
    checkBalance(row);
    assert.match(archive.describe(s, row), /Ficou sem habitantes no dia 2 do ano 1/);
  }
  const lastRows = w.towns.map(s => clone(s.years));
  advance(w, 360);
  assert.deepEqual(w.towns.map(s => s.years), lastRows);
  assert.deepEqual(archive.years(w), [1]);
  assert.equal(archive.get(w, 1, 2), null);
  assert.equal(archive.get(w, 1, 1).status, "concluído");
});

test("save real do protótipo começa na observação, preserva RNG e não atribui mortes antigas", () => {
  const w = prototypeSave(), before = clone(w);
  archive.record(w);
  assert.equal(w.rng, before.rng);
  assert.equal(w.day, 801);
  assert.equal(w.deathCauses.unknown, 4);
  assert.equal(w.archive.unknownDeathsBefore, 4);
  assert.deepEqual(archive.years(w), [3]);
  for (const s of w.towns) {
    const row = archive.get(w, s.id, 3);
    assert.equal(row.start, before.towns.find(t => t.id === s.id).pop);
    assert.equal(row.coverage.first, 801);
    assert.equal(row.coverage.days, 1);
    assert.equal(row.baseline, "observation");
    assert.equal(row.partial, true);
    assert.deepEqual([row.born,row.hunger,row.age,row.unknown,row.out], [0,0,0,0,0]);
    assert.equal(archive.get(w, s.id, 2), null);
    assert.match(archive.describe(s, row), /ocorrências anteriores estão indisponíveis/);
    assert.match(archive.describe(s, row), /4 mortes anteriores.*causa desconhecida/);
  }
  // Old events remain global; there is no attempt to parse their names.
  assert.deepEqual(w.events, before.events);
  assert(w.events.every(e => e.townIds === undefined));
  advance(w, 280);
  for (const s of w.towns) checkBalance(archive.get(w, s.id, 3));
});

test("carga tardia com contadores completos não os transforma em ocorrências do ano", () => {
  const w = advance(sim.create(), 800, false);
  assert(w.births > 0);
  const population = w.towns.map(s => s.pop);
  archive.record(w);
  for (const [i, s] of w.towns.entries()) {
    const row = archive.get(w, s.id, 3);
    assert.equal(row.start, population[i]);
    assert.deepEqual([row.born,row.hunger,row.age,row.unknown,row.out], [0,0,0,0,0]);
  }
});

test("interrupções registram trechos separados e não atribuem contadores da lacuna", () => {
  const w = archive.record(sim.create());
  advance(w, 20);
  const row = clone(archive.get(w, 1, 1));
  advance(w, 100, false);
  archive.record(w);
  const resumed = archive.get(w, 1, 1);
  assert.deepEqual(resumed.coverage.ranges, [{first:1,last:21},{first:121,last:121}]);
  assert.equal(resumed.coverage.days, 22);
  for (const field of ["born","hunger","age","unknown","out"]) assert.equal(resumed[field], row[field]);
  assert.equal(resumed.partial, true);
  assert.equal(resumed.balanceKnown, false);
  assert.match(archive.describe(w.towns[0], resumed), /lacunas de coleta/);
  advance(w, 1);
  assert.equal(archive.get(w, 1, 1).coverage.days, 23);
  // A gap crossing an entire year must not fabricate that year's rows.
  advance(w, 700, false); archive.record(w);
  assert.equal(archive.get(w, 1, 2), null);
  const third = archive.get(w, 1, 3);
  assert.equal(third.start, w.towns[0].pop);
  assert.equal(third.born, 0);
  assert.equal(third.coverage.first, 822);
});

test("causas desconhecidas locais observadas não viram migração", () => {
  const w = archive.record(sim.create()), s = w.towns[0];
  // Fixture for a producer that reports a death without its cause. The current
  // engine always supplies a cause, but this preserves the v1 data contract.
  w.day++;
  w.people.splice(w.people.findIndex(p => p.town === s.id), 1);
  w.deaths++; w.deathCauses.unknown++;
  s.pop--; s.deaths++; s.deathCauses.unknown++;
  archive.record(w);
  const row = archive.get(w, s.id, 1);
  assert.equal(row.unknown, 1);
  assert.equal(row.out, 0);
  assert.equal(row.balanceKnown, false);
  checkBalance(row);
  assert.match(archive.describe(s, row), /1 com causa desconhecida/);
});

test("um povoado já vazio no save não ganha uma data de abandono inventada", () => {
  const w = sim.create();
  for (const p of w.people) { p.health = 0; p.hunger = 100; }
  sim.step(w);
  archive.record(w);
  const row = archive.get(w, 1, 1);
  assert.equal(row.emptyDay, null);
  assert.equal(w.towns[0].emptyDay, undefined);
  assert.equal(row.emptyObservedDay, 2);
  assert.match(archive.describe(w.towns[0], row), /data em que ficou vazio é desconhecida/);
});

test("registros antigos sem cobertura são preservados e identificados como não verificados", () => {
  const w = advance(sim.create(), 399, false), s = w.towns[0];
  const old = [{year:1,start:13,end:17,born:4,hunger:0,age:0,out:0,low:1,peak:18},
    {year:2,start:17,end:s.pop,born:0,hunger:0,age:0,out:3,low:2,peak:17}];
  s.years = clone(old);
  const before = clone(w);
  const unverified = archive.get(w, s.id, 1);
  assert.equal(unverified.verified, false);
  assert.equal(unverified.coverage, null);
  assert.equal(unverified.hunger, null);
  assert.equal(unverified.out, null);
  assert.deepEqual(unverified.legacy, old[0]);
  assert.match(archive.describe(s, unverified), /cobertura desconhecida/);
  assert.deepEqual(w, before);
  archive.record(w);
  assert.deepEqual(s.years[0], old[0]);
  assert.deepEqual(s.years[1].legacy, old[1]);
  assert.equal(s.years[1].start, s.pop);
  assert.equal(s.years[1].coverage.first, 400);
  assert.equal(s.years[1].out, 0);
});

test("coleta preserva trajetória por 20 anos e continuidade integral após JSON", () => {
  const observed = archive.record(sim.create()), control = sim.create();
  advance(observed, 400);
  const resumed = sim.normalize(JSON.parse(persistence.exportData(observed).json));
  archive.record(resumed); // Same saved day is a no-op.
  assert.deepEqual(resumed, observed);
  advance(observed, 6799); advance(resumed, 6799); advance(control, 7199, false);
  assert.deepEqual(resumed, observed);
  const engineOnly = clone(observed);
  delete engineOnly.archive;
  for (const s of engineOnly.towns) { delete s.archive; delete s.years; delete s.emptyDay; }
  assert.deepEqual(engineOnly, control);
  assert.equal(observed.towns.reduce((n,s) => n+s.departures, 0), observed.migrations);
  for (const s of observed.towns) {
    for (const row of archive.byTown(observed, s.id)) {
      checkBalance(row);
      assert(row.low >= 0 && row.low <= row.coverage.days);
      assert(row.peak >= row.start && row.peak >= row.end);
    }
  }
  assert.equal(observed.day, 7200);
});

test("eventos locais usam identificadores estáveis, inclusive entre dois povoados", () => {
  const w = sim.create();
  const seen = new Set();
  for (let day = 1; day <= 3600; day++) {
    if (day > 1) sim.step(w);
    for (const event of w.events.filter(e => e.day === w.day)) {
      if (["world","nature"].includes(event.type)) { assert.equal(event.townIds, undefined); continue; }
      seen.add(event.type);
      assert(Array.isArray(event.townIds) && event.townIds.length > 0);
      assert(event.townIds.every(id => w.towns.some(s => s.id === id)));
      if (event.type === "trade") assert.equal(event.townIds.length, 2);
    }
  }
  for (const type of ["foundation","birth","loss","trade","tension"]) assert(seen.has(type), type);
  // This seed does not need new houses naturally. Force a nearly completed
  // building to check attribution through the real construction rule as well.
  const building = sim.create(), town = building.towns[0];
  town.food = town.pop * 40; town.houses = 4; town.build = 4.99; town.wood = 100;
  sim.step(building);
  assert.deepEqual(building.events.find(e => e.type === "growth")?.townIds, [town.id]);
  const event = w.events.find(e => e.townIds);
  const ids = clone(event.townIds);
  for (const s of w.towns) s.name = "Mesmo nome";
  assert.deepEqual(event.townIds, ids);
});

test("cobertura que termina antes do fim de um ano histórico é parcial", () => {
  const sim = require("../dist/sim.js"), archive = require("../dist/archive.js");
  const w = archive.record(sim.create("Eden-01"));
  while (w.day < 300) { sim.step(w); archive.record(w); }
  while (w.day < 1100) sim.step(w);
  w.history = [];
  assert(w.towns.every(s => archive.get(w, s.id, 1).partial));
  const point = archive.series(w).find(p => p.day === 300);
  assert.deepEqual([point.pop, point.kind, point.partial], [51, "annual", true]);
  assert(w.towns.every(s => archive.series(w, s.id).find(p => p.day === 300).partial));
});

test("anos completos e o ano em andamento não são marcados como parciais", () => {
  const sim = require("../dist/sim.js"), archive = require("../dist/archive.js");
  const w = archive.record(sim.create("Eden-01"));
  while (w.day < 500) { sim.step(w); archive.record(w); }
  w.history = [];
  assert.deepEqual(archive.series(w).filter(p => p.kind === "annual").map(p => [p.day, p.partial]),
    [[1, false], [360, false]]);
});

test("truncar o ano seguinte não muda o fechamento completo, e o zero de uma extinção não é parcial", () => {
  const sim = require("../dist/sim.js"), archive = require("../dist/archive.js");
  const w = archive.record(sim.create("Eden-01"));
  while (w.day < 500) { sim.step(w); archive.record(w); }
  while (w.day < 1100) sim.step(w);
  w.history = [];
  assert.deepEqual(archive.series(w).filter(p => p.kind === "annual").map(p => [p.day, p.partial]),
    [[1, false], [360, false], [500, true]]);
  const vale = archive.record(sim.create("Vale"));
  while (vale.day < 9000) { sim.step(vale); archive.record(vale); }
  const zero = archive.series(vale).find(p => p.day === 5091);
  assert.deepEqual([zero.pop, zero.partial ?? false], [0, false]);
});

test("estoque e recuperação respeitam a cobertura e a retomada de saves anteriores", () => {
  const w=sim.create();
  const town=w.towns[0];
  town.food=0;
  archive.record(w);
  town.food=town.pop*2;
  for(let day=2;day<=31;day++) {
    w.day=day;
    archive.record(w);
  }
  const row=archive.get(w,town.id,1);
  assert.equal(row.stock.initial,0);
  assert.deepEqual(row.stock.recoveries,[{critical:1,recovered:31}]);
  assert.equal(archive.totals(w,town.id,1,31).low,1);
  delete town.years[0].stock;
  w.day=32;
  archive.record(w);
  assert.equal(archive.get(w,town.id,1).stock.first,32);
  w.day=34;
  archive.record(w);
  assert.equal(archive.totals(w,town.id,1,34),null);
});
