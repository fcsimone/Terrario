"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const sim = require("../dist/sim.js");
const {baseline, years} = require("./benchmark.cjs");
const {recovery, weatherSequence} = require("./climate-baseline.cjs");

test("coleta passiva preserva o estado completo e o RNG nas 32 medições", () => {
  let checkpoints = 0;
  for (const seed of Object.keys(baseline)) {
    const standard = sim.create(seed);
    const instrumented = sim.create(seed);
    const metrics = new Set();
    const options = {observe: (_id, metric) => metrics.add(metric)};
    for (const year of years) {
      const target = year * 360;
      while (standard.day < target && standard.people.length) sim.step(standard);
      while (instrumented.day < target && instrumented.people.length) sim.step(instrumented, options);
      assert.deepEqual(instrumented, standard, seed + " · ano " + year);
      checkpoints++;
    }
    for (const metric of ["task", "rationNeeded", "foodConsumed", "foodProduced"]) {
      assert(metrics.has(metric), seed + " · " + metric);
    }
  }
  assert.equal(checkpoints, 32);
});

test("o protocolo fixa 20 anos de clima e mantém os sorteios climáticos", () => {
  for (const duration of [0, 30, 90]) {
    const weather = weatherSequence(duration);
    assert.equal(weather.length, 7200);
    for (let year = 0; year < 20; year++) {
      assert.deepEqual(weather.slice(year * 360, (year + 1) * 360), [
        ...Array(90).fill("Temperado"), ...Array(duration).fill("Seca"),
        ...Array(270 - duration).fill("Temperado"),
      ]);
    }
  }

  const standard = sim.create();
  standard.people = [];
  for (const town of standard.towns) town.pop = 0;
  const controlled = structuredClone(standard);
  const weatherByDay = weatherSequence(30);
  for (let day = 2; day <= 360; day++) {
    sim.step(standard);
    sim.step(controlled, {weatherByDay});
    assert.equal(controlled.weather, weatherByDay[day - 1]);
    assert.equal(controlled.rng, standard.rng);
    assert.equal(controlled.weatherUntil, standard.weatherUntil);
  }
});

test("recuperação conta 30 dias consecutivos e distingue extinção e horizonte", () => {
  const stable = Array(151).fill("stable", 91);
  assert.equal(recovery(stable, 30)[0].status, "sem crise");
  stable[120] = "critical";
  assert.equal(recovery(stable, 30)[0].days, 30);
  stable[121] = "critical";
  stable[151] = "stable";
  assert.equal(recovery(stable, 30)[0].days, 31);
  assert.equal(recovery(stable.slice(0, 140), 30)[0].status, "extinto");

  const lastPeriod = Array(7201).fill("critical", 19 * 360 + 91);
  assert.equal(recovery(lastPeriod, 90).at(-1).status, "não recuperado");
});
