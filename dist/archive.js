// Collection is explicit: readers never record days or consume the engine RNG.
const Archive = (() => {
  "use strict";
  const VERSION = 1, YEAR = 360;
  const yearOf = day => 1 + Math.floor((day - 1) / YEAR);
  const copy = value => JSON.parse(JSON.stringify(value));
  const fields = ["born", "hunger", "age", "unknown", "out"];
  const current = r => r?.version === VERSION && Array.isArray(r.coverage?.ranges);
  function snapshot(w, s) {
    return {day:w.day, pop:s.pop, born:s.births, hunger:s.deathCauses.hunger,
      age:s.deathCauses.age, unknown:s.deathCauses.unknown, out:s.departures};
  }

  // Call after normalization, once at load/creation, then after each daily step
  // and BEFORE saving. A late first observation establishes a new baseline;
  // lifetime counters cannot reconstruct the unobserved daily history.
  function record(w) {
    if (w.archive?.version === VERSION && w.archive.lastDay >= w.day) return w;
    w.archive ??= {version:VERSION, firstDay:w.day, lastDay:null,
      unknownDeathsBefore:w.deathCauses.unknown};
    const year = yearOf(w.day);
    for (const s of w.towns) {
      const rows = s.years ??= [];
      const previous = s.archive;
      const last = rows.at(-1);
      if (previous?.day >= w.day) continue;
      // Empty towns retain their last actual observation, even in later years.
      if (s.pop === 0 && current(last) && last.end === 0) continue;
      const contiguous = previous?.day === w.day - 1;
      const foundation = !previous && s.founded === w.day;
      const now = snapshot(w, s);
      const baseline = foundation ? "foundation" : contiguous ? "previous-day" : "observation";
      let r = rows.find(row => row.year === year);
      if (!current(r)) {
        const legacy = r;
        const start = foundation ? s.initialPop : contiguous ? previous.pop : s.pop;
        r = {version:VERSION, townId:s.id, year, start, end:start,
          born:0, hunger:0, age:0, unknown:0, out:0, low:0, peak:start,
          coverage:{first:w.day, last:w.day, days:0, ranges:[]},
          baseline, emptyDay:null, emptyObservedDay:null};
        // Preserve older numbers as evidence, without claiming their coverage.
        if (legacy) { r.legacy = legacy; rows[rows.indexOf(legacy)] = r; }
        else rows.push(r);
      }
      if (contiguous || foundation) {
        for (const field of fields) {
          const delta = now[field] - (foundation ? 0 : previous[field]);
          // Older saves may lack a counter. Never infer departures from a
          // population residual, or assign historical deaths to a cause.
          if (Number.isSafeInteger(delta) && delta >= 0) r[field] += delta;
        }
      }
      const coverage = r.coverage, range = coverage.ranges.at(-1);
      if (range?.last === w.day - 1) range.last = w.day;
      else coverage.ranges.push({first:w.day, last:w.day});
      coverage.last = w.day;
      coverage.days++;
      r.end = s.pop;
      r.peak = Math.max(r.peak, s.pop);
      if (s.pop > 0 && s.food < s.pop * 2) r.low++;
      if (!s.pop) {
        // A town already empty in a legacy save has an unknown extinction day.
        if (contiguous && previous.pop > 0) s.emptyDay = w.day;
        r.emptyDay = s.emptyDay ?? null;
        r.emptyObservedDay = w.day;
      }
      s.archive = now;
    }
    w.archive.lastDay = w.day;
    return w;
  }

  function years(w) {
    return [...new Set(w.towns.flatMap(s => (s.years || []).map(r => r.year)))].sort((a,b) => a-b);
  }
  function get(w, townId, year) {
    const s = w.towns.find(t => t.id === townId);
    const stored = s?.years?.find(r => r.year === year);
    if (!stored) return null; // Unavailable is distinct from an observed zero.
    const r = copy(stored);
    r.townId = s.id;
    r.name = s.name;
    r.founded = s.founded;
    r.status = year === yearOf(w.day) ? "em andamento" : "concluído";
    r.verified = current(stored);
    r.unknownDeathsBefore = w.archive?.unknownDeathsBefore ?? w.deathCauses.unknown;
    if (r.verified) {
      const first = (year - 1) * YEAR + 1, last = year * YEAR;
      r.coverage.complete = r.coverage.first === first && r.coverage.last === last && r.coverage.days === YEAR;
      r.partial = r.coverage.first !== first || r.coverage.ranges.length > 1 || r.coverage.last < Math.min(w.day, last);
      r.balanceKnown = r.coverage.ranges.length === 1 && r.unknown === 0 &&
        r.start + r.born - r.hunger - r.age - r.out === r.end;
    } else {
      // The old collector stored no day cursor or trustworthy coverage. Keep
      // its raw values available, but do not present inferred counts as zeros.
      r.legacy = copy(stored);
      r.coverage = null;
      r.partial = true;
      r.balanceKnown = false;
      for (const key of [...fields, "low", "peak"]) r[key] = null;
    }
    return r;
  }
  function byYear(w, year) {
    return w.towns.map(s => get(w, s.id, year)).filter(Boolean);
  }
  function byTown(w, townId) {
    return years(w).map(year => get(w, townId, year)).filter(Boolean);
  }
  const fmt = n => n.toLocaleString("pt-BR");
  const date = day => "dia " + ((day - 1) % YEAR + 1) + " do ano " + yearOf(day);
  function describe(s, r) {
    if (!r) return "Período indisponível: não há observações registradas.";
    if (!current(r)) return "Ano " + r.year + ": registro anterior com cobertura desconhecida; contagens não verificadas.";
    const sentences = ["Ano " + r.year + (r.status ? " — " + r.status : "") + ".",
      "População: " + fmt(r.start) + " no início observado e " + fmt(r.end) + " no fim observado.",
      fmt(r.born) + " nascimentos; " + fmt(r.hunger) + " mortes por fome; " + fmt(r.age) + " por idade; " +
      fmt(r.unknown) + " com causa desconhecida.",
      fmt(r.out) + " saídas para fundar povoados; pico observado de " + fmt(r.peak) + " habitantes; " + fmt(r.low) + " dias críticos.",
      "Cobertura: " + fmt(r.coverage.days) + " dias observados (" +
      r.coverage.ranges.map(range => date(range.first) + (range.last === range.first ? "" : " a " + date(range.last))).join("; ") + ")."];
    if (r.baseline === "observation") sentences.push("A coleta começou com a população observada; ocorrências anteriores estão indisponíveis.");
    if (r.partial) sentences.push("Período parcial: dias fora da cobertura não representam zero.");
    if (r.coverage.ranges.length > 1) sentences.push("Há lacunas de coleta; as contagens incluem apenas os trechos observados.");
    if (r.end === 0) sentences.push(r.emptyDay ? "Ficou sem habitantes no " + date(r.emptyDay) + "." :
      "Observado sem habitantes no " + date(r.emptyObservedDay) + "; a data em que ficou vazio é desconhecida.");
    if (r.unknownDeathsBefore) sentences.push(fmt(r.unknownDeathsBefore) + " mortes anteriores no mundo têm causa desconhecida; esse total não foi atribuído a este período.");
    return sentences.join(" ");
  }
  // Population over real days, for the world (townId null) or one settlement.
  // Daily samples where they still exist; yearly ledger limits before that.
  // `gap` means the line from the previous point would cross unobserved days.
  function series(w, townId = null) {
    const town = townId === null ? null : w.towns.find(t => t.id === townId);
    if (townId !== null && !town) return [];
    const detail = [];
    for (const h of w.history) {
      const pop = town ? h.byTown?.find(t => t.id === townId)?.pop : h.pop;
      if (!Number.isFinite(pop)) continue;
      const previous = detail.at(-1);
      detail.push({day:h.day, pop, kind:"detail", gap:!!previous && h.day - previous.day > 5});
    }
    const limit = detail.length ? detail[0].day : w.day;
    const yearly = [];
    const towns = town ? [town] : w.towns;
    let reached = null;
    for (const year of years(w)) {
      const rows = towns.flatMap(s => (s.years || []).filter(r => r.year === year && current(r)));
      if (!rows.length) continue;
      const first = Math.min(...rows.map(r => r.coverage.first));
      const last = Math.max(...rows.map(r => r.coverage.last));
      const broken = rows.some(r => r.coverage.ranges.length > 1);
      const gap = reached !== null && (broken || first > reached + 1);
      if ((reached === null || first > reached + 1) && first < limit) {
        // Mid-year foundations are left out: their founders already count at the origin.
        const pop = rows.filter(r => r.coverage.first === first).reduce((n,r) => n + r.start, 0);
        yearly.push({day:first, pop, kind:"annual", gap, partial:first !== (year - 1) * YEAR + 1});
      }
      if (last < limit && last !== yearly.at(-1)?.day) {
        yearly.push({day:last, pop:rows.reduce((n,r) => n + r.end, 0), kind:"annual",
          gap:broken && reached !== null, partial:last !== year * YEAR || first !== (year - 1) * YEAR + 1});
      }
      reached = last;
    }
    if (detail.length && yearly.length) detail[0].gap = detail[0].day - yearly.at(-1).day > YEAR;
    const points = [...yearly, ...detail];
    const end = points.at(-1);
    if (!end || end.day < w.day) points.push({day:w.day, pop:town ? town.pop : w.people.length,
      kind:"detail", gap:!!end && w.day - end.day > 5});
    return points;
  }
  return {record, years, get, byYear, byTown, describe, series};
})();
if (typeof module !== "undefined") module.exports = Archive;
