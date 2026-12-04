/* Product Analysis: Stock & Coverage (inventory table, legend filter, export), weekly sales,
   SKU forecast detail, Demand Plan (monthly / weekly, explain panel) and the SKU drawer. */
function setSub(v){anSub=v;markSeg('anSeg',v);['stock','forecast','sales'].forEach(k=>document.getElementById('sub-'+k).classList.toggle('active',v===k));if(v==='forecast'){loadProjection();if(dpView==='weekly')loadWeekly();else loadPlan()}else if(v==='sales'){if(!salesLoaded)loadSales();else rerenderCharts();loadMonthly()}else loadInventory()}
/* Aggregated Actual vs Forecast chart on top of Demand Plan (both views). */
function loadProjection(){const pt=PT;fetchWeekly(pt,'bestseller').then(d=>{if(pt===PT){document.getElementById('projMeta').textContent='Weekly units, '+(PT==='all'?'all':PT)+' best-seller SKUs';renderProjection(d.results)}}).catch(()=>renderProjection([]))}
/* Reload the visible Analysis tab after new data (refresh, upload, product-type switch). */
function reloadAnalysisSub(){if(anSub==='forecast'){loadProjection();if(dpView==='weekly')loadWeekly();else loadPlan()}else if(anSub==='sales'){loadSales();loadMonthly(true)}else loadInventory()}
document.querySelectorAll('#anSeg button').forEach(b=>b.addEventListener('click',()=>setSub(b.dataset.v)));
let weeklyByCat={},weeklyPromises={},weeklyShownCat=null;
function fetchWeekly(cat='import',scope='all'){const key=cat+'|'+scope;if(weeklyByCat[key])return Promise.resolve(weeklyByCat[key]);if(!weeklyPromises[key]){weeklyPromises[key]=(async()=>{if(!Object.keys(fcDataMap).length)await loadFcMap();const r=await fetch(`/api/weekly-analysis?product_type=${cat}&scope=${scope}`);if(!r.ok)throw new Error('Weekly analysis failed ('+r.status+')');const d=await r.json();weeklyByCat[key]={results:d.results||[],labels:d.week_labels||{}};return weeklyByCat[key]})().finally(()=>{delete weeklyPromises[key]})}return weeklyPromises[key]}
async function loadWeekly(){const cat=PT+'|'+bsScope();if(weeklyShownCat===cat&&weeklyByCat[cat]&&document.querySelector('#weeklyTableWrap table')){rerenderCharts();return}document.getElementById('weeklyTableWrap').innerHTML='<div class="loader-full"><span class="loading-spinner"></span> Loading...</div>';try{const d=await fetchWeekly(PT,bsScope());if(cat!==PT+'|'+bsScope())return;weeklyData=d.results;window._wl=d.labels;weeklyShownCat=cat;weeklyPage=0;filterWeekly()}catch(e){document.getElementById('weeklyTableWrap').innerHTML='<div class="empty-state">'+e.message+'</div>'}}
function filterWeekly(){const q=(document.getElementById('weeklySearch').value||'').toLowerCase(),t=cDropVal('weeklyTrend');let f=weeklyData;if(q)f=f.filter(r=>r.sku.toLowerCase().includes(q)||r.product_name.toLowerCase().includes(q));if(t)f=f.filter(r=>fcDir(r.sku)===t);renderWeeklyTable(f)}
function weeklyGoPage(p){weeklyPage=p;const q=(document.getElementById('weeklySearch').value||'').toLowerCase(),t=cDropVal('weeklyTrend');let f=weeklyData;if(q)f=f.filter(r=>r.sku.toLowerCase().includes(q)||r.product_name.toLowerCase().includes(q));if(t)f=f.filter(r=>fcDir(r.sku)===t);renderWeeklyTable(f);document.getElementById('weeklyTableWrap').scrollTop=0}
/* Trend per Week = Holt's trend component b_t (units/week) of the saved forecast; the direction uses the
   same ±1 unit/week band as forecast.py (trend_direction). */
const fcDir=sku=>{const f=fcDataMap[sku];return f?(f.trend_direction||'stable'):null};
function trendPerWeek(v,dir){if(v==null)return'<span class="text-dim">--</span>';const n=Number(v);const c=dir==='up'?'trend-up':dir==='down'?'trend-down':'trend-stable';const a=dir==='up'?'▲':dir==='down'?'▼':'▶';return`<span class="${c}" title="The forecast changes by ${(n>0?'+':'')+fx(n,1)} units each week">${a} ${(n>0?'+':'')}${fx(n,1)} <small>units/wk</small></span>`}
const pct1=v=>v==null?null:(Math.round(Number(v)*10)/10).toLocaleString('id-ID',{maximumFractionDigits:1})+'%';
/* One accuracy label: Lewis (1982) band + the % error on the 8 test weeks. */
function accLabel(v,extra,tip){if(v==null)return`<span class="badge badge-gray">${extra||'--'}</span>`;const b=lewisBand(v);return`<span class="badge ${b[1]}" title="${esc(tip||'How far the weekly forecast missed actual sales over the last 8 weeks')}">${b[0]} · ${pct1(v)}</span>`}
function accBadge(v,extra){if(v==null)return`<span class="badge badge-gray">${extra||'--'}</span>`;return`<span class="badge ${v<25?'badge-green':v<50?'badge-yellow':'badge-red'}">${pct1(v)}</span>`}
function renderWeeklyTable(data){closeSkuDetail();const pages=Math.max(1,Math.ceil(data.length/PAGE_SIZE));if(weeklyPage>=pages)weeklyPage=0;const s=weeklyPage*PAGE_SIZE,pg=data.slice(s,s+PAGE_SIZE);
let h=`<table class="tbl-sticky"><thead><tr><th><div class="w-sku">SKU</div></th><th><div class="w-prod">Product</div></th><th class="r" title="Average weekly sales over the last 4 weeks">Sold/wk (4 wks)</th><th class="r" title="Average forecast per week, next 8 weeks">Forecast/wk</th><th title="How many units the forecast goes up or down each week">Trend per Week</th><th title="How far the weekly forecast missed actual sales over the last 8 weeks (forecast made without seeing them)">Accuracy (last 8 wks)</th><th>Last weeks</th><th></th></tr></thead><tbody>`;
pg.forEach(r=>{const fc=fcDataMap[r.sku];const sk=String(r.sku).replace(/'/g,"\\'");
h+=`<tr class="clickable" data-sku="${esc(r.sku)}" onclick="openFcDrawer('${sk}',this)"><td><div class="w-sku trunc t-strong">${esc(r.sku)}</div></td><td><div class="w-prod trunc t-strong" style="font-weight:500" title="${esc(r.product_name)}">${esc(r.product_name)}</div></td><td class="r">${fx(r.avg_l4w,1)}</td><td class="r t-strong">${fc&&fc.fc_avg_8w!=null?fx(fc.fc_avg_8w,1):'--'}</td><td>${fc?trendPerWeek(fc.trend,fc.trend_direction):'<span class="text-dim">--</span>'}</td><td>${accLabel(fc?fc.holdout_wmape:null,fc&&fc.holdout_reason==='insufficient_history'?'short history':'--')}</td><td>${sparklineSvg(r.sparkline)}</td><td>${ICON.chev}</td></tr>`});
h+='</tbody></table>';if(!pg.length)h='<div class="empty-state">No products match the filter.</div>';document.getElementById('weeklyTableWrap').innerHTML=h;renderPaging('weeklyPaging',weeklyPage,data.length,'weeklyGoPage')}
function closeSkuDetail(){const box=document.getElementById('skuDetailBox');if(box)box.style.display='none';document.querySelectorAll('#weeklyTableWrap tr.row-selected').forEach(t=>t.classList.remove('row-selected'));lastSku=null}
async function loadSkuForecast(sku,row){try{document.querySelectorAll('#weeklyTableWrap tr.row-selected').forEach(t=>t.classList.remove('row-selected'));if(row)row.classList.add('row-selected');
const r=await fetch(`/api/forecast/sku/${encodeURIComponent(sku)}`);const d=await r.json();lastSku=d;const box=document.getElementById('skuDetailBox');box.style.display='block';
document.getElementById('skuDetailName').textContent=d.product_name;const ho=d.holdout||{};
const accTip=`Last 8 weeks: ${pct1(ho.wmape)} (WMAPE), forecast made without these weeks.${d.mape!=null?` Whole history: ${pct1(d.mape)} (MAPE, grey line), pushed up by weeks with very low sales.`:''}`;
const accH=ho.wmape!=null?`${accLabel(ho.wmape,null,accTip)} <span class="text-dim">on the last 8 weeks</span>`:`<span class="text-dim">${ho.reason==='insufficient_history'?'not enough history to test':'not tested yet — Refresh forecast'}</span>`;
document.getElementById('skuInfo').innerHTML=`${esc(d.sku)} · ${accH}`;
if(document.getElementById('sdSub')&&sdMode==='forecast'){document.getElementById('sdTitle').textContent=d.product_name;document.getElementById('sdSub').innerHTML=`${esc(d.sku)} · ${accH}`}
document.getElementById('skuMape').textContent='';
renderSkuChart();
const fcq=d.forecast_data.quantities;const fc4=fcq.slice(0,4).reduce((a,b)=>a+b,0),fc8=fcq.slice(0,8).reduce((a,b)=>a+b,0),fc12=fcq.reduce((a,b)=>a+b,0),fcAvg=fcq.length?fc12/fcq.length:0;
const cell=(l,v,c='',tip='')=>`<div${tip?` title="${esc(tip)}"`:''}><div class="m-l">${l}</div><div class="m-v ${c}">${v}</div></div>`;
const tw=Number(d.trend)||0,dir=d.trend_direction;
document.getElementById('skuFcKpis').innerHTML=`<div id="skuSold" class="sku-sold"></div>`+cell('Next 4W',fmt(Math.round(fc4)))+cell('Next 8W',fmt(Math.round(fc8)))+cell(`Next ${fcq.length}W`,fmt(Math.round(fc12)))+cell('Forecast / week',fmt(Math.round(fcAvg)),'','Average forecast per week, next weeks')+cell('Forecast trend',`${tw>0?'+':''}${fx(tw,1)} <small>units / week</small>`,dir==='up'?'trend-up':dir==='down'?'trend-down':'trend-stable',"Each week the forecast goes up or down by this many units. Stable when it is within ±1 unit/week.");
document.getElementById('skuMonthly').innerHTML='';skuSoldCell();
if(sdMode!=='forecast')box.scrollIntoView({behavior:'smooth',block:'nearest'})}catch(e){console.error(e)}}
/* Chart period (revisi uji program): only changes which past weeks are drawn. The forecast (next 12 weeks) is
   always appended; nothing is recalculated. Presets count complete weeks back from the latest actual week. */
let skuRange='8';
const wkFmt=w=>{const d=new Date(String(w).slice(0,10)+'T00:00:00');return`${d.getDate()} ${MON_S[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`};
document.querySelectorAll('#skuRange .pill').forEach(b=>b.addEventListener('click',()=>{document.querySelectorAll('#skuRange .pill').forEach(x=>x.classList.toggle('active',x===b));skuRange=b.dataset.r;document.getElementById('skuCustom').hidden=skuRange!=='custom';if(skuRange==='custom'){const d=lastSku;if(d&&d.actual_data.weeks.length){const aw=d.actual_data.weeks;const f=document.getElementById('skuFrom'),t=document.getElementById('skuTo');f.min=t.min=aw[0].slice(0,10);f.max=t.max=aw[aw.length-1].slice(0,10);if(!f.value)f.value=aw[Math.max(0,aw.length-26)].slice(0,10);if(!t.value)t.value=aw[aw.length-1].slice(0,10)}}else renderSkuChart()}));
function applySkuRange(){const f=document.getElementById('skuFrom').value,t=document.getElementById('skuTo').value;if(!f||!t){toast('Pick both dates','error');return}if(f>t){toast('The start date is after the end date','error');return}renderSkuChart()}
function skuWindow(aw){if(skuRange==='custom'){const f=document.getElementById('skuFrom').value,t=document.getElementById('skuTo').value;if(f&&t){const keep=aw.map((w,i)=>{const k=String(w).slice(0,10);return k>=f&&k<=t?i:-1}).filter(i=>i>=0);return{idx:keep,label:`${dfmt(f)} – ${dfmt(t)}`}}}const n=+skuRange;const idx=aw.map((_,i)=>i);return{idx:n>0?idx.slice(-n):idx,label:n>0?(n===26?'last 6 months':n===8?'last 2 months (8 weeks)':`last ${n} weeks`):'all history'}}
function renderSkuChart(){const d=lastSku;if(!d)return;const wrap=document.getElementById('skuChartWrap');if(skuChartObj){skuChartObj.destroy();skuChartObj=null}
const aw=d.actual_data.weeks,fw=d.forecast_data.weeks;const win=skuWindow(aw);
if(!win.idx.length){document.getElementById('skuRangeNote').textContent='';wrap.innerHTML=`<div class="empty-state">No sales data between these dates (${esc(win.label)}). This product has actual sales from ${aw.length?wkFmt(aw[0]):'--'} to ${aw.length?wkFmt(aw[aw.length-1]):'--'}; pick a period inside it.</div>`;return}
if(!document.getElementById('skuChart'))wrap.innerHTML='<canvas id="skuChart"></canvas>';const ctx=document.getElementById('skuChart').getContext('2d');
const pick=a=>win.idx.map(i=>a[i]);const lastIn=win.idx[win.idx.length-1]===aw.length-1;
/* Grey line = the model's forecast for each past week, made the week before (Holt one-step-ahead, the values
   MAPE is computed on). It follows sold up and down, so the two lines can be compared over any period. */
const aw2=pick(aw),aq=pick(d.actual_data.quantities),fq=pick(d.fitted_data.quantities),fcq=lastIn?d.forecast_data.quantities:[],fw2=lastIn?fw:[];
const all=[...aw2,...fw2];const af=[...aq,...fw2.map(()=>null)],ff=[...fq,...fw2.map(()=>null)],fc2=[...aw2.map(()=>null)];if(fcq.length){fc2[fc2.length-1]=aq[aq.length-1];fc2.push(...fcq)}
const yMax=Math.max(1,...[...aq,...fq,...fcq].filter(v=>v!=null))*1.15;const c1=cv('--chart-1'),c2=cv('--chart-2'),c3=cv('--chart-3');
const o=baseOpts(v=>fmt(v),c=>c.parsed.y==null?null:`${c.dataset.label}: ${fmt(Math.round(c.parsed.y))}`);o.scales.y.max=Math.ceil(yMax);
o.scales.x.ticks={...o.scales.x.ticks,maxRotation:0,autoSkip:true,maxTicksLimit:all.length<=16?all.length:12};
o.plugins.tooltip.callbacks.title=c=>`Week of ${wkFmt(all[c[0].dataIndex])}${c[0].dataIndex>=aw2.length?' · forecast':''}`;
o.plugins.tooltip.filter=it=>!(it.dataset.label==='Forecast'&&it.dataIndex<aw2.length);
const pr=all.length>40?0:2;
skuChartObj=new Chart(ctx,{type:'line',data:{labels:all.map(wkFmt),datasets:[{label:'Actual',data:af,borderColor:c1,backgroundColor:areaFill(ctx,c1),fill:true,tension:.3,pointRadius:pr,pointBackgroundColor:c1,borderWidth:2},{label:'Past forecast',data:ff,borderColor:cv('--text3'),borderDash:[4,3],tension:.3,pointRadius:0,borderWidth:1.6},{label:'Forecast',data:fc2,borderColor:c2,fill:false,borderDash:[6,4],tension:.3,pointRadius:2,pointBackgroundColor:c2,borderWidth:2}]},options:o});
const note=lastIn?'':' · the forecast starts after the latest week, so it is not in this period';document.getElementById('skuRangeNote').textContent='Showing '+win.label+note;skuSoldCell()}
/* Sold in the chart period (revisi): follows the 4W / 8W / 12W / 6M / All / Custom pills. Actual sales only. */
function skuSoldCell(){const el=document.getElementById('skuSold'),d=lastSku;if(!el||!d)return;const aw=d.actual_data.weeks,q=d.actual_data.quantities,win=skuWindow(aw);if(!win.idx.length){el.innerHTML='';return}
const tot=win.idx.reduce((a,i)=>a+(q[i]||0),0),n=win.idx.length,lbl=+skuRange===4?'4W':+skuRange===8?'8W':+skuRange===12?'12W':+skuRange===26?'6M':skuRange==='custom'?'custom':'all';
el.title=`Units sold in the ${fmt(n)} week${n>1?'s':''} shown on the chart`;const w0=new Date(String(aw[win.idx[0]]).slice(0,10)+'T00:00:00'),w1=new Date(new Date(String(aw[win.idx[n-1]]).slice(0,10)+'T00:00:00').getTime()+6*864e5),dd=x=>`${x.getDate()} ${MON_S[x.getMonth()]}${w0.getFullYear()!==w1.getFullYear()?' '+x.getFullYear():''}`;
el.innerHTML=`<div class="m-l">Sold (${lbl})</div><div class="m-v">${fmt(Math.round(tot))}</div><div class="m-s">${dd(w0)} – ${dd(w1)}<br>${fmt(Math.round(tot/n))} / week</div>`}
/* Plan vs actual per month for one SKU. Test months = the last 8 weeks (forecast made without them) next to the
   actual; then the months ahead (plan only). A week is counted in the month it starts (Monday). Units. */
function wkSpan(ws){if(!ws||!ws.length)return'';const a=new Date(ws[0]+'T00:00:00'),b=new Date(ws[ws.length-1]+'T00:00:00');b.setDate(b.getDate()+6);
const d=x=>`${x.getDate()} ${MON_S[x.getMonth()]}`;return a.getMonth()===b.getMonth()?`${a.getDate()}–${d(b)}`:`${d(a)} – ${d(b)}`}
async function renderSkuMonthly(sku){const el=document.getElementById('skuMonthly');el.innerHTML='';try{await fetchPlan()}catch(e){return}const p=(planData.results||[]).find(x=>x.sku===sku);if(!p)return;dpMetric='units';
const months=planData._months||[];const cells=months.map(mo=>({mo,a:monthAgg(p,mo)})).filter(x=>!x.a.empty);if(!cells.length)return;
const test=cells.filter(x=>x.mo.past&&!x.a.none),tp=test.reduce((t,x)=>t+x.a.plan,0),ta=test.reduce((t,x)=>t+x.a.act,0),tn=test.reduce((t,x)=>t+x.a.n,0);
const cols=[...cells.filter(x=>x.mo.past),...(test.length?[{tot:true}]:[]),...cells.filter(x=>!x.mo.past)];
const firstFut=cols.findIndex(x=>!x.tot&&!x.mo.past);const cls=(x,i)=>`r${x.tot?' sm-tot':''}${i===firstFut?' sm-sep':''}`;
const vc=(a,pl)=>{if(!pl)return'<span class="text-dim">--</span>';const v=(a-pl)/pl*100;const c=Math.abs(v)<=10?'var(--green)':Math.abs(v)<=25?'var(--amber)':'var(--red)';return`<span style="color:${c}">${(v>0?'+':'')+v.toFixed(0)}%</span>`};
let h=`<div class="sm-h">Monthly plan vs actual <span class="info" tabindex="0" role="button" aria-label="More info" data-tip="Plan = the forecast added up per month. Test months are the last 8 weeks: the forecast was made without them, so you can compare it with what really sold. Each week counts in the month it starts. Variance = (actual − plan) ÷ plan.">i</span></div><div class="tbl-wrap"><table class="sm-table"><thead><tr><th></th>${cols.map((x,i)=>x.tot?`<th class="${cls(x,i)}">Total<div class="sm-d">${tn} test weeks</div></th>`:`<th class="${cls(x,i)}">${mLabel(x.mo.k)}${x.mo.past?' <span class="tag tag-info">test</span>':''}<div class="sm-d">${wkSpan(x.a.weeks)}</div></th>`).join('')}</tr></thead><tbody>`;
const row=(lbl,f)=>`<tr><td>${lbl}</td>${cols.map((x,i)=>`<td class="${cls(x,i)}">${f(x)}</td>`).join('')}</tr>`;
h+=row('Plan (forecast)',x=>x.tot?`<b>${fmtV(tp)}</b>`:x.a.none?'<span class="text-dim">refresh</span>':`<span class="t-strong">${fmtV(x.a.plan)}</span>`);
h+=row('Actual',x=>x.tot?`<b>${fmtV(ta)}</b>`:x.mo.past&&!x.a.none?fmtV(x.a.act):'<span class="text-dim">--</span>');
h+=row('Variance',x=>x.tot?vc(ta,tp):x.mo.past&&!x.a.none?vc(x.a.act,x.a.plan):'<span class="text-dim">--</span>');
el.innerHTML=h+'</tbody></table></div>'}
let invSeq=0;
async function loadInventory(){const sort=cDropVal('invSort')||'priority',cat=PT,seq=++invSeq;invSortCol=null;try{const r=await fetch(`/api/inventory?sort=${sort}&product_type=${cat}&scope=${bsScope()}`);const d=await r.json();if(seq!==invSeq)return;invData=d.results||[];const sm=d.summary||{};if(!BS)invSummaryCache=d.summary||invSummaryCache;
if(invData.length){document.getElementById('invKpis').style.display='block';countUp('ikUnder',sm.understocked||0,fmt);countUp('ikHealthy',sm.healthy||0,fmt);countUp('ikOver',sm.overstocked||0,fmt);
const items=[{v:sm.understocked||0,color:'var(--c-red)'},{v:sm.healthy||0,color:'var(--c-green)'},{v:sm.overstocked||0,color:'var(--c-slate)'}];const cls=items.reduce((a,b)=>a+b.v,0),nc=invData.length-cls;document.getElementById('invRings').innerHTML=concentricSvg(items,cls)+(nc>0?`<div class="ring-note" title="No sales and no stock, so no coverage can be computed">+${fmt(nc)} not classified</div>`:'')}
document.getElementById('invSub').setAttribute('data-tip',(BS?'Best-seller SKUs. ':'All products. ')+(d.stock_date?'Stock as of '+dfmt(d.stock_date)+'. ':'No stock data. ')+'Coverage = (stock + open PO) ÷ avg weekly sales of the last 4 weeks: ≤ 8 weeks Understocked · > 8–20 Healthy · > 20 Overstocked. Days of inventory = coverage × 7.');renderFresh(d.freshness);invPage=0;filterInv()}catch(e){document.getElementById('invTableWrap').innerHTML='<div class="empty-state">'+e.message+'</div>'}}
function invFiltered(){const q=(document.getElementById('invSearch').value||'').toLowerCase(),s=cDropVal('invStatus');let f=invData;if(q)f=f.filter(r=>r.sku.toLowerCase().includes(q)||r.product_name.toLowerCase().includes(q));if(s)f=f.filter(r=>r.status===s);const mv=cDropVal('invMove');if(mv)f=f.filter(r=>r.movement===mv);return f}
function filterInv(){invPage=0;const st=cDropVal('invStatus');document.querySelectorAll('.inv-legend .lg').forEach(b=>b.classList.toggle('on',b.dataset.status===st));renderInvTable(invFiltered())}
function invGoPage(p){invPage=p;renderInvTable(invFiltered());document.getElementById('invTableWrap').scrollTop=0}
/* Stock & Coverage table: columns in the order agreed in revision R7; click a header to sort (click again to reverse). */
/* Stock & Coverage (simplified, revisi uji program): 8 columns that describe the stock today. Forecast, reorder,
   value and overstock are on Replenishment / the SKU detail; Export Excel still has every column. */
const INV_COLS=[
 {k:'sku',l:'SKU',t:'',v:r=>r.sku,txt:1},
 {k:'product',l:'Product',t:'',v:r=>r.product_name,txt:1},
 {k:'status',l:'Status',t:'≤ 8 weeks Understocked · > 8–20 Healthy · > 20 Overstocked',v:r=>({understocked:0,healthy:1,overstocked:2}[r.status]??3)},
 {k:'coverage',l:'Coverage',t:'(Stock + open PO) ÷ avg weekly sales L4W, in weeks (× 7 = days of inventory)',v:r=>r.coverage,r:1},
 {k:'stock',l:'Stock',t:'Physical stock, latest snapshot',v:r=>r.current_stock,r:1},
 {k:'po',l:'Open PO',t:'Outstanding quantity on open purchase orders',v:r=>r.ongoing_po,r:1},
 {k:'avg',l:'Avg/week (4 wks)',t:'Average weekly sales over the last 4 weeks',v:r=>r.avg_l4w,r:1},
 {k:'move',l:'Movement',t:'Rank of avg weekly units, last 12 weeks: top 20% fast, next 50% medium, rest slow',v:r=>({fast:0,medium:1,slow:2,non_moving:3}[r.movement]??4)},
];
let invSortCol=null,invSortDir=1;
function sortInvBy(k){if(invSortCol===k)invSortDir=-invSortDir;else{invSortCol=k;invSortDir=INV_COLS.find(c=>c.k===k).txt?1:-1}invPage=0;renderInvTable(invFiltered())}
function invSorted(data){if(!invSortCol)return data;const c=INV_COLS.find(x=>x.k===invSortCol);return data.slice().sort((a,b)=>{const x=c.v(a),y=c.v(b);if(x==null&&y==null)return 0;if(x==null)return 1;if(y==null)return -1;return(c.txt?String(x).localeCompare(String(y)):x-y)*invSortDir})}
function renderInvTable(data){data=invSorted(data);const s=invPage*PAGE_SIZE,pg=data.slice(s,s+PAGE_SIZE);
let h=`<table class="tbl-sticky inv-table"><thead><tr>${INV_COLS.map((c,i)=>{const on=invSortCol===c.k;const ar=on?(invSortDir>0?' ▲':' ▼'):'';return`<th class="${c.r?'r ':''}${c.cls||''} ${i===0?'col-first':''}" title="${esc(c.t?c.t+' · click to sort':'Click to sort')}" aria-sort="${on?(invSortDir>0?'ascending':'descending'):'none'}"><button class="th-sort" onclick="sortInvBy('${c.k}')">${i===0?'<div class="w-sku">':i===1?'<div class="w-prod">':''}${c.l}${ar}${i<2?'</div>':''}</button></th>`}).join('')}</tr></thead><tbody>`;
pg.forEach(r=>{const covC=r.status==='understocked'?'num-neg':r.status==='overstocked'?'text-dim':'';
h+=`<tr class="clickable" onclick="openSkuDrawer('${String(r.sku).replace(/'/g,"\\'")}')"><td class="col-first"><div class="w-sku trunc t-strong">${esc(r.sku)}</div></td><td><div class="w-prod trunc t-strong" style="font-weight:500" title="${esc(r.product_name)}">${esc(r.product_name)}</div></td><td>${statusBadge(r.status)}</td><td class="r t-strong ${covC}">${r.coverage!=null?fx(r.coverage,1)+' wks':'--'}${r.days_of_inventory!=null?`<div class="cell-sub">${fmt(Math.max(0,r.days_of_inventory))} days</div>`:''}</td><td class="r ${r.current_stock<0?'num-neg':''}">${fmt(r.current_stock)}</td><td class="r">${r.ongoing_po?fmt(r.ongoing_po):'--'}</td><td class="r t-strong">${fx(r.avg_l4w,1)}</td><td>${moveBadge(r.movement)}</td></tr>`});
h+='</tbody></table>';if(!pg.length)h='<div class="empty-state">No products match the filter.</div>';document.getElementById('invTableWrap').innerHTML=h;renderPaging('invPaging',invPage,data.length,'invGoPage')}
function exportInventory(){if(!invData.length)return;const hdr=['SKU','Product','L4W Revenue','Avg L4W/W','Stock','Open PO','Coverage (W)','Days of Inventory','Unit Cost','Cost Verified','Inventory Value','Overstock Qty','Overstock Value','Movement','Fc Avg/W','LT Demand 8W','Safety Stock','ROP','Stockout Week','Reco PO','Urgency','Status'];downloadXlsx('stock_coverage',hdr,invData.map(r=>[r.sku,r.product_name,r.l4w_revenue,r.avg_l4w,r.current_stock,r.ongoing_po,r.coverage,r.days_of_inventory,r.unit_cost,r.cost_verified?'yes':'no',r.inventory_value,r.overstock_qty,r.overstock_value,r.movement,r.fc_avg_weekly,r.lt_demand_8w,r.safety_stock,r.rop,r.stockout_week,r.reco_po,r.urgency,r.status||'not classified']),{sheet:'Stock & Coverage',title:'Preorder · Stock & Coverage',info:[['Product type',PT]]})}
let planData=null,planSeq=0,dpMetric='units',dpView='weekly',whyKey=null;
async function loadPlan(){const seq=++planSeq,pt=PT;if(planData&&planData._pt===pt){renderPlan();return}document.getElementById('dpTableWrap').innerHTML='<div class="loader-full"><span class="loading-spinner"></span> Loading...</div>';
try{await fetchPlan();if(seq!==planSeq)return;renderPlan()}catch(e){document.getElementById('dpTableWrap').innerHTML='<div class="empty-state">'+esc(e.message)+'</div>'}}
const mkey=w=>String(w).slice(0,7);
function buildMonths(){const past={},fut={};const add=(o,w)=>{const k=mkey(w);(o[k]=o[k]||new Set()).add(String(w).slice(0,10))};(planData.results||[]).forEach(p=>{(p.holdout.weeks||[]).forEach(w=>add(past,w));(p.forecast.weeks||[]).forEach(w=>add(fut,w))});
const mk=(o,pa)=>Object.keys(o).sort().map(k=>({k,past:pa,weeks:[...o[k]].sort()}));planData._months=[...mk(past,true),...mk(fut,false)]}
function mLabel(k){const [y,m]=k.split('-');return`${MON_S[+m-1]} ${y}`}
function monthAgg(p,mo){const price=p.avg_price;const conv=q=>dpMetric==='units'?q:(price!=null?q*price:null);
if(mo.past){const h=p.holdout;if(!h.actual||!h.forecast)return{none:true};let pl=0,ac=0,n=0;const wk=[];h.weeks.forEach((w,i)=>{if(mkey(w)===mo.k){pl+=h.forecast[i];ac+=h.actual[i];n++;wk.push(w)}});if(!n)return{empty:true};return{plan:conv(pl),act:conv(ac),n,weeks:wk}}
let pl=0,n=0;const wk=[];p.forecast.weeks.forEach((w,i)=>{if(mkey(w)===mo.k){pl+=p.forecast.quantities[i];n++;wk.push(w)}});if(!n)return{empty:true};return{plan:conv(pl),n,weeks:wk}}
function fmtV(v){return v==null?'--':(dpMetric==='units'?fmt(Math.round(v)):fmtRpS(v))}
function renderPlan(){if(!planData)return;const months=planData._months||[];const q=(document.getElementById('dpSearch').value||'').toLowerCase();let rows=planData.results||[];if(q)rows=rows.filter(p=>p.sku.toLowerCase().includes(q)||p.product_name.toLowerCase().includes(q));
if(!(planData.results||[]).length){document.getElementById('dpTableWrap').innerHTML='<div class="empty-state">No forecast yet. Upload sales data and run Refresh forecast.</div>';return}
const firstFut=months.findIndex(m=>!m.past);
let h='<table class="dp-table"><thead><tr><th rowspan="2">Product</th>'+months.map((mo,i)=>`<th class="mo ${i===firstFut?'next':''} sep" colspan="${mo.past?3:1}">${mLabel(mo.k)}${mo.past?' <span class="tag tag-info" title="Forecast made without these weeks, compared with actual sales">test</span>':''}<div class="sm-d" title="Weeks starting in this month (Monday to Sunday)">${wkSpan(mo.weeks)}</div></th>`).join('')+'</tr><tr>'+months.map(mo=>mo.past?'<th class="sub sep">Plan</th><th class="sub">Actual</th><th class="sub">Var.</th>':'<th class="sub sep">Plan</th>').join('')+'</tr></thead><tbody>';
const tot=months.map(()=>({plan:0,act:0,ok:true}));
rows.forEach(p=>{const w=p.holdout.wmape;h+=`<tr><td class="prod"><div class="p-name" title="${esc(p.product_name)}">${esc(p.product_name)}</div><div class="p-sku">${esc(p.sku)}${w!=null?` · <span title="How far the forecast missed the last 8 weeks">error ${fx(w,1)}%</span>`:''}</div></td>`;
months.forEach((mo,i)=>{const a=monthAgg(p,mo);const key=p.sku+'|'+mo.k+'|'+(mo.past?'h':'f');const act=whyKey===key?'active':'';const sk=String(p.sku).replace(/'/g,"\\'");
if(a.none||a.empty){if(a.plan==null)tot[i].ok=tot[i].ok;h+=mo.past?`<td class="num sep text-dim" colspan="3" title="${a.none?'Holdout not computed yet — run Refresh forecast':''}">${a.none?'refresh':'--'}</td>`:'<td class="num sep text-dim">--</td>';return}
if(a.plan!=null)tot[i].plan+=a.plan;if(a.act!=null)tot[i].act+=a.act;
if(mo.past){const v=a.plan?(a.act-a.plan)/a.plan*100:null;const vc=v==null?'':Math.abs(v)<=10?'var(--green)':Math.abs(v)<=25?'var(--amber)':'var(--red)';h+=`<td class="num plan sep ${act}" onclick="openWhy('${sk}','${mo.k}',true)">${fmtV(a.plan)}</td><td class="num act">${fmtV(a.act)}</td><td class="num var" style="color:${vc}">${v==null?'--':(v>0?'+':'')+v.toFixed(0)+'%'}</td>`}
else h+=`<td class="num plan sep ${act}" onclick="openWhy('${sk}','${mo.k}',false)">${fmtV(a.plan)}</td>`});h+='</tr>'});
h+='<tr class="total"><td class="prod">Total · '+fmt(rows.length)+' products</td>'+months.map((mo,i)=>{const t=tot[i];if(mo.past){const v=t.plan?(t.act-t.plan)/t.plan*100:null;return`<td class="num sep">${fmtV(t.plan)}</td><td class="num">${fmtV(t.act)}</td><td class="num var">${v==null?'--':(v>0?'+':'')+v.toFixed(0)+'%'}</td>`}return`<td class="num sep">${fmtV(t.plan)}</td>`}).join('')+'</tr></tbody></table>';
if(!rows.length)h='<div class="empty-state">No products match.</div>';document.getElementById('dpTableWrap').innerHTML=h}
const WIC={hist:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',par:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/></svg>',lvl:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/></svg>',acc:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></svg>',cmp:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3v18h18"/><path d="M7 14l4-4 4 4 5-5"/></svg>'};
function openWhy(sku,mk,past){const p=(planData.results||[]).find(x=>x.sku===sku);if(!p)return;whyKey=sku+'|'+mk+'|'+(past?'h':'f');renderPlan();const a=monthAgg(p,{k:mk,past});const m=p.model,h=p.holdout;const w=document.getElementById('why');w.hidden=false;document.getElementById('dpLayout').classList.add('open');
const wk=(a.weeks||[]).map(x=>{const d=new Date(x+'T00:00:00');return`${d.getDate()} ${MON_S[d.getMonth()]}`}).join(', ');const v=past&&a.plan?(a.act-a.plan)/a.plan*100:null;
w.innerHTML=`<div class="why-h">Why this number <span>${mLabel(mk)} · ${esc(sku)}</span><button class="why-x" onclick="closeWhy()" aria-label="Close">×</button></div><div class="why-b">
<div class="why-big">${fmtV(a.plan)}<small>${dpMetric==='units'?'units · ':''}forecast${past?' (test)':''}</small></div>
<ul class="why-list">
<li>${WIC.hist}<span>Sum of <b>${a.n} weekly forecast${a.n>1?'s':''}</b> in this month (${wk}).</span></li>
${past?`<li>${WIC.hist}<span>Forecast made from <b>${h.train_weeks} weeks</b> of sales <b>without</b> the last 8 weeks, so this month is a fair test.</span></li><li>${WIC.acc}<span>Actual <b>${fmtV(a.act)}</b> (${v==null?'--':(v>0?'+':'')+v.toFixed(0)+'%'} vs plan) · error over the 8 test weeks <b>${fx(h.wmape,1)}%</b>.</span></li>`
:`<li>${WIC.hist}<span>Based on <b>${m.training_weeks} weeks</b> of sales (${dfmt(m.history_start)} – ${dfmt(m.history_end)}).</span></li>${m.level!=null?`<li>${WIC.lvl}<span>Current base <b>${fmt(m.level)}/week</b>, changing <b>${m.trend>0?'+':''}${fx(m.trend,1)}/week</b> (never below 0).</span></li>`:''}<li>${WIC.acc}<span>Error on history <b>${m.mape!=null?fx(m.mape,1)+'%':'--'}</b> · on the last 8 weeks <b>${h.wmape!=null?fx(h.wmape,1)+'%':'not computed'}</b>.</span></li>${p.trend_pct!=null?`<li>${WIC.cmp}<span>Next 8 weeks average is <b>${p.trend_pct>0?'+':''}${fx(p.trend_pct,1)}%</b> vs the last 8 weeks of actual sales${p.l4w_avg!=null?` (last 4 weeks: ${fmt(p.l4w_avg)}/week)`:''}.</span></li>`:''}`}
</ul>${dpMetric==='sales'?`<div class="why-not" style="margin-top:12px">Sales (Rp) = units × average selling price of the last 12 weeks (${p.avg_price!=null?fmtRp(p.avg_price):'n/a'}).</div>`:''}
<div class="why-not">The forecast follows the recent <b>sales level and trend</b>. Seasons, promotions and past stockouts are <b>not</b> taken into account — this is an estimate, not a certainty.</div></div>`;
if(innerWidth<=1100)setTimeout(()=>w.scrollIntoView({behavior:'smooth',block:'nearest'}),50)}
function closeWhy(){const w=document.getElementById('why');if(!w)return;w.hidden=true;document.getElementById('dpLayout').classList.remove('open');whyKey=null;renderPlan()}
document.querySelectorAll('#dpMetric button').forEach(b=>b.addEventListener('click',()=>{dpMetric=b.dataset.v;markSeg('dpMetric',dpMetric);if(whyKey){const [sk,mk,t]=whyKey.split('|');renderPlan();openWhy(sk,mk,t==='h')}else renderPlan()}));
/* Two copies of the Per product / Monthly totals toggle, one in each card; only the active view's card shows. */
document.querySelectorAll('#dpView button,#dpView2 button').forEach(b=>b.addEventListener('click',()=>{dpView=b.dataset.v;markSeg('dpView',dpView);markSeg('dpView2',dpView);document.getElementById('dpCard').hidden=dpView!=='plan';document.getElementById('dpPlanWrap').hidden=dpView!=='plan';document.getElementById('wkWrap').hidden=dpView!=='weekly';document.getElementById('dpMetric').style.display=dpView==='plan'?'':'none';if(dpView==='weekly')loadWeekly();else loadPlan()}));
let sdChartObj=null,sdDevObj=null,lastSd=null;
/* Forecast vs Actual for one SKU: the last 26 weeks of actual sales; for the 8 holdout weeks the forecast from a model
   trained without them (so over / under is visible week by week); then the 12-week forecast, shaded. */
function renderSdChart(){const S=lastSd;if(!S||!document.getElementById('sdChart'))return;const ct=getCT(),c1=cv('--chart-act'),c2=cv('--chart-fc'),red=cv('--c-red'),blue=cv('--c-blue');
const ho=S.pe&&S.pe.holdout&&Array.isArray(S.pe.holdout.forecast)?S.pe.holdout:null;const hmap={};if(ho)(ho.weeks||[]).forEach((w,i)=>{hmap[String(w).slice(0,10)]={a:Number(ho.actual[i])||0,f:Number(ho.forecast[i])||0}});
const fw=S.pe?S.pe.forecast.weeks:(S.fc?S.fc.forecast_data.weeks:[]),fq=S.pe?S.pe.forecast.quantities:(S.fc?S.fc.forecast_data.quantities:[]);
const hw=S.hist.map(w=>String(w.week).slice(0,10)),weeks=[...hw,...(fw||[]).map(w=>String(w).slice(0,10)).filter(w=>!hw.includes(w))];
const act=weeks.map(w=>{const i=hw.indexOf(w);return i>=0?S.hist[i].qty:null}),fcs=weeks.map(w=>hmap[w]?hmap[w].f:(fw||[]).map(x=>String(x).slice(0,10)).includes(w)?Number(fq[(fw||[]).map(x=>String(x).slice(0,10)).indexOf(w)])||0:null);
const firstFut=weeks.findIndex(w=>act[weeks.indexOf(w)]==null);
if(sdChartObj)sdChartObj.destroy();sdChartObj=new Chart(document.getElementById('sdChart'),{data:{labels:weeks.map(wkLabel),datasets:[{type:'line',label:'Actual',data:act,borderColor:c1,backgroundColor:c1,borderWidth:2.5,pointRadius:2.5,pointHoverRadius:5,spanGaps:false,tension:.2,fill:false},{type:'line',label:'Forecast',data:fcs,borderColor:c2,backgroundColor:c2,borderWidth:2.5,pointRadius:2.5,pointHoverRadius:5,spanGaps:false,tension:.2,fill:false}]},
options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},plugins:{legend:{display:false},tooltip:{...chartTipBase(),callbacks:{title:c=>{const w=weeks[c[0].dataIndex];return`Week of ${dfmt(w)}${hmap[w]?' · test week (forecast made without it)':act[c[0].dataIndex]==null?' · forecast':''}`},label:c=>c.parsed.y==null?null:`${c.dataset.label}: ${fmt(Math.round(c.parsed.y*10)/10)} units`,afterBody:c=>{const h=hmap[weeks[c[0].dataIndex]];if(!h)return'';const df=h.f-h.a;return df===0?'Forecast equals actual':`Forecast ${df>0?'above':'below'} actual by ${fmt(Math.round(Math.abs(df)*10)/10)} units (${df>0?'over':'under'}-forecast)`}}}},
scales:{x:{grid:{display:false},border:{color:ct.grid},ticks:{color:ct.tick,font:{...ct.font,size:11},maxRotation:0,autoSkipPadding:10}},y:{min:0,grid:{color:ct.grid},border:{display:false},ticks:{color:ct.tick,font:ct.font,callback:v=>fmt(v)}}}},
plugins:[{id:'zones',beforeDraw(ch){const x=ch.scales.x,{top,bottom,right}=ch.chartArea,g=ch.ctx;const hi=weeks.map((w,i)=>hmap[w]?i:-1).filter(i=>i>=0);g.save();g.font='11px Inter';g.fillStyle=cv('--text3');if(hi.length){const a=x.getPixelForValue(hi[0])-x.width/weeks.length/2,b=x.getPixelForValue(hi[hi.length-1])+x.width/weeks.length/2;g.fillStyle=hexA(c1,.05);g.fillRect(a,top,b-a,bottom-top);g.fillStyle=cv('--text3');g.fillText('Test period (8 wks)',a+4,top+12)}if(firstFut>0){const px=x.getPixelForValue(firstFut)-x.width/weeks.length/2;g.fillStyle=hexA(c2,.06);g.fillRect(px,top,right-px,bottom-top);g.fillStyle=cv('--text3');g.fillText('Forecast horizon',px+4,top+12)}g.restore()}}]});
const box=document.getElementById('sdFva'),hk=Object.keys(hmap).sort(),pe=S.pe,md=pe&&pe.model||{};
box.innerHTML=sdAccuracy(pe);
document.getElementById('sdModel').innerHTML=pe?`Based on ${md.training_weeks??'--'} weeks of sales${md.history_start?' ('+dfmt(String(md.history_start).slice(0,10))+' – '+dfmt(String(md.history_end).slice(0,10))+')':''}${hk.length?` · test period ${dfmt(hk[0])} – ${dfmt(hk[hk.length-1])}`:` · no test weeks (${esc((pe.holdout||{}).reason||'not computed')})`}`:'Not a forecasted best seller: only actual sales are shown.'}
/* One sentence instead of the weekly projection chart: is there a gap between "stock runs out" and "a new order
   arrives"? Same simulation as rpProjSeries (stock per week, never below 0); display only. */
function pjLine(p){const S=rpProjSeries(p);if(!S)return'';const pr=p.projection,wd=i=>pr[i-1]&&pr[i-1].week_start?dfmt(pr[i-1].week_start):`week ${i}`;
const out=S.lv.findIndex((v,i)=>i>0&&v<=0),n=S.lv.length-1;
const box=(cls,ic,t)=>`<div class="pj-line ${cls}">${ic}<span>${t}</span></div>`;
if(p.reco_qty>0&&S.arr){let gap=0,lost=0;for(let i=1;i<S.arr;i++){const w=pr[i-1];const have=S.lv[i-1]+(w.incoming||0);if(S.lv[i]<=0){gap++;lost+=Math.max(0,(w.demand||0)-have)}}
 const after=S.lv.findIndex((v,i)=>i>S.arr&&v<=0),last=after>0?` It lasts until about <b>${wd(after)}</b>.`:'';
 if(gap>0)return box('pj-bad',ICON.alert||'',`${S.lv[0]<=0?'Stock is already empty.':`Stock runs out about <b>${wd(out)}</b>.`} Ordered today, the ${fmt(p.reco_qty)} units arrive about <b>${wd(S.arr)}</b>: <b>±${gap} week${gap>1?'s':''} out of stock</b>, about ${fmt(Math.round(lost))} units of sales lost.${last}`);
 return box('pj-ok','',`Ordered today, the ${fmt(p.reco_qty)} units arrive about <b>${wd(S.arr)}</b>, before stock runs out.${last}`)}
if(p.reco_qty>0)return box('pj-warn','',`Ordered today, the order arrives after the ${p.lead_time_weeks}-week delivery time, beyond the 12-week forecast.`);
if(out>0)return box('pj-warn','',`No order needed yet. At the forecast pace stock runs out about <b>${wd(out)}</b>${p.order_by?`; order by <b>${dfmt(p.order_by)}</b>`:''}.`);
return box('pj-ok','',`No order needed. Stock and open PO last beyond the next ${n} weeks.`)}
/* Sales per calendar month in the stock panel (revisi): pills choose how many complete months; the month that
   is still running is shown on top as "so far" and is not counted in the total. */
let sdMonthsN=2,sdMonthsData=null;
function sdMonthsBox(d){sdMonthsData=d;return`<div class="sd-months"><div class="sdm-h"><span class="sd-h">Sales per month</span><div class="pill-bar" id="sdmPills">${[1,2,3,6,12].map(n=>`<button class="pill${n===sdMonthsN?' active':''}" onclick="sdSetMonths(${n})">${n}M</button>`).join('')}</div></div><div id="sdmTable">${sdMonthsTable()}</div></div>`}
function sdSetMonths(n){sdMonthsN=n;document.querySelectorAll('#sdmPills .pill').forEach(b=>b.classList.toggle('active',b.textContent===n+'M'));const t=document.getElementById('sdmTable');if(t)t.innerHTML=sdMonthsTable()}
function sdMonthsTable(){const d=sdMonthsData,ms=(d&&d.monthly_sales)||[];if(!ms.length)return'<div class="sd-none">No sales data.</div>';
const ml=m=>{const x=new Date(m.month+'T00:00:00');return`${MON_S[x.getMonth()]} ${x.getFullYear()}`};
const run=ms[ms.length-1].partial?ms[ms.length-1]:null,full=ms.filter(m=>!m.partial),sel=full.slice(-sdMonthsN).reverse();
const tq=sel.reduce((a,m)=>a+m.qty,0),tr=sel.reduce((a,m)=>a+m.revenue,0);
const row=(l,m,cls='')=>`<tr class="${cls}"><td>${l}</td><td class="r t-strong">${fmt(m.qty)}</td><td class="r">${fmtRpS(m.revenue)}</td></tr>`;
let h=`<table class="sdm-t"><thead><tr><th>Month</th><th class="r">Units sold</th><th class="r">Revenue</th></tr></thead><tbody>`;
if(run)h+=row(`${ml(run)} <span class="text-dim">so far, until ${dfmt(d.data_until)}</span>`,run,'sdm-run');
sel.forEach(m=>h+=row(ml(m),m));
h+=`</tbody><tfoot><tr><td>Total ${sel.length} month${sel.length>1?'s':''}${sel.length>1?` <span class="text-dim">· avg ${fmt(Math.round(tq/sel.length))} / month</span>`:''}</td><td class="r">${fmt(tq)}</td><td class="r">${fmtRpS(tr)}</td></tr></tfoot></table>`;
return h}
/* Timeline strip (revisi): the same weekly simulation as a single coloured strip. Each segment = weeks in stock
   or out of stock; under it the date it starts. "Now" shows the stock on hand. Display only. */
function pjCard(p){const S=rpProjSeries(p);if(!S)return'';const pr=p.projection,wd=i=>pr[i-1]&&pr[i-1].week_start?dfmt(pr[i-1].week_start).replace(/ \d{4}$/,''):`week ${i}`;
const segs=[];for(let i=1;i<S.lv.length;i++){const out=S.lv[i]<=0;const l=segs[segs.length-1];if(l&&l.out===out)l.n++;else segs.push({out,start:i,n:1})}
let seenOut=false;const lab=g=>{if(g.out&&g.start===1&&S.lv[0]<=0){seenOut=true;return['Out of stock','now','pj-t-bad']}if(g.out){const t=seenOut?'Empty again':'Runs out';seenOut=true;return[t,wd(g.start),'pj-t-bad']}
 if(S.arr&&g.start<=S.arr&&S.arr<g.start+g.n&&g.start===S.arr)return['Order arrives',`${wd(g.start)} · +${fmt(p.reco_qty)}`,'pj-t-arr'];
 if(g.start===1)return['In stock',`now – ${wd(g.start+g.n)}`,''];return['Stock arrives',wd(g.start),'pj-t-arr']};
const cols=`minmax(34px,1fr) ${segs.map(g=>g.n+'fr').join(' ')}`;
const bar=`<div class="pj-strip" style="grid-template-columns:${cols}"><div class="pj-now" title="Stock on hand now">${fmt(Math.round(S.lv[0]))}</div>${segs.map(g=>`<div class="${g.out?'pj-out':'pj-in'}" title="${g.out?'Out of stock, sales lost':'In stock'}: ${g.n} week${g.n>1?'s':''}">${g.n>=2?`${g.out?'Out of stock':'In stock'} · ${g.n} wk${g.n>1?'s':''}`:''}</div>`).join('')}</div>`;
const lbl=`<div class="pj-lbl" style="grid-template-columns:${cols}"><div><b>Now</b><span>stock</span></div>${segs.map((g,i)=>{const[t,d,c]=lab(g);return`<div class="${i===segs.length-1&&t==='Empty again'&&g.n<3?'pj-end':''}"><b class="${c}">${t}</b><span>${d}</span></div>`}).join('')}</div>`;
return`<div class="pj-card"><div class="pj-card-h"><span>${p.reco_qty>0?'If you order today':'With current stock and PO'}</span><span class="text-dim">${p.reco_qty>0?`${fmt(p.reco_qty)} units · `:''}${p.lead_time_weeks}-week delivery · next ${S.lv.length-1} weeks</span></div>${pjLine(p)}${bar}${lbl}<div class="pj-leg"><span><i class="pj-in"></i>in stock</span><span><i class="pj-out"></i>out of stock, sales lost</span></div></div>`}
/* Accuracy of this SKU's forecast. MAPE (in-sample) is the thesis metric; holdout WMAPE is shown next to it,
   never instead of it. Bands follow Lewis (1982): <10% highly accurate, 10-20% good, 20-50% reasonable, >50% inaccurate. */
function lewisBand(v){return v==null?null:v<10?['Highly accurate','badge-green']:v<20?['Good','badge-green']:v<50?['Reasonable','badge-yellow']:['Inaccurate','badge-red']}
function sdAccuracy(pe){if(!pe)return'';const m=pe.model&&pe.model.mape!=null?pe.model.mape:null,h=pe.holdout||{},w=h.wmape!=null?h.wmape:null;
const f=v=>(Math.round(v*10)/10).toLocaleString('id-ID'),badge=b=>b?` <span class="badge ${b[1]}">${b[0]}</span>`:'';
const a=Array.isArray(h.actual)?h.actual:[],fc=Array.isArray(h.forecast)?h.forecast:[],ok=a.length&&a.length===fc.length;
const mae=ok?a.reduce((t,x,i)=>t+Math.abs((Number(x)||0)-(Number(fc[i])||0)),0)/a.length:null,bias=ok?a.reduce((t,x,i)=>t+(Number(fc[i])||0)-(Number(x)||0),0):0;
const tip='Error on last 8 weeks: how far the forecast missed weeks it had not seen.\nAverage miss: the same weeks in units per week.\nError on history: how far the model missed past sales.\nUnder 10% highly accurate, 10–20% good, 20–50% reasonable, over 50% inaccurate.';
const card=(l,v,s)=>`<div class="sda"><div class="d-l">${l}</div><div class="sda-v">${v}</div><div class="d-s">${s}</div></div>`;
return card(`Error · last 8 weeks${info(tip)}`,w!=null?f(w)+'%'+badge(lewisBand(w)):'--','weeks the forecast had not seen')
+card('Average miss',mae!=null?`± ${fmt(Math.round(mae))} <small>units / wk</small>`:'--',mae!=null?`same test weeks · forecast was too ${bias>=0?'high':'low'}`:'no test weeks')
+card('Error · history',m!=null?f(m)+'%'+badge(lewisBand(m)):'--',`${pe.model&&pe.model.training_weeks!=null?pe.model.training_weeks+' weeks of sales':''}`)}
function chartTipBase(){const ct=getCT();return{backgroundColor:ct.tipBg,titleColor:ct.tipTitle,bodyColor:ct.tipBody,borderColor:ct.tipBorder,borderWidth:1,padding:10,cornerRadius:8}}
function closeSkuDrawer(){fcBoxHome();if(sdMode==='forecast'){if(skuChartObj){skuChartObj.destroy();skuChartObj=null}document.querySelectorAll('#weeklyTableWrap tr.row-selected').forEach(t=>t.classList.remove('row-selected'))}document.getElementById('skuDrawer').hidden=true;sdSalesCh.forEach(x=>x.destroy());sdSalesCh=[];if(sdChartObj){sdChartObj.destroy();sdChartObj=null}if(sdDevObj){sdDevObj.destroy();sdDevObj=null}lastSd=null}
let sdSku=null;
// The detail modal can be opened from Replenish before the Analysis table has loaded (invData empty), or for a SKU
// outside the best-seller table. Fetch the same inventory rows the table uses (all SKUs) so status/coverage/stock
// always match Replenish. Cached for 60 s; invData stays owned by loadInventory.
let sdInvCache={at:0,pt:null,rows:[]};
async function sdInvRow(sku){try{if(!(sdInvCache.pt===PT&&Date.now()-sdInvCache.at<60000)){const r=await fetch(`/api/inventory?sort=priority&product_type=${PT}&scope=all`);const d=await r.json();if(!r.ok)return null;sdInvCache={at:Date.now(),pt:PT,rows:d.results||[]}}return sdInvCache.rows.find(x=>x.sku===sku)||null}catch(e){return null}}
/* SKU drawer (simplified, revisi uji program). Two modes, so each Analysis tab shows only its own topic:
   'stock' (default, Stock & Coverage, Overview, PO): stock now, how long it lasts, what to order and when it
           arrives, the projected stock, the calculation folded away, open PO and stock history.
   'sales' (Sales tab): what was sold, per month and per week. Forecast charts live only in Demand Plan. */
let sdMode='stock';
/* Forecast detail in the right drawer (revisi): the existing detail block (#skuDetailBox, its chart, period
   pills and monthly table) is moved into the drawer body and moved back when the drawer closes. */
function fcBoxHome(){const box=document.getElementById('skuDetailBox'),home=document.getElementById('wkWrap');if(box&&home&&box.parentElement!==home){box.style.display='none';box.classList.remove('in-drawer');home.appendChild(box)}}
async function openFcDrawer(sku,row){fcBoxHome();if(skuChartObj){skuChartObj.destroy();skuChartObj=null}sdSku=sku;sdMode='forecast';const m=document.getElementById('skuDrawer');m.hidden=false;
document.getElementById('sdTitle').textContent=sku;document.getElementById('sdSub').textContent='';const body=document.getElementById('sdBody');body.innerHTML='';
const box=document.getElementById('skuDetailBox');box.classList.add('in-drawer');body.appendChild(box);await loadSkuForecast(sku,row)}
async function openSkuDrawer(sku,mode){fcBoxHome();sdSku=sku;sdMode=mode||'stock';const m=document.getElementById('skuDrawer');m.hidden=false;document.getElementById('sdTitle').textContent=sku;document.getElementById('sdSub').textContent='';document.getElementById('sdBody').innerHTML='<div class="loader-full"><span class="loading-spinner"></span> Loading...</div>';
try{if(!Object.keys(fcDataMap).length)await loadFcMap();if(sdMode==='sales'&&!msData)await loadMonthly();const fc=fcDataMap[sku];const wantRepl=fc&&sdMode==='stock';
const [hr,repl,inv0]=await Promise.all([fetch(`/api/product/${encodeURIComponent(sku)}/history`).then(async r=>({ok:r.ok,j:await r.json()})),
 wantRepl?fetch(`/api/replenishment/sku/${encodeURIComponent(sku)}`).then(r=>r.ok?r.json():null).catch(()=>null):null,(invData||[]).find(x=>x.sku===sku)||sdInvRow(sku)]);
if(sdSku!==sku)return;const d=hr.j;if(!hr.ok)throw new Error(d.detail||'Not found');const inv=inv0||{};
document.getElementById('sdTitle').textContent=d.product_name;
document.getElementById('sdSub').innerHTML=sdMode==='sales'?`${esc(sku)} · sales`:`${esc(sku)} · ${statusBadge(inv.status)} ${inv.movement?moveBadge(inv.movement):''} ${fc?'· forecasted best seller':'· not forecasted'}`;
document.getElementById('sdBody').innerHTML=sdMode==='sales'?sdSalesHtml(sku,d):sdStockHtml(sku,d,inv,fc,repl);
if(sdMode==='sales')renderSdSales(sku,d);}catch(e){document.getElementById('sdBody').innerHTML=`<div class="empty-state">${esc(e.message)}</div>`}}
const sdq=x=>String(x).replace(/'/g,"\\'");
function sdCard(l,v,sub,cls=''){return`<div class="sda ${cls}"><div class="d-l">${l}</div><div class="d-v">${v}</div><div class="d-s">${sub||'&nbsp;'}</div></div>`}
function sdStockHtml(sku,d,inv,fc,repl){const p=repl&&repl.plan,uc=repl&&repl.unit_cost,R=v=>fmt(Math.round(v||0));const snaps=d.stock_snapshots||[];
const stock=inv.current_stock!=null?inv.current_stock:(snaps.length?snaps[snaps.length-1].qty:null);
const val=inv.inventory_value!=null?fmtRpS(inv.inventory_value):'no cost';const sd=(repl&&repl.stock_date)||(snaps.length?snaps[snaps.length-1].date:null);const snapD=sd?'snapshot '+dfmt(sd):'no snapshot';
const cov=inv.coverage!=null?`${fx(inv.coverage,1)} weeks`:'--';const days=inv.days_of_inventory!=null?`${fmt(Math.max(0,inv.days_of_inventory))} days`:'';
let a=sdCard('Stock now',stock!=null?fmt(stock)+' <small>units</small>':'--',`${val} · ${snapD}`);
if(p){const runs=p.stockout_week?`runs out ≈ ${dfmt(p.stockout_date)} (week ${p.stockout_week})`:'no stockout in the next 12 weeks';
 const od=p.order_by?Math.round((new Date(p.order_by+'T00:00:00')-new Date(new Date().toDateString()))/864e5):null;
 const ob=p.reco_qty>0?(p.order_by?(od<0?`<b class="num-neg">order now</b> · was due ${dfmt(p.order_by)}`:`order by ${dfmt(p.order_by)}${od===0?' · today':` · in ${od} days`}`):'order now'):'stock + PO cover the need';
 const S=rpProjSeries(p),arrW=S&&S.arr?(p.projection[S.arr-1]||{}).week_start:null;
 a+=sdCard('Lasts',cov,`${days?days+' · ':''}${runs}`,p.stockout_week&&p.stockout_week<=p.lead_time_weeks?'sda-bad':'');
 a+=sdCard('Order',p.reco_qty>0?fmt(p.reco_qty)+' <small>units</small>':'0 <small>units</small>',(p.reco_qty>0&&uc?`≈ ${fmtRpS(p.reco_qty*uc.cost)} · `:'')+ob,p.reco_qty>0?'sda-reco':'');
 a+=sdCard('If ordered today, arrives',p.reco_qty>0?(arrW?'≈ '+dfmt(arrW):`after ${p.lead_time_weeks} weeks`):'--',`${p.lead_time_weeks}-week lead time`)}
else{a+=sdCard('Lasts',cov,days?days+' at the last-4-weeks sales pace':'');a+=sdCard('Order','--',fc?'no plan available':'not forecasted: decide manually');a+=sdCard('If ordered today, arrives','--','')}
let h=`<div class="sd-ans">${a}</div>`;
if(p){h+=pjCard(p);}h+=sdMonthsBox(d);if(p){
 h+=`<details class="sd-how"><summary>How the order quantity is calculated</summary><div class="sd-how-b"><div class="sd-calc">${sdCard('Lead-time demand',R(p.lt_demand),`forecast for ${p.lead_time_weeks} wks`)}${sdCard('Safety stock',R(p.safety_stock),'10% × lead-time demand')}${sdCard('Reorder point',R(p.rop),'lead-time demand + SS')}${sdCard(`Stock + PO ≤ ${p.lead_time_weeks} wks`,R(p.inventory_position),`PO with ETA: ${R(p.confirmed_incoming)}`)}</div>
 <div class="section-meta sd-formula">Order = lead-time demand + safety stock − (stock + PO arriving within ${p.lead_time_weeks} wks) = ${R(p.lt_demand)} + ${R(p.safety_stock)} − ${R(p.inventory_position)} = <b>${fmt(p.reco_qty)} units</b>${p.reco_qty===0?' (never below 0)':''}.</div>
 <button class="link-btn" onclick="goForecast('${sdq(sku)}')">See this product's forecast and accuracy in Demand Plan →</button></div></details>`}
const open=(d.purchase_orders||[]).filter(x=>!['completed','received','cancelled','superseded'].includes(String(x.status).toLowerCase()));
h+=`<div class="sd-lists"><div><div class="sd-h">Open purchase orders</div>${open.length?`<div class="tbl-wrap"><table><thead><tr><th>Status</th><th class="r">Ordered</th><th class="r">Received</th><th>ETA</th></tr></thead><tbody>${open.slice(0,5).map(x=>`<tr><td>${poBadge(x.status)}</td><td class="r">${fmt(x.qty_ordered)}</td><td class="r">${fmt(x.qty_received)}</td><td>${x.expected_date?dfmt(x.expected_date):'<span class="text-dim">no ETA</span>'}</td></tr>`).join('')}</tbody></table></div>`:'<div class="sd-none">No open purchase order.</div>'}</div>
<div><details class="sd-how"><summary>Stock history${snaps.length?` · ${Math.min(5,snaps.length)} snapshot${Math.min(5,snaps.length)>1?'s':''}`:''}</summary>${snaps.length?`<div class="tbl-wrap"><table><thead><tr><th>Snapshot</th><th class="r">Stock</th><th class="r">Change</th></tr></thead><tbody>${snaps.slice().reverse().slice(0,5).map((x,i,a)=>{const prev=snaps[snaps.length-2-i];const ch=prev?x.qty-prev.qty:null;return`<tr><td>${dfmt(x.date)}</td><td class="r t-strong">${fmt(x.qty)}</td><td class="r ${ch>0?'num-pos':ch<0?'num-neg':''}">${ch==null?'--':(ch>0?'+':'')+fmt(ch)}</td></tr>`}).join('')}</tbody></table></div>`:'<div class="sd-none">No stock snapshot yet.</div>'}</details></div></div>`;
return h}
async function goForecast(sku){return openFcDrawer(sku)}
async function goForecastPage(sku){closeSkuDrawer();switchTab('analysis');dpView='weekly';markSeg('dpView','weekly');markSeg('dpView2','weekly');document.getElementById('dpCard').hidden=true;document.getElementById('dpPlanWrap').hidden=true;document.getElementById('wkWrap').hidden=false;document.getElementById('dpMetric').style.display='none';anSub='forecast';markSeg('anSeg','forecast');['stock','forecast','sales'].forEach(k=>document.getElementById('sub-'+k).classList.toggle('active',k==='forecast'));loadProjection();await loadWeekly();document.getElementById('weeklySearch').value=sku;filterWeekly();const row=document.querySelector(`#weeklyTableWrap tr[data-sku="${CSS.escape(sku)}"]`);loadSkuForecast(sku,row)}
/* Sales mode: from the monthly table row (msData) + weekly history. */
function sdSalesHtml(sku,d){const r=(msData&&msData.rows||[]).find(x=>x.sku===sku);const M=(msData&&msData.months)||[];const full=M.filter(m=>!m.partial);
const best=r?full.reduce((b,m)=>(r.qty[m.key]||0)>(b?r.qty[b.key]||0:-1)?m:b,null):null;const per=M.length?`${M[0].label} – ${M[M.length-1].label}`:'';
const c=r&&r.change_pct;let a=sdCard('Units sold',r?fmt(r.total_qty):'--',per)+sdCard('Revenue',r?fmtRpS(r.total_revenue):'--',per)+sdCard('Avg / month',r&&r.avg_qty_per_month!=null?fmt(r.avg_qty_per_month):'--',r?`last complete month ${c==null?'--':`<span class="${c>0?'num-pos':c<0?'num-neg':''}">${c>0?'+':''}${fx(c,1)}%</span>`} vs month before`:'')+sdCard('Best month',best?best.label:'--',best?`${fmt(r.qty[best.key])} units · last sale ${r.last_sale?dfmt(r.last_sale):'--'}`:'');
return`<div class="sd-ans">${a}</div><div class="sd-h">Units sold per month <span class="section-meta">${per}${M.some(m=>m.partial)?' · * month not complete in the data':''}</span></div><div class="chart-wrap sd-ch"><canvas id="sdMonthCh"></canvas></div>
<div class="sd-h">Units sold per week <span class="section-meta">last 26 weeks</span></div><div class="chart-wrap sd-ch"><canvas id="sdWeekCh"></canvas></div>
<div class="sd-links"><button class="link-btn" onclick="goForecast('${sdq(sku)}')">Forecast in Demand Plan →</button><button class="link-btn" onclick="openSkuDrawer('${sdq(sku)}','stock')">Stock and order →</button></div>`}
let sdSalesCh=[];
function renderSdSales(sku,d){sdSalesCh.forEach(x=>x.destroy());sdSalesCh=[];const r=(msData&&msData.rows||[]).find(x=>x.sku===sku);const M=(msData&&msData.months)||[];const c1=cv('--chart-1'),c4=cv('--chart-4');
const e1=document.getElementById('sdMonthCh');if(e1&&r){sdSalesCh.push(new Chart(e1.getContext('2d'),{type:'bar',data:{labels:M.map(m=>m.label+(m.partial?'*':'')),datasets:[{data:M.map(m=>r.qty[m.key]||0),backgroundColor:M.map(m=>m.partial?c1+'55':c1),borderRadius:6,maxBarThickness:46}]},options:baseOpts(v=>fmt(v),x=>fmt(x.parsed.y)+' units')}))}
const w=(d.weekly_sales||[]).slice(-26),e2=document.getElementById('sdWeekCh');if(e2&&w.length){const ctx=e2.getContext('2d');const o=baseOpts(v=>fmt(v),x=>fmt(x.parsed.y)+' units');o.scales.x.ticks={...o.scales.x.ticks,maxRotation:0,autoSkip:true,maxTicksLimit:9};sdSalesCh.push(new Chart(ctx,{type:'line',data:{labels:w.map(x=>wkFmt(x.week)),datasets:[{data:w.map(x=>x.qty),borderColor:c4,backgroundColor:areaFill(ctx,c4),fill:true,tension:.3,pointRadius:2,borderWidth:2}]},options:o}))}}
function legendFilter(st){const cur=cDropVal('invStatus');const next=cur===st?'':st;const opt=document.querySelector(`.cdrop[data-id="invStatus"] .cdrop-opt[data-val="${next}"]`);if(opt)selectCdrop(opt);document.getElementById('invTableWrap').scrollIntoView({behavior:'smooth',block:'nearest'})}

/* SKU detail, top block (best sellers): the replenishment calculation in formula order, the projected stock
   if the recommendation is ordered today (rpProjBox / renderRpProj, pages/replenishment.js) and three plain sentences. */
async function loadSdRepl(sku,inv){try{const r=await fetch(`/api/replenishment/sku/${encodeURIComponent(sku)}`);const d=await r.json();if(!r.ok||sdSku!==sku)return;renderSdRepl(d,inv)}catch(e){}}
function renderSdRepl(d,inv){try{const p=d.plan,uc=d.unit_cost,el=document.getElementById('sdTop');if(!el||!p)return;
const lt=p.lead_time_weeks,S=rpProjSeries(p),arrW=S&&S.arr?(p.projection[S.arr-1]||{}).week_start:null,R=v=>fmt(Math.round(v||0));
const c=(l,v,n,cls='')=>`<div class="sdc ${cls}"><div class="d-l">${l}</div><div class="d-v">${v}</div><div class="d-s">${n}</div></div>`;
const val=inv&&inv.inventory_value!=null?` · ${fmtRpS(inv.inventory_value)}`:'';
const now=p.reco_qty>0?`Stock + confirmed incoming ${R(p.inventory_position)} is below the reorder point (${R(p.rop)}) → <b>order ${fmt(p.reco_qty)} units today</b>.`:`Stock + confirmed incoming ${R(p.inventory_position)} ${p.below_rop?'is below':'covers'} the reorder point (${R(p.rop)}) → <b>no order needed now</b>.`;
const risk=p.stockout_week?`At the forecast pace stock runs out in <b>week ${p.stockout_week} (≈ ${dfmt(p.stockout_date)})</b>${p.stockout_week<=lt?' — before an order placed today can arrive.':p.order_by?` — order by ${dfmt(p.order_by)}.`:'.'}`:'No stockout within the 12-week forecast.';
const arr=p.reco_qty>0&&S&&S.arr?`Ordered today, the ${fmt(p.reco_qty)} units arrive in <b>week ${S.arr}${arrW?' (≈ '+dfmt(arrW)+')':''}</b>, ${lt}-week lead time. The system recalculates every week.`:p.reco_qty>0?`The order arrives after the ${lt}-week lead time, beyond the 12-week forecast.`:`Nothing to order. Confirmed incoming PO: ${fmt(p.confirmed_incoming||0)} units.`;
el.innerHTML=`<div class="sd-calc">${c('Stock on hand',fmt(d.current_stock),(d.stock_date?'snapshot '+dfmt(d.stock_date):'no snapshot')+val)}${c(`Open PO (≤ ${lt} wks)`,R(p.confirmed_incoming),p.confirmed_incoming?'confirmed ETA':'nothing on the way')}${c('Lead-time demand',R(p.lt_demand),`Σ forecast, ${lt} wks`)}${c('Safety stock',R(p.safety_stock),'10% × lead-time demand','sdc-ss')}${c('Reorder point',R(p.rop),'lead-time demand + SS','sdc-rop')}${c('Recommended order',fmt(p.reco_qty),uc&&p.reco_qty?`units · ≈ ${fmtRpS(p.reco_qty*uc.cost)}`:'units','sdc-reco')}</div>
<div class="section-meta sd-formula">Recommended order = lead-time demand + safety stock − (stock + PO arriving within ${lt} wks) = ${R(p.lt_demand)} + ${R(p.safety_stock)} − ${R(p.inventory_position)} = <b>${fmt(p.reco_qty)} units</b>${p.reco_qty===0?' (never below 0)':''} · coverage ${inv&&inv.coverage!=null?fx(inv.coverage,1)+' wks':'--'}</div>
${rpProjBox(p)}<div class="sd-notes"><div class="sdn sdn-now"><div class="sdn-h">Now</div><div>${now}</div></div><div class="sdn sdn-risk"><div class="sdn-h">Risk</div><div>${risk}</div></div><div class="sdn sdn-arr"><div class="sdn-h">Arrival</div><div>${arr}</div></div></div>`;
renderRpProj(p)}catch(e){}}

/* Export (Excel) of the table on the current Analysis tab, every column (revisi uji program). */
function exportAnalysis(){if(anSub==='sales')return exportMonthly();if(anSub==='forecast')return dpView==='plan'?exportPlan():exportForecastTable();return exportInventory()}
function exportForecastTable(){const rows=weeklyData||[];if(!rows.length){toast('Nothing to export yet','error');return}downloadXlsx('demand_plan',['SKU','Product','Avg/Wk L4W','L4W Total','Forecast/Wk (next 8)','Forecast next 4W','Forecast next 12W','Trend per Week (units)','Trend direction','Error history %','Error last 8 weeks %'],rows.map(r=>{const f=fcDataMap[r.sku]||{};const q=(f.forecast_data&&f.forecast_data.quantities)||[];const s=n=>Math.round(q.slice(0,n).reduce((a,b)=>a+b,0));return[r.sku,r.product_name,r.avg_l4w,r.l4w,f.fc_avg_8w,q.length?s(4):'',q.length?s(12):'',f.trend,f.trend_direction,f.mape,f.holdout_wmape]}),{sheet:'Demand Plan',title:"Preorder · Demand Plan",info:[['Product type',PT],['Forecast','next 12 weeks, saved by the last Refresh forecast'],['Error history','how far the model missed past sales'],['Error last 8 weeks','forecast made without the last 8 weeks, compared with actual sales']]})}
function exportPlan(){if(!planData||!(planData.results||[]).length){toast('Nothing to export yet','error');return}const months=planData._months||[];const rows=planData.results;
downloadXlsx('demand_plan_monthly',['SKU','Product',...months.flatMap(m=>[`${mLabel(m.k)} plan`,`${mLabel(m.k)} actual`,`${mLabel(m.k)} variance %`])],rows.map(p=>[p.sku,p.product_name,...months.flatMap(m=>{const a=monthAgg(p,m);const pl=a.none||a.empty?null:Math.round(a.plan),ac=m.past&&!a.none&&!a.empty?Math.round(a.act):null;return[pl,ac,ac!=null&&pl?Math.round((ac-pl)/pl*1000)/10:null]})]),{sheet:'Monthly plan',title:'Preorder · Demand Plan, monthly forecast vs actual',info:[['Values',dpMetric==='units'?'units':'sales (Rp)'],['Plan','sum of the weekly forecasts in the month'],['Actual','only for the test months (last 8 weeks, forecast made without them)']]})}