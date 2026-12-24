// Collection is explicit: readers never record days or consume the engine RNG.
const Archive = (() => {
  "use strict";
  const VERSION = 1, YEAR = 360;
  const yearOf = day => 1 + Math.floor((day - 1) / YEAR);
  const yearStatus = (day, year) => day < year * YEAR ? "em andamento" : "concluído";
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
      const critical = s.pop > 0 && s.food < s.pop * 2;
      if (critical) r.low++;
      // A legacy row can start receiving stock observations mid-year.
      r.stock ??= {first:w.day, initial:s.food, recoveries:[]};
      r.stock.final = s.food;
      const lastCritical = contiguous ? previous.lastCritical : null;
      now.lastCritical = critical ? w.day : s.pop ? lastCritical : null;
      if (now.lastCritical && w.day - now.lastCritical === 30) {
        r.stock.recoveries.push({critical:now.lastCritical, recovered:w.day});
        now.lastCritical = null;
      }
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
    r.status = yearStatus(w.day, year);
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
  function totals(w, townId, from, to) {
    if (to > w.day || from < 1 || from > to || (from-1)%YEAR || (to%YEAR && to !== w.day)) return null;
    const result = {born:0, deaths:0, out:0, low:0};
    const towns = w.towns.filter(s => townId == null || s.id === townId);
    if (!towns.length) return null;
    for (const town of towns) {
      let empty = false;
      for (let year = yearOf(from); year <= yearOf(to); year++) {
        const first = (year-1)*YEAR+1, last = Math.min(year*YEAR,to);
        if (town.founded > last || empty) continue;
        const row = get(w,town.id,year);
        if (!row && town.emptyDay < first) continue;
        if (!row?.verified || row.coverage.ranges.length !== 1 ||
            row.coverage.first !== Math.max(first,town.founded) ||
            (row.baseline === "observation" && row.coverage.first !== 1) ||
            (row.coverage.last !== last && !row.emptyDay)) return null;
        empty = !!row.emptyDay;
        result.born += row.born;
        result.out += row.out;
        result.low += row.low;
        result.deaths += row.hunger + row.age + row.unknown;
      }
    }
    return result;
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
    if (r.stock) {
      sentences.push("Alimentos em estoque desde " + date(r.stock.first) + " até " +
        date(r.coverage.last) + " · " + fmt(r.stock.initial) + " → " + fmt(r.stock.final) + " unidades.");
      for (const event of r.stock.recoveries) {
        sentences.push("Recuperação em " + date(event.recovered) + " após 30 dias sem escassez desde o dia crítico de " + date(event.critical) + ".");
      }
      if (!r.stock.recoveries.length) sentences.push("Sem recuperação registrada nesse trecho.");
    } else sentences.push("Estoque e recuperação indisponíveis.");
    if (r.coverage.ranges.length > 1) sentences.push("Há lacunas de coleta; as contagens incluem apenas os trechos observados.");
    if (r.end === 0) sentences.push(r.emptyDay ? "Ficou sem habitantes no " + date(r.emptyDay) + "." :
      "Observado sem habitantes no " + date(r.emptyObservedDay) + "; a data em que ficou vazio é desconhecida.");
    if (r.unknownDeathsBefore) sentences.push(fmt(r.unknownDeathsBefore) + " mortes anteriores no mundo têm causa desconhecida; esse total não foi atribuído a este período.");
    return sentences.join(" ");
  }
  // What the yearly ledger actually knows about one settlement: dated
  // populations at the limits of each row, plus the days it covered.
  function ledger(s, today) {
    const values = new Map(), partial = new Set(), ranges = [];
    let emptySince = null;
    for (const r of (s.years || []).filter(current).sort((a,b) => a.year - b.year)) {
      const {first, last, days} = r.coverage, yearStart = (r.year - 1) * YEAR + 1;
      // `start` carried from the day before belongs to that day.
      const startDay = r.baseline === "previous-day" ? first - 1 : first;
      if (!values.has(startDay)) values.set(startDay, r.start);
      values.set(last, r.end);
      // A year is partial when it starts late, has holes or stops before its end
      // (or before today). An emptied settlement has nothing left to observe.
      const early = r.end !== 0 && last < Math.min(today, r.year * YEAR);
      if (first !== yearStart || days !== last - first + 1 || early) {
        partial.add(last);
        // A start carried from the previous year's close stays as that year left it.
        if (startDay >= yearStart) partial.add(startDay);
      }
      if (r.emptyDay) { values.set(r.emptyDay, 0); emptySince ??= r.emptyDay; }
      if (r.end === 0) emptySince ??= last;
      for (const range of r.coverage.ranges) {
        const open = ranges.at(-1);
        if (open && range.first <= open.last + 1) open.last = Math.max(open.last, range.last);
        else ranges.push({first:range.first, last:range.last});
      }
    }
    // Unknown is null. Zero only before the foundation or after an observed
    // emptying: an empty settlement is never inhabited again.
    const at = day => values.get(day) ?? (s.founded > day || (emptySince !== null && day >= emptySince) ? 0 : null);
    const covered = (from, to) => (emptySince !== null && from >= emptySince) || s.founded > to ||
      ranges.some(r => r.first <= Math.max(from + 1, s.founded) && r.last >= to);
    return {values, partial, at, covered};
  }
  // Population over real days, for the world (townId null) or one settlement.
  // Daily samples where they still exist; yearly ledger limits before that.
  // A world total exists only for a date on which every settlement is known.
  // `gap` means the line from the previous point would cross unknown days.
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
    const books = new Map(w.towns.map(s => [s.id, ledger(s, w.day)]));
    const wanted = town ? [books.get(townId)] : [...books.values()];
    const days = [...new Set([...books.values()].flatMap(b => [...b.values.keys()]))].sort((a,b) => a-b);
    const yearly = [];
    let skipped = false;
    for (const day of days) {
      if (day >= limit || (town && day < town.founded)) continue;
      const pops = wanted.map(b => b.at(day));
      if (!pops.length || pops.some(p => p === null)) { skipped = yearly.length > 0; continue; }
      const previous = yearly.at(-1);
      yearly.push({day, pop:pops.reduce((n,p) => n + p, 0), kind:"annual",
        partial:wanted.some(b => b.partial.has(day)),
        gap:!!previous && (skipped || !wanted.every(b => b.covered(previous.day, day)))});
      skipped = false;
    }
    if (detail.length && yearly.length) {
      const last = yearly.at(-1).day;
      detail[0].gap = skipped || !wanted.every(b => b.covered(last, detail[0].day));
    }
    const points = [...yearly, ...detail];
    // The day a settlement emptied is observed even between five-day samples.
    for (const row of town?.years || []) {
      if (!row.emptyDay || points.some(p => p.day === row.emptyDay)) continue;
      const index = points.findIndex(p => p.day > row.emptyDay);
      points.splice(index < 0 ? points.length : index, 0, {day:row.emptyDay, pop:0, kind:"detail", gap:false});
    }
    const end = points.at(-1);
    if (!end || end.day < w.day) points.push({day:w.day, pop:town ? town.pop : w.people.length,
      kind:"detail", gap:!!end && w.day - end.day > 5});
    return points;
  }
  return {totals, yearStatus, record, years, get, byYear, byTown, describe, series};
})();
if (typeof module !== "undefined") module.exports = Archive;
