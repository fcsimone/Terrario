"use strict";
// Optional delivery acceptance; Playwright is only a development tool.
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const {pathToFileURL} = require("node:url");
const sim = require("../dist/sim.js");
const archive = require("../dist/archive.js");
const {STORE} = require("../dist/app.js");
const dist = path.resolve(__dirname, "../dist"), evidence = path.join(__dirname, "evidence");
const clone = w => JSON.parse(JSON.stringify(w));
function advance(w, days, collect = true) {
  for (let i=0;i<days;i++) { sim.step(w); if(collect) archive.record(w); }
  return w;
}
async function main() {
  const files = {"/terrario/":"index.html", "/terrario/style.css":"style.css",
    "/terrario/sim.js":"sim.js", "/terrario/archive.js":"archive.js", "/terrario/app.js":"app.js"};
  const server = http.createServer(async (req,res) => {
    const name = new URL(req.url,"http://localhost").pathname;
    if(name==="/favicon.ico") {res.writeHead(204);res.end();return;}
    if(!files[name]) {res.writeHead(404);res.end();return;}
    try {
      const file=files[name],type=file.endsWith(".html")?"text/html":file.endsWith(".css")?"text/css":"text/javascript";
      res.writeHead(200,{"Content-Type":type+"; charset=utf-8"});res.end(await fs.readFile(path.join(dist,file)));
    } catch {res.writeHead(500);res.end();}
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const report={scenarios:[],errors:[],requests:[]};let browser;
  try {
    browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{})});
    report.browser=await browser.version();report.platform=process.platform;
    const url="http://127.0.0.1:"+server.address().port+"/terrario/";
    await fs.mkdir(evidence,{recursive:true});
    async function open({world,raw,mode,width=1366,file=false}={}) {
      const target=file?pathToFileURL(path.join(dist,"index.html")).href:url;
      const context=await browser.newContext({viewport:{width,height:1000},hasTouch:width===390,isMobile:width===390,acceptDownloads:true});
      await context.addInitScript(({key,raw,mode,target})=>{
        // A new page also initializes about:blank, which has no storage origin.
        // Apply fixtures only to the application, not to browser documents.
        if(location.href!==target)return;
        if(!sessionStorage.getItem("fixture-loaded")) {
          if(raw!==null)localStorage.setItem(key,raw);
          sessionStorage.setItem("fixture-loaded","1");
        }
        if(mode==="blocked")Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Test storage denied","SecurityError");}});
        if(mode==="quota")Storage.prototype.setItem=function(){throw new DOMException("Test quota","QuotaExceededError");};
        // Verify auto-run and pause before the first frame, without timing races.
        addEventListener("DOMContentLoaded",()=>{
          window.initialRun=document.getElementById("runText").textContent;
          document.getElementById("playBtn").click();
        },{once:true});
      },{key:STORE,raw:raw??(world?JSON.stringify(world):null),mode,target});
      context.on("page",page=>{
        page.setDefaultTimeout(20000);
        page.on("pageerror",error=>report.errors.push(error.message));
        page.on("console",message=>{if(message.type()==="error")report.errors.push(message.text());});
        page.on("request",request=>{
          const address=request.url();
          // Edge opens its own downloads-hub WebUI for native downloads.
          // These browser resources are not application/network dependencies.
          if(/^(edge|chrome|about):/.test(address))return;
          if(!address.startsWith(url)&&!address.startsWith("file:")&&!address.startsWith("blob:"))report.requests.push(address);
        });
      });
      const page=await context.newPage();
      await page.goto(target);
      assert.equal(await page.evaluate(()=>window.initialRun),"Em evolução");
      assert.equal(await page.locator("#runText").textContent(),"Pausado");
      return {context,page};
    }
    const saved=page=>page.evaluate(key=>JSON.parse(localStorage.getItem(key)),STORE);
    const focus=async(page,id)=>{
      try {await page.waitForFunction(id=>document.activeElement===document.getElementById(id),id);}
      catch(error) {throw new Error("Expected focus on #"+id+", found "+await page.evaluate(()=>document.activeElement.tagName+"#"+document.activeElement.id),{cause:error});}
    };
    const closed=async page=>page.waitForFunction(()=>!document.getElementById("archive").open);
    async function compare(page,w,year) {
      assert.equal(await page.locator("#period").inputValue(),String(year));
      for(const town of w.towns) {
        const row=page.locator('#ledger tr').filter({has:page.locator('[data-town="'+town.id+'"]')});
        const r=archive.get(w,town.id,year),cells=await row.locator("td").allTextContents();
        const fields=["start","born","hunger","age","out","end","low"];
        assert.deepEqual(cells.slice(0,7),fields.map(k=>Number.isFinite(r?.[k])?Math.round(r[k]).toLocaleString("pt-BR"):"—"));
        if(r?.verified)assert(cells[7].includes(r.coverage.days.toLocaleString("pt-BR")+" dias observados"));
      }
    }
    const populated=advance(archive.record(sim.create("Eden-01")),109);
    const vale=advance(archive.record(sim.create("Vale")),5090);
    const stats=sim.stats(populated);
    assert(stats.health>90 && stats.births>stats.deaths);
    assert.equal(sim.stats(vale).pop,0);
    for(const width of [1366,390]) {
      const {context,page}=await open({world:populated,width});
      const activate=locator=>width===390?locator.tap():locator.click();
      const terrain=page.getByRole("button",{name:"Paisagem",exact:true});
      const territory=page.getByRole("button",{name:"Entorno dos povoados",exact:true});
      const food=page.getByRole("button",{name:"Alimentos no terreno",exact:true});
      const legend=page.locator("#legend");
      const before=await saved(page);
      const textFits=()=>{
        const selectors=".metric,.metric small,.metric strong,.map-head,.layer-controls,#legend";
        return document.documentElement.scrollWidth===innerWidth &&
          [...document.querySelectorAll(selectors)].every(el=>el.scrollWidth<=el.clientWidth);
      };
      const pressed=async active=>{
        assert.deepEqual(await page.locator(".layer").evaluateAll(
          items=>items.map(item=>item.getAttribute("aria-pressed"))),
          ["terrain","territory","food"].map(layer=>String(layer===active)));
        assert.equal(await page.locator(".layer.active").getAttribute("data-layer"),active);
      };
      await pressed("terrain");
      await terrain.focus();
      await page.keyboard.press("Tab");
      assert(await territory.evaluate(el=>el.matches(":focus-visible")));
      await page.keyboard.press("Enter");
      await pressed("territory");
      assert.match(await legend.textContent(),/Entorno dos povoados · proximidade aos povoados ativos/);
      assert(await page.evaluate(textFits));
      await page.keyboard.press("Tab");
      assert(await food.evaluate(el=>el.matches(":focus-visible")));
      await page.keyboard.press("Space");
      await pressed("food");
      assert.match(await legend.textContent(),/Alimentos no terreno · % da capacidade local de cada célula/);
      assert.deepEqual(await legend.locator("span").allTextContents(),
        ["Abaixo de 20%","20–50%","50–75%","75% ou mais"]);
      assert.deepEqual(await legend.locator(".swatch").evaluateAll(swatches=>swatches.map(el=>getComputedStyle(el).backgroundColor)),
        ["rgba(167, 80, 44, 0.84)","rgba(230, 179, 65, 0.76)","rgba(137, 181, 97, 0.6)","rgba(61, 230, 181, 0.682)"]);
      assert(await page.evaluate(textFits));
      for(const [button,layer] of [[territory,"territory"],[food,"food"],[terrain,"terrain"]]){
        await activate(button);
        await pressed(layer);
      }
      assert.match(await legend.textContent(),/Água.*Habitante/);
      assert(await page.getByText("Alimentos em estoque",{exact:true}).isVisible());
      assert(await page.getByText("Unidades nos povoados ativos",{exact:true}).isVisible());
      assert.equal(await page.locator("#food").textContent(),stats.food.toLocaleString("pt-BR"));
      assert.equal(await page.locator("#foodNote").textContent(),
        (stats.food/stats.pop).toFixed(1).replace(".",",")+" unidades por habitante");
      assert.equal(await page.locator("#health").textContent(),stats.health+"%");
      assert.equal(await page.locator("#popChange").textContent(),"+1 desde a fundação (nascimentos − mortes)");
      assert.doesNotMatch(await page.locator(".metrics").textContent(),/população estável|saúde sob pressão|saúde crítica/);
      assert(await page.locator("#eventList .event-meta").evaluateAll(rows=>rows.length>0 &&
        rows.every(row=>getComputedStyle(row).fontSize===getComputedStyle(row.querySelector("time")).fontSize)));
      assert.deepEqual(await saved(page),before);
      await context.close();

      const extinct=await open({world:vale,width});
      assert.equal(await extinct.page.locator("#pop").textContent(),"0");
      assert.equal(await extinct.page.locator("#food").textContent(),"0");
      assert.equal(await extinct.page.locator("#foodNote").textContent(),"Por habitante: indisponível");
      assert.equal(await extinct.page.locator("#health").textContent(),"Indisponível");
      assert.equal(await extinct.page.locator("#healthNote").textContent(),"Sem habitantes vivos");
      assert.equal(await extinct.page.locator("#popChange").textContent(),"-48 desde a fundação (nascimentos − mortes)");
      assert(await extinct.page.evaluate(textFits));
      await extinct.context.close();
      report.scenarios.push({scenario:"T06 rótulos e indicadores",width});
    }
    // T06-1: the text can wrap inside the card without causing overflow.
    for(const [width,percentSize] of [[390,"23px"],[360,"23px"],[900,"25px"],[1366,"29px"]]) {
      const extinct=await open({world:vale,width});
      const health=extinct.page.locator("#health");
      assert.equal(await health.textContent(),"Indisponível");
      const {lines,fits}=await health.evaluate(el=>{
        const range=document.createRange();
        range.selectNodeContents(el);
        const rects=[...range.getClientRects()];
        const card=el.closest(".metric").getBoundingClientRect();
        return {
          lines:new Set(rects.map(rect=>Math.round(rect.top))).size,
          fits:rects.every(rect=>rect.left>=card.left && rect.right<=card.right &&
            rect.top>=card.top && rect.bottom<=card.bottom)
        };
      });
      assert.equal(lines,1,`“Indisponível” deve ocupar uma linha a ${width} px`);
      assert(fits,`“Indisponível” deve caber no cartão a ${width} px`);
      await extinct.context.close();

      const inhabited=await open({world:populated,width});
      const percent=inhabited.page.locator("#health");
      assert.equal(await percent.textContent(),"100%");
      assert.equal(await percent.evaluate(el=>getComputedStyle(el).fontSize),percentSize);
      await inhabited.context.close();
      report.scenarios.push({scenario:"T06-1 saúde média em uma linha",width});
    }
    // T04: real 20-year retention plus a legacy event before collection.
    const chronicle=advance(archive.record(sim.create("Eden-01")),7199);
    const regressions=[];
    async function regression(id,check) {
      try {await check();report.scenarios.push({scenario:"T05 "+id});}
      catch(error){regressions.push(new Error(id+": "+error.message,{cause:error}));}
    }
    const towns=await open({world:chronicle,width:390});
    const aurora=chronicle.towns.find(t=>t.name==="Aurora");
    await regression("R1 lista única",async()=>{
      for(const t of chronicle.towns)
        assert.equal(await towns.page.locator('.town-row[data-town="'+t.id+'"]').count(),1,t.name);
    });
    await towns.page.locator('#findings .town-row[data-town="'+aurora.id+'"]').tap();
    await regression("R2 ficha única",async()=>{
      const panels=towns.page.locator(".inquiry, .inspector")
        .filter({hasText:/Aurora/}).filter({hasText:/Habitantes/i});
      assert.equal(await panels.count(),1);
      assert.match(await panels.textContent(),/Moradias.*Evidências do arquivo.*Habitantes/is);
      assert(await panels.locator("[data-person]").count()>0);
    });
    const emptyTown=await open({world:vale,width:390});
    await emptyTown.page.locator("#findings .town-row").filter({hasText:"Aurora"}).tap();
    await regression("R3 vazio",async()=>{
      const text=(await emptyTown.page.locator(".detail-stat, .trait").allTextContents()).join(" ");
      for(const label of ["Saúde","Idade média","Curiosidade","Solidariedade"])
        assert.match(text,new RegExp(label+"Indisponível","i"));
    });
    await emptyTown.context.close();
    await towns.page.locator("#openArchive").tap();
    await regression("R4 resumo 390 px",async()=>{
      const sizes=await towns.page.evaluate(()=>{
        const dialog=document.querySelector("#archive");
        const summary=document.querySelector("#comparison")||document.querySelector("#archiveScroll");
        const cards=[...summary.querySelectorAll("article")].map(el=>el.getBoundingClientRect());
        return {dialog:dialog.scrollWidth<=dialog.clientWidth,width:summary.scrollWidth,
          available:summary.clientWidth,stacked:cards.length===2&&cards[1].top>=cards[0].bottom};
      });
      assert(sizes.dialog&&sizes.width<=sizes.available,JSON.stringify(sizes));
      assert(sizes.stacked);
      assert(await towns.page.locator("#archiveScroll").isHidden());
      await towns.page.locator("#toggleLedger").tap();
      assert(await towns.page.locator("#archiveScroll").isVisible());
    });
    await towns.context.close();
    if(regressions.length)throw new AggregateError(regressions,"Regressões T05");
    if(process.env.T05_BASE_ONLY)return;
    for(const width of [1366,390]){
      const {context,page}=await open({world:chronicle,width});
      const activate=locator=>width===390?locator.tap():locator.click();
      const before=await page.evaluate(key=>localStorage.getItem(key),STORE);
      await regression("R5 preservação "+width,async()=>{
        await activate(page.locator('#findings .town-row[data-town="'+aurora.id+'"]'));
        await page.locator("#toYear").selectOption("5");
        await page.locator("#fromYear").selectOption("3");
        await page.locator("#cursor").focus();
        await page.keyboard.press("Home");
        const navigationState=async()=>Promise.all(["focusName","historyRange","readout"].map(id=>page.locator("#"+id).textContent()));
        const state=await navigationState();
        assert.equal(state[1],"Ano 3 · dia 1 – Ano 5 · dia 360");
        assert.match(state[2],/^Ano 3 · dia /);
        const person=page.locator("#findings [data-person]").first();
        await activate(person);await focus(page,"inspectTitle");
        await activate(page.locator("#backBtn"));
        assert(await person.evaluate(el=>document.activeElement===el));
        assert.deepEqual(await navigationState(),state);

        await activate(page.locator("#findings [data-chronicle]"));await focus(page,"eventTown");
        assert.deepEqual(await navigationState(),state);
        await activate(page.locator("#chronicleToTown"));await focus(page,"focusName");
        await activate(page.locator("#findings [data-locate]"));await focus(page,"map");
        assert.deepEqual(await navigationState(),state);

        await activate(page.locator("#mapToTown"));await focus(page,"focusName");
        assert.deepEqual(await navigationState(),state);

        if(width===1366){
          // Move to the button after the final control in the ficha.
          await page.locator("#findings [data-person]").last().focus();
          await page.keyboard.press("Tab");await focus(page,"openArchive");
          await page.keyboard.press("Enter");
        }else await activate(page.locator("#openArchive"));
        await focus(page,"period");
        assert.equal(await page.locator("#compareFirst").inputValue(),String(aurora.id));
        const expectedOther=chronicle.towns.find(t=>t.id!==aurora.id&&archive.get(chronicle,t.id,3));
        assert.equal(await page.locator("#compareSecond").inputValue(),String(expectedOther.id));
        await page.locator("#compareFirst").selectOption(String(chronicle.towns[2].id));
        assert.equal(await page.locator('#compareSecond option[value="'+chronicle.towns[2].id+'"]').evaluate(option=>option.disabled),true);
        await activate(page.locator("#toggleLedger"));await focus(page,"archiveScroll");
        await activate(page.locator("#toggleLedger"));await focus(page,"toggleLedger");
        if(width===1366)await page.keyboard.press("Escape");
        else await activate(page.locator("#closeArchive"));
        await closed(page);await focus(page,"openArchive");
        assert.deepEqual(await navigationState(),state);

        await activate(page.locator("#openArchive"));
        await page.locator("#period").selectOption("4");
        await page.keyboard.press("Escape");await closed(page);
        assert.equal(await page.locator("#historyRange").textContent(),"Ano 4 · dia 1 – Ano 4 · dia 360");
        assert.equal(await page.locator("#focusName").textContent(),aurora.name);
        assert.equal(await page.evaluate(key=>localStorage.getItem(key),STORE),before);
      });
      await context.close();
    }
    const comparisonFields=["start","born","hunger","age","out","end","low"];
    async function checkComparison(page,town,row,coverage){
      const card=page.locator("#comparison article").filter({has:page.getByRole("heading",{name:town.name,exact:true})});
      assert.deepEqual((await card.locator("dd").allTextContents()).slice(0,7),
        comparisonFields.map(key=>Number.isFinite(row?.[key])?row[key].toLocaleString("pt-BR"):"—"));
      assert.match(await card.locator("dd").last().textContent(),coverage);
    }
    await regression("R6 lacunas",async()=>{
      const current=await open({world:chronicle,width:390});
      try {
        const {page}=current,serrania=chronicle.towns.find(t=>t.name==="Serrania");
        await page.locator('#findings .town-row[data-town="'+aurora.id+'"]').tap();
        await page.locator("#openArchive").tap();
        await page.locator("#period").selectOption("1");
        await page.locator("#compareSecond").selectOption(String(serrania.id));
        await checkComparison(page,aurora,archive.get(chronicle,aurora.id,1),/360 dias observados · ano completo/);
        await checkComparison(page,serrania,null,/Ainda não fundado/);
      }finally{await current.context.close();}
      const legacy=JSON.parse(await fs.readFile(path.join(__dirname,"fixtures/prototype-v1.json"),"utf8"));
      const old=await open({world:legacy,width:390});
      try {
        const {page}=old,normalized=await saved(page);
        await page.locator("#openArchive").tap();
        await checkComparison(page,normalized.towns[0],archive.get(normalized,normalized.towns[0].id,3),/parcial/);
        await page.locator("#period").selectOption("1");
        for(const town of normalized.towns.slice(0,2))
          await checkComparison(page,town,null,/Sem observações/);
      }finally{await old.context.close();}
    });
    await regression("Valores declarados no resumo",async()=>{
      const world=clone(chronicle),serrania=world.towns.find(t=>t.name==="Serrania");
      const town=world.towns.find(t=>t.id===aurora.id);
      town.years[town.years.findIndex(row=>row.year===1)]={year:1,start:13,end:16};
      const current=await open({world,width:390});
      try {
        const {page}=current;
        await page.locator("#openArchive").tap();
        await page.locator("#period").selectOption("1");
        await page.locator("#compareFirst").selectOption(String(town.id));
        await page.locator("#compareSecond").selectOption(String(serrania.id));
        assert(await page.locator("#comparisonView").isVisible());
        assert.equal(await page.locator("#ledgerView").isVisible(),false);
        await checkComparison(page,serrania,null,/Ainda não fundado/);
        const cards=page.locator("#comparison article");
        assert(await cards.evaluateAll(([first,second])=>
          second.getBoundingClientRect().top>=first.getBoundingClientRect().bottom));
        assert(await page.locator("#archive, #comparison").evaluateAll(elements=>
          document.documentElement.scrollWidth<=innerWidth &&
          elements.every(el=>el.scrollWidth<=el.clientWidth)));
        await checkComparison(page,town,archive.get(world,town.id,1),
          /Cobertura desconhecida.*Início e Fim são valores declarados/);
      }finally{await current.context.close();}
    });
    if(regressions.length)throw new AggregateError(regressions,"Regressões de povoados");
    const yearOf=day=>Math.ceil(day/360);
    const dateOf=day=>"Ano "+yearOf(day)+" · dia "+((day-1)%360+1);
    const exact=chronicle.events.find(e=>e.type==="birth"&&archive.series(chronicle,e.townIds[0]).some(p=>p.day===e.day));
    const earlyNature=chronicle.events.find(e=>e.type==="nature"&&yearOf(e.day)===11&&e.day%90===1);
    assert(exact&&earlyNature);
    for(const width of [1366,390]) {
      const {context,page}=await open({world:chronicle,width});
      const activate=locator=>width===390?locator.tap():locator.click();
      const filter=(id,value)=>page.locator("#event"+id).selectOption(String(value));
      const rows=page.locator("#eventList .event"), note=page.locator("#eventHistory");
      const eventButton=e=>page.getByRole("button",{name:"Ver no gráfico: "+e.title+", "+dateOf(e.day),exact:true});
      const checkJump=async (e,title)=>{
        const year=yearOf(e.day);
        await focus(page,"eventHistory");
        assert.equal(await page.locator("#historyTitle").textContent(),title);
        assert.equal(await page.locator("#historyRange").textContent(),dateOf((year-1)*360+1)+" – "+dateOf(year*360));
        assert.equal(await page.locator("#mapDate").textContent(),dateOf(7200));
      };
      assert.equal(await page.locator("#eventCount").textContent(),"180 de 180 registros");
      assert.equal(await rows.count(),180);
      assert.deepEqual(await rows.locator("time").allTextContents(),chronicle.events.map(e=>dateOf(e.day)));
      const bounds=await page.locator("#eventBounds").textContent();
      assert(bounds.includes(dateOf(chronicle.events.at(-1).day))&&bounds.includes(dateOf(chronicle.events[0].day)));
      assert.match(await page.locator(".chronicle-footer").textContent(),/seletivamente/);
      const hiddenBefore=chronicle.events[45];
      assert.equal(await rows.nth(45).locator("strong").textContent(),hiddenBefore.title);
      await activate(rows.nth(45).locator("button"));
      await checkJump(hiddenBefore,"História demográfica");
      assert.match(await note.textContent(),/Observação mais próxima em Ano 16 · dia 5 \(amostra de 5 em 5 dias\)/);

      // Enter the filters with Tab, change a native select by keyboard and check focus.
      await page.locator("#openArchive").focus();
      await page.keyboard.press("Tab");await focus(page,"eventFrom");
      assert.equal(await page.locator("#eventFrom").evaluate(el=>getComputedStyle(el).outlineStyle),"solid");
      await page.keyboard.press("a");
      assert.equal(await page.locator("#eventFrom").inputValue(),"1");
      await filter("From",20);
      await page.keyboard.press("Tab");await focus(page,"eventTo");
      await filter("To",1);
      assert.equal(await page.locator("#eventFrom").inputValue(),"1");
      await filter("From",20);
      assert.equal(await page.locator("#eventTo").inputValue(),"20");
      await page.keyboard.press("Tab");await focus(page,"eventTown");
      await page.keyboard.press("Tab");await focus(page,"eventType");
      assert.deepEqual(await page.locator("#eventType option").allTextContents(),
        ["Todas","Mundo","Fundação","Natureza","Crescimento","Nascimento","Perda","Tensão","Troca"]);

      const pair=chronicle.events.find(e=>e.type==="trade"&&e.townIds.length===2);
      await filter("Type","trade");
      for(const id of pair.townIds){
        await filter("Town",id);
        const matching=chronicle.events.filter(e=>yearOf(e.day)===20&&e.type==="trade"&&e.townIds.includes(id));
        assert.equal(await rows.count(),matching.length);
        assert.equal(await page.locator("#eventCount").textContent(),matching.length+" de 180 registros");
        await activate(eventButton(pair));
        await checkJump(pair,"História de "+chronicle.towns.find(t=>t.id===id).name);
      }
      await filter("Type","nature");
      assert.equal(await rows.count(),0);
      assert.match(await page.locator("#eventList").textContent(),/Nenhum evento/);
      await page.locator("#clearEvents").focus();await page.keyboard.press("Enter");
      for(const id of ["From","To","Town","Type"])assert.equal(await page.locator("#event"+id).inputValue(),"");
      await activate(eventButton(pair));await checkJump(pair,"História demográfica");
      assert.equal(await page.locator("#allTowns").isHidden(),true);

      await eventButton(exact).focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      assert.equal(await eventButton(exact).evaluate(el=>getComputedStyle(el).outlineStyle),"solid");
      await page.keyboard.press("Enter");
      await checkJump(exact,"História de "+chronicle.towns.find(t=>t.id===exact.townIds[0]).name);
      assert.match(await note.textContent(),/Observação na data do evento/);
      assert((await page.locator("#readout").textContent()).startsWith(dateOf(exact.day)));
      await activate(eventButton(earlyNature));
      await checkJump(earlyNature,"História demográfica");
      assert.match(await note.textContent(),/Observação mais próxima em Ano 11 · dia 360 \(resumo anual\)/);
      await activate(page.locator("#toPresent"));
      assert.equal(await note.isHidden(),true);
      assert.equal(await page.locator("#toPresent").isDisabled(),true);
      assert((await page.locator("#readout").textContent()).startsWith(dateOf(7200)));

      const emptyTown=chronicle.towns.find(t=>!t.pop);
      await activate(page.locator('#findings [data-town="'+emptyTown.id+'"]'));
      await activate(page.getByRole("button",{name:"Abrir crônica do povoado"}));
      await focus(page,"eventTown");
      assert.equal(await page.locator("#eventTown").inputValue(),String(emptyTown.id));
      const local=chronicle.events.filter(e=>e.townIds?.includes(emptyTown.id));
      assert.equal(await rows.count(),local.length);
      const raw=await page.evaluate(key=>localStorage.getItem(key),STORE);
      assert.equal(raw,JSON.stringify(chronicle));
      const exported=page.waitForEvent("download");
      await activate(page.locator("#exportBtn"));
      assert.equal(JSON.stringify(JSON.parse(await fs.readFile(await (await exported).path(),"utf8"))),raw);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);

      // Day 7201 emits a season event. Keep the focused DOM node and viewport anchor.
      await activate(page.locator("#clearEvents"));
      await filter("Type","nature");
      const oldButton=rows.nth(10).locator("button");
      await oldButton.focus();
      const rowHandle=await oldButton.elementHandle();
      const position=el=>el.getBoundingClientRect().top-el.closest("#eventList").getBoundingClientRect().top;
      const offset=await rowHandle.evaluate(position);
      assert(await page.locator("#eventList").evaluate(el=>el.scrollTop)>0);
      await page.evaluate(()=>document.getElementById("playBtn").click());
      await page.waitForFunction(()=>document.querySelector("#eventList time").textContent==="Ano 21 · dia 1");
      await page.evaluate(()=>document.getElementById("playBtn").click());
      assert.equal(await page.locator("#eventType").inputValue(),"nature");
      assert(await rowHandle.evaluate(el=>el===document.activeElement));
      assert(Math.abs(await rowHandle.evaluate(position)-offset)<=1);
      await context.close();
      report.scenarios.push({width,chronicle:true,retained:180,keyboard:true,
        pointer:width===390?"touch":"mouse",combinedFilters:true,exact:true,nearest:true,
        annual:true,readOnly:true,liveFocusAndScroll:true});
    }

    const chronicleLegacy=JSON.parse(await fs.readFile(path.join(__dirname,"fixtures/prototype-v1.json"),"utf8"));
    const oldEvent={day:1,type:"loss",title:"Registro legado sem povoado",detail:"Anterior à coleta."};
    chronicleLegacy.events.unshift(oldEvent);
    chronicleLegacy.history=chronicleLegacy.history.filter(sample=>sample.day>=721);
    for(const width of [1366,390]){
      const {context,page}=await open({world:chronicleLegacy,width});
      await page.locator("#eventType").selectOption("loss");
      const oldButton=page.getByRole("button",{name:/Registro legado sem povoado/});
      assert.equal(await oldButton.count(),1);
      await page.locator("#eventTown").selectOption(String(chronicleLegacy.towns[0].id));
      assert.equal(await oldButton.count(),0);
      await page.locator("#eventTown").selectOption("");
      if(width===390)await oldButton.tap();
      else await oldButton.click();
      await focus(page,"eventHistory");
      assert.match(await page.locator("#eventHistory").textContent(),/Sem observações no ano do evento/);
      assert.equal(await page.locator("#cursor").isDisabled(),true);
      assert.equal(await page.locator("#historyRange").textContent(),"Ano 1 · dia 1 – Ano 1 · dia 360");
      assert.deepEqual(await saved(page),archive.record(sim.normalize(clone(chronicleLegacy))));
      await context.close();
      report.scenarios.push({width,chronicleLegacy:true,globalOnly:true,unavailable:true,readOnly:true});
    }
    // Full visible path plus the Etapa 06 acceptance, on both screen widths.
    for(const width of [1366,390]) {
      const {context,page}=await open({width});
      assert.equal(await page.locator("#worldName").textContent(),"Eden-01");
      assert.deepEqual(await saved(page),archive.record(sim.create()));
      await page.locator("#helpBtn").click();await page.keyboard.press("Escape");await focus(page,"helpBtn");
      await page.locator("#helpBtn").click();await page.locator("#doneHelp").click();await focus(page,"helpBtn");
      await page.locator("#newBtn").click();await page.locator("#seed").fill("Descartar");
      await page.keyboard.press("Escape");await focus(page,"newBtn");
      assert.deepEqual(await saved(page),archive.record(sim.create()));
      await page.locator("#newBtn").click();await page.locator("#seed").fill("  São João  ");
      await page.locator("#createWorld").click();await page.locator("#playBtn").click();
      const initial=archive.record(sim.create("São João"));assert.deepEqual(await saved(page),initial);
      await page.locator("#stepBtn").click();
      await page.locator("#yearBtn").click();await page.waitForFunction(()=>!document.getElementById("yearBtn").disabled);
      const expected=advance(clone(initial),361);
      assert.deepEqual(await saved(page),expected);
      assert.equal(await page.locator("#date").textContent(),"Ano 2 · dia 2");
      await page.locator("#openArchive").click();await focus(page,"period");
      // Native dialogs exclude background controls. Edge may visit browser
      // chrome (activeElement=body) before wrapping back into the dialog.
      await page.locator("#closeArchive").focus();await page.keyboard.press("Shift+Tab");
      if(await page.evaluate(()=>document.activeElement===document.body))await page.keyboard.press("Shift+Tab");
      assert.equal(await page.evaluate(()=>document.getElementById("archive").contains(document.activeElement)),true);
      await page.locator("#period").focus();
      assert.match(await page.locator("#archiveSummary").textContent(),/Ano 2 · em andamento/);
      await compare(page,expected,2);
      await page.keyboard.press("Tab");await focus(page,"compareFirst");
      await page.keyboard.press("Tab");await focus(page,"compareSecond");
      await page.keyboard.press("Tab");await focus(page,"toggleLedger");
      await page.keyboard.press("Enter");await focus(page,"archiveScroll");
      if(width===390) {
        assert(await page.locator("#archiveScroll").evaluate(el=>el.scrollWidth>el.clientWidth));
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(()=>document.getElementById("archiveScroll").scrollLeft>0);
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      assert.equal(await page.locator("#archive").evaluate(el=>el.scrollWidth>el.clientWidth),false,"only table scrolls horizontally");
      await page.locator("#period").selectOption("1");await compare(page,expected,1);
      assert.match(await page.locator("#ledger").textContent(),/360 dias observados · ano completo/);
      for(const town of expected.towns)assert.equal(archive.get(expected,town.id,1).end,archive.get(expected,town.id,2).start);
      await page.screenshot({path:path.join(evidence,"etapa07-arquivo-"+width+"px.png"),fullPage:true});
      await page.locator("#closeArchive").click();await closed(page);await focus(page,"openArchive");
      assert.equal(await page.locator("#runText").textContent(),"Pausado");
      await page.locator("#openArchive").click();assert.equal(await page.locator("#period").inputValue(),"1","reopens on the consulted year");
      await page.keyboard.press("Escape");await closed(page);await focus(page,"openArchive");
      await page.locator("#openArchive").click();
      await page.locator("#toggleLedger").click();
      const town=expected.towns[0],link=page.locator('#ledger [data-town="'+town.id+'"]');
      await link.focus();await page.keyboard.press("Enter");await closed(page);await focus(page,"focusName");
      assert.equal(await page.locator("#focusName").textContent(),town.name);
      await page.locator("#findings [data-person]").first().click();
      assert.equal(await page.locator("#inspectTitle").textContent(),"Habitante");
      await page.locator("#backBtn").click();await page.locator("#allTowns").click();
      assert.equal(await page.locator("#focusName").textContent(),"Povoados");
      // Export, close the page and reopen on the identical origin.
      const downloadEvent=page.waitForEvent("download");await page.locator("#exportBtn").click();
      const download=await downloadEvent;
      assert.match(download.suggestedFilename(),/^terrario-S-o-Jo-o-dia-362\.json$/);
      assert.deepEqual(JSON.parse(await fs.readFile(await download.path(),"utf8")),expected);
      assert.deepEqual(await saved(page),expected,"all archive navigation is read-only");
      await page.close();const reopened=await context.newPage();await reopened.goto(url);
      assert.deepEqual(await saved(reopened),expected,"no evolution while closed, idempotent collection");
      // Confirm that the archive restores prior running state when closed.
      await reopened.locator("#playBtn").click();await reopened.locator("#openArchive").click();
      assert.equal(await reopened.locator("#runText").textContent(),"Pausado");
      await reopened.locator("#closeArchive").click();await closed(reopened);
      await reopened.waitForFunction(()=>document.getElementById("runText").textContent==="Em evolução");
      await context.close();
      report.scenarios.push({width,seed:"São João",start:1,end:362,archiveBothYears:true,numbersExact:true,continuousBalance:true,
        keyboardFocus:true,tableScroll:width===390,noOverflow:true,readOnlyNavigation:true,nativeExport:true,closeReopen:true,clockRestored:true});
    }
    // Genuine old prototype, interrupted collection and previous unverified rows.
    const legacy=JSON.parse(await fs.readFile(path.join(__dirname,"fixtures/prototype-v1.json"),"utf8"));
    const partial=archive.record(sim.normalize(clone(legacy)));
    advance(partial,4);advance(partial,10,false);archive.record(partial);
    partial.towns[0].years.unshift({year:1,start:13,end:17,born:4});
    const {context:legacyContext,page:legacyPage}=await open({world:partial,width:390});
    await legacyPage.locator("#openArchive").click();await compare(legacyPage,partial,3);
    assert.match(await legacyPage.locator("#notes").textContent(),/lacunas de coleta/);
    assert.match(await legacyPage.locator("#notes").textContent(),/mortes anteriores no mundo têm causa desconhecida/);
    await legacyPage.locator("#period").selectOption("1");await compare(legacyPage,partial,1);
    await checkComparison(legacyPage,partial.towns[0],archive.get(partial,partial.towns[0].id,1),/Cobertura desconhecida/);
    assert.match(await legacyPage.locator("#ledger").textContent(),/Cobertura desconhecida · não verificado/);
    assert.match(await legacyPage.locator("#ledger").textContent(),/Sem observações neste ano/);
    await legacyPage.locator("#closeArchive").click();await closed(legacyPage);
    assert.deepEqual(await saved(legacyPage),partial);await legacyContext.close();
    const {context:oldContext,page:oldPage}=await open({world:legacy});
    const normalized=archive.record(sim.normalize(clone(legacy)));assert.deepEqual(await saved(oldPage),normalized);
    await oldPage.locator("#openArchive").click();await compare(oldPage,normalized,3);
    assert.match(await oldPage.locator("#ledger").textContent(),/1 dias observados · parcial/);
    await oldContext.close();report.scenarios.push({prototype:true,lateCoverage:true,gaps:true,unknownCauses:true,unverifiedRows:true,unavailableRows:true});
    // A world with no towns gives the real empty comparator state on first load.
    const empty=sim.create();empty.towns=[];empty.people=[];empty.relations=[];empty.events=[];empty.history=[];
    const {context:emptyContext,page:emptyPage}=await open({world:empty,width:390});
    await emptyPage.locator("#openArchive").click();await focus(emptyPage,"closeArchive");
    assert.equal(await emptyPage.locator("#period").isDisabled(),true);
    assert.match(await emptyPage.locator("#comparisonUnavailable").textContent(),/pelo menos dois povoados/);
    await emptyPage.locator("#toggleLedger").tap();
    assert.match(await emptyPage.locator("#ledger").textContent(),/Ainda não há registros anuais/);
    assert.equal(await emptyPage.locator("#ledger [data-town]").count(),0);
    await emptyPage.keyboard.press("Escape");await closed(emptyPage);await focus(emptyPage,"openArchive");
    await emptyPage.locator("#stepBtn").click();assert.equal((await saved(emptyPage)).day,2);
    await emptyContext.close();report.scenarios.push({noTowns:true,emptyArchive:true,disabledPeriod:true,emptyKeyboard:true});
    // Extinction and 20 years of actual collection, without rendering every day.
    const dying=sim.create();for(const p of dying.people){p.health=.01;p.hunger=100;}
    const extinct=advance(archive.record(dying),360);
    const long=advance(archive.record(sim.create()),7199);sim.normalize(clone(long));
    for(const width of [390,1366]) {
      const {page,context}=await open({world:long,width});
      const before=await saved(page);
      const start=page.locator("#stripStart"),end=page.locator("#stripEnd");
      await page.locator("#span").selectOption("0");
      await start.press("Home");
      await end.press("End");
      await page.locator("#fromYear").selectOption("3");
      await page.locator("#toYear").selectOption("5");
      assert.equal(await page.locator("#historyRange").textContent(),"Ano 3 · dia 1 – Ano 5 · dia 360");
      assert.match(await page.locator("#intervalTotals").textContent(),/nascimentos/);
      const input=page.locator("#dayInput");
      await input.fill("1081");
      await input.press("Enter");
      assert.match(await page.locator("#dayNotice").textContent(),/mais próxima/);
      await page.locator("#historyDetails summary").press("Enter");
      await page.locator("#seriesRows tr").first().waitFor();
      await page.locator("#findings [data-town]").first().press("Enter");
      assert.match(await page.locator("#findings").textContent(),/Alimentos em estoque desde/);
      await page.locator("#toPresent").press("Enter");
      assert.match(await page.locator("#historyRange").textContent(),/Ano 20 · dia 360$/);
      assert.deepEqual(await saved(page),before);
      const elapsed=await page.evaluate(()=>{
        const input=document.getElementById("dayInput");
        const start=performance.now();
        for(let i=0;i<10;i++){
          input.value=String(7190+i);
          document.getElementById("findDay").click();
        }
        return (performance.now()-start)/10;
      });
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      report.scenarios.push({width,history:true,saveBytes:Buffer.byteLength(JSON.stringify(before)),meanQueryMs:elapsed});
      await context.close();
    }
    for(const [label,w] of [["extincao",extinct],["20-anos",long]]) {
      const {context,page}=await open({world:w,width:390});
      await page.locator("#openArchive").click();const year=archive.years(w).at(-1);
      // The world can be past its last recorded year: the balance says so and offers it.
      if(year!==Math.floor((w.day-1)/360)+1) {
        assert.equal(await page.locator("#period").inputValue(),"2");
        assert.match(await page.locator("#archiveSummary").textContent(),/Não há registros para o ano 2/);
        await page.locator("#period").selectOption(String(year));
      }
      await compare(page,w,year);
      if(label==="extincao") {
        assert.equal(year,1);assert.match(await page.locator("#ledger").textContent(),/Atualmente desabitado/);
        assert.match(await page.locator("#notes").textContent(),/Ficou sem habitantes no dia 2 do ano 1/);
      } else {
        assert.equal(year,20);
        await page.locator("#period").selectOption("1");await compare(page,w,1);
        assert.match(await page.locator("#ledger").textContent(),/Ainda não fundado neste ano/);
        await page.locator("#period").selectOption("20");
      }
      await page.locator("#toggleLedger").click();
      await page.locator("#ledger [data-town]").first().click();await closed(page);await focus(page,"focusName");
      if(label==="extincao")assert.match(await page.locator("#findings").textContent(),/Povoado desabitado/);
      assert.deepEqual(await saved(page),w);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await page.screenshot({path:path.join(evidence,"etapa07-"+label+".png"),fullPage:true});
      await context.close();report.scenarios.push({fixture:label,day:w.day,population:w.people.length,latestYear:year,archiveExact:true,noOverflow:true});
    }
    for(const [mode,raw,message] of [[null,"{invalid",/Falha ao restaurar/],["blocked",null,/Não foi possível salvar/],["quota",null,/Não foi possível salvar/]]) {
      const {context,page}=await open({mode,raw,width:390});
      assert.equal(await page.locator("#worldName").textContent(),"Eden-01");
      assert.match(await page.locator("#saveStatus").textContent(),message);
      await page.locator("#stepBtn").click();await page.locator("#openArchive").click();
      await compare(page,advance(archive.record(sim.create()),1),1);
      await page.locator("#closeArchive").click();await closed(page);
      const event=page.waitForEvent("download");await page.locator("#exportBtn").click();
      const download=await event;assert.equal(JSON.parse(await fs.readFile(await download.path(),"utf8")).day,2);
      await context.close();report.scenarios.push({failure:mode||"invalid-json",usable:true,archive:true,export:true});
    }
    // Real file:// origin in Edge supports localStorage; use a fresh context.
    const {context:fileContext,page:filePage}=await open({file:true});
    assert.deepEqual(await saved(filePage),archive.record(sim.create()));
    await filePage.locator("#stepBtn").click();const fileWorld=advance(archive.record(sim.create()),1);
    await filePage.close();const fileReopened=await fileContext.newPage();
    await fileReopened.goto(pathToFileURL(path.join(dist,"index.html")).href);
    assert.deepEqual(await saved(fileReopened),fileWorld);
    await fileReopened.locator("#openArchive").click();await compare(fileReopened,fileWorld,1);
    await fileContext.close();report.scenarios.push({protocol:"file:",storage:true,closeReopen:true,archive:true,resourcesLocal:true});
    assert.deepEqual(report.errors,[]);assert.deepEqual(report.requests,[]);
    await fs.writeFile(path.join(evidence,"etapa07-browser.json"),JSON.stringify(report,null,2)+"\n");
    console.log(JSON.stringify(report,null,2));
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
