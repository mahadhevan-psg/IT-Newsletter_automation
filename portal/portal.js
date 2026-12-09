/* IT Department Portal: staff (tutors, coordinators, HoD, Admin, faculty). Pages shown depend on the signed-in person's roles. */
const $ = (s, r = document) => r.querySelector(s);
const fileHref = v => String(v || '').startsWith('media://') ? '/api/media/' + String(v).slice(8) : String(v || '');   // an uploaded photo or document
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = sessionStorage.getItem('tok'), me = null, meta = null, current = 'dash';

// ---------------------------------------------------------------- helpers
function toast(msg, bad) {
  const t = document.createElement('div'); t.className = 'toast' + (bad ? ' bad' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), bad ? 6000 : 3000);
}
async function api(path, o = {}) {
  const init = { method: o.method || 'GET', headers: token ? { Authorization: 'Bearer ' + token } : {} };
  if (o.form) init.body = o.form;
  else if (o.body !== undefined) { init.body = JSON.stringify(o.body); init.headers['Content-Type'] = 'application/json'; }
  const r = await fetch(path, init);
  if (r.status === 401 && token) { logout(); throw new Error('Please sign in again'); }
  if (!r.ok) {
    let d = r.statusText; try { const j = await r.json(); d = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail); } catch (e) { }
    throw new Error(d);
  }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
}
const go = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, true); } };
async function download(path, name) {
  const r = await fetch(path, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) return toast('Download failed', true);
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; a.click();
}
// The one download pop-up used everywhere: optional dates at the top, then a tick-list of columns (Select all ticks / clears every box).
// o = { title, columns: [{key, label, part}], parts, defaults, storeKey, dates: {mode: 'full' | 'ay', ay, from, to, hint}, count(vals) -> rows, run(cols, vals) }
// The last choice of columns is remembered per download in this browser.
function columnDownload(o) {
  const valid = new Set(o.columns.map(c => c.key));
  let saved = null; try { saved = JSON.parse(localStorage.getItem(o.storeKey) || 'null'); } catch (e) { }
  const chosen = new Set((Array.isArray(saved) ? saved : o.defaults).filter(k => valid.has(k)));
  const present = new Set(o.columns.map(c => c.part)), parts = (o.parts || [...present]).filter(x => present.has(x));
  const d = o.dates;
  const dateBox = d ? `<h4>${d.mode === 'full' ? 'Dates' : 'Academic year'}</h4>
      <div class="filters" style="margin-bottom:4px"><select class="compact" id="dl-ay">${ayOpts(d.ay || '', 'All academic years')}</select>
        ${d.mode === 'full' ? `<label class="muted">from <input class="input compact" type="date" id="dl-from" value="${esc(d.from || '')}"></label><label class="muted">to <input class="input compact" type="date" id="dl-to" value="${esc(d.to || '')}"></label>` : ''}
        <span class="muted" id="dl-rows"></span></div>
      <p class="hint" style="margin-top:0">${d.hint || 'The filters set on the page also apply.'}${d.mode === 'full' ? ' Leave the dates empty for everything.' : ''}</p>` : '';
  const vals = dlg => { const v = {}; for (const [k, id] of [['ay_id', 'dl-ay'], ['date_from', 'dl-from'], ['date_to', 'dl-to']]) { const el = $('#' + id, dlg); if (el && el.value) v[k] = el.value; } return v; };
  const dlg = modal(o.title, `${dateBox}
      <h4 style="margin-top:14px">Columns</h4>
      <label class="dl-all"><input type="checkbox" id="dl-all"> <b>Select all columns</b> <span class="muted" id="dl-n"></span></label>
      <div class="dl-cols">${parts.map(part => `<div class="dl-part"><h5>${esc(part)}</h5><div class="dl-grid">${o.columns.filter(c => c.part === part).map(c =>
        `<label><input type="checkbox" class="dl-c" value="${esc(c.key)}" ${chosen.has(c.key) ? 'checked' : ''}> ${esc(c.label)}</label>`).join('')}</div></div>`).join('')}</div>`,
    async dlg => {
      const cols = [...dlg.querySelectorAll('.dl-c:checked')].map(i => i.value);
      if (!cols.length) { toast('Tick at least one column', true); return false; }
      try { localStorage.setItem(o.storeKey, JSON.stringify(cols)); } catch (e) { }
      await o.run(cols, vals(dlg));
    }, 'Download CSV', true);
  const boxes = () => [...dlg.querySelectorAll('.dl-c')], all = $('#dl-all', dlg), save = $('.save', dlg);
  const sync = () => {
    const n = boxes().filter(b => b.checked).length;
    all.checked = n === boxes().length; all.indeterminate = n > 0 && n < boxes().length;
    $('#dl-n', dlg).textContent = `${n} of ${boxes().length} selected`; save.disabled = n === 0;
  };
  all.onchange = () => { boxes().forEach(b => b.checked = all.checked); sync(); };
  boxes().forEach(b => b.onchange = sync); sync();
  if (d && o.count) {                                     // how many rows the choice gives, so nobody downloads an empty file by surprise
    let timer;
    const count = () => go(async () => { const n = await o.count(vals(dlg)); $('#dl-rows', dlg).textContent = `${n} row${n === 1 ? '' : 's'} will be downloaded`; })();
    const later = () => { clearTimeout(timer); timer = setTimeout(count, 250); };
    for (const id of ['dl-ay', 'dl-from', 'dl-to']) { const el = $('#' + id, dlg); if (el) el.onchange = later; }
    count();
  }
  return dlg;
}
const today = () => new Date().toISOString().slice(0, 10);
// a tab's download button: fetch the column list once, then open the pop-up; `filters()` gives the page's own filters as URLSearchParams
async function openDownload(name, o) {
  const cat = await api(`/api/master/downloads/${name}/columns`);
  columnDownload({
    title: o.title, columns: cat.columns, parts: cat.parts, defaults: cat.default_columns, storeKey: 'dl-columns-' + name, dates: o.dates,
    count: async v => (await api(o.listUrl + '?' + o.filters(v, { limit: 1 }))).total,
    run: (cols, v) => { const qs = o.filters(v); qs.set('columns', cols.join(',')); return download(`/api/master/downloads/${name}?${qs}`, `${o.file}_${today()}.csv`); },
  });
}
function modal(title, html, onSave, saveLabel = 'Save', wide) {
  const o = document.createElement('div'); o.className = 'overlay';
  o.innerHTML = `<div class="dialog ${wide ? 'wide' : ''}"><div class="dialog-head"><h3>${esc(title)}</h3><button class="x">×</button></div>
    <div class="dialog-body">${html}</div><div class="dialog-foot"><button class="btn cancel">${onSave ? 'Cancel' : 'Close'}</button>${onSave ? `<button class="btn primary save">${saveLabel}</button>` : ''}</div></div>`;
  document.body.appendChild(o);
  const close = () => o.remove();
  $('.x', o).onclick = $('.cancel', o).onclick = close;
  if (onSave) $('.save', o).onclick = go(async () => { if ((await onSave(o)) !== false) close(); });
  return o;
}
const opts = (list, val, lab, sel, blank) => (blank !== undefined ? `<option value="">${esc(blank)}</option>` : '') +
  list.map(x => `<option value="${esc(val(x))}" ${String(val(x)) === String(sel) ? 'selected' : ''}>${esc(lab(x))}</option>`).join('');
// A class is known by its tutor and semester; the code (UG-G1-2 ...) follows the semester.
const classLabel = c => `${c.tutor_name || 'No tutor'} · Sem ${c.current_semester} (${c.class_code})`;
const classOpts = (sel, blank, onlyEditable) => opts(meta.classes.filter(c => !onlyEditable || c.can_edit), c => c.class_id, classLabel, sel, blank);
// A person with exactly one class (a tutor) is never offered an "all classes" choice: the filter is fixed to her class.
// Only people who can see UG classes of both groups (coordinators, HoD, Admin) get the Both / G1 / G2 filter.
const hasBothGroups = () => new Set(meta.classes.map(c => c.grp).filter(Boolean)).size > 1;
const singleClass = () => !me.all_access && meta.classes.length === 1;
const classFilter = (id, blank) => singleClass() ? `<input type="hidden" id="${id}" value="${meta.classes[0].class_id}">` : `<select class="compact" id="${id}">${classOpts('', blank)}</select>`;
const ayOpts = (sel, blank) => opts(meta.academic_years, a => a, a => a, sel, blank);
function table(cols, rows, o = {}) {
  if (!rows.length) return '<div class="empty">Nothing to show.</div>';
  return `<div class="scroll"><table class="table"><thead><tr>${cols.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.h)}</th>`).join('')}</tr></thead><tbody>` +
    rows.map((r, i) => `<tr class="${o.click ? 'click' : ''}" data-i="${i}">${cols.map(c => `<td class="${c.num ? 'num' : ''}">${c.html ? c.html(r) : esc(c.f ? c.f(r) : r[c.k])}</td>`).join('')}</tr>`).join('') + '</tbody></table></div>';
}
function bars(series, unit = '', full = false) {                  // full: long names (categories) wrap instead of being cut short
  if (!series || !series.length) return '<div class="empty">No data yet.</div>';
  const max = Math.max(...series.map(s => s.value), 1);
  return `<div class="bars ${full ? 'full' : ''}">` + series.map(s => `<div class="bar-row"><span class="lbl" title="${esc(s.label)}">${esc(s.label)}</span><div class="bar"><i style="width:${Math.round(100 * s.value / max)}%"></i></div><span class="val">${esc(s.value)}${unit}</span></div>`).join('') + '</div>';
}
const kpi = (n, l) => `<div class="kpi"><b>${esc(n ?? '–')}</b><span>${esc(l)}</span></div>`;
// ...but changes stay with the Admin and the tutor of the class
const mayEditClass = id => meta.classes.some(c => c.class_id === id && c.can_edit);
const isEditor = () => me.roles.includes('ADMIN') || me.tutor_class_ids.length > 0;
// the student list: all classes for the Admin, HoD and coordinators; a tutor's own; the server enforces the same
const listClasses = () => me.student_list === 'all' ? meta.classes : meta.classes.filter(c => me.tutor_class_ids.includes(c.class_id));
const fmtMoney = n => n == null ? '' : Number(n).toLocaleString('en-IN');

function resultBox(res) {
  const nums = Object.entries(res).filter(([, v]) => typeof v === 'number').map(([k, v]) => `<span class="pill ok">${esc(k.replace(/_/g, ' '))}: ${v}</span>`).join(' ');
  const probs = (res.errors || res.needs_attention || []);
  let h = `<div style="margin:10px 0">${nums}</div>`;
  if (probs.length) h += `<h4>Needs attention (${probs.length})</h4>` + table(
    [{ h: 'Row / ID', f: p => p.row ?? p.roll_no ?? p.emp_id ?? '' }, { h: 'Problem', f: p => [].concat(p.messages || p.message || '').join('; ') }], probs);
  if (res.credentials && res.credentials.length) {
    h += `<h4 style="margin-top:12px">New logins (shown once - share privately)</h4>` + table([{ h: 'Employee ID', k: 'emp_id' }, { h: 'Temporary password', k: 'temp_password' }], res.credentials) +
      `<button class="btn sm" id="dl-creds" style="margin-top:8px">Download CSV</button>`;
  }
  return h;
}
function uploadCard(o) {
  const id = 'up' + Math.random().toString(36).slice(2, 7);
  const html = `<div class="card" id="${id}"><div class="card-head"><h3>${esc(o.title)}</h3>${o.template ? `<button class="btn sm tpl">Download Excel template</button>` : ''}</div>
    <p class="hint">${o.hint || ''}</p><div class="filters">${o.extra || ''}</div>
    <label class="drop"><input type="file" accept=".xlsx" class="file" style="display:none"><strong class="fl">Choose an Excel (.xlsx) file</strong></label>
    <button class="btn primary go">Upload</button><div class="out"></div></div>`;
  setTimeout(() => {
    const el = $('#' + id); if (!el) return;
    const f = $('.file', el); f.onchange = () => $('.fl', el).textContent = f.files[0] ? f.files[0].name : 'Choose an Excel (.xlsx) file';
    if (o.template) $('.tpl', el).onclick = () => download(o.template[0], o.template[1]);
    $('.go', el).onclick = go(async () => {
      if (!f.files[0]) return toast('Choose a file first', true);
      const form = new FormData(); form.append('file', f.files[0]); if (o.fields) o.fields(el, form);
      $('.go', el).disabled = true;
      try {
        const res = await api(o.path, { method: 'POST', form });
        $('.out', el).innerHTML = resultBox(res);
        const dl = $('#dl-creds', el);
        if (dl) dl.onclick = () => { const a = document.createElement('a'); a.href = 'data:text/csv,' + encodeURIComponent('Employee ID,Temporary password\n' + res.credentials.map(c => c.emp_id + ',' + c.temp_password).join('\n')); a.download = 'new_logins.csv'; a.click(); };
        toast('Upload finished'); if (o.done) o.done(res);
      } finally { $('.go', el).disabled = false; }
    });
  }, 0);
  return html;
}

// ---------------------------------------------------------------- login / shell
async function start() {
  $('#logout').onclick = logout;
  if (token) {
    try { await boot(); return; }
    catch (e) {
      if (e.message !== 'staff only' && sessionStorage.getItem('tok')) return showLoadError(e);     // signed in, but something failed: say what
      sessionStorage.removeItem('tok');
    }
  }
  location.replace('/');            // not signed in: / is the sign-in page
}
function showLoadError(e) {
  console.error(e);
  document.body.innerHTML = `<div style="max-width:520px;margin:15vh auto;padding:0 16px;font-family:system-ui,sans-serif;text-align:center">
    <h3>The portal could not load</h3><p>You are signed in, but something went wrong: <b>${esc(e.message || e)}</b></p>
    <p>Reload the page with <b>Ctrl + F5</b>. If it happens again, send this message to the administrator.</p>
    <p><button id="le-retry">Try again</button> <button id="le-out">Sign out</button></p></div>`;
  document.getElementById('le-retry').onclick = () => location.reload();
  document.getElementById('le-out').onclick = logout;
}
function logout() { sessionStorage.removeItem('tok'); location.replace('/'); }
async function boot() {
  me = await api('/api/auth/me'); if (me.kind !== 'STAFF') throw new Error('staff only');
  meta = await api('/api/master/meta');
  $('#app').classList.remove('hidden');
  $('#who').textContent = `${me.name} · ${me.roles.filter(r => r !== 'FACULTY').join(', ') || 'Faculty'}`;
  // The sidebar. The Admin and everyone else have their own menu; an item is [page, name, who may see it], and a group opens in place.
  const admin = me.roles.includes('ADMIN');
  const studio = { href: '/newsletter/', label: 'Newsletter studio', ok: admin || me.roles.includes('HOD') };
  const students = ['students', 'View student data', () => !!me.student_list];
  const menu = admin ? [
    ['dash', 'Dashboard'], ['records', 'Reports'], ['review', 'Returned submissions'],
    { group: 'Administration', items: [['uploads', 'Bulk data upload'], ['faculty', 'Faculty & roles'], ['classes', 'View classes'], students, ['builder', 'Software customization'], studio] },
    ['mine', 'Contribution tracker'], ['account', 'Account'],
  ] : [
    ['dash', 'Dashboard'], ['entry', 'Data submission'], ['records', 'Reports'], ['review', 'My Submissions'],
    students, ['faculty', 'View faculty data', () => me.roles.includes('HOD')],
    studio, ['mine', 'Contribution tracker'], ['account', 'Account'],
  ];
  // with a temporary password there is only one thing to do
  const allowed = x => me.must_change ? x[0] === 'account' : x.href ? x.ok : !x[2] || x[2]();
  const shown = menu.map(x => x.group ? { group: x.group, items: x.items.filter(allowed) } : x).filter(x => x.group ? x.items.length : allowed(x));
  const tabs = shown.flatMap(x => x.group ? x.items : [x]).filter(x => !x.href);
  const item = x => x.href ? `<a class="tab" href="${x.href}">${esc(x.label)}</a>` : `<button type="button" class="tab" data-t="${x[0]}">${esc(x[1])}</button>`;
  $('#tabs').innerHTML = shown.map((x, n) => !x.group ? item(x) : `<button type="button" class="tab tab-group" data-group aria-expanded="false" aria-controls="tab-sub-${n}">${esc(x.group)}<span class="chev" aria-hidden="true"></span></button>
    <div class="tab-sub" id="tab-sub-${n}" hidden>${x.items.map(item).join('')}</div>`).join('');
  $('#tabs').onclick = e => {
    const g = e.target.closest('[data-group]'); if (g) return openGroup(g, g.getAttribute('aria-expanded') !== 'true');
    const b = e.target.closest('[data-t]'); if (b) show(b.dataset.t);
  };
  $('#nav-toggle').onclick = () => setNav(!navIsOpen(), true);
  $('#nav-close').onclick = $('#nav-shade').onclick = () => setNav(false, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && navIsOpen()) setNav(false, true); });
  if (window.refreshReviewBadge && !me.must_change) refreshReviewBadge();
  const deep = location.hash.match(/^#\/(faculty|student)\/([^/]+)$/);       // a copied link to someone's page opens it directly
  show(me.must_change ? 'account' : (location.hash === '#add' && tabs.some(t => t[0] === 'entry')) ? 'entry' : tabs[0][0]);
  if (deep && !me.must_change) go(openProfile)(deep[1], decodeURIComponent(deep[2]));
  if (!me.must_change) try { Tours.portal(me, token); }            // Help button; the welcome tour the first time this person opens the portal
  catch (e) { console.error('The guided tour could not start:', e); }      // help must never keep anyone out
}
// the menu is a sidebar that slides in from the left; "focus" moves the keyboard with it (not wanted when the guided tour opens it)
const navIsOpen = () => document.body.classList.contains('nav-open');
function setNav(open, focus) {
  document.body.classList.toggle('nav-open', open);
  $('#nav-toggle').setAttribute('aria-expanded', open);
  if (focus) (open ? $('#tabs .tab.active') || $('#tabs .tab') : $('#nav-toggle'))?.focus({ preventScroll: true });
}
function openGroup(button, open) {
  button.setAttribute('aria-expanded', open);
  document.getElementById(button.getAttribute('aria-controls')).hidden = !open;
}
function show(id) {
  current = id;
  setNav(false);
  if (location.hash) history.replaceState(null, '', location.pathname);
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.t === id));
  const inGroup = $(`.tab-sub .tab[data-t="${id}"]`)?.closest('.tab-sub');        // the group holding the page on screen is open
  if (inGroup) openGroup($(`[aria-controls="${inGroup.id}"]`), true);
  $('#banner').innerHTML = me.must_change ? '<div class="banner">Please set a new password (Account page) - you are still using a temporary one.</div>' : '';
  $('#view').onclick = null;
  $('#view').innerHTML = '<div class="empty">Loading…</div>';
  go(VIEWS[id])();
}

// ---------------------------------------------------------------- dashboard
// The six categories, each drawn with the picture it has on the IT Matrix logo.
const DASH_ICONS = {
  research: '<path d="M9 3h6M10 3v6L5 18.500a1.700 1.700 0 0 0 1.500 2.500h11a1.700 1.700 0 0 0 1.500-2.500L14 9V3M7.500 15h9"/>',
  faculty: '<circle cx="12" cy="7.500" r="4"/><path d="M4.500 21c0-4.500 3.400-7 7.500-7s7.500 2.500 7.500 7"/>',
  department: '<path d="M3 9l9-5.500 9 5.500zM6 12v6M10 12v6M14 12v6M18 12v6M3.500 21h17"/>',
  outreach: '<rect x="2.500" y="8" width="12" height="8" rx="4"/><rect x="9.500" y="8" width="12" height="8" rx="4"/>',
  student: '<path d="M2 9.500L12 5l10 4.500-10 4.500zM6.500 12v4.500c3 2.500 8 2.500 11 0V12M22 9.500V15"/>',
  placement: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M9 8V5.500h6V8M3 13.500h18"/>',
};
// a figure as it is shown: rupees in lakh / crore so that it stays short (the full amount appears on hover)
function dashValue(x) {
  if (x.value === null || x.value === undefined) return '–';
  if (x.kind === 'percent') return x.value + '%';
  if (x.kind === 'lpa') return x.value + ' LPA';
  if (x.kind === 'money') {
    const n = Number(x.value), short = (v, unit) => '₹' + Number(v.toFixed(v < 10 ? 2 : 1)) + ' ' + unit;
    return n >= 1e7 ? short(n / 1e7, 'Cr') : n >= 1e5 ? short(n / 1e5, 'L') : '₹' + n.toLocaleString('en-IN');
  }
  return Number(x.value).toLocaleString('en-IN');
}
const dashFull = x => x.kind === 'money' ? ` title="₹${esc(fmtMoney(x.value))}"` : '';
// ---- charts, drawn in plain HTML / SVG so nothing has to be downloaded
const CARD_COLOR = { research: '#12336b', faculty: '#2a9d8f', department: '#d99a00', outreach: '#d9603b', student: '#6a4c93', placement: '#3f8fd2' };
const PAL = ['#12336b', '#e0a100', '#2a9d8f', '#d9603b', '#6a4c93', '#3f8fd2', '#7aa563', '#b5651d'];
const NONE = '<div class="empty">No data yet.</div>';
const pctOf = (v, t) => t ? Math.round(1000 * v / t) / 10 : 0;
function topN(series, n) {                                         // the biggest n slices; the rest become "Others" so the picture stays readable
  const s = (series || []).filter(x => x.value > 0).sort((a, b) => b.value - a.value);
  return s.length <= n ? s : [...s.slice(0, n - 1), { label: 'Others', value: s.slice(n - 1).reduce((t, x) => t + x.value, 0) }];
}
function donut(series, center = 'total') {
  const data = topN(series, 7), total = data.reduce((t, s) => t + s.value, 0);
  if (!total) return NONE;
  const R = 52, C = 2 * Math.PI * R; let off = 0;
  const arcs = data.map((s, i) => { const len = C * s.value / total, d = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${PAL[i % PAL.length]}" stroke-width="22" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"><title>${esc(s.label)}: ${s.value}</title></circle>`; off += len; return d; }).join('');
  return `<div class="dn"><svg viewBox="0 0 140 140" role="img" aria-label="${esc(center)}"><circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--accent-soft)" stroke-width="22"/>${arcs}<text x="70" y="70" text-anchor="middle" class="dn-n">${total.toLocaleString('en-IN')}</text><text x="70" y="86" text-anchor="middle" class="dn-l">${esc(center)}</text></svg>
    <ul class="dn-key">${data.map((s, i) => `<li><i style="background:${PAL[i % PAL.length]}"></i><span title="${esc(s.label)}">${esc(s.label)}</span><b>${s.value.toLocaleString('en-IN')}</b><small>${pctOf(s.value, total)}%</small></li>`).join('')}</ul></div>`;
}
function columns(series, color = PAL[0]) {
  if (!series || !series.some(s => s.value)) return NONE;
  const max = Math.max(...series.map(s => s.value), 1);
  return `<div class="cols">${series.map(s => `<div class="col" title="${esc(s.label)}: ${s.value}"><b>${s.value}</b><span class="col-bar"><i style="height:${Math.max(3, Math.round(100 * s.value / max))}%;background:${color}"></i></span><small>${esc(s.label)}</small></div>`).join('')}</div>`;
}
function stacked(trend, names) {                                   // one column per academic year, a coloured part for each section
  const keys = Object.keys(names).filter(k => trend.some(t => t.values[k])), max = Math.max(...trend.map(t => keys.reduce((n, k) => n + (t.values[k] || 0), 0)), 1);
  if (!keys.length) return NONE;
  return `<div class="cols stack">${trend.map(t => { const sum = keys.reduce((n, k) => n + (t.values[k] || 0), 0);
    return `<div class="col" title="${esc(t.label)}: ${sum} entries"><b>${sum}</b><span class="col-bar"><span class="stk" style="height:${Math.max(3, Math.round(100 * sum / max))}%">${keys.map(k => t.values[k] ? `<i style="flex:${t.values[k]};background:${CARD_COLOR[names[k]]}" title="${esc(k)}: ${t.values[k]}"></i>` : '').join('')}</span></span><small>${esc(t.label)}</small></div>`; }).join('')}</div>
    <div class="legend">${keys.map(k => `<span><i style="background:${CARD_COLOR[names[k]]}"></i>${esc(k)}</span>`).join('')}</div>`;
}
const tile = (n, l, c = '') => `<div class="kpi ${c}"><b>${esc(n ?? '–')}</b><span>${esc(l)}</span></div>`;
const money = n => dashValue({ kind: 'money', value: n });

function dashCard(h, on, wholeDept) {
  return `<button type="button" class="hl ${on ? 'on' : ''}" data-h="${h.id}" aria-pressed="${on}" style="--c:${CARD_COLOR[h.id]}">
    <span class="hl-head"><span class="hl-icon"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">${DASH_ICONS[h.id]}</svg></span><span class="hl-title">${esc(h.title)}<small>${esc(h.unit)}${wholeDept ? ' · whole department' : ''}</small></span><b class="hl-total">${dashValue({ value: h.total })}</b></span>
    <span class="hl-stats">${h.stats.map(x => `<span class="hl-stat ${x.value ? '' : 'zero'}"${dashFull(x)}><b>${esc(dashValue(x))}</b><span>${esc(x.label)}</span></span>`).join('')}</span>
    <span class="hl-notes">${h.notes.map(x => `<span${dashFull(x)}><b>${esc(dashValue(x))}</b> ${esc(x.label)}</span>`).join('')}</span>
  </button>`;
}
const box = (title, body, wide) => `<div class="card dc ${wide ? 'wide' : ''}"><h4>${title}</h4>${body}</div>`;

// the department's overall picture: what it has done and what it can do, shown while no card is chosen
const sumOf = (a, id, re) => ((a.highlights.find(h => h.id === id) || {}).categories || []).filter(c => re.test(c.label)).reduce((n, c) => n + c.value, 0);
function hstack(rows, names) {                                     // a horizontal bar per row, in coloured parts
  const keys = Object.keys(names), tot = r => keys.reduce((n, k) => n + (r[k] || 0), 0), max = Math.max(...rows.map(tot), 1);
  if (!rows.some(r => tot(r))) return NONE;
  return `<div class="hst">${rows.map(r => `<div class="hst-row"><span class="lbl" title="${esc(r.label)}">${esc(r.label)}</span><span class="hst-bar" style="width:${Math.max(3, Math.round(100 * tot(r) / max))}%">${keys.map(k => r[k] ? `<i style="flex:${r[k]};background:${names[k]}" title="${esc(k)}: ${r[k]}"></i>` : '').join('')}</span><b>${tot(r)}</b></div>`).join('')}</div>
    <div class="legend">${keys.map(k => `<span><i style="background:${names[k]}"></i>${esc(k)}</span>`).join('')}</div>`;
}
function dashOverall(a) {
  const s = a.students, p = a.placements, d = a.department, o = a.overall;
  const lvl = box('Level', donut(s.by_level, 'entries'));
  const students = `<div class="cnt-grid">${s.by_category_kind.filter(r => r.achievements + r.participations).map(r => `<div class="cnt"><b>${r.achievements + r.participations}</b><span>${esc(r.label)}</span><small>${r.achievements} ${r.achievements === 1 ? 'achievement' : 'achievements'} · ${r.participations} ${r.participations === 1 ? 'participation' : 'participations'}</small></div>`).join('') || NONE}</div>`;
  if (!d) return `<div class="kpis">${tile(s.active_students, 'Active students')}${tile(s.students_with_achievements, 'Students with achievements')}${tile(s.participation_rate + '%', 'Participation rate')}${tile(p.placed, 'Placed')}</div>
    <h3 class="dash-sub">Students</h3>${students}<div class="dash-grid">${lvl}${box('Academic year', columns(s.by_year, CARD_COLOR.student))}${box('Package distribution (LPA)', columns(p.package_distribution, CARD_COLOR.placement))}${box('Recruiters', bars(p.by_company))}</div>`;
  const pubs = sumOf(a, 'research', /journal|conference|book/i), patents = sumOf(a, 'research', /patent/i);
  const events = sumOf(a, 'department', /^events/i) + sumOf(a, 'department', /faculty development|fdp|conference|long-term/i);
  const contests = sumOf(a, 'student', /hackathon|competition|innovation|symposium|paper presentation|project presentation/i);
  const awards = sumOf(a, 'department', /award|recognition/i) + sumOf(a, 'faculty', /award|hono/i) + (s.by_kind.find(k => /achieve/i.test(k.label)) || { value: 0 }).value;
  const research = a.highlights.find(h => h.id === 'research').categories.filter(c => c.value > 0);
  return `<div class="kpis kpis-5">${tile(pubs, 'Research publications', 'k-a')}${tile(patents, 'Patents and IPR', 'k-b')}${tile(money(d.funding_total_inr), 'Research funding won', 'k-e')}
      ${tile(events, 'Events and programmes organised', 'k-f')}${tile(o.mou_active, 'Industry MoUs running', 'k-c')}
      ${tile(contests, 'Student competition entries', 'k-d')}${tile(awards, 'Awards and achievements', 'k-e')}${tile(p.placement_percent + '%', 'Of opted-in students placed', 'k-d')}
      ${tile(sumOf(a, 'faculty', /lecture|keynote|resource person/i), 'Expert lectures and sessions by faculty', 'k-b')}${tile(sumOf(a, 'outreach', /visit|expert|alumni/i), 'Industry visits, talks and alumni sessions', 'k-f')}</div>
    <h3 class="dash-sub">Research</h3>
    <div class="cnt-grid">${research.map(c => `<div class="cnt"><b>${c.value}</b><span>${esc(c.label)}</span></div>`).join('') || NONE}</div>
    <div class="dash-grid two">${box('Quartile', donut(d.research_by_quartile, 'papers'))}${box('Indexing', donut(d.research_by_indexing, 'papers'))}</div>
    <h3 class="dash-sub">Students</h3>
    ${students}
    <div class="dash-grid two">${lvl}${box('Academic year', columns(s.by_year, CARD_COLOR.student))}</div>
    <h3 class="dash-sub">Placements</h3>
    <div class="dash-grid two">${box('Package distribution (LPA)', columns(p.package_distribution, CARD_COLOR.placement))}${box('Placed by year', columns(p.by_year, CARD_COLOR.placement))}</div>`;
}
// the statistics of the card that is chosen
function dashDetail(id, a) {
  const s = a.students, p = a.placements, d = a.department, h = a.highlights.find(x => x.id === id);
  const categories = () => bars(h.categories, '', true);
  const kp = (...x) => `<div class="kpis">${x.join('')}</div>`;
  const grid = (...x) => {                                          // two columns; a card left alone on the last row takes the whole row
    x = x.filter(h => !h.includes('No data yet.'));                  // a chart with nothing to draw is left out so no empty box remains
    let col = 0; x.forEach(h => { if (h.includes('card dc wide')) col = 0; else col = (col + 1) % 2; });
    if (col === 1) x[x.length - 1] = x[x.length - 1].replace('card dc ', 'card dc wide ');
    return `<div class="dash-grid two">${x.join('')}</div>`;
  };
  if (id === 'student') return kp(tile(s.active_students, 'Active students'), tile(s.students_with_achievements, 'Students with entries'), tile(s.participation_rate + '%', 'Participation rate'), tile(h.total, 'Entries')) +
    grid(box('By category', categories(), true), box('By level', donut(s.by_level, 'entries')), box('Achievement or participation', donut(s.by_kind, 'entries')),
      box('By academic year', columns(s.by_year, CARD_COLOR.student)),
      box('Top students', table([{ h: 'Roll no', html: r => profileLink('student', r.roll_no) }, { h: 'Name', k: 'name' }, { h: 'Class', k: 'class_code' }, { h: 'Count', k: 'achievements', num: 1 }], s.top_students)),
      box('Class-wise participation', table([{ h: 'Class', k: 'label' }, { h: 'Students', k: 'students', num: 1 }, { h: 'Achievers', k: 'achievers', num: 1 }, { h: 'Achievements', k: 'achievements', num: 1 }], s.per_class), true));
  if (id === 'placement') return kp(tile(p.opted_in, 'Opted in'), tile(p.opted_out, 'Opted out'), tile(p.unplaced_opted_in, 'Opted in, not placed'), tile(p.median_lpa ? p.median_lpa + ' LPA' : '–', 'Median package')) +
    grid(box('Package distribution (LPA)', columns(p.package_distribution, CARD_COLOR.placement)), box('Offer type', donut(p.by_offer_type, 'offers')), box('Top recruiters', bars(p.by_company)), box('Placed per year', columns(p.by_year, CARD_COLOR.placement)));
  if (id === 'research') return kp(tile(h.total, 'Entries'), tile(money(d.funding_total_inr), 'Funding')) + grid(box('By category', categories(), true), box('By indexing', donut(d.research_by_indexing, 'papers')), box('By quartile', donut(d.research_by_quartile, 'papers')));
  if (id === 'faculty') return kp(tile(h.total, 'Entries'), tile(`${d.faculty_participating} of ${d.faculty_active}`, 'Faculty with entries'), tile(pctOf(d.faculty_participating, d.faculty_active) + '%', 'Faculty participation'), tile(Math.round(d.faculty_hours).toLocaleString('en-IN'), 'Hours of programmes and roles')) +
    grid(box('By category', categories(), true), box('By level', donut(d.faculty_by_level, 'entries')), box('By type', donut(d.faculty_by_recognition, 'entries')), box('By academic year', columns(d.entries_by_year.FACULTY, CARD_COLOR.faculty)));
  if (id === 'department') return kp(tile(h.total, 'Entries'), tile(d.department_participants.toLocaleString('en-IN'), 'Participants reached')) + grid(box('By category', categories(), true),
    box('MoU status', table([{ h: 'Partner', k: 'partner' }, { h: 'Expiry', k: 'expiry' }, { h: 'Status', html: r => `<span class="pill ${r.status === 'Active' ? 'ok' : r.status === 'Expired' ? 'bad' : 'warn'}">${r.status}</span>` }], d.mou_status), true));
  return kp(tile(h.total, 'Entries'), tile(d.outreach_attendance.toLocaleString('en-IN'), 'Recorded attendance'), tile(d.outreach_partners, 'Partner organisations'), tile(d.mou_status.filter(m => m.status !== 'Expired').length, 'MoUs running')) +
    grid(box('By category', categories(), true), box('By activity format', donut(d.outreach_by_format, 'activities')), box('By partner type', donut(d.outreach_by_partner_type, 'activities')), box('By target audience', donut(d.outreach_by_audience, 'activities')),
      box('Attendance by academic year', columns(d.outreach_attendance_by_year, CARD_COLOR.outreach)), box('Top partners', bars(d.top_partners)));
}
async function viewDash() {
  const st = { ay: '', cls: '', prog: '', pick: '' };
  let a = null;
  // six cards in two rows of three; below them the department's overall statistics, or those of the card that is chosen (click it again to go back)
  const drawDetail = () => {
    const h = a.highlights.find(x => x.id === st.pick);
    $('#dash-detail').innerHTML = h ? `<div class="dash-h"><h2>${esc(h.title)} in detail</h2><button type="button" class="btn sm" id="dash-back">← Overall department statistics</button></div>${dashDetail(h.id, a)}` +
        (a.department && ['research', 'department'].includes(h.id) ? box('By academic year', columns(a.department.entries_by_year[h.id.toUpperCase()], CARD_COLOR[h.id])) : '')
      : `<div class="dash-h"><h2>${a.department ? 'Overall department achievements' : 'Your classes at a glance'}</h2><span class="hint">Click a card above for its own statistics.</span></div>${dashOverall(a)}`;
    $('#dash-cards').querySelectorAll('.hl').forEach(b => { b.classList.toggle('on', b.dataset.h === st.pick); b.setAttribute('aria-pressed', b.dataset.h === st.pick); });
    const back = $('#dash-back'); if (back) back.onclick = () => { st.pick = ''; drawDetail(); $('#dash-cards').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  };
  const draw = async () => {
    const qs = new URLSearchParams(); if (st.ay) qs.set('ay_id', st.ay); if (st.cls) qs.set('class_id', st.cls); if (st.prog) qs.set('programme', st.prog);
    a = await api('/api/master/analytics?' + qs);
    if (!$('#dash-out')) return;                                  // another page was opened while this was loading
    if (!a.highlights.some(h => h.id === st.pick)) st.pick = '';
    const narrowed = !!(st.cls || st.prog);
    $('#dash-out').innerHTML = `<div class="hl-grid" id="dash-cards">${a.highlights.map(h => dashCard(h, h.id === st.pick, narrowed && !['student', 'placement'].includes(h.id))).join('')}</div>
      <section class="dash-stats" id="dash-detail" aria-live="polite" tabindex="-1"></section>`;
    $('#dash-note').textContent = `Approved records, ${st.ay || 'all academic years'}. Click a card for its statistics; click it again to return.`;
    drawDetail();
    $('#dash-cards').onclick = e => {
      const b = e.target.closest('[data-h]'); if (!b) return;
      st.pick = st.pick === b.dataset.h ? '' : b.dataset.h; drawDetail();
      if (st.pick) $('#dash-detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  };
  $('#view').innerHTML = `<div class="filters dash-bar"><h2>Department at a glance</h2><span class="hint" id="dash-note"></span><span class="spacer"></span>
    <select class="compact" id="d-ay">${ayOpts('', 'All years')}</select>
    ${me.all_access ? '<select class="compact" id="d-prog"><option value="">UG + PG</option><option>UG</option><option>PG</option></select>' : '<input type="hidden" id="d-prog" value="">'}
    ${classFilter('d-cls', 'All Classes')}</div><div id="dash-out"></div>`;
  for (const [id, k] of [['d-ay', 'ay'], ['d-prog', 'prog'], ['d-cls', 'cls']]) $('#' + id).onchange = go(async e => { st[k] = e.target.value; await draw(); });
  await draw();
}

// ---------------------------------------------------------------- students
async function viewStudents() {
  const st = { class_id: '', status: 'Active', q: '', offset: 0 };
  const mine = listClasses(), own = me.student_list === 'own';
  const groups = new Set(mine.map(c => c.grp).filter(Boolean));
  const pickClass = own && mine.length === 1 ? `<input type="hidden" id="f-class" value="${mine[0].class_id}">`
    : `<select class="compact" id="f-class">${opts(mine, c => c.class_id, classLabel, '', own ? 'All my classes' : 'All Classes')}</select>`;
  $('#view').innerHTML = `<div class="card-head"><h2>Student data</h2><div>${isEditor() ? '<button class="btn primary" id="add-st">+ Add student</button>' : ''}</div></div>
    ${own ? `<p class="hint">Your class${mine.length > 1 ? 'es' : ''}: ${mine.map(c => esc(c.class_code)).join(', ')}</p>` : ''}
    <div class="filters">${groups.size > 1 ? '<select class="compact" id="f-grp"><option value="">Both groups (G1 + G2)</option><option value="G1">G1 only</option><option value="G2">G2 only</option></select>' : ''}${pickClass}
      <select class="compact" id="f-status"><option>Active</option><option>Graduated</option><option>Removed</option><option value="">Any status</option></select>
      <input class="input compact" id="f-q" placeholder="Search roll no / name"></div>
    <div class="card" id="st-list"></div>
    ${isEditor() ? uploadCard({ title: 'Upload students from Excel', hint: 'One row per student: Roll No and Full Name (only these are kept; academic details stay in the college main database). The students go into the class chosen below; a tutor\'s own class is used automatically. Existing roll numbers are updated.',
      template: ['/api/master/students/template', 'students_template.xlsx'], path: '/api/master/students/upload',
      extra: (() => { const mine = meta.classes.filter(c => c.can_edit); return `<select class="compact" id="up-class">${classOpts(mine.length === 1 ? mine[0].class_id : '', mine.length === 1 ? undefined : 'Choose the class for this sheet', true)}</select>`; })(),
      fields: (el, f) => { const v = $('#up-class', el).value; if (v) f.append('class_id', v); }, done: () => draw() }) : ''}`;
  const draw = async () => {
    const qs = new URLSearchParams({ limit: 100, offset: st.offset, status: st.status });
    for (const [k, id] of [['class_id', 'f-class'], ['grp', 'f-grp'], ['q', 'f-q']]) { const el = $('#' + id); if (el && el.value) qs.set(k, el.value); }
    const r = await api('/api/master/students?' + qs);
    const rows = r.rows;
    $('#st-list').innerHTML = `<p class="hint">${r.total} students${r.total > 100 ? ' (showing the first 100 - narrow the filters)' : ''}</p>` + table([
      { h: 'Roll no', html: s => `<a href="#" data-roll="${esc(s.roll_no)}">${esc(s.roll_no)}</a>` }, { h: 'Name', k: 'full_name' }, { h: 'Class', k: 'class_code' },
      { h: 'Sem', k: 'current_semester' }, { h: 'Status', k: 'status' },
      { h: '', html: s => mayEditClass(s.class_id) && s.status === 'Active' ? `<button class="btn sm" data-tr="${esc(s.roll_no)}">Move</button> <button class="btn sm danger" data-rm="${esc(s.roll_no)}">Remove</button>` : '' }], rows);
    $('#st-list').onclick = go(async e => {
      const t = e.target;
      if (t.dataset.roll) { e.preventDefault(); return openProfile('student', t.dataset.roll); }
      if (t.dataset.rm && confirm(`Remove ${t.dataset.rm} from the class? Their records are kept.`)) { await api(`/api/master/students/${t.dataset.rm}/remove`, { method: 'POST' }); toast('Removed'); await draw(); }
      if (t.dataset.tr) modal('Move ' + t.dataset.tr, `<div class="field"><label>New class</label><select id="mv-class">${classOpts('', undefined)}</select></div>`, async o => {
        await api(`/api/master/students/${t.dataset.tr}/transfer`, { method: 'POST', body: { class_id: $('#mv-class', o).value } }); toast('Moved'); await draw();
      }, 'Move');
    });
  };
  for (const id of ['f-class', 'f-status']) $('#' + id).onchange = go(draw);
  const grp = $('#f-grp');
  if (grp) grp.onchange = go(async () => {          // narrow the class drop-down to the chosen group, then reload the list
    const cls = $('#f-class');
    if (cls && cls.tagName === 'SELECT') cls.innerHTML = opts(mine.filter(c => !grp.value || c.grp === grp.value), c => c.class_id, classLabel, '', own ? 'All my classes' : 'All classes');
    await draw();
  });
  $('#f-q').oninput = go(draw);
  $('#f-status').value = 'Active';
  const add = $('#add-st');
  if (add) add.onclick = () => modal('Add student', `
    <div class="field"><label>Class</label><select id="a-class">${classOpts('', undefined, true)}</select></div>
    <div class="grid-2"><div class="field"><label>Roll no *</label><input class="input" id="a-roll"></div><div class="field"><label>Full name *</label><input class="input" id="a-name"></div></div>
    <p class="hint">Only the roll number and name are kept here. Marks, attendance and other academic details stay in the college main database.</p>`,
    async o => {
      await api('/api/master/students', { method: 'POST', body: { class_id: $('#a-class', o).value, roll_no: $('#a-roll', o).value, full_name: $('#a-name', o).value } });
      toast('Student added'); await draw();
    }, 'Add');
  await draw();
}
// ---------------------------------------------------------------- classes
async function viewClasses() {
  const classes = await api('/api/master/classes'); meta.classes = classes;
  const admin = me.roles.includes('ADMIN');
  $('#view').innerHTML = `<div class="card-head"><h2>View classes</h2>${admin ? '<button class="btn primary" id="add-class">+ Add class</button>' : ''}</div>
    <p class="hint">A class is known by its tutor and its semester. Two semesters make a year (UG has 8 semesters, PG has 4), so the year and the class code follow the semester the Admin sets: nobody is promoted, the students simply stay in their class as it moves up. Two classes can be in the same year at once. Only the Admin changes a class's tutor or adds a class.</p>` +
    (classes.map(c => `<div class="card" data-c="${c.class_id}"><div class="card-head"><div><h3>${esc(c.class_code)} · ${esc(c.ay_id)}</h3>
      <span class="muted">${c.student_count} active students</span></div>
      <div class="filters" style="margin:0">
        ${admin ? `<select class="compact tutor">${opts(meta.faculty, f => f.emp_id, f => f.emp_id + ' - ' + f.full_name, c.tutor_id, '(no tutor)')}</select><button class="btn sm save-tutor">Set tutor</button>` : ''}
      </div></div>
      ${c.can_edit ? `<div class="filters"><label>Semester</label><select class="compact sem">${Array.from({ length: c.max_semester }, (_, i) => i + 1).map(n => `<option ${n === c.current_semester ? 'selected' : ''}>${n}</option>`).join('')}</select>
        <label>Academic year</label><select class="compact ay">${ayOpts(c.ay_id)}</select><button class="btn sm save-term">Save</button><span class="spacer"></span>
        ${c.current_semester === c.max_semester ? '<button class="btn sm danger graduate">Mark class as graduated</button>' : ''}</div>` : ''}</div>`).join('') || '<div class="empty">No classes yet.</div>');
  const add = $('#add-class');
  if (add) add.onclick = () => modal('Add class', `
    <div class="grid-2"><div class="field"><label>Programme</label><select id="ac-prog"><option>UG</option><option>PG</option></select></div>
    <div class="field"><label>Group (UG)</label><select id="ac-grp"><option>G1</option><option>G2</option></select></div>
    <div class="field"><label>Current semester</label><input class="input" id="ac-sem" type="number" min="1" max="8" value="1"></div>
    <div class="field"><label>Tutor</label><select id="ac-tutor">${opts(meta.faculty, f => f.emp_id, f => f.emp_id + ' - ' + f.full_name, '', '(no tutor yet)')}</select></div></div>
    <p class="hint">UG classes have semesters 1-8, PG classes 1-4. The year and the class code are worked out from the semester.</p>`,
    async o => {
      await api('/api/master/classes', { method: 'POST', body: { programme: $('#ac-prog', o).value, grp: $('#ac-grp', o).value, semester: $('#ac-sem', o).value, tutor_id: $('#ac-tutor', o).value } });
      toast('Class added'); show('classes');
    }, 'Add');
  $('#view').onclick = go(async e => {
    const card = e.target.closest('[data-c]'); if (!card) return; const id = card.dataset.c, c = classes.find(x => x.class_id == id);
    if (e.target.classList.contains('save-term')) {
      const r = await api(`/api/master/classes/${id}/term`, { method: 'PUT', body: { semester: $('.sem', card).value, ay_id: $('.ay', card).value } });
      toast(`Saved: year ${r.year_no}, class code ${r.class_code}`); show('classes');
    }
    if (e.target.classList.contains('save-tutor')) { await api(`/api/master/classes/${id}/tutor`, { method: 'PUT', body: { emp_id: $('.tutor', card).value } }); toast('Tutor updated'); show('classes'); }
    if (e.target.classList.contains('graduate') && confirm(`Mark ${c.class_code} as graduated? Its ${c.student_count} active students become Graduated and the class closes (their records are kept).`)) {
      const r = await api(`/api/master/classes/${id}/graduate`, { method: 'POST' }); toast(`${r.graduated} students graduated`); show('classes');
    }
  });
}

// ---------------------------------------------------------------- uploads
async function viewUploads() {
  $('#view').innerHTML = `<div class="card-head"><h2>Bulk data upload</h2></div>
    <p class="hint">Download a template, fill it, then upload it. There is one for each of the six forms. Student and faculty lists are uploaded from the View student data and Faculty &amp; roles pages.</p>
    ${meta.forms.map(f => uploadCard({ title: f.title, hint: 'One sheet per category (the student form has one sheet with a category column), one row per entry. Each row names the faculty member by employee ID. <b>Rows are saved as approved at once</b>; a row already in the records is skipped. Photos and files cannot go in Excel: paste a link or leave them empty.',
      template: [`/api/master/bulk/${f.form_id}/template`, f.form_id + '_bulk_upload.xlsx'], path: `/api/master/bulk/${f.form_id}/upload` })).join('')}
    ${uploadCard({ title: 'Student Placement Diary', hint: 'One row per offer. <b>A student who is already in the database is replaced</b> by the rows in this file (for that academic year).',
      template: ['/api/master/placements/template', 'placements_template.xlsx'], path: '/api/master/placements/upload',
      extra: `<select class="compact" id="pl-ay">${ayOpts(meta.current_ay, 'Academic year if the sheet has none')}</select>`,
      fields: (el, f) => { const v = $('#pl-ay', el).value; if (v) f.append('ay_id', v); } })}
    <div class="card"><div class="card-head"><h3>Roll numbers that matched nobody</h3></div><div id="unmatched"></div></div>`;
  const u = await api('/api/master/submissions/unmatched');
  $('#unmatched').innerHTML = table([{ h: 'Submission', k: 'submission_id' }, { h: 'Entry as typed', k: 'raw_text' }, { h: 'Title', k: 'title' }], u);
}

// ---------------------------------------------------------------- placements
let redrawPlacements = () => { };
async function recordsPlacements(host) {                    // shown inside the Records tab
  let mode = 'offers';
  host.innerHTML = `<div class="card-head"><p class="hint" style="margin:0">Placement offers, and who opted in or out. Everyone can view and download; the class tutor and the Admin record and upload.</p><div class="filters" style="margin:0"><button class="btn sm" data-m="offers">Offers</button><button class="btn sm" data-m="profiles">Opt-in / opt-out</button>${isEditor() ? '<button class="btn sm primary" id="p-prefs" title="Record who opted in or out for the placement year">Record opt-in / opt-out</button><button class="btn sm" id="p-up" title="Upload placement data from an Excel sheet">⬆ Upload Excel</button>' : ''}<button class="btn sm" id="p-dl" title="Choose columns and download as CSV">⬇ Download</button></div></div>
    <div class="filters"><select class="compact" id="p-ay">${ayOpts('', 'All years')}</select>${classFilter('p-class', 'All Classes')}
      <span id="p-extra" class="filters" style="margin:0"></span></div><div class="card" id="p-out"></div>`;
  const placeQs = (v = null, extra = { limit: 200 }) => {
    const qs = new URLSearchParams(extra);
    for (const [k, id] of [['ay_id', 'p-ay'], ['class_id', 'p-class'], ['org_id', 'p-org'], ['offer_type', 'p-type'], ['opt_status', 'p-opt'], ['min_package', 'p-min'], ['max_package', 'p-max'], ['q', 'p-q']]) { const el = $('#' + id); if (el && el.value) qs.set(k, el.value); }
    if (v) { qs.delete('ay_id'); if (v.ay_id) qs.set('ay_id', v.ay_id); }
    return qs;
  };
  const draw = async () => {
    if (!$('#p-out')) return;                                   // another view was chosen while this was loading
    const qs = placeQs();
    if (mode === 'offers') {
      const r = await api('/api/master/placements/offers?' + qs);
      if (!$('#p-out') || mode !== 'offers') return;
      $('#p-out').innerHTML = `<p class="hint">${r.total} offers</p>` + table([{ h: 'Roll no', html: r => profileLink('student', r.roll_no) }, { h: 'Name', k: 'full_name' }, { h: 'Class', k: 'class_code' }, { h: 'Year', k: 'ay_id' }, { h: 'Company', k: 'company' }, { h: 'Type', k: 'offer_type' },
        { h: 'LPA', k: 'package_lpa', num: 1 }, { h: 'Stipend/mo', f: r => fmtMoney(r.stipend_per_month), num: 1 }, { h: 'Role', k: 'job_role' }, { h: 'Status', k: 'offer_status' }], r.rows);
    } else {
      const r = await api('/api/master/placements/profiles?' + qs);
      if (!$('#p-out') || mode !== 'profiles') return;
      $('#p-out').innerHTML = `<p class="hint">${r.total} students</p>` + table([{ h: 'Roll no', k: 'roll_no' }, { h: 'Name', k: 'full_name' }, { h: 'Class', k: 'class_code' }, { h: 'Year', k: 'ay_id' },
        { h: 'Preference', html: p => `<span class="pill ${p.opt_status === 'OPTED_IN' ? 'ok' : 'warn'}">${p.opt_status === 'OPTED_IN' ? 'Opted in' : 'Opted out'}</span>` }, { h: 'Reason', k: 'opt_out_reason' }, { h: 'Offers', k: 'offers', num: 1 }, { h: 'Best LPA', k: 'best_package_lpa', num: 1 }], r.rows);
    }
  };
  const extras = () => {
    $('#p-extra').innerHTML = mode === 'offers'
      ? `<select class="compact" id="p-org">${opts(meta.organizations, o => o.org_id, o => o.name, '', 'All companies')}</select><select class="compact" id="p-type"><option value="">All types</option><option>FTE</option><option>INTERN</option><option>FTE+INTERN</option><option>INTERN_CONVERTED_FTE</option></select>
         <input class="input compact" id="p-min" type="number" placeholder="Min LPA" style="width:90px"><input class="input compact" id="p-max" type="number" placeholder="Max LPA" style="width:90px"><input class="input compact" id="p-q" placeholder="Search">`
      : `<select class="compact" id="p-opt"><option value="">Opted in + out</option><option value="OPTED_IN">Opted in</option><option value="OPTED_OUT">Opted out</option></select>`;
    $('#p-extra').querySelectorAll('select,input').forEach(el => el.onchange = el.oninput = go(draw));
  };
  host.onclick = go(async e => { if (e.target.dataset.m) { mode = e.target.dataset.m; extras(); await draw(); } });
  redrawPlacements = () => draw().catch(e => toast(e.message, true));
  for (const id of ['p-ay', 'p-class']) $('#' + id).onchange = go(draw);
  $('#p-dl').onclick = go(() => openDownload(mode, {
    title: mode === 'offers' ? 'Download placement offers' : 'Download opt-in / opt-out', file: 'placements_' + mode, listUrl: '/api/master/placements/' + mode, filters: placeQs,
    dates: { mode: 'ay', ay: $('#p-ay').value, hint: 'The filters set on the page (class, company, package …) also apply.' } }));
  const upBtn = $('#p-up'); if (upBtn) upBtn.onclick = () => openPlacementUpload(() => redrawPlacements());
  const prefsBtn = $('#p-prefs'); if (prefsBtn) prefsBtn.onclick = go(() => openPreferences(classFilterValue()));
  extras(); await draw();
}
const classFilterValue = () => { const el = $('#p-class'); return el && el.value ? +el.value : (meta.classes.find(c => c.can_edit) || {}).class_id; };
// Bulk upload from the Placements tab: the Admin for anyone, a class tutor for the students of their own class (the server checks every row).
function openPlacementUpload(done) {
  const mine = meta.classes.filter(c => c.can_edit).map(c => c.class_code).join(', ');
  const who = me.roles.includes('ADMIN') ? 'Rows for any student are accepted.' : `Only students of your class (<b>${esc(mine)}</b>) are accepted; rows for anyone else are refused.`;
  modal('Upload placement data', uploadCard({ title: 'Placement data', hint: `One row per offer. ${who} <b>A student's earlier placement records for that year are replaced</b> by their rows in this file, and are saved at once.`,
    template: ['/api/master/placements/template', 'placements_template.xlsx'], path: '/api/master/placements/upload',
    extra: `<select class="compact" id="pl-ay">${ayOpts(meta.current_ay, 'Academic year if the sheet has none')}</select>`,
    fields: (el, f) => { const v = $('#pl-ay', el).value; if (v) f.append('ay_id', v); }, done }), null, '', true);
}
// The class tutor records, for the placement year, who opted in or out (and why): the student never answers this.
async function openPreferences(classId) {
  const n = new Date(), y = n.getMonth() >= 5 ? n.getFullYear() : n.getFullYear() - 1, cur = `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
  let data = await api(`/api/entry/placement-preferences?ay_id=${cur}${classId ? '&class_id=' + classId : ''}`);
  const rows = d => d.students.map(s => `<tr data-r="${esc(s.roll_no)}"><td>${esc(s.roll_no)}</td><td>${esc(s.full_name)}${s.offers ? ` <span class="pill ok">${s.offers} offer${s.offers === 1 ? '' : 's'}</span>` : ''}</td>
    <td><select class="compact pf-s"><option value="">Not recorded</option><option ${s.opt_status === 'OPTED_IN' ? 'selected' : ''}>Opted In</option><option ${s.opt_status === 'OPTED_OUT' ? 'selected' : ''}>Opted Out</option></select></td>
    <td><select class="compact pf-r" ${s.opt_status === 'OPTED_OUT' ? '' : 'disabled'}><option value=""></option>${d.reasons.map(r => `<option ${r === s.opt_out_reason ? 'selected' : ''}>${esc(r)}</option>`).join('')}</select></td></tr>`).join('');
  const o = modal(`Placement preference · ${data.class_code}`, `<div class="filters"><label class="muted">Placement year <select class="compact" id="pf-ay">${opts([cur, `${y - 1}-${String(y % 100).padStart(2, '0')}`, `${y + 1}-${String((y + 2) % 100).padStart(2, '0')}`], a => a, a => a, cur)}</select></label>
      <button class="btn sm" id="pf-allin">Mark everyone not yet recorded as Opted In</button></div>
    <div class="scroll"><table class="table"><thead><tr><th>Roll no</th><th>Name</th><th>Preference</th><th>Reason, if opted out</th></tr></thead><tbody id="pf-body">${rows(data)}</tbody></table></div>
    <p class="hint">Students with offers are opted in automatically. Whatever you record here is saved at once.</p>`,
    async dlg => {
      const out = [...dlg.querySelectorAll('#pf-body tr')].map(tr => ({ roll_no: tr.dataset.r, opt_status: $('.pf-s', tr).value, opt_out_reason: $('.pf-r', tr).value }));
      const r = await api('/api/entry/placement-preferences', { method: 'PUT', body: { ay_id: $('#pf-ay', dlg).value, rows: out } }); toast(`Saved for ${r.saved} student${r.saved === 1 ? '' : 's'}`);
      redrawPlacements();
    }, 'Save', true);
  const wire = () => o.querySelectorAll('.pf-s').forEach(s => s.onchange = () => { const r = $('.pf-r', s.closest('tr')); r.disabled = s.value !== 'Opted Out'; if (r.disabled) r.value = ''; });
  wire();
  $('#pf-ay', o).onchange = go(async e => { data = await api(`/api/entry/placement-preferences?ay_id=${e.target.value}&class_id=${data.class_id}`); $('#pf-body', o).innerHTML = rows(data); wire(); });
  $('#pf-allin', o).onclick = () => { o.querySelectorAll('.pf-s').forEach(s => { if (!s.value) s.value = 'Opted In'; }); };
}

// ---------------------------------------------------------------- Records, all forms together: one searchable table of every approved entry
async function recordsAll(host) {
  const catOpts = [...new Set(Object.values(meta.categories).flat())];
  host.innerHTML = `<div class="card-head"><p class="hint" style="margin:0">Every approved entry, from all the forms. Click a row to open it. For a form's own filters, totals and every column, pick it in the bar above.</p><button class="btn sm" id="s-dl" title="Choose columns and download as CSV">⬇ Download</button></div>
    <div class="filters"><select class="compact" id="s-type"><option value="">All forms</option>${meta.forms.map(f => `<option value="${esc(f.form_type)}">${esc(f.title)}</option>`).join('')}</select>
      <select class="compact" id="s-ay">${ayOpts('', 'All years')}</select><select class="compact" id="s-cat">${opts(catOpts, x => x, x => x, '', 'All categories')}</select>
      ${classFilter('s-class', 'All Classes')}
      <select class="compact" id="s-level"><option value="">Any level</option>${(meta.levels || []).map(l => `<option>${esc(l)}</option>`).join('')}</select>
      <input class="input compact" id="s-roll" placeholder="Roll no" style="width:110px"><input class="input compact" type="date" id="s-from"><input class="input compact" type="date" id="s-to">
      <input class="input compact" id="s-q" placeholder="Title contains"></div><div class="card" id="s-out"></div>`;
  let rows = [];
  // the page's filters as a query; v (from the download pop-up) takes over the year and dates
  const subsQs = (v = null, extra = { limit: 200 }) => {
    const qs = new URLSearchParams(extra);
    for (const [k, id] of [['form_type', 's-type'], ['ay_id', 's-ay'], ['category', 's-cat'], ['class_id', 's-class'], ['level', 's-level'], ['roll_no', 's-roll'], ['date_from', 's-from'], ['date_to', 's-to'], ['q', 's-q']]) if ($('#' + id).value) qs.set(k, $('#' + id).value);
    if (v) for (const k of ['ay_id', 'date_from', 'date_to']) { qs.delete(k); if (v[k]) qs.set(k, v[k]); }
    return qs;
  };
  const draw = async () => {
    const qs = subsQs();
    const r = await api('/api/master/submissions?' + qs); rows = r.rows;
    if (!$('#s-out')) return;                                   // another view was chosen while this was loading
    $('#s-out').innerHTML = `<p class="hint">${r.total} record${r.total === 1 ? '' : 's'}</p>` + table([{ h: 'Date', k: 'event_date' }, { h: 'Form', k: 'form' }, { h: 'Category', k: 'category' }, { h: 'Title', k: 'title' }, { h: 'Entered by', f: x => x.submitter || x.submitter_email || '' }], rows, { click: 1 });
    $('#s-out').onclick = go(async e => { const tr = e.target.closest('tr.click'); if (tr) submissionDetail(rows[tr.dataset.i].submission_id); });
  };
  host.querySelectorAll('.filters select, .filters input').forEach(el => el.onchange = el.oninput = go(draw));
  $('#s-type').onchange = $('#s-type').oninput = go(() => {
    const f = meta.forms.find(x => x.form_type === $('#s-type').value);
    $('#s-cat').innerHTML = opts(f ? meta.categories[f.form_id] : catOpts, x => x, x => x, '', 'All categories'); return draw();
  });
  $('#s-dl').onclick = go(() => openDownload('submissions', {
    title: 'Download records', file: 'records', listUrl: '/api/master/submissions', filters: subsQs,
    dates: { mode: 'full', ay: $('#s-ay').value, from: $('#s-from').value, to: $('#s-to').value, hint: 'The filters set on the page (form, category, class, level …) also apply.' } }));
  await draw();
}
async function submissionDetail(id) {
  const d = await api('/api/master/submissions/' + id), h = d.header;
  const list = pairs => '<dl class="kv">' + pairs.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>';
  const head = list([['Form', h.form], ['Category', h.category], ['Date', h.event_date], ['Academic year', h.ay_id], ['Entered by', h.submitted_by], ['Entered on', h.submitted_at]]);
  const notes = d.notes.map(([k, v]) => `<h5 style="margin:10px 0 2px">${esc(k)}</h5><p style="margin:0;white-space:pre-line">${esc(v)}</p>`).join('');
  const links = d.links.map(l => `<a class="chip-link" href="${esc(fileHref(l.url))}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join('');
  modal(h.title, head + (d.facts.length || notes ? '<h4 style="margin-top:14px">What was entered</h4>' + list(d.facts) + notes : '') +
    (links ? `<h4 style="margin-top:14px">Documents, photos and links</h4><div class="links">${links}</div>` : '') +
    (d.participants.length ? '<h4 style="margin-top:14px">Students</h4>' + table([{ h: 'Roll no', f: p => p.roll_no || '⚠ ' + p.raw_text }, { h: 'Name', k: 'name' }, { h: 'Role', k: 'role' }, { h: 'Class then', k: 'class_code' }, { h: 'Lead', f: p => p.is_lead ? 'Yes' : '' }], d.participants) : '') +
    (d.contributors.length ? '<h4 style="margin-top:14px">Authors</h4>' + table([{ h: '#', f: c => c.author_order || 'Entered by' }, { h: 'Type', k: 'person_type' }, { h: 'Name', k: 'name' }, { h: 'ID', f: c => c.emp_id || c.roll_no || '' }, { h: 'Affiliation', k: 'affiliation' }], d.contributors) : '') +
    (d.faculty.length ? '<h4 style="margin-top:14px">Faculty involved</h4>' + table([{ h: 'ID', k: 'emp_id' }, { h: 'Name', k: 'full_name' }, { h: 'Role', k: 'role' }], d.faculty) : '') +
    (d.event_students.length ? '<h4 style="margin-top:14px">Student participants</h4>' + table([{ h: 'Roll no', k: 'roll_no' }, { h: 'Name', k: 'full_name' }], d.event_students) : ''), null, '', true);
}

// ---------------------------------------------------------------- faculty (Admin)
// The same rule as the server's (in_faculty_order): by name from A to Z, not counting Dr., Mr., Prof. ...
const facultyNameKey = f => String(f.full_name || '').trim().replace(/^(?:(?:dr|mr|mrs|ms|miss|prof|er)(?:\.\s*|\s+))+/i, '').toLowerCase();
const byFacultyName = (a, b) => { const x = facultyNameKey(a), y = facultyNameKey(b); return x < y ? -1 : x > y ? 1 : a.emp_id < b.emp_id ? -1 : 1; };
// The Admin arranges the list (drag a row, use the arrows, or type a position). What is saved is the order every login sees.
function facultyOrderDialog(list, saved) {
  let rows = [...list], custom = list.some(f => f.custom_order);
  const dlg = modal('Change faculty order', `<p class="hint" style="margin-top:0">Drag a name, use the arrows, or type its new position. <b>Everyone</b> sees this order in the faculty list, tutor and faculty drop-downs and name suggestions. People added later go to the end.</p>
    <div class="fo-bar"><button type="button" class="btn sm" id="fo-az">Sort A to Z</button><span class="muted" id="fo-mode"></span></div><ol class="fo-list" id="fo-list"></ol>`,
    async () => {
      await api('/api/master/faculty-order', { method: 'PUT', body: { order: custom ? rows.map(f => f.emp_id) : [] } });
      toast(custom ? 'Faculty order saved' : 'Faculty are listed A to Z'); await saved();
    }, 'Save order');
  const ul = $('#fo-list', dlg);
  const draw = focus => {
    $('#fo-mode', dlg).textContent = custom ? 'Your own order' : 'A to Z (the default). People added later take their place by name.';
    ul.innerHTML = rows.map((f, i) => `<li class="fo-row" draggable="true" data-id="${esc(f.emp_id)}"><span class="fo-grip" aria-hidden="true">⠿</span>
      <input type="number" class="input fo-pos" min="1" max="${rows.length}" value="${i + 1}" aria-label="Position of ${esc(f.full_name)}">
      <span class="fo-who"><b>${esc(f.full_name)}</b><small>${esc([f.emp_id, f.designation, f.status && f.status !== 'Active' ? f.status : ''].filter(Boolean).join(' · '))}</small></span>
      <button type="button" class="btn sm" data-mv="-1" aria-label="Move ${esc(f.full_name)} up" ${i === 0 ? 'disabled' : ''}>↑</button><button type="button" class="btn sm" data-mv="1" aria-label="Move ${esc(f.full_name)} down" ${i === rows.length - 1 ? 'disabled' : ''}>↓</button></li>`).join('');
    if (focus) { const li = [...ul.children].find(x => x.dataset.id === focus.id); const el = li && ($(focus.sel, li)?.disabled ? $('.fo-pos', li) : $(focus.sel, li)); el?.focus(); li?.scrollIntoView({ block: 'nearest' }); }
  };
  const move = (id, to, sel) => {
    const from = rows.findIndex(f => f.emp_id === id); to = Math.max(0, Math.min(rows.length - 1, to));
    if (from !== to) { rows.splice(to, 0, ...rows.splice(from, 1)); custom = true; }
    draw({ id, sel });
  };
  ul.onclick = e => {
    const b = e.target.closest('[data-mv]'); if (!b) return;
    const id = b.closest('li').dataset.id;
    move(id, rows.findIndex(f => f.emp_id === id) + Number(b.dataset.mv), `[data-mv="${b.dataset.mv}"]`);
  };
  ul.onchange = e => { const n = parseInt(e.target.value, 10), id = e.target.closest('li').dataset.id; if (n) move(id, n - 1, '.fo-pos'); else draw(); };
  ul.onkeydown = e => { if (e.key === 'Enter' && e.target.matches('.fo-pos')) { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); } };
  let dragged = null;
  ul.ondragstart = e => { dragged = e.target.closest('li'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragged.dataset.id); setTimeout(() => dragged?.classList.add('drag')); };
  ul.ondragover = e => {
    if (!dragged) return; e.preventDefault();
    const over = e.target.closest('li'); if (!over || over === dragged) return;
    const r = over.getBoundingClientRect();
    ul.insertBefore(dragged, e.clientY < r.top + r.height / 2 ? over : over.nextSibling);
  };
  ul.ondrop = e => e.preventDefault();
  ul.ondragend = () => {                        // read the new order from what is on screen
    const ids = [...ul.children].map(li => li.dataset.id);
    if (ids.some((id, i) => rows[i].emp_id !== id)) { rows = ids.map(id => rows.find(f => f.emp_id === id)); custom = true; }
    dragged = null; draw();
  };
  $('#fo-az', dlg).onclick = () => { rows.sort(byFacultyName); custom = false; draw(); };
  draw();
}
async function viewFaculty() {
  const list = await api('/api/master/faculty');
  const admin = me.roles.includes('ADMIN');
  const rolesText = f => [...f.roles.map(r => r.role + (r.programme ? ' ' + r.programme + (r.grp ? '-' + r.grp : '') : '')), ...f.tutor_of.map(c => 'Tutor ' + c)].join(', ');
  const desigs = [...new Set(list.map(f => f.designation).filter(Boolean))].sort();
  const count = (f, k) => (f.counts || {})[k] || 0;
  const hasRole = (f, r) => r === 'TUTOR' ? f.tutor_of.length > 0 : f.roles.some(x => x.role === r);
  $('#view').innerHTML = `<div class="card-head"><h2>${admin ? 'Faculty & roles' : 'Faculty data'}</h2>${admin ? '<div><button class="btn" id="fac-order">⇅ Change order</button> <button class="btn primary" id="add-fac">+ Add faculty</button></div>' : ''}</div>
    <div class="filters">
      <input class="input compact" id="ff-q" placeholder="Search name, ID or email" style="min-width:220px">
      <select class="compact" id="ff-desig">${opts(desigs, d => d, d => d, '', 'Any designation')}</select>
      <select class="compact" id="ff-status"><option value="">Any status</option><option>Active</option><option>OnLeave</option><option>Relieved</option></select>
      <select class="compact" id="ff-role"><option value="">Any role</option><option value="ADMIN">Admin</option><option value="HOD">Head of Department</option><option value="PC">Programme Coordinator</option><option value="TUTOR">Class tutor</option><option value="NONE">No special role</option></select>
      <select class="compact" id="ff-has"><option value="">Any activity</option><option value="research">Has research / innovation</option><option value="achievements">Has professional achievements</option><option value="events">Has organised events</option><option value="outreach">Has industry / outreach</option><option value="mentored">Has mentored students</option><option value="none">Nothing entered yet</option></select>
      <button class="btn sm" id="ff-clear">Clear filters</button></div>
    <div class="card" id="fac-list"></div>
    ${!admin ? '' : uploadCard({ title: 'Upload faculty from Excel', hint: 'Existing employee IDs are updated; new ones get a temporary password (shown once below).',
      template: ['/api/master/faculty-template', 'faculty_template.xlsx'], path: '/api/master/faculty/upload', done: () => setTimeout(() => meta && go(async () => { meta = await api('/api/master/meta'); })(), 0) })}`;
  const drawFac = () => {
    const v = id => $('#' + id).value, q = v('ff-q').trim().toLowerCase();
    const rows = list.filter(f => (!q || [f.emp_id, f.full_name, f.email].some(x => (x || '').toLowerCase().includes(q))) && (!v('ff-desig') || f.designation === v('ff-desig')) &&
      (!v('ff-status') || f.status === v('ff-status')) &&
      (!v('ff-role') || (v('ff-role') === 'NONE' ? !f.roles.length && !f.tutor_of.length : hasRole(f, v('ff-role')))) &&
      (!v('ff-has') || (v('ff-has') === 'none' ? !['research', 'achievements', 'events', 'outreach', 'mentored'].some(k => count(f, k)) : count(f, v('ff-has')) > 0)));
    $('#fac-list').innerHTML = `<p class="hint">Showing ${rows.length} of ${list.length} faculty</p>` + table([
      { h: 'ID', k: 'emp_id' }, { h: 'Name', html: f => profileLink('faculty', f.emp_id, f.full_name) }, { h: 'Designation', k: 'designation' }, { h: 'Roles', f: rolesText },
      { h: 'Research', f: f => count(f, 'research'), num: 1 }, { h: 'Achievements', f: f => count(f, 'achievements'), num: 1 }, { h: 'Events', f: f => count(f, 'events'), num: 1 },
      { h: 'Outreach', f: f => count(f, 'outreach'), num: 1 }, { h: 'Mentored', f: f => count(f, 'mentored'), num: 1 }, { h: 'Status', k: 'status' },
      { h: '', html: f => `<button class="btn sm" data-profile="faculty:${esc(f.emp_id)}">Activities</button>` + (!admin ? '' : ` <button class="btn sm" data-roles="${esc(f.emp_id)}">Roles</button> <button class="btn sm" data-edit="${esc(f.emp_id)}">Edit</button> <button class="btn sm" data-pw="${esc(f.emp_id)}">Reset password</button> ${f.status !== 'Relieved' ? `<button class="btn sm danger" data-rel="${esc(f.emp_id)}">Relieve</button>` : ''}`) }], rows);
  };
  for (const id of ['ff-desig', 'ff-status', 'ff-role', 'ff-has']) $('#' + id).onchange = drawFac;
  $('#ff-q').oninput = drawFac;
  $('#ff-clear').onclick = () => { for (const id of ['ff-q', 'ff-desig', 'ff-status', 'ff-role', 'ff-has']) $('#' + id).value = ''; drawFac(); };
  drawFac();
  if (admin) $('#fac-order').onclick = () => facultyOrderDialog(list, async () => { meta = await api('/api/master/meta'); show('faculty'); });
  const facForm = (f = {}) => `<div class="grid-2">${[['emp_id', 'Employee ID'], ['full_name', 'Full name'], ['email', 'Email'], ['phone', 'Phone'], ['designation', 'Designation'], ['qualification', 'Qualification']]
    .map(([k, l]) => `<div class="field"><label>${l}</label><input class="input" data-k="${k}" value="${esc(f[k] || '')}" ${k === 'emp_id' && f.emp_id ? 'disabled' : ''}></div>`).join('')}</div>`;
  const collect = o => Object.fromEntries([...o.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i.value]));
  if (admin) $('#add-fac').onclick = () => modal('Add faculty', facForm(), async o => {
    const r = await api('/api/master/faculty', { method: 'POST', body: collect(o) });
    alert(`Login created.\nID: ${r.emp_id}\nTemporary password: ${r.temp_password}\n\nShare it privately; they must change it at first sign-in.`); show('faculty');
  }, 'Add');
  $('#view').onclick = go(async e => {
    const t = e.target, f = list.find(x => x.emp_id === (t.dataset.roles || t.dataset.edit || t.dataset.pw || t.dataset.rel));
    if (t.dataset.edit) modal('Edit ' + f.full_name, facForm(f), async o => { await api('/api/master/faculty/' + f.emp_id, { method: 'PUT', body: collect(o) }); toast('Saved'); show('faculty'); });
    if (t.dataset.pw && confirm('Reset the password for ' + f.full_name + '?')) { const r = await api(`/api/master/faculty/${f.emp_id}/reset-password`, { method: 'POST' }); alert('Temporary password: ' + r.temp_password); }
    if (t.dataset.rel && confirm('Relieve ' + f.full_name + '? Their records stay; they can no longer sign in.')) { await api('/api/master/faculty/' + f.emp_id, { method: 'PUT', body: { status: 'Relieved' } }); toast('Relieved'); show('faculty'); }
    if (t.dataset.roles) {
      const has = (role, p, g) => f.roles.some(r => r.role === role && (r.programme || '') === (p || '') && (r.grp || '') === (g || ''));
      modal('Roles for ' + f.full_name, `<p class="hint">Tutor is set on the View classes page.</p>${[['ADMIN', '', ''], ['HOD', '', ''], ['PC', 'UG', 'G1'], ['PC', 'UG', 'G2'], ['PC', 'PG', '']]
        .map(([r, p, g]) => `<label style="display:block;margin:6px 0"><input type="checkbox" data-r="${r}" data-p="${p}" data-g="${g}" ${has(r, p, g) ? 'checked' : ''}> ${r === 'PC' ? 'Programme Coordinator – ' + p + (g ? ' ' + g : '') : r === 'HOD' ? 'Head of Department' : 'Admin'}</label>`).join('')}`,
        async o => { await api(`/api/master/faculty/${f.emp_id}/roles`, { method: 'PUT', body: { roles: [...o.querySelectorAll('input:checked')].map(i => ({ role: i.dataset.r, programme: i.dataset.p, grp: i.dataset.g })) } }); toast('Roles saved'); show('faculty'); });
    }
  });
}

// ---------------------------------------------------------------- Records: every approved entry, all together or one kind of work at a time
async function viewRecords() {
  const sel = { group: 'ALL', category: '' };         // what is being looked at
  const fv = { ay_id: '', date_from: '', date_to: '', q: '', has_media: false, class_id: '' };   // filters on the work
  let tv = {}, cat = null, items = [], total = 0, labels = {};
  const loadCatalog = async () => {
    cat = await api('/api/master/works/catalog' + (fv.ay_id ? '?ay_id=' + encodeURIComponent(fv.ay_id) : ''));
    labels = Object.fromEntries(cat.groups.flatMap(g => g.types.map(t => [t.category, t.label])));
  };
  const group = () => cat.groups.find(g => g.id === sel.group);
  // One drop-down per group of work, in a bar under the main navigation. The group in use is highlighted; the others show their name.
  const drawBar = () => {
    $('#wk-bar').innerHTML = `<button type="button" class="wk-sel wk-all ${sel.group === 'ALL' ? 'on' : ''}" id="wk-all">All forms (${cat.total})</button>` + cat.groups.map(g => `<select class="wk-sel ${sel.group === g.id ? 'on' : ''}" data-g="${g.id}" title="${esc(g.title)}">
        <option value="" ${sel.group === g.id ? 'hidden' : ''}>${esc(g.title)} (${g.count})</option>
        <option value="${g.id}|" ${sel.group === g.id && !sel.category ? 'selected' : ''}>All ${esc(g.title.toLowerCase())} (${g.count})</option>
        ${g.types.map(t => `<option value="${g.id}|${esc(t.category)}" ${sel.group === g.id && sel.category === t.category ? 'selected' : ''}>${esc(t.label)} (${t.count})</option>`).join('')}</select>`).join('') +
      `<button type="button" class="wk-sel wk-all ${sel.group === 'PLACEMENT' ? 'on' : ''}" id="wk-pl">Placements</button>`;
    if ($('#wk-hint')) $('#wk-hint').textContent = `${cat.total} entr${cat.total === 1 ? 'y' : 'ies'} in the department${fv.ay_id ? ' in ' + fv.ay_id : ''}. Every filter describes the work itself, not a person.`;
  };
  const drawFilters = () => {
    const g = group();
    $('#wk-filters').innerHTML = `<select class="compact" id="w-ay">${ayOpts(fv.ay_id, 'All academic years')}</select>
      <label class="muted">from <input class="input compact" type="date" id="w-from" value="${esc(fv.date_from)}"></label><label class="muted">to <input class="input compact" type="date" id="w-to" value="${esc(fv.date_to)}"></label>
      <input class="input compact" id="w-q" placeholder="${{ RESEARCH: 'Title or venue / publisher', FACULTY: 'Title or awarding body', DEPARTMENT: 'Title or partner', OUTREACH: 'Title or partner organisation', STUDENT: 'Title or organiser' }[g.id]}" value="${esc(fv.q)}" style="min-width:200px">
      ${g.filters.map(f => f.type === 'select'
        ? `<select class="compact wf" data-p="${f.param}"><option value="">Any ${esc(f.label.toLowerCase())}</option>${f.options.map(o => `<option value="${esc(o.value)}" ${tv[f.param] === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
        : `<input class="input compact wf" type="number" min="0" data-p="${f.param}" placeholder="${esc(f.label)}" value="${esc(tv[f.param] || '')}" style="width:${Math.max(120, f.label.length * 7.5)}px">`).join('')}
      ${g.id === 'STUDENT' ? `<select class="compact" id="w-class"><option value="">Any class</option>${meta.classes.map(c => `<option value="${c.class_id}" ${String(fv.class_id) === String(c.class_id) ? 'selected' : ''}>${esc(classLabel(c))}</option>`).join('')}</select>` : ''}
      <label><input type="checkbox" id="w-media" ${fv.has_media ? 'checked' : ''}> Has photo</label>
      <button class="btn sm" id="w-clear">Clear filters</button>`;
    let timer;
    const reload = () => go(load)(true);
    $('#w-ay').onchange = go(async e => { fv.ay_id = e.target.value; await loadCatalog(); drawBar(); await load(true); });
    $('#w-from').onchange = e => { fv.date_from = e.target.value; reload(); };
    $('#w-to').onchange = e => { fv.date_to = e.target.value; reload(); };
    $('#w-q').oninput = e => { fv.q = e.target.value; clearTimeout(timer); timer = setTimeout(reload, 300); };
    document.querySelectorAll('.wf').forEach(el => el.onchange = el.oninput = e => { tv[el.dataset.p] = e.target.value; clearTimeout(timer); timer = setTimeout(reload, 300); });
    const cls = $('#w-class'); if (cls) cls.onchange = e => { fv.class_id = e.target.value; reload(); };
    $('#w-media').onchange = e => { fv.has_media = e.target.checked; reload(); };
    $('#w-clear').onclick = go(async () => { Object.assign(fv, { ay_id: '', date_from: '', date_to: '', q: '', has_media: false, class_id: '' }); tv = {}; await loadCatalog(); drawBar(); drawFilters(); await load(true); });
  };
  const query = (limit, offset) => {
    const qs = new URLSearchParams({ group: sel.group, category: sel.category, limit, offset });
    for (const [k, v] of Object.entries({ ...fv, ...tv })) if (v) qs.set(k, v === true ? 'true' : v);
    return qs;
  };
  const load = async (reset) => {
    const r = await api('/api/master/works?' + query(50, reset ? 0 : items.length));
    if (!$('#wk-title') || sel.group === 'ALL') return;         // another view was chosen while this was loading
    items = reset ? r.items : items.concat(r.items); total = r.total;
    $('#wk-title').innerHTML = `${esc(r.title)} <span class="pill">${r.total}</span>`;
    $('#wk-stats').innerHTML = r.stats.map(x => kpi(typeof x.value === 'number' && /₹/.test(x.label) ? fmtMoney(x.value) : x.value, x.label)).join('');
    const shown = items.map(i => ({ ...i, badges: sel.category ? i.badges : [{ text: labels[i.category] || i.category }, ...i.badges] }));
    $('#wk-results').innerHTML = items.length
      ? `<div class="acts">${shown.map(actCard).join('')}</div>${items.length < total ? `<div style="text-align:center;margin:16px"><button class="btn" id="w-more">Show more (${total - items.length} left)</button></div>` : ''}`
      : '<div class="card"><div class="empty">Nothing matches these filters.</div></div>';
    const more = $('#w-more'); if (more) more.onclick = go(() => load(false));
  };
  $('#view').innerHTML = `<div class="card-head"><h2>Reports</h2></div><div class="wk-bar" id="wk-bar"></div><div id="rec-body"></div>`;
  // one kind of work: its own filters, totals, cards and a download with every field of its form
  const showWork = async () => {
    $('#rec-body').innerHTML = `<div class="card"><div class="card-head"><div><h3 id="wk-title"></h3><p class="hint" id="wk-hint" style="margin:2px 0 0"></p></div>
      <div><button class="btn sm" id="w-open">Expand all</button> <button class="btn sm" id="w-csv">Download CSV</button></div></div>
      <div class="filters" id="wk-filters"></div><div class="kpis" id="wk-stats" style="margin:0"></div></div><div id="wk-results"></div>`;
    wireWork(); drawBar(); drawFilters(); await load(true);
  };
  const show_ = async () => {
    $('#rec-body').onclick = null;
    if (sel.group === 'ALL') { drawBar(); await recordsAll($('#rec-body')); }
    else if (sel.group === 'PLACEMENT') { drawBar(); await recordsPlacements($('#rec-body')); }
    else await showWork();
  };
  function wireWork() {
    let open = false;
    $('#w-open').onclick = () => { open = !open; document.querySelectorAll('#wk-results details.act').forEach(d => d.open = open); $('#w-open').textContent = open ? 'Collapse all' : 'Expand all'; };
    // Download CSV: the shared pop-up with this kind of work's columns
    $('#w-csv').onclick = () => {
      const g = group(), kind = sel.category ? labels[sel.category] : g.title;
      columnDownload({
        title: 'Download CSV · ' + kind, columns: g.columns, defaults: g.default_columns, storeKey: 'wk-columns-' + g.id,
        dates: { mode: 'full', ay: fv.ay_id, from: fv.date_from, to: fv.date_to, hint: 'The filters set on the page (status, level, search …) also apply.' },
        count: async v => (await api('/api/master/works?' + exportQuery(v, 1, 0))).total,
        run: (cols, v) => { const qs = exportQuery(v, 2000, 0); qs.delete('limit'); qs.delete('offset'); qs.set('columns', cols.join(','));
          return download('/api/master/works/export?' + qs, `work_${sel.group.toLowerCase()}${sel.category ? '_' + sel.category.replace(/\W+/g, '_').toLowerCase() : ''}_${today()}.csv`); },
      });
    };
  }
  await loadCatalog(); await show_();
  $('#wk-bar').onclick = go(async e => {
    const to = e.target.closest('#wk-all') ? 'ALL' : e.target.closest('#wk-pl') ? 'PLACEMENT' : null;
    if (!to || sel.group === to) return;
    $('#rec-body').onclick = null;
    sel.group = to; sel.category = ''; tv = {}; fv.class_id = '';
    await show_();
  });
  $('#wk-bar').onchange = go(async e => {
    const el = e.target.closest('select[data-g]'); if (!el || !el.value) return;
    const [g, c] = el.value.split('|');
    if (g !== sel.group) tv = {};                          // the work-specific filters belong to one form
    $('#rec-body').onclick = null;
    sel.group = g; sel.category = c; if (g !== 'STUDENT') fv.class_id = '';
    await showWork();
  });
  // the page's filters, with the pop-up's three date fields taking over from the page's own
  const exportQuery = (v, limit, offset) => {
    const qs = query(limit, offset);
    for (const k of ['ay_id', 'date_from', 'date_to']) { qs.delete(k); if (v[k]) qs.set(k, v[k]); }
    return qs;
  };
}

// ---------------------------------------------------------------- account
async function viewAccount() {
  const first = me.must_change;
  $('#view').innerHTML = `<div class="card" style="max-width:420px"><h3>Change password</h3>
    ${first ? '<p class="hint">You signed in with a temporary password. Choose your own; you will then be signed out and sign in with it.</p>' : ''}
    <div class="field" style="margin-top:12px"><label>${first ? 'Temporary password' : 'Current password'}</label><input type="password" class="input" id="pw-old" autocomplete="current-password"></div>
    <div class="field"><label>New password (min 8 characters)</label><input type="password" class="input" id="pw-new" autocomplete="new-password"></div>
    <div class="field"><label>New password again</label><input type="password" class="input" id="pw-again" autocomplete="new-password"></div>
    <button class="btn primary" id="pw-go">Change password</button></div>`;
  $('#pw-go').onclick = go(async () => {
    if ($('#pw-new').value !== $('#pw-again').value) return toast('The two new passwords are not the same', true);
    await api('/api/auth/change-password', { method: 'POST', body: { old_password: $('#pw-old').value, new_password: $('#pw-new').value } });
    if (first) { sessionStorage.removeItem('tok'); return location.replace('/?changed=1'); }
    toast('Password changed'); $('#pw-old').value = $('#pw-new').value = $('#pw-again').value = '';
  });
}

// ---------------------------------------------------------------- person pages (faculty / student)
let profileBack = null;
const initials = n => (n || '?').replace(/^(Dr|Prof|Mr|Mrs|Ms)\.?\s+/i, '').split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
function actCard(i) {
  const facts = i.facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  const notes = i.notes.map(([k, v]) => `<h5>${esc(k)}</h5><p>${esc(v)}</p>`).join('');
  const links = i.links.map(l => `<a class="chip-link" href="${esc(fileHref(l.url))}" target="_blank" rel="noopener noreferrer">${esc(l.label)} ↗</a>`).join('');
  return `<details class="act"><summary><div class="act-top"><span class="act-title">${esc(i.title)}</span><span class="act-date">${esc(i.date || i.ay_id || '')}</span></div>
    <div class="act-badges">${i.role ? `<span class="pill role">${esc(i.role)}</span>` : ''}${i.badges.map(b => `<span class="pill ${b.tone || ''}">${esc(b.text)}</span>`).join('')}</div></summary>
    <div class="act-body">${facts ? `<dl class="facts">${facts}</dl>` : ''}${notes}${links ? `<div class="links">${links}</div>` : ''}${!facts && !notes && !links ? '<p class="muted">No more details were entered.</p>' : ''}</div></details>`;
}
async function openProfile(kind, id, opt = {}) {
  const ay = opt.ay || '', q = opt.q || '';
  if (!opt.keepBack && current !== 'profile') profileBack = opt.mine ? null : current;
  const p = await api(`/api/master/${kind === 'faculty' ? 'faculty' : 'students'}/${encodeURIComponent(id)}/profile${ay ? '?ay_id=' + encodeURIComponent(ay) : ''}`);
  current = 'profile';
  history.replaceState(null, '', `#/${kind}/${encodeURIComponent(id)}`);
  const h = p.person;
  $('#view').onclick = null;
  $('#view').innerHTML = `
    <div class="card"><div class="p-head"><div class="avatar">${esc(initials(h.name))}</div>
      <div class="who-block"><h2>${esc(h.name)}</h2><div class="p-sub">${esc(h.id)} · ${esc(h.subtitle)}${h.status && h.status !== 'Active' ? ` <span class="pill warn">${esc(h.status)}</span>` : ''}</div>
        ${h.tags.length ? `<div class="tags">${h.tags.map(t => `<span class="pill">${esc(t)}</span>`).join('')}</div>` : ''}
        ${h.contact && h.contact.length ? `<div class="journey">${esc(h.contact.join(' · '))}</div>` : ''}
        ${h.journey && h.journey.length ? `<div class="journey">Class journey: ${h.journey.map(j => `<span>${esc(j)}</span>`).join('')}</div>` : ''}</div>
      <div class="p-tools">${profileBack ? '<button class="btn sm" id="p-back">← Back</button>' : ''}
        <select class="compact" id="p-ay"><option value="">All academic years</option>${p.academic_years.map(y => `<option ${y === p.ay_id ? 'selected' : ''}>${esc(y)}</option>`).join('')}</select>
        <input class="input compact" id="p-find" placeholder="Search this page" value="${esc(q)}" style="width:160px">
        <button class="btn sm" id="p-open">Expand all</button><button class="btn sm" id="p-print">Print</button><button class="btn sm" id="p-dl" title="Download everything on this page as a spreadsheet-ready CSV file">⬇ Download</button></div></div></div>
    <div class="kpis">${p.summary.map(s => kpi(s.value, s.label)).join('')}</div>
    ${p.total ? `<div class="snav">${p.sections.map(s => `<a data-jump="sec-${s.id}">${esc(s.title)}<b>${s.count}</b></a>`).join('')}</div>` + p.sections.map(s => `
      <section class="card sec" id="sec-${s.id}"><div class="card-head"><h3>${esc(s.title)} <span class="pill">${s.count}</span></h3></div>${s.note ? `<p class="sec-note">${esc(s.note)}</p>` : ''}
        ${s.groups.map(g => `<div class="grp"><div class="grp-head">${esc(g.title)} <span class="pill">${g.count}</span></div><div class="acts">${g.items.map(actCard).join('')}</div></div>`).join('')}</section>`).join('')
      : `<div class="card"><div class="empty">${ay ? 'Nothing recorded for ' + esc(ay) + '.' : 'No activities have been recorded yet.'} Entries appear here once the person's form responses are uploaded.</div></div>`}`;
  const back = $('#p-back'); if (back) back.onclick = () => { const t = profileBack; profileBack = null; show(t || 'dash'); };
  $('#p-ay').onchange = go(e => openProfile(kind, id, { ay: e.target.value, q: $('#p-find').value, keepBack: true }));
  const filt = () => {
    const t = $('#p-find').value.trim().toLowerCase();
    document.querySelectorAll('details.act').forEach(d => d.classList.toggle('hidden', !!t && !d.textContent.toLowerCase().includes(t)));
    document.querySelectorAll('.grp').forEach(g => g.classList.toggle('hidden', !g.querySelector('details.act:not(.hidden)')));
    document.querySelectorAll('.sec').forEach(sec => sec.classList.toggle('hidden', !sec.querySelector('details.act:not(.hidden)')));
  };
  $('#p-find').oninput = filt; filt();
  let open = false;
  $('#p-open').onclick = () => { open = !open; document.querySelectorAll('details.act').forEach(d => d.open = open); $('#p-open').textContent = open ? 'Collapse all' : 'Expand all'; };
  $('#p-print').onclick = () => { document.querySelectorAll('details.act').forEach(d => d.open = true); window.print(); };
  $('#p-dl').onclick = () => {                                   // the page's activities (for the chosen academic year): pick the columns, get a CSV
    const cols = [['person', 'Person', 'Person'], ['id', 'ID', 'Person'], ['section', 'Section', 'Activity'], ['group', 'Group', 'Activity'], ['title', 'Title', 'Activity'], ['date', 'Date', 'Activity'],
      ['role', 'Role', 'Activity'], ['tags', 'Tags', 'Activity'], ['details', 'Details', 'More'], ['notes', 'Notes', 'More'], ['links', 'Links', 'More']];
    columnDownload({
      title: `Download · ${h.name}${p.ay_id ? ' · ' + p.ay_id : ''}`, columns: cols.map(([key, label, part]) => ({ key, label, part })), parts: ['Person', 'Activity', 'More'],
      defaults: cols.map(c => c[0]), storeKey: 'dl-columns-profile-' + kind,
      run: async chosen => {
        const val = { person: () => h.name, id: () => h.id }, rows = [];
        p.sections.forEach(sec => sec.groups.forEach(g => g.items.forEach(i => {
          const v = { ...val, section: () => sec.title, group: () => g.title, title: () => i.title, date: () => i.date || i.ay_id || '', role: () => i.role || '', tags: () => i.badges.map(b => b.text).join('; '),
            details: () => i.facts.map(([k, x]) => k + ': ' + x).join(' | '), notes: () => i.notes.map(([k, x]) => k + ': ' + x).join(' | '), links: () => i.links.map(l => l.url).join(' ') };
          rows.push(chosen.map(k => v[k]()));
        })));
        if (!rows.length) { toast('There is nothing to download yet', true); return false; }
        const cell = x => '"' + String(x ?? '').replace(/"/g, '""') + '"';
        const csv = [chosen.map(k => cols.find(c => c[0] === k)[1]), ...rows].map(r => r.map(cell).join(',')).join('\r\n');
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
        a.download = `${h.id}_${h.name.replace(/[^A-Za-z0-9]+/g, '_')}${p.ay_id ? '_' + p.ay_id : ''}.csv`; a.click();
      },
    });
  };
  const nav = $('.snav'); if (nav) nav.onclick = e => { const a = e.target.closest('[data-jump]'); if (a) document.getElementById(a.dataset.jump).scrollIntoView({ behavior: 'smooth' }); };
  window.scrollTo(0, 0);
}
// any element carrying data-profile="faculty:EMP001" or "student:21IT001" opens that person's page
document.addEventListener('click', e => {
  const a = e.target.closest('[data-profile]'); if (!a) return;
  e.preventDefault(); const [k, id] = a.dataset.profile.split(':'); go(openProfile)(k, id);
});
const profileLink = (kind, id, label) => `<a href="#" data-profile="${kind}:${esc(id)}">${esc(label ?? id)}</a>`;

const VIEWS = { dash: viewDash, students: viewStudents, classes: viewClasses, uploads: viewUploads, records: viewRecords, faculty: viewFaculty, mine: () => openProfile('faculty', me.id, { mine: true }), account: viewAccount };
start();
