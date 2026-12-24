(function(root){
"use strict";
const W=76,H=49, SEASONS=["Primavera","Verão","Outono","Inverno"], CULTURES=["Aurora","Várzea","Bosque","Serrania","Maré","Nascente","Vale","Bruma","Cedro","Horizonte","Estrela","Ponte","Campos","Lagoa","Olival","Pedra"];
const COLORS=["#e7a454","#76c8b1","#c18cd2","#d6ca74","#78a8db","#e17f83","#9ac56b","#d8a1b1","#b5a08b","#72ceeb","#c2b5ec","#f5c789"];
const FIRST=["Iara","Nilo","Lia","Téo","Cora","Maia","Davi","Ada","Noé","Luna","Ivo","Mira","Sol","Ravi","Lina","Elo","Gael","Amara","Íris","Nara","Caio","Isis","Sora","Ari","Bela","Ena","Oto","Alba","Juno","Tainá"];
const LAST=["da Névoa","do Lago","dos Pinhos","da Serra","do Rio","da Colina","das Pedras","do Vale","da Ilha","do Vento"];
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)), dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
function hash(s){let h=2166136261;for(const c of String(s))h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;}
function rng(world){world.rng=(world.rng+0x6D2B79F5)>>>0;let t=world.rng;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;}
const rand=(w,a,b)=>a+rng(w)*(b-a);
const pick=(w,a)=>a[Math.floor(rng(w)*a.length)];
function noise(seed,x,y,scale){let xx=x/scale, yy=y/scale,ix=Math.floor(xx),iy=Math.floor(yy),fx=xx-ix,fy=yy-iy;fx=fx*fx*(3-2*fx);fy=fy*fy*(3-2*fy);function v(a,b){let h=Math.imul(a+133,374761393)+Math.imul(b+97,668265263)+seed;h=Math.imul(h^(h>>>13),1274126177);return ((h^(h>>>16))>>>0)/4294967295;}return (v(ix,iy)*(1-fx)+v(ix+1,iy)*fx)*(1-fy)+(v(ix,iy+1)*(1-fx)+v(ix+1,iy+1)*fx)*fy;}
function terrain(seed){
 const tiles=[], sid=hash(seed);
 for(let y=0;y<H;y++)for(let x=0;x<W;x++){
  const u=(x-W*.5)/(W*.5),v=(y-H*.5)/(H*.5);
  const edge=Math.pow(Math.abs(u),2.7)*.48+Math.pow(Math.abs(v),2.6)*.62;
  const e=.53+ (noise(sid,x,y,20)-.5)*.52+(noise(sid+19,x,y,7)-.5)*.25+(noise(sid+37,x,y,2.6)-.5)*.09-edge;
  const m=noise(sid+313,x,y,9)*.68+noise(sid+77,x,y,3)*.32;
  let biome=e<.10?"deep":e<.19?"water":e<.235?"sand":e>.68?"rock":e>.58?"highland":m>.53?"forest":"grass";
  const land=!["deep","water","rock"].includes(biome);
  const fertility=land?clamp((1-Math.abs(e-.42)*1.9)*(.54+m*.48),.18,1):0;
  tiles.push({x,y,e,m,biome,food:land?fertility*rand({rng:hash(seed+":"+x+":"+y)},5,12):0,fertility,wood:biome==="forest"?7+ m*9:biome==="grass"?1.2:0,land});
 }
 return tiles;
}
function tile(w,x,y){return w.tiles[Math.round(y)*W+Math.round(x)];}
function log(w,type,title,detail,townIds){const event={day:w.day,type,title,detail};if(townIds)event.townIds=[...new Set(townIds)];w.events.unshift(event);if(w.events.length>180)w.events.length=180;}
function candidate(w,x,y,r=8,avoid=[]){
 let best=null,bestScore=-Infinity;
 for(const t of w.tiles){if(!t.land||t.biome==="sand"||t.biome==="highland"||Math.hypot(t.x-x,t.y-y)>r||avoid.some(s=>dist(t,s)<9))continue;
 const score=t.fertility*3+noise(hash(w.seed)+27,t.x,t.y,3)*.8+(t.biome==="grass"?.6:0)-Math.hypot(t.x-x,t.y-y)*.035;
 if(score>bestScore){bestScore=score;best=t;}
 }return best;
}
function addTown(w,t,name,pop=12,origin=null){
 const id=w.nextTown++,s={id,name:name||CULTURES[(id-1)%CULTURES.length]+(id>CULTURES.length?" "+Math.ceil(id/CULTURES.length):""),x:t.x,y:t.y,color:COLORS[(id-1)%COLORS.length],food:pop*8,wood:pop*2,houses:Math.max(5,Math.ceil(pop/3)),founded:w.day,origin,pop:0,trade:0,initialPop:pop,births:0,deaths:0,deathCauses:causes(),departures:0,departuresStartDay:w.day};
 w.towns.push(s);return s;
}
function addPerson(w,s,age,parent=null){
 let t=tile(w,s.x,s.y),a={id:w.nextPerson++,name:pick(w,FIRST)+" "+pick(w,LAST),town:s.id,x:t.x,y:t.y,fromX:t.x,fromY:t.y,age:age??Math.floor(rand(w,15*360,56*360)),health:100,hunger:0,curiosity:parent?clamp(parent.curiosity+rand(w,-.2,.2),.02,1):rng(w),solidarity:parent?clamp(parent.solidarity+rand(w,-.2,.2),.02,1):rng(w),skill:rng(w),task:"Descansando",born:w.day,parents:parent?[parent.id]:[],children:0};
 w.people.push(a);s.pop++;return a;
}
// Caches are derived from geography only. A JSON round trip reconstructs them
// without consuming random numbers or affecting future outcomes.
const terrainCache=new WeakMap(), ranges=new WeakMap();
function landTiles(w){
 if(!terrainCache.has(w))terrainCache.set(w,w.tiles.filter(t=>t.land));
 return terrainCache.get(w);
}
function nearby(w,s,rad){
 if(!ranges.has(s))ranges.set(s,[]);
 const cache=ranges.get(s);
 if(!cache[rad]){
  const cells=[];
  for(let y=Math.max(0,s.y-rad);y<=Math.min(H-1,s.y+rad);y++){
   for(let x=Math.max(0,s.x-rad);x<=Math.min(W-1,s.x+rad);x++){
    const t=tile(w,x,y),distance=dist(t,s);
    if(t.land&&distance<=rad+1)cells.push({t,cost:distance*.18});
   }
  }
  cache[rad]=cells;
 }
 return cache[rad];
}
function causes(unknown=0){return {hunger:0,age:0,unknown};}
// Load boundary for both v1 formats. Validate simulation data rather than
// replacing it with a newly generated geography or random state.
function normalize(w){
 const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
 const count=v=>Number.isSafeInteger(v)&&v>=0;
 const finite=v=>Number.isFinite(v);
 const stock=v=>finite(v)&&v>=0;
 const requireState=(ok,field)=>{if(!ok)throw new Error("Estado v1 inválido: "+field);};
 requireState(object(w)&&w.version===1,"version");
 requireState(typeof w.seed==="string"&&w.seed.trim().length>0,"seed");
 requireState(count(w.day)&&w.day>=1&&count(w.rng)&&w.rng<=0xffffffff,"day/rng");
 requireState(Array.isArray(w.tiles)&&w.tiles.length===W*H,"tiles");
 const biomes=["deep","water","sand","grass","forest","highland","rock"];
 w.tiles.forEach((t,i)=>requireState(object(t)&&t.x===i%W&&t.y===Math.floor(i/W)&&
  biomes.includes(t.biome)&&t.land===!["deep","water","rock"].includes(t.biome)&&
  [t.e,t.m,t.fertility].every(finite)&&stock(t.food)&&stock(t.wood),"tile "+i));
 for(const key of ["towns","people","events","history","relations"])requireState(Array.isArray(w[key]),key);
 for(const key of ["births","deaths","migrations","weatherUntil"])requireState(count(w[key]),key);
 requireState(["Temperado","Seca","Chuvas","Frio intenso"].includes(w.weather),"weather");
 const onLand=p=>count(p.x)&&count(p.y)&&p.x<W&&p.y<H&&tile(w,p.x,p.y).land;
 const towns=new Map();
 for(const s of w.towns){
  requireState(object(s)&&count(s.id)&&s.id>0&&!towns.has(s.id)&&onLand(s),"town");
  requireState(typeof s.name==="string"&&typeof s.color==="string"&&stock(s.food)&&stock(s.wood)&&
   count(s.pop)&&count(s.houses)&&count(s.trade)&&count(s.founded)&&s.founded>=1&&s.founded<=w.day&&
   (s.build===undefined||stock(s.build)),"town "+s.id);
  towns.set(s.id,0);
 }
 for(const s of w.towns)requireState(s.origin===null||towns.has(s.origin),"origin");
 const people=new Set();
 for(const a of w.people){
  requireState(object(a)&&count(a.id)&&a.id>0&&!people.has(a.id)&&towns.has(a.town)&&onLand(a),"person");
  requireState(typeof a.name==="string"&&typeof a.task==="string"&&count(a.age)&&
   finite(a.health)&&a.health>0&&a.health<=100&&finite(a.hunger)&&a.hunger>=0&&a.hunger<=100&&
   [a.skill,a.curiosity,a.solidarity].every(n=>finite(n)&&n>=0&&n<=1)&&
   finite(a.fromX)&&finite(a.fromY)&&count(a.children)&&Array.isArray(a.parents),"person "+a.id);
  people.add(a.id);towns.set(a.town,towns.get(a.town)+1);
 }
 for(const s of w.towns)requireState(s.pop===towns.get(s.id),"population "+s.id);
 requireState(count(w.nextTown)&&w.nextTown>Math.max(0,...towns.keys())&&
  count(w.nextPerson)&&w.nextPerson>Math.max(0,...people),"identifiers");
 requireState(w.events.every(e=>object(e)&&count(e.day)&&e.day>=1&&e.day<=w.day&&
  [e.type,e.title,e.detail].every(v=>typeof v==="string")),"events");
 requireState(w.history.every(h=>object(h)&&count(h.day)&&h.day>=1&&h.day<=w.day&&count(h.pop)&&stock(h.food)&&count(h.towns)),"history");
 requireState(w.relations.every(r=>object(r)&&towns.has(r.a)&&towns.has(r.b)&&r.a!==r.b&&finite(r.score)&&
  r.score>=-100&&r.score<=100&&count(r.last)),"relations");
 function normalizeCauses(owner){
  owner.deathCauses??={};
  const c=owner.deathCauses;
  requireState(object(c),"deathCauses");
  c.hunger??=0;c.age??=0;c.unknown??=owner.deaths-c.hunger-c.age;
  requireState([c.hunger,c.age,c.unknown].every(count)&&c.hunger+c.age+c.unknown===owner.deaths,"deathCauses total");
 }
 normalizeCauses(w);
 for(const s of w.towns){
  // The prototype has no local lifetime counters. Their zero starts HERE;
  // earlier deaths cannot be attributed to a town or assigned a known cause.
  if(s.births==null||s.deaths==null)s.counterStartDay??=w.day;
  s.initialPop??=s.pop;s.births??=0;s.deaths??=0;
  // Departures are counted directly from now on, never reconstructed from a
  // population residual in an old save with unknown deaths or missing history.
  if(s.departures==null){s.departures=0;s.departuresStartDay??=w.day;}
  requireState(count(s.departures)&&count(s.departuresStartDay)&&s.departuresStartDay>=1&&s.departuresStartDay<=w.day,"town departures");
  requireState([s.initialPop,s.births,s.deaths].every(count)&&
   (s.counterStartDay===undefined||(count(s.counterStartDay)&&s.counterStartDay>=1&&s.counterStartDay<=w.day)),"town counters");
  normalizeCauses(s);
 }
 return w;
}
function create(seed="Eden-01"){
 const w={version:1,seed:String(seed),rng:hash(seed),day:1,tiles:terrain(seed),towns:[],people:[],events:[],history:[],nextTown:1,nextPerson:1,births:0,deaths:0,deathCauses:causes(),migrations:0,weather:"Temperado",weatherUntil:0,relations:[],lastStats:0};
 const positions=[[W*.31,H*.42],[W*.65,H*.34],[W*.60,H*.67]];
 for(let i=0;i<positions.length;i++){
 const [x,y]=positions[i],t=candidate(w,x,y,15,w.towns);
 if(!t)continue;let s=addTown(w,t,CULTURES[i],13+i*3);
 for(let j=0;j<13+i*3;j++)addPerson(w,s,j<3?Math.floor(rand(w,2*360,13*360)):undefined);
 log(w,"foundation",s.name+" foi fundado","Um grupo de "+s.pop+" habitantes se estabeleceu nesta região.",[s.id]);
 }
 log(w,"world","O mundo desperta","Três comunidades começam a construir suas histórias.");
 sample(w);return w;
}
function season(w){return SEASONS[Math.floor(((w.day-1)%360)/90)];}
function relation(w,a,b){let x=Math.min(a,b),y=Math.max(a,b);let r=w.relations.find(t=>t.a===x&&t.b===y);if(!r){r={a:x,b:y,score:0,last:0};w.relations.push(r);}return r;}
function sample(w){
 const byTown=w.towns.map(s=>({
  id:s.id,pop:s.pop,food:Math.floor(s.food),births:s.births,
  deaths:s.deaths,deathCauses:{...s.deathCauses}
 }));
 w.history.push({day:w.day,pop:w.people.length,
  food:Math.floor(w.towns.reduce((n,s)=>n+(s.pop?s.food:0),0)),
  towns:w.towns.filter(s=>s.pop).length,births:w.births,deaths:w.deaths,
  deathCauses:{...w.deathCauses},byTown});
 if(w.history.length>600)w.history.shift();
}
function population(w){for(const s of w.towns)s.pop=0;for(const a of w.people){let s=w.towns.find(t=>t.id===a.town);if(s)s.pop++;}}
// Optional experiment inputs. The observer receives only scalar measurements.
function step(w,{weatherByDay,observe,experiment}={}){
 const priority=experiment?.priority?new Set():null;
 if(!w.deathCauses||w.towns.some(s=>!s.deathCauses||s.births==null||s.deaths==null||s.initialPop==null||s.departures==null))normalize(w);
 w.day++;let sName=season(w),growth=sName==="Primavera"?1.25:sName==="Verão"?1.03:sName==="Outono"?.88:.46;
 const previousWeather=w.weather,weatherDue=w.day>w.weatherUntil;
 if(weatherDue){
  const r=rng(w);
  w.weather=r<.10?"Seca":r<.25?"Chuvas":r<.32?"Frio intenso":"Temperado";
  w.weatherUntil=w.day+Math.floor(rand(w,12,36));
 }
 // Keep the standard weather draws and renewal schedule even when overriding the result.
 if(weatherByDay)w.weather=weatherByDay[w.day-1];
 if((weatherByDay?w.weather!==previousWeather:weatherDue)&&w.weather!=="Temperado")
  log(w,"nature",w.weather==="Seca"?"Um período de seca começou":w.weather==="Chuvas"?"Chuvas renovam a terra":"Uma onda de frio chegou",w.weather==="Seca"?"A regeneração de alimentos diminuiu.":w.weather==="Chuvas"?"As plantas crescem mais rapidamente.":"A produtividade dos coletores será menor.");
 const climate=w.weather==="Seca"?.33:w.weather==="Chuvas"?1.45:w.weather==="Frio intenso"?.55:1;
 for(const t of landTiles(w)){t.food=Math.min(t.fertility*14,t.food+t.fertility*.42*growth*climate);t.wood=Math.min(t.biome==="forest"?16:t.biome==="grass"?2.4:1.1,t.wood+(t.biome==="forest"?.13:.015)*growth);}
 let dead=[], newborns=[];
 // Set aside a common daily ration before collection. The order of residents
 // should never determine who has access to the day's supplies.
 const rationRate=new Map();
 for(const s of w.towns){
  if(!s.pop)continue;
  const cappedFood=Math.min(s.food,s.pop*45);
  observe?.(s.id,"foodDiscarded",s.food-cappedFood);
  s.food=cappedFood;
  rationRate.set(s.id,Math.min(1,s.food/s.pop));
  if(experiment?.priority?.(s))priority.add(s.id);
 }
 let townMap=new Map(w.towns.map(s=>[s.id,s]));
 for(const a of w.people){
 const s=townMap.get(a.town);if(!s)continue;
 a.age++;a.fromX=a.x;a.fromY=a.y;
 let foodNeed=a.age<13*360?.65:1;
 let ration=Math.min(s.food,foodNeed*rationRate.get(s.id));
 observe?.(s.id,"rationNeeded",foodNeed);
 observe?.(s.id,"foodConsumed",ration);
 s.food-=ration;a.hunger=clamp(a.hunger+(9-12*(ration/foodNeed)),0,100);
 if(a.hunger>50)a.health=clamp(a.health-1.7-(a.hunger-50)*.06,0,100);else a.health=clamp(a.health+.8,0,100);
 if(a.age>75*360)a.health-=.04+(a.age/360-75)*.018;
 if(a.health<=0|| (a.age>61*360&&rng(w)<.0002*(a.age/360-60))){
  const cause=a.health<=0&&a.hunger>50?"hunger":"age";
  s.deaths++;s.deathCauses[cause]++;w.deathCauses[cause]++;
  observe?.(s.id,"task","Óbito antes da tarefa");
  dead.push({id:a.id,town:s.id,cause});continue;
 }
 if(a.age<9*360){a.task="Crescendo";observe?.(s.id,"task",a.task);a.x=s.x;a.y=s.y;continue;}
 let target=null, score=-Infinity;
 const shortage=s.food/(Math.max(1,s.pop)); let gather=priority?.has(s.id)||shortage<16||(shortage<36&&rng(w)<.59);
 let building=!gather&&s.houses*4<s.pop+4&&s.wood>6;
 if(building){a.task="Construindo";const woodUsed=.35+a.skill*.2;s.wood-=woodUsed;observe?.(s.id,"woodConsumed",woodUsed);s.build=(s.build||0)+.13+a.skill*.13;if(s.build>=5){s.houses++;observe?.(s.id,"housesCompleted",1);s.build-=5;if(s.houses%5===0)log(w,"growth",s.name+" está crescendo","Novas moradias aumentaram a capacidade do povoado.",[s.id]);}a.x=s.x;a.y=s.y;}
 else {
 let explore=!gather&&rng(w)<a.curiosity*.20;
 if(!gather&&!explore&&experiment?.rest?.(s)){
  a.task="Descansando";a.x=s.x;a.y=s.y;
 }else{
 let rad=4+Math.min(6,Math.floor(s.pop/10));
 if(explore)rad+=4;
 const cells=nearby(w,s,rad);
 for(let k=0;k<9;k++){
  const {t,cost}=pick(w,cells);
  const sc=(explore?t.fertility*2+rng(w):gather?t.food:t.wood)-cost;
  if(sc>score){score=sc;target=t;}
 }
 if(target){a.x=target.x;a.y=target.y;if(explore){a.task="Explorando";}else if(gather){a.task="Coletando";let n=Math.min(target.food,(1.5+a.skill*1.4)*climate*(a.hunger>60?.45:1));target.food-=n;s.food+=n;observe?.(s.id,"foodProduced",n);}else{a.task="Extraindo madeira";let n=Math.min(target.wood,1.1+a.skill);target.wood-=n;s.wood+=n;observe?.(s.id,"woodProduced",n);}}
 else{a.task="Descansando";a.x=s.x;a.y=s.y;}
 }
 }
 observe?.(s.id,"task",a.task);
 if(a.age>18*360&&a.age<43*360&&a.health>85&&shortage>3.6&&s.houses*4>s.pop&&rng(w)<.00034*(.6+a.solidarity)&&w.people.length+newborns.length<1500)newborns.push({s,parent:a});
 }
 if(dead.length){
  const ids=new Set(dead.map(a=>a.id));
  w.people=w.people.filter(a=>!ids.has(a.id));
  w.deaths+=dead.length;
  const groups={};
  for(const a of dead)(groups[a.town]??=causes())[a.cause]++;
  for(const [id,{age,hunger}] of Object.entries(groups)){
   const s=townMap.get(+id),n=age+hunger;
   if(n>=2||rng(w)<.3){
    const reason=hunger&&age?hunger+" por fome e "+age+" por idade avançada.":hunger?"A escassez de alimentos provocou a perda.":"A causa foi a idade avançada.";
    log(w,"loss",s.name+" perdeu "+n+(n===1?" habitante":" habitantes"),reason,[s.id]);
   }
  }
 }
 for(const {s,parent} of newborns){const a=addPerson(w,s,0,parent);parent.children++;w.births++;s.births++;if(w.births%5===1)log(w,"birth",a.name+" nasceu",s.name+" recebe uma nova geração.",[s.id]);}
 population(w);
 if(w.day%8===0){
 for(let i=0;i<w.towns.length;i++)for(let j=i+1;j<w.towns.length;j++){let a=w.towns[i],b=w.towns[j];if(!a.pop||!b.pop||dist(a,b)>30)continue;let r=relation(w,a.id,b.id),aa=a.food/a.pop,bb=b.food/b.pop,from=aa>bb?a:b,to=aa>bb?b:a;
 if(Math.abs(aa-bb)>3&&from.food/from.pop>7&&to.wood/to.pop>1.2&&rng(w)<.7){let n=Math.min((from.food-from.pop*6)*.2,to.pop*1.4,24),wood=Math.min(to.wood*.12,n*.33);from.food-=n;to.food+=n;to.wood-=wood;from.wood+=wood;r.score=clamp(r.score+6,-100,100);r.last=w.day;from.trade++;to.trade++;
  observe?.(from.id,"foodTradeOut",n);observe?.(to.id,"foodTradeIn",n);
  observe?.(to.id,"woodTradeOut",wood);observe?.(from.id,"woodTradeIn",wood);if(r.score===6||r.score%24===0)log(w,"trade",a.name+" e "+b.name+" trocam recursos","Alimentos e madeira circulam entre comunidades.",[a.id,b.id]);}
 else if(aa<2&&bb<2){r.score=clamp(r.score-4,-100,100);if(r.score<=-20&&r.score>-24)log(w,"tension","Escassez aproxima uma crise",a.name+" e "+b.name+" enfrentam tensão por recursos.",[a.id,b.id]);}
 }
 }
 if(w.day%17===0&&w.towns.length<12){
 for(const s of [...w.towns]){if(s.pop<24||w.towns.length>=12)continue;let adults=w.people.filter(a=>a.town===s.id&&a.age>16*360&&a.curiosity>.55);
 if(adults.length<5)continue;
 if((s.pop>s.houses*3.4||s.food/s.pop<4.3||rng(w)<.21)&&rng(w)<.55){let angle=rand(w,0,Math.PI*2),r=rand(w,10,18);let t=candidate(w,s.x+Math.cos(angle)*r,s.y+Math.sin(angle)*r,9,w.towns);
 if(t){let n=Math.min(adults.length,Math.max(6,Math.floor(s.pop*.18))),newTown=addTown(w,t,null,n,s.id);newTown.food=Math.min(s.food*.26,n*6);s.food-=newTown.food;newTown.wood=Math.min(s.wood*.25,n*2);s.wood-=newTown.wood;
 observe?.(s.id,"foundation",n,newTown.id);
 observe?.(s.id,"foodFoundationOut",newTown.food);observe?.(newTown.id,"foodFoundationIn",newTown.food);
 observe?.(s.id,"woodFoundationOut",newTown.wood);observe?.(newTown.id,"woodFoundationIn",newTown.wood);
 for(const a of adults.slice(0,n)){a.town=newTown.id;a.x=t.x;a.y=t.y;a.fromX=t.x;a.fromY=t.y;a.task="Migrando";}w.migrations+=n;s.departures+=n;population(w);relation(w,s.id,newTown.id).score=30;log(w,"foundation",newTown.name+" nasceu de "+s.name,n+" habitantes partiram para fundar uma nova comunidade.",[s.id,newTown.id]);}}
 }
 }
 if(w.day%23===0){for(const s of w.towns){if(s.pop<1&&!s.abandoned){s.abandoned=true;log(w,"loss",s.name+" foi abandonado","O último habitante não está mais no povoado.",[s.id]);}else if(s.pop>2&&s.food/s.pop<1.2)log(w,"tension","Alimentos escasseiam em "+s.name,"As reservas são insuficientes para a população atual.",[s.id]);}}
 if(w.day%90===1&&w.day>1)log(w,"nature",season(w)+" começa","A paisagem e a disponibilidade de recursos se transformam.");
 if(w.day%5===0||(!w.people.length&&dead.length))sample(w);
 return w;
}
function stats(w){let totalFood=w.towns.reduce((a,s)=>a+(s.pop?s.food:0),0),totalWood=w.towns.reduce((a,s)=>a+(s.pop?s.wood:0),0);return {pop:w.people.length,towns:w.towns.filter(s=>s.pop>0).length,food:Math.floor(totalFood),wood:Math.floor(totalWood),health:w.people.length?Math.round(w.people.reduce((n,a)=>n+a.health,0)/w.people.length):0,births:w.births,deaths:w.deaths,year:Math.floor((w.day-1)/360)+1,dayOfYear:(w.day-1)%360+1,season:season(w)};}
function townInfo(w,s){let a=w.people.filter(p=>p.town===s.id);return {people:a,meanAge:a.length?Math.round(a.reduce((n,p)=>n+p.age/360,0)/a.length):0,health:a.length?Math.round(a.reduce((n,p)=>n+p.health,0)/a.length):0,solidarity:a.length?Math.round(a.reduce((n,p)=>n+p.solidarity,0)/a.length*100):0,curiosity:a.length?Math.round(a.reduce((n,p)=>n+p.curiosity,0)/a.length*100):0};}
const api={W,H,create,normalize,step,stats,season,townInfo,hash,noise,tile,dist,clamp};
if(typeof module!=="undefined")module.exports=api;else root.Terrarium=api;
})(typeof globalThis!=="undefined"?globalThis:this);
