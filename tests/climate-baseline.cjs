"use strict";
const assert = require("node:assert/strict");
const {createHash} = require("node:crypto");
const {readFileSync} = require("node:fs");
const sim = require("../dist/sim.js");

const seeds = ["Eden-01", "Vale", "Bruma"];
const horizon = 7200;
const seasonDays = 90;
const yearDays = 360;
const seasonNames = ["Primavera", "Verão", "Outono", "Inverno"];
const scenarios = {normal: 0, moderada: 30, severa: 90};
const tasks = ["Crescendo", "Construindo", "Explorando", "Coletando",
  "Extraindo madeira", "Descansando", "Óbito antes da tarefa"];
const flowKeys = ["foodProduced", "foodConsumed", "foodDiscarded", "rationNeeded",
  "foodTradeIn", "foodTradeOut", "foodFoundationIn", "foodFoundationOut",
  "woodProduced", "woodConsumed", "woodTradeIn", "woodTradeOut",
  "woodFoundationIn", "woodFoundationOut"];

function weatherSequence(duration) {
  return Array.from({length:horizon}, (_, offset) => {
    const dayOfYear = offset % yearDays + 1;
    return dayOfYear >= 91 && dayOfYear < 91 + duration ? "Seca" : "Temperado";
  });
}

function snapshot(town) {
  return {
    population: town?.pop ?? 0, food: town?.food ?? 0, wood: town?.wood ?? 0,
    trades: town?.trade ?? 0, births: town?.births ?? 0,
    departures: town?.departures ?? 0,
    deaths: {...(town?.deathCauses ?? {hunger:0, age:0, unknown:0})},
  };
}

function seasonCollector() {
  const entries = new Map();
  function entry(id) {
    if (!entries.has(id)) entries.set(id, {
      personDays: Object.fromEntries(tasks.map(task => [task, 0])),
      flows: Object.fromEntries(flowKeys.map(key => [key, 0])),
      housesCompleted: 0, arrivals: 0, transfers: [],
      occupiedDays: 0,
      criticalDays: 0,
    });
    return entries.get(id);
  }
  function observe(id, metric, value, destination) {
    const target = entry(id);
    if (metric === "foundation") {
      target.transfers.push({origin:id, destination, count:value});
      entry(destination).arrivals += value;
    } else if (metric === "task") {
      assert(Object.hasOwn(target.personDays, value), value);
      target.personDays[value]++;
    } else if (metric === "housesCompleted") {
      target.housesCompleted += value;
    } else {
      assert(Object.hasOwn(target.flows, metric), metric);
      target.flows[metric] += value;
    }
  }
  return {entry, observe};
}

function summarize(id, initial, final, activity) {
  const {flows, personDays, occupiedDays, criticalDays} = activity;
  const foodExpected = initial.food + flows.foodProduced - flows.foodConsumed -
    flows.foodDiscarded + flows.foodTradeIn - flows.foodTradeOut +
    flows.foodFoundationIn - flows.foodFoundationOut;
  const woodExpected = initial.wood + flows.woodProduced - flows.woodConsumed +
    flows.woodTradeIn - flows.woodTradeOut + flows.woodFoundationIn - flows.woodFoundationOut;
  for (const [resource, expected] of [["food", foodExpected], ["wood", woodExpected]]) {
    assert(Math.abs(final[resource] - expected) <= 1e-8 * Math.max(1, initial[resource], final[resource]),
      `Povoado ${id}: saldo de ${resource}, esperado ${expected}, observado ${final[resource]}`);
  }
  const deaths = Object.values(final.deaths).reduce((a,b) => a+b,0) -
    Object.values(initial.deaths).reduce((a,b) => a+b,0);
  const departures = final.departures - initial.departures;
  assert.equal(departures, activity.transfers.reduce((sum,t) => sum+t.count,0));
  assert.equal(final.population, initial.population + final.births - initial.births +
    activity.arrivals - departures - deaths, "Saldo populacional de " + id);
  if (!occupiedDays && !initial.population && !activity.arrivals) return null;
  return {
    arrivals:activity.arrivals, initialPopulation: initial.population, finalPopulation: final.population,
    births: final.births - initial.births, departures: final.departures - initial.departures,
    deaths: Object.fromEntries(Object.keys(final.deaths).map(cause => [cause, final.deaths[cause] - initial.deaths[cause]])),
    housesCompleted: activity.housesCompleted, trades: final.trades - initial.trades,
    initialFood: initial.food, finalFood: final.food, initialWood: initial.wood, finalWood: final.wood,
    occupiedDays, criticalDays, personDays, flows,
    effectiveRation: flows.rationNeeded ? flows.foodConsumed / flows.rationNeeded : null,
  };
}

function recovery(statusByDay, duration) {
  const periods = [];
  for (let start = 91; duration && start <= horizon; start += yearDays) {
    const end = start + duration - 1;
    const window = statusByDay.slice(start, end + 1);
    if (!window.some(Boolean)) {
      periods.push({start, end, status:"sem exposição"});
      continue;
    }
    if (!window.includes("critical")) {
      const next = Math.min(start + yearDays, horizon + 1);
      const offset = statusByDay.slice(end + 1, next).indexOf("critical");
      periods.push(offset < 0 ? {start, end, status:"sem crise"} :
        {start, end, status:"crise posterior", firstCritical:end + 1 + offset});
      continue;
    }
    let streak = 0, status = "não recuperado", days = null;
    for (let day = end; day <= horizon; day++) {
      const state = statusByDay[day];
      if (!state) {
        // A settlement cannot regain residents once it is empty.
        status = "extinto";
        break;
      }
      if (day === end) continue;
      streak = state === "critical" ? 0 : streak + 1;
      if (streak === 30) {
        status = "recuperado";
        days = day - end;
        break;
      }
    }
    periods.push({start, end, status, days, firstCritical:start + window.indexOf("critical")});
  }
  return periods;
}

const digest = data => createHash("sha256").update(data).digest("hex");

function run(seed, weatherByDay, duration, {k=0, experiment}={}) {
  const world = sim.create(seed);
  world.rng = (world.rng ^ Math.imul(k, 0x9e3779b1)) >>> 0;
  const initialRng = world.rng;
  const foundations = [];
  const statusByTown = new Map();
  const seasons = [], checkpoints = [];
  for (let first = 1; first <= horizon; first += seasonDays) {
    const last = first + seasonDays - 1;
    const initial = new Map(world.towns.map(town => [town.id, snapshot(town)]));
    const {entry, observe} = seasonCollector();
    for (let day = first; day <= last; day++) {
      if (day > 1 && world.people.length) sim.step(world, {weatherByDay, experiment, observe(id, metric, value, destination) {
        observe(id, metric, value, destination);
        if (metric === "foundation") foundations.push({day, origin:id, destination, count:value});
      }});
      for (const town of world.towns) {
        if (!town.pop) continue;
        const activity = entry(town.id);
        const critical = town.food / town.pop < 2;
        activity.occupiedDays++;
        if (critical) activity.criticalDays++;
        if (!statusByTown.has(town.id)) statusByTown.set(town.id, []);
        statusByTown.get(town.id)[day] = critical ? "critical" : "stable";
      }
    }
    seasons.push({first, last, year: Math.ceil(first / yearDays),
      season: seasonNames[Math.floor((first - 1) / seasonDays) % seasonNames.length], towns: world.towns.map(town => ({
      id: town.id, metrics: summarize(town.id, initial.get(town.id) ?? snapshot(), snapshot(town), entry(town.id)),
    }))});
    checkpoints.push({day: world.day, state: digest(JSON.stringify(world))});
  }
  const towns = world.towns.map(town => {
    const statuses = statusByTown.get(town.id) ?? [];
    return {
      id: town.id, origin:town.origin, name: town.name, founded: town.founded, finalPopulation: town.pop,
      extinctionDay: town.pop ? null : statuses.length,
      droughts: recovery(statuses, duration),
    };
  });
  for (const season of seasons) {
    const measured = new Map(season.towns.map(town => [town.id, town.metrics]));
    season.towns = towns.map(town => ({
      id: town.id, metrics: measured.get(town.id) ?? null,
      ...(measured.get(town.id) == null && {
        unavailable: town.founded > season.last ? "ainda não fundado" : "sem moradores",
      }),
    }));
  }
  return {seed, k, initialRng, foundations, extinctionDay: world.people.length ? null : world.day, towns, seasons, checkpoints};
}

function report() {
  return {
    version: {engine: digest(readFileSync(require.resolve("../dist/sim.js"))),
      protocol: digest(readFileSync(__filename)), world: sim.create(seeds[0]).version, node: process.version},
    configuration: {seeds, horizon, seasonDays, yearDays, firstDroughtDayOfYear:91,
      initialDay: "Dia 1 é o estado inicial; a primeira transição termina no dia 2.",
      weatherRng: "Mantém os sorteios e a agenda de renovação do clima padrão. Decisões dos agentes podem divergir.",
      unavailable: "Métricas nulas antes da fundação e em estações inteiras sem moradores.",
      task: "Uma tarefa por pessoa no começo do dia; migração no fim do dia é contabilizada nas saídas e fundações.",
      criticalDay: "Povoado com moradores e menos de 2 unidades de alimento por pessoa no fim do dia.",
      effectiveRation: "Alimento consumido dividido pela soma das necessidades do dia, agregados na estação.",
      recovery: "Dias entre o fim da seca e o 30º dia consecutivo com moradores e sem dia crítico.",
      measures: ["Pessoas-dia, produção, consumo e estoque de madeira, casas concluídas e trocas",
        "Produção, estoque e descarte de alimento, ração efetiva, dias críticos, mortes e recuperação"]},
    scenarios: Object.entries(scenarios).map(([name, duration]) => {
      const weatherByDay = weatherSequence(duration);
      return {name, droughtDaysPerYear:duration, weatherByDay, runs:seeds.map(seed => run(seed, weatherByDay, duration))};
    }),
  };
}

if (require.main === module) console.log(JSON.stringify(report()));

module.exports = {run, recovery, weatherSequence, seeds, scenarios, seasonCollector, summarize, snapshot};
