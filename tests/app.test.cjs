"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const sim = require("../dist/sim.js");
const archive = require("../dist/archive.js");
const {STORE} = require("../dist/app.js");
const appSource = fs.readFileSync(path.join(__dirname, "../dist/app.js"), "utf8");
const archiveSource = fs.readFileSync(path.join(__dirname, "../dist/archive.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../dist/index.html"), "utf8");
function memoryStorage(raw = null, keepWrites = true) {
  return {raw, writes: [], getItem(key) { assert.equal(key, STORE); return this.raw; },
    setItem(key, value) { assert.equal(key, STORE); this.raw = value; if (keepWrites) this.writes.push(JSON.parse(value)); }};
}

// Run the real application and its event handlers with a controlled clock and
// storage. Canvas calls are inert: these are behavior tests, not visual tests.
function openApp(saved, getStorage = () => saved) {
  let now = 0, nextFrame;
  const tasks = [], downloads = [], blobs = new Map(), windows = new Map();
  const context2d = new Proxy({}, {get: (_, key) => key === "measureText" ? text => ({width: String(text).length * 6}) :
    key === "createLinearGradient" ? () => ({addColorStop() {}}) : () => {}});
  class Element {
    constructor(tagName = "DIV") { this.tagName = tagName; this.listeners = new Map(); this.attributes = {}; this.value = "";
      this.textContent = ""; this.innerHTML = ""; this.scrollTop = 0; this.clientWidth = 800; this.disabled = false;
      this.children = []; this.parentNode = null;
      this.classList = {toggle() {}, add() {}, remove() {}}; this.style = {}; }
    setAttribute(key, value) { this.attributes[key] = value; }
    getContext() { return context2d; }
    getBoundingClientRect() { return {width: 800, height: 500, left: 0, top: 0}; }
    addEventListener(type, handler) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(handler); }
    dispatch(type, props = {}) { const event = {preventDefault() {}, ...props};
      this["on" + type]?.(event); for (const handler of this.listeners.get(type) || []) handler(event); }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this)+1] || null; }
    add(option) { this.append(option); }
    append(child) { this.insertBefore(child,null); }
    insertBefore(child,next) {
      child.remove();
      this.children.splice(next?this.children.indexOf(next):this.children.length,0,child);
      child.parentNode=this;
    }
    remove() {
      if(!this.parentNode)return;
      const siblings=this.parentNode.children;
      siblings.splice(siblings.indexOf(this),1);
      this.parentNode=null;
    }
    contains(child) { return child===this||this.children.some(el=>el.contains(child)); }
    querySelectorAll() { return []; }
    querySelector() { return new Element(); }
    getAttribute(key) { return this.attributes[key]; }
    focus() { document.activeElement = this; }
    scrollIntoView() {}
    setPointerCapture() {}
    showModal() { this.open = true; }
    close() { if (!this.open) return; this.open = false; tasks.push(() => this.dispatch("close")); }
    click() { if (this.tagName === "A") downloads.push({filename: this.download, blob: blobs.get(this.href)}); else this.dispatch("click"); }
  }
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(m => [m[1], new Element()]));
  const speeds = [1, 3, 10, 30].map(speed => { const b = new Element("BUTTON"); b.dataset = {speed: String(speed)}; return b; });
  const document = {getElementById: id => elements.get(id), createElement: tag => new Element(tag.toUpperCase()),
    querySelectorAll: selector => selector === ".speed" ? speeds : [], querySelector: () => [...elements.values()].find(e => e.open) || null,
    activeElement: {tagName: "MAIN"}};
  const context = {Terrarium: sim, document, performance: {now: () => now}, devicePixelRatio: 1, Blob, Option: Element,
    URL: {createObjectURL(blob) { const url = "blob:" + blobs.size; blobs.set(url, blob); return url; }, revokeObjectURL(url) { blobs.delete(url); }},
    setTimeout: fn => tasks.push(fn), requestAnimationFrame: fn => nextFrame = fn,
    ResizeObserver: class { observe() {} },
    window: {addEventListener(type, fn) { windows.set(type, fn); }}};
  Object.defineProperty(context, "localStorage", {get: getStorage});
  const observedSource = appSource.replace('})(typeof globalThis',
    'root.probe={selectTown,targetTown,mapLabels,mapPoint,state:()=>({selectedTown,selectedPerson,zoom,pan,view}),mutate:fn=>fn(world)};\n})(typeof globalThis');
  // Terrain painting runs in the VM too; allow slower/shared Windows hosts.
  // Behavioral time remains the explicit controlled clock below.
  vm.runInNewContext(archiveSource + "\n" + observedSource, context, {timeout: 60000});
  const flush = () => { while (tasks.length) tasks.shift()(); };
  return {elements, downloads, speeds, document, flush, probe: context.probe,
    // Raw dispatch deliberately bypasses disabled buttons to test handler guards too.
    click(id, drain = true) { elements.get(id).dispatch("click"); if (drain) flush(); },
    submit() { elements.get("newForm").dispatch("submit"); flush(); },
    frame(ms = 150, drain = true) { now += ms; nextFrame(now); if (drain) flush(); },
    timer() { assert(tasks.length > 0); tasks.shift()(); },
    key(props = {}) { windows.get("keydown")({code: "Space", preventDefault() {}, ...props}); },
    exit(type) { windows.get(type)(); },
    escape() { elements.get("newDialog").close(); flush(); },
    text(id) { return elements.get(id).textContent; },
    world() { return JSON.parse(saved.raw); }};
}

test("primeiro acesso, pausa, recarga e avanço manual usam o mesmo estado salvo", () => {
  const saved = memoryStorage(), app = openApp(saved);
  assert.equal(app.text("worldName"), "Eden-01");
  assert.equal(app.world().day, 1);
  for (let i = 0; i < 5; i++) app.frame();
  app.click("playBtn");
  assert.equal(app.text("runText"), "Pausado");
  const paused = app.world();
  assert.equal(paused.day, 2);
  for (let i = 0; i < 10; i++) app.frame();
  assert.deepEqual(app.world(), paused);
  const reopened = openApp(saved);
  assert.equal(reopened.text("date"), "Ano 1 · dia 2");
  assert.equal(reopened.text("pop"), paused.people.length.toLocaleString("pt-BR"));
  reopened.click("stepBtn");
  const expected = JSON.parse(JSON.stringify(paused)); sim.step(expected); archive.record(expected);
  assert.deepEqual(reopened.world(), expected);
  assert.equal(reopened.text("runText"), "Pausado");
});

test("cancelar e Escape conservam o mundo e restauram execução ou pausa anterior", () => {
  const saved = memoryStorage(), app = openApp(saved);
  app.click("newBtn");
  const initial = app.world();
  app.elements.get("seed").value = "Descartar";
  app.click("cancelNew");
  assert.equal(app.text("runText"), "Em evolução");
  assert.deepEqual(app.world(), initial);
  app.click("playBtn");
  app.click("newBtn"); app.escape();
  assert.equal(app.text("runText"), "Pausado");
  assert.deepEqual(app.world(), initial);
  app.click("newBtn"); app.click("closeNew");
  assert.equal(app.text("runText"), "Pausado");
});

test("criação rejeita espaços, normaliza semente e inicia o mundo confirmado", () => {
  const saved = memoryStorage(), app = openApp(saved);
  app.click("playBtn"); app.click("newBtn");
  const initial = app.world();
  app.elements.get("seed").value = "   "; app.submit();
  assert.equal(app.elements.get("newDialog").open, true);
  assert.deepEqual(app.world(), initial);
  app.elements.get("seed").value = "  São João  "; app.submit();
  assert.equal(app.elements.get("newDialog").open, false);
  assert.equal(app.text("worldName"), "São João");
  assert.equal(app.text("runText"), "Em evolução");
  assert.deepEqual(app.world(), archive.record(sim.create("São João")));
  assert.match(html, /<input[^>]*id="seed"[^>]*maxlength="36"[^>]*required/);
});

test("autosave no quinto dia e saída gravam o dia efetivamente simulado", () => {
  const saved = memoryStorage(), app = openApp(saved);
  for (let i = 0; i < 20; i++) app.frame();
  assert.deepEqual(saved.writes.map(w => w.day), [1, 5]);
  for (const savedWorld of saved.writes) {
    assert.equal(savedWorld.archive.lastDay, savedWorld.day);
    assert(savedWorld.towns.every(t => t.years[0].coverage.days === savedWorld.day));
  }
  for (let i = 0; i < 5; i++) app.frame();
  app.exit("pagehide");
  assert.equal(app.world().day, 6);
  app.exit("beforeunload");
  assert.equal(app.world().day, 6);
});

test("exportar durante execução atualiza a data visível e baixa JSON legível", async () => {
  const saved = memoryStorage(), app = openApp(saved);
  app.click("newBtn"); app.elements.get("seed").value = "São João"; app.submit();
  // A step can precede the next scheduled UI refresh.
  for (let i = 0; i < 8; i++) app.frame(100);
  app.click("exportBtn");
  assert.equal(app.downloads.length, 1);
  const download = app.downloads[0], json = JSON.parse(await download.blob.text());
  assert.equal(download.filename, "terrario-S-o-Jo-o-dia-2.json");
  assert.equal(app.text("date"), "Ano 1 · dia 2");
  const expected = sim.create("São João"); archive.record(expected); sim.step(expected); archive.record(expected);
  assert.deepEqual(json, expected);
});

test("carga legada coleta antes da pausa e recarga não duplica o dia observado", () => {
  const old = fs.readFileSync(path.join(__dirname, "fixtures/prototype-v1.json"), "utf8");
  const saved = memoryStorage(old), app = openApp(saved);
  app.click("playBtn");
  const first = app.world();
  assert.equal(first.archive.firstDay, 801);
  assert(first.towns.every(t => t.years[0].coverage.days === 1));
  const reopened = openApp(saved);
  reopened.click("playBtn");
  assert.deepEqual(reopened.world(), first);
  reopened.click("stepBtn");
  assert.equal(reopened.world().day, 802);
  assert(reopened.world().towns.every(t => t.years[0].coverage.days === 2));
});

test("save inválido e armazenamento indisponível mantêm página utilizável e aviso", async () => {
  for (const [raw, getStorage, message] of [
    ["{corrompido", null, /Falha ao restaurar/],
    [null, () => { throw new Error("SecurityError"); }, /Armazenamento indisponível/],
    [null, () => ({getItem: () => null, setItem() { throw new Error("QuotaExceededError"); }}), /Não foi possível salvar/]
  ]) {
    const saved = memoryStorage(raw), app = openApp(saved, getStorage || (() => saved));
    assert.equal(app.text("worldName"), "Eden-01");
    assert.match(app.text("saveStatus"), message);
    assert.equal(app.elements.get("saveStatus").attributes.role, "status");
    app.click("stepBtn"); app.click("exportBtn");
    assert.equal(app.text("date"), "Ano 1 · dia 2");
    const exported = JSON.parse(await app.downloads[0].blob.text());
    assert.equal(exported.day, 2);
    if (raw) assert.match(app.text("saveStatus"), /Falha ao restaurar/);
    else assert.match(app.text("saveStatus"), /Não foi possível salvar/);
  }
});

test("avanço anual equivale a 360 avanços manuais a partir dos dias 1 e 150", () => {
  for (const start of [1, 150]) {
    const initial = archive.record(sim.create());
    while (initial.day < start) { sim.step(initial); archive.record(initial); }
    const annual = openApp(memoryStorage(JSON.stringify(initial), false));
    const manual = openApp(memoryStorage(JSON.stringify(initial), false));
    // Include an unfinished live-clock interval before the annual command.
    annual.frame(100); annual.click("yearBtn");
    for (let i = 0; i < 360; i++) manual.click("stepBtn");
    assert.equal(annual.world().day, start + 360);
    assert.deepEqual(annual.world(), manual.world());
    assert.equal(annual.world().archive.lastDay, start + 360);
    assert.equal(annual.text("runText"), "Pausado");
    assert.equal(annual.text("date"), "Ano 2 · dia " + start);
    assert.equal(annual.elements.get("yearProgress").value, 360);
    assert.match(annual.text("yearStatus"), /360 de 360 dias concluídos/);
    for (let i = 0; i < 10; i++) annual.frame();
    annual.exit("pagehide");
    assert.deepEqual(annual.world(), manual.world(), "relógio continua pausado após terminar");
    annual.click("stepBtn");
    assert.equal(annual.world().day, start + 361, "avanço diário é liberado");
    annual.key(); assert.equal(annual.text("runText"), "Em evolução");
    assert.equal(annual.elements.get("yearFeedback").hidden, true);
    for (let i = 0; i < 5; i++) annual.frame();
    annual.click("playBtn");
    assert.equal(annual.world().day, start + 362, "retomada e pausa são liberadas");
  }
});

test("lotes cedem controle, exportam o dia visível e bloqueiam avanços ou substituição concorrentes", async () => {
  const saved = memoryStorage(), app = openApp(saved);
  const expected = app.world();
  app.click("yearBtn", false);
  assert.equal(app.elements.get("yearProgress").value, 0, "primeiro lote é assíncrono");
  assert.equal(app.text("runText"), "Avançando 1 ano");
  const controls = ["yearBtn", "stepBtn", "playBtn", "newBtn"].map(id => app.elements.get(id)).concat(app.speeds);
  assert(controls.every(b => b.disabled));
  assert.equal(app.elements.get("yearBtn").attributes["aria-busy"], "true");
  app.timer();
  const done = app.elements.get("yearProgress").value;
  assert(done > 0 && done <= 12 && done < 360, "um timer não executa o ano inteiro");
  app.click("yearBtn", false); app.click("yearBtn", false);
  app.click("stepBtn", false); app.click("playBtn", false); app.key();
  app.click("newBtn", false);
  app.elements.get("seed").value = "Concorrente";
  app.elements.get("newForm").dispatch("submit");
  app.elements.get("newDialog").dispatch("close");
  assert.notEqual(app.elements.get("newDialog").open, true);
  for (let i = 0; i < 20; i++) app.frame(150, false);
  assert.equal(app.elements.get("yearProgress").value, done);
  app.click("exportBtn", false);
  const exported = JSON.parse(await app.downloads[0].blob.text());
  assert.equal(exported.day, 1 + done);
  assert.equal(exported.archive.lastDay, exported.day);
  assert.equal(app.text("date"), "Ano 1 · dia " + exported.day);
  app.exit("pagehide"); assert.deepEqual(app.world(), exported);
  app.flush();
  for (let i = 0; i < 360; i++) { sim.step(expected); archive.record(expected); }
  assert.deepEqual(app.world(), expected, "cliques repetidos e atalho não somam dias");
  assert(controls.every(b => !b.disabled));
  assert.equal(app.elements.get("yearBtn").attributes["aria-busy"], "false");
  assert.equal(app.text("yearBtn"), "+ 1 ano");
  for (const w of saved.writes) assert.equal(w.archive.lastDay, w.day);
  assert(saved.writes.some(w => w.day === 360));
  assert.equal(saved.writes.at(-1).day, 361);
  app.click("yearBtn"); assert.equal(app.world().day, 721, "segundo lote disponível");
});

test("avanço anual continua após extinção e preserva a última linha dos povoados vazios", () => {
  const initial = sim.create();
  // A restored live person must have positive health; famine kills on the next day.
  for (const p of initial.people) { p.health = 0.01; p.hunger = 100; }
  archive.record(initial);
  const annual = openApp(memoryStorage(JSON.stringify(initial), false));
  const manual = openApp(memoryStorage(JSON.stringify(initial), false));
  annual.click("yearBtn");
  for (let i = 0; i < 360; i++) manual.click("stepBtn");
  const result = annual.world();
  assert.equal(result.day, 361);
  assert.deepEqual(result, manual.world());
  assert.equal(result.people.length, 0);
  assert.equal(annual.text("pop"), "0");
  assert.equal(result.archive.lastDay, 361);
  for (const town of result.towns) {
    const row = archive.get(result, town.id, 1);
    assert.equal(row.emptyDay, 2); assert.equal(row.end, 0);
    assert.equal(row.coverage.last, 2);
    assert.equal(archive.get(result, town.id, 2), null);
  }
  assert.equal(annual.text("runText"), "Pausado");
  assert.equal(annual.elements.get("yearBtn").disabled, false);
});

test("velocidades, atalho com foco e diálogos preservam o controle do relógio", () => {
  const app = openApp(memoryStorage());
  app.click("playBtn");
  let day = 1;
  for (const b of app.speeds) {
    b.dispatch("click"); app.key();
    const frames = 750 / Number(b.dataset.speed) / 25;
    for (let i = 0; i < frames; i++) app.frame(25);
    app.key(); day++;
    assert.equal(app.world().day, day, "cadência em " + b.dataset.speed + "×");
  }
  for (const tagName of ["INPUT", "BUTTON"]) {
    app.document.activeElement = {tagName}; app.key();
    assert.equal(app.text("runText"), "Pausado");
  }
  app.document.activeElement = {tagName: "MAIN"};
  app.click("helpBtn"); app.key(); app.click("yearBtn");
  assert.equal(app.text("runText"), "Pausado");
  assert.equal(app.world().day, day);
  app.click("closeHelp"); app.key();
  assert.equal(app.text("runText"), "Em evolução");
});

const delegated = dataset => ({target:{closest:() => ({dataset})}});
function mapClick(app,x,y) {
  const map=app.elements.get("map");
  map.dispatch("pointerdown",{clientX:x,clientY:y,pointerId:1});
  map.dispatch("pointerup",{clientX:x,clientY:y,pointerId:1});
}
test("marcador, rótulo e listas compartilham contexto e Todos limpa a seleção", () => {
  const app=openApp(memoryStorage());app.click("playBtn");app.frame();
  const town=app.world().towns[0],p=app.probe.mapPoint(town);
  mapClick(app,p.x,p.y);
  assert.equal(app.text("focusName"),town.name);
  const inquiry=app.elements.get("findings").innerHTML,inspector=app.elements.get("inspectBody").innerHTML;
  const label=app.probe.mapLabels.find(b=>b.town.id===town.id);
  assert(label,"selected label is drawn");
  app.click("allTowns");assert.equal(app.text("focusName"),"Povoados");
  mapClick(app,label.x+label.w/2,label.y+label.h/2);
  assert.equal(app.elements.get("findings").innerHTML,inquiry);
  assert.equal(app.elements.get("inspectBody").innerHTML,inspector);
  app.click("allTowns");
  app.elements.get("findings").dispatch("click",delegated({town:String(town.id)}));
  assert.equal(app.elements.get("findings").innerHTML,inquiry);
  assert.equal(app.document.activeElement,app.elements.get("focusName"));
  const centered=app.probe.mapPoint(town);
  assert.equal(centered.x,400);assert.equal(centered.y,250);
  app.click("backBtn");assert.equal(app.probe.state().selectedTown,null);
  app.elements.get("inspectBody").dispatch("click",delegated({town:String(town.id)}));
  assert.equal(app.elements.get("inspectBody").innerHTML,inspector);
  const before=app.world();
  assert.equal(app.probe.selectTown(9999),false);assert.equal(app.probe.state().selectedTown,town.id);
  app.click("allTowns");app.exit("pagehide");assert.deepEqual(app.world(),before,"navigation is read only");
});

test("investigação usa atribuição estável, calendário e texto seguro sem inferir eventos antigos", () => {
  const initial=sim.create(),town=initial.towns[0],other=initial.towns[1];
  initial.events=[
    {day:1,type:"trade",title:"Troca bilateral",detail:"<script>teste</script>",townIds:[town.id,other.id]},
    {day:1,type:"loss",title:"Apenas outro",detail:town.name,townIds:[other.id]},
    {day:1,type:"birth",title:"Legado "+town.name,detail:"Sem atribuição"}
  ];
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  app.probe.selectTown(town.id);
  const text=app.elements.get("findings").innerHTML;
  assert.match(text,/Abrir crônica do povoado/);
  assert.doesNotMatch(text,/Troca bilateral|Apenas outro|Legado/);
  const eventList=app.elements.get("eventList");
  assert.match(eventList.children.map(row=>row.innerHTML).join(""),/Legado/);
  app.elements.get("findings").dispatch("click",{target:{closest:()=>({dataset:{chronicle:String(town.id)}})}});
  assert.equal(app.elements.get("eventTown").value,String(town.id));
  const local=eventList.children.map(row=>row.innerHTML).join("");
  assert.match(local,/Troca bilateral/);assert.match(local,/&lt;script&gt;/);
  assert.doesNotMatch(local,/Apenas outro|Legado/);
  assert.match(text,/Fundação: Ano 1 · dia 1/);assert.match(text,/1 dias observados/);
  assert.match(text,/0 mortes por fome/);assert.match(text,/Anos ausentes estão indisponíveis/);
});

test("povoado extinto permanece selecionado, localizável e consultável depois da virada anual", () => {
  const initial=sim.create(),town=initial.towns[0];
  for(const p of initial.people){p.health=.01;p.hunger=100;}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  app.probe.selectTown(town.id);app.click("yearBtn");
  assert.equal(app.probe.state().selectedTown,town.id);
  assert.match(app.elements.get("findings").innerHTML,/Povoado desabitado/);
  assert.match(app.elements.get("findings").innerHTML,/Sem habitantes desde Ano 1 · dia 2/);
  assert.match(app.elements.get("findings").innerHTML,/Ano 1 · concluído · parcial/);
  assert.match(app.elements.get("inspectBody").innerHTML,/O povoado está vazio/);
  assert(app.probe.mapLabels.some(b=>b.town.id===town.id));
  const p=app.probe.mapPoint(town);assert.equal(app.probe.targetTown(p.x,p.y).id,town.id);
  app.click("allTowns");assert.match(app.elements.get("findings").innerHTML,/desabitado/);
  app.elements.get("findings").dispatch("click",delegated({town:String(town.id)}));
  assert.equal(app.text("focusName"),town.name);
});

test("ficha individual retorna ao povoado se o habitante morrer ou mudar de comunidade", () => {
  for(const migrated of [false,true]){
    const initial=sim.create(),town=initial.towns[0],person=initial.people.find(p=>p.town===town.id);
    if(!migrated){person.health=.01;person.hunger=100;}
    const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
    app.probe.selectTown(town.id);
    app.elements.get("inspectBody").dispatch("click",delegated({person:String(person.id)}));
    assert.equal(app.text("inspectTitle"),"Habitante");
    if(migrated)app.probe.mutate(w=>{
      const p=w.people.find(p=>p.id===person.id),target=w.towns[1];
      w.towns[0].pop--;target.pop++;p.town=target.id;
    });
    app.click("stepBtn");
    assert.equal(app.text("inspectTitle"),"Povoado");
    assert.equal(app.probe.state().selectedPerson,null);
    assert.equal(app.probe.state().selectedTown,town.id);
    assert.equal(app.text("focusName"),town.name);
  }
});

test("save legado informa cobertura tardia e origem de uma colônia sem alterar registros", () => {
  const saved=memoryStorage(fs.readFileSync(path.join(__dirname,"fixtures/prototype-v1.json"),"utf8"));
  const app=openApp(saved);app.click("playBtn");const before=app.world();
  app.probe.selectTown(before.towns[0].id);
  assert.match(app.elements.get("findings").innerHTML,/A coleta começou com a população observada/);
  assert.match(app.elements.get("findings").innerHTML,/Ano 3 · em andamento · parcial/);
  app.probe.mutate(w=>{w.towns[1].origin=w.towns[0].id;});
  app.probe.selectTown(before.towns[1].id);
  assert.match(app.elements.get("findings").innerHTML,/Origem:/);
  app.elements.get("findings").dispatch("click",delegated({town:String(before.towns[0].id)}));
  assert.equal(app.text("focusName"),before.towns[0].name);
  assert.deepEqual(app.world(),before,"selection never writes demographic data");
});

function ledgerRows(app) {
  return [...app.elements.get("ledger").innerHTML.matchAll(/<tr>(.*?)<\/tr>/g)].filter(m=>/data-town="\d+"/.test(m[1])).map(m=>({
    id:Number(m[1].match(/data-town="(\d+)"/)[1]),
    cells:[...m[1].matchAll(/<td>(.*?)<\/td>/g)].map(c=>c[1])
  }));
}
test("arquivo abre no ano mais recente, troca período e conserva números e mundo", () => {
  const initial=archive.record(sim.create());
  for(let i=0;i<399;i++){sim.step(initial);archive.record(initial);}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  const before=app.world();app.click("openArchive");
  assert.equal(app.elements.get("period").value,"2");
  assert.equal(app.document.activeElement,app.elements.get("period"));
  for(const year of [2,1]){
    app.elements.get("period").value=String(year);app.elements.get("period").dispatch("change");
    assert.match(app.text("archiveSummary"),new RegExp(year===2?"em andamento":"concluído"));
    for(const row of ledgerRows(app)){
      const r=archive.get(before,row.id,year);
      assert.deepEqual(row.cells,[r.start,r.born,r.hunger,r.age,r.out,r.end,r.low].map(n=>n.toLocaleString("pt-BR")));
    }
  }
  assert.match(app.elements.get("ledger").innerHTML,/360 dias observados · ano completo/);
  app.click("closeArchive");assert.equal(app.document.activeElement,app.elements.get("openArchive"));
  assert.equal(app.text("runText"),"Pausado");
  app.click("openArchive");assert.equal(app.elements.get("period").value,"1","reopen keeps the analysed year");
  app.click("closeArchive");app.exit("pagehide");assert.deepEqual(app.world(),before);
});
test("arquivo pausa execução, fecha por cancelamento nativo e navega com foco após close", () => {
  const app=openApp(memoryStorage()),town=app.world().towns[0],before=app.world();
  app.click("openArchive");assert.equal(app.text("runText"),"Pausado");
  for(let i=0;i<10;i++)app.frame();
  assert.deepEqual(app.world(),before);
  app.elements.get("archive").close();app.flush();
  assert.equal(app.text("runText"),"Em evolução");
  assert.equal(app.document.activeElement,app.elements.get("openArchive"));
  app.click("playBtn");app.click("openArchive");
  app.elements.get("ledger").dispatch("click",delegated({town:String(town.id)}));app.flush();
  assert.equal(app.elements.get("archive").open,false);
  assert.equal(app.text("focusName"),town.name);
  assert.equal(app.document.activeElement,app.elements.get("focusName"));
  const p=app.probe.mapPoint(town);assert.equal(p.x,400);assert.equal(p.y,250);
  assert.equal(app.text("runText"),"Pausado");app.exit("pagehide");assert.deepEqual(app.world(),before);
});
test("arquivo distingue legado, lacunas, causas desconhecidas e ausência de observações", () => {
  const initial=archive.record(sim.create()),town=initial.towns[0];
  for(let i=0;i<20;i++){sim.step(initial);archive.record(initial);}
  for(let i=0;i<100;i++)sim.step(initial);
  archive.record(initial);town.years[0].unknown=1;
  town.name='<img src=x onerror=alert(1)>';
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");app.click("openArchive");
  assert.match(app.elements.get("ledger").innerHTML,/22 dias observados · parcial/);
  assert.match(app.elements.get("notes").innerHTML,/lacunas de coleta/);
  assert.match(app.elements.get("notes").innerHTML,/1 com causa desconhecida/);
  assert.match(app.elements.get("ledger").innerHTML,/&lt;img/);
  assert.doesNotMatch(app.elements.get("notes").innerHTML,/<img/);
  app.click("closeArchive");
  app.probe.mutate(w=>{w.towns[0].years=[{year:1,start:13,end:17,born:4}];w.towns[1].years=[];});
  app.click("openArchive");
  assert.match(app.elements.get("ledger").innerHTML,/Cobertura desconhecida · não verificado/);
  assert.match(app.elements.get("ledger").innerHTML,/Sem observações neste ano/);
  const rows=ledgerRows(app);assert.equal(rows[0].cells[0],"13");assert.match(rows[0].cells[1],/Indisponível/);
  assert(rows[1].cells.every(c=>c.includes("Indisponível")));
});
test("arquivo mantém última linha desabitada e trata períodos vazios sem inventar zero", () => {
  const initial=sim.create();for(const p of initial.people){p.health=.01;p.hunger=100;}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("yearBtn");app.click("openArchive");
  assert.equal(app.elements.get("period").value,"","year 2 has no records");
  assert.match(app.text("archiveSummary"),/Não há registros para o ano 2\. Anos com dados: 1\./);
  app.elements.get("period").value="1";app.elements.get("period").dispatch("change");
  assert.match(app.text("archiveSummary"),/concluído/);
  assert.match(app.elements.get("ledger").innerHTML,/Atualmente desabitado/);
  assert.match(app.elements.get("notes").innerHTML,/Ficou sem habitantes no dia 2 do ano 1/);
  app.elements.get("ledger").dispatch("click",delegated({town:"1"}));app.flush();
  assert.match(app.elements.get("findings").innerHTML,/Povoado desabitado/);
  app.probe.mutate(w=>{for(const s of w.towns)s.years=[];});app.click("openArchive");
  assert.equal(app.elements.get("period").disabled,true);
  assert.equal(app.document.activeElement,app.elements.get("closeArchive"));
  assert.match(app.elements.get("ledger").innerHTML,/Ainda não há registros anuais/);
  assert.equal(ledgerRows(app).length,0);
  app.click("closeArchive");app.click("yearBtn",false);app.click("openArchive",false);
  assert.equal(app.elements.get("openArchive").disabled,true);
  assert.equal(app.elements.get("archive").open,false,"cannot open during annual batch");app.flush();
});

test("série usa dias reais, resumo anual antes do detalhe e inclui a extinção", () => {
  const w=archive.record(sim.create());
  for(let i=0;i<3600;i++){sim.step(w);archive.record(w);}
  const points=archive.series(w),first=w.history[0].day;
  assert.equal(points[0].day,1);assert.equal(points[0].kind,"annual");
  assert(points.filter(p=>p.kind==="annual").every(p=>p.day<first&&!p.gap));
  assert(points.every((p,i)=>!i||p.day>points[i-1].day));
  assert.deepEqual([points.at(-1).day,points.at(-1).pop],[w.day,w.people.length]);
  assert.equal(points.find(p=>p.day===360).pop,w.towns.reduce((n,s)=>n+(s.years.find(r=>r.year===1)?.end||0),0));
  const town=w.towns[0];
  assert(archive.series(w,town.id).filter(p=>p.kind==="detail").length>100);
  assert.deepEqual(archive.series(w,9999),[]);
  const late=sim.create();for(let i=0;i<99;i++)sim.step(late);late.history=[];archive.record(late);
  assert.equal(archive.series(late)[0].day,100,"no data is invented before collection");
});

test("intervalo, data consultada e povoado são compartilhados pelas visões", () => {
  const initial=archive.record(sim.create());
  for(let i=0;i<799;i++){sim.step(initial);archive.record(initial);}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  const el=id=>app.elements.get(id),change=(id,value,type="change")=>{el(id).value=value;el(id).dispatch(type);};
  assert.match(app.text("historyRange"),/^Ano 1 · dia 1 – Ano 3 · dia 80$/);
  change("span","360");
  assert.match(app.text("historyRange"),/Ano 3 · dia 80$/);
  app.click("windowBack");
  assert.equal(el("toPresent").disabled,false);
  const range=app.text("historyRange");
  app.click("stepBtn");assert.equal(app.text("historyRange"),range,"a past window does not slide");
  change("cursor","0","input");
  assert.match(app.text("readout"),/^Ano 1 · dia \d+: \d+ habitantes/);
  app.click("openArchive");assert.equal(el("period").value,"1");
  change("period","2");app.click("closeArchive");
  assert.equal(app.text("historyRange"),"Ano 2 · dia 1 – Ano 2 · dia 360");
  const town=initial.towns[1];app.probe.selectTown(town.id);
  assert.equal(app.text("historyTitle"),"História de "+town.name);
  assert.equal(app.text("historyRange"),"Ano 2 · dia 1 – Ano 2 · dia 360");
  assert.match(el("findings").innerHTML,/data-year="2" open/);
  app.click("toPresent");assert.match(app.text("historyRange"),/Ano 3 · dia 81$/);
});

test("total do mundo só soma populações da mesma data conhecida", () => {
  const row=(townId,last,end,start)=>({version:1,townId,year:1,start,end,baseline:"observation",
    born:0,hunger:0,age:0,unknown:0,out:0,low:0,peak:start,coverage:{first:1,last,days:last,ranges:[{first:1,last}]}});
  const w={day:900,people:[],history:[],towns:[
    {id:1,founded:1,pop:20,years:[row(1,360,20,18)]},{id:2,founded:1,pop:15,years:[row(2,300,15,12)]}]};
  const points=archive.series(w).filter(p=>p.kind==="annual");
  assert.deepEqual(points.map(p=>[p.day,p.pop]),[[1,30]],"20 on day 360 and 15 on day 300 are not 35");
  assert.equal(archive.series(w,2).find(p=>p.day===300).pop,15);
  assert.equal(archive.series(w,2).some(p=>p.day===360),false,"unknown is not zero");
  w.towns[1].years=[row(2,300,0,12)];
  assert.equal(archive.series(w).find(p=>p.day===360).pop,20,"an observed empty town counts as zero");
});

test("aceite Eden-01 ano 20: fechamentos anuais de mundo e Aurora", () => {
  const w=archive.record(sim.create("Eden-01"));
  while(w.day<7200){sim.step(w);archive.record(w);}
  const at=(points,year)=>points.find(p=>p.day===year*360)?.pop;
  assert.deepEqual([3,4,5].map(y=>at(archive.series(w),y)),[57,62,63]);
  const aurora=w.towns.find(t=>t.name==="Aurora");
  assert.deepEqual([3,4,5].map(y=>at(archive.series(w,aurora.id),y)),[19,21,22]);
});

test("aceite Vale: zero observado no dia da extinção", () => {
  const w=archive.record(sim.create("Vale"));
  while(w.people.length&&w.day<7200){sim.step(w);archive.record(w);}
  const points=archive.series(w);
  assert.equal(w.day,5091);
  assert.deepEqual(points.slice(-2).map(p=>[p.day,p.pop,p.gap]),[[5090,22,false],[5091,0,false]]);
  while(w.day<9000){sim.step(w);archive.record(w);}
  assert.equal(archive.series(w).find(p=>p.day===5091).pop,0);
});

test("aceite save legado: lacuna marcada, sem dados antes da coleta", () => {
  const w=sim.create();
  const run=(until,record)=>{while(w.day<until){sim.step(w);if(record)archive.record(w);}};
  run(100,false);archive.record(w);run(500,true);run(900,false);archive.record(w);run(1100,true);
  w.history=[];
  const points=archive.series(w);
  assert.equal(points[0].day,100);
  assert(points.find(p=>p.day===900).gap,"uncollected days break the line");
  assert(!points.some(p=>p.day>500&&p.day<900));
});

test("anos escolhidos ficam fixos, inclusive ao consultar no presente e trocar de povoado", () => {
  const initial=archive.record(sim.create());
  for(let i=0;i<1599;i++){sim.step(initial);archive.record(initial);}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  const el=id=>app.elements.get(id),change=(id,value,type="change")=>{el(id).value=value;el(id).dispatch(type);};
  change("cursor",el("cursor").max,"input");
  let range=app.text("historyRange");const saved=app.world();
  app.click("stepBtn");assert.equal(app.text("historyRange"),range,"consulting at the present freezes the window");
  app.click("toPresent");assert.notEqual(app.text("historyRange"),range);
  for(const [type,props] of [["keyup",{key:"End"}],["click",{}]]){
    el("cursor").value=el("cursor").max;el("cursor").dispatch(type,props);range=app.text("historyRange");
    app.click("stepBtn");assert.equal(app.text("historyRange"),range,type+" on the newest point freezes");app.click("toPresent");
  }
  change("fromYear","2");change("toYear","3");
  assert.equal(app.text("historyRange"),"Ano 2 · dia 1 – Ano 3 · dia 360");
  assert.equal(el("span").value,"custom");
  app.probe.selectTown(initial.towns[2].id);app.probe.selectTown(initial.towns[0].id);app.click("stepBtn");
  assert.equal(app.text("historyRange"),"Ano 2 · dia 1 – Ano 3 · dia 360");
  app.click("openArchive");assert.equal(el("period").value,"3","no cursor: year of the window end");
  app.click("closeArchive");
  change("cursor","0","input");app.click("openArchive");assert.equal(el("period").value,"2","cursor year");
  app.click("closeArchive");
  const still=app.world();change("cursor","5","input");assert.deepEqual(app.world(),still);
  assert.equal(saved.day,1600);
});

test("janela do ano corrente distingue a última observação do fim selecionado", () => {
  const initial=archive.record(sim.create());
  while(initial.day<300){sim.step(initial);archive.record(initial);}
  const app=openApp(memoryStorage(JSON.stringify(initial)));app.click("playBtn");
  const el=id=>app.elements.get(id);
  el("fromYear").value="1";el("toYear").value="1";el("toYear").dispatch("change");
  assert.equal(app.text("historyRange"),"Ano 1 · dia 1 – Ano 1 · dia 360");
  assert.equal(el("windowNote").hidden,false);
  assert.equal(app.text("windowNote"),"Última observação: Ano 1 · dia 300. A janela selecionada termina em Ano 1 · dia 360.");
  app.click("toPresent");assert.equal(el("windowNote").hidden,true);
});

test("indicadores de Eden-01 usam estoque por habitante e distinguem saúde de saldo", () => {
  const w=sim.create("Eden-01");
  while(w.day<110)sim.step(w);
  const s=sim.stats(w),app=openApp(memoryStorage(JSON.stringify(w)));
  assert(s.health>90 && s.births>s.deaths);
  assert.equal(app.elements.get("pop").textContent,String(s.pop));
  assert.equal(app.elements.get("food").textContent,s.food.toLocaleString("pt-BR"));
  assert.equal(app.elements.get("foodNote").textContent,"27,3 unidades por habitante");
  assert.equal(app.elements.get("health").textContent,s.health+"%");
  assert.equal(app.elements.get("popChange").textContent,"+1 desde a fundação (nascimentos − mortes)");
});

test("indicadores de Vale mostram saúde e razão indisponíveis após a extinção", () => {
  const w=sim.create("Vale");
  while(w.people.length && w.day<7200)sim.step(w);
  assert.equal(w.day,5091);
  const app=openApp(memoryStorage(JSON.stringify(w)));
  assert.equal(app.elements.get("pop").textContent,"0");
  assert.equal(app.elements.get("food").textContent,"0");
  assert.equal(app.elements.get("foodNote").textContent,"Por habitante: indisponível");
  assert.equal(app.elements.get("health").textContent,"Indisponível");
  assert.equal(app.elements.get("popChange").textContent,"-48 desde a fundação (nascimentos − mortes)");
});
