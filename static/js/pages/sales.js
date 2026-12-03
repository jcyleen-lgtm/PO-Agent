/* Product Analysis › Sales: period filter, sales KPIs, revenue / units trend, actual vs forecast, top products.
   Moved from the Overview in Phase 5 (sales history is analysis, not a purchasing trigger). Same endpoint and
   rendering as before: /api/overview with the selected period. */
let currentPreset='l4w',mgYear=new Date().getFullYear();
document.querySelectorAll('.pill[data-p]').forEach(btn=>{btn.addEventListener('click',()=>{document.querySelectorAll('.pill').forEach(p=>p.classList.remove('active'));btn.classList.add('active');currentPreset=btn.dataset.p;document.getElementById('monthGrid').classList.remove('show');if(currentPreset==='custom')document.getElementById('customRange').classList.add('show');else{document.getElementById('customRange').classList.remove('show');document.getElementById('dateStart').value='';document.getElementById('dateEnd').value='';loadSales()}})});
function toggleMonthGrid(){document.getElementById('customRange').classList.remove('show');const mg=document.getElementById('monthGrid');mg.classList.toggle('show');if(mg.classList.contains('show')){document.querySelectorAll('.pill').forEach(p=>p.classList.remove('active'));document.getElementById('pillMonth').classList.add('active')}renderMonthGrid()}
function mgShiftYear(d){mgYear+=d;renderMonthGrid()}
function renderMonthGrid(){document.getElementById('mgYear').textContent=mgYear;const ms=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];const now=new Date();let h='';ms.forEach((m,i)=>{const f=mgYear>now.getFullYear()||(mgYear===now.getFullYear()&&i>now.getMonth());h+=`<button class="mg-btn${f?' disabled':''}" onclick="selectMonth(${mgYear},${i+1})">${m}</button>`});document.getElementById('mgButtons').innerHTML=h}
function selectMonth(y,m){document.getElementById('dateStart').value=`${y}-${String(m).padStart(2,'0')}-01`;const last=new Date(y,m,0).getDate();document.getElementById('dateEnd').value=`${y}-${String(m).padStart(2,'0')}-${last}`;document.getElementById('monthGrid').classList.remove('show');currentPreset='custom';loadSales()}
function applyCustom(){if(document.getElementById('dateStart').value&&document.getElementById('dateEnd').value){document.getElementById('customRange').classList.remove('show');loadSales()}}
function changeTopSort(){}
let salesSeq=0,salesLoaded=false;
async function loadSales(){const seq=++salesSeq;try{const ts=cDropVal('topSortSelect')||'revenue',tt=PT;let url;const s=document.getElementById('dateStart').value,e=document.getElementById('dateEnd').value;if(currentPreset==='custom'&&s&&e){url=`/api/overview?start=${s}&end=${e}&top_sort=${ts}&product_type=${tt}`}else{url=`/api/overview?preset=${currentPreset==='custom'?'l4w':currentPreset}&top_sort=${ts}&product_type=${tt}`}
const oR=await fetch(url);if(!oR.ok)throw new Error('Overview request failed ('+oR.status+')');const ov=await oR.json();if(seq!==salesSeq)return;salesLoaded=true;
const p=ov.period||{},pp=ov.prev_period||{};
document.getElementById('periodInfo').innerHTML=p.start?`${{import:'Import products',food:'Food products',all:'All products'}[PT]} · <b>${dnum(p.start)} – ${dnum(p.end)}</b> (${p.days} days) · compared with ${dnum(pp.start)} – ${dnum(pp.end)}`:'Business overview';
const k=ov.kpis||{},cmp=ov.comparison||{};
countUp('kpiSales',k.total_sales||0,fmt);countUp('kpiRevenue',k.revenue||0,fmtRpS);document.getElementById('kpiRevenue').title=fmtRp(k.revenue||0);countUp('kpiAvgWeekly',k.avg_weekly_sales||0,fmt);countUp('kpiActive',k.active_products||0,fmt);countUp('kpiTrending',k.trending_up||0,fmt);
setCmp('cmpSales',cmp.total_sales);setCmp('cmpRevenue',cmp.revenue);setCmp('cmpAvgWeekly',cmp.avg_weekly_sales);setCmp('cmpActive',cmp.active_products);
const aggTxt=p.aggregation==='day'?'per day':'per period';
salesAggTxt={day:'per day',week:'per week (week starting)',month:'per month'}[p.aggregation]||aggTxt;
/* Audit #7: a week that only has 1-3 days inside the period would show as a fake dip, so it is left out of
   the chart (the KPIs above still count every day). */
let trend=ov.trend||[];if(p.aggregation==='week'&&p.start&&p.end){const d0=new Date(p.start+'T00:00:00'),d1=new Date(p.end+'T00:00:00');const inDays=t=>{const a=new Date(String(t.date).slice(0,10)+'T00:00:00'),b=new Date(a.getTime()+6*864e5);return Math.round((Math.min(b,d1)-Math.max(a,d0))/864e5)+1};const kept=trend.filter(t=>inDays(t)>=4);salesAggTxt+=kept.length<trend.length?` · ${trend.length-kept.length} short week${trend.length-kept.length>1?'s':''} (under 4 days in the period) not shown`:'';trend=kept}
lastTrend=trend.length?trend:null;lastAgg=p.aggregation;if(lastTrend)renderTrend(trend,p.aggregation);


}catch(e){document.getElementById('periodInfo').textContent='Error · '+e.message}}
function setCmp(id,v){const el=document.getElementById(id);if(!el)return;if(v==null){el.textContent='';el.className='kpi-cmp';return}el.className='kpi-cmp '+(v>0?'up':v<0?'down':'');el.textContent=`${v>0?'↑':v<0?'↓':'→'} ${fx(Math.abs(v),1)}% vs previous`}
/* Sales Trend (revisi uji program): one chart, Units or Revenue, instead of two charts side by side. */
let salesMetric='units',salesAggTxt='';
function renderTrend(data,agg){const cvs=document.getElementById('trendChart');if(!cvs||!data)return;const ctx=cvs.getContext('2d');if(salesChartObj)salesChartObj.destroy();if(revChartObj){revChartObj.destroy();revChartObj=null}
const rev=salesMetric==='revenue';const labels=data.map(d=>{const x=new Date(String(d.date).slice(0,10)+'T00:00:00');if(agg==='month')return`${MON_S[x.getMonth()]} ${String(x.getFullYear()).slice(2)}`;return`${x.getDate()} ${MON_S[x.getMonth()]}`});const c=cv(rev?'--chart-1':'--chart-4');
document.getElementById('chTrendMeta').textContent=`${rev?'Revenue (Rp)':'Units sold'}, ${salesAggTxt}`;
salesChartObj=new Chart(ctx,{type:'line',data:{labels,datasets:[{data:data.map(d=>rev?d.revenue:d.quantity),borderColor:c,backgroundColor:areaFill(ctx,c),fill:true,tension:.35,pointRadius:0,pointHoverRadius:4,pointBackgroundColor:c,borderWidth:2}]},options:baseOpts(v=>rev?fmtRpS(v):fmt(v),x=>rev?fmtRp(x.parsed.y):fmt(x.parsed.y)+' units')})}
/* kept for settings.js (theme change re-draws the charts) */
function renderRevChart(data,agg){renderTrend(data,agg)}
function renderSalesChart(){}
document.querySelectorAll('#salesMetric button').forEach(b=>b.addEventListener('click',()=>{salesMetric=b.dataset.v;markSeg('salesMetric',salesMetric);if(lastTrend)renderTrend(lastTrend,lastAgg)}));
/* Actual vs Forecast (aggregated) */
function renderProjection(rows){const spark=(rows||[]).map(r=>r.sparkline||[]).filter(a=>a.length);const n=spark.length?Math.max(...spark.map(a=>a.length)):0;const actual=Array(n).fill(0);spark.forEach(a=>{const off=n-a.length;a.forEach((v,i)=>actual[off+i]+=Number(v)||0)});
const inSet=new Set((rows||[]).map(r=>r.sku));const fq=Object.values(fcDataMap).filter(f=>inSet.has(f.sku)).map(f=>(f.forecast_data&&f.forecast_data.quantities)||[]).filter(a=>a.length);const m=fq.length?Math.max(...fq.map(a=>a.length)):0;const forecast=Array(m).fill(0);fq.forEach(a=>a.forEach((v,i)=>forecast[i]+=Number(v)||0));
if(!n&&!m){lastProj=null;document.getElementById('projWrap').innerHTML='<div class="empty-state">No weekly data or forecast results yet.</div>';return}
const fw=(Object.values(fcDataMap).find(f=>inSet.has(f.sku)&&f.forecast_data&&(f.forecast_data.weeks||[]).length)||{}).forecast_data;lastProj={actual,forecast,w0:fw?String(fw.weeks[0]).slice(0,10):null};renderProjChart()}
function renderProjChart(){if(!lastProj)return;let cvs=document.getElementById('projChart');if(!cvs){document.getElementById('projWrap').innerHTML='<canvas id="projChart"></canvas>';cvs=document.getElementById('projChart')}const ctx=cvs.getContext('2d');if(projChartObj)projChartObj.destroy();const{actual,forecast}=lastProj;const n=actual.length,m=forecast.length;
/* Audit #8: dates (week starting) instead of W-8 … W+12, the same as the other charts. Actual weeks end the week before the forecast starts. */
const w0=lastProj.w0?new Date(lastProj.w0+'T00:00:00'):null,wl=k=>{if(!w0)return k<0?`W${k}`:`W+${k+1}`;const d=new Date(w0.getTime()+k*7*864e5);return`${d.getDate()} ${MON_S[d.getMonth()]}`};
const labels=[...actual.map((_,i)=>wl(i-n)),...forecast.map((_,i)=>wl(i))];
const aData=[...actual,...Array(m).fill(null)];const fData=n?[...Array(n-1).fill(null),actual[n-1],...forecast]:[...forecast];
const c1=cv('--chart-1'),c2=cv('--chart-2');
projChartObj=new Chart(ctx,{type:'line',data:{labels,datasets:[{label:'Actual',data:aData,borderColor:c1,backgroundColor:areaFill(ctx,c1),fill:true,tension:.3,pointRadius:0,pointHoverRadius:4,borderWidth:2,spanGaps:false},{label:'Forecast',data:fData,borderColor:c2,fill:false,borderDash:[6,4],tension:.3,pointRadius:0,pointHoverRadius:4,borderWidth:2,spanGaps:false}]},options:baseOpts(v=>fmt(v),c=>`${c.dataset.label}: ${fmt(Math.round(c.parsed.y))} units`)})}
/* Monthly Sales per Product (revisi uji program): units or revenue per calendar month, every product,
   straight from /api/sales/monthly. Months marked * are not complete in the data. */
let msData=null,msMonths='6',msMetric='qty',msPage=0,msSort={k:'total',d:-1},msSeq=0;
async function loadMonthly(force){const seq=++msSeq,key=PT+'|'+msMonths;if(!force&&msData&&msData._key===key){renderMonthly();return}document.getElementById('msTableWrap').innerHTML='<div class="loader-full"><span class="loading-spinner"></span> Loading...</div>';
try{const r=await fetch(`/api/sales/monthly?product_type=${PT}&months=${msMonths}`);if(!r.ok)throw new Error('Monthly sales request failed ('+r.status+')');const d=await r.json();if(seq!==msSeq)return;d._key=key;msData=d;msPage=0;renderMonthly()}catch(e){document.getElementById('msTableWrap').innerHTML=`<div class="empty-state">${esc(e.message)}</div>`}}
function msVal(r,k){return msMetric==='qty'?(r.qty[k]||0):(r.revenue[k]||0)}
function msFiltered(){if(!msData)return[];const q=(document.getElementById('msSearch').value||'').toLowerCase();let f=msData.rows||[];if(q)f=f.filter(r=>r.sku.toLowerCase().includes(q)||(r.product_name||'').toLowerCase().includes(q));const k=msSort.k,d=msSort.d;const v=r=>k==='total'?(msMetric==='qty'?r.total_qty:r.total_revenue):k==='avg'?(r.avg_qty_per_month??-1):k==='chg'?(r.change_pct??-1e9):k==='name'?r.product_name:msVal(r,k);return f.slice().sort((a,b)=>{const x=v(a),y=v(b);return(typeof x==='string'?x.localeCompare(y):x-y)*d})}
function msSortBy(k){msSort=msSort.k===k?{k,d:-msSort.d}:{k,d:k==='name'?1:-1};msPage=0;renderMonthly()}
function msGoPage(p){msPage=p;renderMonthly()}
function renderMonthly(){const d=msData;if(!d)return;const M=d.months||[];const fv=v=>msMetric==='qty'?fmt(v):fmtRpS(v);
document.getElementById('msMeta').innerHTML=M.length?`${{import:'Import products',food:'Food products',all:'All products'}[PT]} · ${M[0].label} – ${M[M.length-1].label} · ${fmt((d.rows||[]).length)} products${M.some(m=>m.partial)?` · * data until ${dfmt(M.find(m=>m.partial).until)}`:''}`:'No sales yet';
if(!(d.rows||[]).length){document.getElementById('msTableWrap').innerHTML='<div class="empty-state">No sales in this period.</div>';document.getElementById('msPaging').innerHTML='';return}
const rows=msFiltered(),s=msPage*PAGE_SIZE,pg=rows.slice(s,s+PAGE_SIZE);const ar=k=>msSort.k===k?(msSort.d>0?' ▲':' ▼'):'';
const th=(k,l,cls='r',t='')=>`<th class="${cls}"${t?` title="${esc(t)}"`:''}><button class="th-sort" onclick="msSortBy('${k}')">${l}${ar(k)}</button></th>`;
let h=`<table class="tbl-sticky ms-table"><thead><tr><th class="col-first"><div class="w-sku">SKU</div></th>${th('name','Product','')}${M.map(m=>th(m.key,m.label+(m.partial?'*':''),'r'+(m.partial?' ms-part':''),m.partial?`Data until ${dnum(m.until)}: this month is not complete`:'')).join('')}${th('total','Total','r ms-tot')}${th('avg','Avg / month','r','Average units per complete month')}${th('chg','vs prev. month','r','Last complete month compared with the month before it (units)')}<th>Last sale</th></tr></thead><tbody>`;
pg.forEach(r=>{const sk=String(r.sku).replace(/'/g,"\\'");const c=r.change_pct;h+=`<tr class="clickable" onclick="openSkuDrawer('${sk}','sales')"><td class="col-first"><div class="w-sku trunc t-strong">${esc(r.sku)}</div></td><td><div class="w-prod trunc t-strong" style="font-weight:500" title="${esc(r.product_name)}">${esc(r.product_name)}</div></td>${M.map(m=>{const v=msVal(r,m.key);return`<td class="r${m.partial?' ms-part':''}${v?'':' text-dim'}">${v?fv(v):'0'}</td>`}).join('')}<td class="r t-strong ms-tot">${fv(msMetric==='qty'?r.total_qty:r.total_revenue)}</td><td class="r">${r.avg_qty_per_month!=null?fmt(r.avg_qty_per_month):'--'}</td><td class="r ${c>0?'num-pos':c<0?'num-neg':''}">${c==null?'<span class="text-dim">--</span>':(c>0?'+':'')+fx(c,1)+'%'}</td><td>${r.last_sale?dfmt(r.last_sale):'--'}</td></tr>`});
if(!pg.length)h+=`<tr><td colspan="${M.length+6}"><div class="empty-state">No products match.</div></td></tr>`;
document.getElementById('msTableWrap').innerHTML=h+'</tbody></table>';renderPaging('msPaging',msPage,rows.length,'msGoPage')}
function exportMonthly(){const d=msData;if(!d||!(d.rows||[]).length){toast('Nothing to export yet','error');return}const M=d.months;downloadXlsx('monthly_sales',['SKU','Product',...M.map(m=>m.label+(m.partial?' (partial) units':' units')),...M.map(m=>m.label+(m.partial?' (partial) revenue':' revenue')),'Total units','Total revenue','Avg units / complete month','Change vs prev. month %','Last sale'],msFiltered().map(r=>[r.sku,r.product_name,...M.map(m=>r.qty[m.key]||0),...M.map(m=>r.revenue[m.key]||0),r.total_qty,r.total_revenue,r.avg_qty_per_month,r.change_pct,r.last_sale]),{sheet:'Monthly sales',title:'Preorder · Monthly Sales per Product',info:[['Product type',PT],['Period',`${M[0].label} – ${M[M.length-1].label}`],['Partial month',M.some(m=>m.partial)?`${M.find(m=>m.partial).label}: data until ${M.find(m=>m.partial).until}`:'none'],['Search filter',document.getElementById('msSearch').value||'none'],['Source','sales table (Accurate Sales by Item Detail, returns removed)']]})}
document.querySelectorAll('#msMonths button').forEach(b=>b.addEventListener('click',()=>{msMonths=b.dataset.v;markSeg('msMonths',msMonths);loadMonthly()}));
document.querySelectorAll('#msMetric button').forEach(b=>b.addEventListener('click',()=>{msMetric=b.dataset.v;markSeg('msMetric',msMetric);renderMonthly()}));
