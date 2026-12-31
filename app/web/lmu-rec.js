"use strict";
// ---------- Le Mans Ultimate recordings: lap times, fuel, virtual energy, tyres, ride heights and the setup of each run ----------
// Read by app/lmu.js from the game's own telemetry files. Lap times: only laps the game gave an official time count for the best and
// the average. Everything else (fuel, energy, tyres, ride heights) uses every full lap without a pit stop.
const LREC = {files:[], dir:null, name:null, rec:null, cmpName:"", cmp:null, err:""};
const LREC_W = ["Left front","Right front","Left rear","Right rear"];
const lrecSession = {P:"practice", Q:"qualifying", R:"race", W:"warm-up"};
function lrecLabel(f){
  const m=/^(.*)_([A-Z]+)\d*_(\d{4}-\d\d-\d\d)T(\d\d)_(\d\d)_(\d\d)Z\.duckdb$/i.exec(f.name); if (!m) return f.name.replace(/\.duckdb$/i,"");
  const d=new Date(`${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`);
  return `${m[1]}, ${lrecSession[m[2].toUpperCase()]||m[2]}, ${d.toLocaleDateString([], {day:"2-digit", month:"short"})} ${d.toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"})}`; }
const lrecNum = (v,d=1,unit="") => Number.isFinite(v) ? v.toFixed(d)+unit : "–";
const lrecTime = s => { if (!(s>0)) return "–"; const ms=Math.round(s*1000), m=Math.floor(ms/60000); return `${m}:${((ms-m*60000)/1000).toFixed(3).padStart(6,"0")}`; };
const lrecAvg = a => { const b=a.filter(Number.isFinite); return b.length ? b.reduce((x,y)=>x+y,0)/b.length : NaN; };
const lrecOut = (r,i) => r.laps.findIndex(l=>l.pit)===i && i===0;
const lrecKind = (r,l,i) => l.pit ? (lrecOut(r,i)?"out lap":"pit stop") : !l.whole ? "not finished" : l.time ? "" : "no official time";
function lrecSum(r){
  const timed=r.laps.filter(l=>l.time && !l.pit), full=r.laps.filter(l=>l.whole && !l.pit), last=r.laps[r.laps.length-1]||{};
  const fuel=lrecAvg(full.map(l=>l.fuel)), ve=lrecAvg(full.map(l=>l.ve)), hasVe=ve>0.05;   // cars without virtual energy record a flat line
  return {timed, full, fuel, ve, hasVe, best:timed.length?Math.min(...timed.map(l=>l.time)):NaN, avg:lrecAvg(timed.map(l=>l.time)), fuelLeft:last.fuelLeft, veLeft:last.veLeft,
    fuelLaps:fuel>0.05?last.fuelLeft/fuel:NaN, veLaps:hasVe?last.veLeft/ve:NaN}; }
// the recording only knows the entry ("Iron Lynx 2026 #61:LM"); the car's model is learned from the live garage
const lrecCar = r => { const m=(lmuKnown().__entries||{})[r.entry]; return m ? `${m} (${r.entry})` : r.entry||"Unknown car"; };
const lrecSetup = r => r && r.garage ? lmuFromLive({garage:r.garage, car:"", veh:"", setup:"", track:r.track}) : null;

const lrecGet = async name => { const r=await lmuCall("lmuRec", name); return r; };
async function lrecRefresh(){
  const L=await lmuCall("lmuRecs"); LREC.files=L.files; LREC.dir=L.dir; LREC.err="";
  if (!L.files.some(f=>f.name===LREC.name)) LREC.name=(L.files[0]||{}).name||null;
  if (!L.files.some(f=>f.name===LREC.cmpName)) LREC.cmpName="";
  LREC.rec=LREC.cmp=null;
  if (LREC.name) LREC.rec=await lrecGet(LREC.name);
  if (LREC.cmpName) LREC.cmp=await lrecGet(LREC.cmpName);
}
function lrecDraw(){
  const box=$("#lrecbox"), r=LREC.rec, C=LREC.cmp, head=`<h2>LMU recordings <small>Le Mans Ultimate: your own telemetry files</small></h2>`;
  const opts=(sel,none)=>(none?`<option value="">${none}</option>`:"")+LREC.files.map(f=>`<option value="${esc(f.name)}" ${f.name===sel?"selected":""}>${esc(lrecLabel(f))}</option>`).join("");
  const bar=`<div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><label>Recording <select id="lrecsrc">${opts(LREC.name)}</select></label>
    <label>Compare setup with <select id="lreccmp">${opts(LREC.cmpName,"nothing")}</select></label><button class="ghost" id="lrecref">Refresh</button></div>`;
  if (!LREC.dir){ box.innerHTML=head+(LREC.err?`<p class="bad">${esc(LREC.err)}</p>`:`<p class="muted">Le Mans Ultimate wasn't found in your Steam libraries on this PC.</p>`); return; }
  if (!LREC.files.length){ box.innerHTML=head+`<p class="muted">No recordings yet. In Le Mans Ultimate, turn on Settings → Extra → Automatically Record Telemetry, drive a few laps, leave the session, then press Refresh.</p><button class="ghost" id="lrecref">Refresh</button>`; lrecWire(); return; }
  if (!r){ box.innerHTML=head+bar+`<p class="${LREC.err?"bad":"muted"}">${esc(LREC.err||"Reading the recording…")}</p>`; lrecWire(); return; }
  const s=lrecSum(r), S=lrecSetup(r), tile=(k,v,n)=>`<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${n?`<div class="muted" style="font-size:12px">${n}</div>`:""}</div>`;
  const name=(l,i)=>{ const k=lrecKind(r,l,i); return `<td style="white-space:nowrap"><b>${lrecOut(r,i)?"Out":l.n}</b>${k&&!lrecOut(r,i)?` <span class="tag">${k}</span>`:""}</td>`; };
  const four=(a,d)=>LREC_W.map((_,w)=>`<td>${lrecNum((a||[])[w],d)}</td>`).join(""), avg4=(k,d)=>LREC_W.map((_,w)=>`<td><b>${lrecNum(lrecAvg(s.full.map(l=>(l[k]||[])[w])),d)}</b></td>`).join("");
  const table=(h,row,foot)=>`<div class="tablewrap"><table><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr>${r.laps.map((l,i)=>`<tr>${name(l,i)}${row(l,i)}</tr>`).join("")}${foot&&s.full.length>1?`<tr><td><b>Average, full laps</b></td>${foot}</tr>`:""}</table></div>`;
  const surf=(l,w)=>{ const a=[l.left,l.centre,l.right].map(x=>(x||[])[w]), o=w%2===0?a:[a[2],a[1],a[0]]; return o.map(v=>lrecNum(v,0)).join(" / "); };   // outside, centre, inside: a left tyre's outside edge is its left one
  const limit=Number.isFinite(s.veLaps)&&Number.isFinite(s.fuelLaps)?(s.veLaps<s.fuelLaps?"energy runs out first":"fuel runs out first"):"";
  box.innerHTML = head+bar+`
   <p style="margin:10px 0"><b>${esc(lrecCar(r))}</b> · ${esc(r.cls)} · ${esc(r.track)} · ${esc(r.session.toLowerCase())}${r.trackTemp!=null?` · track ${lrecNum(r.trackTemp,0)} °C, air ${lrecNum(r.airTemp,0)} °C`:""}${r.weather?` · ${esc(r.weather.toLowerCase())}`:""}</p>
   <div class="grid">${tile("Best lap",lrecTime(s.best),`${s.timed.length} lap${s.timed.length===1?"":"s"} with an official time`)}${tile("Average lap",s.timed.length>1?lrecTime(s.avg):"–",s.timed.length>1?"official times only":"needs 2 official times")}
     ${tile("Fuel per lap",s.fuel>0?lrecNum(s.fuel,2)+" L":"–",Number.isFinite(s.fuelLaps)?`${lrecNum(s.fuelLaps,1)} laps left at the end`:"")}
     ${s.hasVe?tile("Virtual energy per lap",lrecNum(s.ve,1)+"%",`${lrecNum(s.veLaps,1)} laps left at the end${limit?"; "+limit:""}`):""}</div>
   ${s.full.length<3?`<p class="muted">Only ${s.full.length} full lap${s.full.length===1?"":"s"} without a pit stop, so treat the averages as an early read.</p>`:""}
   <h3 style="margin:16px 0 6px">Laps</h3>
   ${table(["Lap","Time","Sector 1","Sector 2","Sector 3","Top speed","Fuel used","Fuel left",...(s.hasVe?["Energy used","Energy left"]:[])],
     l=>`<td>${l.time?`<b class="${l.time===s.best?"ok":""}">${lrecTime(l.time)}</b>`:l.whole?`<span class="muted" title="Timed by the app from the recording">≈ ${lrecTime(l.secs).slice(0,-2)}</span>`:"–"}</td>${[0,1,2].map(i=>`<td>${lrecNum((l.sectors||[])[i],1)}</td>`).join("")}
       <td>${lrecNum(l.vmax,0," km/h")}</td><td>${lrecNum(l.fuel,2," L")}</td><td>${lrecNum(l.fuelLeft,1," L")}</td>${s.hasVe?`<td>${lrecNum(l.ve,1,"%")}</td><td>${lrecNum(l.veLeft,1,"%")}</td>`:""}`)}
   <p class="muted" style="font-size:12px">A time with ≈ was measured by the app because the game gave that lap no official time. It stays out of the best and average lap; its fuel, energy, tyres and ride heights still count.</p>
   <h3 style="margin:16px 0 6px">Tyres: pressure <small class="muted" style="font-weight:400">average over the lap, kPa</small></h3>${table(["Lap",...LREC_W],l=>four(l.press,0),avg4("press",0))}
   <h3 style="margin:16px 0 6px">Tyres: carcass temperature <small class="muted" style="font-weight:400">average over the lap, °C</small></h3>${table(["Lap",...LREC_W],l=>four(l.carcass,0),avg4("carcass",0))}
   <h3 style="margin:16px 0 6px">Tyres: surface temperature <small class="muted" style="font-weight:400">outside / centre / inside edge, average over the lap, °C</small></h3>${table(["Lap",...LREC_W],l=>LREC_W.map((_,w)=>`<td>${surf(l,w)}</td>`).join(""))}
   <h3 style="margin:16px 0 6px">Tyres: wear <small class="muted" style="font-weight:400">% used in the lap, then % left at its end</small></h3>${table(["Lap",...LREC_W],l=>LREC_W.map((_,w)=>`<td>${lrecNum((l.wear||[])[w],2)} <span class="muted">(${lrecNum((l.tread||[])[w],1)} left)</span></td>`).join(""),avg4("wear",2))}
   <h3 style="margin:16px 0 6px">Ride height at speed <small class="muted" style="font-weight:400">average above 200 km/h, mm</small></h3>${table(["Lap",...LREC_W],l=>four(l.fast,1),avg4("fast",1))}
   <h3 style="margin:16px 0 6px">Lowest ride height <small class="muted" style="font-weight:400">the car is above this for 99% of the lap, mm</small></h3>${table(["Lap",...LREC_W],l=>four(l.low,1),avg4("low",1))}
   <h2 style="margin-top:22px">Setup on this run <small>${C?`differences from ${esc(lrecLabel({name:LREC.cmpName}))} are marked "vs"`:"as stored in the recording"}</small></h2>
   ${S?lmuSheet(S,lrecSetup(C)):`<p class="muted">This recording has no setup in it.</p>`}`;
  lrecWire();
}
function lrecWire(){
  const box=$("#lrecbox"), on=(q,ev,f)=>{ const e=box.querySelector(q); if (e) e[ev]=f; };
  const go=async f=>{ try { await f(); } catch(e){ LREC.err=e.message; } lrecDraw(); };
  on("#lrecref","onclick",()=>go(lrecRefresh));
  on("#lrecsrc","onchange",e=>{ const n=e.target.value; LREC.name=n; LREC.rec=null; LREC.err=""; lrecDraw(); go(async()=>{ const r=await lrecGet(n); if (LREC.name===n) LREC.rec=r; }); });
  on("#lreccmp","onchange",e=>go(async()=>{ const n=e.target.value; LREC.cmpName=n; LREC.cmp=null; const r=n?await lrecGet(n):null; if (LREC.cmpName===n) LREC.cmp=r; }));
}
async function renderLmuRec(){
  $("#lrecbox").innerHTML=`<h2>LMU recordings</h2><p class="muted">Reading your recordings…</p>`;
  try { await lrecRefresh(); } catch(e){ LREC.err=e.message; } lrecDraw();
}
