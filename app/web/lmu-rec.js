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

// ---------- from the laps to setup changes ----------
// Limits in degrees of extra steering (see app/lmu-analyse.js). First values, set on a Mercedes LMGT3 at Le Mans: some push is normal in
// every car, and slow corners read less exactly, so they need a little more before it counts. Loose needs a slide seen, or a clearly negative reading.
const LREC_PUSH={fast:1.0, slow:1.2}, LREC_LOOSE=0.2;
// fixes that move grip forward at speed: not while the rear is loose in fast corners (and the other way round)
const LREC_FWD=[["rwing",-1],["rhRL",1],["rhFL",-1]];
function lrecFindings(r, s, S){
  const c=r.car, B=c&&c.balance, out=[], lapN=i=>{ const l=r.laps.find(x=>x.i===i); return l?l.n:"?"; }, deg=v=>`${v>=0?"+":"−"}${Math.abs(v).toFixed(1)}°`;
  if (B && c.laps) for (const [ph,sp,push,loose,name] of [["entry","fast","entry_us","entry_os","into fast corners"],["entry","slow","entry_us","entry_os","into slow corners"],["mid","fast","mid_us_fast","mid_os_fast","in the middle of fast corners"],
      ["mid","slow","mid_us_slow","mid_os_slow","in the middle of slow corners"],["exit","fast","exit_us","exit_os","out of fast corners"],["exit","slow","exit_us","exit_os","out of slow corners"]]){
    const b=B[ph+"_"+sp], sl=c.slides.filter(x=>!x.cold && x.phase===ph && x.fast===(sp==="fast")); if (!b || b.n<3) continue;
    const fr=lrecAvg(s.full.map(l=>lrecAvg((l.fast||[]).slice(0,2)))), rr=lrecAvg(s.full.map(l=>lrecAvg((l.fast||[]).slice(2,4))));
    const seen=`balance ${deg(b.us)} over ${b.n} corners`+(ph==="mid"&&sp==="fast"&&b.us>LREC_PUSH.fast&&fr>rr+3?`. At speed the front rides ${lrecNum(fr,0)} mm high and the rear only ${lrecNum(rr,0)} mm`:"");
    if (!c.coldOnly && ((b.us<LREC_LOOSE && sl.length) || b.us<-0.3)) out.push({sym:loose, side:"loose", sp, w:3+sl.length-b.us, t:`The rear is loose ${name}`, d:seen+(sl.length?`; ${sl.length===1?"a slide":sl.length+" slides"} caught at ${sl.slice(0,3).map(x=>`${(x.dist/1000).toFixed(1)} km on lap ${lapN(x.i)} (${x.v} km/h)`).join(", ")}`:"")});
    else if (b.us>LREC_PUSH[sp]) out.push({sym:push, side:"push", sp, w:b.us/LREC_PUSH[sp], t:`The front pushes ${name}`, d:seen}); }
  if (c && c.tc>0.15 && !out.some(f=>f.sym==="exit_os")) out.push({sym:"exit_os", side:"loose", sp:"slow", w:2, t:"TC is working hard out of corners", d:`active ${Math.round(c.tc*100)}% of the time on the throttle in corners`});
  for (const [a,b,sym,n] of [[0,1,"scrape","front"],[2,3,"scrape_r","rear"]]){ const low=lrecAvg(s.full.map(l=>Math.min((l.low||[])[a],(l.low||[])[b]))); if (low<5) out.push({sym, side:"", w:4, t:`The ${n} is close to the ground`, d:`down to ${lrecNum(low,1)} mm`}); }
  // the same symptom from two kinds of corner is one finding
  const one=[]; for (const f of out.sort((x,y)=>y.w-x.w)){ const o=one.find(z=>z.sym===f.sym); if (o) o.d+=`. ${f.t}: ${f.d}`; else one.push(f); }
  for (const f of one){ const looseFast=one.some(z=>z!==f && z.side==="loose" && z.sp==="fast"), pushFast=one.some(z=>z!==f && z.side==="push" && z.sp==="fast"), used=new Set();
    const others=one.filter(z=>z!==f).flatMap(z=>LMU_SYM.find(y=>y.id===z.sym).fix);
    f.fix=[]; f.held=0;
    for (const x of LMU_SYM.find(y=>y.id===f.sym).fix){ const [ids,step]=x, dir=typeof step==="number"?Math.sign(step):step==="+p"?1:-1;
      const clash=others.some(([i2,s2])=>i2[0]===ids[0] && (typeof s2==="number"?Math.sign(s2):s2==="+p"?1:-1)===-dir) || LREC_FWD.some(([id,d])=>id===ids[0] && (looseFast&&d===dir || pushFast&&d===-dir));
      const fx=lmuFix(S,x); if (fx.off) continue; if (clash) f.held++; else if (!used.has(ids[0])){ used.add(ids[0]); f.fix.push(fx); } } }
  return one; }
// GT3s and Hypercars: litres carried per % of energy. Carrying more than the car burns is dead weight; less and the fuel ends first.
function lrecRatio(s, S){
  const x=S.vals.get("fuel"), now=x&&/^\d\.\d\d$/.test(x.t)?+x.t:NaN; if (!s.hasVe || !(s.fuel>0) || !(now>0) || s.full.length<2) return null;
  const burn=s.fuel/s.ve, want=Math.ceil(burn*1.02*100)/100; return Math.abs(now-want)<0.015 ? null : {now, burn, want, steps:Math.round((want-now)*100)}; }
// tyres that slid while cold, or never got warm. LMU drivers put the best grip at about 80-90 C (not an official figure). Brake ducts are
// no answer: in the recordings the wheel rims stay cooler than the tyres, so no brake heat gets into them.
const LREC_WARM=80;
function lrecCold(r, s, S){
  const mean=l=>lrecAvg(l.carcass||[]), tops=r.laps.map(mean).filter(Number.isFinite), top=Math.max(...tops), lap=i=>r.laps.find(l=>l.i===i)||{}, sl=((r.car||{}).slides||[]).filter(x=>x.cold);
  if (!s.full.length || !tops.length || !(sl.length || top<LREC_WARM)) return null;
  const hot=r.laps.find(l=>mean(l)===top), toe=top<LREC_WARM?lmuFix(S,[["toeF"],-1,"More front toe-out scrubs the front tyres, which adds heat, and helps turn-in. It costs a little top speed and wear"]):{off:1};
  return {t:sl.length?"You slid on cold tyres":"The tyres don't get warm enough", d:`${sl.slice(0,3).map(x=>`Slide at ${(x.dist/1000).toFixed(1)} km on lap ${lap(x.i).n} (${x.v} km/h), tyres averaging ${lrecNum(mean(lap(x.i)),0)} °C that lap. `).join("")}Warmest lap: ${LREC_W.map((w,i)=>`${w.toLowerCase()} ${lrecNum(hot.carcass[i],0)}`).join(", ")} °C. LMU drivers aim for about 80–90 °C.`,
    b:`<p style="margin:0">This is mostly driving, not setup: work the tyres with throttle and steering from the out lap on, but leave a margin on the brakes until they're warm. Don't count on the brake ducts: in the runs checked so far the wheel rims stayed cooler than the tyres, so no brake heat reached them.</p>${toe.off?"":`<p style="margin:6px 0 0">Setup change you can try on its own: ${toe.why.charAt(0).toLowerCase()+toe.why.slice(1)}.</p><div style="margin:2px 0 0">${lmuFixText(S,toe)}</div>`}`}; }
// the setup to run next: the first fix of each finding, each setting once
function lrecNext(F){
  const out=[], used=new Set();
  for (const f of F){ const a=f.fix[0]; if (!a || a.ch.some(c=>used.has(c.id))) continue; a.ch.forEach(c=>used.add(c.id)); out.push({f, fx:a}); }
  return out; }
// write it as a setup file: a saved setup of the same car gives the file, the recording gives every value, then the changes go on top
async function lrecBase(r){
  const key=(lmuKnown().__keys||{})[r.entry]; if (!key) return {why:"Load this car in the game once with the LMU setups page open, so the app knows which setup files belong to it."};
  for (const f of (await lmuCall("lmuList")).files){ let P; try { P=lmuParse(await lmuCall("lmuRead", f.rel), f.rel); } catch(e){ continue; } if (P.carKey===key) return {P}; }
  return {why:"Save your setup once in the game's garage, under any name. Then come back and the app can write the new one for you."}; }
async function lrecSave(r, S, name){
  const {P, why}=await lrecBase(r); if (!P) throw new Error(why);
  const ch=new Map(); for (const [id,x] of S.vals){ const b=P.vals.get(id); if (b && b.v!==x.v && !/^(fuel|ve)$/.test(id)) ch.set(id, {id, from:b.v, to:x.v, t:x.t}); }
  for (const n of lrecNext(lrecFindings(r, lrecSum(r), S))) for (const c of n.fx.ch){ const b=P.vals.get(c.id); if (!b) throw new Error("The saved setup has no "+LMU_KEYS.get(c.id).name.toLowerCase()); if (b.v===c.to) ch.delete(c.id); else ch.set(c.id, {id:c.id, from:b.v, to:c.to}); }
  return lmuCall("lmuSave", P.rel, name, lmuWrite(P, [...ch.values()])); }
function lrecSuggest(r, s, S){
  if (!S) return ""; const c=r.car, warm=s.full.filter(l=>!l.cold).length, few=warm<5, C=lrecCold(r,s,S), F=lrecFindings(r,s,S), Q=lrecRatio(s,S), li=[];
  const high=LMU_CORNERS.filter(([k])=>lmuCan(S,"press"+k) && S.vals.get("press"+k).v>0);
  const card=(n,t,d,body)=>`<div class="sugg p${n===1?2:1}"><h3 style="margin:0 0 4px">${n}. ${t}</h3><p class="muted" style="margin:0 0 6px">${d}</p>${body}</div>`;
  let n=0; const next=lrecNext(F);
  if (C) li.push(card(++n, C.t, C.d, C.b));
  for (const f of F){ const [a,...more]=f.fix; n++;
    li.push(card(n, f.t, f.d+".", a ? `<p style="margin:0">${next.some(x=>x.f===f)?"":"After that, if it's still there: "}${a.why}</p><div style="margin:2px 0 0">${lmuFixText(S,a)}</div>${more.length?`<details class="info" data-keep><summary>If that isn't enough</summary>${more.slice(0,3).map(m=>`<p style="margin:6px 0">${m.why}<br>${lmuFixText(S,m)}</p>`).join("")}</details>`:""}`
      : `<p style="margin:0">${f.held?"Leave this for now: every fix for it would make the problem above worse. Drive again after the first change.":"No setting left on this car for it."}</p>`)); }
  if (high.length) li.push(card(++n,"Tyre pressure is above the minimum",high.map(k=>k[1].toLowerCase()).join(", ")+".","<p style=\"margin:0\">Set it to the garage minimum: the lowest pressure gives the most grip.</p>"));
  if (Q) li.push(card(++n, Q.steps<0?"You carry more fuel than the energy needs":"The fuel runs out before the energy", `You used ${lrecNum(Q.burn,2)} L for each 1% of virtual energy; the setup carries ${lrecNum(Q.now,2)}.`,
    `<p style="margin:0"><b>Fuel</b>: ${lrecNum(Q.now,2)} → <b>${lrecNum(Q.want,2)}</b>, ${Q.steps<0?`about ${Math.abs(Q.steps)} L lighter on a full tank`:"so both last the same"}. That keeps 2% spare. Fuel saving or pushing changes the ratio, so check it on a race run.</p>`));
  const need=!s.full.length ? "No full laps in this run, so there's nothing to judge yet." : !c||!c.balance ? "The balance couldn't be read from this recording." : !c.laps ? "No full lap without a pit stop in this run, so there are no balance changes from it." : "";
  return `<h2 style="margin-top:18px">Suggested changes <small>from your laps and the setup you drove</small></h2>
   ${need?`<p class="muted">${need}</p>`:few?`<p class="warn">${c.coldOnly?"Every full lap was on tyres still warming up, so this is only a first read: drive 5 more laps and look here again.</p>":`From ${warm} full lap${warm===1?"":"s"} on warm tyres, so it's a starting point: run it, then drive 5 laps and look here again.</p>`}`:""}
   ${next.length?`<div class="sugg p2" style="margin-bottom:10px"><h3 style="margin:0 0 6px">Run this next</h3>${next.map(x=>`<div style="margin:4px 0">${lmuFixText(S,x.fx)}<br><span class="muted" style="font-size:12px">${x.f.t}: ${x.fx.why.charAt(0).toLowerCase()+x.fx.why.slice(1)}</span></div>`).join("")}<p class="muted" style="margin:8px 0 0;font-size:12px">Leave everything else as it was on this run.</p>
     <div class="row" style="gap:8px;align-items:center;margin-top:8px"><input id="lrecname" value="${esc(LREC.newName||"SE next")}" style="width:200px"><button id="lrecsave">Write this setup for the game</button></div>${LREC.msg?`<p style="margin:8px 0 0">${esc(LREC.msg)}</p>`:""}</div><h3 style="margin:12px 0 6px">Why</h3>`:""}
   ${li.join("")||(need?"":`<p>Nothing stands out: balance, slides, TC, floor, pressures and fuel all look fine.</p>`)}
   ${F.length?`<p class="muted" style="font-size:12px" data-keep>Balance compares your steering with what each corner needs: higher means the front pushes, near zero or below means the rear is loose. Off-track moments and laps on cold tyres are left out${c.coldOnly?", except the warmest one here":""}. </p>`:""}`; }

const lrecGet = async name => { const r=await lmuCall("lmuRec", name); return r; };
async function lrecRefresh(){
  const L=await lmuCall("lmuRecs"), was=new Set(LREC.files.map(f=>f.name)); LREC.files=L.files; LREC.dir=L.dir; LREC.err="";
  // open the newest run with a full lap, also when a new one has appeared; a run of only an out lap has nothing to show
  if (!L.files.some(f=>f.name===LREC.name) || L.files.some(f=>!was.has(f.name))){
    const fresh=L.files.filter(f=>!was.has(f.name)).slice(0,6); let pick=null;
    for (const f of fresh) try { if ((await lrecGet(f.name)).laps.some(l=>l.whole)){ pick=f.name; break; } } catch(e){}
    if (pick || !L.files.some(f=>f.name===LREC.name)) LREC.name=pick||(L.files[0]||{}).name||null; }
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
  const name=(l,i,offs)=>{ const k=lrecKind(r,l,i); return `<td style="white-space:nowrap"><b>${lrecOut(r,i)?"Out":l.n}</b>${k&&!lrecOut(r,i)?` <span class="tag">${k}</span>`:""}${offs&&l.cold&&l.whole?' <span class="tag" title="tyres more than 5 °C below the warmest lap">cold tyres</span>':""}${!offs?"":((r.car||{}).offs||[]).filter(o=>o.i===l.i).map(o=>` <span class="tag" title="${o.wheels} wheels on grass, dirt or gravel">off at ${(o.dist/1000).toFixed(1)} km</span>`).join("")}</td>`; };
  const four=(a,d)=>LREC_W.map((_,w)=>`<td>${lrecNum((a||[])[w],d)}</td>`).join(""), avg4=(k,d)=>LREC_W.map((_,w)=>`<td><b>${lrecNum(lrecAvg(s.full.map(l=>(l[k]||[])[w])),d)}</b></td>`).join("");
  const table=(h,row,foot,offs)=>`<div class="tablewrap"><table><tr>${h.map(x=>`<th>${x}</th>`).join("")}</tr>${r.laps.map((l,i)=>`<tr>${name(l,i,offs)}${row(l,i)}</tr>`).join("")}${foot&&s.full.length>1?`<tr><td><b>Average, full laps</b></td>${foot}</tr>`:""}</table></div>`;
  const surf=(l,w)=>{ const a=[l.left,l.centre,l.right].map(x=>(x||[])[w]), o=w%2===0?a:[a[2],a[1],a[0]]; return o.map(v=>lrecNum(v,0)).join(" / "); };   // outside, centre, inside: a left tyre's outside edge is its left one
  const limit=Number.isFinite(s.veLaps)&&Number.isFinite(s.fuelLaps)?(s.veLaps<s.fuelLaps?"energy runs out first":"fuel runs out first"):"";
  box.innerHTML = head+bar+`
   <p style="margin:10px 0"><b>${esc(lrecCar(r))}</b> · ${esc(r.cls)} · ${esc(r.track)} · ${esc(r.session.toLowerCase())}${r.trackTemp!=null?` · track ${lrecNum(r.trackTemp,0)} °C, air ${lrecNum(r.airTemp,0)} °C`:""}${r.weather?` · ${esc(r.weather.toLowerCase())}`:""}</p>
   <div class="grid">${tile("Best lap",lrecTime(s.best),`${s.timed.length} lap${s.timed.length===1?"":"s"} with an official time`)}${tile("Average lap",s.timed.length>1?lrecTime(s.avg):"–",s.timed.length>1?"official times only":"needs 2 official times")}
     ${tile("Fuel per lap",s.fuel>0?lrecNum(s.fuel,2)+" L":"–",Number.isFinite(s.fuelLaps)?`${lrecNum(s.fuelLaps,1)} laps left at the end`:"")}
     ${s.hasVe?tile("Virtual energy per lap",lrecNum(s.ve,1)+"%",`${lrecNum(s.veLaps,1)} laps left at the end${limit?"; "+limit:""}`):""}</div>
   ${lrecSuggest(r,s,S)}
   <h3 style="margin:16px 0 6px">Laps</h3>
   ${table(["Lap","Time","Sector 1","Sector 2","Sector 3","Top speed","Fuel used","Fuel left",...(s.hasVe?["Energy used","Energy left"]:[])],
     l=>`<td>${l.time?`<b class="${l.time===s.best?"ok":""}">${lrecTime(l.time)}</b>`:l.whole?`<span class="muted" title="Timed by the app from the recording">≈ ${lrecTime(l.secs).slice(0,-2)}</span>`:"–"}</td>${[0,1,2].map(i=>`<td>${lrecNum((l.sectors||[])[i],1)}</td>`).join("")}
       <td>${lrecNum(l.vmax,0," km/h")}</td><td>${lrecNum(l.fuel,2," L")}</td><td>${lrecNum(l.fuelLeft,1," L")}</td>${s.hasVe?`<td>${lrecNum(l.ve,1,"%")}</td><td>${lrecNum(l.veLeft,1,"%")}</td>`:""}`,null,true)}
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
  on("#lrecref","onclick",()=>{ LREC.msg=""; go(lrecRefresh); });
  on("#lrecname","oninput",e=>{ LREC.newName=e.target.value; });
  on("#lrecsave","onclick",async()=>{ try { const rel=await lrecSave(LREC.rec, lrecSetup(LREC.rec), LREC.newName||"SE next"); LREC.msg=`Saved as ${rel}. Load it from the setup list in the game's garage.`; } catch(e){ LREC.msg=e.message; } lrecDraw(); });
  on("#lrecsrc","onchange",e=>{ const n=e.target.value; LREC.name=n; LREC.rec=null; LREC.err=""; LREC.msg=""; lrecDraw(); go(async()=>{ const r=await lrecGet(n); if (LREC.name===n) LREC.rec=r; }); });
  on("#lreccmp","onchange",e=>go(async()=>{ const n=e.target.value; LREC.cmpName=n; LREC.cmp=null; const r=n?await lrecGet(n):null; if (LREC.cmpName===n) LREC.cmp=r; }));
}
async function renderLmuRec(){
  $("#lrecbox").innerHTML=`<h2>LMU recordings</h2><p class="muted">Reading your recordings…</p>`;
  try { await lrecRefresh(); } catch(e){ LREC.err=e.message; } lrecDraw();
}
