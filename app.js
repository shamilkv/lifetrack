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
let route='daily',searchQ='';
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
function money(v,cur){return cur==='AED'?aed(v):inr(v);}
function accountLabel(a){return (a.nickname||a.name||a.bankName||'Account')+
  (a.bankName&&a.nickname?' · '+a.bankName:'')+' ('+a.currency+(a.last4?' ••'+a.last4:'')+')';}
function accountOptions(currency){
  const list=alive('accounts').filter(a=>!a.archived);
  const sorted=list.slice().sort((x,y)=>
    ((y.currency===currency)-(x.currency===currency))||((y.isPrimary?1:0)-(x.isPrimary?1:0)));
  return [{value:'',label:'No account (legacy / unlinked)'}].concat(
    sorted.map(a=>({value:a.id,label:accountLabel(a)+(a.isPrimary?' ★ primary':'')})));}
function accountName(id){const a=records.find(r=>r.id===id);return a?accountLabel(a):'';}
function availableCashINR(){const sum=C.accountsSummary(records,settings);
  return sum.hasActiveAccounts?sum.combinedINR:settings.currentSavings;}
function suggestionsCard(limit){
  const dismissed=new Set(alive('insights').filter(r=>r.status!=='open').map(r=>r.insightId));
  const items=C.accountSuggestions(records,settings).filter(i=>!dismissed.has(i.id));
  const show=limit?items.slice(0,limit):items;
  if(!show.length)return '';
  return `<div class="card"><h2>💡 Suggestions — what to enter next</h2>${
    show.map(i=>`<div class="row"><span><strong>${esc(i.title)}</strong><br>
      <span class="note">${esc(i.action)}</span></span>
      <span><button class="btn small ghost" onclick="markInsight('${i.id}','done')">Done</button>
      <button class="btn small ghost" onclick="markInsight('${i.id}','dismissed')">Dismiss</button></span></div>`).join('')}
    ${limit&&items.length>limit?`<button class="btn small secondary" onclick="go('accounts')">See all ${items.length} suggestions</button>`:''}</div>`;}
function converterCard(){
  return `<div class="card"><h2>AED ⇄ INR converter</h2>
  <div class="form-grid">
    <div><label>Amount</label><input id="convAmt" type="number" value="1000" oninput="convCalc()"></div>
    <div><label>From</label><select id="convFrom" onchange="convCalc()">
      <option>AED</option><option>INR</option></select></div>
    <div><label>Rate (₹ per AED)</label><input id="convRate" type="number" step="0.01"
      value="${settings.aedRate}" oninput="convCalc()"></div>
    <div><label>Fee / spread % (optional)</label><input id="convFee" type="number" step="0.1"
      value="0" oninput="convCalc()"></div>
  </div><div id="convOut" class="kpi" style="font-size:20px"></div>
  <p class="note">Rate defaults to your Settings rate (₹${settings.aedRate}). Changing it here only
  affects this calculation — recorded transactions always keep their frozen rate.</p></div>`;}
function convCalc(){
  const amt=C.num(document.getElementById('convAmt').value);
  const from=document.getElementById('convFrom').value;
  const to=from==='AED'?'INR':'AED';
  const rate=C.num(document.getElementById('convRate').value);
  const fee=C.num(document.getElementById('convFee').value);
  const r=C.convertCurrency(amt,from,to,rate,fee,0);
  document.getElementById('convOut').innerHTML=
    money(r.amount,from)+' → <span class="pos">'+money(r.net,to)+'</span>'+
    `<div class="note">Gross ${money(r.gross,to)}${r.fee?' · fee/spread −'+money(r.fee,to):''}
     · effective rate ${r.effectiveRate} ${to} per ${from}</div>`;}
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
const NAV=[['daily','📅 Daily'],['stats','📊 Stats'],['dashboard','⌂ Home'],['accounts','▣ Accounts'],['cards','💳 Cards'],['gold','✦ Gold'],['inbox','📥 Inbox'],['transactions','⇄ Txns'],['income','↓ Income'],
['expenses','↑ Expenses'],['budget','▦ Budget'],['calendar','▤ Calendar'],
['goals','◎ Goals'],['networth','◈ Net Worth'],['waypoint','✈ Waypoint'],
['property','⌂ Property'],['marriage','♥ Marriage'],['emergency','⛨ Emergency'],
['relocation','➤ Relocation'],['compare','⇋ UAE vs Calicut'],['forecast','↗ Forecast'],
['insights','✦ Insights'],['reports','▧ Reports'],['settings','⚙ Settings'],['more','☰ More']];
function go(r){route=r;render();window.scrollTo(0,0);}
const BOTTOM_NAV=[['daily','📅','Daily'],['stats','📊','Stats'],['accounts','🏦','Accounts'],['more','☰','More']];
function renderNav(){const html=NAV.map(([r,l])=>
  `<button class="${route===r?'active':''}" onclick="go('${r}')">${l}</button>`).join('');
  document.getElementById('sideNav').innerHTML=html;
  const moreActive=!['daily','stats','accounts'].includes(route);
  const item=([r,icon,label])=>`<button class="${(r==='more'?moreActive:route===r)?'active':''}"
    onclick="go('${r}')"><span class="bn-icon">${icon}</span><span>${label}</span></button>`;
  document.getElementById('bottomNav').innerHTML=
    item(BOTTOM_NAV[0])+item(BOTTOM_NAV[1])+
    `<button class="bn-add" aria-label="Add transaction" onclick="openAddSheet()">＋</button>`+
    item(BOTTOM_NAV[2])+item(BOTTOM_NAV[3]);}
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
      f.options.map(o=>{const val=(o&&typeof o==='object')?o.value:o;
        const lab=(o&&typeof o==='object')?o.label:o;
        return `<option value="${esc(val)}" ${String(val)===String(v==null?'':v)?'selected':''}>${esc(lab)}</option>`;}).join('')}</select></div>`;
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

/* ---- Money Manager-style UI: Daily calendar / Stats / Add sheet / More ---- */
const CAT_ICONS={'food':'🍔','groceries':'🛒','transport':'🚕','travel':'✈️','shopping':'🛍️',
 'bills':'🧾','utilities':'💡','electricity':'💡','rent':'🏠','home':'🏠','family':'👨‍👩‍👧',
 'health':'🏥','medical':'🏥','education':'🎓','entertainment':'🎬','salary':'💼','income':'💰',
 'business':'💼','waypoint':'✈️','gold':'✦','card':'💳','tabby':'💳','chit':'🏦','savings':'🐷',
 'marriage':'♥','property':'⌂','emergency':'⛨','gift':'🎁','personal':'👤','phone':'📱',
 'fuel':'⛽','clothing':'👕','other':'•'};
function catIcon(cat){const k=String(cat||'').toLowerCase();
  for(const key in CAT_ICONS)if(k.includes(key))return CAT_ICONS[key];return '•';}
const EXPENSE_CATS=['Food','Groceries','Transport','Shopping','Bills','Family','Health',
 'Travel','Personal','Home','Education','Entertainment','Other'];
const INCOME_CATS=['Salary','Business','Waypoint','Gift','Interest','Other income'];
let calMonth=thisMonth(),calDay=new Date().toISOString().slice(0,10);
function monthLabel(mk){const[y,m]=mk.split('-').map(Number);
  return new Date(y,m-1,1).toLocaleDateString('en-GB',{month:'long',year:'numeric'});}
function shiftMonth(mk,n){const[y,m]=mk.split('-').map(Number);
  const d=new Date(y,m-1+n,1);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');}
function calNav(n){calMonth=shiftMonth(calMonth,n);render();}
function calPick(day){calDay=day;render();}
function monthTxns(mk){return alive('transactions').filter(r=>monthKey(r.date)===mk);}
function dayTotals(list){const map={};
  list.forEach(r=>{const d=String(r.date||'').slice(0,10);
    map[d]=map[d]||{inc:0,exp:0};
    if(r.type==='income')map[d].inc+=txnINR(r);else if(r.type==='expense')map[d].exp+=txnINR(r);});
  return map;}
function shortAmt(v){v=Math.round(v);if(Math.abs(v)>=100000)return (v/100000).toFixed(1).replace(/\.0$/,'')+'L';
  if(Math.abs(v)>=1000)return (v/1000).toFixed(1).replace(/\.0$/,'')+'k';return String(v);}
function txnRow(r){const inc=r.type==='income';
  return `<button class="txn-row" onclick="editTxn('${r.id}')">
    <span class="txn-icon ${inc?'inc':'exp'}">${catIcon(r.category)}</span>
    <span class="txn-main"><strong>${esc(r.title||r.category||'Transaction')}</strong>
    <small>${esc(r.category||'')}${r.accountId?' · '+esc(accountName(r.accountId)):''}${r.cardId?' · card':''}${r.demo?' · demo':''}</small></span>
    <span class="txn-amt ${inc?'inc':'exp'}">${inc?'+':'−'}${inr(txnINR(r))}
    ${r.currency==='AED'?`<small>${aed(r.amountOriginal)}</small>`:''}</span></button>`;}
function viewDaily(){
  const list=monthTxns(calMonth);
  const inc=list.filter(r=>r.type==='income').reduce((s,r)=>s+txnINR(r),0);
  const exp=list.filter(r=>r.type==='expense').reduce((s,r)=>s+txnINR(r),0);
  const totals=dayTotals(list);
  const[y,m]=calMonth.split('-').map(Number);
  const firstDow=new Date(y,m-1,1).getDay(),days=new Date(y,m,0).getDate();
  const today=new Date().toISOString().slice(0,10);
  let cells=['Su','Mo','Tu','We','Th','Fr','Sa'].map(d=>`<div class="cal-dow">${d}</div>`).join('');
  for(let i=0;i<firstDow;i++)cells+='<div class="cal-cell empty"></div>';
  for(let d=1;d<=days;d++){const ds=calMonth+'-'+String(d).padStart(2,'0');
    const t=totals[ds]||{inc:0,exp:0};
    cells+=`<button class="cal-cell${ds===calDay?' sel':''}${ds===today?' today':''}" onclick="calPick('${ds}')">
      <span class="cal-num">${d}</span>
      ${t.inc?`<span class="cal-inc">${shortAmt(t.inc)}</span>`:''}
      ${t.exp?`<span class="cal-exp">${shortAmt(t.exp)}</span>`:''}</button>`;}
  const dayList=list.filter(r=>String(r.date).slice(0,10)===calDay)
    .sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||'')));
  const dt=totals[calDay]||{inc:0,exp:0};
  const acct=C.accountsSummary(records,settings);
  return `<div class="mm-head">
    <button class="mm-arrow" onclick="calNav(-1)" aria-label="Previous month">‹</button>
    <h1>${monthLabel(calMonth)}</h1>
    <button class="mm-arrow" onclick="calNav(1)" aria-label="Next month">›</button></div>
  <div class="mm-summary card">
    <div><span class="label">Income</span><strong class="inc">${inr(inc)}</strong></div>
    <div><span class="label">Expenses</span><strong class="exp">${inr(exp)}</strong></div>
    <div><span class="label">Total</span><strong class="${inc-exp<0?'exp':''}">${inr(inc-exp)}</strong></div>
  </div>
  <div class="card cal-card"><div class="cal-grid">${cells}</div>
    <p class="note cal-legend"><span class="inc">■ income</span> <span class="exp">■ expense</span> · amounts in ₹ (AED converted at frozen rate)</p></div>
  <div class="card"><div class="row"><h2>${new Date(calDay+'T00:00:00').toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})}</h2>
    <span class="note">${dt.inc?'<span class="inc">+'+inr(dt.inc)+'</span> ':''}${dt.exp?'<span class="exp">−'+inr(dt.exp)+'</span>':''}</span></div>
    ${dayList.length?dayList.map(txnRow).join('')
      :'<p class="note">No transactions this day. Tap ＋ below to add one.</p>'}
    <button class="btn ghost mm-add-day" onclick="openAddSheet('expense','${calDay}')">＋ Add for this day</button></div>
  ${acct.hasActiveAccounts?`<div class="card"><div class="row"><h2>Accounts</h2>
      <button class="btn small ghost" onclick="go('accounts')">See all</button></div>
    ${acct.rows.filter(r=>!r.account.archived).slice(0,4).map(r=>`<div class="row acct-mini">
      <span>${esc(accountLabel(r.account))}</span><strong>${money(r.balance,r.account.currency)}</strong></div>`).join('')}
    <div class="row"><span><strong>Combined</strong></span><strong>${inr(acct.combinedINR)}</strong></div></div>`
    :`<div class="card"><h2>🏦 Add your bank accounts</h2>
      <p class="note">Add each AED and INR account with today's balance for live totals.</p>
      <button class="btn" onclick="editAccount()">＋ Add bank account</button></div>`}
  ${suggestionsCard(2)}`;
}
let statsMonth=thisMonth(),statsType='expense';
function statsNav(n){statsMonth=shiftMonth(statsMonth,n);render();}
function statsSetType(t){statsType=t;render();}
function viewStats(){
  const list=monthTxns(statsMonth).filter(r=>r.type===statsType);
  const byCat={};list.forEach(r=>{const c=r.category||'Other';
    byCat[c]=(byCat[c]||0)+txnINR(r);});
  const entries=Object.entries(byCat).sort((a,b)=>b[1]-a[1]);
  const total=entries.reduce((s,e)=>s+e[1],0);
  const colors=['#0e9f6e','#2563eb','#dc2626','#d97706','#7c3aed','#0891b2','#db2777','#65a30d','#475569','#b45309'];
  let acc=0;const R=70,CIRC=2*Math.PI*R;
  const donut=entries.length?`<svg class="donut" viewBox="0 0 180 180">
    ${entries.map((e,i)=>{const frac=total?e[1]/total:0;
      const seg=`<circle cx="90" cy="90" r="${R}" fill="none" stroke="${colors[i%colors.length]}"
        stroke-width="26" stroke-dasharray="${(frac*CIRC).toFixed(1)} ${CIRC.toFixed(1)}"
        stroke-dashoffset="${(-acc*CIRC).toFixed(1)}" transform="rotate(-90 90 90)"/>`;
      acc+=frac;return seg;}).join('')}
    <text x="90" y="86" text-anchor="middle" class="donut-total">${inr(total)}</text>
    <text x="90" y="106" text-anchor="middle" class="donut-sub">${statsType==='income'?'income':'expenses'}</text></svg>`
    :'<p class="note">No '+statsType+' recorded this month yet.</p>';
  const months=[];for(let i=5;i>=0;i--){const mk=shiftMonth(statsMonth,-i);
    const l=monthTxns(mk);
    months.push({mk,label:monthLabel(mk).slice(0,3),
      inc:l.filter(r=>r.type==='income').reduce((s,r)=>s+txnINR(r),0),
      exp:l.filter(r=>r.type==='expense').reduce((s,r)=>s+txnINR(r),0)});}
  const maxM=Math.max(...months.map(x=>Math.max(x.inc,x.exp)),1);
  return `<div class="mm-head">
    <button class="mm-arrow" onclick="statsNav(-1)" aria-label="Previous month">‹</button>
    <h1>${monthLabel(statsMonth)}</h1>
    <button class="mm-arrow" onclick="statsNav(1)" aria-label="Next month">›</button></div>
  <div class="seg">
    <button class="${statsType==='expense'?'active':''}" onclick="statsSetType('expense')">Expenses</button>
    <button class="${statsType==='income'?'active':''}" onclick="statsSetType('income')">Income</button></div>
  <div class="card stats-card">${donut}
    ${entries.map((e,i)=>`<div class="row cat-row">
      <span><span class="dot" style="background:${colors[i%colors.length]}"></span>
      ${catIcon(e[0])} ${esc(e[0])}</span>
      <span><strong>${inr(e[1])}</strong> <span class="note">${total?Math.round(e[1]/total*100):0}%</span></span></div>
      ${bar(total?e[1]/total*100:0)}`).join('')}</div>
  <div class="card"><h2>Last 6 months</h2>
    <div class="month-bars">${months.map(x=>`<div class="mb-col">
      <div class="mb-bars">
        <i class="mb-inc" style="height:${Math.max(2,x.inc/maxM*100)}%" title="Income ${inr(x.inc)}"></i>
        <i class="mb-exp" style="height:${Math.max(2,x.exp/maxM*100)}%" title="Expenses ${inr(x.exp)}"></i></div>
      <span>${x.label}</span><small class="${x.inc-x.exp<0?'exp':'inc'}">${shortAmt(x.inc-x.exp)}</small></div>`).join('')}</div>
    <p class="note cal-legend"><span class="inc">■ income</span> <span class="exp">■ expenses</span> · net below each month</p></div>`;
}
function viewMore(){
  const items=[['dashboard','⌂','Home dashboard','Net worth, targets, upcoming'],
   ['cards','💳','Cards & Tabby','Limits, dues, repayments'],
   ['gold','✦','Gold','O Gold · Malabar · Dia Gold · marriage'],
   ['inbox','📥','Import inbox','Paste bank / card / Tabby alerts'],
   ['transactions','⇄','All transactions','Full list, AED frozen rates'],
   ['income','↓','Income planner','Expected vs received'],
   ['expenses','↑','Expenses','By category'],
   ['budget','▦','Monthly budget','Plan vs actual'],
   ['calendar','▤','Financial calendar','Planned payments & dues'],
   ['goals','◎','Savings goals','Allocations without double-counting'],
   ['networth','◈','Net worth','Assets − liabilities'],
   ['waypoint','✈','Waypoint business','Revenue, costs, net profit'],
   ['property','⌂','Property & home loan','EMI, funding gap, checklist'],
   ['marriage','♥','Marriage planner','Budget and gold kept separate'],
   ['emergency','⛨','Emergency fund','Target and health'],
   ['relocation','➤','Relocation planner','UAE → Calicut checklist'],
   ['compare','⇋','UAE vs Calicut','Disposable savings compared'],
   ['forecast','↗','Forecast & scenarios','24-month outlook'],
   ['insights','✦','Insights','Suggestions with reasons'],
   ['reports','▧','Reports & backup','CSV, PDF print, export/import'],
   ['settings','⚙','Settings & sync','Supabase login, rates, theme']];
  return `<h1>More</h1><p class="sub">Everything else in LifeTrack — daily tracking stays on the Daily tab.</p>
  <div class="card more-card">${items.map(([r,icon,t,sub])=>
    `<button class="more-row" onclick="go('${r}')"><span class="txn-icon">${icon}</span>
     <span class="txn-main"><strong>${t}</strong><small>${sub}</small></span><span class="more-chev">›</span></button>`).join('')}</div>`;
}
/* Fast add sheet (Expense / Income / Transfer) */
let addCtx={type:'expense',category:'Food',currency:'INR'};
function openAddSheet(type,date){
  addCtx={type:type||'expense',category:(type==='income'?'Salary':'Food'),
    currency:'INR',date:date||new Date().toISOString().slice(0,10)};
  renderAddSheet();
  setTimeout(()=>{const el=document.getElementById('addAmt');if(el)el.focus();},60);
}
function addSetType(t){addCtx.type=t;
  addCtx.category=t==='income'?'Salary':'Food';renderAddSheet();}
function addSetCat(c){addCtx.category=c;renderAddSheet(true);}
function addSetCur(c){addCtx.currency=c;renderAddSheet(true);}
function renderAddSheet(keepAmt){
  const prevAmt=keepAmt&&document.getElementById('addAmt')?document.getElementById('addAmt').value:'';
  const prevNote=keepAmt&&document.getElementById('addNote')?document.getElementById('addNote').value:'';
  const prevDate=keepAmt&&document.getElementById('addDate')?document.getElementById('addDate').value:addCtx.date;
  const prevAcct=keepAmt&&document.getElementById('addAcct')?document.getElementById('addAcct').value:'';
  const t=addCtx.type;
  const cats=t==='income'?INCOME_CATS:EXPENSE_CATS;
  const acctOpts=accountOptions(addCtx.currency);
  const body=t==='transfer'
    ?`<p class="note">Move money between your own accounts — including AED → INR remittance.
       A transfer is never counted as income or expense.</p>
       <button class="btn mm-save" onclick="closeModal();editTransfer()">Open transfer form</button>`
    :`<label>Amount</label>
      <div class="amt-wrap"><span>${addCtx.currency==='AED'?'AED':'₹'}</span>
        <input id="addAmt" type="number" inputmode="decimal" placeholder="0" value="${esc(prevAmt)}"></div>
      <div class="seg seg-small">
        <button class="${addCtx.currency==='INR'?'active':''}" onclick="addSetCur('INR')">₹ INR</button>
        <button class="${addCtx.currency==='AED'?'active':''}" onclick="addSetCur('AED')">AED</button></div>
      <label>Category</label>
      <div class="cat-grid">${cats.map(c=>`<button class="cat-cell${addCtx.category===c?' sel':''}"
        onclick="addSetCat('${c}')"><span>${catIcon(c)}</span><small>${c}</small></button>`).join('')}</div>
      <label>Account</label>
      <select id="addAcct">${acctOpts.map(o=>`<option value="${esc(o.value)}"
        ${String(o.value)===String(prevAcct)?'selected':''}>${esc(o.label)}</option>`).join('')}</select>
      <div class="form-grid">
        <div><label>Date</label><input id="addDate" type="date" value="${esc(prevDate)}"></div>
        <div><label>Note (optional)</label><input id="addNote" type="text" placeholder="e.g. Lunch, salary…"
          value="${esc(prevNote)}"></div></div>
      <button class="btn mm-save ${t==='income'?'save-inc':'save-exp'}" onclick="submitAddSheet()">
        Save ${t}</button>`;
  openModal(`<div class="seg">
      <button class="${t==='expense'?'active':''}" onclick="addSetType('expense')">Expense</button>
      <button class="${t==='income'?'active':''}" onclick="addSetType('income')">Income</button>
      <button class="${t==='transfer'?'active':''}" onclick="addSetType('transfer')">Transfer</button></div>
    ${body}
    <div class="row add-more">
      <button class="btn small ghost" onclick="closeModal();editTxn()">Detailed form</button>
      <button class="btn small ghost" onclick="closeModal();editCardPayment()">Card payment</button>
      <button class="btn small ghost" onclick="closeModal();go('inbox')">Import alerts</button>
      <button class="btn small ghost" onclick="closeModal()">Cancel</button></div>`);
}
function submitAddSheet(){
  const amt=C.num(document.getElementById('addAmt').value);
  if(!(amt>0)){toast('Enter an amount');return;}
  const date=document.getElementById('addDate').value||new Date().toISOString().slice(0,10);
  const note=document.getElementById('addNote').value.trim();
  const accountId=document.getElementById('addAcct').value;
  const rec={collection:'transactions',type:addCtx.type,
    title:note||addCtx.category,category:addCtx.category,date,
    currency:addCtx.currency,amountOriginal:amt,aedRate:settings.aedRate,
    accountId,cardId:'',notes:note};
  txnSave(rec);upsertRecord(rec);closeModal();
  calMonth=monthKey(date);calDay=date;
  toast((addCtx.type==='income'?'Income':'Expense')+' saved ✓');
  if(route!=='daily')route='daily';render();
}
/* ---- Dashboard ---- */
function viewDashboard(){
  const txns=alive('transactions'),m=thisMonth();
  const inc=txns.filter(r=>r.type==='income'&&monthKey(r.date)===m).reduce((s,r)=>s+txnINR(r),0);
  const exp=txns.filter(r=>r.type==='expense'&&monthKey(r.date)===m).reduce((s,r)=>s+txnINR(r),0);
  const wp=C.waypointSummary(records);
  const nw=C.netWorth(records,settings);
  const acct=C.accountsSummary(records,settings);
  const cash=acct.hasActiveAccounts?acct.combinedINR:(nw.cash>0?nw.cash:settings.currentSavings);
  const em=C.emergencyStatus(allocFor('emergency')||Math.min(cash,settings.emergencyTarget),
    settings.emergencyTarget,settings.monthlyEssentials);
  const marriageSaved=allocFor('marriage');
  const months=C.monthsBetween(new Date(),settings.marriageDate);
  const upcoming=alive('calendar').filter(r=>r.date>=new Date().toISOString().slice(0,10))
    .map(r=>({date:r.date,title:r.title,amount:r.amount}))
    .concat(C.cardsSummary(records,settings).dues.map(d=>({date:d.date,title:d.title,amount:d.amountINR})))
    .sort((a,b)=>a.date.localeCompare(b.date)).slice(0,6);
  const last6=[];for(let i=5;i>=0;i--){const d=new Date();d.setMonth(d.getMonth()-i);
    const k=d.toISOString().slice(0,7);
    last6.push(txns.filter(r=>monthKey(r.date)===k)
      .reduce((s,r)=>s+(r.type==='income'?txnINR(r):-txnINR(r)),0));}
  return `<h1>Namaskaram, ${esc(settings.name)}</h1>
  <p class="sub">${esc(settings.currentRole)} → ${esc(settings.relocateTo)} (${settings.relocateYear}) ·
  UAE salary ${aed(settings.uaeSalaryAED)}/mo (food + accommodation provided), saving ${aed(settings.uaeSavingsLowAED)}–${aed(settings.uaeSavingsHighAED)}, ~${settings.uaeMonthsLeft} months left.
  AED rate ${inr(settings.aedRate)} <em>(estimate, editable)</em>. INR is primary.</p>
  <div class="quick-actions">
    <button class="btn" onclick="editTxn()">＋ Expense</button>
    <button class="btn" onclick="editIncome()">＋ Income</button>
    <button class="btn secondary" onclick="editTransfer()">⇄ Transfer</button>
    <button class="btn secondary" onclick="editCardPayment()">💳 Card payment</button>
    <button class="btn secondary" onclick="editGoldPurchase()">✦ Gold purchase</button>
    <button class="btn ghost" onclick="go('inbox')">📥 Import alerts</button>
  </div>
  <div class="grid">
    ${kpi('Cash / savings',inr(cash),acct.hasActiveAccounts?
      'All accounts combined · Settings savings figure no longer counted (no double-count)':
      'Starting savings '+inr(settings.currentSavings)+' · debts '+inr(settings.debts)+' — add accounts for live balances')}
    ${kpi('AED accounts',aed(acct.totalAED),'≈ '+inr(acct.totalAED*settings.aedRate)+' @ ₹'+settings.aedRate)}
    ${kpi('INR accounts',inr(acct.totalINR),'≈ '+aed(settings.aedRate?acct.totalINR/settings.aedRate:0))}
    ${kpi('Net worth (excl. gold)',inr(nw.netWorth),'≈ '+aed(nw.netWorthAED)+' · Gold '+settings.goldGrams+'g kept separate — never counted as cash')}
    ${kpi('This month',inr(inc-exp),'Income '+inr(inc)+' − expenses '+inr(exp))}
    ${kpi('Waypoint net profit',inr(wp.netProfit),'Revenue '+inr(wp.revenue)+' · costs '+inr(wp.costs)+' · pending '+inr(wp.pending))}
    ${kpi('Emergency fund',Math.round(em.pct)+'%','Target '+inr(em.effectiveTarget)+' · '+em.level)}
    ${(()=>{const g=C.goldSummary(records,settings);
      return kpi('Gold — all sources',g.totalGrams+'g',
        'Value '+inr(g.totalValueINR)+' · invested '+inr(g.totalInvestedINR)+
        ' · gain/loss '+inr(g.totalGainINR)+' · marriage '+g.marriageGrams+'g separate');})()}
    ${(()=>{const cs=C.cardsSummary(records,settings);
      return kpi('Cards + Tabby owed',inr(cs.outstandingINR),
        cs.dues.length?'Next due '+cs.dues[0].date+' · '+esc(cs.dues[0].title):'No card dues');})()}
    ${kpi('Marriage Dec 2028',inr(marriageSaved)+' / '+inr(settings.marriageBudget),
      C.daysUntil(settings.marriageDate)+' days · need '+inr(C.requiredMonthly(settings.marriageBudget,marriageSaved,months))+'/mo')}
  </div>
  ${acct.hasActiveAccounts?`<div class="card"><h2>Your accounts</h2>${
    acct.rows.filter(r=>!r.account.archived).map(r=>`<div class="row">
      <span>${esc(accountLabel(r.account))}${r.account.isPrimary?' <span class="tag">primary</span>':''}
      ${r.account.isSalaryAccount?' <span class="tag">salary</span>':''}</span>
      <strong class="${r.balance<0?'neg':''}">${money(r.balance,r.account.currency)}</strong></div>`).join('')}
    <div class="row"><span><strong>Combined</strong></span>
    <strong>${inr(acct.combinedINR)} · ${aed(acct.combinedAED)}</strong></div>
    <button class="btn small secondary" onclick="go('accounts')">Manage accounts / transfer</button></div>`
    :`<div class="card"><h2>🏦 Add your bank accounts</h2>
      <p class="note">You use multiple accounts in AED and INR — add each one with today's balance
      and LifeTrack will track live balances, remittances and true net worth.</p>
      <button class="btn" onclick="editAccount()">＋ Add bank account</button></div>`}
  ${converterCard()}
  ${suggestionsCard(3)}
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
function txnFields(){return [{key:'title',label:'Title'},
 {key:'type',label:'Type',type:'select',options:['income','expense']},
 {key:'category',label:'Category'},{key:'date',label:'Date',type:'date'},
 {key:'currency',label:'Currency',type:'select',options:['INR','AED']},
 {key:'amountOriginal',label:'Amount (in chosen currency)',type:'number'},
 {key:'accountId',label:'Bank account (money moved through)',type:'select',options:accountOptions()},
 {key:'cardId',label:'OR paid by credit card / Tabby (bank unchanged)',type:'select',options:cardOptions()},
 {key:'aedRate',label:'AED→INR rate (frozen at record time)',type:'number',step:'0.01'},
 {key:'notes',label:'Notes'}];}
function cardOptions(){return [{value:'',label:'Not a card purchase'}].concat(
  alive('cards').filter(c=>!c.archived).map(c=>({value:c.id,
    label:cardLabel(c)})));}
function cardLabel(c){return (c.nickname||c.issuer||'Card')+
  (c.issuer&&c.nickname?' · '+c.issuer:'')+' ('+(c.kind==='tabby'?'Tabby':'Card')+' '+c.currency+
  (c.last4?' ••'+c.last4:'')+')';}
function txnSave(rec){ // freeze AED rate + INR value at record time
  if(rec.currency==='AED'){if(!rec.aedRate)rec.aedRate=settings.aedRate;
    rec.amountINR=C.convertAED(rec.amountOriginal,rec.aedRate);}
  else rec.amountINR=C.num(rec.amountOriginal);
  rec.amount=rec.amountINR;
  if(rec.cardId&&rec.type==='expense'){rec.accountId='';
    if(!rec.cardTxnId){const ct=upsertRecord({collection:'cardTransactions',kind:'purchase',
      cardId:rec.cardId,date:rec.date,amount:rec.amountOriginal,currency:rec.currency,
      aedRate:rec.aedRate,merchant:rec.title,category:rec.category,
      notes:'From expense entry'});rec.cardTxnId=ct.id;}}
  return true;}
function editTxn(id){const r=records.find(x=>x.id===id);
  const prim=C.primaryAccount(records,'INR');
  recordForm('transactions',txnFields(),r?Object.assign({},r):{date:new Date().toISOString().slice(0,10),
    currency:'INR',aedRate:settings.aedRate,type:'expense',accountId:prim?prim.id:''},
    id?'Edit transaction':'Add transaction',txnSave);}
function txnTable(list){return list.length?`<table><tr><th>Date</th><th>Title</th><th>Category</th><th>Amount</th><th></th></tr>${
  list.sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(r=>`<tr>
  <td>${esc(r.date)}</td><td>${esc(r.title)}${r.demo?' <span class="tag">demo</span>':''}</td>
  <td>${esc(r.category)}${r.accountId?`<div class="note">${esc(accountName(r.accountId))}</div>`:''}</td>
  <td class="${r.type==='income'?'pos':'neg'}">${r.type==='income'?'+':'−'}${inr(txnINR(r))}
  ${r.currency==='AED'?`<div class="note">${aed(r.amountOriginal)} @ ₹${r.aedRate} (frozen)</div>`:''}</td>
  <td><button class="btn small ghost" onclick="editTxn('${r.id}')">Edit</button>${delBtn(r.id)}</td></tr>`).join('')}</table>`
  :'<p class="note">No records yet.</p>';}
function viewTransactions(){return `<h1>Transactions</h1><p class="sub">AED amounts keep the rate frozen when recorded — later rate changes never rewrite history.</p>
  <button class="btn" onclick="editTxn()">＋ Add transaction</button>
  <div class="card">${txnTable(alive('transactions'))}</div>`;}
function viewIncome(){
  const items=alive('income');const m=thisMonth();
  const toINR=r=>C.amountInCurrency(C.num(r.expected),r.currency||'INR','INR',C.num(r.aedRate)||settings.aedRate);
  const toINRRec=r=>C.amountInCurrency(C.num(r.received),r.currency||'INR','INR',C.num(r.aedRate)||settings.aedRate);
  const exp=items.filter(r=>monthKey(r.date)===m).reduce((s,r)=>s+toINR(r),0);
  const rec=items.filter(r=>monthKey(r.date)===m).reduce((s,r)=>s+toINRRec(r),0);
  const a=C.incomeAchievement(exp,rec);
  return `<h1>Income</h1><p class="sub">Expected ≠ received. Only received money is real. SkyDays confirmed ${inr(settings.skyDaysConfirmed)}; ${inr(settings.skyDaysNegotiation)} negotiation and ${inr(settings.skyDaysStretch)} stretch are targets, never confirmed.</p>
  <div class="grid">${kpi('Expected (month)',inr(a.expected))}${kpi('Received',inr(a.received))}
  ${kpi('Pending',inr(a.pending))}${kpi('Achievement',a.pct+'%')}</div>${bar(a.pct)}
  <button class="btn" onclick="editIncome()">＋ Add income</button>
  <div class="card">${items.length?`<table><tr><th>Date</th><th>Source</th><th>Expected</th><th>Received</th><th>Status</th><th></th></tr>${
    items.map(r=>`<tr><td>${esc(r.date)}</td><td>${esc(r.title)}${r.accountId?`<div class="note">${esc(accountName(r.accountId))}</div>`:''}</td>
    <td>${money(r.expected,r.currency||'INR')}</td>
    <td>${money(r.received,r.currency||'INR')}</td><td><span class="tag">${esc(r.status||'')}</span></td>
    <td><button class="btn small ghost" onclick="editIncome('${r.id}')">Edit</button>${delBtn(r.id)}</td></tr>`).join('')}</table>`
    :'<p class="note">No income records yet.</p>'}</div>`;}
function editIncome(id){const prim=C.primaryAccount(records,'INR');
  recordForm('income',[{key:'title',label:'Source'},
 {key:'date',label:'Date',type:'date'},
 {key:'currency',label:'Currency',type:'select',options:['INR','AED']},
 {key:'expected',label:'Expected (in chosen currency)',type:'number'},
 {key:'received',label:'Received (in chosen currency)',type:'number'},
 {key:'accountId',label:'Account received into',type:'select',options:accountOptions()},
 {key:'aedRate',label:'AED→INR rate (frozen)',type:'number',step:'0.01'},
 {key:'status',label:'Status',type:'select',options:['expected','partial','received']}],
 records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),status:'expected',
   currency:'INR',aedRate:settings.aedRate,accountId:prim?prim.id:''},
 id?'Edit income':'Add income');}
function viewExpenses(){const list=alive('transactions').filter(r=>r.type==='expense');
  const byCat={};list.forEach(r=>byCat[r.category||'Other']=(byCat[r.category||'Other']||0)+txnINR(r));
  return `<h1>Expenses</h1><p class="sub">Monthly essentials estimate ${inr(settings.monthlyEssentials)} · total estimate ${inr(settings.monthlyExpensesEstimate)} (editable in Settings).</p>
  <button class="btn" onclick="editTxn()">＋ Add expense</button>
  <div class="card"><h2>By category</h2>${barChart(Object.entries(byCat).sort((a,b)=>b[1]-a[1]))||'<p class="note">None yet.</p>'}</div>
  <div class="card">${txnTable(list)}</div>`;}

/* ---- Bank Accounts (AED + INR), transfers ---- */
function viewAccounts(){
  const sum=C.accountsSummary(records,settings);
  const transfers=alive('transfers').sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  const acctRow=r=>{const a=r.account;return `<div class="row">
    <span><strong>${esc(a.nickname||a.name||a.bankName||'Account')}</strong>
    ${a.bankName&&a.nickname?' · '+esc(a.bankName):''}
    <span class="tag">${esc(a.type||'savings')}</span> <span class="tag">${esc(a.currency)}</span>
    ${a.last4?' <span class="note">••'+esc(a.last4)+'</span>':''}
    ${a.isPrimary?' <span class="tag">★ primary</span>':''}
    ${a.isSalaryAccount?' <span class="tag">salary</span>':''}
    ${a.archived?' <span class="tag">archived</span>':''}
    ${a.includeInNetWorth===false?' <span class="tag">excl. net worth</span>':''}
    <br><span class="note">Opening ${money(a.openingBalance,a.currency)}${a.openingDate?' on '+esc(a.openingDate):''}
    · in ${money(r.moneyIn+r.transfersIn,a.currency)} · out ${money(r.moneyOut+r.transfersOut,a.currency)}
    ${r.fees?' · fees '+money(r.fees,a.currency):''}
    ${a.lastReconciled?' · reconciled '+esc(a.lastReconciled):' · not reconciled yet'}
    ${a.notes?' · '+esc(a.notes):''}</span></span>
    <span><strong class="${r.balance<0?'neg':''}" style="font-size:18px">${money(r.balance,a.currency)}</strong>
    ${a.currency==='AED'?`<div class="note">≈ ${inr(r.balance*settings.aedRate)}</div>`:''}
    <button class="btn small ghost" onclick="editAccount('${a.id}')">Edit</button>
    <button class="btn small ghost" onclick="toggleArchiveAccount('${a.id}')">${a.archived?'Unarchive':'Archive'}</button>
    ${delBtn(a.id)}</span></div>`;};
  return `<h1>Bank Accounts</h1>
  <p class="sub">All your accounts in AED and INR. Balance = opening balance + linked income
  − linked expenses ± transfers. Transfers between your own accounts (including AED→INR
  remittances) are neither income nor expenses. Rate ₹${settings.aedRate}/AED (Settings, editable);
  historical transactions keep their frozen rate.</p>
  <div class="alert amber">🔒 Safety: enter only the <strong>last 4 digits</strong> of an account if you
  want a label — <strong>never</strong> a full account number, PIN, CVV, password or OTP.</div>
  <div class="grid">
    ${kpi('AED total',aed(sum.totalAED),'≈ '+inr(sum.totalAED*settings.aedRate))}
    ${kpi('INR total',inr(sum.totalINR),'≈ '+aed(settings.aedRate?sum.totalINR/settings.aedRate:0))}
    ${kpi('Combined',inr(sum.combinedINR),'= '+aed(sum.combinedAED)+' equivalent')}
    ${kpi('Net worth (excl. gold)',inr(C.netWorth(records,settings).netWorth),
      'Accounts + investments/other assets − liabilities')}
  </div>
  <button class="btn" onclick="editAccount()">＋ Add bank account</button>
  <button class="btn secondary" onclick="editTransfer()">⇄ Transfer / remittance</button>
  ${sum.rows.length?`<div class="card"><h2>AED accounts</h2>${
      sum.rows.filter(r=>r.account.currency==='AED').map(acctRow).join('')||'<p class="note">None yet — add your UAE account.</p>'}</div>
    <div class="card"><h2>INR accounts</h2>${
      sum.rows.filter(r=>r.account.currency==='INR').map(acctRow).join('')||'<p class="note">None yet — add your India account(s).</p>'}</div>`
    :`<div class="card"><p class="note">No accounts yet. Add each bank account you use — UAE (AED) and
      India (INR, including NRE/NRO) — with <strong>today's balance</strong> as the opening balance.
      From then on, link income/expenses to accounts and record remittances as transfers.</p></div>`}
  ${converterCard()}
  ${suggestionsCard()}
  <div class="card"><h2>Transfers &amp; remittances</h2>
  ${transfers.length?transfers.map(t=>`<div class="row">
    <span>${esc(t.date)} · ${esc(t.title||'Transfer')}<br>
    <span class="note">${esc(accountName(t.fromAccountId))} → ${esc(accountName(t.toAccountId))}
    ${t.notes?' · '+esc(t.notes):''}</span></span>
    <span>${money(t.sentAmount,t.sentCurrency)} → <strong>${money(t.receivedAmount,t.receivedCurrency)}</strong>
    <div class="note">@ ₹${t.rate}${t.feeAmount?' · fee '+money(t.feeAmount,t.feeCurrency||t.sentCurrency):''}</div>
    <button class="btn small ghost" onclick="editTransfer('${t.id}')">Edit</button>${delBtn(t.id)}</span></div>`).join('')
    :'<p class="note">None yet. Sending money UAE → India? Record it here as a transfer, not an expense.</p>'}</div>`;
}
function editAccount(id){
  recordForm('accounts',[
   {key:'nickname',label:'Nickname (e.g. UAE Salary, HDFC NRE, Cash)'},
   {key:'bankName',label:'Bank name'},
   {key:'type',label:'Type',type:'select',options:['savings','current','salary','NRE','NRO','wallet','cash']},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']},
   {key:'openingBalance',label:'Opening balance (today\'s balance, in chosen currency)',type:'number'},
   {key:'openingDate',label:'Opening balance date',type:'date'},
   {key:'last4',label:'Last 4 digits ONLY (optional — never full number/PIN/CVV)'},
   {key:'isPrimary',label:'Primary account for this currency',type:'checkbox'},
   {key:'isSalaryAccount',label:'Salary account',type:'checkbox'},
   {key:'includeInNetWorth',label:'Include in net worth',type:'checkbox'},
   {key:'lastReconciled',label:'Last reconciled with bank app',type:'date'},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{currency:'AED',type:'savings',includeInNetWorth:true,
     openingDate:new Date().toISOString().slice(0,10)},
   id?'Edit account':'Add bank account',
   rec=>{
     rec.name=rec.nickname||rec.bankName||'Account';
     rec.last4=String(rec.last4||'').replace(/\D/g,'').slice(-4);
     if(rec.isPrimary){ // one primary per currency
       alive('accounts').filter(a=>a.id!==rec.id&&a.currency===rec.currency&&a.isPrimary)
         .forEach(a=>{a.isPrimary=false;upsertRecord(a);});}
     return true;});
}
function toggleArchiveAccount(id){const a=records.find(x=>x.id===id);if(!a)return;
  a.archived=!a.archived;if(a.archived)a.isPrimary=false;
  upsertRecord(a);toast(a.archived?'Account archived (kept for history)':'Account restored');render();}
function editTransfer(id){
  const accts=alive('accounts').filter(a=>!a.archived);
  if(accts.length<1){toast('Add at least one account first');editAccount();return;}
  const opts=accts.map(a=>({value:a.id,label:accountLabel(a)}));
  const aedAcc=C.primaryAccount(records,'AED'),inrAcc=C.primaryAccount(records,'INR');
  recordForm('transfers',[
   {key:'title',label:'Title (e.g. Remittance to India)'},
   {key:'date',label:'Date',type:'date'},
   {key:'fromAccountId',label:'From account',type:'select',options:opts},
   {key:'toAccountId',label:'To account',type:'select',options:opts},
   {key:'sentAmount',label:'Sent amount (from-account currency)',type:'number'},
   {key:'rate',label:'Rate used (₹ per AED)',type:'number',step:'0.01'},
   {key:'feeAmount',label:'Fee charged on top (sent currency, optional)',type:'number'},
   {key:'receivedAmount',label:'Received amount — leave 0 to auto-calculate',type:'number'},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),
     title:'Remittance to India',rate:settings.aedRate,feeAmount:0,receivedAmount:0,
     fromAccountId:aedAcc?aedAcc.id:(accts[0]&&accts[0].id),
     toAccountId:inrAcc?inrAcc.id:(accts[1]&&accts[1].id)},
   id?'Edit transfer':'Transfer / remittance',
   rec=>{
     const from=records.find(x=>x.id===rec.fromAccountId);
     const to=records.find(x=>x.id===rec.toAccountId);
     if(!from||!to){toast('Choose both accounts');return false;}
     if(from.id===to.id){toast('From and To must be different accounts');return false;}
     if(!(rec.sentAmount>0)){toast('Sent amount must be greater than zero');return false;}
     rec.sentCurrency=from.currency;rec.receivedCurrency=to.currency;
     rec.feeCurrency=from.currency;
     if(!rec.rate)rec.rate=settings.aedRate;
     if(!rec.receivedAmount)
       rec.receivedAmount=C.transferReceived(rec.sentAmount,from.currency,to.currency,rec.rate,0);
     return true;});
}
/* ---- Gold holdings by source ---- */
function viewGold(){
  const g=C.goldSummary(records,settings);
  const purchases=alive('goldPurchases').sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  return `<h1>Gold</h1>
  <p class="sub">Your gold by source — O Gold app, Malabar Gold, Dia Gold (local) and marriage gold.
  Enter grams and total paid for each, plus today's rate per gram. Marriage gold stays separate
  from cash; investment gold counts in net worth only where you switch it on.</p>
  <div class="grid">
    ${kpi('Total gold',g.totalGrams+'g','Marriage '+g.marriageGrams+'g · investment '+g.investmentGrams+'g')}
    ${kpi('Current value',inr(g.totalValueINR),'At the rates you entered per holding')}
    ${kpi('Total invested',inr(g.totalInvestedINR))}
    ${kpi('Gain / loss',inr(g.totalGainINR),g.totalInvestedINR?Math.round(g.totalGainINR/g.totalInvestedINR*1000)/10+'% on invested':'Enter invested amounts to see gain')}
  </div>
  <button class="btn" onclick="editGoldPurchase()">＋ Gold purchase</button>
  <button class="btn secondary" onclick="editGoldHolding()">＋ Add gold source</button>
  ${g.rows.map(r=>{const h=r.holding;return `<div class="card">
    <div class="row"><h2>${esc(h.source)} <span class="tag">${esc(h.purity||'22K')}</span>
    <span class="tag">${esc(h.goalTag||'investment')}</span>
    ${h.includeInNetWorth?'<span class="tag">in net worth</span>':'<span class="tag">separate</span>'}</h2>
    <span><button class="btn small ghost" onclick="editGoldHolding('${h.id}')">Edit</button>
    <button class="btn small ghost" onclick="editGoldPurchase(null,'${h.id}')">＋ Buy</button>${delBtn(h.id)}</span></div>
    <div class="grid">
      ${kpi('Grams',r.grams+'g')}
      ${kpi('Invested',money(r.invested,r.currency),'Avg '+money(r.avgCostPerGram,r.currency)+'/g')}
      ${kpi('Rate / gram',r.ratePerGram?money(r.ratePerGram,r.currency):'— set rate','Edit holding to update today\'s rate')}
      ${kpi('Value now',money(r.value,r.currency),'≈ '+inr(r.valueINR))}
      ${kpi('Gain / loss',money(r.gain,r.currency),r.gainPct+'%')}
    </div>
    ${!r.grams?'<p class="note">👉 Enter what you hold: tap Edit and fill opening grams + total paid, or add each purchase with ＋ Buy. Nothing is guessed for you.</p>':''}
    ${h.notes?`<p class="note">${esc(h.notes)}</p>`:''}
  </div>`;}).join('')}
  <div class="card"><h2>Gold purchases</h2>
  ${purchases.length?purchases.map(x=>{const h=records.find(r=>r.id===x.holdingId);
    return `<div class="row"><span>${esc(x.date)} · ${esc(h?h.source:'Gold')} ${x.demo?'<span class="tag">demo</span>':''}
    ${x.notes?'<br><span class="note">'+esc(x.notes)+'</span>':''}</span>
    <span>${x.grams}g · ${money(x.amount,x.currency||'INR')}
    <button class="btn small ghost" onclick="editGoldPurchase('${x.id}')">Edit</button>${delBtn(x.id)}</span></div>`;}).join('')
    :'<p class="note">No purchases recorded yet. Monthly programme payments (e.g. Malabar) can each be one purchase entry with grams received.</p>'}</div>`;
}
function editGoldHolding(id){
  recordForm('goldHoldings',[
   {key:'source',label:'Source (e.g. O Gold (app), Malabar Gold, Dia Gold)'},
   {key:'purity',label:'Purity',type:'select',options:['22K','24K','18K']},
   {key:'currency',label:'Currency for amounts/rate',type:'select',options:['AED','INR']},
   {key:'openingGrams',label:'Opening grams (already held before purchase entries)',type:'number',step:'0.001'},
   {key:'openingInvested',label:'Opening total invested (in chosen currency)',type:'number'},
   {key:'ratePerGram',label:'Current rate per gram (in chosen currency)',type:'number',step:'0.01'},
   {key:'goalTag',label:'Purpose',type:'select',options:['investment','marriage']},
   {key:'includeInNetWorth',label:'Count value in net worth',type:'checkbox'},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{currency:'AED',purity:'22K',goalTag:'investment',includeInNetWorth:true},
   id?'Edit gold holding':'Add gold source');}
function editGoldPurchase(id,holdingId){
  const holdings=alive('goldHoldings');
  if(!holdings.length){toast('Add a gold source first');editGoldHolding();return;}
  recordForm('goldPurchases',[
   {key:'holdingId',label:'Gold source',type:'select',
     options:holdings.map(h=>({value:h.id,label:h.source}))},
   {key:'date',label:'Date',type:'date'},
   {key:'grams',label:'Grams bought',type:'number',step:'0.001'},
   {key:'amount',label:'Amount paid',type:'number'},
   {key:'currency',label:'Currency paid in',type:'select',options:['AED','INR']},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),
     holdingId:holdingId||holdings[0].id,currency:holdings[0].currency||'AED'},
   id?'Edit gold purchase':'Gold purchase',
   rec=>{if(!(rec.grams>0)){toast('Enter grams bought');return false;}return true;});}
/* ---- Credit cards + Tabby ---- */
function viewCards(){
  const cs=C.cardsSummary(records,settings);
  const txns=alive('cardTransactions').sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  return `<h1>Cards &amp; Tabby</h1>
  <p class="sub">Card purchase = expense now, bank unchanged, amount owed goes up.
  Repayment from a bank account = owed goes down, bank goes down — <strong>never a second expense</strong>.
  Tabby instalments work the same way. Outstanding is subtracted in net worth.</p>
  <div class="alert amber">🔒 Last 4 digits only — never a full card number, PIN or CVV.</div>
  <div class="grid">
    ${kpi('Total owed (cards + Tabby)',inr(cs.outstandingINR))}
    ${kpi('Next due',cs.dues.length?cs.dues[0].date:'—',
      cs.dues.length?esc(cs.dues[0].title)+' · '+money(cs.dues[0].amount,cs.dues[0].currency):'Nothing due')}
  </div>
  ${cs.dues.filter(d=>d.daysToDue<=5).map(d=>`<div class="alert amber">⏰ ${esc(d.title)} —
    ${money(d.amount,d.currency)} due ${esc(d.date)} (${d.daysToDue} day(s))${d.minDue?' · minimum '+money(d.minDue,d.currency):''}</div>`).join('')}
  <button class="btn" onclick="editCard()">＋ Add card / Tabby</button>
  <button class="btn secondary" onclick="editCardPurchase()">＋ Card purchase</button>
  <button class="btn secondary" onclick="editCardPayment()">💳 Repayment / instalment</button>
  <button class="btn ghost" onclick="editTabbyPlan()">＋ Tabby plan</button>
  ${cs.rows.length?cs.rows.map(r=>{const c=r.card;return `<div class="card">
    <div class="row"><h2>${esc(c.nickname||c.issuer||'Card')} ${c.issuer&&c.nickname?'· '+esc(c.issuer):''}
    <span class="tag">${c.kind==='tabby'?'Tabby':'Credit card'}</span> <span class="tag">${esc(r.currency)}</span>
    ${c.last4?' <span class="note">••'+esc(c.last4)+'</span>':''}${c.archived?' <span class="tag">archived</span>':''}</h2>
    <span><button class="btn small ghost" onclick="editCard('${c.id}')">Edit</button>
    <button class="btn small ghost" onclick="editCardPayment(null,'${c.id}')">Pay</button>${delBtn(c.id)}</span></div>
    <div class="grid">
      ${kpi('Outstanding',money(r.outstanding,r.currency),'≈ '+inr(r.outstandingINR))}
      ${kpi('Limit / available',r.limit?money(r.limit,r.currency):'—',r.limit?'Available '+money(r.availableCredit,r.currency):'Set a limit to see utilisation')}
      ${kpi('Utilisation',r.limit?r.utilisationPct+'%':'—',r.highUtilisation?'⚠ High — over 70% of limit':'')}
      ${kpi('Due date',r.dueDate||'—',r.outstanding>0?'Minimum due '+money(r.minDue,r.currency)+' · statement day '+(c.statementDay||'—'):'Nothing owed')}
    </div>${r.limit?bar(r.utilisationPct,r.highUtilisation?'red':r.utilisationPct>40?'amber':''):''}
    ${r.plans.length?`<h3>Tabby plans on this account</h3>${r.plans.map(planRow).join('')}`:''}
  </div>`;}).join('')
  :'<div class="card"><p class="note">No cards yet. Add each credit card and your Tabby account with limit, statement day and due day — dues then appear here, on the dashboard and in Calendar automatically.</p></div>'}
  ${cs.orphanPlans.length?`<div class="card"><h2>Tabby plans</h2>${cs.orphanPlans.map(planRow).join('')}</div>`:''}
  <div class="card"><h2>Card activity</h2>
  ${txns.length?txns.slice(0,40).map(x=>{const c=records.find(r=>r.id===x.cardId);
    return `<div class="row"><span>${esc(x.date)} · <span class="tag">${esc(x.kind)}</span>
    ${esc(x.merchant||x.title||'')} <span class="note">${esc(c?cardLabel(c):'')}</span>
    ${x.demo?'<span class="tag">demo</span>':''}</span>
    <span class="${x.kind==='payment'?'pos':'neg'}">${x.kind==='payment'?'−':'+'}${money(x.amount,x.currency||'AED')}
    ${delBtn(x.id)}</span></div>`;}).join('')
    :'<p class="note">No card purchases or repayments yet.</p>'}</div>`;
}
function planRow(p){const pl=p.plan;return `<div class="row">
  <span><strong>${esc(pl.merchant||'Tabby plan')}</strong>
  <br><span class="note">Total ${money(p.total,p.currency)} · paid ${money(p.paid,p.currency)}
  · ${p.instalmentsPaid}/${p.instalmentsTotal||'?'} instalments
  ${p.nextDue?' · next due '+esc(p.nextDue):' · complete ✅'}</span></span>
  <span><strong>${money(p.outstanding,p.currency)}</strong> left
  <button class="btn small ghost" onclick="editCardPayment(null,'${pl.cardId||''}','${pl.id}')">Pay instalment</button>
  <button class="btn small ghost" onclick="editTabbyPlan('${pl.id}')">Edit</button>${delBtn(pl.id)}</span></div>`;}
function editCard(id){
  recordForm('cards',[
   {key:'kind',label:'Type',type:'select',options:[{value:'credit',label:'Credit card'},{value:'tabby',label:'Tabby (BNPL)'}]},
   {key:'issuer',label:'Bank / issuer (e.g. FAB, HDFC, Tabby)'},
   {key:'nickname',label:'Nickname'},
   {key:'last4',label:'Last 4 digits ONLY (optional)'},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']},
   {key:'limit',label:'Credit limit (in chosen currency)',type:'number'},
   {key:'openingOutstanding',label:'Outstanding right now (opening)',type:'number'},
   {key:'statementDay',label:'Statement day of month (1–28)',type:'number'},
   {key:'dueDay',label:'Payment due day of month (1–28)',type:'number'},
   {key:'minDuePct',label:'Minimum due % of outstanding',type:'number',step:'0.5'},
   {key:'archived',label:'Archived / closed',type:'checkbox'},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{kind:'credit',currency:'AED',minDuePct:5,statementDay:1,dueDay:21},
   id?'Edit card':'Add card / Tabby',
   rec=>{rec.last4=String(rec.last4||'').replace(/\D/g,'').slice(-4);
     rec.name=rec.nickname||rec.issuer;return true;});}
function editCardPurchase(){
  const cards=alive('cards').filter(c=>!c.archived);
  if(!cards.length){toast('Add a card first');editCard();return;}
  recordForm('cardTransactions',[
   {key:'cardId',label:'Card',type:'select',options:cards.map(c=>({value:c.id,label:cardLabel(c)}))},
   {key:'merchant',label:'Merchant / what for'},
   {key:'category',label:'Category'},
   {key:'date',label:'Date',type:'date'},
   {key:'amount',label:'Amount',type:'number'},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']}],
   {date:new Date().toISOString().slice(0,10),currency:cards[0].currency||'AED',cardId:cards[0].id},
   'Card purchase (expense + owed up, bank unchanged)',
   rec=>{if(!(rec.amount>0)){toast('Enter amount');return false;}
     rec.kind='purchase';rec.aedRate=settings.aedRate;
     const amtINR=C.amountInCurrency(rec.amount,rec.currency,'INR',settings.aedRate);
     upsertRecord({collection:'transactions',type:'expense',title:rec.merchant||'Card purchase',
       category:rec.category||'Card',date:rec.date,currency:rec.currency,
       amountOriginal:rec.amount,amountINR:amtINR,amount:amtINR,aedRate:settings.aedRate,
       cardId:rec.cardId,notes:'Paid by card — repayment is not a second expense'});
     return true;});}
function editCardPayment(id,cardId,tabbyPlanId){
  const cards=alive('cards').filter(c=>!c.archived);
  const plans=alive('tabbyPlans');
  if(!cards.length&&!plans.length){toast('Add a card or Tabby plan first');editCard();return;}
  const plan=plans.find(p=>p.id===tabbyPlanId);
  recordForm('cardTransactions',[
   {key:'cardId',label:'Card / Tabby account',type:'select',
     options:cards.map(c=>({value:c.id,label:cardLabel(c)}))},
   {key:'tabbyPlanId',label:'Tabby plan (if instalment)',type:'select',
     options:[{value:'',label:'Not a Tabby instalment'}].concat(
       plans.map(p=>({value:p.id,label:(p.merchant||'Tabby plan')+' · '+money(p.total,p.currency||'AED')})))},
   {key:'accountId',label:'Paid from bank account',type:'select',options:accountOptions()},
   {key:'date',label:'Date',type:'date'},
   {key:'amount',label:'Amount paid',type:'number'},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{date:new Date().toISOString().slice(0,10),
     cardId:cardId||(plan?plan.cardId:'')||(cards[0]&&cards[0].id),
     tabbyPlanId:tabbyPlanId||'',
     amount:plan?plan.instalmentAmount:'',
     currency:plan?(plan.currency||'AED'):(cards[0]?cards[0].currency:'AED')},
   'Repayment / Tabby instalment (not an expense)',
   rec=>{if(!(rec.amount>0)){toast('Enter amount paid');return false;}
     rec.kind='payment';rec.aedRate=settings.aedRate;
     rec.merchant=rec.tabbyPlanId?'Tabby instalment':'Card repayment';
     if(!rec.tabbyPlanId)delete rec.tabbyPlanId;
     return true;});}
function editTabbyPlan(id){
  const cards=alive('cards').filter(c=>!c.archived);
  recordForm('tabbyPlans',[
   {key:'merchant',label:'Merchant / what you bought'},
   {key:'cardId',label:'Tabby account',type:'select',
     options:[{value:'',label:'No card record (plan only)'}].concat(
       cards.map(c=>({value:c.id,label:cardLabel(c)})))},
   {key:'total',label:'Total amount',type:'number'},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']},
   {key:'instalmentAmount',label:'Instalment amount',type:'number'},
   {key:'instalmentsTotal',label:'Number of instalments',type:'number'},
   {key:'nextDueDate',label:'Next instalment due date',type:'date'},
   {key:'notes',label:'Notes'}],
   records.find(x=>x.id===id)||{currency:'AED',instalmentsTotal:4,
     cardId:(cards.find(c=>c.kind==='tabby')||{}).id||''},
   id?'Edit Tabby plan':'Add Tabby plan',
   rec=>{if(!(rec.total>0)){toast('Enter total amount');return false;}
     if(!rec.instalmentAmount&&rec.instalmentsTotal)
       rec.instalmentAmount=C.round2(rec.total/rec.instalmentsTotal);
     // Buying on Tabby is an expense once, at purchase time.
     if(!id&&!rec.expenseRecorded){
       const amtINR=C.amountInCurrency(rec.total,rec.currency,'INR',settings.aedRate);
       upsertRecord({collection:'transactions',type:'expense',
         title:'Tabby: '+(rec.merchant||'purchase'),category:'Tabby',
         date:new Date().toISOString().slice(0,10),currency:rec.currency,
         amountOriginal:rec.total,amountINR:amtINR,amount:amtINR,
         aedRate:settings.aedRate,notes:'Tabby purchase — instalments are repayments, not new expenses'});
       rec.expenseRecorded=true;}
     return true;});}
/* ---- Import / Review Inbox (email alerts + CSV) ---- */
function viewInbox(){
  const items=alive('importInbox').sort((a,b)=>String(b.created_at||b.date).localeCompare(String(a.created_at||a.date)));
  const pending=items.filter(r=>r.status==='pending');
  const done=items.filter(r=>r.status!=='pending');
  return `<h1>Import Inbox</h1>
  <p class="sub">Paste bank / card / Tabby alert emails (or upload a CSV statement) and LifeTrack
  extracts date, amount, currency and merchant for your review. <strong>Nothing is posted
  automatically</strong> unless you switch on auto-approve in Settings — you approve, edit or
  reject each item. Duplicates are flagged.</p>
  <div class="card"><h2>Paste alert email text</h2>
  <textarea id="importText" rows="6" placeholder="e.g. (sample) AED 250.00 debited from your card ending 1234 at CARREFOUR on 26/12/2026. Avl bal AED 3,200"></textarea>
  <button class="btn" onclick="runImportText()">Extract &amp; add to review</button>
  <label>…or upload CSV statement (date, description, amount columns)</label>
  <input type="file" accept=".csv,text/csv" onchange="runImportCSV(this)">
  <p class="note">💡 Muse can also scan your connected Gmail on a schedule for bank/card/Tabby
  alerts and feed them here for review — ask Muse in chat to set that up. This app itself
  never reads your email.</p></div>
  <div class="card"><h2>To review (${pending.length})</h2>
  ${pending.length?pending.map(r=>`<div class="row"><span>
    <strong>${r.type==='income'?'+':'−'}${money(r.amount,r.currency)}</strong> · ${esc(r.merchant)}
    <br><span class="note">${esc(r.date)} · ${esc(r.source||'alert')}${r.last4?' · ••'+esc(r.last4):''}
    ${r.duplicate?' · ⚠ possible duplicate':''}
    ${r.accountId?' · matched account':''}${r.cardId?' · matched card':''}</span></span>
    <span><button class="btn small" onclick="approveImport('${r.id}')">✓ Approve</button>
    <button class="btn small ghost" onclick="editImport('${r.id}')">Edit</button>
    <button class="btn small danger" onclick="rejectImport('${r.id}')">Reject</button></span></div>`).join('')
    :'<p class="note">Nothing waiting. Paste an alert above to try it.</p>'}</div>
  ${done.length?`<div class="card"><h2>Processed</h2>${done.slice(0,20).map(r=>
    `<div class="row"><span>${esc(r.date)} · ${esc(r.merchant)} <span class="tag">${esc(r.status)}</span></span>
    <span>${money(r.amount,r.currency)}</span></div>`).join('')}</div>`:''}`;
}
function addImportItems(parsed){
  if(!parsed.length){toast('No amounts found — check the pasted text');return;}
  let added=0,dupes=0,auto=0;
  const inbox=alive('importInbox');
  parsed.forEach(item=>{
    const duplicate=C.isDuplicateImport(item,records,inbox);
    const match=C.matchImportTarget(item,records);
    const rec=upsertRecord(Object.assign({collection:'importInbox',status:'pending',
      duplicate,created_at:nowISO()},item,match));
    inbox.push(rec);added++;if(duplicate)dupes++;
    if(settings.importAutoApprove&&!duplicate&&(match.accountId||match.cardId)){
      approveImport(rec.id,true);auto++;}
  });
  toast(added+' item(s) extracted'+(dupes?' · '+dupes+' possible duplicate(s)':'')+
    (auto?' · '+auto+' auto-approved':' — review to approve'));
  go('inbox');
}
function runImportText(){addImportItems(C.parseAlertText(document.getElementById('importText').value));}
function runImportCSV(input){const f=input.files[0];if(!f)return;
  f.text().then(t=>addImportItems(C.parseCSVTransactions(t)));}
function approveImport(id,silent){
  const r=records.find(x=>x.id===id);if(!r||r.status!=='pending')return;
  const amtINR=C.amountInCurrency(r.amount,r.currency,'INR',settings.aedRate);
  const txn=upsertRecord({collection:'transactions',type:r.type,title:r.merchant,
    category:r.source==='tabby'?'Tabby':(r.type==='income'?'Income':'Imported'),
    date:r.date,currency:r.currency,amountOriginal:r.amount,amountINR:amtINR,amount:amtINR,
    aedRate:settings.aedRate,accountId:r.cardId?'':(r.accountId||''),
    cardId:r.cardId||'',notes:'Imported from alert inbox'});
  if(r.cardId&&r.type==='expense'){
    const ct=upsertRecord({collection:'cardTransactions',kind:'purchase',cardId:r.cardId,
      date:r.date,amount:r.amount,currency:r.currency,aedRate:settings.aedRate,
      merchant:r.merchant,notes:'Imported from alert inbox'});
    txn.cardTxnId=ct.id;upsertRecord(txn);}
  r.status='approved';r.linkedTxnId=txn.id;upsertRecord(r);
  if(!silent){toast('Approved — transaction added');render();}
}
function rejectImport(id){const r=records.find(x=>x.id===id);if(!r)return;
  r.status='rejected';upsertRecord(r);toast('Rejected');render();}
function editImport(id){
  recordForm('importInbox',[
   {key:'merchant',label:'Merchant / title'},
   {key:'date',label:'Date',type:'date'},
   {key:'type',label:'Type',type:'select',options:['expense','income']},
   {key:'amount',label:'Amount',type:'number'},
   {key:'currency',label:'Currency',type:'select',options:['AED','INR']},
   {key:'accountId',label:'Bank account',type:'select',options:accountOptions()},
   {key:'cardId',label:'OR card / Tabby',type:'select',options:cardOptions()}],
   records.find(x=>x.id===id)||{},'Edit imported item before approving',
   rec=>{rec.hash=C.alertHash(rec);rec.duplicate=false;return true;});}

/* ---- Budget / Calendar / Goals ---- */
function viewBudget(){
  const pay=C.emi(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const exp=settings.monthlyExpensesEstimate;
  const scenarios=[['A — Confirmed base',settings.skyDaysConfirmed,settings.waypointTarget],
    ['B — Negotiation target (not confirmed)',settings.skyDaysNegotiation,settings.waypointTarget],
    ['C — Stretch target (not confirmed)',settings.skyDaysStretch,15000]];
  const alloc=C.allocationCheck(availableCashINR(),alive('allocations'));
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
  ${(()=>{const dues=C.cardsSummary(records,settings).dues;
    return dues.length?`<div class="card"><h2>💳 Card / Tabby dues (automatic)</h2>${
      dues.map(d=>`<div class="row"><span>${esc(d.date)} · ${esc(d.title)}
      ${d.daysToDue<=5?' <span class="tag">due soon</span>':''}</span>
      <strong>${money(d.amount,d.currency)}</strong></div>`).join('')}</div>`:'';})()}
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
  const check=C.allocationCheck(availableCashINR(),allocs);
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
  const acct=nw.accounts;
  return `<h1>Net Worth</h1><p class="sub">Assets − liabilities, in INR and AED equivalent.
  Marriage gold is separate and never cash; investment gold counts only if you toggle it on per holding.
  A planned property is not counted as an asset (no double-counting with its loan).</p>
  ${nw.usingAccounts?`<div class="alert green">Bank accounts are the source of truth:
    the Settings “current savings” figure${nw.excludedBankCashAssets?' and bank/cash asset records ('+inr(nw.excludedBankCashAssets)+') are': ' is'}
    <strong>not</strong> added again — no double-counting.</div>`
    :`<div class="alert amber">No bank accounts yet — net worth uses asset records / the Settings
    savings figure. Add your AED + INR accounts for live balances.</div>`}
  <div class="grid">${kpi('Net worth',inr(nw.netWorth),'≈ '+aed(nw.netWorthAED)+' @ ₹'+settings.aedRate)}
  ${kpi('AED accounts',aed(acct.totalAED),'≈ '+inr(acct.totalAED*settings.aedRate))}
  ${kpi('INR accounts',inr(acct.totalINR),'≈ '+aed(settings.aedRate?acct.totalINR/settings.aedRate:0))}
  ${kpi('Accounts combined',inr(acct.combinedINR),'= '+aed(acct.combinedAED))}
  ${kpi('Investments',inr(nw.investments))}${kpi('Other assets',inr(nw.otherAssets))}
  ${kpi('Total assets (excl. gold/property)',inr(nw.assets))}
  ${kpi('Liabilities',inr(nw.liabilities))}
  ${kpi('Gold — all sources',nw.goldGrams+'g','Value '+inr(nw.gold.totalValueINR)+' · in net worth '+inr(nw.goldInNetWorth)+' · separate '+inr(nw.goldSeparateValueINR))}
  ${kpi('Cards + Tabby owed',inr(nw.cardOutstandingINR),'Subtracted from net worth')}</div>
  <div class="card"><h2>Breakdown</h2><table>
  <tr><td>INR accounts (in net worth)</td><td>${inr(acct.netWorthINR)}</td></tr>
  <tr><td>AED accounts (in net worth)</td><td>${aed(acct.netWorthAED)} ≈ ${inr(acct.netWorthAED*settings.aedRate)}</td></tr>
  <tr><td>Investments</td><td>${inr(nw.investments)}</td></tr>
  <tr><td>Other assets</td><td>${inr(nw.otherAssets)}</td></tr>
  ${nw.startingSavingsCounted?`<tr><td>Starting savings (Settings, until accounts/assets exist)</td><td>${inr(nw.startingSavingsCounted)}</td></tr>`:''}
  <tr><td>Gold counted in net worth (investment, toggled on)</td><td>${inr(nw.goldInNetWorth)}</td></tr>
  <tr><td>Gold kept separate (marriage / toggled off)</td><td>${inr(nw.goldSeparateValueINR)} — not counted</td></tr>
  <tr><td>Liabilities (incl. cards/Tabby ${inr(nw.cardOutstandingINR)})</td><td>−${inr(nw.liabilities)}</td></tr>
  <tr><td><strong>Net worth</strong></td><td><strong>${inr(nw.netWorth)} (≈ ${aed(nw.netWorthAED)})</strong></td></tr>
  </table>
  ${acct.rows.length?acct.rows.filter(r=>!r.account.archived).map(r=>`<div class="row">
    <span>${esc(accountLabel(r.account))}${r.account.includeInNetWorth===false?' <span class="tag">excluded</span>':''}</span>
    <strong>${money(r.balance,r.account.currency)}</strong></div>`).join('')
    :'<p class="note">No accounts yet.</p>'}
  <button class="btn small secondary" onclick="go('accounts')">Manage accounts</button></div>
  ${suggestionsCard(3)}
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
  const gap=C.fundingGap(cash.totalCash,availableCashINR(),settings.familyGiftReceived);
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
  ${kpi('Funding gap',inr(gap),'After available cash '+inr(availableCashINR())+' (accounts if added) and received gift only')}</div>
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
  Gold ${C.goldSummary(records,settings).marriageGrams||settings.goldGrams}g is held separately and never counted toward this cash budget.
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
  <div class="card"><h2>Gold (separate)</h2><p>${C.goldSummary(records,settings).marriageGrams||settings.goldGrams}g held separately from cash savings. Manage sources in the Gold tab. Not part of the ${inr(settings.marriageBudget)} cash target.</p></div>`;}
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
  const alloc=C.allocationCheck(availableCashINR(),alive('allocations'));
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
  return `<h1>Insights</h1><p class="sub">Rule-based checks on your own numbers, plus what to enter next.</p>
  ${suggestionsCard()}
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
  const m=thisMonth();const cf=C.monthlyCashflow(records,m);
  const inc=cf.income,exp=cf.expenses;
  const acct=C.accountsSummary(records,settings);
  const wp=C.waypointSummary(records);
  return `<h1>Reports</h1><p class="sub">Monthly summary for ${m}. Use Print → Save as PDF for a PDF copy.</p>
  <div class="card"><h2>Monthly summary</h2><table>
  <tr><td>Income recorded</td><td>${inr(inc)}</td></tr>
  <tr><td>Expenses recorded</td><td>${inr(exp)}</td></tr>
  <tr><td>Net</td><td>${inr(inc-exp)}</td></tr>
  <tr><td>Waypoint net profit (all time)</td><td>${inr(wp.netProfit)}</td></tr>
  <tr><td>Savings rate</td><td>${cf.savingsRate}% (transfers excluded)</td></tr>
  <tr><td>AED accounts</td><td>${aed(acct.totalAED)}</td></tr>
  <tr><td>INR accounts</td><td>${inr(acct.totalINR)}</td></tr>
  <tr><td>Accounts combined</td><td>${inr(acct.combinedINR)} (= ${aed(acct.combinedAED)})</td></tr>
  <tr><td>Net worth excl. gold</td><td>${inr(C.netWorth(records,settings).netWorth)}</td></tr></table>
  <p class="note">Transfers/remittances between your own accounts are not income or expenses and never affect savings rate.</p></div>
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
  <label><input type="checkbox" id="s_importAutoApprove" ${settings.importAutoApprove?'checked':''} style="width:auto">
  Auto-approve imported alerts that exactly match an account/card last-4 (off = always review first; recommended)</label>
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
function saveSettings(){const oldRate=settings.aedRate;
  SETTING_FIELDS.forEach(([k,l,t])=>{
    const v=document.getElementById('s_'+k).value;
    settings[k]=t==='number'?C.num(v):v;});
  ['conservative','realistic','optimistic'].forEach(sc=>
    ['salary','waypointProfit','monthlyExpenses'].forEach(f=>{
      settings.forecast[sc][f]=C.num(document.getElementById('fc_'+sc+'_'+f).value);}));
  settings.importAutoApprove=document.getElementById('s_importAutoApprove').checked;
  if(settings.aedRate!==oldRate)settings.aedRateUpdatedAt=new Date().toISOString().slice(0,10);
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
  const demoAed=upsertRecord({collection:'accounts',demo:true,nickname:'Demo UAE account',
    bankName:'Demo Bank',name:'Demo UAE account',type:'salary',currency:'AED',
    openingBalance:2000,openingDate:d,includeInNetWorth:true,isPrimary:true,isSalaryAccount:true});
  const demoInr=upsertRecord({collection:'accounts',demo:true,nickname:'Demo India account',
    bankName:'Demo Bank',name:'Demo India account',type:'savings',currency:'INR',
    openingBalance:10000,openingDate:d,includeInNetWorth:true,isPrimary:true});
  upsertRecord({collection:'transfers',demo:true,title:'Demo remittance',date:d,
    fromAccountId:demoAed.id,toAccountId:demoInr.id,sentAmount:500,sentCurrency:'AED',
    receivedAmount:12000,receivedCurrency:'INR',rate:settings.aedRate,feeAmount:10,feeCurrency:'AED'});
  [['transactions',{title:'Demo: groceries',type:'expense',category:'Food',date:d,currency:'INR',amountOriginal:2500,amountINR:2500,amount:2500}],
   ['waypoint',{title:'Demo: Thailand package',kind:'revenue',status:'received',date:d,amount:45000}],
   ['waypoint',{title:'Demo: supplier cost',kind:'cost',status:'paid',date:d,amount:36000}],
   ['calendar',{title:'Demo: rent due',date:d,amount:12000,kind:'bill'}]
  ].forEach(([col,r])=>upsertRecord(Object.assign({collection:col,demo:true},r)));
  const demoCard=upsertRecord({collection:'cards',demo:true,kind:'credit',issuer:'Demo Bank',
    nickname:'Demo card',currency:'AED',limit:5000,statementDay:1,dueDay:21,minDuePct:5,openingOutstanding:0});
  upsertRecord({collection:'cardTransactions',demo:true,kind:'purchase',cardId:demoCard.id,
    date:d,amount:300,currency:'AED',merchant:'Demo store'});
  const demoGold=alive('goldHoldings')[0];
  if(demoGold)upsertRecord({collection:'goldPurchases',demo:true,holdingId:demoGold.id,
    date:d,grams:1,amount:250,currency:'AED',notes:'Demo gold purchase'});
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
const VIEWS={daily:viewDaily,stats:viewStats,more:viewMore,dashboard:viewDashboard,accounts:viewAccounts,cards:viewCards,gold:viewGold,inbox:viewInbox,transactions:viewTransactions,income:viewIncome,
 expenses:viewExpenses,budget:viewBudget,calendar:viewCalendar,goals:viewGoals,
 networth:viewNetWorth,waypoint:viewWaypoint,property:viewProperty,marriage:viewMarriage,
 emergency:viewEmergency,relocation:viewRelocation,compare:viewCompare,forecast:viewForecast,
 insights:viewInsights,reports:viewReports,settings:viewSettings};
function render(){renderNav();
  document.getElementById('view').innerHTML=searchQ?viewSearch():(VIEWS[route]||viewDaily)();
  if(document.getElementById('convAmt'))convCalc();
  renderSyncPill();}
function applyTheme(){const dark=settings.theme==='dark'||
  (settings.theme==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme=dark?'dark':'light';}
document.getElementById('themeBtn').onclick=()=>{
  settings.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';
  persist();applyTheme();};
document.getElementById('syncPill').onclick=()=>{if(supaConfigured()&&syncState.session)syncNow();else go('settings');};
document.getElementById('quickAdd').onclick=()=>openAddSheet();
document.getElementById('globalSearch').addEventListener('input',e=>{
  searchQ=e.target.value.trim();render();});
seedGoldHoldings();
applyTheme();persist();render();
function seedGoldHoldings(){
  if(alive('goldHoldings').length)return;
  const seeds=[
   {id:'11111111-1111-4111-8111-111111111111',source:'O Gold (app)',currency:'AED',purity:'24K',goalTag:'investment',includeInNetWorth:true},
   {id:'22222222-2222-4222-8222-222222222222',source:'Malabar Gold',currency:'AED',purity:'22K',goalTag:'investment',includeInNetWorth:true,
     notes:'Gold programme — enter grams bought and total paid so far. Do not guess.'},
   {id:'33333333-3333-4333-8333-333333333333',source:'Dia Gold (local/offline)',currency:'INR',purity:'22K',goalTag:'investment',includeInNetWorth:true},
   {id:'44444444-4444-4444-8444-444444444444',source:'Marriage gold (existing)',currency:'INR',purity:'22K',goalTag:'marriage',includeInNetWorth:false,
     openingGrams:C.num(settings.goldGrams),notes:'Kept separate from cash and from the marriage cash budget.'}];
  seeds.forEach(x=>upsertRecord(Object.assign({collection:'goldHoldings',
    openingGrams:0,openingInvested:0,ratePerGram:0},x)));
}
