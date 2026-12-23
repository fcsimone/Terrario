"use strict";
const { create, step, stats } = require("../dist/sim.js");
const assert = require("node:assert/strict");

// Série histórica preservada. A convenção de medição é discutida no guia:
// populações iguais nos dias 360*N e 360*N+1 não distinguem os dois limites.
const baseline = {
  "Eden-01": [0, 0, 0, 0],
  "Observatório": [82, 36, 5, 0],
  Rio: [43, 0, 0, 0],
  Aurora: [47, 61, 53, 22],
  Ilha: [16, 32, 0, 0],
  Serra: [53, 4, 0, 0],
  Vale: [3, 3, 8, 0],
  Bruma: [46, 12, 16, 20],
};
const years = [5, 7, 10, 20];

function measure(w, horizons = years) {
  assert.equal(w.day, 1, "A referência deve começar no dia 1 de um mundo novo.");
  assert(horizons.length > 0, "Informe pelo menos um horizonte.");
  for (const [i, year] of horizons.entries()) {
    assert(Number.isSafeInteger(year * 360) && year > 0 &&
      (!i || year > horizons[i - 1]), "Horizontes devem ser anos inteiros positivos em ordem crescente.");
    assert(Number.isInteger(year) && w.day <= year * 360, "O mundo já passou do horizonte informado.");
  }
  const initial = w.people.length;
  const observations = [];
  let peak = initial;
  for (const year of horizons) {
    const targetDay = year * 360;
    while (w.day < targetDay && w.people.length) {
      step(w);
      peak = Math.max(peak, w.people.length);
    }
    assert.equal(w.people.length, initial + w.births - w.deaths, w.seed);
    if (w.people.length) assert.equal(w.day, targetDay, w.seed + ": dia de medição");
    observations.push({
      ano: year, diaPrevisto: targetDay, diaObservado: w.day,
      população: w.people.length, vivo: w.people.length > 0,
      pico: peak, povoados: stats(w).towns, migrações: w.migrations,
      nascimentos: w.births, mortes: w.deaths,
      diaExtinção: w.people.length ? null : w.day,
    });
  }
  return { semente: w.seed, populaçãoFundadora: initial, observações: observations };
}

function observe(seed, horizons = years) {
  return measure(create(seed), horizons);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const extra = Number(args.filter(arg => arg !== "--json")[0] ?? 20);
  assert(Number.isSafeInteger(extra * 360) && Number.isInteger(extra) && extra >= 20,
    "Informe um horizonte inteiro >= 20 anos.");
  const horizons = extra > 20 ? [...years, extra] : years;
  const results = Object.keys(baseline).map(seed => observe(seed, horizons));
  const survival = horizons.map((year, i) => {
    const populations = results.map(row => row.observações[i].população);
    const live = populations.filter(n => n > 0);
    return {
      anos: year, diaPrevisto: year * 360,
      protótipo: i < 4 ? Object.values(baseline).filter(row => row[i] > 0).length : null,
      atual: live.length, total: results.length,
      populaçõesVivasDistintas: new Set(live).size,
      mínimo: Math.min(...populations), máximo: Math.max(...populations),
    };
  });
  const convention = "Fim do ano N = dia absoluto 360*N. Pico e contadores acumulados desde o dia 1 até esse limite ou a extinção; mundos extintos conservam seu último dia e população zero.";
  if (json) {
    console.log(JSON.stringify({ convenção: convention, resultados: results, sobrevivência: survival }, null, 2));
  } else {
    console.log(convention);
    for (const [i, year] of horizons.entries()) {
      console.log("Horizonte: " + year + " anos; dia previsto: " + year * 360 + ".");
      console.table(results.map(row => ({ semente: row.semente, ...row.observações[i] })));
    }
    console.log("Mundos com pelo menos um habitante entre as mesmas oito sementes. A série histórica do protótipo tem convenção de fronteira não determinada.");
    console.table(survival);
  }
}

module.exports = { baseline, years, measure, observe };
