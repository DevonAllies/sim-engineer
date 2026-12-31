"use strict";
// ---------- Le Mans Ultimate setups: the live garage and .svm files, compare, and symptom -> exact clicks ----------
// Every setting is an index (0, 1, 2...) plus the text the garage shows for it. Which way each index runs was read from the
// game's own garage: camber 0 = most negative, toe up = more toe-in, springs / dampers / bars 0 = softest, brake bias up = rearward.
// [id, label, group, .svm section, .svm key, garage API key]; corner settings have one entry for all four wheels.
const LMU_CAR = [
  ["fwing","Front wing","Aero","FRONTWING","FWSetting","VM_FRONT_WING"], ["rwing","Rear wing","Aero","REARWING","RWSetting","VM_REAR_WING"],
  ["water","Water radiator","Aero","BODYAERO","WaterRadiatorSetting","VM_WATER_RADIATOR"], ["oil","Oil radiator","Aero","BODYAERO","OilRadiatorSetting","VM_OIL_RADIATOR"],
  ["ductF","Brake ducts, front","Aero","BODYAERO","BrakeDuctSetting","VM_BRAKE_DUCTS"], ["ductR","Brake ducts, rear","Aero","BODYAERO","BrakeDuctRearSetting","VM_BRAKE_DUCTS_REAR"],
  ["arbF","Front anti-roll bar","Bars and toe","SUSPENSION","FrontAntiSwaySetting","VM_FRONT_ANTISWAY"], ["arbR","Rear anti-roll bar","Bars and toe","SUSPENSION","RearAntiSwaySetting","VM_REAR_ANTISWAY"],
  ["toeF","Front toe-in","Bars and toe","SUSPENSION","FrontToeInSetting","VM_FRONT_TOEIN"], ["toeR","Rear toe-in","Bars and toe","SUSPENSION","RearToeInSetting","VM_REAR_TOEIN"],
  ...["Front","Rear"].flatMap(e=>[["Packer","packers","PACKERS"],["Spring","spring","SPRING"],["SlowBump","slow bump","SLOWBUMP"],["FastBump","fast bump","FASTBUMP"],["SlowRebound","slow rebound","SLOWREBOUND"],["FastRebound","fast rebound","FASTREBOUND"]]
    .map(([k,l,a])=>["third"+e+k, `${e} third ${l}`, "Third element", "SUSPENSION", `${e}3rd${k}Setting`, `VM_${e.toUpperCase()}_3RD_${a}`])),
  ["bias","Brake bias (front : rear)","Brakes and electronics","CONTROLS","RearBrakeSetting","VM_BRAKE_BALANCE"], ["migr","Brake migration","Brakes and electronics","CONTROLS","BrakeMigrationSetting","VM_BRAKE_MIGRATION"],
  ["brakeP","Brake pressure","Brakes and electronics","CONTROLS","BrakePressureSetting","VM_BRAKE_PRESSURE"], ["abs","ABS","Brakes and electronics","CONTROLS","AntilockBrakeSystemMapSetting","VM_ANTILOCKBRAKESYSTEMMAP"],
  ["tc","TC","Brakes and electronics","CONTROLS","TractionControlMapSetting","VM_TRACTIONCONTROLMAP"], ["tcCut","TC power cut","Brakes and electronics","CONTROLS","TCPowerCutMapSetting","VM_TRACTIONCONTROLPOWERCUTMAP"],
  ["tcSlip","TC slip angle","Brakes and electronics","CONTROLS","TCSlipAngleMapSetting","VM_TRACTIONCONTROLSLIPANGLEMAP"], ["steer","Steering lock","Brakes and electronics","CONTROLS","SteerLockSetting","VM_STEER_LOCK"],
  ["mix","Engine mixture","Engine and driveline","ENGINE","EngineMixtureSetting","VM_ENGINE_MIXTURE"], ["regen","Regen","Engine and driveline","ENGINE","RegenerationMapSetting","VM_REGEN_LEVEL"],
  ["motor","Electric motor map","Engine and driveline","ENGINE","ElectricMotorMapSetting","VM_ELECTRIC_MOTOR_MAP"],
  ["preload","Diff preload","Engine and driveline","DRIVELINE","DiffPreloadSetting","VM_DIFF_PRELOAD"], ["diffP","Diff power","Engine and driveline","DRIVELINE","DiffPowerSetting","VM_DIFF_POWER"],
  ["diffC","Diff coast","Engine and driveline","DRIVELINE","DiffCoastSetting","VM_DIFF_COAST"], ["final","Final drive","Engine and driveline","DRIVELINE","FinalDriveSetting","VM_GEAR_FINAL"],
  ["ratios","Gear set","Engine and driveline","DRIVELINE","RatioSetSetting","VM_RATIO_SET"],
  ["fuel","Fuel","Fuel and energy","GENERAL","FuelSetting","VM_FUEL_LEVEL"], ["ve","Virtual energy","Fuel and energy","GENERAL","VirtualEnergySetting","VM_VIRTUAL_ENERGY"],
];
const LMU_WHEEL = [["rh","Ride height","RideHeightSetting","RIDEHEIGHT"],["spring","Spring","SpringSetting","SPRING"],["packer","Packers","PackerSetting","PACKERS"],["camber","Camber","CamberSetting","CAMBER"],
  ["press","Tyre pressure","PressureSetting","PRESSURE"],["slowB","Slow bump","SlowBumpSetting","SLOWBUMP"],["fastB","Fast bump","FastBumpSetting","FASTBUMP"],["slowR","Slow rebound","SlowReboundSetting","SLOWREBOUND"],
  ["fastR","Fast rebound","FastReboundSetting","FASTREBOUND"],["tyre","Compound","CompoundSetting","COMPOUND"]];
const LMU_CORNERS = [["FL","Left front","FRONTLEFT"],["FR","Right front","FRONTRIGHT"],["RL","Left rear","REARLEFT"],["RR","Right rear","REARRIGHT"]];
// id -> {name, group, sec, key, api}
const LMU_KEYS = new Map();
for (const [id,name,group,sec,key,api] of LMU_CAR) LMU_KEYS.set(id, {name, group, sec, key, api});
for (const [id,name,key,api] of LMU_WHEEL) for (const [c,cn,sec] of LMU_CORNERS) LMU_KEYS.set(id+c, {name:`${name}, ${cn.toLowerCase()}`, group:"Corners", sec, key, api:`WM_${api}-W_${c}`});

const lmuCarKey = veh => { const m=/Vehicles[\\/]([^\\/]+)[\\/]/i.exec(veh||""); return m ? m[1] : ""; };
const lmuDead = t => /^\s*(n\/a|non-adjustable|fixed|0\.0n\/a|)\s*$/i.test(t||"");

// ---------- reading ----------
function lmuParse(text, rel){
  const vals=new Map(), raw={}; let sec="";
  for (const ln of text.split(/\r\n|\r|\n/)){
    const s=/^\[(\w+)\]/.exec(ln); if (s){ sec=s[1]; continue; }
    const m=/^(?:\/\/)?(\w+Setting)=(\d+)\/\/(.*)$/.exec(ln); if (m) raw[sec+"."+m[1]]={v:+m[2], t:m[3].trim()};
  }
  for (const [id,k] of LMU_KEYS){ const r=raw[k.sec+"."+k.key]; if (r) vals.set(id, r); }
  if (!vals.size) throw new Error("This doesn't look like an LMU setup");
  const cls=(/^VehicleClassSetting="([^"]*)"/m.exec(text)||[])[1]||"", veh=(/^\/\/VEH=(.*)$/m.exec(text)||[])[1]||"";
  return {src:"file", rel, text, vals, car:cls.replace(/_/g," "), carKey:lmuCarKey(veh), name:rel.replace(/\.svm$/i,"").split("\\").pop(), track:rel.includes("\\")?rel.split("\\")[0]:""};
}
function lmuFromLive(L){
  const vals=new Map(); if (L.entry && L.car) lmuEntry(L.entry, L.car, lmuCarKey(L.veh));
  for (const [id,k] of LMU_KEYS){ const g=L.garage[k.api]; if (g && g.available!==false) vals.set(id, {v:g.value, t:String(g.stringValue).trim(), n:g.maxValue}); }   // maxValue is the number of options: the last one is maxValue - 1
  return {src:"live", vals, car:L.car, carKey:lmuCarKey(L.veh), name:L.setup, track:L.track, unsaved:L.unsaved, fixed:L.fixed};
}
// what the game has told us per car: how many options each setting has, and the garage text of each index seen
function lmuKnown(){ try { return JSON.parse(localStorage.getItem("se.lmu.cars")||"{}"); } catch(e){ return {}; } }
// recordings only name the entry; remember which model it is ("Iron Lynx 2026 #61:LM" -> "Mercedes-AMG LMGT3")
function lmuEntry(entry, car, key){ const K=lmuKnown(), E=K.__entries=K.__entries||{}, Y=K.__keys=K.__keys||{}; if (E[entry]===car && Y[entry]===key) return; E[entry]=car; Y[entry]=key; try { localStorage.setItem("se.lmu.cars", JSON.stringify(K)); } catch(e){} }
function lmuLearn(S){
  if (!S.carKey) return; const K=lmuKnown(), C=K[S.carKey]=K[S.carKey]||{n:{}, t:{}}, was=JSON.stringify(C);
  for (const [id,x] of S.vals){ if (x.n) C.n[id]=x.n; if (!lmuDead(x.t) && !/^step \d+, was /.test(x.t) && !/^(fuel|ve)$/.test(id)) (C.t[id]=C.t[id]||{})[x.v]=x.t; }
  if (JSON.stringify(C)!==was) try { localStorage.setItem("se.lmu.cars", JSON.stringify(K)); } catch(e){}
}
const lmuCount = (S,id) => { const x=S.vals.get(id); return x && x.n || ((lmuKnown()[S.carKey]||{}).n||{})[id] || null; };
const lmuCan = (S,id) => { const x=S.vals.get(id), n=lmuCount(S,id); return !!x && !lmuDead(x.t) && (n==null || n>1); };
// the garage text at another index: only if this car has shown it
const lmuText = (S,id,v) => (((lmuKnown()[S.carKey]||{}).t||{})[id]||{})[v] || null;

// the text to expect at another index where every car seen so far steps the same: brake bias 0.25% rearward, ride height 1 mm up
function lmuGuess(S,id,v){ const x=S.vals.get(id), d=v-x.v, b=/^([\d.]+):([\d.]+)$/.exec(x.t), h=/^([\d.]+) cm$/.exec(x.t);
  if (id==="bias" && b) return `about ${(+b[1]-d*0.25).toFixed(1)}:${(+b[2]+d*0.25).toFixed(1)}`;
  return id.startsWith("rh") && h ? `about ${(+h[1]+d*0.1).toFixed(1)} cm` : null; }

// ---------- symptoms: [settings, steps, why] in the order to try them ----------
const lmuFr=x=>[x+"FL",x+"FR"], lmuRe=x=>[x+"RL",x+"RR"];
const LMU_SYM = [
 {id:"entry_us", g:"Corner entry", n:"Pushes on turn-in", fix:[[["bias"],2,"Brake bias rearward, if it pushes while you're still on the brakes"],[["arbF"],-1,"Softer front bar gives the front more grip"],[["preload"],"-p","Less preload lets the rear rotate off the throttle"],[lmuFr("slowB"),-1,"Softer front slow bump loads the front tyres sooner"],[["toeF"],-1,"A little more front toe-out for a sharper first bite"]]},
 {id:"entry_os", g:"Corner entry", n:"Loose on the brakes / turn-in", fix:[[["bias"],-2,"Brake bias forward"],[["preload"],"+p","More preload keeps the rear in line off the throttle"],[["arbR"],-1,"Softer rear bar gives the rear more grip"],[lmuRe("slowR"),-1,"Softer rear slow rebound keeps the rear tyres loaded"],[["toeR"],1,"More rear toe-in"]]},
 {id:"mid_us_slow", g:"Mid-corner", n:"Pushes in slow corners", fix:[[["arbF"],-1,"Softer front bar"],[lmuFr("spring"),-1,"Softer front springs for more front grip"],[["arbR"],1,"Or a stiffer rear bar"],[lmuFr("camber"),-2,"More front negative camber"]]},
 {id:"mid_os_slow", g:"Mid-corner", n:"Loose in slow corners", fix:[[["arbR"],-1,"Softer rear bar"],[lmuRe("spring"),-1,"Softer rear springs"],[["toeR"],1,"More rear toe-in"],[["arbF"],1,"Or a stiffer front bar"]]},
 {id:"mid_us_fast", g:"Mid-corner", n:"Pushes in fast corners", fix:[[lmuRe("rh"),2,"More rake: rear up"],[["rwing"],-1,"Less rear wing"],[lmuFr("rh"),-1,"Front down, if the floor isn't touching"]]},
 {id:"mid_os_fast", g:"Mid-corner", n:"Loose in fast corners", fix:[[["rwing"],1,"More rear wing"],[lmuRe("rh"),-2,"Less rake: rear down"],[["arbR"],-1,"Softer rear bar"]]},
 {id:"exit_us", g:"Corner exit", n:"Pushes on the throttle", fix:[[["arbF"],-1,"Softer front bar"],[["preload"],"-p","Less preload, so the locked rear doesn't push the car straight"],[lmuFr("slowR"),1,"Stiffer front slow rebound holds the nose down as you open the throttle"],[lmuRe("slowB"),1,"Stiffer rear slow bump, so the car squats less"]]},
 {id:"exit_os", g:"Corner exit", n:"Loose or wheelspin on the throttle", fix:[[["tc"],1,"One step more TC"],[["arbR"],-1,"Softer rear bar"],[lmuRe("slowB"),-1,"Softer rear slow bump for traction"],[lmuRe("spring"),-1,"Softer rear springs"],[["toeR"],1,"More rear toe-in"]]},
 {id:"lock_f", g:"Brakes", n:"Front tyres lock", fix:[[["bias"],2,"Brake bias rearward"],[["brakeP"],-4,"Less brake pressure"]]},
 {id:"lock_r", g:"Brakes", n:"Rear tyres lock", fix:[[["bias"],-2,"Brake bias forward"],[["brakeP"],-4,"Less brake pressure"],[["preload"],"+p","More preload steadies the rear wheels"]]},
 {id:"top", g:"Straights", n:"Slow on the straights", fix:[[["rwing"],-1,"Less rear wing"],[["toeR"],-1,"Less rear toe-in scrubs less speed"]]},
 {id:"scrape", g:"Bumps", n:"Scraping or bottoming at the front", fix:[[lmuFr("rh"),2,"Front up"],[lmuFr("packer"),2,"Thicker front packers stop the travel sooner"],[lmuFr("spring"),1,"Stiffer front springs"]]},
 {id:"scrape_r", g:"Bumps", n:"Scraping or bottoming at the rear", fix:[[lmuRe("rh"),2,"Rear up"],[lmuRe("packer"),2,"Thicker rear packers stop the travel sooner"],[lmuRe("spring"),1,"Stiffer rear springs"]]},
 {id:"kerbs", g:"Bumps", n:"Unsettled over kerbs", fix:[[[...lmuFr("fastB"),...lmuRe("fastB")],-1,"Softer fast bump"],[[...lmuFr("fastR"),...lmuRe("fastR")],-1,"Softer fast rebound"],[["arbF","arbR"],-1,"Softer bars front and rear"]]},
];
// what the published guides say about a car, by the game's vehicle folder
const LMU_NOTES = [
 [/^Mercedes_AMGGT3/, "Mercedes-AMG LMGT3", ["Slow-corner understeer is its main weakness: trail-brake into the corner to help the nose in.","Stable on the brakes, good over kerbs and strong in medium and fast corners; short of top speed."], "Coach Dave Academy", "https://coachdaveacademy.com/tutorials/lmu-mercedes-amg-gt3-evo-the-inside-line/"],
 [/^Ligier_JSP325/, "Ligier JS P325", ["Pedal force 85–91% with pedals; it takes a more rearward brake bias than the Ginetta.","Brake ducts: keep the tyres at 85–95 °C. Radiator covers: keep water and oil below 120 °C.","Use packers to stop it bottoming in one place without changing the ride height."], "official LMP3 quick setup guide", "https://lemansultimate.com/lmp3-quick-setup-guide/"],
 [/^Ginetta_G61/, "Ginetta G61-LT-P325 Evo", ["Pedal force 80–85% with pedals, and a neutral or more forward brake bias.","It's stiff and pushes in slow corners; best on flat tracks with medium and fast corners.","Brake ducts: keep the tyres at 85–95 °C. Radiator covers: keep water and oil below 120 °C."], "official LMP3 quick setup guide", "https://lemansultimate.com/lmp3-quick-setup-guide/"],
];
// one fix on this setup: the new index for each setting, or why it can't be done. Left and right move together.
function lmuFix(S, fix){
  const [ids,step,why]=fix, use=ids.filter(id=>lmuCan(S,id)); if (!use.length) return {why, off:"not adjustable on this car"};
  if (ids[0]==="toeF" && /^(Ligier_JSP325|Ginetta_G61)/.test(S.carKey)) return {why, off:"check the arrow in the game: the LMP3 guide has front toe running the other way"};
  const out=[]; let unknown=false;
  for (const id of use){ const v=S.vals.get(id).v, n=lmuCount(S,id);
    const d = typeof step==="number" ? step : (step==="+p"?1:-1)*(n>60?10:2);   // preload: some cars have about 120 fine steps, others a few coarse ones
    let to=Math.max(0, v+d); if (n) to=Math.min(n-1, to); else if (d>0) unknown=true;
    if (to!==v) out.push({id, from:v, to}); }
  return out.length ? {why, ch:out, unknown} : {why, off:"already at the end of its range"};
}
function lmuFixText(S, fx){
  const seen=new Set(), rows=[];
  for (const c of fx.ch){ const k=c.id.replace(/(F|R)[LR]$/,"$1"), wheel=k!==c.id, sig=k+c.from+">"+c.to; if (seen.has(sig)) continue; seen.add(sig);
    const same=wheel && fx.ch.filter(z=>z.id.replace(/(F|R)[LR]$/,"$1")===k).every(z=>z.from===c.from&&z.to===c.to);
    const nm=same ? LMU_WHEEL.find(w=>c.id.startsWith(w[0])&&c.id.length===w[0].length+2)[1]+(k.endsWith("F")?", both fronts":", both rears") : LMU_KEYS.get(c.id).name;
    const d=c.to-c.from, t=lmuText(S,c.id,c.to)||lmuGuess(S,c.id,c.to);
    rows.push(`<b>${esc(nm)}</b>: ${esc(S.vals.get(c.id).t)} → ${t?`<b>${esc(t)}</b> `:""}<span class="chg" style="padding:0 6px">${d>0?"+":"−"}${Math.abs(d)} step${Math.abs(d)===1?"":"s"}</span>`); }
  return rows.join("<br>");
}
// the file's own text with only the picked settings changed (a default that was commented out is switched on)
function lmuWrite(S, changes){
  const want=new Map(changes.map(c=>[LMU_KEYS.get(c.id).sec+"."+LMU_KEYS.get(c.id).key, c])); let sec="", done=0;
  const text=S.text.split(/(\r\n|\r|\n)/).map(ln=>{ const s=/^\[(\w+)\]/.exec(ln); if (s){ sec=s[1]; return ln; }
    const m=/^(?:\/\/)?(\w+Setting)=(\d+)\/\//.exec(ln), c=m && want.get(sec+"."+m[1]); if (!c) return ln;
    done++; return `${m[1]}=${c.to}//${c.t||lmuText(S,c.id,c.to)||`step ${c.to}, was ${S.vals.get(c.id).t.replace(/, was .*/,"")}`}`; }).join("");
  if (done!==changes.length) throw new Error("Not every setting was found in the file");
  return text;
}

// ---------- page ----------
const LMU = {files:[], dir:null, live:null, src:null, S:null, cmpSrc:"", cmp:null, sym:"entry_us", pick:new Map(), msg:"", timer:0, sig:""};
const lmuCall = async (fn,...a) => { const r=await window.se[fn](...a); if (r.error) throw new Error(r.error); return r.ok; };
async function lmuLoad(src){
  if (!src) return null;
  const S = src==="live" ? (LMU.live && lmuFromLive(LMU.live)) : lmuParse(await lmuCall("lmuRead", src), src);
  if (S) lmuLearn(S); return S;
}
async function lmuRefresh(){
  const [L,live]=await Promise.all([lmuCall("lmuList"), lmuCall("lmuLive")]);
  LMU.files=L.files; LMU.dir=L.dir; LMU.live=live; if (live) lmuLearn(lmuFromLive(live));
  const has=s=>s==="live"?!!live:L.files.some(f=>f.rel===s);
  if (!has(LMU.src)){ LMU.src=live?"live":(L.files[0]||{}).rel||null; LMU.pick.clear(); }
  if (LMU.cmpSrc && !has(LMU.cmpSrc)) LMU.cmpSrc="";
  LMU.S=await lmuLoad(LMU.src); LMU.cmp=await lmuLoad(LMU.cmpSrc);
}
function lmuOptions(sel, none){
  const by={}; for (const f of LMU.files){ const d=f.rel.includes("\\")?f.rel.split("\\")[0]:"Setups"; (by[d]=by[d]||[]).push(f); }
  return (none?`<option value="">${none}</option>`:"")+(LMU.live?`<option value="live" ${sel==="live"?"selected":""}>In the garage now: ${esc(LMU.live.car)}${LMU.live.setup?" · "+esc(LMU.live.setup):""}</option>`:"")
    +Object.entries(by).map(([d,l])=>`<optgroup label="${esc(d)}">${l.map(f=>`<option value="${esc(f.rel)}" ${f.rel===sel?"selected":""}>${esc(f.rel.split("\\").pop().replace(/\.svm$/i,""))}</option>`).join("")}</optgroup>`).join("");
}
function lmuCell(S, C, id){
  const x=S.vals.get(id), y=C&&C.vals.get(id); if (!x) return "–";
  const n=lmuCount(S,id), diff=y && (y.t!==x.t || (y.v!==x.v && !id.startsWith("tyre")));
  return `<span title="step ${x.v}${n?` of 0 to ${n-1}`:""}">${esc(x.t||String(x.v))}</span>${diff?` <b class="warn">vs ${esc(y.t||String(y.v))}</b>`:""}`;
}
function lmuSheet(S, C){
  const groups=[...new Set(LMU_CAR.map(k=>k[2]))];
  const corner=LMU_WHEEL.filter(([id])=>LMU_CORNERS.some(([c])=>lmuCan(S,id+c)||(C&&lmuCan(C,id+c))||id==="tyre"));
  return `<h3 style="margin:16px 0 6px">Corners</h3><div class="tablewrap"><table><tr><th></th>${LMU_CORNERS.map(c=>`<th>${c[1]}</th>`).join("")}</tr>
    ${corner.map(([id,n])=>`<tr><td><b>${n}</b></td>${LMU_CORNERS.map(([c])=>`<td>${lmuCell(S,C,id+c)}</td>`).join("")}</tr>`).join("")}</table></div>
   ${groups.map(g=>{ const l=LMU_CAR.filter(k=>k[2]===g && (lmuCan(S,k[0])||(C&&lmuCan(C,k[0])))); return l.length?`<h3 style="margin:16px 0 6px">${g}</h3><div class="tablewrap"><table>${l.map(k=>`<tr><td style="width:40%"><b>${k[1]}</b></td><td>${lmuCell(S,C,k[0])}</td></tr>`).join("")}</table></div>`:""; }).join("")}`;
}
function lmuPicked(){ const m=new Map(); for (const fx of LMU.pick.values()) for (const c of fx.ch) m.set(c.id, c); return [...m.values()]; }
function lmuDraw(){
  const box=$("#lmubox"), S=LMU.S, C=LMU.cmp;
  const head=`<h2>LMU setups <small>Le Mans Ultimate: the car in your garage and your saved setups</small></h2>`;
  if (!LMU.dir && !LMU.live){ box.innerHTML=head+`<p class="muted">Le Mans Ultimate wasn't found in your Steam libraries on this PC.</p>`; return; }
  if (!S){ box.innerHTML=head+`<p class="muted">No setups yet. Load a car in Le Mans Ultimate, or save a setup in its garage, then press Refresh.</p><button class="ghost" id="lmuref">Refresh</button>`; lmuWire(); return; }
  const sym=LMU_SYM.find(s=>s.id===LMU.sym), ranges=!!(lmuKnown()[S.carKey]||{n:{}}).n.rwing, other=C&&C.carKey!==S.carKey;
  const high=LMU_CORNERS.filter(([c])=>lmuCan(S,"press"+c) && S.vals.get("press"+c).v>0);
  const fixes=sym.fix.map((f,i)=>{ const fx=lmuFix(S,f), k=sym.id+i, block=S.src==="file"&&fx.unknown;
    if (fx.off) return `<li style="opacity:.5">${fx.why} <span class="tag">${fx.off}</span></li>`;
    return `<li style="margin:6px 0">${S.src==="file"?`<label><input type="checkbox" data-lfix="${i}" ${LMU.pick.has(k)?"checked":""} ${block?"disabled":""}> ${fx.why}</label>`:fx.why}<div style="margin-left:${S.src==="file"?22:0}px">${lmuFixText(S,fx)}${block?` <span class="tag">range not known yet</span>`:""}</div></li>`; }).join("");
  const n=lmuPicked().length;
  box.innerHTML = head+`
   <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap"><label>Setup <select id="lmusrc">${lmuOptions(LMU.src)}</select></label>
     <label>Compare with <select id="lmucmp">${lmuOptions(LMU.cmpSrc,"nothing")}</select></label><button class="ghost" id="lmuref">Refresh</button></div>
   <p style="margin:10px 0"><b>${esc(S.car||"Unknown car")}</b> · ${S.src==="live"?"live from the LMU garage":"LMU setup file"}${S.track?" · "+esc(S.track):""} · ${esc(S.name||"unnamed setup")}${S.unsaved?` <span class="tag">unsaved changes in the garage</span>`:""}${S.fixed?` <span class="tag">fixed-setup race</span>`:""}</p>
   ${other?`<p class="warn">These two setups are for different cars, so the numbers don't compare one to one.</p>`:""}
   ${high.length?`<p class="warn">Tyre pressure is above the garage minimum (${high.map(c=>c[1].toLowerCase()).join(", ")}). The lowest pressure gives the most grip.</p>`:""}
   ${!ranges?`<p class="muted">The app hasn't seen this car's setting ranges yet. Load the car in Le Mans Ultimate once with this page open and it learns them.</p>`:""}
   ${LMU_NOTES.filter(n=>n[0].test(S.carKey)).map(n=>`<div class="sugg p1"><span class="tag">${n[1]}</span><ul style="margin:6px 0 0 18px">${n[2].map(t=>`<li>${t}</li>`).join("")}</ul><p class="muted" style="font-size:12px;margin:6px 0 0">From the <a style="color:var(--us)" href="${n[4]}" target="_blank">${n[3]}</a></p></div>`).join("")}
   <h3 style="margin:16px 0 6px">What's the car doing?</h3>
   <div class="finder">${[...new Set(LMU_SYM.map(s=>s.g))].map(g=>`<div class="fgrp"><span class="muted">${g}</span>${LMU_SYM.filter(s=>s.g===g).map(s=>`<span class="chip ${s.id===LMU.sym?"on":""}" data-lsym="${s.id}">${s.n}</span>`).join("")}</div>`).join("")}</div>
   <div class="sugg p2" style="margin-top:8px"><h3 style="margin:0 0 4px">${sym.n}</h3><p style="margin:0">Try these in order, one at a time, with a few laps after each. This goes by what you feel. <button class="ghost" id="lmutorec" style="padding:2px 10px">See the changes your laps suggest</button></p>
     <ol style="margin:4px 0 0 20px">${fixes}</ol>
     ${S.src==="file"
       ? `<div class="row" style="gap:8px;align-items:center;margin-top:10px"><input id="lmuname" value="${esc(LMU.newName||S.name+" SE")}" style="width:240px"><button id="lmusave" ${n?"":"disabled"}>Save as a new setup</button><span class="muted" style="font-size:12px">${n?`${n} setting${n===1?"":"s"} changed; the original stays as it is`:"Tick a change first"}</span></div>`
       : `<p class="muted" style="margin:10px 0 0;font-size:12px">Make the change in the game's garage. To have the app write it for you, save the setup in the game first, then pick it above.</p>`}
     ${LMU.msg?`<p style="margin:8px 0 0">${esc(LMU.msg)}</p>`:""}</div>
   ${lmuSheet(S,C)}`;
  lmuWire();
}
function lmuWire(){
  const box=$("#lmubox"), on=(q,ev,f)=>{ const e=box.querySelector(q); if (e) e[ev]=f; };
  const go=async f=>{ try { await f(); } catch(e){ LMU.msg=e.message; } lmuDraw(); };
  on("#lmutorec","onclick",()=>{ view="lmurec"; render(); window.scrollTo(0,0); });
  on("#lmuref","onclick",()=>go(async()=>{ LMU.msg=""; await lmuRefresh(); }));
  on("#lmusrc","onchange",e=>go(async()=>{ const s=e.target.value, S=await lmuLoad(s); LMU.src=s; LMU.S=S; LMU.pick.clear(); LMU.msg=""; LMU.newName=""; }));
  on("#lmucmp","onchange",e=>go(async()=>{ const s=e.target.value, C=await lmuLoad(s); LMU.cmpSrc=s; LMU.cmp=C; }));
  on("#lmuname","oninput",e=>{ LMU.newName=e.target.value; });
  on("#lmusave","onclick",()=>go(async()=>{ const rel=await lmuCall("lmuSave", LMU.S.rel, LMU.newName||LMU.S.name+" SE", lmuWrite(LMU.S, lmuPicked()));
    LMU.cmpSrc=LMU.src; LMU.src=rel; LMU.pick.clear(); LMU.newName=""; await lmuRefresh(); LMU.msg=`Saved as ${rel}. Load it from the setup list in the game's garage.`; }));
  box.querySelectorAll("[data-lsym]").forEach(c=>c.onclick=()=>{ LMU.sym=c.dataset.lsym; LMU.pick.clear(); LMU.msg=""; lmuDraw(); });
  box.querySelectorAll("[data-lfix]").forEach(c=>c.onchange=()=>{ const i=+c.dataset.lfix, k=LMU.sym+i; if (c.checked) LMU.pick.set(k, lmuFix(LMU.S, LMU_SYM.find(s=>s.id===LMU.sym).fix[i])); else LMU.pick.delete(k); LMU.msg=""; lmuDraw(); });
}
async function renderLmu(){
  $("#lmubox").innerHTML=`<h2>LMU setups</h2><p class="muted">Looking for Le Mans Ultimate…</p>`;
  try { await lmuRefresh(); lmuDraw(); } catch(e){ $("#lmubox").innerHTML=`<h2>LMU setups</h2><p class="bad">${esc(e.message)}</p>`; }
  clearInterval(LMU.timer);
  LMU.timer=setInterval(async()=>{   // follow the garage while this page is open on it
    if (view!=="lmu"){ clearInterval(LMU.timer); return; } if (document.hidden || LMU.src!=="live") return;
    try { const L=await lmuCall("lmuLive"), sig=JSON.stringify(L); if (LMU.src!=="live" || sig===JSON.stringify(LMU.live)) return;
      const a=document.activeElement; if (a && a.closest("#lmubox select")) return;   // don't redraw under an open list
      if (L){ LMU.live=L; LMU.S=await lmuLoad("live"); LMU.pick.clear(); } else await lmuRefresh(); lmuDraw(); } catch(e){} }, 4000);
}
