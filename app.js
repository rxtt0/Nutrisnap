/* NutriSnap – Web-App (Foto → KI-Nährwertschätzung → Tagebuch) */
'use strict';
{
const VERSION = '1.0.0';
const $ = (s, root = document) => root.querySelector(s);

// ---------- Nährwerte (Reihenfolge wie auf Verpackungen) ----------
const N = [
  { k: 'kcal', name: 'Energie', unit: 'kcal', goal: 2000, type: 'richtwert' },
  { k: 'fett_g', name: 'Fett', unit: 'g', goal: 70, type: 'richtwert' },
  { k: 'gesaettigte_fettsaeuren_g', name: 'davon gesättigte Fettsäuren', short: 'davon gesättigt', unit: 'g', goal: 20, type: 'grenze', sub: true },
  { k: 'kohlenhydrate_g', name: 'Kohlenhydrate', unit: 'g', goal: 260, type: 'richtwert' },
  { k: 'zucker_g', name: 'davon Zucker', unit: 'g', goal: 90, type: 'grenze', sub: true },
  { k: 'ballaststoffe_g', name: 'Ballaststoffe', unit: 'g', goal: 30, type: 'ziel' },
  { k: 'protein_g', name: 'Eiweiß', unit: 'g', goal: 50, type: 'ziel' },
  { k: 'salz_g', name: 'Salz', unit: 'g', goal: 6, type: 'grenze' }
];
const FACTORS = [[0.25, '¼'], [0.5, '½'], [0.75, '¾'], [1, '1'], [1.5, '1½'], [2, '2']];
const KEEP_DAYS = 365;

const DEFAULT_MODEL = { custom: '', openai: 'gpt-4o-mini', anthropic: 'claude-sonnet-5-5' };
const DEFAULT_SETTINGS = { provider: 'custom', baseUrl: '', apiKey: '', model: '', jsonMode: false };
const KEY_SETTINGS = 'nutrisnap.settings';
const KEY_GOALS = 'nutrisnap.ziele';
const KEY_HELP = {
  custom: 'Schlüssel deines Anbieters. Bei lokalen Servern ohne Schlüssel leer lassen.',
  openai: 'Zu erstellen unter platform.openai.com → API keys.',
  anthropic: 'Zu erstellen unter console.anthropic.com → API Keys.'
};
const HTTP_HINTS = {
  400: 'Tipp: Die API hat die Anfrage nicht verstanden. Prüfe den Modellnamen und ob das Modell Bilder verarbeiten kann.',
  401: 'Tipp: Der API-Schlüssel fehlt oder stimmt nicht.',
  403: 'Tipp: Dein Schlüssel darf dieses Modell nicht verwenden. In den Einstellungen über „Liste laden“ ein erlaubtes Modell wählen.',
  404: 'Tipp: Adresse oder Modellname prüfen. Die API-Adresse endet meist auf /v1.',
  405: 'Tipp: Unter dieser Adresse gibt es keinen passenden Zugang. Die API-Adresse endet meist auf /v1.',
  413: 'Tipp: Das Bild ist zu groß für die API.',
  429: 'Tipp: Zu viele Anfragen oder das Kontingent ist aufgebraucht. Etwas warten und erneut versuchen.',
  500: 'Tipp: Fehler auf Seiten der API – später erneut versuchen.',
  502: 'Tipp: Die API ist gerade nicht erreichbar – später erneut versuchen.',
  503: 'Tipp: Die API ist gerade überlastet – später erneut versuchen.'
};

const PROMPT = `Du bist ein erfahrener Ernährungsberater. Auf dem Bild ist (wahrscheinlich) Essen oder ein Lebensmittel zu sehen.

Aufgabe:
1. Erkenne das Gericht bzw. die Lebensmittel und die wichtigsten Zutaten.
2. Schätze die Portionsgröße anhand visueller Hinweise (Tellergröße, Besteck, Verpackung, Hände usw.).
3. Ist eine Nährwerttabelle oder Verpackung lesbar, nutze diese Angaben vorrangig.
4. Schätze die Nährwerte für die GESAMTE sichtbare Portion als realistische Spanne (min/max).

Antworte AUSSCHLIESSLICH mit gültigem JSON, ohne Markdown, nach diesem Schema:
{
  "essen_erkannt": true,
  "gericht": "Name des Gerichts",
  "portion": "z. B. ca. 350 g / 1 Teller",
  "zutaten": ["Zutat 1", "Zutat 2"],
  "naehrwerte": {
    "kcal": {"min": 0, "max": 0},
    "protein_g": {"min": 0, "max": 0},
    "kohlenhydrate_g": {"min": 0, "max": 0},
    "zucker_g": {"min": 0, "max": 0},
    "fett_g": {"min": 0, "max": 0},
    "gesaettigte_fettsaeuren_g": {"min": 0, "max": 0},
    "ballaststoffe_g": {"min": 0, "max": 0},
    "salz_g": {"min": 0, "max": 0}
  },
  "konfidenz": "niedrig | mittel | hoch",
  "hinweise": "Kurze Begründung, Unsicherheiten, Annahmen"
}

Ist kein Essen erkennbar, antworte mit: {"essen_erkannt": false, "hinweise": "kurze Erklärung"}`;

// ---------- Symbole ----------
const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  check: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.6 2.6L16 9.6"/>'),
  alert: svg('<path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.2M12 17.2v.3"/>'),
  plate: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>')
};

// ---------- Hilfsfunktionen ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad = n => String(n).padStart(2, '0');
const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const keyToDate = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const shiftKey = (k, n) => { const d = keyToDate(k); d.setDate(d.getDate() + n); return dateKey(d); };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const nf0 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });
const fmt = (v, unit) => unit === 'kcal' ? nf0.format(Math.round(v)) : (Math.abs(v) < 10 ? nf1.format(v) : nf0.format(Math.round(v)));
const num = v => {
  const x = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) && x >= 0 ? x : null;
};
// Eingaben wie „2.000“, „1.250,5“ oder „80,5“ richtig verstehen
const numIn = v => {
  let s = String(v ?? '').trim().replace(/\s/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '');
  return num(s);
};
const nfIn = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1, useGrouping: false });
function rng(v) {
  if (v == null) return null;
  if (typeof v === 'object') {
    const a = num(v.min), b = num(v.max);
    if (a == null && b == null) return null;
    const lo = a ?? b, hi = b ?? a;
    return { min: Math.min(lo, hi), max: Math.max(lo, hi) };
  }
  const x = num(v);
  return x == null ? null : { min: x, max: x };
}
const mid = r => r ? Math.round(((r.min + r.max) / 2) * 10) / 10 : 0;
const pct = (v, g) => g > 0 ? clamp((v / g) * 100, 0, 100) : 0;
const factorLabel = f => (FACTORS.find(x => x[0] === f) || [0, nf1.format(f)])[1];

const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
};

// ---------- Datenbank (IndexedDB) ----------
const db = (() => {
  let opening = null;
  const open = () => opening || (opening = new Promise((resolve, reject) => {
    const r = indexedDB.open('nutrisnap', 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains('entries')) r.result.createObjectStore('entries', { keyPath: 'id' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
  const run = async (mode, fn) => {
    const d = await open();
    return new Promise((resolve, reject) => {
      const t = d.transaction('entries', mode);
      const req = fn(t.objectStore('entries'));
      t.oncomplete = () => resolve(req ? req.result : undefined);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  };
  return {
    all: () => run('readonly', s => s.getAll()),
    put: e => run('readwrite', s => s.put(e)),
    putMany: list => run('readwrite', s => { list.forEach(e => s.put(e)); return null; }),
    del: id => run('readwrite', s => s.delete(id))
  };
})();

// ---------- Zustand ----------
let settings = { ...DEFAULT_SETTINGS, ...store.get(KEY_SETTINGS, {}) };
let goals = Object.fromEntries(N.map(n => [n.k, n.goal]));
Object.assign(goals, sanitizeGoals(store.get(KEY_GOALS, {})));
let entries = [];
let dbOk = true;
let viewKey = dateKey();
let lastToday = viewKey;
let persistAsked = false;
const openIds = new Set();
const cap = { url: null, box: null, result: null, image: null, thumb: null, factor: 1, ctrl: null, token: 0, phase: 'select' };

function sanitizeGoals(o) {
  const out = {};
  if (o && typeof o === 'object') for (const n of N) { const v = num(o[n.k]); if (v) out[n.k] = v; }
  return out;
}
const isConfigured = (s = settings) => s.provider === 'custom' ? !!(s.baseUrl && s.model) : !!s.apiKey;

async function safePut(e) {
  if (!dbOk) return;
  try { await db.put(e); } catch { toast('Speichern auf dem Gerät fehlgeschlagen.'); }
}
async function safeDel(id) {
  if (!dbOk) return;
  try { await db.del(id); } catch { toast('Löschen auf dem Gerät fehlgeschlagen.'); }
}

// ---------- Ebenen (mit Zurück-Taste des Handys) ----------
const sheetStack = [];
const onSheetOpen = {
  capture: () => requestAnimationFrame(layoutCrop),
  settings: fillSettings
};
const onSheetClose = {
  capture: () => { cap.ctrl?.abort(); cap.token++; }
};
function openSheet(name) {
  if (sheetStack.includes(name)) return;
  const el = $('#sheet-' + name);
  sheetStack.push(name);
  el.style.zIndex = String(30 + sheetStack.length);
  el.hidden = false;
  document.body.classList.add('noscroll');
  history.pushState({ sheets: sheetStack.length }, '');
  onSheetOpen[name]?.();
}
function closeTopSheet() {
  if (!sheetStack.length) return;
  if ((history.state?.sheets || 0) === sheetStack.length) history.back();
  else hideSheetsTo(sheetStack.length - 1);
}
function hideSheetsTo(depth) {
  while (sheetStack.length > depth) {
    const name = sheetStack.pop();
    $('#sheet-' + name).hidden = true;
    onSheetClose[name]?.();
  }
  if (!sheetStack.length) document.body.classList.remove('noscroll');
}
window.addEventListener('popstate', () => hideSheetsTo(Math.min(history.state?.sheets || 0, sheetStack.length)));

// ---------- Meldung ----------
let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------- Tagesansicht ----------
function totals(key) {
  const t = Object.fromEntries(N.map(n => [n.k, 0]));
  for (const e of entries) {
    if (e.datum !== key) continue;
    const f = num(e.faktor) || 1;
    for (const n of N) t[n.k] += (num(e.werte?.[n.k]) || 0) * f;
  }
  return t;
}
function dayTitle(k) {
  const today = dateKey();
  if (k === today) return 'Heute';
  if (k === shiftKey(today, -1)) return 'Gestern';
  return keyToDate(k).toLocaleDateString('de-DE', { weekday: 'long' });
}
function daySub(k) {
  const d = keyToDate(k);
  const opts = { day: 'numeric', month: 'long' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  const s = d.toLocaleDateString('de-DE', opts);
  return (k === dateKey() || k === shiftKey(dateKey(), -1)) ? d.toLocaleDateString('de-DE', { weekday: 'long' }) + ', ' + s : s;
}
function status(n, v, g) {
  if (n.type === 'ziel') return v >= g && v > 0 ? { cls: 'good', label: 'Ziel erreicht', icon: I.check } : null;
  if (v > g) return { cls: n.type === 'grenze' ? 'crit' : 'warn', label: 'über Richtwert', icon: I.alert };
  return null;
}
function meterRow(n, v, g) {
  const s = status(n, v, g);
  return `<div class="mrow${n.sub ? ' sub' : ''}">
    <div class="nm">${esc(n.short || n.name)}${s ? `<span class="st ${s.cls}">${s.icon}${s.label}</span>` : ''}</div>
    <div class="fg">${fmt(v, n.unit)} <span class="of">/ ${fmt(g, n.unit)} ${n.unit}</span></div>
    <div class="meter" role="meter" aria-label="${esc(n.name)}" aria-valuemin="0" aria-valuemax="${g}" aria-valuenow="${Math.round(Math.min(v, g) * 10) / 10}"><div class="fill${s ? ' ' + s.cls : ''}" style="width:${pct(v, g)}%"></div></div>
  </div>`;
}
function render() {
  const today = dateKey();
  $('#dayTitle').textContent = dayTitle(viewKey);
  $('#daySub').textContent = daySub(viewKey);
  $('#nextDay').disabled = viewKey >= today;
  $('#toToday').hidden = viewKey === today;

  const t = totals(viewKey);
  const g = goals.kcal, v = t.kcal, rest = g - v;
  $('#kcalNow').textContent = fmt(v, 'kcal');
  $('#kcalSub').textContent = `von ${nf0.format(g)} kcal · ` + (rest >= 0 ? `noch ${nf0.format(rest)} übrig` : `${nf0.format(-rest)} über Richtwert`);
  const fill = $('#kcalFill');
  fill.style.width = pct(v, g) + '%';
  fill.className = 'fill' + (v > g ? ' warn' : '');
  const meter = $('#kcalMeter');
  meter.setAttribute('aria-valuemax', g);
  meter.setAttribute('aria-valuenow', Math.round(Math.min(v, g)));
  $('#meters').innerHTML = N.slice(1).map(n => meterRow(n, t[n.k], goals[n.k])).join('');
  renderMeals();
}
function seg(cur, cls) {
  return `<div class="seg ${cls}" role="group" aria-label="Gegessene Menge">${FACTORS.map(([v, l]) =>
    `<button type="button" data-f="${v}" aria-pressed="${v === cur}" aria-label="${l === '1' ? 'ganze' : l} Portion">${l}</button>`).join('')}</div>`;
}
function renderMeals() {
  const list = entries.filter(e => e.datum === viewKey).sort((a, b) => String(a.zeit).localeCompare(String(b.zeit)));
  const ul = $('#mealList');
  if (!list.length) {
    ul.innerHTML = `<li class="empty">${I.plate}<div><b>Noch nichts eingetragen.</b><br>${viewKey === dateKey()
      ? 'Fotografiere dein Essen mit „Foto aufnehmen“ oder wähle ein Bild aus.'
      : 'An diesem Tag wurde nichts gespeichert.'}</div></li>`;
    return;
  }
  ul.innerHTML = list.map(mealItem).join('');
}
function mealItem(e) {
  const f = num(e.faktor) || 1;
  const w = k => (num(e.werte?.[k]) || 0) * f;
  const d = new Date(e.zeit);
  const time = isNaN(d) ? '' : d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  const meta = [time, e.portion, f !== 1 ? factorLabel(f) + ' Portion' : '', e.manuell ? 'ohne Foto' : ''].filter(Boolean).map(esc).join(' · ');
  const open = openIds.has(e.id);
  return `<li class="meal" data-id="${esc(e.id)}">
    <button class="mhead" type="button" aria-expanded="${open}">
      ${e.bild && String(e.bild).startsWith('data:image/') ? `<img class="thumb" src="${esc(e.bild)}" alt="">` : `<span class="thumb">${I.plate}</span>`}
      <span class="mi"><span class="mt">${esc(e.gericht || 'Mahlzeit')}</span><span class="ms">${meta}</span>
        <span class="mm">E ${fmt(w('protein_g'), 'g')} g · KH ${fmt(w('kohlenhydrate_g'), 'g')} g · F ${fmt(w('fett_g'), 'g')} g</span></span>
      <span class="mk"><b>${fmt(w('kcal'), 'kcal')}</b><small>kcal</small></span>
    </button>
    ${open ? `<div class="mx">
      <div class="lbl">Gegessene Menge</div>${seg(f, 'mseg')}
      ${Array.isArray(e.zutaten) && e.zutaten.length ? `<p class="small"><b>Erkannt:</b> ${e.zutaten.map(esc).join(', ')}</p>` : ''}
      ${e.hinweise ? `<p class="small muted">${esc(e.hinweise)}</p>` : ''}
      <div class="row end"><button type="button" class="btn danger small del">Löschen</button></div>
    </div>` : ''}
  </li>`;
}

// ---------- Bild wählen und zuschneiden ----------
function openCapture(file) {
  if (!file) return;
  if (file.type && !file.type.startsWith('image/')) { toast('Bitte ein Bild auswählen.'); return; }
  if (cap.url) URL.revokeObjectURL(cap.url);
  cap.ctrl?.abort();
  Object.assign(cap, { url: URL.createObjectURL(file), box: null, result: null, image: null, thumb: null, factor: 1, token: cap.token + 1 });
  const img = $('#cropImg');
  img.onload = layoutCrop;
  img.onerror = () => {
    setPhase('error', 'Das Bild konnte nicht geöffnet werden. Manche Formate (z. B. HEIC) kann der Browser nicht anzeigen – bitte als JPG speichern oder einen Screenshot verwenden.');
  };
  img.removeAttribute('style');
  $('#crop').removeAttribute('style');
  img.src = cap.url;
  setPhase('select');
  openSheet('capture');
}
function layoutCrop() {
  const img = $('#cropImg'), crop = $('#crop'), stage = $('#stage');
  if (!img.naturalWidth || $('#sheet-capture').hidden) return;
  const cs = getComputedStyle(stage);
  const availW = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  // Beim Auswählen groß, danach klein, damit Bild und Ergebnis zusammen sichtbar sind
  const availH = cap.phase === 'select' ? Math.max(200, Math.round(window.innerHeight * 0.5)) : Math.max(140, Math.round(window.innerHeight * 0.24));
  const k = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
  const w = Math.max(1, Math.floor(img.naturalWidth * k));
  const h = Math.max(1, Math.floor(img.naturalHeight * k));
  crop.style.width = img.style.width = w + 'px';
  crop.style.height = img.style.height = h + 'px';
  drawBox();
}
function drawBox() {
  const img = $('#cropImg'), box = $('#cropBox');
  if (cap.box && img.naturalWidth && img.clientWidth) {
    const k = img.clientWidth / img.naturalWidth;
    box.style.left = cap.box.x * k + 'px';
    box.style.top = cap.box.y * k + 'px';
    box.style.width = cap.box.w * k + 'px';
    box.style.height = cap.box.h * k + 'px';
    box.hidden = false;
  } else box.hidden = true;
  $('#cropHint').textContent = cap.box
    ? 'Ausschnitt gewählt. „Ganzes Bild“ setzt ihn zurück.'
    : 'Tipp: Mit dem Finger einen Rahmen um das Essen ziehen – sonst wird das ganze Bild verwendet.';
}
function bindCrop() {
  const crop = $('#crop'), img = $('#cropImg');
  let drag = null;
  crop.addEventListener('pointerdown', e => {
    if (cap.phase !== 'select' || !img.naturalWidth) return;
    e.preventDefault();
    try { crop.setPointerCapture(e.pointerId); } catch {}
    const r = crop.getBoundingClientRect();
    drag = { id: e.pointerId, r, x0: clamp(e.clientX - r.left, 0, r.width), y0: clamp(e.clientY - r.top, 0, r.height) };
  });
  crop.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const { r, x0, y0 } = drag;
    const x1 = clamp(e.clientX - r.left, 0, r.width), y1 = clamp(e.clientY - r.top, 0, r.height);
    const k = img.naturalWidth / r.width;
    cap.box = { x: Math.min(x0, x1) * k, y: Math.min(y0, y1) * k, w: Math.abs(x1 - x0) * k, h: Math.abs(y1 - y0) * k };
    drawBox();
  });
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return;
    const k = drag.r.width / img.naturalWidth;
    if (cap.box && (cap.box.w * k < 16 || cap.box.h * k < 16)) cap.box = null;
    drag = null;
    drawBox();
  };
  crop.addEventListener('pointerup', end);
  crop.addEventListener('pointercancel', end);
}
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
function renderCrop(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const b = cap.box || { x: 0, y: 0, w: W, h: H };
  const x = clamp(Math.round(b.x), 0, W - 1), y = clamp(Math.round(b.y), 0, H - 1);
  const w = clamp(Math.round(b.w), 1, W - x), h = clamp(Math.round(b.h), 1, H - y);
  const k = Math.min(1, 1568 / Math.max(w, h));
  const c = makeCanvas(w * k, h * k);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
  const tk = Math.min(1, 200 / Math.max(c.width, c.height));
  const t = makeCanvas(c.width * tk, c.height * tk);
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return { full: c.toDataURL('image/jpeg', 0.85), thumb: t.toDataURL('image/jpeg', 0.72) };
}

// ---------- KI-Anfrage ----------
function chatUrl(base) {
  const b = String(base).trim().replace(/\/+$/, '');
  return /\/chat\/completions$/.test(b) ? b : b + '/chat/completions';
}
function modelsUrl(base) {
  return String(base).trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '') + '/models';
}
function checkUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('Die API-Adresse ist ungültig. Sie beginnt normalerweise mit https://'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Die API-Adresse muss mit https:// beginnen.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (location.protocol === 'https:' && u.protocol === 'http:' && !local) {
    throw new Error('Die API-Adresse beginnt mit http://. Eine über https geöffnete App darf aus Sicherheitsgründen keine http-Adressen aufrufen. Bitte die https-Adresse der API verwenden.');
  }
  return u;
}
async function request(url, init, label, { signal, timeout = 120000 } = {}) {
  const u = checkUrl(url);
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, timeout);
  const relay = () => ctrl.abort();
  signal?.addEventListener('abort', relay);
  let res, raw = '';
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
    raw = await res.text();
  } catch (e) {
    if (signal?.aborted) throw Object.assign(new Error('Abgebrochen'), { aborted: true });
    if (timedOut) throw new Error(`Zeitüberschreitung: ${label} hat nach ${Math.round(timeout / 1000)} Sekunden nicht geantwortet.`);
    throw new Error(`Keine Verbindung zu ${u.host}.\n\nMögliche Gründe:\n• Adresse falsch geschrieben\n• keine Internetverbindung\n• die API lässt keine Zugriffe aus dem Browser zu (CORS). Das kann nur der Betreiber der API freigeben.`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', relay);
  }
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch {}
  if (!res.ok) {
    let msg = data?.error?.message ?? data?.error ?? data?.message ?? data?.detail ?? (raw.slice(0, 300) || res.statusText);
    if (typeof msg !== 'string') msg = JSON.stringify(msg);
    const hint = HTTP_HINTS[res.status];
    throw Object.assign(new Error(`${label}-Fehler ${res.status}: ${msg}${hint ? '\n\n' + hint : ''}`), { status: res.status, apiMessage: msg });
  }
  return { data, raw };
}
async function askVision(s, dataUrl, prompt, { signal, maxTokens = 4000, json = true, timeout } = {}) {
  if (s.provider === 'anthropic') {
    const { data } = await request('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': s.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: s.model || DEFAULT_MODEL.anthropic,
        max_tokens: Math.min(maxTokens, 2000),
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: dataUrl.slice(5, dataUrl.indexOf(';')), data: dataUrl.split(',')[1] } },
          { type: 'text', text: prompt }
        ] }]
      })
    }, 'Anthropic', { signal, timeout });
    const text = (data?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    if (!text.trim()) throw new Error(`Die KI hat eine leere Antwort geliefert (Grund: ${data?.stop_reason || 'unbekannt'}).`);
    return text;
  }

  const url = s.provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : chatUrl(s.baseUrl);
  const label = s.provider === 'openai' ? 'OpenAI' : 'API';
  const headers = { 'content-type': 'application/json' };
  if (s.apiKey) headers.authorization = 'Bearer ' + s.apiKey;
  const body = {
    model: s.model || DEFAULT_MODEL[s.provider],
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: dataUrl } }
    ] }]
  };
  if (json && (s.provider === 'openai' || s.jsonMode)) body.response_format = { type: 'json_object' };

  let data = null, raw = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      ({ data, raw } = await request(url, { method: 'POST', headers, body: JSON.stringify(body) }, label, { signal, timeout }));
      break;
    } catch (e) {
      const m = String(e.apiMessage || '');
      // Neuere Modelle wollen max_completion_tokens statt max_tokens
      if (e.status === 400 && /max_tokens/.test(m) && 'max_tokens' in body) {
        body.max_completion_tokens = body.max_tokens;
        delete body.max_tokens;
        continue;
      }
      if (e.status === 400 && /response_format|json_object/i.test(m) && body.response_format) {
        delete body.response_format;
        continue;
      }
      throw e;
    }
  }
  const choice = data?.choices?.[0] || {};
  let content = choice.message?.content;
  if (Array.isArray(content)) content = content.map(c => c?.text || '').join('\n');
  if (!content || !String(content).trim()) {
    const reason = choice.finish_reason || 'unbekannt';
    const hint = reason === 'length'
      ? ' Das Modell wurde abgeschnitten (zu viel internes Nachdenken). Ein Modell ohne „Reasoning“ probieren.'
      : reason === 'content_filter' ? ' Der Inhaltsfilter des Anbieters hat die Antwort blockiert.' : '';
    throw new Error(`Die KI hat eine leere Antwort geliefert (Grund: ${reason}).${hint}\n\nRohantwort: ${String(raw).slice(0, 300)}`);
  }
  return String(content);
}
function parseResult(text) {
  const clean = String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/```(?:json)?/gi, '').trim();
  const a = clean.indexOf('{'), b = clean.lastIndexOf('}');
  if (a !== -1 && b > a) {
    try { const o = JSON.parse(clean.slice(a, b + 1)); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch {}
  }
  return { rohtext: clean || String(text) };
}

// ---------- Analyse-Ablauf ----------
async function analyze() {
  if (!isConfigured()) {
    toast('Bitte zuerst die KI-Verbindung einrichten.');
    openSheet('settings');
    return;
  }
  const img = $('#cropImg');
  if (!img.naturalWidth) return;
  let pic;
  try { pic = renderCrop(img); } catch { setPhase('error', 'Das Bild konnte nicht verarbeitet werden.'); return; }
  cap.image = pic.full;
  cap.thumb = pic.thumb;
  cap.ctrl?.abort();
  cap.ctrl = new AbortController();
  const token = ++cap.token;
  setPhase('loading');
  try {
    const text = await askVision(settings, pic.full, PROMPT, { signal: cap.ctrl.signal });
    if (token !== cap.token) return;
    cap.result = parseResult(text);
    cap.factor = 1;
    setPhase('result');
  } catch (e) {
    if (token !== cap.token) return;
    if (e.aborted) { setPhase('select'); return; }
    setPhase('error', e.message);
  }
}
function setPhase(phase, msg = '') {
  cap.phase = phase;
  $('#crop').classList.toggle('locked', phase !== 'select');
  $('#captureActions').hidden = phase !== 'select';
  $('#cropHint').hidden = phase !== 'select';
  const area = $('#resultArea');
  layoutCrop();
  if (phase === 'select') {
    area.innerHTML = '';
    drawBox();
    return;
  }
  if (phase === 'loading') {
    area.innerHTML = `<div class="card loading"><div class="spinner" aria-hidden="true"></div><p>Die KI schätzt die Nährwerte …</p>
      <button class="btn secondary small" type="button" data-act="cancel">Abbrechen</button></div>`;
  } else if (phase === 'error') {
    area.innerHTML = `<div class="card err" role="alert"><h3>Das hat nicht geklappt</h3><p class="pre">${esc(msg)}</p>
      <div class="row"><button class="btn secondary" type="button" data-act="settings">Einstellungen</button>
      <button class="btn primary" type="button" data-act="retry">Erneut versuchen</button></div></div>`;
  } else if (phase === 'result') {
    area.innerHTML = resultHTML(cap.result);
    updatePreview();
  }
  $('#sheet-capture .sheetbody').scrollTop = 0;
}
function resultHTML(r) {
  const back = `<div class="row"><button class="btn secondary" type="button" data-act="reselect">Ausschnitt ändern</button>
    <button class="btn secondary" type="button" data-act="other">Anderes Bild</button></div>`;
  if (r.rohtext !== undefined) {
    return `<div class="card"><h3>Antwort der KI</h3><p class="small muted">Nicht im erwarteten Format – hier der Originaltext:</p>
      <div class="note pre">${esc(r.rohtext)}</div>
      <p class="small muted">Steht dort z. B. „Ich kann keine Bilder sehen“, kann das Modell keine Bilder verarbeiten. Dann in den Einstellungen ein anderes Modell wählen.</p></div>${back}`;
  }
  if (r.essen_erkannt === false) {
    return `<div class="card"><h3>Kein Essen erkannt</h3>${r.hinweise ? `<p class="small">${esc(r.hinweise)}</p>` : ''}</div>${back}`;
  }
  const n = r.naehrwerte || {};
  const rows = N.map(x => {
    const v = rng(n[x.k]);
    const txt = !v ? '–' : (fmt(v.min, x.unit) === fmt(v.max, x.unit) ? fmt(v.min, x.unit) : `${fmt(v.min, x.unit)}–${fmt(v.max, x.unit)}`) + ' ' + x.unit;
    return `<tr class="${x.k === 'kcal' ? 'energy' : ''}${x.sub ? ' sub' : ''}"><th scope="row">${esc(x.name)}</th><td>${txt}</td></tr>`;
  }).join('');
  const konf = String(r.konfidenz || '').toLowerCase();
  const kc = konf.includes('hoch') ? 'good' : konf.includes('niedrig') ? 'crit' : '';
  const zut = Array.isArray(r.zutaten) && r.zutaten.length ? `<p class="extra"><b>Erkannt:</b> ${r.zutaten.map(esc).join(', ')}</p>` : '';
  const hin = r.hinweise ? `<p class="extra muted">${esc(r.hinweise)}</p>` : '';
  return `<article class="label">
      <h3>${esc(r.gericht || 'Mahlzeit')}</h3>
      ${r.portion ? `<div class="por">${esc(r.portion)}</div>` : ''}
      <div class="conf"><span class="dot ${kc}"></span>Sicherheit der Schätzung: ${esc(r.konfidenz || 'unbekannt')}</div>
      <table><thead><tr><th scope="col">Nährwerte (geschätzt)</th><th scope="col">ganze Portion</th></tr></thead><tbody>${rows}</tbody></table>
      ${zut}${hin}
    </article>
    <section class="card savebox">
      <div class="lbl">Wie viel davon hast du gegessen?</div>
      ${seg(cap.factor, 'rseg')}
      <p id="savePreview" class="preview"></p>
      <div class="row"><button class="btn secondary" type="button" data-act="reselect">Ausschnitt ändern</button>
      <button class="btn primary" type="button" data-act="save">Speichern</button></div>
    </section>`;
}
function resultValues(r, f) {
  const out = {};
  for (const n of N) out[n.k] = Math.round(mid(rng(r?.naehrwerte?.[n.k])) * f * 10) / 10;
  return out;
}
function updatePreview() {
  const p = $('#savePreview');
  if (!p || !cap.result) return;
  const v = resultValues(cap.result, cap.factor);
  p.innerHTML = `Gespeichert werden etwa <b>${fmt(v.kcal, 'kcal')} kcal</b> · E ${fmt(v.protein_g, 'g')} g · KH ${fmt(v.kohlenhydrate_g, 'g')} g · F ${fmt(v.fett_g, 'g')} g`;
}
async function saveResult() {
  const r = cap.result;
  if (!r || r.rohtext !== undefined || r.essen_erkannt === false) return;
  const werte = resultValues(r, 1);
  const now = new Date();
  const e = {
    id: uid(),
    datum: dateKey(now),
    zeit: now.toISOString(),
    gericht: String(r.gericht || 'Mahlzeit').slice(0, 120),
    portion: String(r.portion || '').slice(0, 120),
    faktor: cap.factor,
    werte,
    bild: cap.thumb || '',
    zutaten: Array.isArray(r.zutaten) ? r.zutaten.slice(0, 25).map(z => String(z).slice(0, 60)) : [],
    hinweise: String(r.hinweise || '').slice(0, 600),
    konfidenz: String(r.konfidenz || '').slice(0, 30)
  };
  entries.push(e);
  await safePut(e);
  askPersist();
  viewKey = dateKey();
  render();
  closeTopSheet();
  toast('Gespeichert');
}
function askPersist() {
  if (persistAsked) return;
  persistAsked = true;
  try { navigator.storage?.persist?.().catch(() => {}); } catch {}
}

// ---------- Einstellungen ----------
function fillSettings() {
  $('#sProvider').value = settings.provider;
  $('#sBaseUrl').value = settings.baseUrl;
  $('#sKey').value = settings.apiKey;
  $('#sKey').type = 'password';
  $('#toggleKey').textContent = 'Zeigen';
  $('#sModel').value = settings.model;
  $('#sJson').checked = !!settings.jsonMode;
  $('#modelPick').innerHTML = '';
  $('#connResult').hidden = true;
  providerUI();
  renderGoals();
}
function providerUI() {
  const p = $('#sProvider').value;
  $('#rowBaseUrl').hidden = p !== 'custom';
  $('#rowJson').hidden = p !== 'custom';
  $('#sModel').placeholder = p === 'custom' ? 'Modellname (Pflichtfeld)' : DEFAULT_MODEL[p] + ' (Standard)';
  $('#keyHelp').textContent = KEY_HELP[p];
}
function readForm() {
  return {
    provider: $('#sProvider').value,
    baseUrl: $('#sBaseUrl').value.trim(),
    apiKey: $('#sKey').value.trim(),
    model: $('#sModel').value.trim(),
    jsonMode: $('#sJson').checked
  };
}
function validateSettings(s) {
  if (s.provider === 'custom') {
    if (!s.baseUrl) return 'Bitte die API-Adresse eintragen.';
    try { checkUrl(chatUrl(s.baseUrl)); } catch (e) { return e.message; }
    if (!s.model) return 'Bitte einen Modellnamen eintragen (oder „Liste laden“ antippen).';
  } else if (!s.apiKey) return 'Bitte den API-Schlüssel eintragen.';
  return '';
}
function showConn(msg, kind = '') {
  const box = $('#connResult');
  box.textContent = msg;
  box.className = 'note' + (kind ? ' ' + kind : '');
  box.hidden = false;
}
function testImage() {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e02020';
  ctx.fillRect(0, 0, 64, 64);
  return c.toDataURL('image/png');
}
async function testConnection() {
  const s = readForm();
  const err = validateSettings(s);
  if (err) { showConn(err, 'bad'); return; }
  const btn = $('#testConn');
  btn.disabled = true;
  showConn('Teste die Verbindung …');
  try {
    const text = (await askVision(s, testImage(), 'Welche Farbe hat dieses Bild? Antworte mit genau einem Wort.', { maxTokens: 1000, json: false, timeout: 60000 })).trim();
    const short = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim().slice(0, 120);
    if (/\brot\b|\bred\b/i.test(short)) showConn(`✓ Verbindung und Bilderkennung funktionieren.\nAntwort des Modells: „${short}“`, 'good');
    else showConn(`✓ Die Verbindung funktioniert.\nDas Modell antwortete auf ein rotes Testbild aber: „${short}“. Prüfe, ob das Modell Bilder verarbeiten kann.`, 'warn');
  } catch (e) {
    showConn(e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
}
async function loadModels() {
  const s = readForm();
  let url, label, headers = {};
  if (s.provider === 'anthropic') {
    if (!s.apiKey) { showConn('Bitte zuerst den API-Schlüssel eintragen.', 'bad'); return; }
    url = 'https://api.anthropic.com/v1/models?limit=100';
    label = 'Anthropic';
    headers = { 'x-api-key': s.apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' };
  } else {
    if (s.provider === 'custom' && !s.baseUrl) { showConn('Bitte zuerst die API-Adresse eintragen.', 'bad'); return; }
    url = s.provider === 'openai' ? 'https://api.openai.com/v1/models' : modelsUrl(s.baseUrl);
    label = s.provider === 'openai' ? 'OpenAI' : 'API';
    if (s.apiKey) headers.authorization = 'Bearer ' + s.apiKey;
  }
  const btn = $('#loadModels');
  btn.disabled = true;
  try {
    const { data } = await request(url, { headers }, label, { timeout: 30000 });
    const list = Array.isArray(data) ? data : (data?.data || data?.models || []);
    const ids = [...new Set(list.map(m => typeof m === 'string' ? m : (m?.id || m?.name)).filter(Boolean).map(String))].sort((a, b) => a.localeCompare(b));
    if (!ids.length) { showConn('Die API hat keine Modelle aufgelistet. Den Modellnamen bitte von Hand eintragen.', 'warn'); return; }
    $('#connResult').hidden = true;
    $('#modelPick').innerHTML = `<div class="lbl">${ids.length} Modelle verfügbar – antippen zum Übernehmen:</div>
      <div class="chips">${ids.map(id => `<button type="button" class="chip" data-model="${esc(id)}">${esc(id)}</button>`).join('')}</div>`;
  } catch (e) {
    showConn(e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
}
function renderGoals() {
  $('#goalGrid').innerHTML = N.map(n => `<label>${esc(n.name)} (${n.unit})
    <input type="text" inputmode="decimal" data-goal="${n.k}" value="${esc(nfIn.format(goals[n.k]))}"></label>`).join('');
}

// ---------- Daten ----------
function download(name, mime, content) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function exportCsv() {
  if (!entries.length) { toast('Noch keine Einträge vorhanden.'); return; }
  const sorted = [...entries].sort((a, b) => String(a.zeit).localeCompare(String(b.zeit)));
  const dec = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const q = v => /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  const head = ['Datum', 'Uhrzeit', 'Gericht', 'Portion', 'Faktor', ...N.map(n => `${n.name} (${n.unit})`)];
  const lines = sorted.map(e => {
    const f = num(e.faktor) || 1;
    const d = new Date(e.zeit);
    return [
      keyToDate(e.datum).toLocaleDateString('de-DE'),
      isNaN(d) ? '' : d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }),
      e.gericht || '', e.portion || '', dec(f),
      ...N.map(n => dec((num(e.werte?.[n.k]) || 0) * f))
    ].map(x => q(String(x))).join(';');
  });
  download(`nutrisnap-${dateKey()}.csv`, 'text/csv;charset=utf-8', '﻿' + [head.map(q).join(';'), ...lines].join('\r\n'));
}
function backup() {
  download(`nutrisnap-backup-${dateKey()}.json`, 'application/json',
    JSON.stringify({ app: 'NutriSnap', format: 1, exportiert: new Date().toISOString(), ziele: goals, entries }));
}
async function restore(file) {
  try {
    const o = JSON.parse(await file.text());
    const list = Array.isArray(o) ? o : o?.entries;
    if (!Array.isArray(list)) throw new Error('kein Backup');
    const valid = list.filter(e => e && typeof e.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.datum) && e.werte && typeof e.werte === 'object');
    if (dbOk) await db.putMany(valid);
    const map = new Map(entries.map(e => [e.id, e]));
    valid.forEach(e => map.set(e.id, e));
    entries = [...map.values()];
    const g = sanitizeGoals(o?.ziele);
    if (Object.keys(g).length) { Object.assign(goals, g); store.set(KEY_GOALS, goals); renderGoals(); }
    render();
    toast(`${valid.length} Einträge geladen`);
  } catch {
    toast('Diese Datei ist kein gültiges NutriSnap-Backup.');
  }
}
async function prune() {
  const cutoff = shiftKey(dateKey(), -KEEP_DAYS);
  const old = entries.filter(e => e.datum < cutoff);
  if (!old.length) return;
  entries = entries.filter(e => e.datum >= cutoff);
  for (const e of old) await safeDel(e.id);
}

// ---------- Ohne Foto ----------
function renderManualGrid() {
  $('#manualGrid').innerHTML = N.map(n => `<label>${esc(n.name)} (${n.unit})
    <input type="text" inputmode="decimal" name="${n.k}" autocomplete="off"></label>`).join('');
}
async function addManual(form) {
  const fd = new FormData(form);
  const name = String(fd.get('gericht') || '').trim();
  if (!name) { toast('Bitte eine Bezeichnung eintragen.'); form.elements.gericht.focus(); return; }
  const werte = {};
  for (const n of N) werte[n.k] = numIn(fd.get(n.k)) || 0;
  const now = new Date();
  const when = viewKey === dateKey() ? now : (() => { const d = keyToDate(viewKey); d.setHours(12, 0, 0, 0); return d; })();
  const e = { id: uid(), datum: viewKey, zeit: when.toISOString(), gericht: name.slice(0, 120), portion: '', faktor: 1, werte, bild: '', manuell: true };
  entries.push(e);
  await safePut(e);
  askPersist();
  form.reset();
  render();
  closeTopSheet();
  toast('Hinzugefügt');
}

// ---------- Teilen-Menü von Android ----------
async function checkShared() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  history.replaceState(null, '', location.pathname);
  try {
    const c = await caches.open('nutrisnap-share');
    const res = await c.match('./shared-image');
    if (!res) return;
    const blob = await res.blob();
    await c.delete('./shared-image');
    openCapture(new File([blob], 'geteilt', { type: blob.type || 'image/jpeg' }));
  } catch {}
}

// ---------- Tageswechsel ----------
function checkDay() {
  const t = dateKey();
  if (t === lastToday) return;
  if (viewKey === lastToday) viewKey = t;
  lastToday = t;
  render();
}

// ---------- Ereignisse ----------
function bind() {
  $('#btnCamera').addEventListener('click', () => $('#fileCamera').click());
  $('#btnGallery').addEventListener('click', () => $('#fileGallery').click());
  $('#btnOther').addEventListener('click', () => $('#fileGallery').click());
  for (const id of ['#fileCamera', '#fileGallery']) {
    $(id).addEventListener('change', e => {
      const f = e.target.files?.[0];
      e.target.value = '';
      if (f) openCapture(f);
    });
  }
  $('#btnSettings').addEventListener('click', () => openSheet('settings'));
  document.addEventListener('click', e => {
    const o = e.target.closest('[data-open]');
    if (o) openSheet(o.dataset.open);
    if (e.target.closest('[data-close]')) closeTopSheet();
  });

  $('#prevDay').addEventListener('click', () => { viewKey = shiftKey(viewKey, -1); render(); });
  $('#nextDay').addEventListener('click', () => { if (viewKey < dateKey()) { viewKey = shiftKey(viewKey, 1); render(); } });
  $('#toToday').addEventListener('click', () => { viewKey = dateKey(); render(); });

  $('#mealList').addEventListener('click', async ev => {
    const li = ev.target.closest('.meal');
    if (!li) return;
    const id = li.dataset.id;
    const e = entries.find(x => x.id === id);
    if (!e) return;
    if (ev.target.closest('.mhead')) {
      if (openIds.has(id)) openIds.delete(id); else openIds.add(id);
      renderMeals();
      return;
    }
    const fb = ev.target.closest('.seg button');
    if (fb) { e.faktor = Number(fb.dataset.f); render(); await safePut(e); return; }
    const del = ev.target.closest('.del');
    if (del) {
      if (!del.dataset.armed) {
        del.dataset.armed = '1';
        del.textContent = 'Wirklich löschen?';
        setTimeout(() => { if (del.isConnected) { delete del.dataset.armed; del.textContent = 'Löschen'; } }, 3500);
        return;
      }
      entries = entries.filter(x => x.id !== id);
      openIds.delete(id);
      render();
      toast('Eintrag gelöscht');
      await safeDel(id);
    }
  });

  bindCrop();
  $('#btnWhole').addEventListener('click', () => { cap.box = null; drawBox(); });
  $('#btnAnalyze').addEventListener('click', analyze);
  $('#resultArea').addEventListener('click', e => {
    const f = e.target.closest('.rseg button');
    if (f) {
      cap.factor = Number(f.dataset.f);
      e.target.closest('.seg').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.f) === cap.factor)));
      updatePreview();
      return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'save') saveResult();
    else if (act === 'retry') analyze();
    else if (act === 'reselect') setPhase('select');
    else if (act === 'other') $('#fileGallery').click();
    else if (act === 'settings') openSheet('settings');
    else if (act === 'cancel') { cap.ctrl?.abort(); }
  });
  window.addEventListener('resize', () => requestAnimationFrame(layoutCrop));

  $('#sProvider').addEventListener('change', () => { $('#sModel').value = ''; $('#modelPick').innerHTML = ''; providerUI(); });
  $('#toggleKey').addEventListener('click', () => {
    const k = $('#sKey');
    k.type = k.type === 'password' ? 'text' : 'password';
    $('#toggleKey').textContent = k.type === 'password' ? 'Zeigen' : 'Verbergen';
  });
  $('#loadModels').addEventListener('click', loadModels);
  $('#modelPick').addEventListener('click', e => {
    const c = e.target.closest('[data-model]');
    if (!c) return;
    $('#sModel').value = c.dataset.model;
    $('#modelPick').innerHTML = '';
    toast('Modell übernommen – jetzt speichern');
  });
  $('#testConn').addEventListener('click', testConnection);
  $('#apiForm').addEventListener('submit', e => {
    e.preventDefault();
    const s = readForm();
    const err = validateSettings(s);
    if (err) { showConn(err, 'bad'); return; }
    settings = s;
    if (!store.set(KEY_SETTINGS, settings)) toast('Hinweis: Einstellungen konnten nicht dauerhaft gespeichert werden.');
    updateBanners();
    closeTopSheet();
    toast('Einstellungen gespeichert');
  });
  $('#goalGrid').addEventListener('change', e => {
    const k = e.target.dataset.goal;
    if (!k) return;
    const v = numIn(e.target.value);
    if (v) goals[k] = v;
    e.target.value = nfIn.format(goals[k]);
    store.set(KEY_GOALS, goals);
    render();
  });
  $('#exportCsv').addEventListener('click', exportCsv);
  $('#backup').addEventListener('click', backup);
  $('#restoreBtn').addEventListener('click', () => $('#restoreFile').click());
  $('#restoreFile').addEventListener('change', e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) restore(f);
  });
  $('#manualForm').addEventListener('submit', e => { e.preventDefault(); addManual(e.target); });

  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; $('#btnInstall').hidden = false; });
  window.addEventListener('appinstalled', () => { $('#btnInstall').hidden = true; installPrompt = null; });
  $('#btnInstall').addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch {}
    installPrompt = null;
    $('#btnInstall').hidden = true;
  });

  setInterval(checkDay, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(); });
}
function updateBanners() {
  $('#setupBanner').hidden = isConfigured();
  $('#storageBanner').hidden = dbOk;
}

// ---------- Start ----------
async function init() {
  $('#ver').textContent = 'Version ' + VERSION;
  renderManualGrid();
  bind();
  render();
  try {
    entries = (await db.all()) || [];
  } catch {
    dbOk = false;
    entries = [];
  }
  await prune();
  render();
  updateBanners();
  checkShared();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
init();
}
