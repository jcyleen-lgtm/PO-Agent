/* API access: session-expiry aware fetch wrapper (401 → login) and readJson() for non-JSON error pages.
   Endpoint URLs and payloads are unchanged; see docs/api-inventory.md. */
/* Server answered with something that is not JSON (e.g. Vercel timeout page): turn it into a readable error */
async function readJson(r){const t=await r.text();try{return JSON.parse(t)}catch(e){const msg=r.status===413||/FUNCTION_PAYLOAD_TOO_LARGE|Request Entity Too Large/i.test(t)?{code:'file_too_large',message:'The file is larger than the server accepts (4.5 MB).',fix:'Export a shorter period (for sales: one quarter per file) and upload the files one by one.'}:r.status===504||/timed out|FUNCTION_INVOCATION_TIMEOUT/i.test(t)?{code:'timeout',message:'The server took too long (time limit reached).',fix:'Try again. For sales, upload a shorter period per file.'}:(r.status>=500?`Server error (${r.status}). Try again in a moment.`:`Unexpected response (${r.status}).`);return{detail:msg}}}
const _fetch=window.fetch.bind(window);
let sessionExpiredShown=false;
window.fetch=async(input,init)=>{const r=await _fetch(input,init);const url=typeof input==='string'?input:(input&&input.url)||'';
  if(r.status===401&&url.indexOf('/api/auth/')===-1&&document.getElementById('loginOverlay').classList.contains('hidden')){if(!sessionExpiredShown){sessionExpiredShown=true;toast('Your session has ended. Please log in again.','info')}showLogin()}
  return r};

/* Upload errors: the API answers {code, message, fix, details} (src/core/uploads.py); older endpoints a plain
   string or {errors:[...]}. Always rendered as: what is wrong + what to do, never a bare "Upload failed". */
const MAX_UPLOAD_MB=4;
function errHtml(detail,fallback){if(detail==null||detail==='')return esc(fallback||'Unknown error');if(typeof detail==='string')return esc(detail);if(Array.isArray(detail))return detail.map(x=>esc(x.msg||JSON.stringify(x))).join('<br>');if(detail.errors)return detail.errors.map(esc).join('<br>');let h=esc(detail.message||fallback||'Unknown error');if(detail.details&&detail.details.length)h+=`<ul class="err-list"> ${detail.details.map(x=>`<li> ${esc(x)}</li>`).join('')}</ul>`;if(detail.fix)h+=`<div class="err-fix"> <b>How to fix:</b> ${esc(detail.fix)}</div>`;return h}
function errText(detail){const d=document.createElement('div');d.innerHTML=errHtml(detail);return d.textContent}
/* Checked in the browser before sending, so a wrong or too large file never waits for the server. */
function preCheckFile(file,accept,label){const ext=(file.name.match(/\.[^.]+$/)||[''])[0].toLowerCase();const ok=accept.split(',').map(x=>x.trim().toLowerCase());if(!ok.includes(ext))return{code:'unsupported_format',message:`${file.name} is a ${ext||'file without an extension'}; ${label} accepts ${ok.join(' / ')} only.`,fix:'Export the report again from Accurate as Excel (.xlsx or .xls). Do not rename a CSV or PDF to .xlsx.'};if(!file.size)return{code:'empty_file',message:`${file.name} is empty (0 bytes).`,fix:'Export the report again and upload the new file.'};const mb=file.size/1048576;if(mb>MAX_UPLOAD_MB)return{code:'file_too_large',message:`${file.name} is ${mb.toFixed(1)} MB; the maximum is ${MAX_UPLOAD_MB} MB.`,fix:'Export a shorter period (for sales: one quarter per file) and upload the files one by one.'};return null}
