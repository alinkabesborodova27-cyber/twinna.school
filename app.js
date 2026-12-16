/* Tiny renderer for the twinna landing (exported from the Design canvas).
   Supports {{holes}}, <sc-for>, <sc-if>, on* events and ref callbacks.
   Updates are patched into the existing DOM (no full re-render), so images,
   scroll position and typed text stay put. */
class DCLogic {
  constructor(props) { this.props = props || {}; this.state = {}; }
  setState(patch) {
    const next = Object.assign({}, this.state, patch);
    const changed = Object.keys(patch).some((k) => this.state[k] !== next[k]);
    this.state = next;
    if (changed && this._render) this._render();
  }
}

const NO_HOVER = window.matchMedia && window.matchMedia('(hover: none)').matches;

function lookup(path, scope) {
  path = path.trim();
  if (path === 'true') return true;
  if (path === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
  let v = scope;
  for (const part of path.split('.')) { if (v == null) return undefined; v = v[part]; }
  return v;
}
const HOLE = /\{\{([^}]+)\}\}/g;
const WHOLE = /^\{\{([^}]+)\}\}$/;
function interp(str, scope) {
  return str.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null ? '' : String(v); });
}

function bind(el, type, fn) {
  if (!el._h) el._h = {};
  if (!el._ht) el._ht = new Set();
  el._h[type] = fn;
  if (!el._ht.has(type)) {
    el._ht.add(type);
    el.addEventListener(type, (e) => { const f = el._h && el._h[type]; if (f) f(e); });
  }
}

function renderNodes(nodes, scope, out) { for (const n of nodes) renderNode(n, scope, out); }
function renderNode(n, scope, out) {
  if (n.nodeType === 3) { out.appendChild(document.createTextNode(interp(n.nodeValue, scope))); return; }
  if (n.nodeType !== 1) return;
  const tag = n.localName;
  if (tag === 'sc-for') {
    const list = lookup(n.getAttribute('list').replace(/[{}]/g, ''), scope) || [];
    const as = n.getAttribute('as') || 'item';
    list.forEach((item, i) => renderNodes(n.childNodes, Object.assign({}, scope, { [as]: item, $index: i }), out));
    return;
  }
  if (tag === 'sc-if') {
    if (lookup(n.getAttribute('value').replace(/[{}]/g, ''), scope)) renderNodes(n.childNodes, scope, out);
    return;
  }
  const el = n.namespaceURI === 'http://www.w3.org/2000/svg'
    ? document.createElementNS(n.namespaceURI, tag) : document.createElement(tag);
  el._handlers = {};
  for (const a of Array.from(n.attributes)) {
    const name = a.name, val = a.value;
    if (name.startsWith('hint-')) continue;
    const whole = val.match(WHOLE);
    if (name.startsWith('on') && whole) {
      const type = name.slice(2).toLowerCase();
      if (NO_HOVER && (type === 'mouseenter' || type === 'focus')) continue; // phones: tap = click only
      const fn = lookup(whole[1], scope);
      if (typeof fn === 'function') el._handlers[type] = fn;
      continue;
    }
    if (name === 'ref' && whole) { const fn = lookup(whole[1], scope); if (typeof fn === 'function') el._ref = fn; continue; }
    el.setAttribute(name, val.includes('{{') ? interp(val, scope) : val);
  }
  renderNodes((tag === 'template' ? n.content : n).childNodes, scope, el);
  out.appendChild(el);
}

function attach(el) {
  if (el.nodeType !== 1) return;
  for (const [t, f] of Object.entries(el._handlers || {})) bind(el, t, f);
  if (el._ref) el._ref(el);
  for (const c of el.childNodes) attach(c);
}

function morph(oldEl, newEl) {
  if (oldEl.nodeType !== newEl.nodeType || oldEl.nodeName !== newEl.nodeName) {
    oldEl.replaceWith(newEl); attach(newEl); return;
  }
  if (oldEl.nodeType === 3) { if (oldEl.nodeValue !== newEl.nodeValue) oldEl.nodeValue = newEl.nodeValue; return; }
  if (oldEl.nodeType !== 1) return;
  for (const a of Array.from(oldEl.attributes)) if (!newEl.hasAttribute(a.name)) oldEl.removeAttribute(a.name);
  for (const a of Array.from(newEl.attributes)) if (oldEl.getAttribute(a.name) !== a.value) oldEl.setAttribute(a.name, a.value);
  const want = newEl._handlers || {};
  if (oldEl._h) for (const t of Object.keys(oldEl._h)) if (!want[t]) oldEl._h[t] = null;
  for (const [t, f] of Object.entries(want)) bind(oldEl, t, f);
  if (newEl._ref) newEl._ref(oldEl);
  const oc = Array.from(oldEl.childNodes), nc = Array.from(newEl.childNodes);
  for (let i = 0; i < nc.length; i++) {
    if (i < oc.length) morph(oc[i], nc[i]); else { oldEl.appendChild(nc[i]); attach(nc[i]); }
  }
  for (let i = nc.length; i < oc.length; i++) oc[i].remove();
}

function mount(Cls) {
  const tpl = document.getElementById('tpl').content;
  const app = document.getElementById('app');
  const comp = new Cls(Object.assign({}, DEFAULT_PROPS));
  let first = true;
  comp._render = () => {
    const vals = comp.renderVals();
    vals.send = () => submitLead(comp, app);
    vals.formErr = comp.state.formErr || '';
    const holder = document.createElement('div'); holder.id = 'app';
    renderNodes(tpl.childNodes, vals, holder);
    if (first) {
      first = false;
      while (holder.firstChild) { const c = holder.firstChild; app.appendChild(c); attach(c); }
    } else {
      morph(app, Object.assign(holder, { _handlers: {} }));
    }
  };
  comp._render();
  watchFloatingCta();
}

/* hide the floating "Записатися" button once the form block is on screen */
function watchFloatingCta() {
  const trial = document.getElementById('trial');
  if (!trial || !('IntersectionObserver' in window)) return;
  new IntersectionObserver((entries) => {
    document.body.classList.toggle('at-trial', entries[0].isIntersecting);
  }, { rootMargin: '0px 0px -20% 0px' }).observe(trial);
}

function submitLead(comp, app) {
  if (comp._sending) return;
  const val = (n) => ((app.querySelector(`[name="${n}"]`) || {}).value || '').trim();
  const name = val('name'), contact = val('contact');
  if (!name || !contact) { comp.setState({ formErr: "Заповни, будь ласка, ім'я та Telegram або телефон" }); return; }
  const s = comp.state;
  const q = new URLSearchParams(location.search);
  const utm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].map((k) => q.get(k)).filter(Boolean).join(' / ');
  const payload = {
    name, contact, website: val('website'),
    level: s.ql || '', format: ['Solo', 'Pair', 'Career'].includes(s.qf) ? s.qf + ' flight' : (s.qf || ''), days: s.qd || [], time: s.qt || [],
    utm, utm_source: q.get('utm_source') || '', utm_campaign: q.get('utm_campaign') || '', utm_content: q.get('utm_content') || '', page: location.href,
  };
  comp._sending = true;
  fetch(LEAD_ENDPOINT, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload) })
    .then(() => {
      if (window.fbq) window.fbq('track', 'Lead');
      comp.setState({ sent: true, formErr: '' });
    })
    .catch(() => comp.setState({ formErr: 'Не вдалося надіслати. Напиши нам, будь ласка, у Telegram або Instagram.' }))
    .finally(() => { comp._sending = false; });
}
