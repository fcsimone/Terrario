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
      await page.keyboard.press("Tab");await focus(page,"archiveScroll");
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
      const town=expected.towns[0],link=page.locator('#ledger [data-town="'+town.id+'"]');
      await link.focus();await page.keyboard.press("Enter");await closed(page);await focus(page,"focusName");
      assert.equal(await page.locator("#focusName").textContent(),town.name);
      assert.equal(await page.locator("#inspectBody .detail-title strong").textContent(),town.name);
      await page.locator("#inspectBody [data-person]").first().click();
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
    assert.match(await emptyPage.locator("#ledger").textContent(),/Ainda não há registros anuais/);
    assert.equal(await emptyPage.locator("#ledger [data-town]").count(),0);
    await emptyPage.keyboard.press("Escape");await closed(emptyPage);await focus(emptyPage,"openArchive");
    await emptyPage.locator("#stepBtn").click();assert.equal((await saved(emptyPage)).day,2);
    await emptyContext.close();report.scenarios.push({noTowns:true,emptyArchive:true,disabledPeriod:true,emptyKeyboard:true});
    // Extinction and 20 years of actual collection, without rendering every day.
    const dying=sim.create();for(const p of dying.people){p.health=.01;p.hunger=100;}
    const extinct=advance(archive.record(dying),360);
    const long=advance(archive.record(sim.create()),7199);sim.normalize(clone(long));
    for(const [label,w] of [["extincao",extinct],["20-anos",long]]) {
      const {context,page}=await open({world:w,width:390});
      await page.locator("#openArchive").click();const year=archive.years(w).at(-1);
      // The world can be past its last recorded year: the balance says so and offers it.
      if(year!==Math.floor((w.day-1)/360)+1) {
        assert.equal(await page.locator("#period").inputValue(),"");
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
