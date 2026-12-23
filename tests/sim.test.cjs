"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sim = require("../dist/sim.js");
const { baseline, years, measure, observe } = require("./benchmark.cjs");

function advance(world, days) {
  for (let i = 0; i < days; i++) sim.step(world);
  return world;
}

function finiteStock(location) {
  for (const key of ["food", "wood"]) {
    const n = location[key];
    assert(Number.isFinite(n) && n >= 0, key + " inválido em " + location.x + "," + location.y);
  }
}

test("a mesma semente reproduz o estado inteiro mesmo com consultas intercaladas", () => {
  const a = sim.create("São João");
  const b = sim.create("São João");
  assert.notDeepEqual(a.tiles.map(t => t.e), sim.create("Rio").tiles.map(t => t.e));
  for (let i = 0; i < 365; i++) {
    sim.step(a);
    sim.stats(a);
    sim.townInfo(a, a.towns[0]);
    sim.step(b);
  }
  assert.deepEqual(a, b);
});

test("salvar e reabrir em JSON no meio de uma estação preserva a trajetória", () => {
  const world = advance(sim.create("Ilha"), 273);
  const copy = JSON.parse(JSON.stringify(world));
  advance(world, 390);
  advance(copy, 390);
  assert.deepEqual(copy, world);
});

test("cada estação dura 90 dias e o ano muda após o dia 360", () => {
  const w = sim.create("Vale");
  for (let day = 1; day <= 361; day++) {
    const s = sim.stats(w);
    assert.equal(w.day, day);
    assert.equal(s.year, day <= 360 ? 1 : 2);
    assert.equal(s.dayOfYear, day <= 360 ? day : 1);
    assert.equal(s.season, ["Primavera", "Verão", "Outono", "Inverno", "Primavera"][Math.floor((day - 1) / 90)]);
    sim.step(w);
  }
});

test("demografia, vínculos, mapa, estoques e histórico permanecem coerentes", () => {
  const w = sim.create("Eden-01");
  const founders = w.people.length;
  assert.equal(w.tiles.length, sim.W * sim.H);
  let migrationsSeen = 0;
  for (let day = 1; day <= 7200; day++) {
    const previous = new Map(w.people.map(p => [p.id, p.town]));
    const previousBirths = w.births, previousDeaths = w.deaths;
    if (day > 1) sim.step(w);
    const stats = sim.stats(w);
    assert.equal(stats.pop, founders + w.births - w.deaths);
    assert.equal(stats.pop, w.people.length);
    assert.equal(stats.towns, w.towns.filter(t => t.pop > 0).length);
    const towns = new Map(w.towns.map(t => [t.id, 0]));
    assert.equal(towns.size, w.towns.length);
    assert.equal(new Set(w.people.map(p => p.id)).size, w.people.length);
    const moved = w.people.filter(p => previous.has(p.id) && previous.get(p.id) !== p.town);
    if (moved.length) {
      assert.equal(day % 17, 0);
      assert(moved.every(p => w.towns.find(t => t.id === p.town).founded === day));
      migrationsSeen += moved.length;
    }
    assert.equal(w.migrations, migrationsSeen);
    assert.equal(w.people.length, previous.size + w.births - previousBirths - (w.deaths - previousDeaths));
    assert(w.people.length <= 1500);
    assert(w.towns.length <= 12);
    for (const p of w.people) {
      assert(towns.has(p.town));
      towns.set(p.town, towns.get(p.town) + 1);
      assert(p.age >= 0 && p.health > 0 && p.health <= 100);
      assert(p.hunger >= 0 && p.hunger <= 100);
      assert(p.x >= 0 && p.y >= 0 && p.x < sim.W && p.y < sim.H);
      assert(sim.tile(w, p.x, p.y).land);
    }
    for (const t of w.towns) {
      assert.equal(t.pop, towns.get(t.id));
      assert(sim.tile(w, t.x, t.y).land);
      finiteStock(t);
      assert.equal(t.deaths, t.deathCauses.hunger + t.deathCauses.age + t.deathCauses.unknown);
      if (t.origin !== null) assert(towns.has(t.origin));
    }
    assert.equal(w.births, w.towns.reduce((n, t) => n + t.births, 0));
    assert.equal(w.deaths, w.towns.reduce((n, t) => n + t.deaths, 0));
    assert.equal(w.deaths, w.deathCauses.hunger + w.deathCauses.age + w.deathCauses.unknown);
    assert.equal(stats.food, Math.floor(w.towns.reduce((n, t) => n + (t.pop ? t.food : 0), 0)));
    assert.equal(stats.wood, Math.floor(w.towns.reduce((n, t) => n + (t.pop ? t.wood : 0), 0)));
    for (const r of w.relations) {
      assert(towns.has(r.a) && towns.has(r.b) && r.a !== r.b);
      assert(r.score >= -100 && r.score <= 100);
    }
    if (day % 30 === 1) w.tiles.forEach(finiteStock);
    const latest = w.history.at(-1);
    assert(latest.day <= day);
    if (latest.day === day) {
      assert.equal(latest.pop, stats.pop);
      assert.equal(latest.towns, stats.towns);
    }
  }
  assert(w.history.length > 1);
  assert(w.history.every((s, i, arr) => !i || s.day > arr[i - 1].day));
  assert(w.events.every(e => e.day <= w.day));
  assert.equal(w.history.length, 600);
  assert(w.history.every(s => s.day % 5 === 0));
  assert(w.events.length <= 180);
});

test("o mundo inicial usa a grade e as populações fundadoras efetivas", () => {
  assert.deepEqual(Object.keys(baseline), ["Eden-01", "Observatório", "Rio", "Aurora", "Ilha", "Serra", "Vale", "Bruma"]);
  assert.deepEqual(years, [5, 7, 10, 20]);
  assert.deepEqual(sim.create(), sim.create("Eden-01"));
  assert.equal(sim.W, 76);
  assert.equal(sim.H, 49);
  for (const seed of Object.keys(baseline)) {
    const w = sim.create(seed);
    assert.equal(w.day, 1);
    assert(w.towns.length <= 3);
    assert.equal(w.people.length, w.towns.reduce((n, t) => n + t.initialPop, 0));
    assert.deepEqual(w.history.map(s => [s.day, s.pop]), [[1, w.people.length]]);
    for (const t of w.towns) {
      assert.equal(t.pop, { Aurora: 13, Várzea: 16, Bosque: 19 }[t.name]);
      assert.equal(t.founded, 1);
      assert.equal(t.origin, null);
    }
    for (const [i, t] of w.tiles.entries()) {
      assert.equal(t.x, i % sim.W);
      assert.equal(t.y, Math.floor(i / sim.W));
      assert(["deep", "water", "sand", "grass", "forest", "highland", "rock"].includes(t.biome));
      assert.equal(t.land, !["deep", "water", "rock"].includes(t.biome));
      for (const key of ["e", "m", "fertility"]) assert(Number.isFinite(t[key]));
      finiteStock(t);
    }
  }
});

test("consultas não alteram o mundo nem o gerador aleatório", () => {
  const w = advance(sim.create("Bruma"), 364);
  const before = JSON.parse(JSON.stringify(w));
  sim.stats(w);
  for (const t of w.towns) sim.townInfo(w, t);
  assert.deepEqual(w, before);
});

test("o benchmark mede o dia 360*N, incluindo todos os contadores daquele dia", () => {
  const expected = advance(sim.create("Eden-01"), 359);
  const measured = observe("Eden-01", [1, 2]);
  for (const [i, year] of [1, 2].entries()) {
    if (i) advance(expected, 360);
    const row = measured.observações[i];
    assert.equal(row.diaPrevisto, year * 360);
    assert.equal(row.diaObservado, expected.day);
    assert.equal(row.população, expected.people.length);
    assert.equal(row.vivo, true);
    assert.equal(row.nascimentos, expected.births);
    assert.equal(row.mortes, expected.deaths);
    assert.equal(row.migrações, expected.migrations);
    assert.equal(row.diaExtinção, null);
    assert(row.pico >= row.população);
  }
});

test("o benchmark conserva o dia de extinção e os povoados históricos", () => {
  const w = sim.create("Vale");
  const townIds = w.towns.map(t => t.id);
  // Fixture de extinção no dia 2: todos morrerão por fome antes de executar tarefas.
  for (const p of w.people) { p.health = 0; p.hunger = 100; }
  const result = measure(w, [1, 2]);
  for (const row of result.observações) {
    assert.equal(row.população, 0);
    assert.equal(row.vivo, false);
    assert.equal(row.povoados, 0);
    assert.equal(row.diaObservado, 2);
    assert.equal(row.diaExtinção, 2);
    assert.equal(row.pico, result.populaçãoFundadora);
    assert.equal(row.mortes, result.populaçãoFundadora);
    assert.equal(row.nascimentos, 0);
    assert.equal(row.migrações, 0);
  }
  assert.equal(w.day, 2);
  assert.equal(w.deathCauses.hunger, result.populaçãoFundadora);
  assert.deepEqual(w.towns.map(t => t.id), townIds);
  assert.deepEqual(w.history.map(s => [s.day, s.pop]), [[1, result.populaçãoFundadora], [2, 0]]);
  assert.equal(sim.stats(w).food, 0);
  assert.equal(sim.stats(w).wood, 0);
  assert(w.towns.every(t => sim.townInfo(w, t).people.length === 0));
});
