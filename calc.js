/* LifeTrack calc.js - pure calculations, browser + node */
(function(root){
'use strict';
const num=v=>{const n=parseFloat(v);return isFinite(n)?n:0;};
const round2=v=>Math.round(num(v)*100)/100;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function emi(principal,annualRatePct,years){
  const P=num(principal),r=num(annualRatePct)/1200,n=Math.round(num(years)*12);
  if(P<=0||n<=0)return 0; if(r===0)return round2(P/n);
  return round2(P*r*Math.pow(1+r,n)/(Math.pow(1+r,n)-1));
}
function amortisation(principal,annualRatePct,years){
  const P=num(principal),r=num(annualRatePct)/1200,n=Math.round(num(years)*12);
  const pay=emi(P,annualRatePct,years);let bal=P;const rows=[];
  for(let m=1;m<=n;m++){const interest=round2(bal*r);let princ=round2(pay-interest);
    if(m===n||princ>bal){princ=round2(bal);} bal=round2(bal-princ);
    rows.push({month:m,payment:round2(princ+interest),principal:princ,interest,balance:Math.max(0,bal)});
    if(bal<=0)break;}
  return rows;
}
function ltv(loan,propertyValue){return num(propertyValue)>0?round2(num(loan)/num(propertyValue)*100):0;}
function cashRequiredForProperty(s){
  const price=num(s.propertyPrice),down=num(s.downPayment);
  const stamp=price*num(s.stampDutyPct)/100,reg=price*num(s.registrationPct)/100;
  const other=num(s.propertyOtherCharges);
  return {price,downPayment:down,stampDuty:round2(stamp),registration:round2(reg),
    otherCharges:other,totalCash:round2(down+stamp+reg+other)};
}
function fundingGap(cashRequired,availableCash,familyGiftReceived){
  // gift only counts when actually received
  return round2(Math.max(0,num(cashRequired)-num(availableCash)-num(familyGiftReceived)));
}
function incomeAchievement(expected,received){
  expected=num(expected);received=num(received);
  return {expected,received,pending:round2(Math.max(0,expected-received)),
    pct:expected>0?round2(received/expected*100):0};
}
function waypointSummary(records){
  let revenue=0,costs=0,pending=0,transferred=0;
  (records||[]).forEach(r=>{if(r.deleted_at)return;
    if(r.collection==='waypoint'){const amt=num(r.amount);
      if(r.kind==='revenue'){if(r.status==='received')revenue+=amt;else pending+=amt;}
      else if(r.kind==='cost')costs+=amt;
      else if(r.kind==='transfer')transferred+=amt;}});
  const netProfit=round2(revenue-costs);
  return {revenue:round2(revenue),costs:round2(costs),netProfit,pending:round2(pending),
    transferred:round2(transferred),availableToTransfer:round2(Math.max(0,netProfit-transferred)),
    margin:revenue>0?round2(netProfit/revenue*100):0};
}
function canTransferProfit(summary,amount){
  amount=num(amount);
  if(amount<=0)return{ok:false,reason:'Amount must be greater than zero.'};
  if(amount>num(summary.availableToTransfer)+0.001)
    return{ok:false,reason:'Transfer exceeds realised net profit available ('+summary.availableToTransfer+'). Revenue is not profit.'};
  return{ok:true,reason:''};
}
function requiredMonthly(target,saved,monthsLeft){
  const gap=Math.max(0,num(target)-num(saved));
  if(gap===0)return 0; if(num(monthsLeft)<=0)return round2(gap);
  return round2(gap/num(monthsLeft));
}
function monthsBetween(fromDate,toDate){
  const a=new Date(fromDate),b=new Date(toDate);
  return (b.getFullYear()-a.getFullYear())*12+(b.getMonth()-a.getMonth())+
    (b.getDate()>=a.getDate()?0:-0.5);
}
function daysUntil(dateStr,now){
  const t=new Date(dateStr+'T00:00:00'),n=now?new Date(now):new Date();
  n.setHours(0,0,0,0);return Math.round((t-n)/86400000);
}
function convertAED(amountAED,rateFrozen){return round2(num(amountAED)*num(rateFrozen));}
function netWorth(records,settings){
  let assets=0,liabilities=0,goldGrams=0,goldValue=0,cash=0;
  (records||[]).forEach(r=>{if(r.deleted_at)return;
    if(r.collection==='assets'){const v=num(r.value);
      if(r.kind==='gold'){goldGrams+=num(r.grams);goldValue+=v;} // gold tracked separately
      else if(r.kind==='property'){/* excluded: no double-count with loan/planned home */}
      else{assets+=v;if(r.kind==='cash'||r.kind==='bank')cash+=v;}}
    if(r.collection==='liabilities')liabilities+=num(r.amount);});
  // settings starting savings counted only if no asset records yet (flag)
  return {assets:round2(assets),liabilities:round2(liabilities),
    netWorth:round2(assets-liabilities),goldGrams:round2(goldGrams),
    goldValueSeparate:round2(goldValue),cash:round2(cash)};
}
function goalProgress(goal,allocations){
  const allocated=(allocations||[]).filter(a=>!a.deleted_at&&a.goalId===goal.id)
    .reduce((s,a)=>s+num(a.amount),0);
  const target=num(goal.target);
  return {target,allocated:round2(allocated),remaining:round2(Math.max(0,target-allocated)),
    pct:target>0?round2(clamp(allocated/target*100,0,100)):0};
}
function totalAllocated(allocations){return round2((allocations||[])
  .filter(a=>!a.deleted_at).reduce((s,a)=>s+num(a.amount),0));}
function allocationCheck(availableCash,allocations){
  const total=totalAllocated(allocations);
  return {availableCash:num(availableCash),totalAllocated:total,
    unallocated:round2(num(availableCash)-total),overAllocated:total>num(availableCash)+0.001};
}
function budgetScenario(salary,waypointProfit,emiAmt,expenses){
  const income=num(salary)+num(waypointProfit);
  const beforeEMI=round2(income-num(expenses));
  const afterEMI=round2(beforeEMI-num(emiAmt));
  return {salary:num(salary),waypointProfit:num(waypointProfit),income:round2(income),
    expenses:num(expenses),emi:num(emiAmt),beforeEMI,afterEMI,
    emiPctOfSalary:num(salary)>0?round2(num(emiAmt)/num(salary)*100):0};
}
function emergencyStatus(saved,target,monthlyEssentials){
  const dynamic=round2(num(monthlyEssentials)*6);
  const effective=Math.max(num(target),dynamic);
  const pct=effective>0?saved/effective*100:0;
  const level=pct>=100?'green':pct>=50?'amber':'red';
  return {saved:num(saved),target:num(target),dynamicTarget:dynamic,effectiveTarget:effective,
    pct:round2(pct),level,monthsCovered:num(monthlyEssentials)>0?round2(num(saved)/num(monthlyEssentials)):0};
}
function forecast24(settings,scenario){
  // Jan 2027 - Dec 2028, editable assumptions per scenario
  const a=(settings.forecast&&settings.forecast[scenario])||{};
  const salary=num(a.salary!=null?a.salary:settings.skyDaysConfirmed);
  const profit=num(a.waypointProfit!=null?a.waypointProfit:settings.waypointTarget);
  const expenses=num(a.monthlyExpenses!=null?a.monthlyExpenses:settings.monthlyExpensesEstimate);
  const startCash=num(settings.currentSavings);
  const reserve=num(settings.emergencyTarget);
  const cashNeeded=cashRequiredForProperty(settings).totalCash;
  let cash=startCash;const rows=[];let earliestProperty=null;
  for(let i=0;i<24;i++){
    const y=2027+Math.floor(i/12),m=(i%12)+1;
    const net=salary+profit-expenses;cash=round2(cash+net);
    const disposable=round2(cash-reserve);
    const canBuy=disposable>=cashNeeded;
    if(canBuy&&!earliestProperty)earliestProperty=y+'-'+String(m).padStart(2,'0');
    rows.push({month:y+'-'+String(m).padStart(2,'0'),income:round2(salary+profit),
      expenses,net:round2(net),cash,disposable,negative:cash<0,canBuyProperty:canBuy});
  }
  return {rows,earliestPropertyMonth:earliestProperty,cashNeeded,emergencyReserve:reserve};
}
function uaeVsCalicut(settings){
  const horizons=[6,12,18,24];
  const uaeMonthly=num(settings.uaeMonthlySavingsMid)*num(settings.aedRate); // INR
  const scenarios={
    'UAE (stay)':uaeMonthly,
    'Calicut salary only':num(settings.skyDaysConfirmed)-num(settings.monthlyExpensesEstimate),
    'Calicut salary + Waypoint':num(settings.skyDaysConfirmed)+num(settings.waypointTarget)-num(settings.monthlyExpensesEstimate)};
  const out={};
  Object.keys(scenarios).forEach(k=>{out[k]={monthlyDisposable:round2(scenarios[k]),horizons:{}};
    horizons.forEach(h=>out[k].horizons[h]=round2(scenarios[k]*h));});
  return out;
}
function stressTests(settings){
  const pay=emi(settings.loanAmount,settings.loanRatePct,settings.loanYears);
  const exp=num(settings.monthlyExpensesEstimate);
  const mk=(label,income)=>({label,income:round2(income),emi:pay,expenses:exp,
    surplus:round2(income-pay-exp),emiPct:income>0?round2(pay/income*100):0,
    warn:income>0&&pay/income>0.4});
  return [mk('Salary only (confirmed ₹50,000)',settings.skyDaysConfirmed),
    mk('Salary + Waypoint target',num(settings.skyDaysConfirmed)+num(settings.waypointTarget)),
    mk('Zero business income',settings.skyDaysConfirmed)];
}
function makeBackup(settings,records){
  return {app:'LifeTrack',version:1,exported_at:new Date().toISOString(),
    settings:JSON.parse(JSON.stringify(settings||{})),
    records:JSON.parse(JSON.stringify(records||[]))};
}
function parseBackup(obj){
  if(!obj||typeof obj!=='object')throw new Error('Not a valid backup object');
  let settings=obj.settings||{},records=[];
  if(Array.isArray(obj.records))records=obj.records;
  else if(obj.records&&typeof obj.records==='object'){
    Object.keys(obj.records).forEach(col=>{(obj.records[col]||[]).forEach(r=>{
      records.push(Object.assign({},r,{collection:r.collection||col}));});});
  }else if(obj.collections&&typeof obj.collections==='object'){
    Object.keys(obj.collections).forEach(col=>{(obj.collections[col]||[]).forEach(r=>{
      records.push(Object.assign({},r,{collection:r.collection||col}));});});
  }
  records=records.filter(r=>r&&r.collection).map(r=>Object.assign(
    {id:r.id||('imp-'+Math.random().toString(36).slice(2,10))},r));
  return {settings,records};
}
function mergeRecords(existing,incoming){
  const map={};(existing||[]).forEach(r=>map[r.id]=r);
  let added=0,updated=0;
  (incoming||[]).forEach(r=>{if(!map[r.id]){map[r.id]=r;added++;}
    else if(String(r.updated_at||'')>String(map[r.id].updated_at||'')){map[r.id]=r;updated++;}});
  return {records:Object.values(map),added,updated};
}
function sortQueue(queue){return (queue||[]).slice().sort((a,b)=>
  String(a.queued_at||'').localeCompare(String(b.queued_at||''))||String(a.id).localeCompare(String(b.id)));}
function transactionsToCSV(records){
  const esc=v=>'"'+String(v==null?'':v).replace(/"/g,'""')+'"';
  const head=['date','type','category','title','amount_inr','currency','amount_original','aed_rate_frozen','notes'];
  const lines=[head.join(',')];
  (records||[]).filter(r=>r.collection==='transactions'&&!r.deleted_at)
    .sort((a,b)=>String(a.date).localeCompare(String(b.date)))
    .forEach(r=>lines.push([r.date,r.type,r.category,r.title,r.amountINR||r.amount,
      r.currency||'INR',r.amountOriginal||r.amount,r.aedRate||'',r.notes||''].map(esc).join(',')));
  return lines.join('\n');
}
function defaultSettings(){
  return {name:'',currentRole:'',relocateTo:'',relocateYear:2027,
    currentSavings:0,debts:0,uaeSalaryAED:0,uaeFoodAccommodationProvided:false,
    uaeSavingsLowAED:0,uaeSavingsHighAED:0,uaeMonthlySavingsMid:0,uaeMonthsLeft:0,
    skyDaysConfirmed:0,skyDaysNegotiation:0,skyDaysStretch:0,
    waypointTarget:0,marriageDate:'2028-12-01',marriageBudget:0,
    marriageBudgetLow:0,marriageBudgetHigh:0,goldGrams:0,
    propertyPrice:0,loanAmount:0,downPayment:0,familyGiftExpected:0,
    familyGiftReceived:0,loanRatePct:8.5,loanYears:20,emiPreferredLow:0,
    emiPreferredHigh:0,emiMax:0,emergencyTarget:0,
    aedRate:24,stampDutyPct:7,registrationPct:2,propertyOtherCharges:0,
    monthlyExpensesEstimate:0,monthlyEssentials:0,
    forecast:{conservative:{salary:0,waypointProfit:0,monthlyExpenses:0},
      realistic:{salary:0,waypointProfit:0,monthlyExpenses:0},
      optimistic:{salary:0,waypointProfit:0,monthlyExpenses:0}},
    supabaseUrl:'https://cxcclkvemddaawqhqmli.supabase.co',
    supabaseAnonKey:'sb_publishable_1xNupwzGo8bv7_0X4qLhkw_zFs4idRS',theme:'auto'};
}
const api={num,round2,clamp,emi,amortisation,ltv,cashRequiredForProperty,fundingGap,
  incomeAchievement,waypointSummary,canTransferProfit,requiredMonthly,monthsBetween,
  daysUntil,convertAED,netWorth,goalProgress,totalAllocated,allocationCheck,
  budgetScenario,emergencyStatus,forecast24,uaeVsCalicut,stressTests,makeBackup,
  parseBackup,mergeRecords,sortQueue,transactionsToCSV,defaultSettings};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.LifeCalc=api;
})(typeof window!=='undefined'?window:globalThis);
