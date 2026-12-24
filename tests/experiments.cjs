"use strict";
const fs = require("node:fs");
const {createHash} = require("node:crypto");
const {run, seeds, scenarios, weatherSequence} = require("./climate-baseline.cjs");

const rules = {
  base: undefined,
  controle: {},
  T07: {rest: s => s.wood >= 2*s.pop + 22*Math.max(0, Math.ceil((s.pop+4)/4)-s.houses)},
  T08: {priority: s => s.food/s.pop < 24},
};

function collect(variant, k) {
  if (!Object.hasOwn(rules, variant) || !Number.isInteger(k) || k<1 || k>10)
    throw new Error("Variante ou fluxo inválido");
  const versions = Object.fromEntries(["../dist/sim.js","./climate-baseline.cjs","./experiments.cjs"]
    .map(file => [file, createHash("sha256").update(fs.readFileSync(require.resolve(file))).digest("hex")]));
  return {
    versions, node:process.version, k, variant:variant==="controle" ? "base" : variant,
    scenarios:Object.entries(scenarios).map(([name,duration]) => {
      const weatherByDay = weatherSequence(duration);
      return {name, weatherByDay, runs:seeds.map(seed =>
        run(seed, weatherByDay, duration, {k, experiment:rules[variant]}))};
    }),
  };
}

if (require.main === module) {
  const [, , variant, k, output] = process.argv;
  fs.writeFileSync(output, JSON.stringify(collect(variant,Number(k)))+"\n", {flag:"wx"});
}
module.exports = {rules, collect};
