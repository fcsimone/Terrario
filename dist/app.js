(function(root) {
"use strict";
const T=typeof module!=="undefined"?require("./sim.js"):root.Terrarium;
const A=typeof module!=="undefined"?require("./archive.js"):Archive;
const yearOfDay=day=>Math.floor((day-1)/360)+1;
function eventTowns(event){
 return !["world","nature"].includes(event.type)&&Array.isArray(event.townIds)?event.townIds:[];
}
function filterEvents(events,{first=1,last=Infinity,town=null,type=""}){
 return events.filter(event=>{
  const year=yearOfDay(event.day);
  return year>=first&&year<=last&&(!type||event.type===type)&&
   (town===null||eventTowns(event).includes(town));
 }).sort((a,b)=>b.day-a.day);
}
function eventTownFor(event,filteredTown){
 const towns=[...new Set(eventTowns(event))];
 return towns.includes(filteredTown)?filteredTown:towns.length===1?towns[0]:null;
}
function nearestPoint(points,day){
 return points.reduce((best,point,index)=>{
  if(best<0)return index;
  const gap=Math.abs(point.day-day),bestGap=Math.abs(points[best].day-day);
  return gap<bestGap||(gap===bestGap&&point.day<points[best].day)?index:best;
 },-1);
}
const STORE="terrario.world.v1";
const Persistence={
 STORE,
 // Resolving storage inside the try also handles a blocked localStorage getter.
 // No archive reads or daily steps may precede this normalized load boundary.
 load(getStorage=()=>root.localStorage){
  let raw;
  try{raw=getStorage().getItem(STORE);}catch{return {world:T.create(),status:"unavailable"};}
  if(raw===null)return {world:T.create(),status:"new"};
  try{return {world:T.normalize(JSON.parse(raw)),status:"restored"};}
  catch{return {world:T.create(),status:"invalid"};}
 },
 save(world,getStorage=()=>root.localStorage){
  try{getStorage().setItem(STORE,JSON.stringify(world));return true;}catch{return false;}
 },
 exportData(world){return {json:JSON.stringify(world,null,2),filename:"terrario-"+world.seed.replace(/[^A-Za-z0-9_-]/g,"-")+"-dia-"+world.day+".json"};}
};
if(typeof module!=="undefined")module.exports={...Persistence,filterEvents,eventTownFor,nearestPoint};
if(typeof document==="undefined")return;
const W=T.W,H=T.H,$=id=>document.getElementById(id),D=document;
const fmt=n=>Math.round(n).toLocaleString("pt-BR"),esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const loaded=Persistence.load();
let world=loaded.world;
A.record(world);
let running=true,speed=1,layer="terrain",selectedTown=null,selectedPerson=null,zoom=1,pan={x:0,y:0},pointer=null,drag=null,lastInspector="",lastFrame=performance.now(),lastDraw=0,accum=0,lastTick=performance.now();
let yearAdvance=null,lastInquiry="";
// One period for every analysis view. from/to=null follows the present with
// `span` days (0 = everything); otherwise the limits are fixed. cursor=null
// reads the last point of the interval.
let period={span:1800,from:null,to:null,cursor:null,eventDay:null},chartPoints=[],chartScale=null,scrubbing=false,shownYear=null,yearOptions=0;
const canvas=$("map"),ctx=canvas.getContext("2d"),area=$("mapArea"),base=D.createElement("canvas"),terrain=base.getContext("2d");
const C=18;base.width=W*C;base.height=H*C;let view={w:800,h:500,scale:10,ox:0,oy:0,dpr:1};
function hashAt(x,y,n=0){return T.noise(T.hash(world.seed)+n,x,y,1.15);}
const mapLabels=[];
const ocean="#163948";
function palette(e,m,r){
 // Shallow water, a thin line of surf and a sunlit beach along the coast.
 if(e<-.10)return ocean;
 if(e<.04)return r>.65?"#1e4756":"#1b4252";
 if(e<.10)return r>.5?"#245765":"#235060";
 if(e<.144)return "#2b6974";
 if(e<.17)return "#38848a";
 if(e<.184)return "#64a69c";
 if(e<.192)return "#bfd8b8";
 if(e<.204)return "#f4dea2";
 if(e<.235)return r>.6?"#ddbd7c":"#e7cc87";
 if(e>.66)return "#868b79";
 if(e>.57)return r>.55?"#9ba478":"#8b986b";
 if(m>.55)return r>.54?"#518460":"#477957";
 if(m>.49)return r>.5?"#699457":"#5b8c56";
 if(m<.31)return r>.5?"#bec36c":"#b0bc62";
 return r>.60?"#a4b962":r>.36?"#97b35d":"#89a955";
}
function paintBase(){
 const g=terrain,seed=T.hash(world.seed);
 let state=seed;
 const roll=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 const block=(color,x,y,w,h)=>{g.fillStyle=color;g.fillRect(Math.round(x),Math.round(y),w,h);};
 // Subdivide the model grid only for drawing. Sampling never advances the simulation RNG.
 for(let y=0;y<base.height;y+=3){
  const v=Math.max(0,Math.min(H-1,y/C-.42)),j=Math.floor(v),fy=v-j;
  for(let x=0;x<base.width;x+=3){
   const u=Math.max(0,Math.min(W-1,x/C-.42)),i=Math.floor(u),fx=u-i;
   const a=world.tiles[j*W+i],b=world.tiles[j*W+Math.min(W-1,i+1)];
   const c=world.tiles[Math.min(H-1,j+1)*W+i],d=world.tiles[Math.min(H-1,j+1)*W+Math.min(W-1,i+1)];
   const r=T.noise(seed+78,x,y,19)*.75+roll()*.25;
   const e=((1-fx)*a.e+fx*b.e)*(1-fy)+((1-fx)*c.e+fx*d.e)*fy+(r-.5)*.031;
   const m=((1-fx)*a.m+fx*b.m)*(1-fy)+((1-fx)*c.m+fx*d.m)*fy+(r-.5)*.1;
   block(palette(e,m,r),x,y,3,3);
  }
 }
 // Draw silhouettes from north to south, so foreground details can cross tile edges.
 for(const t of world.tiles){
  let x=t.x*C+Math.floor(roll()*10)+4,y=t.y*C+Math.floor(roll()*9)+6;
  const r=roll();
  if(t.e<.19){
   if(r>.81){
    block("#b5e2ce48",x-5,y,9,1);block("#b5e2ce38",x+4,y-1,5,1);
    if(r>.93)block("#b5e2ce40",x-8,y+4,6,1);
   }
  }else if(t.biome==="rock"||t.biome==="highland"){
   if(r<.58 && t.biome==="highland")continue;
   const tall=t.biome==="rock",height=(tall?13:6)+Math.floor(roll()*5);
   block("#343f3e66",x-8,y+2,22,3);
   for(let k=height;k>=0;k--){
    const w=Math.floor(k*.75),ridge=Math.round(Math.sin(k*.65)*1.6)-Math.floor(k*.18);
    block("#475648",x-w-1,y-height+k*2-height,2*w+3,3);
    block(tall&&k<5?"#fff4d8":tall?"#d4bf94":"#c7bf81",x-w,y-2*(height-k),w+ridge+1,2);
    block(tall&&k<4?"#b7cacc":tall?"#747e79":"#727d57",x+ridge,y-2*(height-k),w-ridge+1,2);
    if(k>5)block("#4f625e",x+w-3,y-2*(height-k),3,2);
   }
  }else if(t.biome==="forest"||(t.biome==="grass"&&r>.94)){
   const n=t.biome==="forest"&&r>.23?2:1;
   for(let k=0;k<n;k++){
    const u=x+(n===2?k*10-5:0),v=y+k*5,h=5+Math.floor(roll()*4);
    block("#173e3475",u-5,v-1,13,3);block("#574a31",u-1,v-5,2,5);
    const pine=t.e>.42||roll()>.57;
    for(let l=0;l<h;l++){
     const w=pine?Math.floor(l*.72)+(l%3===2?1:0):Math.round(Math.sin(Math.PI*(l+.5)/h)*5);
     const yy=v-2*(h-l)-2;
     block("#214c3e",u-w-1,yy,2*w+3,3);
     block(pine?"#306747":"#437a3c",u-w,yy,w*2+1,2);
     block(pine?"#609858":"#8ba946",u-w,yy,w+1,2);
     if(l<2)block(pine?"#92b768":"#c5ca63",u-w,yy,2,2);
    }
   }
  }else{
   block("#655c313d",x,y,4,2);block("#fff0a450",x+4,y-3,2,1);
   if(r>.39&&t.biome==="grass"){
    block("#5b8545",x-3,y-2,2,3);block("#598947",x+1,y-4,2,4);
    if(r>.83)block("#ffe6a2",x+1,y-5,3,2);
   }
  }
 }
 mapLabels.length=0;
}
function resize(){let r=area.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);view.dpr=d;view.w=r.width;view.h=r.height;canvas.width=Math.max(1,Math.round(r.width*d));canvas.height=Math.max(1,Math.round(r.height*d));updateView();}
function updateView(){view.scale=Math.min(view.w/W,view.h/H)*zoom;view.ox=(view.w-W*view.scale)/2+pan.x;view.oy=(view.h-H*view.scale)/2+pan.y;}
function mapPoint(t){return {x:view.ox+(t.x+.5)*view.scale,y:view.oy+(t.y+.5)*view.scale};}
function screenToMap(x,y){return {x:(x-view.ox)/view.scale-.5,y:(y-view.oy)/view.scale-.5};}
function rounded(ctx,x,y,w,h,r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
const thematic=D.createElement("canvas");
thematic.width=W;thematic.height=H;
const thematicCtx=thematic.getContext("2d");
let thematicDay=-1,thematicWorld=null,thematicLayer="";
const foodBands=[
 {limit:.2,color:"#a7502cd6",label:"Abaixo de 20%"},
 {limit:.5,color:"#e6b341c2",label:"20–50%"},
 {limit:.75,color:"#89b56199",label:"50–75%"},
 {limit:Infinity,color:"#3de6b5ae",label:"75% ou mais"}
];
const terrainLegend=$("legend").innerHTML;
function overlay(){
 if(thematicDay===world.day&&thematicWorld===world&&thematicLayer===layer)return;
 thematicWorld=world;thematicDay=world.day;thematicLayer=layer;
 thematicCtx.clearRect(0,0,W,H);
 for(const t of world.tiles){
  if(!t.land)continue;
  let color;
  if(layer==="food"){
   const rich=t.food/(t.fertility*14||1);
   color=(foodBands.find(band=>rich<band.limit)||foodBands.at(-1)).color;
  }else{
   let nearest=null,dd=Infinity;
   for(const a of world.towns){
    if(!a.pop)continue;
    const n=T.dist(t,a);
    if(n<dd&&n<7+Math.sqrt(a.pop)*.4){nearest=a;dd=n;}
   }
   if(nearest)color=nearest.color+"ac";
  }
  if(color){thematicCtx.fillStyle=color;thematicCtx.fillRect(t.x,t.y,1,1);}
 }
}
function village(a,p,s){
 const count=Math.min(24,a.houses),size=Math.max(.54,s/15);
 ctx.save();ctx.translate(Math.round(p.x),Math.round(p.y));ctx.scale(size,size);
 const homes=[];
 for(let i=0;i<count;i++){
  const angle=i*2.39996,rad=9*Math.sqrt(i+1);
  homes.push([Math.round(Math.cos(angle)*rad),Math.round(Math.sin(angle)*rad*.76)]);
 }
 homes.sort((a,b)=>a[1]-b[1]);
 for(const [x,y] of homes){
  ctx.fillStyle="#27392899";ctx.fillRect(x-4,y+1,12,4);
  ctx.fillStyle="#513d2c";ctx.fillRect(x-5,y-3,10,7);
  ctx.fillStyle="#fae4ac";ctx.fillRect(x-4,y-2,8,5);
  ctx.fillStyle="#654536";ctx.fillRect(x-1,y,2,3);
  for(let k=0;k<3;k++){
   ctx.fillStyle="#533b31";ctx.fillRect(x-k*2-2,y-8+k*2,k*4+4,3);
   ctx.fillStyle=a.color;ctx.fillRect(x-k*2-1,y-7+k*2,k*4+2,2);
   ctx.fillStyle="#65351f55";ctx.fillRect(x+1,y-7+k*2,k*2,2);
  }
 }
 ctx.restore();
}
function draw(now){
 const s=view.scale,dpr=view.dpr,ox=view.ox,oy=view.oy;
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.fillStyle=ocean;ctx.fillRect(0,0,view.w,view.h);
 ctx.imageSmoothingEnabled=s*dpr<C;ctx.drawImage(base,ox,oy,W*s,H*s);
 if(layer!=="terrain"){overlay();ctx.imageSmoothingEnabled=false;ctx.drawImage(thematic,ox,oy,W*s,H*s);}
 const towns=new Map(world.towns.map(a=>[a.id,a]));
 const active=world.towns.filter(a=>a.pop||a.id===selectedTown).map(town=>({...mapPoint(town),town}));
 ctx.lineWidth=Math.max(1.3,s*.1);ctx.setLineDash([s*.42,s*.32]);
 for(const r of world.relations){
  if(r.score<6)continue;
  const a=towns.get(r.a),b=towns.get(r.b);
  if(!a?.pop||!b?.pop)continue;
  const p=mapPoint(a),q=mapPoint(b);
  ctx.strokeStyle="#ffe5a7cd";ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();
 }
 ctx.setLineDash([]);
 for(const p of active)if(p.town.pop)village(p.town,p,s);
 const movement=running?T.clamp((now-lastTick)/(750/speed),0,1):1;
 for(const a of world.people){
  if(a.age<9*360)continue;
  const x=a.fromX+(a.x-a.fromX)*movement,y=a.fromY+(a.y-a.fromY)*movement;
  const px=ox+(x+.5+(((a.id*137)%100)/100-.5)*.55)*s,py=oy+(y+.5+(((a.id*231)%100)/100-.5)*.55)*s;
  const town=towns.get(a.town);
  if(!town||px<-10||py<-10||px>view.w+10||py>view.h+10)continue;
  ctx.fillStyle=a.health<50?"#ff8059":town.color;ctx.strokeStyle="#182c26";ctx.lineWidth=1;
  ctx.beginPath();ctx.arc(px,py,Math.max(1.7,s*.12),0,Math.PI*2);ctx.fill();ctx.stroke();
 }
 const radius=Math.max(6,s*.55);
 for(const p of active){
  const a=p.town;
  if(a.id===selectedTown){
   ctx.strokeStyle=a.color;ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.x,p.y,Math.max(15,s*1.7),0,Math.PI*2);ctx.stroke();
  }
  ctx.fillStyle="#172d27";ctx.strokeStyle=a.color;ctx.lineWidth=1.5;
  if(!a.pop)ctx.setLineDash([3,3]);
  ctx.beginPath();ctx.arc(p.x,p.y,radius,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle=a.color;ctx.beginPath();ctx.moveTo(p.x,p.y-radius*.66);ctx.lineTo(p.x+radius*.6,p.y);ctx.lineTo(p.x+radius*.6,p.y+radius*.53);ctx.lineTo(p.x-radius*.6,p.y+radius*.53);ctx.lineTo(p.x-radius*.6,p.y);ctx.closePath();ctx.fill();
 }
 if(selectedPerson!=null){
  const a=world.people.find(x=>x.id===selectedPerson);
  if(a){const p=mapPoint(a);ctx.strokeStyle="#fff3a9";ctx.lineWidth=2;ctx.beginPath();ctx.arc(p.x,p.y,Math.max(5,s*.5),0,Math.PI*2);ctx.stroke();}
 }
 // Prioritize the selected settlement. Reserve UI and marker space before placing names.
 mapLabels.length=0;
 const bounds=area.getBoundingClientRect();
 const occupied=[...Array.from(area.querySelectorAll(".map-tools,.map-label"),el=>{const r=el.getBoundingClientRect();return {x:r.left-bounds.left,y:r.top-bounds.top,w:r.width,h:r.height};}),{x:view.w-54,y:view.h-65,w:54,h:65},
   ...active.map(p=>({x:p.x-radius,y:p.y-radius,w:2*radius,h:2*radius}))];
 active.sort((a,b)=>Number(b.town.id===selectedTown)-Number(a.town.id===selectedTown)||b.town.pop-a.town.pop);
 ctx.font=view.w<480?"600 11px system-ui":"600 12px system-ui";ctx.textAlign="center";ctx.textBaseline="middle";
 for(const p of active){
  if(p.x<0||p.x>view.w||p.y<0||p.y>view.h)continue;
  const a=p.town,sel=a.id===selectedTown,label=a.name+" · "+(a.pop?fmt(a.pop):"desabitado");
  const w=Math.ceil(ctx.measureText(label).width)+18,h=23,gap=Math.max(16,s*1.8);
  const candidates=[[0,-gap-h/2],[0,gap+h/2],[-gap-w/2,0],[gap+w/2,0],[0,-gap-h*1.65],[0,gap+h*1.65]];
  for(const [dx,dy] of candidates){
   const x=Math.round(T.clamp(p.x+dx-w/2,4,view.w-w-4)),y=Math.round(p.y+dy-h/2);
   if(y<4||y+h>view.h-4||occupied.some(b=>x<b.x+b.w+4&&x+w+4>b.x&&y<b.y+b.h+4&&y+h+4>b.y))continue;
   const box={x,y,w,h,town:a};occupied.push(box);mapLabels.push(box);
   rounded(ctx,x,y,w,h,5);ctx.fillStyle=sel?"#faf2d7":"#112621ef";ctx.fill();
   ctx.strokeStyle=sel?"#172e26":a.color;ctx.lineWidth=1;ctx.stroke();
   ctx.fillStyle=sel?"#182c20":"#fff9e7";ctx.fillText(label,x+w/2,y+h/2);break;
  }
 }
 ctx.save();ctx.translate(view.w-27,view.h-25);ctx.fillStyle="#102b37a6";ctx.strokeStyle="#ebebc87d";ctx.lineWidth=1;
 ctx.beginPath();ctx.arc(0,0,15,0,Math.PI*2);ctx.fill();ctx.stroke();
 ctx.fillStyle="#f5edce";ctx.font="bold 10px Georgia";ctx.fillText("N",0,-23);
 for(let i=0;i<4;i++){
  ctx.fillStyle="#eee8c9";ctx.beginPath();ctx.moveTo(0,-17);ctx.lineTo(-4,0);ctx.lineTo(0,0);ctx.fill();
  ctx.fillStyle="#94b1a0";ctx.beginPath();ctx.moveTo(0,-17);ctx.lineTo(4,0);ctx.lineTo(0,0);ctx.fill();
  ctx.rotate(Math.PI/2);
 }
 ctx.restore();
}
const icons={foundation:"⌂",world:"✳",nature:"☼",trade:"↔",growth:"▦",birth:"✿",loss:"–",tension:"!"};
const dateLabel=day=>"Ano "+fmt(yearOfDay(day))+" · dia "+fmt((day-1)%360+1);
const eventTypes={world:"Mundo",foundation:"Fundação",nature:"Natureza",growth:"Crescimento",birth:"Nascimento",loss:"Perda",tension:"Tensão",trade:"Troca"};
const eventFilters=["eventFrom","eventTo","eventTown","eventType"].map($);
const [eventFrom,eventTo,eventTown,eventType]=eventFilters;
const eventList=$("eventList"),eventRows=new Map();
const emptyEvents=D.createElement("p");
emptyEvents.className="muted";
emptyEvents.textContent="Nenhum evento corresponde aos filtros.";
let retainedEvents=null,eventYears=0,eventTownIds=new Set();
for(const [type,label] of Object.entries(eventTypes))eventType.add(new Option(label,type));

function makeEventRow(event){
 const row=D.createElement("article");
 row.className="event";
 row.innerHTML='<div class="event-icon '+esc(event.type)+'" aria-hidden="true">'+(icons[event.type]||"·")+'</div><div><div class="event-meta"><time>'+dateLabel(event.day)+'</time> · '+esc(eventTypes[event.type]||event.type)+'</div><strong>'+esc(event.title)+'</strong><p>'+esc(event.detail)+'</p><button class="event-chart text-btn" type="button">Ver no gráfico</button></div>';
 const button=row.querySelector("button");
 button.setAttribute("aria-label","Ver no gráfico: "+event.title+", "+dateLabel(event.day));
 button.onclick=()=>openEventHistory(event);
 return row;
}
function renderEvents(resetScroll=false){
 const events=retainedEvents??[];
 const matches=filterEvents(events,{
  first:Number(eventFrom.value)||1,last:Number(eventTo.value)||Infinity,
  town:eventTown.value?Number(eventTown.value):null,type:eventType.value
 });
 const count=fmt(matches.length)+" de "+fmt(events.length)+" registros";
 if($("eventCount").textContent!==count)$("eventCount").textContent=count;

 const wanted=new Set(matches),oldScroll=eventList.scrollTop,focused=D.activeElement;
 // New entries can shift the first visible retained row by more than one row.
 const reading=eventList.getBoundingClientRect().top;
 const retainedRows=new Set(matches.map(event=>eventRows.get(event)));
 const anchor=!resetScroll&&(oldScroll||eventList.contains(focused))&&
  [...eventList.children].find(row=>retainedRows.has(row)&&row.getBoundingClientRect().bottom>reading);
 const anchorTop=anchor&&anchor.getBoundingClientRect().top;
 for(const [event,row] of eventRows){
  if(!wanted.has(event)){row.remove();eventRows.delete(event);}
 }
 emptyEvents.remove();
 let next=eventList.firstChild;
 for(const event of matches){
  let row=eventRows.get(event);
  if(!row){row=makeEventRow(event);eventRows.set(event,row);}
  if(row===next)next=row.nextSibling;
  else eventList.insertBefore(row,next);
 }
 if(!matches.length)eventList.append(emptyEvents);
 if(focused.closest?.(".event")&&!focused.isConnected)eventList.focus({preventScroll:true});
 eventList.scrollTop=resetScroll?0:anchor?eventList.scrollTop+anchor.getBoundingClientRect().top-anchorTop:oldScroll;
}
function updateEvents(){
 const year=yearOfDay(world.day);
 while(eventYears<year){
  eventYears++;
  for(const select of [eventFrom,eventTo])select.add(new Option("Ano "+fmt(eventYears),eventYears));
 }
 for(const town of world.towns){
  if(eventTownIds.has(town.id))continue;
  eventTownIds.add(town.id);eventTown.add(new Option(town.name,town.id));
 }
 if(retainedEvents?.length===world.events.length&&world.events.every((event,i)=>retainedEvents[i]===event))return;
 retainedEvents=[...world.events];
 const days=retainedEvents.map(event=>event.day);
 $("eventBounds").textContent=retainedEvents.length?
  "Registros retidos: "+dateLabel(Math.min(...days))+" a "+dateLabel(Math.max(...days))+".":"Nenhum registro retido.";
 renderEvents();
}
function clearEventFilters(){
 for(const select of eventFilters)select.value="";
 renderEvents(true);
}
function resetEvents(){
 retainedEvents=null;eventYears=0;eventTownIds.clear();
 for(const select of [eventFrom,eventTo,eventTown])select.length=1;
 $("eventBounds").textContent="Nenhum registro retido.";
 clearEventFilters();
}
function openEventHistory(event){
 const town=eventTownFor(event,eventTown.value?Number(eventTown.value):null);
 selectTown(world.towns.some(t=>t.id===town)?town:null);
 const year=yearOfDay(event.day);
 showYears(year,year,event.day);
 $("eventHistory").focus();
}
// Keep keyboard focus, expanded history and scroll through live daily refreshes.
function replacePanel(host,html,reset=false){
 if(host.innerHTML===html)return;
 const focused=host.contains(D.activeElement)?D.activeElement.getAttribute("data-focus"):null;
 const expanded=Array.from(host.querySelectorAll("details"),el=>[el.dataset.year,el.open]);
 const scroll=host.scrollTop;host.innerHTML=html;
 if(!reset)for(const [year,open] of expanded){const el=host.querySelector('details[data-year="'+year+'"]');if(el)el.open=open;}
 if(focused)host.querySelector('[data-focus="'+focused+'"]')?.focus({preventScroll:true});
 host.scrollTop=reset?0:scroll;
}
function townList(){return '<div class="town-list">'+world.towns.map(s=>'<button class="town-row" data-town="'+s.id+'" data-focus="town-'+s.id+'"><span class="town-dot" style="background:'+esc(s.color)+'"></span><span><strong>'+esc(s.name)+'</strong><small>'+dateLabel(s.founded)+'</small></span><span class="town-number">'+fmt(s.pop)+'<small>'+(s.pop?"habitantes":"desabitado")+'</small></span></button>').join("")+'</div>';}
function updateInquiry(force=false){
 const year=analysisYear(),key=world.day+":"+selectedTown+":"+year;if(key===lastInquiry&&!force)return;lastInquiry=key;
 const yearChanged=year!==shownYear;shownYear=year;
 const s=world.towns.find(t=>t.id===selectedTown),host=$("findings");
 $("focusName").textContent=s?s.name:"Povoados";$("allTowns").hidden=!s||selectedPerson!==null;
 $("mapToTown").hidden=$("chronicleToTown").hidden=!s;
 let content;
 if(!s){
  const active=world.towns.filter(t=>t.pop).length;
  content='<p class="muted">'+fmt(active)+' povoados ativos · '+fmt(world.towns.length-active)+' desabitados. Escolha um povoado para investigar e localizar no mapa.</p>'+townList();
  if(!world.towns.length)content+='<p class="muted">Nenhum povoado registrado neste mundo.</p>';
 }else{
  const rows=A.byTown(world,s.id).reverse(),openYear=rows.some(r=>r.year===year)?year:rows[0]?.year,latest=rows[0],origin=world.towns.find(t=>t.id===s.origin);
  const emptyDay=s.emptyDay||latest?.emptyDay;
  content='<p class="town-state">'+(s.pop?"Povoado ativo":"Povoado desabitado")+' · '+fmt(s.pop)+' habitantes</p><p class="muted">Povoado nº '+fmt(s.id)+' · Fundação: '+dateLabel(s.founded)+'.</p>';
  content+=origin?'<p class="muted">Origem: <button class="text-btn" data-town="'+origin.id+'" data-focus="origin">'+esc(origin.name)+'</button>.</p>':'<p class="muted">Comunidade fundadora deste mundo.</p>';
  if(!s.pop)content+='<p class="muted">'+(emptyDay?'Sem habitantes desde '+dateLabel(emptyDay)+'.':'A data em que ficou vazio é desconhecida.')+'</p>';
  const info=T.townInfo(world,s), unavailable="Indisponível";
  const live=info.people.length>0;
  content+='<div class="detail-grid">'+stat("Moradias",fmt(s.houses))+stat("Alimentos em estoque",fmt(s.food))
   +stat("Madeira",fmt(s.wood))+stat("Idade média",live?info.meanAge+" anos":unavailable)
   +stat("Saúde",live?info.health+"%":unavailable)+'</div>'
   +trait("Curiosidade",live?info.curiosity:null)+trait("Solidariedade",live?info.solidarity:null);
  content+='<button class="btn subtle locate-town" data-locate="'+s.id+'" data-focus="locate">Localizar no mapa</button><h3>Evidências do arquivo</h3>';
  content+=rows.length?rows.map(row=>'<details class="archive-evidence" data-year="'+row.year+'"'+(row.year===openYear?' open':'')+'><summary data-focus="year-'+row.year+'">Ano '+fmt(row.year)+' · '+row.status+(row.partial?' · parcial':'')+(!row.verified?' · cobertura desconhecida':'')+'</summary><p>'+esc(A.describe(s,row))+'</p></details>').join(""):'<p class="muted">Histórico indisponível: não há observações registradas para este povoado.</p>';
  content+='<p class="muted">Anos ausentes estão indisponíveis. Dias críticos indicam menos de duas unidades de alimento por morador ao fim do dia; não são uma contagem de mortes.</p>';
  content+='<h3>Crônica do povoado</h3><button class="btn subtle" data-chronicle="'+s.id+'" data-focus="chronicle">Abrir crônica do povoado</button>';
  content+='<h3>Habitantes</h3><div class="inhabitants">'+info.people.map(p=>
   '<button class="person-row" data-person="'+p.id+'" data-focus="person-'+p.id+'"><span class="person-icon">◉</span><span>'+esc(p.name)+'</span><small>'+Math.floor(p.age/360)+'a · '+esc(p.task)+'</small></button>'
  ).join("")+(live?"":'<p class="muted">O povoado está vazio.</p>')+'</div>';
 }
 replacePanel(host,content,force);
 if(s&&yearChanged){const el=host.querySelector('details[data-year="'+year+'"]');if(el)el.open=true;}
}
// Archive readers return copies; rendering never collects or changes a day.
const ledgerFields=[
 ["start","Início"],["born","Nascimentos"],["hunger","Mortes por fome"],
 ["age","Mortes por idade"],["out","Saídas"],["end","Fim"],["low","Dias críticos"]
];
const annualValue=n=>Number.isFinite(n)?fmt(n):'<span aria-label="Indisponível">—</span>';
function annualCoverage(town,row,year){
 if(!row)return town.founded>year*360?"Ainda não fundado neste ano":"Sem observações neste ano";
 if(!row.verified)return "Cobertura desconhecida · não verificado";
 return fmt(row.coverage.days)+" dias observados · "+(row.coverage.complete?"ano completo":row.partial?"parcial":row.status)
  +" · "+row.coverage.ranges.map(range=>dateLabel(range.first)+(range.first===range.last?"":" a "+dateLabel(range.last))).join("; ");
}
const archiveYear=()=>Number($("period").value)||analysisYear();
const comparisonSelects=[$("compareFirst"),$("compareSecond")];
function renderComparison(){
 const available=world.towns.length>=2;
 $("comparisonControls").hidden=!available;
 $("comparisonUnavailable").textContent=available?"":"São necessários pelo menos dois povoados para comparar.";
 $("comparisonUnavailable").hidden=available;
 if(!available){$("comparison").innerHTML="";return;}
 const year=archiveYear(),ids=comparisonSelects.map(select=>Number(select.value));
 for(const [index,select] of comparisonSelects.entries()){
  for(const option of select.options)option.disabled=Number(option.value)===ids[1-index];
 }
 $("comparison").innerHTML=ids.map(id=>{
  const town=world.towns.find(t=>t.id===id),row=A.get(world,id,year);
  const declared=row&&!row.verified
   ?ledgerFields.filter(([key])=>(key==="start"||key==="end")&&Number.isFinite(row[key])).map(([,label])=>label)
   :[];
  const coverage=annualCoverage(town,row,year)+(declared.length
   ?". "+declared.join(" e ")+(declared.length===2?" são valores declarados.":" é um valor declarado.")
   :"");
  return '<article><h3>'+esc(town.name)+'</h3><dl>'+ledgerFields.map(([key,label])=>
   '<div><dt>'+label+'</dt><dd>'+annualValue(row?.[key])+'</dd></div>'
  ).join("")+'<div class="comparison-coverage"><dt>Cobertura</dt><dd>'+esc(coverage)+'</dd></div></dl></article>';
 }).join("");
}
function showLedger(show){
 $("comparisonView").hidden=show;
 $("ledgerView").hidden=!show;
 const button=$("toggleLedger");
 button.setAttribute("aria-expanded",String(show));
 button.textContent=show?"Voltar à comparação":"Abrir tabela completa";
}
function renderArchive(){
 const year=archiveYear(),rows=A.byYear(world,year),byTown=new Map(rows.map(r=>[r.townId,r]));
 const known=A.years(world);
 $("archiveSummary").textContent=!rows.length&&known.length?"Não há registros para o ano "+fmt(year)+". Anos com dados: "+known.map(fmt).join(", ")+".":rows.length?"Ano "+fmt(year)+" · "+(A.yearStatus(world.day,year))+" · "+fmt(rows.length)+" povoados com registros. Cobertura indicada em cada linha.":"Nenhuma observação disponível para este período.";
 renderComparison();
 if(!rows.length){
  $("ledger").innerHTML='<tr><td colspan="9" class="archive-empty">Ainda não há registros anuais disponíveis para comparar.</td></tr>';
  $("notes").innerHTML='<p>Anos sem observações estão indisponíveis. A coleta ocorre ao criar ou retomar um mundo e após cada dia simulado.</p>';
  return;
 }
 $("ledger").innerHTML=world.towns.map(s=>{
  const r=byTown.get(s.id),coverage=annualCoverage(s,r,year);
  return '<tr'+(s.id===selectedTown?' class="selected"':'')+'><th scope="row"><button class="archive-town" data-town="'+s.id+'">'+esc(s.name)+'</button><small>'+(s.pop?"Atualmente ativo":"Atualmente desabitado")+'</small></th>'+ledgerFields.map(([key])=>'<td>'+annualValue(r?.[key])+'</td>').join("")+'<td class="coverage">'+esc(coverage)+'</td></tr>';
 }).join("");
 $("notes").innerHTML='<p>Zero indica uma ocorrência observada com valor zero. O traço (—) indica dado indisponível. Início e fim são as populações nos limites observados; contagens cobrem somente os trechos registrados. Dias fora da cobertura não representam zero. Anos ausentes estão indisponíveis.</p>'+rows.map(r=>{
  const s=world.towns.find(t=>t.id===r.townId);
  return '<details class="archive-evidence"><summary>'+esc(s.name)+' · detalhes da cobertura</summary><p>'+esc(A.describe(s,r))+(!r.verified?' As populações inicial e final são valores declarados pelo registro anterior.':!r.balanceKnown?' O saldo não pode ser conciliado apenas com as causas conhecidas e os trechos observados.':'')+'</p></details>';
 }).join("");
 $("archiveScroll").scrollLeft=0;
}
let archiveRunning=false,archiveTown=null;
function openArchive(){
 if(yearAdvance||D.querySelector("dialog[open]"))return;
 archiveRunning=running;archiveTown=null;
 if(running)setRunning(false);
 update();
 const list=$("period"),wanted=analysisYear(),currentYear=yearOfDay(world.day);
 const recorded=new Set(A.years(world));
 const years=world.towns.length?Array.from({length:currentYear},(_,i)=>currentYear-i):[];
 list.innerHTML=years.length?years.map(year=>{
  const status=recorded.has(year)?(A.yearStatus(world.day,year)):"sem dados";
  return '<option value="'+year+'">Ano '+fmt(year)+' · '+status+'</option>';
 }).join(""):'<option value="">Sem períodos disponíveis</option>';
 list.disabled=!years.length;list.value=years.length?String(wanted):"";
 const first=world.towns.find(t=>t.id===selectedTown)||world.towns[0];
 const others=world.towns.filter(t=>t!==first);
 const second=others.find(t=>A.get(world,t.id,wanted))||others[0];
 const options=world.towns.map(t=>'<option value="'+t.id+'">'+esc(t.name)+'</option>').join("");
 for(const [index,select] of comparisonSelects.entries()){
  select.innerHTML=options;
  select.value=String((index===0?first:second)?.id??"");
 }
 showLedger(false);
 renderArchive();$("archive").showModal();
 (years.length?list:$("closeArchive")).focus();
}
function stat(label,v){return '<div class="detail-stat"><span>'+esc(label)+'</span><strong>'+esc(v)+'</strong></div>';}
function trait(label,v){
 if(v===null)return '<div class="trait"><span>'+label+'</span><b>Indisponível</b></div>';
 return '<div class="trait"><span>'+label+'</span><b>'+v+'%</b><div class="trait-track"><i style="width:'+v+'%"></i></div></div>';
}
function updateInspector(){
 const a=world.people.find(x=>x.id===selectedPerson);
 const returnFocus=!a&&$("personDetail").contains(D.activeElement);
 $("personDetail").hidden=!a;
 $("findings").hidden=!!a;
 $("focusName").hidden=!!a;
 $("allTowns").hidden=!!a||selectedTown===null;
 const key=world.day+":"+selectedPerson;
 if(key===lastInspector)return;
 lastInspector=key;
 if(!a){$("inspectBody").innerHTML="";if(returnFocus)$("focusName").focus();return;}
 const s=world.towns.find(x=>x.id===selectedTown);
 replacePanel($("inspectBody"),'<div class="detail-title"><strong>'+esc(a.name)+'</strong></div>'
  +'<p class="muted">'+esc(s?.name||"Sem comunidade")+' · '+esc(a.task)+'</p><div class="detail-grid">'
  +stat("Idade",Math.floor(a.age/360)+" anos")+stat("Saúde",Math.round(a.health)+"%")
  +stat("Fome",Math.round(a.hunger)+"%")+stat("Descendentes",a.children)+'</div>'
  +trait("Curiosidade",Math.round(a.curiosity*100))+trait("Solidariedade",Math.round(a.solidarity*100))
  +trait("Habilidade",Math.round(a.skill*100)));
}
function interval(){
 if(period.to!==null)return {from:period.from,to:period.to};
 return {from:period.span?Math.max(1,world.day-period.span+1):1,to:world.day};
}
const analysisYear=()=>yearOfDay(period.cursor??interval().to);
function setPeriod(change){
 period={...period,eventDay:null,...change};
 $("dayNotice").textContent="";
 $("span").value=period.to!==null&&period.custom?"custom":String(period.span);
 chart();updateInquiry();
}
const present=()=>({from:null,to:null,cursor:null,eventDay:null,custom:false});
function showYears(first,last,eventDay=null){
 setPeriod({from:(first-1)*360+1,to:last*360,cursor:eventDay,eventDay,custom:true});
}
function moveWindow(direction){
 const {from,to}=interval(),length=to-from;
 const step=Math.ceil((length+1)/2);
 const start=Math.max(1,Math.min(from+direction*step,Math.max(1,world.day-length)));
 setPeriod({from:start,to:start+length,cursor:null});
}
function setCursor(index){
 const point=chartPoints[index];if(!point)return;
 // Consulting a date fixes the limits, also when the window was at the present.
 setPeriod({...interval(),cursor:point.day});
}
function cursorFromPointer(e){
 if(!chartScale||!chartPoints.length)return;
 const day=chartScale.day(e.clientX-$("history").getBoundingClientRect().left);
 setCursor(nearestPoint(chartPoints,day));
}
function drawHistory(){
 const {from,to}=interval(),town=world.towns.find(t=>t.id===selectedTown);
 const all=A.series(world,town?town.id:null);
 chartPoints=all.filter(p=>p.day>=from&&p.day<=to);
 const index=period.cursor===null?chartPoints.length-1:nearestPoint(chartPoints,period.cursor);
 const point=chartPoints[index],slider=$("cursor");
 slider.max=String(Math.max(0,index<0?0:chartPoints.length-1));slider.value=String(Math.max(0,index));slider.disabled=index<0;
 const collected=all.length?all[0].day:null;
 let text=!point?(collected!==null&&to<collected?"Sem dados neste intervalo. A coleta começa em "+dateLabel(collected)+".":"Sem dados neste intervalo."):
  dateLabel(point.day)+": "+fmt(point.pop)+" habitantes"+(point.kind==="annual"?" (resumo anual"+(point.partial?", ano parcial":"")+")":"");
 if(point&&collected>from)text+=". Coleta a partir de "+dateLabel(collected)+".";
 if($("readout").textContent!==text){$("readout").textContent=text;slider.setAttribute("aria-valuetext",text);}
 const note=$("eventHistory");
 let eventText="";
 if(period.eventDay!=null){
  eventText="Evento em "+dateLabel(period.eventDay)+". ";
  if(point){
   let resolution="observação pontual";
   if(point.kind==="annual")resolution=point.partial?"resumo anual parcial":"resumo anual";
   else if(point.day%5===0&&world.history.some(sample=>sample.day===point.day))resolution="amostra de 5 em 5 dias";
   eventText+=(point.day===period.eventDay?"Observação na data do evento":"Observação mais próxima em "+dateLabel(point.day))+" ("+resolution+").";
  }else eventText+="Sem observações no ano do evento.";
 }
 if(note.textContent!==eventText)note.textContent=eventText;
 note.hidden=!eventText;
 // A chosen window can reach past today: say where the observations stop.
 const input=$("dayInput");
 const stripStart=$("stripStart"),stripEnd=$("stripEnd");
 stripStart.max=stripEnd.max=String(world.day);
 stripStart.value=String(from);stripEnd.value=String(Math.min(world.day,to));
 stripStart.setAttribute("aria-valuetext",dateLabel(from));
 stripEnd.setAttribute("aria-valuetext",dateLabel(Math.min(world.day,to)));
 input.min=String(from);input.max=String(Math.min(to,world.day));
 if(D.activeElement!==input)input.value=point?String(point.day):"";
 const totals=A.totals(world,selectedTown,from,Math.min(to,world.day));
 $("intervalTotals").textContent=totals?
  fmt(totals.born)+" nascimentos · "+fmt(totals.deaths)+" mortes · "+fmt(totals.out)+" saídas · "+fmt(totals.low)+" dias críticos":
  "Totais indisponíveis. Consulte anos completos ou o ano atual desde o início, com cobertura contínua.";
 if($("historyDetails").open)renderSeries();
 const ahead=to>world.day&&chartPoints.length>0;
 $("windowNote").hidden=!ahead;
 $("windowNote").textContent=ahead?"Última observação: "+dateLabel(world.day)+". A janela selecionada termina em "+dateLabel(to)+".":"";
 $("historyTitle").textContent=town?"História de "+town.name:"História demográfica";
 $("chartSeries").textContent=town?"População do povoado":"População total";
 $("historyRange").textContent=dateLabel(from)+" – "+dateLabel(to);
 $("chartTotal").textContent=fmt(town?town.pop:world.people.length)+" habitantes hoje";
 $("windowBack").disabled=from<=1;
 $("windowForward").disabled=period.to===null||to>=world.day;
 $("toPresent").disabled=period.to===null;
 const years=yearOfDay(world.day);
 // Rebuilding a list the person has open would close it.
 if(yearOptions!==years&&![$("fromYear"),$("toYear")].includes(D.activeElement)){
  const options=Array.from({length:years},(_,i)=>'<option value="'+(i+1)+'">Ano '+fmt(i+1)+'</option>').join("");
  $("fromYear").innerHTML=options;$("toYear").innerHTML=options;yearOptions=years;
 }
 $("fromYear").value=String(yearOfDay(from));$("toYear").value=String(yearOfDay(to));
 const c=$("history"),cw=c.clientWidth,ch=155,d=Math.min(devicePixelRatio||1,2);if(cw<1)return;
 c.width=Math.round(cw*d);c.height=Math.round(ch*d);const g=c.getContext("2d");g.setTransform(d,0,0,d,0,0);
 const pl=47,pr=18,pt=12,pb=22,ww=cw-pl-pr,hh=ch-pt-pb,max=Math.ceil(Math.max(10,...chartPoints.map(p=>p.pop))/10)*10,width=Math.max(1,to-from);
 const x=day=>pl+(day-from)/width*ww,y=pop=>pt+hh-pop/max*hh;
 chartScale={day:px=>from+(px-pl)/ww*width};
 g.font="11px system-ui";g.textBaseline="middle";g.textAlign="right";
 for(let i=0;i<=3;i++){const gy=pt+hh*i/3;g.strokeStyle="#344639";g.lineWidth=1;g.beginPath();g.moveTo(pl,gy);g.lineTo(cw-pr,gy);g.stroke();g.fillStyle="#9bac9c";g.fillText(Math.round(max-max*i/3),pl-9,gy);}
 g.textBaseline="top";g.textAlign="left";g.fillText("Ano "+fmt(yearOfDay(from)),pl,ch-15);g.textAlign="right";g.fillText(ahead?"fim: dia "+fmt((to-1)%360+1):"Ano "+fmt(yearOfDay(to)),cw-pr,ch-15);
 if(ahead){
  const now=x(world.day);
  g.fillStyle="#0d1610aa";g.fillRect(now,pt,cw-pr-now,hh);
  g.strokeStyle="#dea86d";g.lineWidth=1;g.setLineDash([3,3]);g.beginPath();g.moveTo(now,pt);g.lineTo(now,pt+hh);g.stroke();g.setLineDash([]);
  // Keep the label inside the plot on whichever side of the line has room.
  const left=now-pl>110;g.textAlign=left?"right":"left";g.fillStyle="#dea86d";
  g.fillText("observado até dia "+fmt((world.day-1)%360+1),now+(left?-6:6),pt+hh-16);
 }
 g.strokeStyle="#bbdca0";g.fillStyle="#c7e1ad";g.lineWidth=2;g.lineJoin="round";
 chartPoints.forEach((p,i)=>{
  const prev=chartPoints[i-1],next=chartPoints[i+1];
  if(prev&&!p.gap){g.setLineDash(p.kind==="annual"||prev.kind==="annual"?[5,4]:[]);g.beginPath();g.moveTo(x(prev.day),y(prev.pop));g.lineTo(x(p.day),y(p.pop));g.stroke();}
  // Yearly limits and isolated observations need a marker of their own.
  if(p.kind==="annual"||((!prev||p.gap)&&(!next||next.gap))){g.beginPath();g.arc(x(p.day),y(p.pop),2,0,Math.PI*2);g.fill();}
 });
 g.setLineDash([]);
 if(point){
  g.strokeStyle="#fff3a9";g.lineWidth=1;g.beginPath();g.moveTo(x(point.day),pt);g.lineTo(x(point.day),pt+hh);g.stroke();
  g.beginPath();g.arc(x(point.day),y(point.pop),3.5,0,Math.PI*2);g.fill();
 }
}
function renderSeries(){
 const html=chartPoints.map(p=>'<tr><td>'+dateLabel(p.day)+'</td><td>'+fmt(p.pop)+'</td><td>'+
  (p.gap?"Após lacuna · ":"")+(p.kind==="annual"?(p.partial?"Ano parcial":"Anual"):"Detalhada")+'</td></tr>').join("");
 const rows=$("seriesRows");
 if(rows.innerHTML!==html)rows.innerHTML=html;
}
$("historyDetails").ontoggle=()=>{if($("historyDetails").open)renderSeries();};
$("findDay").onclick=()=>{
 const input=$("dayInput"),day=Number(input.value);
 if(!Number.isInteger(day)||day<Number(input.min)||day>Number(input.max)||!chartPoints.length){
  $("dayNotice").textContent="Escolha um dia do intervalo com observações disponíveis.";
  return;
 }
 const index=nearestPoint(chartPoints,day);
 setCursor(index);
 $("dayNotice").textContent=chartPoints[index].day===day?"":dateLabel(day)+" · observação mais próxima em "+dateLabel(chartPoints[index].day);
};
$("dayInput").onkeydown=e=>{if(e.key==="Enter")$("findDay").click();};
function chart(){
 drawHistory();
 const data=world.history.slice(-120);if(!data.length)return;
 function drawChart(c){
  const cw=106,ch=50,d=Math.min(devicePixelRatio||1,2);c.width=Math.round(cw*d);c.height=Math.round(ch*d);const g=c.getContext("2d");g.setTransform(d,0,0,d,0,0);
  const min=Math.min(...data.map(v=>v.pop))*.94;let max=Math.max(...data.map(v=>v.pop),10);if(max-min<4)max=min+4;max*=1.03;
  const pts=data.map((v,i)=>[4+(data.length===1?49:i/(data.length-1)*98),5+40-(v.pop-min)/(max-min)*40]);
  const grad=g.createLinearGradient(0,5,0,45);grad.addColorStop(0,"#a6c98e55");grad.addColorStop(1,"#a6c98e04");g.beginPath();g.moveTo(pts[0][0],45);pts.forEach(p=>g.lineTo(...p));g.lineTo(pts[pts.length-1][0],45);g.closePath();g.fillStyle=grad;g.fill();g.beginPath();pts.forEach((p,i)=>i?g.lineTo(...p):g.moveTo(...p));g.strokeStyle="#bbdca0";g.lineWidth=1.8;g.lineJoin="round";g.stroke();const p=pts[pts.length-1];g.fillStyle="#c7e1ad";g.beginPath();g.arc(p[0],p[1],2,0,Math.PI*2);g.fill();
 }
 drawChart($("spark"));
}
function update(){
 const s=T.stats(world);$("worldName").textContent=world.seed;$("date").textContent="Ano "+s.year+" · dia "+s.dayOfYear;$("mapDate").textContent=dateLabel(world.day);$("season").textContent=s.season+" · "+world.weather;$("seasonIcon").textContent={Primavera:"✳",Verão:"☀",Outono:"✽",Inverno:"❄"}[s.season];$("pop").textContent=fmt(s.pop);$("towns").textContent=fmt(s.towns);$("food").textContent=fmt(s.food);$("births").textContent=fmt(s.births);$("deaths").textContent=fmt(s.deaths);$("migrations").textContent=fmt(world.migrations);$("wood").textContent=fmt(s.wood);
 $("foodNote").textContent=s.pop
  ?(s.food/s.pop).toLocaleString("pt-BR",{minimumFractionDigits:1,maximumFractionDigits:1})+" unidades por habitante"
  :"Por habitante: indisponível";
 const health=$("health");
 health.textContent=s.pop?s.health+"%":"Indisponível";
 health.classList.toggle("health-unavailable",!s.pop);
 $("healthNote").textContent=s.pop?"Dos habitantes vivos neste momento":"Sem habitantes vivos";
 const balance=s.births-s.deaths;
 $("popChange").textContent=(balance>0?"+":"")+fmt(balance)+" desde a fundação (nascimentos − mortes)";
 reconcileSelection();updateEvents();updateInspector();updateInquiry();chart();
}
const saveStatus=$("saveStatus");saveStatus.setAttribute("role","status");
// Keep a restoration failure visible even after the next successful autosave.
const restoreNotice=loaded.status==="invalid"?"Falha ao restaurar o mundo salvo. Eden-01 foi iniciado. ":"";
function showSaveStatus(message){saveStatus.textContent=restoreNotice+message;}
function save(){showSaveStatus(Persistence.save(world)?"Salvo neste navegador":"Não foi possível salvar neste navegador. Exporte os dados para conservar o mundo.");}
function setRunning(val){
 if(yearAdvance)return;
 running=val;
 if(running)$("yearFeedback").hidden=true;
 $("playBtn").textContent=running?"Ⅱ":"▶";
 $("playBtn").setAttribute("aria-label",running?"Pausar":"Continuar");
 $("runText").textContent=running?"Em evolução":"Pausado";
 $("runDetail").textContent=running?"O mundo segue seu curso.":"Observe os detalhes sem pressa.";
 $("mapState").textContent=running?"SIMULAÇÃO AO VIVO":"SIMULAÇÃO PAUSADA";
 area.querySelector(".map-label").classList.toggle("paused",!running);
 if(!running)save();
}
function tick(){T.step(world);A.record(world);lastTick=performance.now();if(world.day%5===0)save();}
function yearControls(busy){
 [$("playBtn"),$("stepBtn"),$("yearBtn"),$("newBtn"),$("openArchive"),...D.querySelectorAll(".speed")].forEach(b=>b.disabled=busy);
 $("yearBtn").setAttribute("aria-busy",String(busy));
 $("yearBtn").textContent=busy?"Avançando…":"+ 1 ano";
}
function yearProgress(){
 $("yearProgress").value=yearAdvance.done;
 $("yearStatus").textContent=yearAdvance.done+" de 360 dias calculados.";
}
function finishYear(message){
 yearAdvance=null;accum=0;lastFrame=lastTick=performance.now();
 yearControls(false);update();draw(lastTick);setRunning(false);
 $("yearStatus").textContent=message;
}
function yearBatch(){
 try{
  // Bound both work and elapsed time; timers let painting and input run between batches.
  const started=performance.now();
  for(let n=0;n<12&&yearAdvance.done<360;n++){
   tick();yearAdvance.done++;
   if(performance.now()-started>=8)break;
  }
  yearProgress();update();draw(performance.now());
 }catch(error){
  const done=yearAdvance.done;
  finishYear("Avanço interrompido após "+done+" de 360 dias. O mundo está pausado.");
  throw error;
 }
 if(yearAdvance.done===360){finishYear("360 de 360 dias concluídos. O mundo está pausado.");return;}
 setTimeout(yearBatch,0);
}
function advanceYear(){
 if(yearAdvance||D.querySelector("dialog[open]"))return;
 setRunning(false);accum=0;yearAdvance={done:0};yearControls(true);
 $("yearFeedback").hidden=false;yearProgress();
 $("runText").textContent="Avançando 1 ano";
 $("runDetail").textContent="O mundo ficará pausado ao concluir os 360 dias.";
 setTimeout(yearBatch,0);
}
function frame(now){let dt=Math.min(150,now-lastFrame);lastFrame=now;if(running){accum+=dt*speed;let n=0;while(accum>=750&&n<7){tick();accum-=750;n++;}if(n&&now-lastDraw>120){update();lastDraw=now;}}if(now-lastDraw>200){update();lastDraw=now;}draw(now);requestAnimationFrame(frame);}
function reconcileSelection(){
 if(!world.towns.some(t=>t.id===selectedTown)){selectedTown=null;selectedPerson=null;}
 if(!world.people.some(p=>p.id===selectedPerson&&p.town===selectedTown))selectedPerson=null;
}
// Shared entry point for map, HTML lists and the annual ledger (Etapa 06).
// center locates even an empty town; focus moves keyboard context to the inquiry.
function selectTown(id,{center=false,focus=false}={}){
 const town=world.towns.find(t=>t.id===id);
 if(id!==null&&!town)return false;
 const previousTown=selectedTown;
 selectedTown=id;selectedPerson=null;
 if(id!==previousTown&&period.eventDay!=null)period={...period,eventDay:null};
 if(center&&town)centerTown(town);
 updateInspector();updateInquiry(true);chart();draw(performance.now());
 $("selectionStatus").textContent=town?town.name+" selecionado. "+(town.pop?fmt(town.pop)+" habitantes.":"Povoado desabitado."):"Visão geral de todos os povoados.";
 if(focus)$("focusName").focus({preventScroll:true});
 return true;
}
function centerTown(town){
 pan.x=(W/2-town.x-.5)*view.scale;pan.y=(H/2-town.y-.5)*view.scale;updateView();
}
function setZoom(v,x=view.w/2,y=view.h/2){const old=screenToMap(x,y);zoom=T.clamp(v,1,4);updateView();const p=mapPoint(old);pan.x+=x-p.x;pan.y+=y-p.y;const limX=Math.max(0,(W*view.scale-view.w)/2+view.w*.16),limY=Math.max(0,(H*view.scale-view.h)/2+view.h*.16);if(zoom===1){pan.x=0;pan.y=0;}else{pan.x=T.clamp(pan.x,-limX,limX);pan.y=T.clamp(pan.y,-limY,limY);}updateView();draw(performance.now());}
function targetTown(x,y){
 const label=mapLabels.find(b=>x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h);
 if(label)return label.town;
 return world.towns.filter(t=>t.pop||t.id===selectedTown).map(t=>({t,p:mapPoint(t)})).sort((a,b)=>Math.hypot(a.p.x-x,a.p.y-y)-Math.hypot(b.p.x-x,b.p.y-y)).find(a=>Math.hypot(a.p.x-x,a.p.y-y)<Math.max(22,view.scale*.8))?.t;
}
canvas.addEventListener("pointerdown",e=>{let r=canvas.getBoundingClientRect();drag={x:e.clientX,y:e.clientY,panX:pan.x,panY:pan.y,localX:e.clientX-r.left,localY:e.clientY-r.top,moved:false};canvas.setPointerCapture(e.pointerId);canvas.classList.add("dragging");});
canvas.addEventListener("pointermove",e=>{let r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;const mp=screenToMap(x,y);if(mp.x>=0&&mp.x<W&&mp.y>=0&&mp.y<H)$("coords").textContent="X "+Math.round(mp.x)+" · Y "+Math.round(mp.y);const tip=$("hoverTip");if(drag){if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>5)drag.moved=true;if(drag.moved&&zoom>1){pan.x=drag.panX+e.clientX-drag.x;pan.y=drag.panY+e.clientY-drag.y;pan.x=T.clamp(pan.x,-W*view.scale/2,W*view.scale/2);pan.y=T.clamp(pan.y,-H*view.scale/2,H*view.scale/2);updateView();}tip.hidden=true;}else{const s=targetTown(x,y);if(s){tip.innerHTML='<strong>'+esc(s.name)+'</strong>'+s.pop+' habitantes · '+fmt(s.food)+' alimentos';tip.hidden=false;tip.style.left=Math.max(4,Math.min(view.w-190,x+14))+"px";tip.style.top=Math.max(4,Math.min(view.h-60,y+10))+"px";}else tip.hidden=true;}});
canvas.addEventListener("pointerup",e=>{if(drag&&!drag.moved){let r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;const s=targetTown(x,y);selectTown(s?.id??null);}drag=null;canvas.classList.remove("dragging");$("hoverTip").hidden=true;});
canvas.addEventListener("pointercancel",()=>{drag=null;canvas.classList.remove("dragging");});canvas.addEventListener("pointerleave",()=>{$("hoverTip").hidden=true;$("coords").textContent=W+" × "+H+" células";});
canvas.addEventListener("wheel",e=>{e.preventDefault();let r=canvas.getBoundingClientRect();setZoom(zoom*(e.deltaY<0?1.14:.88),e.clientX-r.left,e.clientY-r.top);},{passive:false});
$("zoomIn").onclick=()=>setZoom(zoom*1.3);$("zoomOut").onclick=()=>setZoom(zoom/1.3);$("zoomReset").onclick=()=>{zoom=1;pan={x:0,y:0};updateView();draw(performance.now());};
$("playBtn").onclick=()=>setRunning(!running);$("stepBtn").onclick=()=>{if(yearAdvance)return;setRunning(false);tick();update();save();};
$("yearBtn").onclick=advanceYear;
D.querySelectorAll(".speed").forEach(b=>b.onclick=()=>{if(yearAdvance)return;speed=Number(b.dataset.speed);D.querySelectorAll(".speed").forEach(x=>x.classList.toggle("active",x===b));});
const layerButtons=D.querySelectorAll(".layer");
layerButtons.forEach(button=>button.onclick=()=>{
 layer=button.dataset.layer;
 layerButtons.forEach(item=>{
  item.classList.toggle("active",item===button);
  item.setAttribute("aria-pressed",String(item===button));
 });
 const legend=$("legend");
 if(layer==="food"){
  legend.innerHTML='<strong>Alimentos no terreno · % da capacidade local de cada célula</strong>'+
   foodBands.map(({color,label})=>'<span><i class="swatch" style="background:'+color+'"></i>'+label+'</span>').join("");
 }else if(layer==="territory"){
  legend.innerHTML='<strong>Entorno dos povoados · proximidade aos povoados ativos</strong><span><i class="swatch people"></i>Habitante</span>';
 }else{
  legend.innerHTML=terrainLegend;
 }
 draw(performance.now());
});
$("findings").onclick=e=>{
 const b=e.target.closest("[data-town],[data-locate],[data-chronicle],[data-person]");if(!b)return;
 if(b.dataset.town)selectTown(+b.dataset.town,{center:true,focus:true});
 else if(b.dataset.person){
  selectedPerson=Number(b.dataset.person);
  updateInspector();
  $("inspectTitle").focus();
 }
 else if(b.dataset.chronicle){
  clearEventFilters();
  eventTown.value=b.dataset.chronicle;
  renderEvents(true);
  eventTown.focus();
 }
 else{
  centerTown(world.towns.find(t=>t.id===selectedTown));
  draw(performance.now());
  canvas.scrollIntoView({block:"center"});
  canvas.focus({preventScroll:true});
 }
};
for(const select of eventFilters)select.onchange=()=>{
 if(eventFrom.value&&eventTo.value&&Number(eventFrom.value)>Number(eventTo.value)){
  if(select===eventFrom)eventTo.value=eventFrom.value;
  else eventFrom.value=eventTo.value;
 }
 renderEvents(true);
};
$("clearEvents").onclick=clearEventFilters;
$("mapToTown").onclick=$("chronicleToTown").onclick=()=>
 $(selectedPerson===null?"focusName":"inspectTitle").focus();
$("allTowns").onclick=()=>selectTown(null,{focus:true});
$("openArchive").onclick=openArchive;
$("closeArchive").onclick=()=>$("archive").close();
$("period").onchange=()=>{
 const year=archiveYear();
 showYears(year,year);renderArchive();
};
for(const select of comparisonSelects)select.onchange=renderComparison;
$("toggleLedger").onclick=()=>{
 const show=$("ledgerView").hidden;
 showLedger(show);
 (show?$("archiveScroll"):$("toggleLedger")).focus();
};
$("span").onchange=()=>setPeriod({...present(),span:Number($("span").value)});
$("fromYear").onchange=()=>{const first=Number($("fromYear").value);showYears(first,Math.max(first,Number($("toYear").value)));};
$("toYear").onchange=()=>{const last=Number($("toYear").value);showYears(Math.min(last,Number($("fromYear").value)),last);};
$("stripStart").oninput=()=>{
 const from=Number($("stripStart").value);
 setPeriod({from,to:Math.max(from,Number($("stripEnd").value)),cursor:null,custom:true});
};
$("stripEnd").oninput=()=>{
 const to=Number($("stripEnd").value);
 setPeriod({from:Math.min(to,Number($("stripStart").value)),to,cursor:null,custom:true});
};
$("windowBack").onclick=()=>moveWindow(-1);
$("windowForward").onclick=()=>moveWindow(1);
$("toPresent").onclick=()=>setPeriod(present());
$("cursor").addEventListener("input",()=>setCursor(Number($("cursor").value)));
// At the newest point a click or End changes no value, but still picks a date.
const pickCurrent=()=>setCursor(Number($("cursor").value));
$("cursor").addEventListener("click",pickCurrent);
$("cursor").addEventListener("keyup",e=>{if(["Enter","Home","End","PageUp","PageDown","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key))pickCurrent();});
$("history").addEventListener("pointerdown",e=>{scrubbing=true;$("history").setPointerCapture(e.pointerId);cursorFromPointer(e);});
$("history").addEventListener("pointermove",e=>{if(scrubbing)cursorFromPointer(e);});
for(const type of ["pointerup","pointercancel"])$("history").addEventListener(type,()=>{scrubbing=false;});
$("ledger").onclick=e=>{
 const b=e.target.closest("[data-town]");if(!b||!world.towns.some(s=>s.id===Number(b.dataset.town)))return;
 archiveTown=Number(b.dataset.town);$("archive").close();
};
$("archive").addEventListener("close",()=>{
 const town=archiveTown;archiveTown=null;
 accum=0;lastFrame=lastTick=performance.now();if(archiveRunning)setRunning(true);
 if(town!==null&&selectTown(town,{center:true,focus:true}))$("focusName").scrollIntoView({block:"nearest"});
 else $("openArchive").focus({preventScroll:true});
});
$("backBtn").onclick=()=>{
 const person=selectedPerson;
 selectedPerson=null;
 updateInspector();
 ($("findings").querySelector('[data-person="'+person+'"]')||$("focusName")).focus();
};
canvas.addEventListener("keydown",e=>{
 if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
  e.preventDefault();if(zoom===1)return;
  const shift=48;pan.x+=e.key==="ArrowLeft"?shift:e.key==="ArrowRight"?-shift:0;pan.y+=e.key==="ArrowUp"?shift:e.key==="ArrowDown"?-shift:0;
  pan.x=T.clamp(pan.x,-W*view.scale/2,W*view.scale/2);pan.y=T.clamp(pan.y,-H*view.scale/2,H*view.scale/2);updateView();draw(performance.now());
 }else if(e.key==="Escape"){e.preventDefault();selectTown(null);}
});
$("helpBtn").onclick=()=>$("helpDialog").showModal();$("closeHelp").onclick=$("doneHelp").onclick=()=>$("helpDialog").close();
let wasRunning=true;$("newBtn").onclick=()=>{if(yearAdvance)return;wasRunning=running;setRunning(false);$("seed").value=world.seed==="Eden-01"?"Eden-02":"Mundo-"+Math.floor(Math.random()*90000+10000);$("newDialog").showModal();};
$("randomSeed").onclick=()=>$("seed").value="Mundo-"+Math.random().toString(36).slice(2,9).toUpperCase();$("closeNew").onclick=e=>{e.preventDefault();$("newDialog").close();};$("cancelNew").onclick=()=>$("newDialog").close();
$("newDialog").addEventListener("close",()=>setRunning(wasRunning));
$("newForm").addEventListener("submit",e=>{e.preventDefault();if(yearAdvance)return;const seed=$("seed").value.trim();if(!seed)return;world=T.create(seed);A.record(world);period={...period,...present()};yearOptions=0;$("span").value=String(period.span);selectedTown=null;selectedPerson=null;zoom=1;pan={x:0,y:0};accum=0;lastTick=performance.now();$("yearFeedback").hidden=true;paintBase();updateView();resetEvents();lastInspector="";lastInquiry="";$("selectionStatus").textContent="";update();draw(performance.now());save();wasRunning=true;$("newDialog").close();});
$("exportBtn").onclick=()=>{update();const data=Persistence.exportData(world);let blob=new Blob([data.json],{type:"application/json"}),url=URL.createObjectURL(blob),a=D.createElement("a");a.href=url;a.download=data.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
window.addEventListener("beforeunload",save);window.addEventListener("pagehide",save);window.addEventListener("keydown",e=>{if(e.code==="Space"&&!["INPUT","BUTTON","SELECT"].includes(D.activeElement?.tagName)&&!eventList.contains(D.activeElement)&&!D.querySelector("dialog[open]")){e.preventDefault();setRunning(!running);}});
new ResizeObserver(()=>{resize();chart();}).observe(area);paintBase();resize();update();setRunning(true);
if(loaded.status==="new")save();
else showSaveStatus(loaded.status==="restored"?"Mundo restaurado deste navegador":loaded.status==="unavailable"?"Armazenamento indisponível neste navegador. Exporte os dados para conservar o mundo.":"O novo mundo ainda não foi salvo.");
requestAnimationFrame(frame);
})(typeof globalThis!=="undefined"?globalThis:this);
