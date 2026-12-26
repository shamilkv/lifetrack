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
/* ---- Multiple bank accounts (AED + INR), transfers, converter ---- */
function aliveRecs(records,col){return (records||[]).filter(r=>r.collection===col&&!r.deleted_at);}
function txnOriginalAmount(r){
  if(r.amountOriginal!=null)return num(r.amountOriginal);
  if(r.currency==='AED'&&num(r.aedRate)>0)return round2(num(r.amountINR!=null?r.amountINR:r.amount)/num(r.aedRate));
  return num(r.amountINR!=null?r.amountINR:r.amount);
}
function amountInCurrency(amount,fromCurrency,toCurrency,rate){
  amount=num(amount);rate=num(rate);
  if(!fromCurrency||!toCurrency||fromCurrency===toCurrency)return round2(amount);
  if(rate<=0)return 0;
  if(fromCurrency==='AED'&&toCurrency==='INR')return round2(amount*rate);
  if(fromCurrency==='INR'&&toCurrency==='AED')return round2(amount/rate);
  return round2(amount);
}
function convertCurrency(amount,fromCurrency,toCurrency,rate,feePct,feeFixed){
  amount=num(amount);rate=num(rate);feePct=num(feePct);feeFixed=num(feeFixed);
  const gross=amountInCurrency(amount,fromCurrency,toCurrency,rate);
  const fee=round2(gross*feePct/100+feeFixed);
  return {amount:round2(amount),fromCurrency,toCurrency,rate,
    gross,fee,feePct,net:round2(gross-fee),
    effectiveRate:amount>0?round2((gross-fee)/amount*10000)/10000:0};
}
function transferReceived(sentAmount,fromCurrency,toCurrency,rate,feePct){
  // Fee (if any) is charged on top in the sent currency, so the received
  // amount is based on the full sent amount; feePct here is a spread/charge
  // deducted from the received side when the user models it that way.
  return convertCurrency(sentAmount,fromCurrency,toCurrency,rate,feePct||0,0).net;
}
function accountBalances(records,settings){
  const rate=num(settings&&settings.aedRate)||24;
  const accounts=aliveRecs(records,'accounts');
  const map={};
  accounts.forEach(a=>{map[a.id]={account:a,balance:round2(num(a.openingBalance)),
    moneyIn:0,moneyOut:0,transfersIn:0,transfersOut:0,fees:0,linkedCount:0};});
  aliveRecs(records,'transactions').forEach(r=>{
    if(!r.accountId||!map[r.accountId])return;
    if(r.type!=='income'&&r.type!=='expense')return; // transfers are separate records
    const acc=map[r.accountId].account;
    const amt=amountInCurrency(txnOriginalAmount(r),r.currency||'INR',acc.currency,
      num(r.aedRate)||rate);
    if(r.type==='income'){map[r.accountId].balance=round2(map[r.accountId].balance+amt);
      map[r.accountId].moneyIn=round2(map[r.accountId].moneyIn+amt);}
    else{map[r.accountId].balance=round2(map[r.accountId].balance-amt);
      map[r.accountId].moneyOut=round2(map[r.accountId].moneyOut+amt);}
    map[r.accountId].linkedCount++;
  });
  aliveRecs(records,'income').forEach(r=>{
    if(!r.accountId||!map[r.accountId])return;
    const acc=map[r.accountId].account;
    const amt=amountInCurrency(num(r.received),r.currency||'INR',acc.currency,
      num(r.aedRate)||rate);
    if(amt!==0){map[r.accountId].balance=round2(map[r.accountId].balance+amt);
      map[r.accountId].moneyIn=round2(map[r.accountId].moneyIn+amt);
      map[r.accountId].linkedCount++;}
  });
  aliveRecs(records,'transfers').forEach(t=>{
    const fee=num(t.feeAmount);
    if(t.fromAccountId&&map[t.fromAccountId]){
      const acc=map[t.fromAccountId].account;
      const sent=amountInCurrency(num(t.sentAmount),t.sentCurrency||acc.currency,acc.currency,num(t.rate)||rate);
      const feeInAcc=(t.feeCurrency&&t.feeCurrency!==acc.currency)
        ?amountInCurrency(fee,t.feeCurrency,acc.currency,num(t.rate)||rate):fee;
      map[t.fromAccountId].balance=round2(map[t.fromAccountId].balance-sent-feeInAcc);
      map[t.fromAccountId].transfersOut=round2(map[t.fromAccountId].transfersOut+sent);
      map[t.fromAccountId].fees=round2(map[t.fromAccountId].fees+feeInAcc);
      map[t.fromAccountId].linkedCount++;
    }
    if(t.toAccountId&&map[t.toAccountId]){
      const acc=map[t.toAccountId].account;
      const recv=amountInCurrency(num(t.receivedAmount),t.receivedCurrency||acc.currency,acc.currency,num(t.rate)||rate);
      map[t.toAccountId].balance=round2(map[t.toAccountId].balance+recv);
      map[t.toAccountId].transfersIn=round2(map[t.toAccountId].transfersIn+recv);
      map[t.toAccountId].linkedCount++;
    }
  });
  aliveRecs(records,'cardTransactions').forEach(r=>{
    if(r.kind!=='payment'||!r.accountId||!map[r.accountId])return;
    const acc=map[r.accountId].account;
    const amt=amountInCurrency(num(r.amount),r.currency||acc.currency,acc.currency,
      num(r.aedRate)||rate);
    map[r.accountId].balance=round2(map[r.accountId].balance-amt);
    map[r.accountId].moneyOut=round2(map[r.accountId].moneyOut+amt);
    map[r.accountId].linkedCount++;
  });
  return accounts.map(a=>map[a.id]);
}
function accountsSummary(records,settings){
  const rate=num(settings&&settings.aedRate)||24;
  const rows=accountBalances(records,settings);
  const active=rows.filter(r=>!r.account.archived);
  const included=active.filter(r=>r.account.includeInNetWorth!==false);
  const sum=(list,cur)=>round2(list.filter(r=>r.account.currency===cur)
    .reduce((s,r)=>s+r.balance,0));
  const totalAED=sum(active,'AED'),totalINR=sum(active,'INR');
  const nwAED=sum(included,'AED'),nwINR=sum(included,'INR');
  return {rows,activeCount:active.length,totalAED,totalINR,
    combinedINR:round2(totalINR+totalAED*rate),
    combinedAED:rate>0?round2(totalAED+totalINR/rate):totalAED,
    netWorthAED:nwAED,netWorthINR:nwINR,
    netWorthCombinedINR:round2(nwINR+nwAED*rate),rate,
    hasAccounts:rows.length>0,hasActiveAccounts:active.length>0};
}
function primaryAccount(records,currency){
  const list=aliveRecs(records,'accounts').filter(a=>!a.archived&&a.currency===currency);
  return list.find(a=>a.isPrimary)||list[0]||null;
}
function monthlyCashflow(records,month){
  // Transfers between own accounts are neither income nor expense.
  let income=0,expenses=0;
  aliveRecs(records,'transactions').forEach(r=>{
    if(String(r.date||'').slice(0,7)!==month)return;
    const v=num(r.amountINR!=null?r.amountINR:r.amount);
    if(r.type==='income')income+=v;else if(r.type==='expense')expenses+=v;});
  income=round2(income);expenses=round2(expenses);
  return {month,income,expenses,net:round2(income-expenses),
    savingsRate:income>0?round2((income-expenses)/income*100):0};
}
function netWorth(records,settings){
  settings=settings||{};
  const rate=num(settings.aedRate)||24;
  const acct=accountsSummary(records,settings);
  const usingAccounts=acct.hasActiveAccounts;
  let assets=0,liabilities=0,goldGrams=0,goldValue=0,cash=0;
  let investments=0,otherAssets=0,excludedBankCashAssets=0,liabilityRecords=0;
  (records||[]).forEach(r=>{if(r.deleted_at)return;
    if(r.collection==='assets'){const v=num(r.value);
      if(r.kind==='gold'){goldGrams+=num(r.grams);goldValue+=v;} // gold tracked separately
      else if(r.kind==='property'){/* excluded: no double-count with loan/planned home */}
      else if((r.kind==='bank'||r.kind==='cash')&&usingAccounts){
        excludedBankCashAssets+=v; // accounts are the source of truth now
      }
      else{assets+=v;
        if(r.kind==='cash'||r.kind==='bank')cash+=v;
        else if(r.kind==='investment')investments+=v;
        else otherAssets+=v;}}
    if(r.collection==='liabilities'){liabilities+=num(r.amount);liabilityRecords++;}});
  // Starting savings / debts from Settings count only until real records
  // replace them — never on top of account balances or asset records.
  let startingSavingsCounted=0;
  if(!usingAccounts&&cash===0&&num(settings.currentSavings)>0){
    startingSavingsCounted=num(settings.currentSavings);
    assets+=startingSavingsCounted;cash+=startingSavingsCounted;}
  let settingsDebtsCounted=0;
  if(liabilityRecords===0&&num(settings.debts)>0){
    settingsDebtsCounted=num(settings.debts);liabilities+=settingsDebtsCounted;}
  const gold=goldSummary(records,settings);
  const cards=cardsSummary(records,settings);
  let goldInNetWorth=0;
  if(gold.hasHoldings){
    goldGrams=gold.totalGrams;goldValue=gold.totalValueINR;
    goldInNetWorth=gold.includedValueINR;
  }
  liabilities=round2(liabilities+cards.outstandingINR);
  const accountsINR=usingAccounts?acct.netWorthCombinedINR:0;
  const totalAssets=round2(assets+accountsINR+goldInNetWorth);
  return {assets:totalAssets,liabilities:round2(liabilities),
    netWorth:round2(totalAssets-liabilities),
    netWorthAED:rate>0?round2((totalAssets-liabilities)/rate):0,
    goldGrams:round2(goldGrams),goldValueSeparate:round2(goldValue),
    cash:round2(cash+(usingAccounts?accountsINR:0)),
    usingAccounts,accounts:acct,accountsCombinedINR:round2(accountsINR),
    investments:round2(investments),otherAssets:round2(otherAssets),
    excludedBankCashAssets:round2(excludedBankCashAssets),
    currentSavingsExcluded:usingAccounts||cash>0,
    startingSavingsCounted:round2(startingSavingsCounted),
    settingsDebtsCounted:round2(settingsDebtsCounted),rate,
    gold:gold,goldInNetWorth:round2(goldInNetWorth),
    goldSeparateValueINR:round2(gold.hasHoldings?gold.separateValueINR:goldValue),
    marriageGoldGrams:round2(gold.marriageGrams),
    cards:cards,cardOutstandingINR:cards.outstandingINR};
}
function accountSuggestions(records,settings,now){
  settings=settings||{};const out=[];
  const accounts=aliveRecs(records,'accounts').filter(a=>!a.archived);
  const acct=accountsSummary(records,settings);
  const today=now?new Date(now):new Date();
  const push=(id,title,action)=>out.push({id,title,action});
  if(!accounts.length){
    push('add-accounts','Add each bank account with today\'s balance',
      'Accounts → Add account. Enter bank, AED or INR, and the balance right now as the opening balance. Net worth then comes from real balances, not the Settings savings figure.');
  }
  if(accounts.length&&!accounts.some(a=>a.currency==='AED'))
    push('add-aed-account','No AED account yet',
      'Add your UAE salary/current account in AED so salary, remittances and the AED total are tracked in the currency you hold.');
  if(accounts.length&&!accounts.some(a=>a.currency==='INR'))
    push('add-inr-account','No INR account yet',
      'Add your India account(s) — savings, NRE/NRO — in INR so remittances land somewhere visible.');
  ['AED','INR'].forEach(cur=>{
    const list=accounts.filter(a=>a.currency===cur);
    if(list.length&&!list.some(a=>a.isPrimary))
      push('primary-'+cur,'Mark a primary '+cur+' account',
        'The primary account is pre-selected when you add '+cur+' income or expenses.');
  });
  if(accounts.length&&!accounts.some(a=>a.isSalaryAccount))
    push('salary-account','Mark your salary account',
      'Edit the account your salary lands in and tick "Salary account" so salary credits are easy to spot and reconcile.');
  const unlinked=aliveRecs(records,'transactions')
    .filter(r=>(r.type==='income'||r.type==='expense')&&!r.accountId).length;
  if(unlinked>0)
    push('link-transactions',unlinked+' transaction(s) not linked to an account',
      'Edit them and pick the account the money moved through — unlinked entries do not change any balance.');
  const rateAt=settings.aedRateUpdatedAt?new Date(settings.aedRateUpdatedAt):null;
  const rateAgeDays=rateAt?Math.floor((today-rateAt)/86400000):null;
  if(accounts.some(a=>a.currency==='AED')&&(rateAgeDays===null||rateAgeDays>30))
    push('update-rate','Check the AED→INR rate',
      'Settings rate is ₹'+(settings.aedRate||24)+(rateAgeDays===null?' (never updated)':' ('+rateAgeDays+' days old)')+
      '. Update it to today\'s remittance rate — past transactions keep their frozen rate.');
  const stale=accounts.filter(a=>{
    if(!a.lastReconciled)return true;
    return (today-new Date(a.lastReconciled))/86400000>35;});
  if(stale.length)
    push('reconcile','Reconcile account balances monthly',
      stale.length+' account(s) not reconciled in over a month. Compare each app balance with the bank app and fix any missing entry, then set "Last reconciled".');
  const essentials=num(settings.monthlyEssentials);
  if(essentials>0&&acct.combinedINR<essentials*3)
    push('emergency-cover','Liquid cover is under 3 months of essentials',
      'Combined balances '+Math.round(acct.combinedINR)+' vs 3 × essentials '+Math.round(essentials*3)+
      '. Aim for 3–6 months in a separate emergency account before big commitments.');
  if(accounts.length&&!accounts.some(a=>/emergency/i.test((a.nickname||a.name||'')+' '+(a.notes||''))))
    push('emergency-account','Keep emergency money in its own account',
      'A separate account (or clearly named one) stops emergency savings being spent as everyday cash.');
  if(num(settings.uaeMonthsLeft)<=3&&acct.totalAED>0)
    push('idle-aed','Plan the AED balance before relocation',
      'You hold AED '+Math.round(acct.totalAED)+' with ~'+num(settings.uaeMonthsLeft)+
      ' month(s) in the UAE. Record each remittance to India as a Transfer (not an expense) with the rate and fee, and avoid leaving idle AED behind after relocating.');
  const gold=goldSummary(records,settings);
  gold.rows.forEach(r=>{
    if(!r.grams)push('gold-enter-'+r.holding.id,'Enter your '+r.holding.source+' gold',
      'Gold tab → '+r.holding.source+': fill grams held + total paid (or add each purchase), then set today\'s rate per gram to see value and gain/loss.');
    else if(!r.ratePerGram)push('gold-rate-'+r.holding.id,'Set today\'s gold rate for '+r.holding.source,
      'Without a rate per gram the value/gain cannot be shown. Update it when you check the app/shop rate.');});
  const cards=cardsSummary(records,settings,now);
  if(!cards.hasCards)push('add-cards','Add your credit cards and Tabby',
    'Cards tab → Add card/Tabby with limit, statement day and due day. Purchases, repayments, utilisation and due warnings then track automatically.');
  cards.rows.forEach(r=>{
    if(r.highUtilisation)push('card-util-'+r.card.id,'High card utilisation: '+(r.card.nickname||r.card.issuer||'card'),
      'Using '+r.utilisationPct+'% of the limit. Paying down before the statement date helps your credit profile and avoids interest.');
    if(r.dueSoon)push('card-due-'+r.card.id,'Card payment due soon: '+(r.card.nickname||r.card.issuer||'card'),
      'Outstanding due '+r.dueDate+'. Pay at least the minimum, ideally the full statement balance to avoid interest.');});
  const pendingImports=aliveRecs(records,'importInbox').filter(r=>r.status==='pending').length;
  if(pendingImports)push('review-inbox',pendingImports+' imported alert(s) waiting for review',
    'Inbox tab: approve, edit or reject each extracted bank/card/Tabby alert. Nothing posts until you approve.');
  else push('import-alerts','Import bank/card alerts instead of typing',
    'Inbox tab: paste a bank, card or Tabby alert email (or CSV) and approve the extracted entry. Muse can also scan your Gmail on a schedule to feed the inbox.');
  push('remittance-as-transfer','Record remittances as transfers, not expenses',
    'Accounts → Transfer money: AED account → INR account with sent amount, rate and fee. Transfers never distort income, expenses or savings rate.');
  return out;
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
  const head=['date','type','category','title','amount_inr','currency','amount_original','aed_rate_frozen','account_id','notes'];
  const lines=[head.join(',')];
  (records||[]).filter(r=>r.collection==='transactions'&&!r.deleted_at)
    .sort((a,b)=>String(a.date).localeCompare(String(b.date)))
    .forEach(r=>lines.push([r.date,r.type,r.category,r.title,r.amountINR||r.amount,
      r.currency||'INR',r.amountOriginal||r.amount,r.aedRate||'',r.accountId||'',r.notes||''].map(esc).join(',')));
  return lines.join('\n');
}

/* ---- Gold holdings by source (O Gold / Malabar / Dia / marriage) ---- */
function goldSummary(records,settings){
  settings=settings||{};const rate=num(settings.aedRate)||24;
  const holdings=aliveRecs(records,'goldHoldings');
  const purchases=aliveRecs(records,'goldPurchases');
  const rows=holdings.map(h=>{
    const cur=h.currency||'INR';
    let grams=num(h.openingGrams),invested=num(h.openingInvested);
    purchases.filter(x=>x.holdingId===h.id).forEach(x=>{
      grams+=num(x.grams);
      invested+=amountInCurrency(num(x.amount),x.currency||cur,cur,num(x.aedRate)||rate);});
    grams=round2(grams*1000)/1000;invested=round2(invested);
    const ratePerGram=num(h.ratePerGram);
    const value=round2(grams*ratePerGram);
    const valueINR=amountInCurrency(value,cur,'INR',rate);
    const investedINR=amountInCurrency(invested,cur,'INR',rate);
    return {holding:h,grams,invested,currency:cur,ratePerGram,value,
      valueINR,investedINR,gain:round2(value-invested),
      gainINR:round2(valueINR-investedINR),
      gainPct:invested>0?round2((value-invested)/invested*100):0,
      avgCostPerGram:grams>0?round2(invested/grams):0,
      purchaseCount:purchases.filter(x=>x.holdingId===h.id).length};
  });
  const sum=(f)=>round2(rows.reduce((s,r)=>s+f(r),0));
  const included=rows.filter(r=>r.holding.includeInNetWorth===true);
  const separate=rows.filter(r=>r.holding.includeInNetWorth!==true);
  return {rows,hasHoldings:rows.length>0,
    totalGrams:round2(rows.reduce((s,r)=>s+r.grams,0)*1000)/1000,
    marriageGrams:round2(rows.filter(r=>r.holding.goalTag==='marriage')
      .reduce((s,r)=>s+r.grams,0)*1000)/1000,
    investmentGrams:round2(rows.filter(r=>r.holding.goalTag!=='marriage')
      .reduce((s,r)=>s+r.grams,0)*1000)/1000,
    totalValueINR:sum(r=>r.valueINR),totalInvestedINR:sum(r=>r.investedINR),
    totalGainINR:sum(r=>r.gainINR),
    includedValueINR:round2(included.reduce((s,r)=>s+r.valueINR,0)),
    separateValueINR:round2(separate.reduce((s,r)=>s+r.valueINR,0)),
    rate};
}
/* ---- Credit cards + Tabby (BNPL) ----
   Model: `cards` (kind credit|tabby), `cardTransactions`
   (kind purchase|payment|refund|fee|interest), `tabbyPlans`.
   A card purchase is recorded once as a normal expense transaction
   (bank balance unchanged) + a cardTransaction raising the liability.
   A repayment is only a cardTransaction payment: bank balance falls,
   liability falls, and it is NOT a second expense. Tabby plan total is
   the liability; instalment payments reduce it the same way. */
function nextDueDate(dueDay,now){
  dueDay=clamp(Math.round(num(dueDay))||1,1,28);
  const t=now?new Date(now):new Date();t.setHours(0,0,0,0);
  let d=new Date(t.getFullYear(),t.getMonth(),dueDay);
  if(d<t)d=new Date(t.getFullYear(),t.getMonth()+1,dueDay);
  return d.toISOString().slice(0,10);
}
function tabbyPlanSummary(records,settings){
  const rate=num(settings&&settings.aedRate)||24;
  const payments=aliveRecs(records,'cardTransactions').filter(r=>r.kind==='payment');
  return aliveRecs(records,'tabbyPlans').map(pl=>{
    const cur=pl.currency||'AED';
    const paid=round2(payments.filter(x=>x.tabbyPlanId===pl.id)
      .reduce((s,x)=>s+amountInCurrency(num(x.amount),x.currency||cur,cur,num(x.aedRate)||rate),0));
    const total=num(pl.total);
    const outstanding=round2(Math.max(0,total-paid));
    const instalment=num(pl.instalmentAmount);
    return {plan:pl,currency:cur,total:round2(total),paid,outstanding,
      outstandingINR:amountInCurrency(outstanding,cur,'INR',rate),
      instalmentsTotal:Math.round(num(pl.instalmentsTotal)),
      instalmentsPaid:payments.filter(x=>x.tabbyPlanId===pl.id).length,
      instalmentsRemaining:instalment>0?Math.ceil(outstanding/instalment):0,
      nextDue:outstanding>0?(pl.nextDueDate||nextDueDate(pl.dueDay)):null,
      complete:outstanding<=0};
  });
}
function cardsSummary(records,settings,now){
  settings=settings||{};const rate=num(settings.aedRate)||24;
  const cards=aliveRecs(records,'cards');
  const txns=aliveRecs(records,'cardTransactions');
  const plans=tabbyPlanSummary(records,settings);
  const today=(now?new Date(now):new Date()).toISOString().slice(0,10);
  const rows=cards.map(card=>{
    const cur=card.currency||'AED';
    let outstanding=num(card.openingOutstanding),purchases=0,payments=0,fees=0;
    txns.filter(x=>x.cardId===card.id).forEach(x=>{
      const amt=amountInCurrency(num(x.amount),x.currency||cur,cur,num(x.aedRate)||rate);
      if(x.kind==='purchase'){outstanding+=amt;purchases+=amt;}
      else if(x.kind==='fee'||x.kind==='interest'){outstanding+=amt;fees+=amt;}
      else if(x.kind==='refund'){outstanding-=amt;}
      else if(x.kind==='payment'&&!x.tabbyPlanId){outstanding-=amt;payments+=amt;}
      // Tabby instalment payments reduce the plan (below), not double-counted here.
    });
    const cardPlans=plans.filter(p=>p.plan.cardId===card.id);
    const planOutstanding=round2(cardPlans.reduce((s,p)=>
      s+amountInCurrency(p.outstanding,p.currency,cur,rate),0));
    outstanding=round2(outstanding+planOutstanding);
    const limit=num(card.limit);
    const dueDate=outstanding>0?nextDueDate(card.dueDay,now):null;
    const daysToDue=dueDate?daysUntil(dueDate,now):null;
    return {card,currency:cur,outstanding,
      outstandingINR:amountInCurrency(outstanding,cur,'INR',rate),
      purchases:round2(purchases),payments:round2(payments),fees:round2(fees),
      planOutstanding,plans:cardPlans,limit,
      utilisationPct:limit>0?round2(outstanding/limit*100):0,
      availableCredit:limit>0?round2(limit-outstanding):0,
      minDue:outstanding>0?round2(Math.max(outstanding*num(card.minDuePct||5)/100,0)):0,
      dueDate,daysToDue,
      dueSoon:outstanding>0&&daysToDue!==null&&daysToDue<=5,
      highUtilisation:limit>0&&outstanding/limit>=0.7};
  });
  // Tabby plans not attached to a card still count as liabilities.
  const orphanPlans=plans.filter(p=>!p.plan.cardId||
    !cards.some(c=>c.id===p.plan.cardId));
  const outstandingINR=round2(rows.filter(r=>!r.card.archived)
      .reduce((s,r)=>s+r.outstandingINR,0)+
    orphanPlans.reduce((s,p)=>s+p.outstandingINR,0));
  const dues=[];
  rows.filter(r=>!r.card.archived&&r.outstanding>0&&r.dueDate).forEach(r=>dues.push({
    date:r.dueDate,title:(r.card.nickname||r.card.issuer||'Card')+' payment due',
    amount:r.outstanding,currency:r.currency,amountINR:r.outstandingINR,
    minDue:r.minDue,daysToDue:r.daysToDue,kind:r.card.kind==='tabby'?'tabby':'card'}));
  orphanPlans.filter(p=>p.outstanding>0&&p.nextDue).forEach(p=>dues.push({
    date:p.nextDue,title:'Tabby: '+(p.plan.merchant||'instalment'),
    amount:num(p.plan.instalmentAmount)||p.outstanding,currency:p.currency,
    amountINR:amountInCurrency(num(p.plan.instalmentAmount)||p.outstanding,p.currency,'INR',rate),
    daysToDue:daysUntil(p.nextDue,now),kind:'tabby'}));
  dues.sort((a,b)=>a.date.localeCompare(b.date));
  return {rows,plans,orphanPlans,outstandingINR,dues,
    hasCards:rows.length>0,rate,today};
}
/* ---- Email / CSV import inbox parser ---- */
function parseAlertDate(text){
  const months={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
  const pad=n=>String(n).padStart(2,'0');
  let m=text.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if(m)return m[1]+'-'+pad(m[2])+'-'+pad(m[3]);
  m=text.match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](20\d{2})\b/);
  if(m){let d=+m[1],mo=+m[2];if(mo>12&&d<=12){const t=d;d=mo;mo=t;}
    return m[3]+'-'+pad(mo)+'-'+pad(d);}
  m=text.match(/\b(\d{1,2})[\s\-](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s\-](20\d{2})\b/i);
  if(m)return m[3]+'-'+pad(months[m[2].slice(0,3).toLowerCase()])+'-'+pad(m[1]);
  m=text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s+(20\d{2})\b/i);
  if(m)return m[3]+'-'+pad(months[m[1].slice(0,3).toLowerCase()])+'-'+pad(m[2]);
  return null;
}
function alertHash(item){
  const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  return [item.date||'',round2(item.amount),item.currency||'',
    norm(item.merchant).split(' ').slice(0,3).join(' ')].join('|');
}
function parseAlertText(text){
  const raw=String(text||'');
  // Split a pasted bundle into blocks on blank lines / common separators.
  let blocks=raw.split(/\n\s*\n|^-{3,}$/m).map(b=>b.trim()).filter(Boolean);
  if(blocks.length===1&&raw.split('\n').filter(l=>/AED|INR|₹|Rs\.?/i.test(l)).length>1)
    blocks=raw.split('\n').map(b=>b.trim()).filter(Boolean);
  const items=[];
  blocks.forEach(block=>{
    const flat=block.replace(/\s+/g,' ');
    const amtMatch=flat.match(/(AED|INR|Rs\.?|₹|د\.إ)\s*([\d,]+(?:\.\d{1,2})?)/i)||
      flat.match(/([\d,]+(?:\.\d{1,2})?)\s*(AED|INR|dirhams?|rupees?)/i);
    if(!amtMatch)return;
    let currency,amount;
    if(/^\d/.test(amtMatch[1])){amount=num(amtMatch[1].replace(/,/g,''));
      currency=/aed|dirham/i.test(amtMatch[2])?'AED':'INR';}
    else{currency=/aed|د/i.test(amtMatch[1])?'AED':'INR';
      amount=num(amtMatch[2].replace(/,/g,''));}
    if(!(amount>0))return;
    const lower=flat.toLowerCase();
    const isCredit=/\b(credited|credit|received|refund(?:ed)?|deposited|salary credit)\b/.test(lower)&&
      !/\b(debited|deducted|spent|purchase|paid|payment of|withdrawn)\b/.test(lower);
    const type=isCredit?'income':'expense';
    let merchant='';
    let mm=flat.match(/\b(?:at|@|to|from|merchant:?)\s+([A-Za-z0-9&.'\- ]{2,40}?)(?:\s+on\s|\s+dated\s|\.|,|;| ref| txn| avl| available| balance|$)/i);
    if(mm)merchant=mm[1].trim();
    if(!merchant&&/tabby/i.test(flat))merchant='Tabby';
    if(!merchant)merchant=isCredit?'Credit received':'Card/bank debit';
    merchant=merchant.replace(/\s+/g,' ').slice(0,60);
    const last4m=flat.match(/(?:ending|card|account|a\/c|acct)[^\d]{0,12}(?:x{2,}|\*{2,})?(\d{4})\b/i)||
      flat.match(/(?:x{2,}|\*{2,})(\d{4})\b/);
    const item={date:parseAlertDate(flat)||new Date().toISOString().slice(0,10),
      amount:round2(amount),currency,type,merchant,
      last4:last4m?last4m[1]:'',
      source:/tabby/i.test(flat)?'tabby':(/card/i.test(flat)?'card':'bank'),
      rawText:block.slice(0,1000)};
    item.hash=alertHash(item);
    items.push(item);
  });
  return items;
}
function parseCSVTransactions(text){
  const lines=String(text||'').trim().split(/\r?\n/).filter(l=>l.trim());
  if(lines.length<2)return [];
  const splitLine=l=>{const out=[];let cur='',q=false;
    for(let i=0;i<l.length;i++){const c=l[i];
      if(c==='"'){if(q&&l[i+1]==='"'){cur+='"';i++;}else q=!q;}
      else if(c===','&&!q){out.push(cur);cur='';}else cur+=c;}
    out.push(cur);return out.map(x=>x.trim());};
  const head=splitLine(lines[0]).map(h=>h.toLowerCase());
  const idx=(names)=>head.findIndex(h=>names.some(n=>h.includes(n)));
  const di=idx(['date']),ai=idx(['amount','debit','value']),
    ti=idx(['description','narration','merchant','title','particulars']),
    tyi=idx(['type','dr/cr','credit/debit']),ci=idx(['currency','curr']);
  if(di<0||ai<0)return [];
  const items=[];
  lines.slice(1).forEach(line=>{
    const cols=splitLine(line);
    const amount=Math.abs(num(String(cols[ai]||'').replace(/[,₹]|AED|INR|Rs\.?/gi,'')));
    if(!(amount>0))return;
    const typeRaw=tyi>=0?String(cols[tyi]||'').toLowerCase():'';
    const signed=num(String(cols[ai]||'').replace(/,/g,''));
    const type=/cr|credit|income|in/.test(typeRaw)&&!/dr|debit/.test(typeRaw)?'income'
      :(signed<0?'expense':(/dr|debit|expense|out/.test(typeRaw)?'expense':'expense'));
    const merchant=(ti>=0?cols[ti]:'CSV entry')||'CSV entry';
    const currency=ci>=0&&/aed/i.test(cols[ci]||'')?'AED':'INR';
    const item={date:parseAlertDate(cols[di])||cols[di],amount:round2(amount),
      currency,type,merchant:String(merchant).slice(0,60),last4:'',
      source:'csv',rawText:line.slice(0,1000)};
    item.hash=alertHash(item);items.push(item);
  });
  return items;
}
function isDuplicateImport(item,records,inboxItems){
  const hash=item.hash||alertHash(item);
  const inInbox=(inboxItems||[]).some(x=>!x.deleted_at&&x.status!=='rejected'&&
    (x.hash||alertHash(x))===hash);
  if(inInbox)return true;
  return aliveRecs(records,'transactions').some(r=>{
    const amt=r.currency===item.currency?txnOriginalAmount(r)
      :num(r.amountINR!=null?r.amountINR:r.amount);
    const sameAmt=Math.abs(amt-num(item.amount))<0.01||
      Math.abs(num(r.amountINR!=null?r.amountINR:r.amount)-num(item.amount))<0.01;
    const title=String(r.title||'').toLowerCase();
    const merch=String(item.merchant||'').toLowerCase();
    const sameMerchant=merch&&title&&(title.includes(merch.split(' ')[0])||
      merch.includes(title.split(' ')[0]));
    return r.date===item.date&&sameAmt&&sameMerchant;
  });
}
function matchImportTarget(item,records){
  if(!item.last4)return {accountId:'',cardId:''};
  const acc=aliveRecs(records,'accounts').find(a=>a.last4===item.last4&&!a.archived);
  const card=aliveRecs(records,'cards').find(c=>c.last4===item.last4&&!c.archived);
  return {accountId:acc?acc.id:'',cardId:card?card.id:''};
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
    importAutoApprove:false,
    supabaseUrl:'https://cxcclkvemddaawqhqmli.supabase.co',
    supabaseAnonKey:'sb_publishable_1xNupwzGo8bv7_0X4qLhkw_zFs4idRS',theme:'auto'};
}
const api={num,round2,clamp,emi,amortisation,ltv,cashRequiredForProperty,fundingGap,
  incomeAchievement,waypointSummary,canTransferProfit,requiredMonthly,monthsBetween,
  daysUntil,convertAED,amountInCurrency,convertCurrency,transferReceived,
  accountBalances,accountsSummary,primaryAccount,monthlyCashflow,accountSuggestions,netWorth,goalProgress,totalAllocated,allocationCheck,
  budgetScenario,emergencyStatus,forecast24,uaeVsCalicut,stressTests,goldSummary,cardsSummary,tabbyPlanSummary,nextDueDate,parseAlertText,parseCSVTransactions,parseAlertDate,alertHash,isDuplicateImport,matchImportTarget,makeBackup,
  parseBackup,mergeRecords,sortQueue,transactionsToCSV,defaultSettings};
if(typeof module!=='undefined'&&module.exports)module.exports=api;
root.LifeCalc=api;
})(typeof window!=='undefined'?window:globalThis);
