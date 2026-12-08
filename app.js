'use strict';

/* =====================================================================
  Catálogo de productos — JavaScript puro
  Secciones:
  1. Utilidades
  2. Almacenamiento (IndexedDB)
  3. Estado y datos por defecto
  4. Interfaz: lista, filtros, exportación y ajustes
  5. Formulario de producto
  6. Respaldo y demostración
  7. Generación de PDF (jsPDF)
  8. Inicio
   ===================================================================== */

/* ---------- 1. Utilidades ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const money = (n) => {
  const v = Number(n) || 0;
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
};
const stamp = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');
const slug = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const ICON = {
  image: '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M21 16l-5-5-8 9"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

function download(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// Reduce una imagen para que no pese demasiado (en la app y en el PDF)
function resizeImage(file, max, type, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k));
      c.height = Math.max(1, Math.round(img.height * k));
      const ctx = c.getContext('2d');
      if (type === 'image/jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(type, quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo leer la imagen')); };
    img.src = url;
  });
}

/* ---------- 2. Almacenamiento (IndexedDB) ---------- */
let dbPromise = null;
function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('catalogo-db', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('products', { keyPath: 'id' });
        db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}
function run(store, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const dbAll = (store) => run(store, 'readonly', (s) => s.getAll());
const dbGet = (store, key) => run(store, 'readonly', (s) => s.get(key));
const dbPut = (store, val) => run(store, 'readwrite', (s) => s.put(val));
const dbDelete = (store, key) => run(store, 'readwrite', (s) => s.delete(key));
const dbClear = (store) => run(store, 'readwrite', (s) => s.clear());

async function safe(fn) {
  try { return await fn(); }
  catch (e) { console.error(e); toast('No se pudo guardar en el navegador.', 'error'); return null; }
}

/* ---------- 3. Estado y datos por defecto ---------- */
const DEFAULT_CATEGORIES = [
  { name: 'Laptops', fields: [{ label: 'Procesador' }, { label: 'RAM' }, { label: 'Almacenamiento' }, { label: 'Pantalla' }, { label: 'Batería' }] },
  { name: 'Teléfonos', fields: [{ label: 'Pantalla' }, { label: 'Cámara' }, { label: 'Batería' }, { label: 'Capacidad' }] },
  {
    name: 'Energía',
    types: ['Estación de energía', 'Kit solar'],
    fields: [
      { label: 'Capacidad (Wh)' }, { label: 'Potencia de salida (W)' }, { label: 'Tipo de baterías' },
      { label: 'Puertos' }, { label: 'Paneles incluidos', onlyType: 'Kit solar' }, { label: 'Garantía' }
    ]
  }
];

const defaultSettings = () => ({
  key: 'main',
  businessName: '',
  logo: null,
  lastBackup: null,
  categories: JSON.parse(JSON.stringify(DEFAULT_CATEGORIES))
});

const state = { products: [], settings: defaultSettings(), filter: 'all', search: '', editing: null, photo: null };
const getCat = (name) => state.settings.categories.find((c) => c.name === name);

async function loadAll() {
  const [products, settings] = await Promise.all([dbAll('products'), dbGet('settings', 'main')]);
  state.products = products || [];
  state.settings = Object.assign(defaultSettings(), settings || {});
  if (!Array.isArray(state.settings.categories) || !state.settings.categories.length) {
    state.settings.categories = defaultSettings().categories;
  }
}
const saveSettings = () => safe(() => dbPut('settings', state.settings));

/* ---------- 4. Interfaz ---------- */
function setView(name) {
  $$('.view').forEach((v) => { v.hidden = v.id !== 'view-' + name; });
  $$('.tab').forEach((t) => {
    const on = t.dataset.view === name;
    t.classList.toggle('is-active', on);
    if (on) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
  });
  if (name === 'export') renderExport();
  window.scrollTo(0, 0);
}

function renderBrand() {
  const { businessName, logo } = state.settings;
  $('#brandName').textContent = businessName || 'Mi catálogo';
  const img = $('#brandLogo');
  img.hidden = !logo;
  if (logo) img.src = logo;
}

function renderFilters() {
  const total = state.products.length;
  const btn = (key, label, n) => `<button type="button" class="chip" data-filter="${esc(key)}" aria-pressed="${state.filter === key}">${esc(label)} · ${n}</button>`;
  $('#filters').innerHTML = btn('all', 'Todos', total) + state.settings.categories
    .map((c) => btn(c.name, c.name, state.products.filter((p) => p.category === c.name).length)).join('');
}

function renderNotice() {
  const box = $('#backupNotice');
  const { lastBackup } = state.settings;
  if (!state.products.length) { box.hidden = true; return; }
  const days = lastBackup ? Math.floor((Date.now() - lastBackup) / 86400000) : null;
  if (lastBackup && days < 14) { box.hidden = true; return; }
  box.hidden = false;
  box.innerHTML = `<span>${lastBackup ? `Han pasado ${days} días desde tu último respaldo.` : 'Aún no has hecho un respaldo de tu catálogo.'} Si borras los datos del navegador, los perderías.</span>
    <button type="button" class="btn small" data-act="backup">Exportar respaldo</button>`;
}

function renderList() {
  const q = state.search.trim().toLowerCase();
  const items = state.products
    .filter((p) => (state.filter === 'all' || p.category === state.filter) && (!q || `${p.name} ${p.brand || ''}`.toLowerCase().includes(q)))
    .sort((a, b) => a.price - b.price);

  const out = state.products.filter((p) => p.available === false).length;
  $('#summary').textContent = `${state.products.length} producto${state.products.length === 1 ? '' : 's'}${out ? ` · ${out} agotado${out === 1 ? '' : 's'}` : ''}`;

  const empty = !state.products.length;
  $('#empty').hidden = !empty;
  $('#list').hidden = empty;
  $('.toolbar').hidden = empty;

  $('#list').innerHTML = items.length ? items.map((p) => {
    const n = (p.variants || []).length;
    const isOut = p.available === false;
    return `<article class="row${isOut ? ' is-out' : ''}" data-id="${p.id}">
      <div class="thumb">${p.photo ? `<img src="${p.photo}" alt="">` : ICON.image}</div>
      <div class="info"><strong>${esc(p.name)}</strong><span class="sub">${esc([p.brand, p.category, p.type].filter(Boolean).join(' · '))}</span></div>
      <span class="vars">${n ? `${n} variante${n === 1 ? '' : 's'}` : 'Sin variantes'}</span>
      <span class="price">${money(p.price)}</span>
      <button type="button" class="status ${isOut ? 'out' : 'in'}" data-act="stock" title="Cambiar disponibilidad">${isOut ? 'Agotado' : 'Disponible'}</button>
      <div class="actions">
        <button type="button" class="icon-btn" data-act="edit" aria-label="Editar ${esc(p.name)}" title="Editar">${ICON.edit}</button>
        <button type="button" class="icon-btn" data-act="dup" aria-label="Duplicar ${esc(p.name)}" title="Duplicar">${ICON.copy}</button>
        <button type="button" class="icon-btn danger" data-act="del" aria-label="Eliminar ${esc(p.name)}" title="Eliminar">${ICON.trash}</button>
      </div>
    </article>`;
  }).join('') : (empty ? '' : '<p class="muted" style="padding:24px;text-align:center">Ningún producto coincide con la búsqueda.</p>');
}

function renderExport() {
  const avail = (cat) => state.products.filter((p) => p.available !== false && (cat === 'all' || p.category === cat));
  const hidden = (cat) => state.products.filter((p) => p.available === false && (cat === 'all' || p.category === cat)).length;
  const card = (key, label, cls) => {
    const n = avail(key).length, h = hidden(key);
    return `<button type="button" class="export-card ${cls || ''}" data-cat="${esc(key)}" ${n ? '' : 'disabled'}>
      <strong>${esc(label)}</strong>
      <span class="muted">${n} producto${n === 1 ? '' : 's'}${h ? ` · ${h} agotado${h === 1 ? '' : 's'} oculto${h === 1 ? '' : 's'}` : ''}</span>
      <span class="go">${ICON.download} Descargar PDF</span>
    </button>`;
  };
  $('#exportList').innerHTML = state.settings.categories.map((c) => card(c.name, c.name)).join('') + card('all', 'Todo junto', 'all');
}

function renderSettings() {
  const s = state.settings;
  $('#sName').value = s.businessName || '';
  $('#logoPreview').hidden = !s.logo;
  $('#logoEmpty').hidden = !!s.logo;
  if (s.logo) $('#logoPreview').src = s.logo;
  $('#btnLogoRemove').disabled = !s.logo;
  $('#catList').innerHTML = s.categories.map((c) => {
    const n = state.products.filter((p) => p.category === c.name).length;
    return `<li><span>${esc(c.name)} <small class="muted">· ${n} producto${n === 1 ? '' : 's'}</small></span>
      <button type="button" class="icon-btn danger" data-delcat="${esc(c.name)}" aria-label="Eliminar categoría ${esc(c.name)}" title="Eliminar">${ICON.trash}</button></li>`;
  }).join('');
  $('#lastBackup').textContent = s.lastBackup ? 'Último respaldo: ' + new Date(s.lastBackup).toLocaleString('es') : 'Aún no has exportado un respaldo.';
}

function renderAll() {
  renderBrand(); renderFilters(); renderNotice(); renderList(); renderSettings();
  if (!$('#view-export').hidden) renderExport();
}

/* Acciones sobre productos */
async function toggleStock(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  p.available = p.available === false;
  await safe(() => dbPut('products', p));
  renderAll();
}
async function duplicate(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p) return;
  const copy = JSON.parse(JSON.stringify(p));
  copy.id = uid();
  copy.name = p.name + ' (copia)';
  copy.updatedAt = Date.now();
  state.products.push(copy);
  await safe(() => dbPut('products', copy));
  renderAll();
  toast('Producto duplicado. Puedes editarlo ahora.');
}
async function remove(id) {
  const p = state.products.find((x) => x.id === id);
  if (!p || !confirm(`¿Eliminar "${p.name}"? Esta acción no se puede deshacer.`)) return;
  state.products = state.products.filter((x) => x.id !== id);
  await safe(() => dbDelete('products', id));
  renderAll();
  toast('Producto eliminado.');
}

/* ---------- 5. Formulario de producto ---------- */
const dlg = () => $('#productDialog');

const specRow = (label = '', value = '') => `<div class="kv">
  <input class="k" type="text" placeholder="Característica" aria-label="Característica" value="${esc(label)}" maxlength="40">
  <input class="v" type="text" placeholder="Valor" aria-label="Valor" value="${esc(value)}" maxlength="80">
  <button type="button" class="icon-btn danger" data-rm aria-label="Quitar" title="Quitar">${ICON.x}</button></div>`;
const variantRow = (label = '', price = '') => `<div class="kv variant">
  <input class="k" type="text" placeholder="Ej. 16 GB / 512 GB" aria-label="Descripción de la variante" value="${esc(label)}" maxlength="60">
  <input class="v" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Precio USD" aria-label="Precio de la variante" value="${esc(price)}">
  <button type="button" class="icon-btn danger" data-rm aria-label="Quitar variante" title="Quitar">${ICON.x}</button></div>`;

function readSpecs() {
  return $$('#specsList .kv').map((r) => ({ label: $('.k', r).value.trim(), value: $('.v', r).value.trim() })).filter((r) => r.label);
}
function renderSpecs(rows) { $('#specsList').innerHTML = rows.map((r) => specRow(r.label, r.value)).join(''); }

// Ajusta tipo y especificaciones según la categoría (y el tipo) elegidos
function syncTemplate(keepExtras = true) {
  const cat = getCat($('#fCategory').value);
  const typeSel = $('#fType');
  $('#typeWrap').hidden = !(cat && cat.types);
  if (cat && cat.types) {
    const prev = typeSel.value;
    typeSel.innerHTML = cat.types.map((t) => `<option>${esc(t)}</option>`).join('');
    if (cat.types.includes(prev)) typeSel.value = prev;
  }
  const type = cat && cat.types ? typeSel.value : '';
  const tpl = ((cat && cat.fields) || []).filter((f) => !f.onlyType || f.onlyType === type);
  const current = readSpecs();
  const byLabel = new Map(current.map((r) => [r.label.toLowerCase(), r.value]));
  const rows = tpl.map((f) => ({ label: f.label, value: byLabel.get(f.label.toLowerCase()) || '' }));
  const tplLabels = new Set(tpl.map((f) => f.label.toLowerCase()));
  if (keepExtras) current.forEach((r) => { if (r.value && !tplLabels.has(r.label.toLowerCase())) rows.push(r); });
  renderSpecs(rows);
}

function setPhoto(data) {
  state.photo = data;
  $('#photoPreview').hidden = !data;
  $('#photoEmpty').hidden = !!data;
  if (data) $('#photoPreview').src = data;
  $('#btnPhotoRemove').disabled = !data;
}

function openForm(id) {
  const p = id ? state.products.find((x) => x.id === id) : null;
  state.editing = p ? p.id : null;
  $('#dialogTitle').textContent = p ? 'Editar producto' : 'Nuevo producto';
  $('#fCategory').innerHTML = state.settings.categories.map((c) => `<option>${esc(c.name)}</option>`).join('');
  const initialCat = p ? p.category : (state.filter !== 'all' ? state.filter : state.settings.categories[0].name);
  $('#fName').value = p ? p.name : '';
  $('#fBrand').value = p ? (p.brand || '') : '';
  $('#fCategory').value = initialCat;
  $('#fPrice').value = p ? p.price : '';
  $('#fDesc').value = p ? (p.description || '') : '';
  $('#fAvailable').checked = p ? p.available !== false : true;
  setPhoto(p ? p.photo || null : null);
  renderSpecs(p ? p.specs || [] : []);
  $('#variantsList').innerHTML = (p ? p.variants || [] : []).map((v) => variantRow(v.label, v.price)).join('');
  const cat = getCat(initialCat);
  if (cat && cat.types) { $('#fType').innerHTML = cat.types.map((t) => `<option>${esc(t)}</option>`).join(''); if (p && p.type) $('#fType').value = p.type; }
  syncTemplate();
  dlg().showModal();
  $('#fName').focus();
}

async function submitForm(e) {
  e.preventDefault();
  const price = parseFloat($('#fPrice').value);
  if (!isFinite(price) || price < 0) { toast('Revisa el precio base.', 'error'); return; }
  const variants = [];
  for (const r of $$('#variantsList .kv')) {
    const label = $('.k', r).value.trim();
    const raw = $('.v', r).value;
    if (!label && raw === '') continue;
    const vp = parseFloat(raw);
    if (!label || !isFinite(vp) || vp < 0) { toast('Cada variante necesita descripción y un precio válido.', 'error'); return; }
    variants.push({ label, price: vp });
  }
  const cat = getCat($('#fCategory').value);
  const product = {
    id: state.editing || uid(),
    name: $('#fName').value.trim(),
    brand: $('#fBrand').value.trim(),
    category: $('#fCategory').value,
    type: cat && cat.types ? $('#fType').value : '',
    price,
    description: $('#fDesc').value.trim(),
    photo: state.photo || null,
    available: $('#fAvailable').checked,
    specs: readSpecs().filter((s) => s.value),
    variants,
    updatedAt: Date.now()
  };
  const ok = await safe(() => dbPut('products', product));
  if (ok === null) return;
  const i = state.products.findIndex((x) => x.id === product.id);
  if (i >= 0) state.products[i] = product; else state.products.push(product);
  dlg().close();
  renderAll();
  toast('Producto guardado.');
}

/* ---------- 6. Ajustes, respaldo y demostración ---------- */
async function addCategory(name) {
  name = name.trim();
  if (!name) return;
  if (state.settings.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) { toast('Esa categoría ya existe.', 'error'); return; }
  state.settings.categories.push({ name, fields: [] });
  await saveSettings();
  renderAll();
}
async function deleteCategory(name) {
  if (state.products.some((p) => p.category === name)) { toast('Primero elimina o cambia los productos de esa categoría.', 'error'); return; }
  if (state.settings.categories.length <= 1) { toast('Debe quedar al menos una categoría.', 'error'); return; }
  if (!confirm(`¿Eliminar la categoría "${name}"?`)) return;
  state.settings.categories = state.settings.categories.filter((c) => c.name !== name);
  if (state.filter === name) state.filter = 'all';
  await saveSettings();
  renderAll();
}

async function exportBackup() {
  const data = { app: 'catalogo', version: 1, exportedAt: new Date().toISOString(), settings: state.settings, products: state.products };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `respaldo-catalogo-${stamp()}.json`);
  state.settings.lastBackup = Date.now();
  await saveSettings();
  renderAll();
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.products)) throw new Error('formato');
    if (!confirm(`Se reemplazará tu catálogo actual por el del respaldo (${data.products.length} productos). ¿Continuar?`)) return;
    const settings = Object.assign(defaultSettings(), data.settings || {}, { key: 'main' });
    if (!Array.isArray(settings.categories) || !settings.categories.length) settings.categories = defaultSettings().categories;
    await dbClear('products');
    for (const p of data.products) await dbPut('products', p);
    await dbPut('settings', settings);
    await loadAll();
    state.filter = 'all';
    renderAll();
    toast('Respaldo importado correctamente.');
  } catch (e) {
    console.error(e);
    toast('El archivo no es un respaldo válido.', 'error');
  }
}

async function wipeAll() {
  if (!confirm('Se borrarán todos los productos, el logo y los ajustes de este navegador. ¿Continuar?')) return;
  await safe(async () => { await dbClear('products'); await dbClear('settings'); });
  state.products = [];
  state.settings = defaultSettings();
  state.filter = 'all';
  renderAll();
  toast('Datos borrados.');
}

async function loadDemo() {
  const P = (name, brand, category, type, price, available, specs, variants, description) =>
    ({ id: uid(), name, brand, category, type, price, available, description, photo: null, specs: specs.map(([label, value]) => ({ label, value })), variants: variants.map(([label, p]) => ({ label, price: p })), updatedAt: Date.now() });
  const demo = [
    P('Aria 14', 'Nova', 'Laptops', '', 480, true, [['Procesador', 'Core i5'], ['RAM', '8 GB'], ['Almacenamiento', '256 GB SSD'], ['Pantalla', '14" Full HD'], ['Batería', 'Hasta 9 h']], [['8 GB / 256 GB', 480], ['16 GB / 512 GB', 590]], 'Laptop ligera para el día a día.'),
    P('Forge 15', 'Kora', 'Laptops', '', 620, true, [['Procesador', 'Ryzen 5'], ['RAM', '16 GB'], ['Almacenamiento', '512 GB SSD'], ['Pantalla', '15.6" Full HD'], ['Batería', 'Hasta 8 h']], [['16 GB / 512 GB', 620], ['32 GB / 1 TB', 780]], ''),
    P('Slim 13', 'Nova', 'Laptops', '', 540, false, [['Procesador', 'Core i3'], ['RAM', '8 GB'], ['Almacenamiento', '256 GB SSD'], ['Pantalla', '13.3" Full HD']], [], ''),
    P('Orbit Pro', 'Veta', 'Teléfonos', '', 340, true, [['Pantalla', '6.5" AMOLED'], ['Cámara', '50 MP'], ['Batería', '5000 mAh'], ['Capacidad', '128 GB']], [['128 GB negro', 340], ['256 GB azul', 400]], ''),
    P('Pulse 128', 'Veta', 'Teléfonos', '', 210, true, [['Pantalla', '6.1" LCD'], ['Cámara', '13 MP'], ['Batería', '4500 mAh'], ['Capacidad', '128 GB']], [['128 GB', 210]], ''),
    P('Estación Volt 300', 'Nova', 'Energía', 'Estación de energía', 250, true, [['Capacidad (Wh)', '307'], ['Potencia de salida (W)', '300'], ['Tipo de baterías', 'Litio NMC'], ['Puertos', '1 AC, 2 USB-C, 2 USB-A'], ['Garantía', '12 meses']], [['Estándar', 250], ['Con panel de 60 W', 310]], ''),
    P('Estación Volt 500', 'Nova', 'Energía', 'Estación de energía', 390, true, [['Capacidad (Wh)', '512'], ['Potencia de salida (W)', '500'], ['Tipo de baterías', 'LiFePO4'], ['Puertos', '2 AC, 2 USB-C, 2 USB-A'], ['Garantía', '12 meses']], [['Estándar', 390], ['Con panel de 100 W', 470]], ''),
    P('Estación Volt 1000', 'Nova', 'Energía', 'Estación de energía', 790, true, [['Capacidad (Wh)', '1024'], ['Potencia de salida (W)', '1000'], ['Tipo de baterías', 'LiFePO4'], ['Puertos', '3 AC, 2 USB-C, 2 USB-A'], ['Garantía', '24 meses']], [['Estándar', 790], ['Con panel de 200 W', 930]], ''),
    P('Kit Solar Sol 400', 'Kora', 'Energía', 'Kit solar', 560, false, [['Capacidad (Wh)', '512'], ['Potencia de salida (W)', '500'], ['Paneles incluidos', '2 de 200 W'], ['Garantía', '24 meses']], [], ''),
    P('Kit Solar Sol 800', 'Kora', 'Energía', 'Kit solar', 1150, true, [['Capacidad (Wh)', '1024'], ['Potencia de salida (W)', '1000'], ['Paneles incluidos', '4 de 200 W'], ['Garantía', '24 meses']], [['2 paneles', 1150], ['4 paneles', 1480]], '')
  ];
  for (const p of demo) { state.products.push(p); await safe(() => dbPut('products', p)); }
  renderAll();
  toast('Se agregaron 10 productos de ejemplo.');
}

/* ---------- 7. Generación de PDF (jsPDF) ---------- */
/* ---------- 7. Generación de PDF (jsPDF) ---------- */
const PDF = { W: 612, H: 792, M: 36, accent: [15, 118, 110], ink: [28, 27, 25], muted: [95, 92, 85], line: [228, 226, 220] };

// Limpia caracteres que la fuente Helvetica no entiende (emojis, símbolos raros)
function cleanText(text) {
  if (!text) return '';
  return String(text)
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '') // Quita emojis
    .replace(/[^\x00-\xFF]/g, '') // Quita cualquier otro carácter fuera de Latin-1
    .trim();
}

function fit(doc, text, width) {
  text = String(text ?? '');
  if (doc.getTextWidth(text) <= width) return text;
  while (text.length > 1 && doc.getTextWidth(text + '...') > width) text = text.slice(0, -1);
  return text + '...';
}

function addFit(doc, data, x, y, w, h) {
  try {
    const pr = doc.getImageProperties(data);
    const k = Math.min(w / pr.width, h / pr.height);
    const iw = pr.width * k, ih = pr.height * k;
    doc.addImage(data, pr.fileType, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih, undefined, 'FAST');
  } catch (e) { console.warn('No se pudo agregar la imagen al PDF', e); }
}

function drawCover(doc, title) {
  const { W, accent, ink, muted } = PDF;
  const { logo, businessName } = state.settings;
  doc.setFillColor(...accent);
  doc.rect(W / 2 - 32, 110, 64, 4, 'F');
  if (logo) {
    addFit(doc, logo, W / 2 - 150, 170, 300, 300);
  } else {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(34); doc.setTextColor(...ink);
    doc.text(doc.splitTextToSize(cleanText(businessName) || 'Catálogo', 460), W / 2, 320, { align: 'center' });
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(...muted);
  doc.text('CATÁLOGO', W / 2, 520, { align: 'center' });
  doc.setFontSize(26); doc.setTextColor(...ink);
  doc.text(fit(doc, cleanText(title), 460), W / 2, 552, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(13); doc.setTextColor(...muted);
  doc.text(new Date().toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }), W / 2, 578, { align: 'center' });
}

function drawHeader(doc, title, page, pages) {
  const { W, H, M, ink, muted, line } = PDF;
  const { logo, businessName } = state.settings;
  if (logo) addFit(doc, logo, M, M - 4, 90, 30);
  else { doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...ink); doc.text(fit(doc, cleanText(businessName) || 'Catálogo', 200), M, M + 14); }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(...ink);
  doc.text(fit(doc, cleanText(title), 300), W - M, M + 14, { align: 'right' });
  doc.setDrawColor(...line); doc.setLineWidth(0.8); doc.line(M, M + 34, W - M, M + 34);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...muted);
  doc.text(`Precios en USD · Página ${page} de ${pages}`, W / 2, H - 22, { align: 'center' });
}

function drawCard(doc, p, x, y, w, h, showCat) {
  const { accent, ink, muted, line } = PDF;
  const pad = 12, iw = w - pad * 2;
  
  doc.setDrawColor(...line); doc.setLineWidth(0.8); doc.roundedRect(x, y, w, h, 8, 8, 'S');

  // Foto principal
  doc.setFillColor(236, 234, 228); doc.roundedRect(x + pad, y + pad, iw, 100, 6, 6, 'F');
  if (p.photo) addFit(doc, p.photo, x + pad + 4, y + pad + 4, iw - 8, 92);
  else { doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(138, 134, 125); doc.text('Sin foto', x + w / 2, y + pad + 53, { align: 'center' }); }

  // Nombre y marca
  let cy = y + pad + 100 + 17;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(...ink);
  const nameLines = doc.splitTextToSize(cleanText(p.name), iw).slice(0, 2);
  nameLines.forEach((l, i) => doc.text(l, x + pad, cy + i * 15));
  
  cy += (nameLines.length - 1) * 15 + 13;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...muted);
  const meta = [cleanText(p.brand), showCat ? cleanText(p.category) : '', cleanText(p.type)].filter(Boolean).join(' · ');
  doc.text(fit(doc, meta, iw), x + pad, cy);

  // --- ESPECIFICACIONES CON WRAP ---
  cy += 15; doc.setFontSize(8.5);
  
  (p.specs || []).slice(0, 5).forEach((s) => {
    // Si ya no cabe en la tarjeta, paramos
    if (cy > y + h - 45) return; 
    
    const lab = cleanText(s.label) + ': ';
    const val = cleanText(s.value);
    
    // La etiqueta ocupa máximo el 40% del ancho
    const maxLabelW = iw * 0.4;
    const labelText = fit(doc, lab, maxLabelW);
    const labelW = doc.getTextWidth(labelText);
    
    // El valor ocupa el resto del espacio (60%)
    const valueW = iw - labelW;
    
    // Dividimos el valor en varias líneas si es necesario
    const valLines = doc.splitTextToSize(val, valueW);
    
    // Dibujamos la etiqueta en la primera línea
    doc.setFont('helvetica', 'bold'); doc.setTextColor(...muted);
    doc.text(labelText, x + pad, cy);
    
    // Dibujamos cada línea del valor
    doc.setFont('helvetica', 'normal'); doc.setTextColor(...ink);
    valLines.forEach((line, i) => {
      // Comprobamos que quepa antes de dibujar cada línea
      if (cy + (i * 10.5) > y + h - 45) return; 
      doc.text(line, x + pad + labelW, cy + (i * 10.5));
    });
    
    // Avanzamos el cursor según el número de líneas que ocupó el valor
    cy += Math.max(1, valLines.length) * 10.5;
  });

  // --- VARIANTES (si hay y hay espacio) ---
  const vs = p.variants || [];
  if (vs.length && cy < y + h - 35) {
    cy += 1; doc.setDrawColor(...line); doc.line(x + pad, cy, x + w - pad, cy); cy += 11;
    vs.slice(0, 3).forEach((v) => {
      if (cy > y + h - 30) return;
      const price = money(v.price);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(...ink);
      const pw = doc.getTextWidth(price);
      doc.text(price, x + w - pad, cy, { align: 'right' });
      
      doc.setFont('helvetica', 'normal');
      doc.text(fit(doc, cleanText(v.label), iw - pw - 8), x + pad, cy);
      cy += 10.5;
    });
    if (vs.length > 3 && cy < y + h - 20) { 
      doc.setTextColor(...muted); 
      doc.text(`+${vs.length - 3} variante(s)`, x + pad, cy); 
    }
  }

  // Precio base
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(...muted);
  doc.text('Precio base', x + pad, y + h - 14);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(...accent);
  doc.text(money(p.price), x + w - pad, y + h - 14, { align: 'right' });
}

function generatePdf(cat) {
  if (!window.jspdf) { toast('No se pudo cargar la librería de PDF. Revisa tu conexión a internet.', 'error'); return; }
  
  const list = state.products
    .filter((p) => p.available !== false && (cat === 'all' || p.category === cat))
    .sort((a, b) => a.price - b.price);
  if (!list.length) { toast('No hay productos disponibles para exportar.', 'error'); return; }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const { W, H, M } = PDF;
  const title = cat === 'all' ? 'Todos los productos' : cat;
  const gap = 14, top = M + 52, bottom = H - M - 10;
  const cw = (W - M * 2 - gap) / 2;
  const ch = (bottom - top - gap) / 2;
  const pages = Math.ceil(list.length / 4);

  drawCover(doc, title);
  for (let pg = 0; pg < pages; pg++) {
    doc.addPage();
    drawHeader(doc, title, pg + 1, pages);
    list.slice(pg * 4, pg * 4 + 4).forEach((p, i) => {
      const x = M + (i % 2) * (cw + gap);
      const y = top + Math.floor(i / 2) * (ch + gap);
      drawCard(doc, p, x, y, cw, ch, cat === 'all');
    });
  }
  doc.save(`catalogo-${slug(title)}-${stamp()}.pdf`);
  toast('PDF generado.');
}

/* ---------- 8. Eventos e inicio ---------- */
function bind() {
  $$('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));
  $('#btnNew').addEventListener('click', () => openForm());
  $('#emptyNew').addEventListener('click', () => openForm());
  $('#emptyDemo').addEventListener('click', loadDemo);
  $('#btnDemo').addEventListener('click', loadDemo);

  $('#search').addEventListener('input', (e) => { state.search = e.target.value; renderList(); });
  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    state.filter = b.dataset.filter;
    renderFilters(); renderList();
  });
  $('#backupNotice').addEventListener('click', (e) => { if (e.target.closest('[data-act="backup"]')) exportBackup(); });

  $('#list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('.row').dataset.id;
    ({ edit: openForm, dup: duplicate, del: remove, stock: toggleStock }[b.dataset.act])(id);
  });

  $('#exportList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (b && !b.disabled) generatePdf(b.dataset.cat);
  });

  // Formulario
  $('#productForm').addEventListener('submit', submitForm);
  $('#closeDialog').addEventListener('click', () => dlg().close());
  $('#btnCancel').addEventListener('click', () => dlg().close());
  $('#fCategory').addEventListener('change', () => syncTemplate(false));
  $('#fType').addEventListener('change', () => syncTemplate(true));
  $('#btnAddSpec').addEventListener('click', () => { $('#specsList').insertAdjacentHTML('beforeend', specRow()); $('#specsList .kv:last-child .k').focus(); });
  $('#btnAddVariant').addEventListener('click', () => { $('#variantsList').insertAdjacentHTML('beforeend', variantRow()); $('#variantsList .kv:last-child .k').focus(); });
  $('#productForm').addEventListener('click', (e) => { const rm = e.target.closest('[data-rm]'); if (rm) rm.closest('.kv').remove(); });
  $('#fPhoto').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { setPhoto(await resizeImage(f, 700, 'image/jpeg', 0.82)); } catch (err) { toast(err.message, 'error'); }
  });
  $('#btnPhotoRemove').addEventListener('click', () => setPhoto(null));

  // Ajustes
  $('#sName').addEventListener('change', async (e) => { state.settings.businessName = e.target.value.trim(); await saveSettings(); renderBrand(); });
  $('#sLogo').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { state.settings.logo = await resizeImage(f, 500, 'image/png'); await saveSettings(); renderAll(); toast('Logo guardado.'); }
    catch (err) { toast(err.message, 'error'); }
  });
  $('#btnLogoRemove').addEventListener('click', async () => { state.settings.logo = null; await saveSettings(); renderAll(); });
  $('#catForm').addEventListener('submit', async (e) => { e.preventDefault(); await addCategory($('#catName').value); $('#catName').value = ''; });
  $('#catList').addEventListener('click', (e) => { const b = e.target.closest('[data-delcat]'); if (b) deleteCategory(b.dataset.delcat); });
  $('#btnBackup').addEventListener('click', exportBackup);
  $('#sImport').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importBackup(f); });
  $('#btnWipe').addEventListener('click', wipeAll);
}

async function init() {
  try { await loadAll(); }
  catch (e) {
    console.error(e);
    toast('No se pudo abrir el almacenamiento del navegador. Los cambios no se guardarán.', 'error');
  }
  bind();
  renderAll();
}

init();
