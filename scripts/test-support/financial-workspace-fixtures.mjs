// Explicit fictional browser records only. This is never imported by the app.
export function financialWorkspaceFixtures(condition = "after") {
  const fallback = window.fetch.bind(window), now = new Date(), scenario = new URLSearchParams(location.search).get("fixture");
  window.__financeRequests = []; window.__financialWrites = [];
  const month = index => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()-index, 5)).toISOString();
  const money = n => Number(n.toFixed(2)), metric = (label,value,format="currency") => ({label,value,format});
  const series = [{key:"amount",label:"Amount",color:"#27aab8",format:"currency"}];
  let expenses = Array.from({length:31},(_,i)=>({
    id:8000+i,title:`Fictional expense ${i+1}`,amount:"125.25",amountCents:12525,
    category:["office","travel","software"][i%3],status:["submitted","approved","reimbursed","draft"][i%4],
    expenseDate:month(i%6),submittedBy:"theme-fixture-user",submittedByName:"Jordan Morgan",receiptUrl:null,
  }));
  let payouts = Array.from({length:31},(_,i)=>{
    const amount=1000+25*i, status=["pending_advance","advance_paid","reserve_pending","complete"][i%4];
    const at=new Date(now.getTime()-(i+1)*86400000).toISOString();
    return {id:9000+i,invoiceId:10000+i,clientId:901,invoiceNumber:`FICTIONAL-${i+1}`,clientName:"Fictional Carrier",
      invoiceAmount:String(amount),advanceRate:"80",feeRate:"2.5",advanceAmount:String(money(amount*.8)),
      feeAmount:String(money(amount*.025)),reserveAmount:String(money(amount*.2)),netPayout:String(money(amount*.775)),
      paymentStatus:status,advancePaidAt:i%4?at:null,reserveReleasedAt:status==="complete"?at:null,
      createdAt:at,notes:null};
  });
  let queue=Array.from({length:4},(_,i)=>({
    id:11000+i,invoiceNumber:`FUND-${i+1}`,loadNumber:`LOAD-${i+1}`,amount:"1000.00",clientId:901,
    carrierName:"Fictional Carrier",brokerName:"Fictional Broker",submittedByName:"Jordan Morgan",submittedAt:now.toISOString(),
    status:i<2?"approved":"under_review",displayStatus:i<2?"Approved":"Pending Review",loadType:"otr_load",paymentType:"ACH",
    bankAccountId:55,bankAccount:{id:55,bankName:"Fictional Bank",lastFour:"0000",isActive:true,paymentType:"ACH"},
    documentPresence:{rateConfirmation:true,billOfLading:true,lumper:true,readyToFund:i===0},documents:[],
    payoutPreview:{grossAmount:"1000",advanceRate:"80",advanceAmount:"800",feeRate:"2.5",feeAmount:"25",reserveAmount:"200",netFundingAmount:"775"},
  }));
  if(scenario==="empty"){expenses=[];payouts=[];queue=[];}
  const sum=(items,key)=>money(items.reduce((n,r)=>n+Number(r[key]??0),0));
  const chart=(title,kind,data,chartSeries=series)=>({title,kind,data,series:chartSeries,xKey:"name"});
  const base=(items,metrics,charts)=>({total:items.length,open:items.length,keyMetric:{label:"Total amount",value:sum(items,"amount"),format:"currency"},extraMetrics:metrics,charts,breakdown:[{name:"recorded",value:items.length}],series:Array.from({length:6},(_,i)=>({period:month(5-i).slice(0,7),amount:125.25*(i+1),count:i+1}))});
  const expenseOverview=items=>{
    const categories=[...new Set(items.map(e=>e.category))].map(name=>({name,value:sum(items.filter(e=>e.category===name),"amount")}));
    const months=Array.from({length:6},(_,i)=>({name:month(5-i).slice(0,10),amount:sum(items.filter(e=>e.expenseDate.slice(0,7)===month(5-i).slice(0,7)),"amount")}));
    return base(items,[metric("Total Expenses",sum(items,"amount")),metric("This Month",sum(items.filter(e=>e.expenseDate.slice(0,7)===month(0).slice(0,7)),"amount")),metric("Pending Approval",items.filter(e=>e.status==="submitted").length,"number"),metric("Approved",sum(items.filter(e=>e.status==="approved"),"amount")),metric("Reimbursed",sum(items.filter(e=>e.status==="reimbursed"),"amount"))],
      [chart("Monthly spend","cylinder",months),chart("Expense distribution","donut",categories,[{key:"value",label:"Spend",format:"currency"}])]);
  };
  const paid=payouts.filter(p=>p.advancePaidAt),released=payouts.filter(p=>p.reserveReleasedAt);
  const weeks=Array.from({length:8},(_,i)=>({name:new Date(now.getTime()-(7-i)*604800000).toISOString().slice(0,10),amount:0,advance:0,reserve:0,fees:0}));
  for(const p of payouts) {
    const index=Math.max(0,7-Math.floor((now.getTime()-Date.parse(p.advancePaidAt??now.toISOString()))/604800000));
    if(p.advancePaidAt){weeks[index].advance+=Number(p.netPayout);weeks[index].fees+=Number(p.feeAmount);}
    if(p.reserveReleasedAt)weeks[index].reserve+=Number(p.reserveAmount);
  }
  weeks.forEach(w=>{w.amount=money(w.advance+w.reserve);w.advance=money(w.advance);w.reserve=money(w.reserve);w.fees=money(w.fees);});
  const payoutOverview=base(payouts,[
    metric("Net Advances Paid",sum(paid,"netPayout")),metric("Paid This Month",sum(paid.filter(p=>p.advancePaidAt.slice(0,7)===now.toISOString().slice(0,7)),"netPayout")),
    metric("Pending Advances",sum(payouts.filter(p=>!p.advancePaidAt),"netPayout")),metric("Fees Earned",sum(paid,"feeAmount")),
    metric("Reserve Held",sum(paid.filter(p=>!p.reserveReleasedAt),"reserveAmount")),metric("Reserve Scheduled",sum(payouts.filter(p=>!p.advancePaidAt),"reserveAmount")),
    metric("Reserve Released",sum(released,"reserveAmount")),metric("Completed",released.length,"number")],
    [chart("Weekly payment volume · UTC","cylinder",weeks),chart("Advance versus reserve · UTC","stacked",weeks,[{key:"advance",label:"Net advance",format:"currency"},{key:"reserve",label:"Reserve released",format:"currency"}]),
    chart("Payment status","donut",[...new Set(payouts.map(p=>p.paymentStatus))].map(name=>({name,value:payouts.filter(p=>p.paymentStatus===name).length})),[{key:"value",label:"Records"}]),
    chart("Factoring fees earned · UTC","area",weeks,[{key:"fees",label:"Fees earned",format:"currency"}])]);
  const sheetOverview=base(queue,[metric("Ready to Fund",queue.length?1000:0),metric("Pending Review",queue.filter(q=>q.status==="under_review").length,"number"),metric("Funded Today",0),metric("Total in Queue",queue.length,"number")],
    [chart("Daily funding volume — 14 days · Denver","cylinder",Array.from({length:14},(_,i)=>({name:new Date(now.getTime()-(13-i)*86400000).toISOString().slice(0,10),amount:scenario==="empty"?0:(i%4+1)*500}))),
    chart("Queue by status","donut",queue.length?[{name:"approved",value:2},{name:"under_review",value:2}]:[],[{key:"value",label:"Invoices"}])]);
  window.fetch=async(input,init={})=>{
    const url=new URL(typeof input==="string"?input:input.url,location.origin), p=url.pathname;
    const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{"Content-Type":"application/json"}});
    if(!p.startsWith("/api/"))return fallback(input,init);
    const method=init.method??input.method??"GET";
    if(method!=="GET"&&/^\/api\/(expenses|payouts|invoices\/funding)/.test(p)){window.__financialWrites.push({p,method});return json({message:"Financial mutations disabled in fictional browser fixture"},503);}
    if(/^\/api\/(expenses|payouts|sheets)/.test(p)||p==="/api/invoices/funding/queue")window.__financeRequests.push(p+url.search);
    if(scenario==="error"&&(/^\/api\/(expenses|payouts|sheets)/.test(p)||p==="/api/invoices/funding/queue"))return json({message:"Intentional fixture failure"},503);
    if(p==="/api/expenses") {
      const selected=expenses.filter(e=>(!url.searchParams.has("category")||e.category===url.searchParams.get("category"))&&(!url.searchParams.has("status")||e.status===url.searchParams.get("status")));
      const financialOverview=expenseOverview(selected),m=label=>financialOverview.extraMetrics.find(m=>m.label===label)?.value??0;
      const page=Number(url.searchParams.get("page")??1);
      return json({items:selected.slice((page-1)*15,page*15),total:selected.length,page,pageSize:15,agents:[],financialOverview,
        summary:{monthTotal:m("This Month"),pending:m("Pending Approval"),approvedTotal:m("Approved"),reimbursedTotal:m("Reimbursed")}});
    }
    if(p==="/api/expenses/stats"){const d=expenseOverview(expenses);return json({...d,extraMetrics:d.extraMetrics.slice(0,3)});}
    if(p==="/api/payouts/stats")return json(condition==="before"?{...payoutOverview,extraMetrics:payoutOverview.extraMetrics.slice(0,4),charts:[payoutOverview.charts[0],payoutOverview.charts[2]]}:payoutOverview);
    if(p==="/api/sheets/stats")return json(sheetOverview);
    if(p==="/api/payouts")return json(url.searchParams.has("page")?{items:payouts.slice((Number(url.searchParams.get("page"))-1)*15,Number(url.searchParams.get("page"))*15),total:payouts.length,payoutInvoiceIds:payouts.map(p=>p.invoiceId)}:payouts);
    if(p==="/api/payout-settings")return json({advanceRate:"80",feeRate:"2.5"});
    if(p==="/api/invoices/funding/queue")return json({rows:queue,total:queue.length});
    if(p==="/api/invoices")return json([{id:12001,invoiceNumber:"FICTIONAL-ELIGIBLE",amount:"1000",clientId:901,status:"approved"}]);
    if(p==="/api/clients")return json([{id:901,name:"Fictional Carrier"}]);
    if(p==="/api/brokers")return json([{id:902,name:"Fictional Broker"}]);
    if(p.endsWith("/preflight"))return json({alerts:[]});
    return fallback(input,init);
  };
}
