/* LifeTrack app.js - vanilla, offline-first, no external deps */
'use strict';
const C=window.LifeCalc;
const LS={settings:'lifetrack.settings.v1',records:'lifetrack.records.v1',
  queue:'lifetrack.queue.v1',audit:'lifetrack.audit.v1',sync:'lifetrack.sync.v1'};
let settings=Object.assign(C.defaultSettings(),load(LS.settings,null)||{});
if(!settings.supabaseUrl){const d=C.defaultSettings();settings.supabaseUrl=d.supabaseUrl;settings.supabaseAnonKey=d.supabaseAnonKey;}
let records=load(LS.records,[])||[];
let queue=load(LS.queue,[])||[];
let audit=load(LS.audit,[])||[];
let syncState=load(LS.sync,{lastSync:null,session:null})||{lastSync:null,session:null};
let route='dashboard',searchQ='';
function load(k,f){try{const v=localStorage.getItem(k);return v?JSON.parse(v):f;}catch(e){return f;}}
function save(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){toast('Storage full: '+e.message);}}
function persist(){save(LS.settings,settings);save(LS.records,records);save(LS.queue,queue);
  save(LS.audit,audit);save(LS.sync,syncState);renderSyncPill();}
function uid(){return (crypto.randomUUID?crypto.randomUUID():
  'id-'+Date.now()+'-'+Math.random().toString(36).slice(2,10));}
function nowISO(){return new Date().toISOString();}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,c=>(
  {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function inr(v){return '₹'+Number(v||0).toLocaleString('en-IN',{maximumFractionDigits:0});}
function aed(v){return 'AED '+Number(v||0).toLocaleString('en-IN',{maximumFractionDigits:0});}
function toast(msg){const t=document.getElementById('toast');t.textContent=msg;
  t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600);}
function logAudit(action,detail){audit.unshift({id:uid(),at:nowISO(),action,detail});
  audit=audit.slice(0,300);}
function alive(col){return records.filter(r=>r.collection===col&&!r.deleted_at);}
function upsertRecord(rec){
  rec.updated_at=nowISO();if(!rec.id)rec.id=uid();
  const i=records.findIndex(r=>r.id===rec.id);
  if(i>=0)records[i]=rec;else records.push(rec);
  queue.push({id:uid(),recordId:rec.id,queued_at:nowISO()});
  logAudit(i>=0?'update':'create',rec.collection+' '+(rec.title||rec.name||rec.id));
  persist();return rec;
}
function deleteRecord(id){const r=records.find(x=>x.id===id);if(!r)return;
  r.deleted_at=nowISO();r.updated_at=nowISO();
  queue.push({id:uid(),recordId:id,queued_at:nowISO()});
  logAudit('delete',r.collection+' '+(r.title||r.name||id));persist();}
function downloadFile(name,content,mime){
  mime=mime||'application/json';
  if(window.AndroidBridge&&window.AndroidBridge.saveFile){
    const b64=btoa(unescape(encodeURIComponent(content)));
    window.AndroidBridge.saveFile(name,b64,mime);toast('Saved '+name);return;}
  const blob=new Blob([content],{type:mime});const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Downloaded '+name);
}
/* ---- Supabase sync (fetch REST + Auth, no SDK) ---- */
let syncing=false;
function supaConfigured(){return !!(settings.supabaseUrl&&settings.supabaseAnonKey);}
function renderSyncPill(){const p=document.getElementById('syncPill');if(!p)return;
  let label;
  if(syncing)label='Syncing…';
  else if(!navigator.onLine)label='Offline'+(queue.length?' · '+queue.length+' pending':'');
  else if(!supaConfigured())label='Local only';
  else if(queue.length)label=queue.length+' pending';
  else label='Synced';
  p.textContent=label;}
async function supaFetch(path,opts){
  opts=opts||{};const base=settings.supabaseUrl.replace(/\/+$/,'');
  const headers=Object.assign({'apikey':settings.supabaseAnonKey,
    'Content-Type':'application/json'},opts.headers||{});
  if(syncState.session&&syncState.session.access_token)
    headers['Authorization']='Bearer '+syncState.session.access_token;
  const res=await fetch(base+path,Object.assign({},opts,{headers}));
  const text=await res.text();let data=null;
  try{data=text?JSON.parse(text):null;}catch(e){data=text;}
  if(!res.ok)throw new Error((data&&data.message)||('HTTP '+res.status));
  return data;
}
async function supaSignIn(email,password){
  const data=await supaFetch('/auth/v1/token?grant_type=password',
    {method:'POST',body:JSON.stringify({email,password})});
  syncState.session={access_token:data.access_token,refresh_token:data.refresh_token,
    user_id:data.user&&data.user.id,email};persist();return data;
}
async function supaSignUp(email,password){
  const data=await supaFetch('/auth/v1/signup',
    {method:'POST',body:JSON.stringify({email,password})});
  if(data.access_token){syncState.session={access_token:data.access_token,
    refresh_token:data.refresh_token,user_id:data.user&&data.user.id,email};persist();}
  return data;
}
async function syncNow(){
  if(!supaConfigured()){toast('Add Supabase URL + publishable key in Settings first');go('settings');return;}
  if(!syncState.session){toast('Sign in in Settings → Supabase first');go('settings');return;}
  if(!navigator.onLine){toast('Offline — changes stay queued');renderSyncPill();return;}
  syncing=true;renderSyncPill();
  try{
    // push queued records (upsert, tombstones included)
    const ids=[...new Set(C.sortQueue(queue).map(q=>q.recordId))];
    const toPush=records.filter(r=>ids.includes(r.id)).map(r=>({
      id:r.id,user_id:syncState.session.user_id,collection:r.collection,
      payload:r,updated_at:r.updated_at,deleted_at:r.deleted_at||null}));
    if(toPush.length)await supaFetch('/rest/v1/records?on_conflict=id',{method:'POST',
      headers:{'Prefer':'resolution=merge-duplicates'},
      body:JSON.stringify(toPush)});
    queue=[];
    // pull since last sync, last-write-wins
    const since=syncState.lastSync?('&updated_at=gt.'+encodeURIComponent(syncState.lastSync)):'';
    const rows=await supaFetch('/rest/v1/records?select=*'+since+'&order=updated_at.asc');
    const incoming=(rows||[]).map(row=>Object.assign({},row.payload,
      {id:row.id,collection:row.collection,updated_at:row.updated_at,deleted_at:row.deleted_at}));
    records=C.mergeRecords(records,incoming).records;
    syncState.lastSync=nowISO();logAudit('sync','pushed '+toPush.length+', pulled '+incoming.length);
    persist();toast('Synced ✓');render();
  }catch(e){toast('Sync failed: '+e.message);}
  syncing=false;renderSyncPill();
}
window.addEventListener('online',renderSyncPill);
window.addEventListener('offline',renderSyncPill);
/* ---- navigation / shared UI ---- */
const NAV=[['dashboard','⌂ Home'],['transactions','⇄ Txns'],['income','↓ Income'],
['expenses','↑ Expenses'],['budget','▦ Budget'],['calendar','▤ Calendar'],
['goals','◎ Goals'],['networth','◈ Net Worth'],['waypoint','✈ Waypoint'],
['property','⌂ Property'],['marriage','♥ Marriage'],['emergency','⛨ Emergency'],
['relocation','➤ Relocation'],['compare','⇋ UAE vs Calicut'],['forecast','↗ Forecast'],
['insights','✦ Insights'],['reports','▧ Reports'],['settings','⚙ Settings']];
function go(r){route=r;render();window.scrollTo(0,0);}
function renderNav(){const html=NAV.map(([r,l])=>
  `<button class="${route===r?'active':''}" onclick="go('${r}')">${l}</button>`).join('');
  document.getElementById('sideNav').innerHTML=html;
  document.getElementById('bottomNav').innerHTML=html;}
function bar(pct,cls){return `<div class="bar ${cls||''}"><i style="width:${C.clamp(pct,0,100)}%"></i></div>`;}
function kpi(label,value,note){return `<div class="card"><div class="label">${label}</div>
  <div class="kpi">${value}</div><div class="note">${note||''}</div></div>`;}
function lineChart(values,color){
  if(!values.length)return '<p class="note">No data yet.</p>';
  const w=600,h=160,max=Math.max(...values,1),min=Math.min(...values,0);
  const pts=values.map((v,i)=>`${(i/(Math.max(1,values.length-1))*w).toFixed(1)},${(h-((v-min)/(max-min||1))*(h-20)-10).toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${color||'#0e9f6e'}" stroke-width="3" points="${pts}"/></svg>
  <div class="note">Min ${inr(min)} · Max ${inr(max)}</div>`;}
function barChart(pairs){
  const max=Math.max(...pairs.map(p=>Math.abs(p[1])),1);
  return pairs.map(([l,v])=>`<div class="row"><span>${esc(l)}</span><strong>${inr(v)}</strong></div>${bar(Math.abs(v)/max*100,v<0?'red':'')}`).join('');}
function openModal(html){document.getElementById('modalRoot').innerHTML=
  `<div class="overlay" onclick="if(event.target===this)closeModal()"><div class="modal">${html}</div></div>`;}
function closeModal(){document.getElementById('modalRoot').innerHTML='';}
/* Generic CRUD form: fields = [{key,label,type,options}] */
let formCtx=null;
function recordForm(collection,fields,existing,title,onSave){
  formCtx={collection,fields,existing:existing||{},onSave};
  const inputs=fields.map(f=>{const v=existing?existing[f.key]:f.default;
    if(f.type==='select')return `<div><label>${f.label}</label><select id="f_${f.key}">${
      f.options.map(o=>`<option ${o===v?'selected':''}>${o}</option>`).join('')}</select></div>`;
    if(f.type==='checkbox')return `<div><label><input type="checkbox" id="f_${f.key}" ${v?'checked':''} style="width:auto"> ${f.label}</label></div>`;
    return `<div><label>${f.label}</label><input id="f_${f.key}" type="${f.type||'text'}"
      value="${esc(v==null?'':v)}" ${f.step?`step="${f.step}"`:''}></div>`;}).join('');
  openModal(`<h2>${esc(title)}</h2><div class="form-grid">${inputs}</div>
    <div class="row"><button class="btn" onclick="submitForm()">Save</button>
    <button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
}
function submitForm(){const {collection,fields,existing,onSave}=formCtx;
  const rec=Object.assign({},existing,{collection});
  fields.forEach(f=>{const el=document.getElementById('f_'+f.key);
    rec[f.key]=f.type==='checkbox'?el.checked:(f.type==='number'?C.num(el.value):el.value);});
  if(onSave&&onSave(rec)===false)return;
  upsertRecord(rec);closeModal();toast('Saved');render();}
function delBtn(id){return `<button class="btn small danger" onclick="if(confirm('Delete this record?')){deleteRecord('${id}');render();}">Delete</button>`;}
function monthKey(d){return String(d||'').slice(0,7);}
function thisMonth(){return new Date().toISOString().slice(0,7);}
function txnINR(r){return C.num(r.amountINR!=null?r.amountINR:r.amount);}
/* ---- Dashboard ---- */
function viewDashboard(){
  const txns=alive('transactions'),m=thisMonth();
  const inc=txns.filter(r=>r.type==='income'&&monthKey(r.date)===m).reduce((s,r)=>s+txnINR(r),0);
  const exp=txns.filter(r=>r.type==='expense'&&monthKey(r.date)===m).reduce((s,r)=>s+txnINR(r),0);
  const wp=C.waypointSummary(records);
  const nw=C.netWorth(records,settings);
  const cash=nw.cash>0?nw.cash:settings.currentSavings;
  const em=C.emergencyStatus(allocFor('emergency')||Math.min(cash,settings.emergencyTarget),
    settings.emergencyTarget,settings.monthlyEssentials);
  const marriageSaved=allocFor('marriage');
  const months=C.monthsBetween(new Date(),settings.marriageDate);
  const upcoming=alive('calendar').filter(r=>r.date>=new Date().toISOString().slice(0,10))
    .sort((a,b)=>a.date.localeCompare(b.date)).slice(0,5);
  const last6=[];for(let i=5;i>=0;i--){const d=new Date();d.setMonth(d.getMonth()-i);
    const k=d.toISOString().slice(0,7);
    last6.push(txns.filter(r=>monthKey(r.date)===k)
      .reduce((s,r)=>s+(r.type==='income'?txnINR(r):-txnINR(r)),0));}
  return `<h1>Namaskaram, ${esc(settings.name)}</h1>
  <p class="sub">${esc(settings.currentRole)} → ${esc(settings.relocateTo)} (${settings.relocateYear}) ·
  UAE salary ${aed(settings.uaeSalaryAED)}/mo (food + accommodation provided), saving ${aed(settings.uaeSavingsLowAED)}–${aed(settings.uaeSavingsHighAED)}, ~${settings.uaeMonthsLeft} months left.
  AED rate ${inr(settings.aedRate)} <em>(estimate, editable)</em>. INR is primary.</p>
  <div class="grid">
    ${kpi('Cash / savings',inr(cash),'Starting savings '+inr(settings.currentSavings)+' · debts '+inr(settings.debts))}
    ${kpi('Net worth (excl. gold)',inr(nw.netWorth),'Gold '+settings.goldGrams+'g kept separate — never counted as cash')}
    ${kpi('This month',inr(inc-exp),'Income '+inr(inc)+' − expenses '+inr(exp))}
    ${kpi('Waypoint net profit',inr(wp.netProfit),'Revenue '+inr(wp.revenue)+' · costs '+inr(wp.costs)+' · pending '+inr(wp.pending))}
    ${kpi('Emergency fund',Math.round(em.pct)+'%','Target '+inr(em.effectiveTarget)+' · '+em.level)}
    ${kpi('Marriage Dec 2028',inr(marriageSaved)+' / '+inr(settings.marriageBudget),
      C.daysUntil(settings.marriageDate)+' days · need '+inr(C.requiredMonthly(settings.marriageBudget,marriageSaved,months))+'/mo')}
  </div>
  <div class="card"><h2>Last 6 months net cashflow</h2>${lineChart(last6)}</div>
  <div class="card"><h2>Upcoming (planned ≠ actual)</h2>${upcoming.length?upcoming.map(r=>
    `<div class="row"><span>${esc(r.date)} · ${esc(r.title)}</span><strong>${inr(r.amount)}</strong></div>`).join('')
    :'<p class="note">Nothing planned. Add items in Calendar.</p>'}</div>
  <div class="card"><h2>Key targets</h2>${barChart([
    ['SkyDays confirmed salary',settings.skyDaysConfirmed],
    ['Negotiation target (not confirmed)',settings.skyDaysNegotiation],
    ['Stretch target (not confirmed)',settings.skyDaysStretch],
    ['Waypoint net-profit target',settings.waypointTarget],
    ['Home EMI (est.)',C.emi(settings.loanAmount,settings.loanRatePct,settings.loanYears)]])}</div>`;
}
function allocFor(kind){const goals=alive('goals').filter(g=>g.kind===kind);
  const ids=goals.map(g=>g.id);
  return C.round2(alive('allocations').filter(a=>ids.includes(a.goalId))
    .reduce((s,a)=>s+C.num(a.amount),0));}
/* ---- Transactions / Income / Expenses ---- */
const TXN_FIELDS=[{key:'title',label:'Title'},{key:'type',label:'Type',type:'select',options:['income','expense','transfer']},
 {key:'category',label:'Category'},{key:'date',label:'Date',type:'date'},
 {key:'currency',label:'Currency',type:'select',options:['INR','AED']},
 {key:'amountOriginal',label:'Amount (in chosen currency)',type:'number'},
 {key:'aedRate',label:'AED→INR rate (frozen at record time)',type:'number',step:'0.01'},
 {key:'notes',label:'Notes'}];
function txnSave(rec){ // freeze AED rate + INR value at record time
  if(rec.currency==='AED'){if(!rec.aedRate)rec.aedRate=settings.aedRate;
    rec.amountINR=C.convertAED(rec.amountOriginal,rec.aedRate);}
  else rec.amountINR=C.num(rec.amountOriginal);
  rec.amount=rec.amountINR;return true;}
function editTxn(id){const r=records.find(x=>x.id===id);
  recordForm('transactions',TXN_FIELDS,r?Object.assign({},r):{date:new Date().toISOString().slice(0,10),
    currency:'INR',aedRate:settings.aedRate,type:'expense'},id?'Edit transaction':'Add transaction',txnSave);}
function txnTable(list){return list.length?`<table><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th></th></tr>${
  list.sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>`<tr>
  <td>${esc(r.date)}</td><td>${esc(r.title)}${r.demo?' <span class="tag">demo</span>':''}</td>
  <td>${esc(r.category)}</td><td class="${r.type==='income'?'pos':'neg'}">${r.type==='income'?'+':'−'}${inr(txnINR(r))}
  ${r.currency==='AED'?`<div class="note">${aed(r.amountOriginal)} @ ₹${r.aedRate} (frozen)</div>`:''}</td>
  <td><button class="btn small ghost" onclick="editTxn('${r.id}')">Edit</button>${delBtn(r.id)}</td></tr>`).join('')}</table>`
  :'<p class="note">No records yet.</p>';}
function viewTransactions(){return `<h1>Transactions</h1><p class="sub">AED amounts keep the rate frozen when recorded — later rate changes never rewrite history.</p>
  <button class="btn" onclick="editTxn()">＋ Add transaction</button>
  <div class="card">${txnTable(alive('transactions'))}</div>`;}
function viewIncome(){
  const items=alive('income');const m=thisMonth();
  const exp=items.filter(r=>monthKey(r.date)===m).reduce((s,r)=>s+C.num(r.expected),0);
  const rec=items.filter(r=>monthKey(r.date)===m).reduce((s,r)=>s+C.num(r.received),0);
  const a=C.incomeAchievement(exp,rec);
  return `<h1>Income</h1><p class="sub">Expected ≠ received. Only received money is real. SkyDays confirmed ${inr(settings.skyDaysConfirmed)}; ${inr(settings.skyDaysNegotiation)} negotiation and ${inr(settings.skyDaysStretch)} stretch are targets, never confirmed.</p>
  <div class="grid">${kpi('Expected (month)',inr(a.expected))}${kpi('Received',inr(a.received))}
  ${kpi('Pending',inr(a.pending))}${kpi('Achievement',a.pct+'%')}</div>${bar(a.pct)}
  <button class="btn" onclick="editIncome()">＋ Add income</button>
  <div class="card">${items.length?`<table><tr><th>Date</th><th>Source</th><th>Expected</th><th>Received</th><th>Status</th><th></th></tr>${
    items.map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.title)}</td><td>${inr(r.expected)}</td>
    <td>${inr(r.received)}</td><td><span class="tag">${esc(r.status||'')}</span></td>
    <td><button class="btn small ghost" onclick="editIncome('${r.id}')">Edit</button>${delBtn(r.id)}</td></tr>`).join('')}</table>`
    :'<p class="note">No income records yet.</p>'}</div>`;}
function editIncome(id){recordForm('income',[{key:'title',label:'Source'},
 {key:'date',label:'Date',type:'date'},{key:'expected',label:'Expected ₹',type:'number'},
 {key:'received',label:'Received ₹',type:'number'},
 {key:'status',label:'Status',type:'select',options:['expected','partial','received']}],
 records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),status:'expected'},
 id?'Edit income':'Add income');}
function viewExpenses(){const list=alive('transactions').filter(r=>r.type==='expense');
  const byCat={};list.forEach(r=>byCat[r.category||'Other']=(byCat[r.category||'Other']||0)+txnINR(r));
  return `<h1>Expenses</h1><p class="sub">Monthly essentials estimate ${inr(settings.monthlyEssentials)} · total estimate ${inr(settings.monthlyExpensesEstimate)} (editable in Settings).</p>
  <button class="btn" onclick="editTxn()">＋ Add expense</button>
  <div class="card"><h2>By category</h2>${barChart(Object.entries(byCat).sort((a,b)=>b[1]-a[1]))||'<p class="note">None yet.</p>'}</div>
  <div class="card">${txnTable(list)}</div>`;}
/* ---- Budget / Calendar / Goals ---- */
function viewBudget(){
  const pay=C.emi(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const exp=settings.monthlyExpensesEstimate;
  const scenarios=[['A — Confirmed base',settings.skyDaysConfirmed,settings.waypointTarget],
    ['B — Negotiation target (not confirmed)',settings.skyDaysNegotiation,settings.waypointTarget],
    ['C — Stretch target (not confirmed)',settings.skyDaysStretch,15000]];
  const alloc=C.allocationCheck(settings.currentSavings,alive('allocations'));
  return `<h1>Monthly Budget</h1><p class="sub">A: 50k+10k=60k · B: 60k+10k=70k · C: 65k+15k=80k. Waypoint figure is net profit, not revenue.</p>
  ${alloc.overAllocated?`<div class="alert red">⚠ Over-allocated: goal allocations ${inr(alloc.totalAllocated)} exceed available cash ${inr(alloc.availableCash)}. The same rupee cannot fund two goals.</div>`:''}
  ${scenarios.map(([label,sal,wp])=>{const b=C.budgetScenario(sal,wp,pay,exp);
    return `<div class="card"><h2>${label}</h2><table>
    <tr><td>Salary</td><td>${inr(b.salary)}</td></tr>
    <tr><td>Waypoint net profit</td><td>${inr(b.waypointProfit)}</td></tr>
    <tr><td><strong>Total income</strong></td><td><strong>${inr(b.income)}</strong></td></tr>
    <tr><td>Expenses (estimate)</td><td>−${inr(b.expenses)}</td></tr>
    <tr><td>Surplus before EMI</td><td class="${b.beforeEMI<0?'neg':'pos'}">${inr(b.beforeEMI)}</td></tr>
    <tr><td>Home EMI (est.)</td><td>−${inr(b.emi)} (${b.emiPctOfSalary}% of salary)</td></tr>
    <tr><td><strong>Surplus after EMI</strong></td><td class="${b.afterEMI<0?'neg':'pos'}"><strong>${inr(b.afterEMI)}</strong></td></tr>
    </table>${b.emiPctOfSalary>40?'<div class="alert amber">EMI exceeds 40% of salary in this scenario.</div>':''}</div>`;}).join('')}`;
}
function viewCalendar(){
  const today=new Date().toISOString().slice(0,10);
  const items=alive('calendar').sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const win=d=>items.filter(r=>{const dd=C.daysUntil(r.date);return dd>=0&&dd<=d;});
  const list=arr=>arr.length?arr.map(r=>`<div class="row"><span>${esc(r.date)} · ${esc(r.title)}
    <span class="tag">${esc(r.kind||'planned')}</span></span><span>${inr(r.amount)}
    <button class="btn small ghost" onclick="editCal('${r.id}')">Edit</button>${delBtn(r.id)}</span></div>`).join('')
    :'<p class="note">Nothing in this window.</p>';
  return `<h1>Calendar</h1><p class="sub">Planned ≠ actual. Calendar items never count as expenses until you record a real transaction. Today: ${today}</p>
  <button class="btn" onclick="editCal()">＋ Add planned item</button>
  <div class="card"><h2>Next 7 days</h2>${list(win(7))}</div>
  <div class="card"><h2>Next 15 days</h2>${list(win(15))}</div>
  <div class="card"><h2>Next 30 days</h2>${list(win(30))}</div>
  <div class="card"><h2>All planned</h2>${list(items)}</div>`;}
function editCal(id){recordForm('calendar',[{key:'title',label:'Title'},
 {key:'date',label:'Date',type:'date'},{key:'amount',label:'Planned amount ₹',type:'number'},
 {key:'kind',label:'Kind',type:'select',options:['bill','income','goal','travel','other']},
 {key:'notes',label:'Notes'}],records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10)},
 id?'Edit planned item':'Add planned item');}
function viewGoals(){
  const goals=alive('goals'),allocs=alive('allocations');
  const check=C.allocationCheck(settings.currentSavings,allocs);
  return `<h1>Savings Goals</h1><p class="sub">Allocations are exclusive — each rupee funds exactly one goal. Available cash ${inr(check.availableCash)} · allocated ${inr(check.totalAllocated)} · unallocated ${inr(check.unallocated)}.</p>
  ${check.overAllocated?'<div class="alert red">⚠ Over-allocated beyond available cash.</div>':''}
  <button class="btn" onclick="editGoal()">＋ Add goal</button>
  <button class="btn secondary" onclick="editAlloc()">＋ Allocate cash to a goal</button>
  ${goals.length?goals.map(g=>{const p=C.goalProgress(g,allocs);
    return `<div class="card"><div class="row"><h2>${esc(g.name)} <span class="tag">${esc(g.kind)}</span></h2>
    <span><button class="btn small ghost" onclick="editGoal('${g.id}')">Edit</button>${delBtn(g.id)}</span></div>
    <div class="kpi">${inr(p.allocated)} <small class="note">/ ${inr(p.target)} (${p.pct}%)</small></div>
    ${bar(p.pct)}<div class="note">Remaining ${inr(p.remaining)}${g.deadline?' · deadline '+esc(g.deadline):''}</div></div>`;}).join('')
  :`<div class="card"><p class="note">No goals yet. Suggested: Emergency ${inr(settings.emergencyTarget)}, Property down payment + charges, Marriage ${inr(settings.marriageBudget)}, Waypoint business fund, Investments.</p></div>`}
  <div class="card"><h2>Allocations</h2>${allocs.length?allocs.map(a=>{
    const g=goals.find(x=>x.id===a.goalId);
    return `<div class="row"><span>${esc(a.date||'')} → ${esc(g?g.name:'(deleted goal)')} ${esc(a.notes||'')}</span>
    <span>${inr(a.amount)} ${delBtn(a.id)}</span></div>`;}).join(''):'<p class="note">None yet.</p>'}</div>`;}
function editGoal(id){recordForm('goals',[{key:'name',label:'Goal name'},
 {key:'kind',label:'Kind',type:'select',options:['emergency','property','marriage','business','general','investments']},
 {key:'target',label:'Target ₹',type:'number'},{key:'deadline',label:'Deadline',type:'date'}],
 records.find(x=>x.id===id)||{},id?'Edit goal':'Add goal');}
function editAlloc(){const goals=alive('goals');
  if(!goals.length){toast('Create a goal first');return;}
  formCtx={collection:'allocations',fields:[],existing:{},onSave:null};
  openModal(`<h2>Allocate cash</h2><label>Goal</label><select id="allocGoal">${
    goals.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>
    <label>Amount ₹</label><input id="allocAmt" type="number">
    <label>Date</label><input id="allocDate" type="date" value="${new Date().toISOString().slice(0,10)}">
    <div class="row"><button class="btn" onclick="submitAlloc()">Allocate</button>
    <button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);}
function submitAlloc(){upsertRecord({collection:'allocations',
  goalId:document.getElementById('allocGoal').value,
  amount:C.num(document.getElementById('allocAmt').value),
  date:document.getElementById('allocDate').value});
  closeModal();toast('Allocated');render();}
/* ---- Net Worth ---- */
function viewNetWorth(){const nw=C.netWorth(records,settings);
  const assets=alive('assets'),liabs=alive('liabilities');
  return `<h1>Net Worth</h1><p class="sub">Assets − liabilities. Gold (${settings.goldGrams}g) is shown separately and never counted as cash. A planned property is not counted as an asset (no double-counting with its loan).</p>
  <div class="grid">${kpi('Assets (excl. gold/property)',inr(nw.assets))}
  ${kpi('Liabilities',inr(nw.liabilities))}${kpi('Net worth',inr(nw.netWorth))}
  ${kpi('Gold (separate)',nw.goldGrams+'g','Recorded value '+inr(nw.goldValueSeparate)+' — not in net worth above')}</div>
  <button class="btn" onclick="editAsset()">＋ Add asset</button>
  <button class="btn secondary" onclick="editLiab()">＋ Add liability</button>
  <div class="card"><h2>Assets</h2>${assets.length?assets.map(r=>`<div class="row">
    <span>${esc(r.name)} <span class="tag">${esc(r.kind)}</span>${r.kind==='gold'?' '+r.grams+'g':''}</span>
    <span>${inr(r.value)} <button class="btn small ghost" onclick="editAsset('${r.id}')">Edit</button>${delBtn(r.id)}</span></div>`).join('')
    :`<p class="note">None recorded. Starting savings ${inr(settings.currentSavings)}, debts ${inr(settings.debts)} (Settings). Add your bank/cash here to track live.</p>`}</div>
  <div class="card"><h2>Liabilities</h2>${liabs.length?liabs.map(r=>`<div class="row">
    <span>${esc(r.name)}</span><span>${inr(r.amount)} ${delBtn(r.id)}</span></div>`).join('')
    :'<p class="note">Debt-free 🎉 (₹0 as recorded).</p>'}</div>`;}
function editAsset(id){recordForm('assets',[{key:'name',label:'Name'},
 {key:'kind',label:'Kind',type:'select',options:['bank','cash','investment','gold','property','other']},
 {key:'value',label:'Value ₹',type:'number'},{key:'grams',label:'Grams (gold only)',type:'number'}],
 records.find(x=>x.id===id)||{},id?'Edit asset':'Add asset');}
function editLiab(id){recordForm('liabilities',[{key:'name',label:'Name'},
 {key:'amount',label:'Amount owed ₹',type:'number'}],
 records.find(x=>x.id===id)||{},id?'Edit liability':'Add liability');}
/* ---- Waypoint ---- */
function viewWaypoint(){const s=C.waypointSummary(records);const items=alive('waypoint');
  return `<h1>Waypoint Travel Ventures</h1>
  <p class="sub">Revenue ≠ profit ≠ transfer. Target: ${inr(settings.waypointTarget)}/month <strong>net profit</strong>.
  A transfer to personal money is not new income — it just moves realised profit.</p>
  <div class="grid">${kpi('Revenue (received)',inr(s.revenue))}${kpi('Costs',inr(s.costs))}
  ${kpi('Net profit',inr(s.netProfit),'Margin '+s.margin+'%')}
  ${kpi('Pending revenue',inr(s.pending),'Not profit until received')}
  ${kpi('Transferred to personal',inr(s.transferred))}
  ${kpi('Available to transfer',inr(s.availableToTransfer))}</div>
  <button class="btn" onclick="editWaypoint()">＋ Add revenue / cost</button>
  <button class="btn secondary" onclick="transferProfit()">Transfer profit to personal</button>
  <div class="card">${items.length?`<table><tr><th>Date</th><th>Title</th><th>Kind</th><th>Status</th><th>Amount</th><th></th></tr>${
    items.sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>`<tr><td>${esc(r.date)}</td>
    <td>${esc(r.title)}</td><td><span class="tag">${esc(r.kind)}</span></td><td>${esc(r.status||'')}</td>
    <td>${inr(r.amount)}</td><td><button class="btn small ghost" onclick="editWaypoint('${r.id}')">Edit</button>${delBtn(r.id)}</td></tr>`).join('')}</table>`
    :'<p class="note">No Waypoint records yet.</p>'}</div>`;}
function editWaypoint(id){recordForm('waypoint',[{key:'title',label:'Title'},
 {key:'date',label:'Date',type:'date'},
 {key:'kind',label:'Kind',type:'select',options:['revenue','cost']},
 {key:'status',label:'Status',type:'select',options:['received','pending','paid']},
 {key:'amount',label:'Amount ₹',type:'number'}],
 records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),status:'received'},
 id?'Edit Waypoint record':'Add Waypoint record');}
function transferProfit(){const s=C.waypointSummary(records);
  openModal(`<h2>Transfer realised profit</h2>
  <p class="note">Available: ${inr(s.availableToTransfer)} (net profit ${inr(s.netProfit)} − already transferred ${inr(s.transferred)}).
  This is a transfer, not income — it will not be double-counted.</p>
  <label>Amount ₹</label><input id="tpAmt" type="number">
  <div class="row"><button class="btn" onclick="submitTransfer()">Transfer</button>
  <button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);}
function submitTransfer(){const amt=C.num(document.getElementById('tpAmt').value);
  const check=C.canTransferProfit(C.waypointSummary(records),amt);
  if(!check.ok){toast(check.reason);return;}
  upsertRecord({collection:'waypoint',kind:'transfer',title:'Profit transfer to personal',
    date:new Date().toISOString().slice(0,10),amount:amt,status:'done'});
  closeModal();toast('Transferred (not counted as income)');render();}
/* ---- Property & Loan ---- */
function viewProperty(){
  const pay=C.emi(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const cash=C.cashRequiredForProperty(settings);
  const gap=C.fundingGap(cash.totalCash,settings.currentSavings,settings.familyGiftReceived);
  const stress=C.stressTests(settings);
  const amort=C.amortisation(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const yearly=amort.filter(r=>r.month%12===0);
  const checks=alive('checklist').filter(r=>r.list==='property');
  return `<h1>Property &amp; Loan</h1>
  <p class="sub">Ready-to-move home ${inr(settings.propertyPrice)} · loan ${inr(settings.loanAmount)} ·
  down payment ${inr(settings.downPayment)} · ${settings.loanRatePct}% / ${settings.loanYears} years (illustrative).
  Family gift ${inr(settings.familyGiftExpected)} is <strong>expected, not received</strong> — excluded from cash until received (${inr(settings.familyGiftReceived)} received).
  Stamp duty ${settings.stampDutyPct}% &amp; registration ${settings.registrationPct}% are <em>estimates</em> (editable in Settings).</p>
  <div class="grid">${kpi('EMI',inr(pay)+'/mo','Preferred '+inr(settings.emiPreferredLow)+'–'+inr(settings.emiPreferredHigh)+' · max '+inr(settings.emiMax))}
  ${kpi('LTV',C.ltv(settings.loanAmount,settings.propertyPrice)+'%')}
  ${kpi('Total cash required',inr(cash.totalCash),'Down '+inr(cash.downPayment)+' + stamp '+inr(cash.stampDuty)+' + registration '+inr(cash.registration)+' + other '+inr(cash.otherCharges))}
  ${kpi('Funding gap',inr(gap),'After current savings '+inr(settings.currentSavings)+' and received gift only')}</div>
  ${pay>settings.skyDaysConfirmed*0.4?`<div class="alert amber">⚠ EMI ${inr(pay)} is over 40% of confirmed salary ${inr(settings.skyDaysConfirmed)}. Consider a larger down payment, longer tenure, or waiting until income rises.</div>`:''}
  <div class="card"><h2>Stress tests</h2><table><tr><th>Scenario</th><th>Income</th><th>EMI</th><th>Expenses</th><th>Surplus</th><th>EMI %</th></tr>
  ${stress.map(s=>`<tr><td>${esc(s.label)}</td><td>${inr(s.income)}</td><td>${inr(s.emi)}</td>
  <td>${inr(s.expenses)}</td><td class="${s.surplus<0?'neg':'pos'}">${inr(s.surplus)}</td>
  <td class="${s.warn?'warn':''}">${s.emiPct}%${s.warn?' ⚠':''}</td></tr>`).join('')}</table></div>
  <div class="card"><h2>Amortisation (yearly snapshot)</h2>
  <table><tr><th>Year</th><th>Balance</th></tr>${yearly.map(r=>
    `<tr><td>${r.month/12}</td><td>${inr(r.balance)}</td></tr>`).join('')}</table></div>
  ${checklistCard('property',checks,'Property purchase checklist')}`;}
function checklistCard(list,items,title){
  const done=items.filter(r=>r.status==='done').length;
  const pct=items.length?Math.round(done/items.length*100):0;
  return `<div class="card"><h2>${title} — ${pct}% ready</h2>${bar(pct)}
  <button class="btn small" onclick="editCheck('${list}')">＋ Add item</button>
  ${items.length?items.map(r=>`<div class="row"><span>${r.status==='done'?'✅':'⬜'} ${esc(r.title)}
    <span class="tag">${esc(r.priority||'medium')}</span> <span class="note">${esc(r.deadline||'')}</span></span>
    <span><button class="btn small ghost" onclick="toggleCheck('${r.id}')">${r.status==='done'?'Reopen':'Done'}</button>
    <button class="btn small ghost" onclick="editCheck('${list}','${r.id}')">Edit</button>${delBtn(r.id)}</span></div>`).join('')
  :'<p class="note">No items yet.</p>'}</div>`;}
function editCheck(list,id){recordForm('checklist',[{key:'title',label:'Item'},
 {key:'status',label:'Status',type:'select',options:['todo','in-progress','done']},
 {key:'priority',label:'Priority',type:'select',options:['high','medium','low']},
 {key:'deadline',label:'Deadline',type:'date'}],
 records.find(x=>x.id===id)||{list,status:'todo',priority:'medium'},
 id?'Edit item':'Add item',rec=>{rec.list=list;return true;});}
function toggleCheck(id){const r=records.find(x=>x.id===id);
  r.status=r.status==='done'?'todo':'done';upsertRecord(r);render();}
/* ---- Marriage / Emergency / Relocation ---- */
function viewMarriage(){
  const saved=allocFor('marriage');
  const months=Math.max(0,C.monthsBetween(new Date(),settings.marriageDate));
  const req=C.requiredMonthly(settings.marriageBudget,saved,months);
  const cats=alive('marriageCats');
  const catTotal=cats.reduce((s,r)=>s+C.num(r.amount),0);
  const projected=saved+req*months;
  return `<h1>Marriage — Dec 2028</h1>
  <p class="sub">Budget ${inr(settings.marriageBudget)} (range ${inr(settings.marriageBudgetLow)}–${inr(settings.marriageBudgetHigh)}).
  Gold ${settings.goldGrams}g is held separately and never counted toward this cash budget.
  Plan from savings and income — no personal loans suggested.</p>
  <div class="grid">${kpi('Saved (allocated)',inr(saved))}${kpi('Days left',C.daysUntil(settings.marriageDate))}
  ${kpi('Required / month',inr(req),'Over ~'+months.toFixed(0)+' months')}
  ${kpi('Projection at that rate',inr(projected))}</div>
  ${bar(settings.marriageBudget?saved/settings.marriageBudget*100:0)}
  <button class="btn" onclick="editMarriageCat()">＋ Add budget category</button>
  <div class="card"><h2>Categories (planned ${inr(catTotal)})</h2>
  ${cats.length?cats.map(r=>`<div class="row"><span>${esc(r.title)}</span>
    <span>${inr(r.amount)} <button class="btn small ghost" onclick="editMarriageCat('${r.id}')">Edit</button>${delBtn(r.id)}</span></div>`).join('')
  :'<p class="note">e.g. Venue, catering, photography, clothing, jewellery (excl. existing gold), gifts, misc.</p>'}</div>
  <div class="card"><h2>Gold (separate)</h2><p>${settings.goldGrams}g held separately from cash savings. Not part of the ${inr(settings.marriageBudget)} cash target.</p></div>`;}
function editMarriageCat(id){recordForm('marriageCats',[{key:'title',label:'Category'},
 {key:'amount',label:'Planned ₹',type:'number'}],records.find(x=>x.id===id)||{},
 id?'Edit category':'Add category');}
function viewEmergency(){
  const saved=allocFor('emergency');
  const em=C.emergencyStatus(saved,settings.emergencyTarget,settings.monthlyEssentials);
  return `<h1>Emergency Fund</h1>
  <p class="sub">Target ${inr(settings.emergencyTarget)}, and dynamically 6 × monthly essentials (${inr(settings.monthlyEssentials)}) = ${inr(em.dynamicTarget)}. Effective target is the higher: ${inr(em.effectiveTarget)}.</p>
  <div class="alert ${em.level}">${em.level==='green'?'🟢 Fully funded.':em.level==='amber'?'🟠 Over halfway — keep going.':'🔴 Below half — prioritise this before big commitments.'}
  Saved ${inr(em.saved)} (${em.pct}%) · covers ~${em.monthsCovered} months of essentials.</div>
  ${bar(em.pct,em.level==='red'?'red':em.level==='amber'?'amber':'')}
  <div class="card"><p class="note">Allocate cash to an “emergency” goal in Goals to grow this. Keep it liquid and separate from property/marriage allocations.</p>
  <button class="btn" onclick="go('goals')">Go to Goals</button></div>`;}
function viewRelocation(){
  const items=alive('checklist').filter(r=>r.list==='relocation');
  return `<h1>Relocation — Ajman → Calicut (2027)</h1>
  <p class="sub">~${settings.uaeMonthsLeft} months left in UAE. UAE: ${aed(settings.uaeSalaryAED)}/mo, food + accommodation provided, saving ${aed(settings.uaeSavingsLowAED)}–${aed(settings.uaeSavingsHighAED)}/mo.
  Then SkyDays Calicut confirmed ${inr(settings.skyDaysConfirmed)}/mo (subject to written appointment).</p>
  ${checklistCard('relocation',items,'Relocation checklist')}`;}
/* ---- Compare / Forecast / Insights ---- */
function viewCompare(){const cmp=C.uaeVsCalicut(settings);
  return `<h1>UAE vs Calicut</h1>
  <p class="sub">Disposable savings comparison. UAE uses mid saving ${aed(settings.uaeMonthlySavingsMid)}/mo × ₹${settings.aedRate} (estimate).
  Calicut uses confirmed salary ${inr(settings.skyDaysConfirmed)} minus expenses estimate ${inr(settings.monthlyExpensesEstimate)}; Waypoint adds net-profit target only.</p>
  <div class="card"><table><tr><th>Scenario</th><th>/month</th><th>6 mo</th><th>12 mo</th><th>18 mo</th><th>24 mo</th></tr>
  ${Object.entries(cmp).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${inr(v.monthlyDisposable)}</td>
  ${[6,12,18,24].map(h=>`<td>${inr(v.horizons[h])}</td>`).join('')}</tr>`).join('')}</table></div>`;}
function viewForecast(){
  const names=[['conservative','Conservative'],['realistic','Realistic'],['optimistic','Optimistic']];
  return `<h1>Forecast — Jan 2027 to Dec 2028 (24 months)</h1>
  <p class="sub">Editable assumptions in Settings. Earliest property month respects keeping the emergency reserve ${inr(settings.emergencyTarget)} untouched.
  Cash needed for home purchase: ${inr(C.cashRequiredForProperty(settings).totalCash)}.</p>
  ${names.map(([key,label])=>{const f=C.forecast24(settings,key);
    const a=settings.forecast[key];
    return `<div class="card"><h2>${label}</h2>
    <p class="note">Salary ${inr(a.salary)} + Waypoint profit ${inr(a.waypointProfit)} − expenses ${inr(a.monthlyExpenses)} / month.
    Earliest feasible property month: <strong>${f.earliestPropertyMonth||'not within 24 months'}</strong></p>
    ${f.rows.some(r=>r.negative)?'<div class="alert red">⚠ Cash goes negative in this scenario.</div>':''}
    ${lineChart(f.rows.map(r=>r.cash))}
    <table><tr><th>Month</th><th>Net</th><th>Cash</th><th>After reserve</th></tr>
    ${f.rows.filter((r,i)=>i%3===2||i===0).map(r=>`<tr><td>${r.month}</td><td>${inr(r.net)}</td>
    <td class="${r.negative?'neg':''}">${inr(r.cash)}</td><td>${inr(r.disposable)}</td></tr>`).join('')}</table></div>`;}).join('')}`;}
function computeInsights(){
  const out=[];const pay=C.emi(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const em=C.emergencyStatus(allocFor('emergency'),settings.emergencyTarget,settings.monthlyEssentials);
  const alloc=C.allocationCheck(settings.currentSavings,alive('allocations'));
  const wp=C.waypointSummary(records);
  const months=Math.max(0,C.monthsBetween(new Date(),settings.marriageDate));
  const req=C.requiredMonthly(settings.marriageBudget,allocFor('marriage'),months);
  if(pay>settings.skyDaysConfirmed*0.4)out.push({id:'emi40',title:'EMI over 40% of confirmed salary',
    detected:'EMI '+inr(pay)+' vs salary '+inr(settings.skyDaysConfirmed),
    calc:Math.round(pay/settings.skyDaysConfirmed*100)+'% of salary',
    why:'Leaves little buffer if Waypoint income is zero.',
    action:'Increase down payment, extend tenure, or delay purchase until salary rises.'});
  if(em.level!=='green')out.push({id:'emergency',title:'Emergency fund not full',
    detected:inr(em.saved)+' of '+inr(em.effectiveTarget),calc:em.pct+'% funded',
    why:'A job gap or medical cost would force borrowing.',
    action:'Allocate to the emergency goal before property spending.'});
  if(alloc.overAllocated)out.push({id:'overalloc',title:'Goals over-allocated',
    detected:inr(alloc.totalAllocated)+' allocated vs '+inr(alloc.availableCash)+' cash',
    calc:'Excess '+inr(alloc.totalAllocated-alloc.availableCash),
    why:'The same rupee is promised twice.',action:'Reduce an allocation in Goals.'});
  if(wp.pending>0)out.push({id:'wp-pending',title:'Waypoint revenue pending',
    detected:inr(wp.pending)+' not yet received',calc:'Excluded from profit',
    why:'Pending revenue is not profit or cash.',action:'Follow up collection; do not spend it yet.'});
  if(req>0)out.push({id:'marriage-rate',title:'Marriage saving rate needed',
    detected:'Budget '+inr(settings.marriageBudget)+' by Dec 2028',
    calc:inr(req)+'/month for ~'+months.toFixed(0)+' months',
    why:'Starting late raises the monthly burden sharply.',
    action:'Set a monthly allocation to the marriage goal.'});
  if(settings.familyGiftReceived===0&&settings.familyGiftExpected>0)out.push({id:'gift',
    title:'Family gift not yet received',detected:inr(settings.familyGiftExpected)+' expected',
    calc:'Counted as ₹0 cash',why:'Expected money cannot pay a down payment.',
    action:'Plan the purchase to work without it; treat receipt as a bonus.'});
  return out;
}
function viewInsights(){
  const dismissed=new Set(alive('insights').filter(r=>r.status!=='open').map(r=>r.insightId));
  const items=computeInsights().filter(i=>!dismissed.has(i.id));
  return `<h1>Insights</h1><p class="sub">Rule-based checks on your own numbers.</p>
  ${items.length?items.map(i=>`<div class="card"><h2>${esc(i.title)}</h2>
    <p><strong>Detected:</strong> ${esc(i.detected)}<br><strong>Calculation:</strong> ${esc(i.calc)}<br>
    <strong>Why it matters:</strong> ${esc(i.why)}<br><strong>Action:</strong> ${esc(i.action)}</p>
    <button class="btn small" onclick="markInsight('${i.id}','done')">Complete</button>
    <button class="btn small ghost" onclick="markInsight('${i.id}','dismissed')">Dismiss</button></div>`).join('')
  :'<div class="card"><p>✅ No open insights. Nice work.</p></div>'}`;}
function markInsight(id,status){upsertRecord({collection:'insights',insightId:id,status,
  date:new Date().toISOString().slice(0,10)});render();}
/* ---- Reports ---- */
function viewReports(){
  const m=thisMonth();const txns=alive('transactions').filter(r=>monthKey(r.date)===m);
  const inc=txns.filter(r=>r.type==='income').reduce((s,r)=>s+txnINR(r),0);
  const exp=txns.filter(r=>r.type==='expense').reduce((s,r)=>s+txnINR(r),0);
  const wp=C.waypointSummary(records);
  return `<h1>Reports</h1><p class="sub">Monthly summary for ${m}. Use Print → Save as PDF for a PDF copy.</p>
  <div class="card"><h2>Monthly summary</h2><table>
  <tr><td>Income recorded</td><td>${inr(inc)}</td></tr>
  <tr><td>Expenses recorded</td><td>${inr(exp)}</td></tr>
  <tr><td>Net</td><td>${inr(inc-exp)}</td></tr>
  <tr><td>Waypoint net profit (all time)</td><td>${inr(wp.netProfit)}</td></tr>
  <tr><td>Net worth excl. gold</td><td>${inr(C.netWorth(records,settings).netWorth)}</td></tr>
  <tr><td>Savings (settings)</td><td>${inr(settings.currentSavings)}</td></tr></table></div>
  <button class="btn" onclick="exportCSV()">Export transactions CSV</button>
  <button class="btn secondary" onclick="window.print()">Print / Save PDF</button>
  <button class="btn ghost" onclick="exportBackup()">Export backup JSON</button>`;}
function exportCSV(){downloadFile('lifetrack-transactions.csv',
  C.transactionsToCSV(records),'text/csv');}
function exportBackup(){downloadFile('lifetrack-backup.json',
  JSON.stringify(C.makeBackup(settings,records),null,2),'application/json');
  logAudit('backup-export','');persist();}
/* ---- Settings / backup / demo ---- */
const SETTING_FIELDS=[
 ['name','Name','text'],['currentSavings','Current savings ₹','number'],
 ['debts','Debts ₹','number'],['uaeSalaryAED','UAE salary AED/mo','number'],
 ['uaeSavingsLowAED','UAE saving low AED','number'],['uaeSavingsHighAED','UAE saving high AED','number'],
 ['uaeMonthlySavingsMid','UAE saving mid AED','number'],['uaeMonthsLeft','UAE months left','number'],
 ['skyDaysConfirmed','SkyDays CONFIRMED salary ₹','number'],
 ['skyDaysNegotiation','Negotiation target ₹ (not confirmed)','number'],
 ['skyDaysStretch','Stretch target ₹ (not confirmed)','number'],
 ['waypointTarget','Waypoint net-profit target ₹/mo','number'],
 ['marriageDate','Marriage date','date'],['marriageBudget','Marriage budget ₹','number'],
 ['marriageBudgetLow','Marriage budget low ₹','number'],['marriageBudgetHigh','Marriage budget high ₹','number'],
 ['goldGrams','Gold grams (separate, never cash)','number'],
 ['propertyPrice','Property price ₹','number'],['loanAmount','Loan amount ₹','number'],
 ['downPayment','Down payment ₹','number'],
 ['familyGiftExpected','Family gift EXPECTED ₹ (not cash)','number'],
 ['familyGiftReceived','Family gift RECEIVED ₹','number'],
 ['loanRatePct','Loan rate % (illustrative)','number'],['loanYears','Loan years','number'],
 ['emiPreferredLow','EMI preferred low ₹','number'],['emiPreferredHigh','EMI preferred high ₹','number'],
 ['emiMax','EMI max ₹','number'],['emergencyTarget','Emergency target ₹','number'],
 ['aedRate','AED→INR rate (estimate)','number'],
 ['stampDutyPct','Stamp duty % (estimate)','number'],
 ['registrationPct','Registration % (estimate)','number'],
 ['propertyOtherCharges','Property other charges ₹ (estimate)','number'],
 ['monthlyExpensesEstimate','Monthly expenses estimate ₹','number'],
 ['monthlyEssentials','Monthly essentials ₹','number']];
function viewSettings(){
  return `<h1>Settings</h1><p class="sub">All defaults are editable. Targets stay labelled as targets — never confirmed income.
  Estimates (AED rate, stamp duty, registration) are labelled estimates.</p>
  <div class="card"><h2>Your numbers</h2><div class="form-grid">
  ${SETTING_FIELDS.map(([k,l,t])=>`<div><label>${l}</label>
    <input id="s_${k}" type="${t}" value="${esc(settings[k])}"></div>`).join('')}
  </div><h3>Forecast assumptions (salary / Waypoint profit / expenses per month)</h3>
  <div class="form-grid">${['conservative','realistic','optimistic'].map(sc=>
    ['salary','waypointProfit','monthlyExpenses'].map(f=>
    `<div><label>${sc} ${f}</label><input id="fc_${sc}_${f}" type="number"
     value="${settings.forecast[sc][f]}"></div>`).join('')).join('')}</div>
  <button class="btn" onclick="saveSettings()">Save settings</button></div>
  <div class="card"><h2>Supabase sync (optional)</h2>
  <p class="note">Stored on this device only. Paste your project URL and <strong>anon/public key</strong> —
  never the service_role key or database password. App works fully local-only without this.</p>
  <label>Project URL</label><input id="supaUrl" value="${esc(settings.supabaseUrl)}" placeholder="https://xxxx.supabase.co">
  <label>Publishable / anon key (preconfigured, editable)</label><input id="supaKey" type="password" value="${esc(settings.supabaseAnonKey)}">
  <button class="btn" onclick="saveSupa()">Save Supabase config</button>
  <label>Email</label><input id="supaEmail" type="email" value="${esc(syncState.session?syncState.session.email||'':'')}">
  <label>Password</label><input id="supaPass" type="password">
  <div class="row"><button class="btn secondary" onclick="doSignIn()">Sign in</button>
  <button class="btn ghost" onclick="doSignUp()">Create account</button>
  <button class="btn" onclick="syncNow()">Sync now</button></div>
  <p class="note">Status: ${syncState.session?'signed in as '+esc(syncState.session.email||''):'not signed in'} ·
  last sync ${esc(syncState.lastSync||'never')} · ${queue.length} pending</p></div>
  <div class="card"><h2>Backup</h2>
  <button class="btn" onclick="exportBackup()">Export backup JSON</button>
  <button class="btn secondary" onclick="exportCSV()">Export transactions CSV</button>
  <label>Import backup JSON</label><input type="file" id="importFile" accept=".json,application/json"
    onchange="previewImport(this)"><div id="importPreview"></div></div>
  <div class="card"><h2>Demo data</h2>
  <p class="note">Clearly labelled demo records, removable in one tap. Never mixed silently with real data.</p>
  <button class="btn ghost" onclick="loadDemo()">Load demo data</button>
  <button class="btn danger" onclick="removeDemo()">Remove demo data</button></div>
  <div class="card"><h2>Audit log</h2>${audit.length?audit.slice(0,40).map(a=>
    `<div class="row"><span>${esc(a.at.slice(0,16).replace('T',' '))} · ${esc(a.action)}</span>
    <span class="note">${esc(a.detail)}</span></div>`).join(''):'<p class="note">No activity yet.</p>'}</div>`;}
function saveSettings(){SETTING_FIELDS.forEach(([k,l,t])=>{
    const v=document.getElementById('s_'+k).value;
    settings[k]=t==='number'?C.num(v):v;});
  ['conservative','realistic','optimistic'].forEach(sc=>
    ['salary','waypointProfit','monthlyExpenses'].forEach(f=>{
      settings.forecast[sc][f]=C.num(document.getElementById('fc_'+sc+'_'+f).value);}));
  logAudit('settings','updated');persist();toast('Settings saved');render();}
function saveSupa(){settings.supabaseUrl=document.getElementById('supaUrl').value.trim();
  settings.supabaseAnonKey=document.getElementById('supaKey').value.trim();
  persist();toast('Supabase config saved on this device');render();}
async function doSignIn(){saveSupaSilent();
  try{await supaSignIn(document.getElementById('supaEmail').value,
    document.getElementById('supaPass').value);toast('Signed in');render();}
  catch(e){toast('Sign-in failed: '+e.message);}}
async function doSignUp(){saveSupaSilent();
  try{await supaSignUp(document.getElementById('supaEmail').value,
    document.getElementById('supaPass').value);
    toast('Account created — check email if confirmation is on, then sign in');render();}
  catch(e){toast('Sign-up failed: '+e.message);}}
function saveSupaSilent(){settings.supabaseUrl=document.getElementById('supaUrl').value.trim();
  settings.supabaseAnonKey=document.getElementById('supaKey').value.trim();persist();}
let pendingImport=null;
function previewImport(input){const file=input.files[0];if(!file)return;
  file.text().then(text=>{try{pendingImport=C.parseBackup(JSON.parse(text));
    document.getElementById('importPreview').innerHTML=
    `<div class="alert amber">Preview: ${pendingImport.records.length} records, settings keys: ${
      Object.keys(pendingImport.settings).length}. Choose how to import:</div>
     <button class="btn" onclick="applyImport('merge')">Merge (last-write-wins)</button>
     <button class="btn danger" onclick="applyImport('replace')">Replace everything</button>`;
  }catch(e){toast('Invalid backup: '+e.message);}});}
function applyImport(mode){if(!pendingImport)return;
  if(mode==='replace'){records=pendingImport.records;
    settings=Object.assign(C.defaultSettings(),pendingImport.settings);}
  else{records=C.mergeRecords(records,pendingImport.records).records;
    settings=Object.assign({},settings,pendingImport.settings);}
  pendingImport.records.forEach(r=>queue.push({id:uid(),recordId:r.id,queued_at:nowISO()}));
  logAudit('backup-import',mode+' '+pendingImport.records.length+' records');
  pendingImport=null;persist();toast('Import complete');render();}
function loadDemo(){const d=new Date().toISOString().slice(0,10);
  [['transactions',{title:'Demo: groceries',type:'expense',category:'Food',date:d,currency:'INR',amountOriginal:2500,amountINR:2500,amount:2500}],
   ['waypoint',{title:'Demo: Thailand package',kind:'revenue',status:'received',date:d,amount:45000}],
   ['waypoint',{title:'Demo: supplier cost',kind:'cost',status:'paid',date:d,amount:36000}],
   ['calendar',{title:'Demo: rent due',date:d,amount:12000,kind:'bill'}]
  ].forEach(([col,r])=>upsertRecord(Object.assign({collection:col,demo:true},r)));
  toast('Demo data loaded (labelled “demo”)');render();}
function removeDemo(){records.filter(r=>r.demo&&!r.deleted_at).forEach(r=>deleteRecord(r.id));
  toast('Demo data removed');render();}
/* ---- search / render / init ---- */
function viewSearch(){const q=searchQ.toLowerCase();
  const hits=records.filter(r=>!r.deleted_at&&JSON.stringify(r).toLowerCase().includes(q));
  return `<h1>Search: ${esc(searchQ)}</h1><div class="card">${hits.length?hits.map(r=>
    `<div class="row"><span><span class="tag">${esc(r.collection)}</span> ${esc(r.title||r.name||r.id)}</span>
    <span>${r.amount!=null?inr(r.amount):''}</span></div>`).join('')
    :'<p class="note">No matches.</p>'}</div>`;}
const VIEWS={dashboard:viewDashboard,transactions:viewTransactions,income:viewIncome,
 expenses:viewExpenses,budget:viewBudget,calendar:viewCalendar,goals:viewGoals,
 networth:viewNetWorth,waypoint:viewWaypoint,property:viewProperty,marriage:viewMarriage,
 emergency:viewEmergency,relocation:viewRelocation,compare:viewCompare,forecast:viewForecast,
 insights:viewInsights,reports:viewReports,settings:viewSettings};
function render(){renderNav();
  document.getElementById('view').innerHTML=searchQ?viewSearch():(VIEWS[route]||viewDashboard)();
  renderSyncPill();}
function applyTheme(){const dark=settings.theme==='dark'||
  (settings.theme==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme=dark?'dark':'light';}
document.getElementById('themeBtn').onclick=()=>{
  settings.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';
  persist();applyTheme();};
document.getElementById('syncPill').onclick=()=>{if(supaConfigured()&&syncState.session)syncNow();else go('settings');};
document.getElementById('quickAdd').onclick=()=>openModal(`<h2>Quick add</h2>
  <button class="btn" onclick="closeModal();editTxn()">Transaction</button>
  <button class="btn" onclick="closeModal();editIncome()">Income</button>
  <button class="btn" onclick="closeModal();editWaypoint()">Waypoint</button>
  <button class="btn" onclick="closeModal();editCal()">Calendar item</button>
  <button class="btn ghost" onclick="closeModal()">Cancel</button>`);
document.getElementById('globalSearch').addEventListener('input',e=>{
  searchQ=e.target.value.trim();render();});
applyTheme();persist();render();
