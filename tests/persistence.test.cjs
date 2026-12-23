"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const sim = require("../dist/sim.js");
const persistence = require("../dist/app.js");
const clone = value => JSON.parse(JSON.stringify(value));
const advance = (w, days, engine = sim) => { for (let i = 0; i < days; i++) engine.step(w); return w; };
function storage(raw = null) {
  return {raw, getItem(key) { assert.equal(key, persistence.STORE); return this.raw; },
    setItem(key, value) { assert.equal(key, persistence.STORE); this.raw = value; }};
}

// Snapshot generated with the prototype's real independent engine.
function prototypeSave() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/prototype-v1.json"), "utf8"));
}

test("carga recente preserva todo o JSON, arquivo disponível e trajetória futura", () => {
  const w = advance(sim.create("Ilha"), 273);
  w.towns[0].years = [{year: 1, start: 13, end: w.towns[0].pop, coverage: {first: 1, last: w.day}}];
  w.extension = {known: "preservar"};
  const saved = storage(JSON.stringify(w));
  const loaded = persistence.load(() => saved);
  assert.equal(loaded.status, "restored");
  assert.deepEqual(loaded.world, w);
  const before = clone(loaded.world);
  assert.strictEqual(sim.normalize(loaded.world), loaded.world);
  assert.deepEqual(loaded.world, before);
  advance(w, 390); advance(loaded.world, 390);
  assert.deepEqual(loaded.world, w);
});

test("v1 real do protótipo normaliza antes de avançar sem perder dados conhecidos", () => {
  const old = prototypeSave();
  assert(old.deaths > 0);
  assert.equal(old.deathCauses, undefined);
  const loaded = persistence.load(() => storage(JSON.stringify(old)));
  assert.equal(loaded.status, "restored");
  const w = loaded.world;
  for (const key of Object.keys(old).filter(k => k !== "towns")) assert.deepEqual(w[key], old[key], key);
  assert.deepEqual(w.deathCauses, {hunger: 0, age: 0, unknown: old.deaths});
  for (const [i, town] of w.towns.entries()) {
    for (const key of Object.keys(old.towns[i])) assert.deepEqual(town[key], old.towns[i][key], key);
    assert.equal(town.counterStartDay, old.day);
    assert.equal(town.initialPop, town.pop);
    assert.deepEqual(town.deathCauses, {hunger: 0, age: 0, unknown: 0});
  }
  const normalized = clone(w);
  sim.normalize(w);
  assert.deepEqual(w, normalized);
  const copy = clone(w);
  advance(w, 400); advance(copy, 400);
  assert.deepEqual(copy, w);
  assert.equal(w.deathCauses.unknown, old.deaths);
  // Direct consumers of the engine also get the same boundary on the first step.
  const direct = clone(old), expected = clone(normalized);
  sim.step(direct); sim.step(expected);
  assert.deepEqual(direct, expected);
});

test("normalização parcial conserva contadores locais e causas conhecidas", () => {
  const w = advance(sim.create("Eden-01"), 500);
  w.deathCauses = {hunger: 1, age: 2}; w.deaths = 6;
  const town = w.towns[0];
  town.births = 9; town.deaths = 5; town.initialPop = 13;
  town.deathCauses = {hunger: 1, age: 1};
  const rng = w.rng, day = w.day;
  sim.normalize(w);
  assert.deepEqual(w.deathCauses, {hunger: 1, age: 2, unknown: 3});
  assert.deepEqual(town.deathCauses, {hunger: 1, age: 1, unknown: 3});
  assert.equal(town.births, 9); assert.equal(town.initialPop, 13);
  assert.equal(w.rng, rng); assert.equal(w.day, day);
});

test("ausência, JSON corrompido e estado inutilizável retornam Eden-01 com diagnóstico", () => {
  const empty = persistence.load(() => storage());
  assert.equal(empty.status, "new");
  assert.deepEqual(empty.world, sim.create());
  const invalid = ["", "{quebrado", "null", "{}", "[]"];
  for (const change of [w => w.version = 2, w => w.people = null, w => w.rng = null,
    w => w.day = -1, w => w.tiles[0] = {}, w => w.towns[0].food = -1,
    w => w.people[0].town = 999, w => w.people[0].id = w.people[1].id,
    w => w.nextPerson = 1, w => w.history[0].pop = "inválido",
    w => w.towns[0].deathCauses.age = 20]) {
    const w = sim.create(); change(w); invalid.push(JSON.stringify(w));
  }
  for (const raw of invalid) {
    const saved = storage(raw), result = persistence.load(() => saved);
    assert.equal(result.status, "invalid");
    assert.deepEqual(result.world, sim.create());
    assert.equal(saved.raw, raw, "a carga não sobrescreve o save rejeitado");
    sim.step(result.world);
  }
});

test("getter bloqueado, leitura bloqueada e cota esgotada não impedem simular ou exportar", () => {
  const blocked = () => { throw new Error("SecurityError"); };
  for (const getStorage of [blocked, () => ({getItem: blocked, setItem: blocked})]) {
    const result = persistence.load(getStorage);
    assert.equal(result.status, "unavailable");
    sim.step(result.world);
    assert.equal(persistence.save(result.world, getStorage), false);
    assert.equal(JSON.parse(persistence.exportData(result.world).json).day, 2);
  }
  const quota = storage(); quota.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(persistence.load(() => quota).status, "new");
  assert.equal(persistence.save(sim.create(), () => quota), false);
});

test("save e exportação no dia corrente preservam o estado visível e a continuidade", () => {
  const w = advance(sim.create("São João"), 149), saved = storage();
  assert.equal(persistence.save(w, () => saved), true);
  assert.deepEqual(persistence.load(() => saved).world, w);
  const exported = persistence.exportData(w);
  assert.equal(exported.filename, "terrario-S-o-Jo-o-dia-150.json");
  const copy = JSON.parse(exported.json);
  assert.deepEqual(copy, w);
  advance(w, 360); advance(copy, 360);
  assert.deepEqual(copy, w);
});

test("um mundo extinto restaura os povoados históricos e população zero", () => {
  const w = sim.create("Vale");
  for (const p of w.people) { p.health = 0; p.hunger = 100; }
  sim.step(w);
  const result = persistence.load(() => storage(JSON.stringify(w)));
  assert.equal(result.status, "restored");
  assert.deepEqual(result.world, w);
  assert.equal(result.world.people.length, 0);
  assert.equal(result.world.towns.length, 3);
});
