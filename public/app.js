(() => {
  // ---------- state & helpers ----------
  const S = {
    lang: localGet('lang') || 'ar',
    token: localGet('token'),
    user: null,
  };
  const $ = (sel, root = document) => root.querySelector(sel);
  const main = $('#main');

  function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function localSet(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } }

  function t(key, vars) {
    let s = (I18N[S.lang] && I18N[S.lang][key]) || I18N.en[key] || key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  }
  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  // Pick the name in the current language, falling back to the other one.
  function nm(obj, prefix = 'name') {
    const a = obj[`${prefix}_ar`], e = obj[`${prefix}_en`];
    return S.lang === 'ar' ? (a || e) : (e || a);
  }
  const locale = () => (S.lang === 'ar' ? 'ar-SA-u-nu-latn-ca-gregory' : 'en-GB');
  const fmtNum = (n) => Number(n || 0).toLocaleString(locale(), { maximumFractionDigits: 3 });
  const fmtDate = (d) => new Date(d).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  const typeBadge = (type) => `<span class="badge ${type}">${esc(t('t_' + type))}</span>`;
  const cancelledBadge = () => `<span class="badge off">${esc(t('cancelled'))}</span>`;
  const PERMS = ['can_view', 'can_add', 'can_edit', 'can_cancel'];
  const can = (perm) => !!(S.user && S.user[perm]);

  function toast(msg, err) {
    const el = $('#toast');
    el.textContent = msg;
    el.className = 'toast show' + (err ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (el.className = 'toast'), 3000);
  }
  function errText(e) {
    if (e && e.code) {
      const d = e.detail || {};
      return t(e.code, { available: fmtNum(d.available) });
    }
    return t('err_network');
  }

  async function api(method, url, body) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw { code: 'err_network' };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && url !== '/api/login') { logoutLocal(); }
      throw { code: data.error || 'err_server', detail: data.detail };
    }
    return data;
  }

  // ---------- language ----------
  function applyLang() {
    document.documentElement.lang = S.lang;
    document.documentElement.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-t]').forEach((el) => (el.textContent = t(el.dataset.t)));
    document.title = t('app_name');
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('.lang-btn')) {
      S.lang = S.lang === 'ar' ? 'en' : 'ar';
      localSet('lang', S.lang);
      applyLang();
      if (S.user) route();
    }
  });

  // ---------- auth ----------
  function showLogin() {
    $('#app-view').classList.add('hidden');
    $('#login-view').classList.remove('hidden');
    $('#login-form [name=username]').focus();
  }
  function logoutLocal() {
    S.token = null; S.user = null; localSet('token', null);
    showLogin();
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    $('#login-error').textContent = '';
    try {
      const r = await api('POST', '/api/login', { username: f.get('username'), password: f.get('password') });
      S.token = r.token; localSet('token', r.token);
      e.target.reset();
      startApp(r.user);
    } catch (err) {
      $('#login-error').textContent = errText(err);
    }
  });
  $('#logout-btn').addEventListener('click', async () => {
    await api('POST', '/api/logout').catch(() => {});
    logoutLocal();
  });
  $('#user-btn').addEventListener('click', changePasswordDialog);
  $('#menu-btn').addEventListener('click', () => $('#nav').classList.toggle('open'));

  function startApp(user) {
    S.user = user;
    $('#login-view').classList.add('hidden');
    $('#app-view').classList.remove('hidden');
    $('#user-btn').textContent = user.full_name || user.username;
    document.querySelectorAll('.admin-only').forEach((el) => el.classList.toggle('hidden', user.role !== 'admin'));
    document.querySelectorAll('[data-need]').forEach((el) => el.classList.toggle('hidden', !can(el.dataset.need)));
    route();
  }
  const isAdmin = () => S.user && S.user.role === 'admin';

  // ---------- dialog ----------
  // fields: [{ name, label, type, value, required, options:[[v,label]], hint }]
  // opts: { saveLabel, closeLabel, onReady(form) }
  function formDialog(title, fields, onSave, opts = {}) {
    const dlg = $('#dialog');
    const form = $('#dialog-form');
    form.innerHTML = `<h3>${esc(title)}</h3><div class="form-grid">${fields.map(fieldHtml).join('')}</div>
      <p class="error" id="dlg-error"></p>
      <div class="dialog-actions"><button type="button" class="btn" value="cancel" id="dlg-cancel">${esc(opts.closeLabel || t('cancel'))}</button>
      <button class="btn primary" id="dlg-save">${esc(opts.saveLabel || t('save'))}</button></div>`;
    $('#dlg-cancel').onclick = () => dlg.close();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = {};
      for (const f of fields) {
        const el = form.elements[f.name];
        data[f.name] = f.type === 'checkbox' ? el.checked : el.value;
      }
      try {
        await onSave(data);
        dlg.close();
        toast(t('saved'));
        route();
      } catch (err) {
        $('#dlg-error').textContent = errText(err);
      }
    };
    if (opts.onReady) opts.onReady(form);
    dlg.showModal();
    const first = form.querySelector('input,select,textarea');
    if (first) first.focus();
  }
  function fieldHtml(f) {
    const v = f.value ?? '';
    const req = f.required ? 'required' : '';
    if (f.type === 'checkbox') {
      return `<label class="check ${f.hint ? 'full' : ''}"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}>
        <span>${esc(f.label)}${f.hint ? `<span class="small">${esc(f.hint)}</span>` : ''}</span></label>`;
    }
    if (f.type === 'select') {
      return `<label>${esc(f.label)}<select name="${f.name}" ${req}>${f.options
        .map(([ov, ol]) => `<option value="${esc(ov)}" ${String(ov) === String(v) ? 'selected' : ''}>${esc(ol)}</option>`)
        .join('')}</select></label>`;
    }
    if (f.type === 'textarea') {
      return `<label style="grid-column:1/-1">${esc(f.label)}<textarea name="${f.name}">${esc(v)}</textarea></label>`;
    }
    const dir = f.dir ? `dir="${f.dir}"` : '';
    return `<label>${esc(f.label)}<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${req} ${dir}
      ${f.type === 'number' ? 'step="any" min="0"' : ''}>${f.hint ? `<span class="small">${esc(f.hint)}</span>` : ''}</label>`;
  }

  function changePasswordDialog() {
    formDialog(t('change_password'), [
      { name: 'current', label: t('current_password'), type: 'password', required: true },
      { name: 'password', label: t('new_password'), type: 'password', required: true },
    ], (d) => api('POST', '/api/me/password', d));
  }

  // ---------- routing ----------
  const pages = { dashboard, stock, new: newTxn, history, reports, sections, items, users };
  window.addEventListener('hashchange', route);
  function route() {
    if (!S.user) return;
    const [, name = 'dashboard', query = ''] = location.hash.match(/^#\/([^?]*)\??(.*)$/) || [];
    const page = pages[name] || dashboard;
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + name));
    $('#nav').classList.remove('open');
    main.innerHTML = '';
    const missing = !can('can_view') ? 'err_no_access' : page === newTxn && !can('can_add') ? 'err_no_permission' : '';
    if (missing) { main.innerHTML = `<p class="error">${esc(t(missing))}</p>`; return; }
    Promise.resolve(page(new URLSearchParams(query))).catch((e) => {
      main.innerHTML = `<p class="error">${esc(errText(e))}</p>`;
    });
  }

  function table(headers, rows, opts = {}) {
    if (!rows.length) return `<p class="muted">${esc(t('none'))}</p>`;
    return `<div class="table-wrap"><table><thead><tr>${headers
      .map((h) => `<th class="${h.num ? 'num' : ''}">${esc(h.label)}</th>`).join('')}</tr></thead><tbody>${rows
      .map((r) => `<tr class="${opts.rowClass ? opts.rowClass(r) : ''}">${headers
        .map((h) => `<td class="${h.num ? 'num' : ''} ${h.wrap ? 'wrap' : ''}">${h.html ? h.html(r) : esc(h.get(r))}</td>`).join('')}</tr>`)
      .join('')}</tbody></table></div>`;
  }

  const sectionLabel = (code, obj, prefix) =>
    code ? `${esc(code)} · ${esc(nm(obj, prefix))}` : `<span class="muted">${esc(t('outside'))}</span>`;

  const txnHeaders = () => [
    { label: '#', get: (r) => r.id },
    { label: t('date'), get: (r) => fmtDate(r.created_at) },
    { label: t('type'), html: (r) => typeBadge(r.type) + (r.cancelled_at ? ' ' + cancelledBadge() : '') },
    { label: t('item'), html: (r) => `${esc(nm(r, 'item_name'))} <span class="muted small">${esc(r.sku)}</span>` },
    { label: t('quantity'), num: true, html: (r) => `<bdi>${esc(fmtNum(r.quantity))} ${esc(r.unit)}</bdi>` },
    { label: t('from_section'), html: (r) => sectionLabel(r.from_code, r, 'from_name') },
    { label: t('to_section'), html: (r) => sectionLabel(r.to_code, r, 'to_name') },
    { label: t('reference'), get: (r) => r.reference },
    { label: t('note'), wrap: true, get: (r) => r.note },
    { label: t('user'), get: (r) => r.full_name || r.username },
  ];
  const cancelledRow = { rowClass: (r) => (r.cancelled_at ? 'cancelled' : '') };

  // ---------- pages ----------
  async function dashboard() {
    const d = await api('GET', '/api/dashboard');
    main.innerHTML = `<h2>${esc(t('nav_dashboard'))}</h2>
      <div class="stats">
        <div class="stat"><div class="v">${fmtNum(d.sections)}</div><div class="l">${esc(t('sections'))}</div></div>
        <div class="stat"><div class="v">${fmtNum(d.items)}</div><div class="l">${esc(t('items'))}</div></div>
        <div class="stat"><div class="v">${fmtNum(d.total_qty)}</div><div class="l">${esc(t('total_qty'))}</div></div>
        <div class="stat"><div class="v">${fmtNum(d.today_txns)}</div><div class="l">${esc(t('today_txns'))}</div></div>
      </div>
      <div class="grid2">
        <div class="card"><h3>${esc(t('stock_by_section'))}</h3>${table([
          { label: t('section'), html: (r) => `<a href="#/stock?section_id=${r.id}">${esc(r.code)} · ${esc(nm(r))}</a>` },
          { label: t('item_count'), num: true, get: (r) => fmtNum(r.item_count) },
          { label: t('total_qty'), num: true, get: (r) => fmtNum(r.total_qty) },
        ], d.by_section)}</div>
        <div class="card"><h3>${esc(t('low_stock'))}</h3>${table([
          { label: t('item'), html: (r) => `${esc(nm(r))} <span class="muted small">${esc(r.sku)}</span>` },
          { label: t('quantity'), num: true, html: (r) => `<bdi>${esc(fmtNum(r.total))} ${esc(r.unit)}</bdi>` },
          { label: t('min_qty'), num: true, get: (r) => fmtNum(r.min_qty) },
        ], d.low_stock)}</div>
      </div>
      <div class="card"><h3>${esc(t('recent_txns'))}</h3>${table(txnHeaders().slice(0, 8), d.recent, cancelledRow)}
        <p><a href="#/history">${esc(t('nav_history'))}</a></p></div>`;
  }

  async function loadLookups() {
    const [secs, its] = await Promise.all([api('GET', '/api/sections'), api('GET', '/api/items')]);
    return { secs, its };
  }
  const sectionOptions = (secs, sel, blank = t('all')) =>
    `<option value="">${esc(blank)}</option>` +
    secs.map((s) => `<option value="${s.id}" ${String(s.id) === String(sel) ? 'selected' : ''}>${esc(s.code)} · ${esc(nm(s))}</option>`).join('');
  const itemOptions = (its, sel, blank = t('all')) =>
    `<option value="">${esc(blank)}</option>` +
    its.map((i) => `<option value="${i.id}" ${String(i.id) === String(sel) ? 'selected' : ''}>${esc(i.sku)} · ${esc(nm(i))}</option>`).join('');

  // Make text comparable: ignore case, Arabic diacritics and common spelling variants (أ/ا, ة/ه, ى/ي), Arabic digits.
  const normText = (v) => String(v ?? '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x0660)
    .trim();

  // Type-to-search item field. Matches every typed word against the code and both names.
  // Returns { el, value }; onChange runs when the chosen item changes.
  const PICKER_LIMIT = 50;
  let pickerSeq = 0;
  function itemPicker(its, itemId, onChange) {
    const listId = `picker-${++pickerSeq}`;
    const label = (i) => (i ? `${i.sku} · ${nm(i)}` : '');
    const index = its.map((item) => ({ item, sku: normText(item.sku), text: normText(`${item.sku} ${item.name_ar} ${item.name_en}`) }));
    let chosen = its.find((i) => String(i.id) === String(itemId)) || null;
    let matches = [];
    let active = -1;

    const el = document.createElement('div');
    el.className = 'picker';
    el.innerHTML = `<input type="text" class="picker-input" required autocomplete="off" role="combobox" aria-autocomplete="list"
        aria-expanded="false" aria-controls="${listId}" aria-label="${esc(t('item'))}" placeholder="${esc(t('search_item'))}">
      <div class="picker-list hidden" id="${listId}" role="listbox"></div>`;
    const input = $('input', el);
    const list = $('.picker-list', el);
    input.value = label(chosen);

    const isOpen = () => !list.classList.contains('hidden');
    function setActive(n) {
      active = n;
      [...list.querySelectorAll('.picker-opt')].forEach((o, k) => {
        o.classList.toggle('active', k === n);
        o.setAttribute('aria-selected', k === n);
        if (k === n) o.scrollIntoView({ block: 'nearest' });
      });
      if (n >= 0) input.setAttribute('aria-activedescendant', `${listId}-${n}`);
      else input.removeAttribute('aria-activedescendant');
    }
    function open(query) {
      const q = normText(query);
      const words = q.split(/\s+/).filter(Boolean);
      const rank = (x) => (x.sku === q ? 0 : x.sku.startsWith(q) ? 1 : 2);
      const found = index.filter((x) => words.every((w) => x.text.includes(w)));
      if (q) found.sort((a, b) => rank(a) - rank(b));
      matches = found.slice(0, PICKER_LIMIT).map((x) => x.item);
      list.innerHTML = matches.map((i, k) =>
        `<div class="picker-opt" role="option" id="${listId}-${k}" data-k="${k}">${esc(nm(i))} <bdi class="muted small">${esc(i.sku)}</bdi></div>`).join('') +
        (!found.length ? `<div class="picker-msg">${esc(t('no_item_match'))}</div>` : '') +
        (found.length > PICKER_LIMIT ? `<div class="picker-msg">${esc(t('more_items', { n: fmtNum(found.length - PICKER_LIMIT) }))}</div>` : '');
      list.classList.remove('hidden');
      input.setAttribute('aria-expanded', 'true');
      setActive(q && matches.length ? 0 : -1);
    }
    function close() {
      list.classList.add('hidden');
      input.setAttribute('aria-expanded', 'false');
      setActive(-1);
    }
    function choose(item) {
      const changed = item !== chosen;
      chosen = item;
      input.value = label(chosen);
      close();
      if (changed) onChange();
    }

    input.onfocus = () => { input.select(); open(''); };
    input.onclick = () => { if (!isOpen()) open(''); };
    input.oninput = () => open(input.value);
    // Text that was typed but not picked never counts: go back to the last choice, or clear it if emptied.
    input.onblur = () => choose(input.value.trim() ? chosen : null);
    input.onkeydown = (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!isOpen()) return open('');
        if (!matches.length) return;
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setActive(active < 0 ? (step > 0 ? 0 : matches.length - 1) : (active + step + matches.length) % matches.length);
      } else if (e.key === 'Enter' && isOpen()) {
        e.preventDefault(); // pick the item instead of submitting the form
        if (active >= 0) choose(matches[active]);
      } else if (e.key === 'Escape' && isOpen()) {
        e.preventDefault();
        choose(chosen);
      }
    };
    list.onmousedown = (e) => e.preventDefault(); // keep focus so blur does not close the list first
    list.onclick = (e) => {
      const opt = e.target.closest('.picker-opt');
      if (opt) choose(matches[opt.dataset.k]);
    };
    return { el, get value() { return chosen ? String(chosen.id) : ''; } };
  }

  async function stock(qs) {
    const { secs, its } = await loadLookups();
    const sectionId = qs.get('section_id') || '';
    const itemId = qs.get('item_id') || '';
    const q = qs.get('q') || '';
    const rows = await api('GET', `/api/stock?${new URLSearchParams({ section_id: sectionId, item_id: itemId, q })}`);
    main.innerHTML = `<h2>${esc(t('nav_stock'))}</h2>
      <form class="toolbar" id="f">
        <label>${esc(t('section'))}<select name="section_id">${sectionOptions(secs, sectionId)}</select></label>
        <label>${esc(t('item'))}<select name="item_id">${itemOptions(its, itemId)}</select></label>
        <label>${esc(t('search'))}<input name="q" value="${esc(q)}"></label>
        <button class="btn">${esc(t('filter'))}</button>
        <a class="btn" href="#/reports?${new URLSearchParams({ kind: 'stock', section_id: sectionId })}">${esc(t('print_stock'))}</a>
      </form>
      <div class="card">${table([
        { label: t('section'), html: (r) => `${esc(r.section_code)} · ${esc(nm(r, 'section_name'))}` },
        { label: t('sku'), get: (r) => r.sku },
        { label: t('item'), get: (r) => nm(r, 'item_name') },
        { label: t('quantity'), num: true, html: (r) => `<b>${esc(fmtNum(r.quantity))}</b>` },
        { label: t('unit'), get: (r) => r.unit },
        { label: '', html: (r) => `<a href="#/history?section_id=${r.section_id}&item_id=${r.item_id}">${esc(t('nav_history'))}</a>
            ${can('can_add') ? `· <a href="#/new?type=transfer&from=${r.section_id}&item=${r.item_id}">${esc(t('t_transfer'))}</a>` : ''}` },
      ], rows)}</div>`;
    $('#f').onsubmit = (e) => {
      e.preventDefault();
      location.hash = '#/stock?' + new URLSearchParams(new FormData(e.target));
    };
  }

  async function newTxn(qs) {
    const { secs, its } = await loadLookups();
    let type = ['receive', 'issue', 'transfer', 'adjust'].includes(qs.get('type')) ? qs.get('type') : 'receive';
    const preItem = qs.get('item') || '';
    let stockMap = {};

    main.innerHTML = `<h2>${esc(t('nav_new'))}</h2>
      <div class="types">${['receive', 'issue', 'transfer', 'adjust'].map((k) =>
        `<button type="button" class="type-opt" data-type="${k}"><b>${esc(t('t_' + k))}</b><span>${esc(t('d_' + k))}</span></button>`).join('')}</div>
      <form class="card" id="tf">
        <div class="form-grid">
          <label id="dir-wrap">${esc(t('direction'))}<select name="direction">
            <option value="increase">${esc(t('increase'))}</option><option value="decrease">${esc(t('decrease'))}</option></select></label>
          <label id="from-wrap">${esc(t('from_section'))}<select name="from_section_id">${sectionOptions(secs, qs.get('from'), t('choose'))}</select></label>
          <label id="to-wrap">${esc(t('to_section'))}<select name="to_section_id">${sectionOptions(secs, qs.get('to'), t('choose'))}</select></label>
          <label>${esc(t('reference'))}<input name="reference"></label>
        </div>
        <table class="lines"><thead><tr><th>${esc(t('item'))}</th><th>${esc(t('quantity'))}</th><th>${esc(t('available'))}</th><th></th></tr></thead>
          <tbody id="lines"></tbody></table>
        <button type="button" class="btn small" id="add-line">+ ${esc(t('add_line'))}</button>
        <div class="form-grid" style="margin-top:12px"><label style="grid-column:1/-1">${esc(t('note'))}<textarea name="note"></textarea></label></div>
        <p class="error" id="t-error"></p>
        <button class="btn primary">${esc(t('submit'))}</button>
        <span id="after-save"></span>
      </form>`;

    const form = $('#tf');
    const linesEl = $('#lines');
    const sourceSection = () => {
      if (type === 'issue' || type === 'transfer') return form.from_section_id.value;
      if (type === 'adjust' && form.direction.value === 'decrease') return form.from_section_id.value;
      return '';
    };
    async function refreshStock() {
      const sec = sourceSection();
      stockMap = {};
      if (sec) {
        const rows = await api('GET', `/api/stock?section_id=${sec}`);
        rows.forEach((r) => (stockMap[r.item_id] = r.quantity));
      }
      linesEl.querySelectorAll('tr').forEach(updateAvail);
    }
    function updateAvail(tr) {
      const id = tr.picker.value;
      const cell = tr.querySelector('.avail');
      cell.textContent = sourceSection() && id ? fmtNum(stockMap[id] || 0) : '';
    }
    function addLine(itemId = '') {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="item-cell"></td>
        <td><input type="number" class="qty" step="any" min="0" required></td>
        <td class="avail muted"></td>
        <td><button type="button" class="btn small danger">${esc(t('remove'))}</button></td>`;
      tr.picker = itemPicker(its, itemId, () => updateAvail(tr));
      tr.querySelector('.item-cell').appendChild(tr.picker.el);
      tr.querySelector('button').onclick = () => { if (linesEl.children.length > 1) tr.remove(); };
      linesEl.appendChild(tr);
      updateAvail(tr);
    }
    function setType(k) {
      type = k;
      document.querySelectorAll('.type-opt').forEach((b) => b.classList.toggle('sel', b.dataset.type === k));
      const dec = form.direction.value === 'decrease';
      $('#dir-wrap').classList.toggle('hidden', k !== 'adjust');
      $('#from-wrap').classList.toggle('hidden', !(k === 'issue' || k === 'transfer' || (k === 'adjust' && dec)));
      $('#to-wrap').classList.toggle('hidden', !(k === 'receive' || k === 'transfer' || (k === 'adjust' && !dec)));
      refreshStock();
    }
    document.querySelectorAll('.type-opt').forEach((b) => (b.onclick = () => setType(b.dataset.type)));
    form.direction.onchange = () => setType(type);
    form.from_section_id.onchange = refreshStock;
    $('#add-line').onclick = () => addLine();
    addLine(preItem);
    setType(type);

    form.onsubmit = async (e) => {
      e.preventDefault();
      $('#t-error').textContent = '';
      const lines = [...linesEl.querySelectorAll('tr')].map((tr) => ({
        item_id: tr.picker.value,
        quantity: tr.querySelector('.qty').value,
      }));
      const body = {
        type, lines, direction: form.direction.value,
        reference: form.reference.value, note: form.note.value,
        from_section_id: $('#from-wrap').classList.contains('hidden') ? null : form.from_section_id.value,
        to_section_id: $('#to-wrap').classList.contains('hidden') ? null : form.to_section_id.value,
      };
      try {
        const saved = await api('POST', '/api/transactions', body);
        toast(t('txn_saved'));
        $('#after-save').innerHTML = type === 'adjust'
          ? `<a class="btn" href="#/reports?kind=adjust&txn_id=${saved.ids[0]}">${esc(t('print_adjust'))}</a>` : '';
        form.reference.value = ''; form.note.value = '';
        linesEl.innerHTML = ''; addLine();
        refreshStock();
      } catch (err) {
        let msg = errText(err);
        if (err.detail && err.detail.item_id) {
          const it = its.find((i) => i.id === err.detail.item_id);
          if (it) msg = `${it.sku} · ${nm(it)}: ${msg}`;
        }
        $('#t-error').textContent = msg;
      }
    };
  }

  async function history(qs) {
    const { secs, its } = await loadLookups();
    const f = {
      type: qs.get('type') || '', section_id: qs.get('section_id') || '', item_id: qs.get('item_id') || '',
      from: qs.get('from') || '', to: qs.get('to') || '', q: qs.get('q') || '',
    };
    const limit = 50;
    const offset = parseInt(qs.get('offset'), 10) || 0;
    const data = await api('GET', `/api/transactions?${new URLSearchParams({ ...f, limit, offset })}`);
    const typeOpts = ['', 'receive', 'issue', 'transfer', 'adjust']
      .map((k) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${esc(k ? t('t_' + k) : t('all'))}</option>`).join('');
    // Next to the type, so it needs no sideways scrolling: who cancelled the transaction and why, or the actions this user may take on it.
    const actionCol = { label: '', wrap: true, html: (r) => (r.cancelled_at
      ? `<span class="small">${esc(t('cancelled_info', { user: r.cancelled_by_name || '', date: fmtDate(r.cancelled_at) }))}${r.cancel_reason ? `<br>${esc(r.cancel_reason)}` : ''}</span>`
      : [can('can_edit') && `<button class="link" data-edit="${r.id}">${esc(t('edit'))}</button>`,
        can('can_cancel') && `<button class="link danger" data-cancel="${r.id}">${esc(t('cancel_txn'))}</button>`].filter(Boolean).join(' · ')) };
    main.innerHTML = `<h2>${esc(t('nav_history'))}</h2>
      <form class="toolbar" id="f">
        <label>${esc(t('type'))}<select name="type">${typeOpts}</select></label>
        <label>${esc(t('section'))}<select name="section_id">${sectionOptions(secs, f.section_id)}</select></label>
        <label>${esc(t('item'))}<select name="item_id">${itemOptions(its, f.item_id)}</select></label>
        <label>${esc(t('date_from'))}<input type="date" name="from" value="${esc(f.from)}"></label>
        <label>${esc(t('date_to'))}<input type="date" name="to" value="${esc(f.to)}"></label>
        <label>${esc(t('search'))}<input name="q" value="${esc(f.q)}"></label>
        <button class="btn">${esc(t('filter'))}</button>
        <button type="button" class="btn" id="csv">${esc(t('export_csv'))}</button>
      </form>
      <div class="card">${table([...txnHeaders().slice(0, 3), actionCol, ...txnHeaders().slice(3)], data.rows, cancelledRow)}
        <div class="pager">
          <span class="muted">${data.total ? `${offset + 1}–${offset + data.rows.length} ${esc(t('of'))} ${data.total}` : ''}</span>
          <button class="btn small" id="prev" ${offset ? '' : 'disabled'}>${esc(t('prev'))}</button>
          <button class="btn small" id="next" ${offset + limit < data.total ? '' : 'disabled'}>${esc(t('next'))}</button>
        </div></div>`;
    const rowOf = (id) => data.rows.find((r) => r.id == id);
    main.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => {
      const r = rowOf(b.dataset.edit);
      formDialog(t('edit_txn_title', { id: r.id }), [
        { name: 'reference', label: t('reference'), value: r.reference },
        { name: 'note', label: t('note'), value: r.note, type: 'textarea' },
      ], (d) => api('PUT', `/api/transactions/${r.id}`, d));
      $('#dlg-error').insertAdjacentHTML('beforebegin', `<p class="muted small">${esc(t('edit_txn_hint'))}</p>`);
    }));
    main.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => {
      const r = rowOf(b.dataset.cancel);
      formDialog(t('cancel_txn_title', { id: r.id }), [{ name: 'reason', label: t('cancel_reason'), type: 'textarea' }],
        (d) => api('POST', `/api/transactions/${r.id}/cancel`, d), { saveLabel: t('confirm_cancel'), closeLabel: t('back') });
      $('#dlg-error').insertAdjacentHTML('beforebegin', `<p><b>${esc(nm(r, 'item_name'))} · <bdi>${esc(fmtNum(r.quantity))} ${esc(r.unit)}</bdi></b></p>
        <p class="muted small">${esc(t('cancel_txn_hint'))}</p>`);
    }));
    const go = (o) => (location.hash = '#/history?' + new URLSearchParams({ ...f, offset: o }));
    $('#f').onsubmit = (e) => {
      e.preventDefault();
      location.hash = '#/history?' + new URLSearchParams(new FormData(e.target));
    };
    $('#prev').onclick = () => go(Math.max(offset - limit, 0));
    $('#next').onclick = () => go(offset + limit);
    $('#csv').onclick = async () => {
      // fetch with the token, then download the blob
      const res = await fetch(`/api/transactions.csv?${new URLSearchParams({ ...f, lang: S.lang })}`, {
        headers: { Authorization: 'Bearer ' + S.token },
      });
      if (!res.ok) return toast(t('err_server'), true);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = 'transactions.csv'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
  }

  // ---------- printable reports ----------
  // A local calendar day as an exact instant (add = 1 gives the end of that day).
  function dayStart(day, add = 0) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    return m ? new Date(+m[1], m[2] - 1, +m[3] + add).toISOString() : '';
  }
  const fmtDay = (day) => new Date(dayStart(day)).toLocaleDateString(locale(), { dateStyle: 'medium' });
  const periodText = (f) => (f.from || f.to
    ? `${f.from ? fmtDay(f.from) : t('from_start')} – ${f.to ? fmtDay(f.to) : t('until_now')}` : t('all'));
  const signed = (n) => `<bdi dir="ltr">${n > 0 ? '+' : ''}${esc(fmtNum(n))}</bdi>`;

  // The part of the page that is printed: title, who/when/filters, then the body.
  function sheet(title, meta, body, { wide, sign } = {}) {
    const info = [...meta, [t('printed_at'), fmtDate(new Date())], [t('printed_by'), S.user.full_name || S.user.username]];
    return `<div class="card sheet ${wide ? 'wide' : ''}">
      <div class="sheet-head"><span class="muted">${esc(t('app_name'))}</span><h2>${esc(title)}</h2>
        <div class="sheet-meta">${info.map(([k, v]) => `<span><span class="muted">${esc(k)}:</span> <b><bdi>${esc(v)}</bdi></b></span>`).join('')}</div></div>
      ${body}
      ${sign ? `<div class="signs">${['sign_prepared', 'sign_keeper', 'sign_approved'].map((k) => `<div>${esc(t(k))}</div>`).join('')}</div>` : ''}
    </div>`;
  }

  let printWhenReady = false;
  async function reports(qs) {
    const printNow = printWhenReady;
    printWhenReady = false;
    const kind = ['stock', 'movement', 'adjust'].includes(qs.get('kind')) ? qs.get('kind') : 'stock';
    const get = (k) => qs.get(k) || '';
    const f = { section_id: get('section_id'), item_id: get('item_id'), from: get('from'), to: get('to'), count: get('count'), txn_id: get('txn_id') };
    const [secs, its] = await Promise.all([api('GET', '/api/sections?all=1'), api('GET', '/api/items?all=1')]);
    const secName = (id) => { const s = secs.find((x) => String(x.id) === id); return s ? `${s.code} · ${nm(s)}` : t('all_sections'); };
    const range = { from: dayStart(f.from), to: dayStart(f.to, 1) };
    let html = '';

    if (kind === 'stock') html = await stockSheet();
    else if (kind === 'movement') html = f.item_id ? await movementSheet() : `<p class="muted">${esc(t('pick_item'))}</p>`;
    else html = await adjustSheet();

    async function stockSheet() {
      const totals = f.section_id === 'totals';
      const blank = f.count ? [{ label: t('counted_qty'), html: () => '' }, { label: t('difference'), html: () => '' }] : [];
      const cols = (name) => [
        { label: t('sku'), get: (r) => r.sku },
        { label: t('item'), wrap: true, get: (r) => nm(r, name) },
        { label: t('unit'), get: (r) => r.unit },
        { label: t('quantity'), num: true, get: (r) => fmtNum(r.quantity) },
        ...(totals ? [{ label: t('min_qty'), num: true, get: (r) => (r.min_qty > 0 ? fmtNum(r.min_qty) : '') },
          { label: t('status'), get: (r) => (r.min_qty > 0 && r.quantity <= r.min_qty ? t('below_min') : '') }] : []),
        ...blank,
      ];
      let body, n;
      if (totals) {
        const rows = its.filter((i) => i.active || i.total_qty > 0).map((i) => ({ ...i, quantity: i.total_qty }));
        n = rows.length;
        body = table(cols('name'), rows);
      } else {
        const rows = await api('GET', `/api/stock?${new URLSearchParams({ section_id: f.section_id })}`);
        n = new Set(rows.map((r) => r.item_id)).size;
        const groups = new Map();
        rows.forEach((r) => groups.set(r.section_id, [...(groups.get(r.section_id) || []), r]));
        body = [...groups.values()].map((g) =>
          `<h3>${esc(g[0].section_code)} · ${esc(nm(g[0], 'section_name'))}</h3>${table(cols('item_name'), g)}`).join('') || table([], []);
      }
      return sheet(t('rt_stock'), [[t('section'), totals ? t('all_totals') : secName(f.section_id)], [t('line_count'), fmtNum(n)]], body, { sign: !!f.count });
    }

    async function movementSheet() {
      const d = await api('GET', `/api/reports/movement?${new URLSearchParams({ item_id: f.item_id, section_id: f.section_id, ...range })}`);
      const qty = (k) => ({ label: t(k), num: true, get: (r) => (r[k] ? fmtNum(r[k]) : '') });
      const line = (label, bal, tot = {}) => ({ label, sum: true, qty_in: tot.in, qty_out: tot.out, qty_moved: tot.moved, balance: bal });
      const cell = (fn) => (r) => (r.sum ? '' : fn(r));
      const body = table([
        { label: t('date'), html: (r) => `<span class="date">${esc(r.sum ? r.label : fmtDate(r.created_at))}</span>` },
        { label: t('type'), html: cell((r) => typeBadge(r.type) + (r.reversal ? ` <span class="badge off">${esc(t('reversal', { id: r.id }))}</span>` : '')) },
        { label: t('from_section'), html: cell((r) => sectionLabel(r.from_code, r, 'from_name')) },
        { label: t('to_section'), html: cell((r) => sectionLabel(r.to_code, r, 'to_name')) },
        qty('qty_in'), qty('qty_out'), ...(f.section_id ? [] : [qty('qty_moved')]),
        { label: t('balance'), num: true, html: (r) => (r.balance === undefined ? '' : `<b>${esc(fmtNum(r.balance))}</b>`) },
        { label: t('reference'), get: (r) => r.reference },
        { label: t('note'), wrap: true, get: (r) => r.note },
        { label: t('user'), get: (r) => r.full_name || r.username },
      ], [line(t('opening_balance'), d.opening), ...d.rows, line(t('totals'), undefined, d.totals), line(t('closing_balance'), d.closing)],
      { rowClass: (r) => (r.sum ? 'sum' : '') });
      return sheet(t('rt_movement'), [[t('item'), `${d.item.sku} · ${nm(d.item)}`], [t('unit'), d.item.unit],
        [t('section'), secName(f.section_id)], [t('period'), periodText(f)]], body, { wide: true });
    }

    async function adjustSheet() {
      const one = !!f.txn_id;
      const rows = await api('GET', `/api/reports/adjustments?${new URLSearchParams(one ? { txn_id: f.txn_id } : { section_id: f.section_id, ...range })}`);
      const secOf = (r) => (r.to_code ? `${r.to_code} · ${nm(r, 'to_name')}` : `${r.from_code} · ${nm(r, 'from_name')}`);
      const body = table([
        ...(one ? [] : [{ label: t('date'), html: (r) => `<span class="date">${esc(fmtDate(r.created_at))}</span>` }, { label: t('section'), get: secOf }]),
        { label: t('sku'), get: (r) => r.sku },
        { label: t('item'), wrap: true, get: (r) => nm(r, 'item_name') },
        { label: t('unit'), get: (r) => r.unit },
        { label: t('qty_before'), num: true, get: (r) => fmtNum(r.before) },
        { label: t('difference'), num: true, html: (r) => signed(r.change) },
        { label: t('qty_after'), num: true, html: (r) => `<b>${esc(fmtNum(r.after))}</b>` },
        ...(one ? [] : [
          { label: t('reference'), get: (r) => r.reference },
          { label: t('note'), wrap: true, get: (r) => r.note },
          { label: t('user'), get: (r) => r.full_name || r.username },
        ]),
      ], rows);
      // One link per saved adjustment, on screen only.
      const docs = one ? [] : [...new Map(rows.map((r) => [`${r.created_at}|${r.user_id}`, r])).values()].reverse();
      const links = docs.length ? `<div class="card no-print"><h3>${esc(t('print_adjust'))}</h3>${table([
        { label: t('date'), get: (r) => fmtDate(r.created_at) },
        { label: t('section'), get: secOf },
        { label: t('reference'), get: (r) => r.reference },
        { label: '', html: (r) => `<a href="#/reports?kind=adjust&txn_id=${r.id}">${esc(t('print_adjust'))}</a>` },
      ], docs)}</div>` : '';
      const r = rows[0];
      const meta = one
        ? [['#', String(r.id)], [t('date'), fmtDate(r.created_at)], [t('section'), secOf(r)], [t('user'), r.full_name || r.username || ''],
          ...(r.reference ? [[t('reference'), r.reference]] : []), ...(r.note ? [[t('note'), r.note]] : [])]
        : [[t('section'), secName(f.section_id)], [t('period'), periodText(f)]];
      return sheet(t(one ? 'rt_adjust_one' : 'rt_adjust'), meta, body, { wide: !one, sign: true }) + links;
    }

    const sectionField = kind === 'stock'
      ? `<select name="section_id"><option value="">${esc(t('all_by_section'))}</option>
          <option value="totals" ${f.section_id === 'totals' ? 'selected' : ''}>${esc(t('all_totals'))}</option>${
          sectionOptions(secs, f.section_id).replace(/^<option.*?<\/option>/, '')}</select>`
      : `<select name="section_id">${sectionOptions(secs, f.section_id, t('all_sections'))}</select>`;
    main.innerHTML = `<h2 class="no-print">${esc(t('nav_reports'))}</h2>
      <div class="tabs no-print">${['stock', 'movement', 'adjust'].map((k) =>
        `<a href="#/reports?kind=${k}" class="${k === kind ? 'sel' : ''}">${esc(t('r_' + k))}</a>`).join('')}</div>
      <form class="toolbar no-print" id="f">
        ${kind === 'movement' ? `<label id="item-field">${esc(t('item'))}</label>` : ''}
        <label>${esc(t('section'))}${sectionField}</label>
        ${kind === 'stock'
          ? `<label class="check"><input type="checkbox" name="count" value="1" ${f.count ? 'checked' : ''}> ${esc(t('count_columns'))}</label>`
          : `<label>${esc(t('date_from'))}<input type="date" name="from" value="${esc(f.from)}"></label>
             <label>${esc(t('date_to'))}<input type="date" name="to" value="${esc(f.to)}"></label>`}
        <button class="btn">${esc(t('show'))}</button>
        <button class="btn primary" value="print">${esc(t('print'))}</button>
      </form>${html}`;

    const form = $('#f');
    let picker = null;
    if (kind === 'movement') {
      picker = itemPicker(its, f.item_id, () => { if (picker.value) form.requestSubmit(); });
      $('#item-field').appendChild(picker.el);
    }
    const query = () => {
      const q = new URLSearchParams({ kind, ...(picker ? { item_id: picker.value } : {}) });
      for (const [k, v] of new FormData(form)) if (v) q.set(k, v);
      return q.toString();
    };
    const shown = query();
    let touched = false; // a single adjustment stays on screen until a filter is changed
    form.onchange = () => { touched = true; };
    form.onsubmit = (e) => {
      e.preventDefault();
      const wantPrint = !!e.submitter && e.submitter.value === 'print';
      const same = query() === shown && !(f.txn_id && (touched || !wantPrint));
      // Changed filters are applied first, so the paper always matches what was asked for.
      if (same) { if (wantPrint) window.print(); return; }
      printWhenReady = wantPrint;
      location.hash = '#/reports?' + query();
    };
    if (printNow) window.print();
  }

  // Edit and activate / deactivate buttons for a section or item row, as far as this user may.
  const rowActions = (r) =>
    (can('can_edit') ? ` · <button class="link" data-edit="${r.id}">${esc(t('edit'))}</button>` : '') +
    (can('can_cancel') ? ` · <button class="link" data-toggle="${r.id}">${esc(t(r.active ? 'deactivate' : 'activate'))}</button>` : '');
  function wireRows(kind, rows, edit) {
    const find = (id) => rows.find((r) => r.id == id);
    if ($('#add')) $('#add').onclick = () => edit();
    main.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => edit(find(b.dataset.edit))));
    main.querySelectorAll('[data-toggle]').forEach((b) => (b.onclick = async () => {
      try {
        await api('POST', `/api/${kind}/${b.dataset.toggle}/active`, { active: !find(b.dataset.toggle).active });
        toast(t('saved'));
        route();
      } catch (e) { toast(errText(e), true); }
    }));
  }

  async function sections(qs) {
    const all = qs.get('all') === '1';
    const rows = await api('GET', '/api/sections' + (all ? '?all=1' : ''));
    const edit = (s = {}) => formDialog(s.id ? t('edit') : t('add'), [
      { name: 'code', label: t('code'), value: s.code, required: true, dir: 'ltr' },
      { name: 'name_ar', label: t('name_ar'), value: s.name_ar, required: true, dir: 'rtl' },
      { name: 'name_en', label: t('name_en'), value: s.name_en, required: true, dir: 'ltr' },
      { name: 'description', label: t('description'), value: s.description, type: 'textarea' },
    ], (d) => api(s.id ? 'PUT' : 'POST', '/api/sections' + (s.id ? '/' + s.id : ''), d));

    main.innerHTML = `<h2>${esc(t('nav_sections'))}</h2>
      <div class="toolbar">
        ${can('can_add') ? `<button class="btn primary" id="add">+ ${esc(t('add'))}</button>` : ''}
        <label class="check"><input type="checkbox" id="all" ${all ? 'checked' : ''}> ${esc(t('show_inactive'))}</label>
      </div>
      <div class="card">${table([
        { label: t('code'), get: (r) => r.code },
        { label: t('name_ar'), get: (r) => r.name_ar },
        { label: t('name_en'), get: (r) => r.name_en },
        { label: t('description'), wrap: true, get: (r) => r.description },
        { label: t('item_count'), num: true, get: (r) => fmtNum(r.item_count) },
        { label: t('total_qty'), num: true, get: (r) => fmtNum(r.total_qty) },
        { label: t('status'), html: (r) => (r.active ? '' : `<span class="badge off">${esc(t('inactive'))}</span>`) },
        { label: '', html: (r) => `<a href="#/stock?section_id=${r.id}">${esc(t('nav_stock'))}</a>` +
            rowActions(r) },
      ], rows)}</div>`;
    $('#all').onchange = (e) => (location.hash = '#/sections' + (e.target.checked ? '?all=1' : ''));
    wireRows('sections', rows, edit);
  }

  async function items(qs) {
    const all = qs.get('all') === '1';
    const q = qs.get('q') || '';
    const rows = await api('GET', '/api/items?' + new URLSearchParams({ all: all ? '1' : '', q }));
    const edit = (s = {}) => formDialog(s.id ? t('edit') : t('add'), [
      { name: 'sku', label: t('sku'), value: s.sku, required: true, dir: 'ltr' },
      { name: 'name_ar', label: t('name_ar'), value: s.name_ar, required: true, dir: 'rtl' },
      { name: 'name_en', label: t('name_en'), value: s.name_en, required: true, dir: 'ltr' },
      { name: 'unit', label: t('unit'), value: s.unit || 'pcs' },
      { name: 'min_qty', label: t('min_qty'), value: s.min_qty ?? 0, type: 'number' },
    ], (d) => api(s.id ? 'PUT' : 'POST', '/api/items' + (s.id ? '/' + s.id : ''), d));

    main.innerHTML = `<h2>${esc(t('nav_items'))}</h2>
      <form class="toolbar" id="f">
        ${can('can_add') ? `<button type="button" class="btn primary" id="add">+ ${esc(t('add'))}</button>` : ''}
        <label>${esc(t('search'))}<input name="q" value="${esc(q)}"></label>
        <button class="btn">${esc(t('search'))}</button>
        <label class="check"><input type="checkbox" name="all" value="1" ${all ? 'checked' : ''}> ${esc(t('show_inactive'))}</label>
      </form>
      <div class="card">${table([
        { label: t('sku'), get: (r) => r.sku },
        { label: t('name_ar'), get: (r) => r.name_ar },
        { label: t('name_en'), get: (r) => r.name_en },
        { label: t('unit'), get: (r) => r.unit },
        { label: t('total_qty'), num: true, get: (r) => fmtNum(r.total_qty) },
        { label: t('min_qty'), num: true, get: (r) => fmtNum(r.min_qty) },
        { label: t('status'), html: (r) => (!r.active ? `<span class="badge off">${esc(t('inactive'))}</span>`
            : r.min_qty > 0 && r.total_qty <= r.min_qty ? `<span class="badge warn">${esc(t('below_min'))}</span>` : '') },
        { label: '', html: (r) => `<a href="#/stock?item_id=${r.id}">${esc(t('nav_stock'))}</a>
            · <a href="#/reports?kind=movement&item_id=${r.id}">${esc(t('movement_report'))}</a>` +
            rowActions(r) },
      ], rows)}</div>`;
    $('#f').onsubmit = (e) => { e.preventDefault(); location.hash = '#/items?' + new URLSearchParams(new FormData(e.target)); };
    $('#f [name=all]').onchange = () => $('#f').requestSubmit();
    wireRows('items', rows, edit);
  }

  async function users() {
    if (!isAdmin()) { main.innerHTML = `<p class="error">${esc(t('err_forbidden'))}</p>`; return; }
    const rows = await api('GET', '/api/users');
    const roles = [['staff', t('role_staff')], ['admin', t('role_admin')]];
    const permField = (u, p) => ({ name: p, label: t(p), hint: t(p + '_hint'), type: 'checkbox',
      value: u.id ? u[p] : p === 'can_view' || p === 'can_add' });
    // Administrators have every permission, so the boxes only show for staff. Any permission includes view.
    const linkPerms = (form) => {
      const boxes = PERMS.map((p) => form.elements[p]);
      const show = () => boxes.forEach((x) => x.closest('label').classList.toggle('hidden', form.elements.role.value === 'admin'));
      form.elements.role.onchange = show;
      boxes.forEach((x, k) => (x.onchange = () => {
        if (k === 0 && !x.checked) boxes.forEach((o) => (o.checked = false));
        if (k > 0 && x.checked) boxes[0].checked = true;
      }));
      show();
    };
    const edit = (u = {}) => formDialog(u.id ? t('edit') : t('add'), [
      ...(u.id ? [] : [{ name: 'username', label: t('username'), required: true, dir: 'ltr' }]),
      { name: 'full_name', label: t('full_name'), value: u.full_name },
      { name: 'role', label: t('role'), type: 'select', value: u.role || 'staff', options: roles },
      ...PERMS.map((p) => permField(u, p)),
      { name: 'password', label: u.id ? t('new_password') : t('password'), type: 'password', required: !u.id,
        hint: u.id ? t('leave_blank_keep') : '' },
      ...(u.id ? [{ name: 'active', label: t('active'), value: u.active, type: 'checkbox' }] : []),
    ], (d) => api(u.id ? 'PUT' : 'POST', '/api/users' + (u.id ? '/' + u.id : ''), d), { onReady: linkPerms });

    main.innerHTML = `<h2>${esc(t('nav_users'))}</h2>
      <div class="toolbar"><button class="btn primary" id="add">+ ${esc(t('add'))}</button></div>
      <div class="card">${table([
        { label: t('username'), get: (r) => r.username },
        { label: t('full_name'), get: (r) => r.full_name },
        { label: t('role'), get: (r) => t('role_' + r.role) },
        { label: t('permissions'), get: (r) => (r.role === 'admin' ? t('all_perms')
          : PERMS.filter((p) => r[p]).map((p) => t(p)).join(t('list_sep')) || t('no_perms')) },
        { label: t('status'), html: (r) => (r.active ? '' : `<span class="badge off">${esc(t('inactive'))}</span>`) },
        { label: '', html: (r) => `<button class="link" data-edit="${r.id}">${esc(t('edit'))}</button>` },
      ], rows)}</div>`;
    $('#add').onclick = () => edit();
    main.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => edit(rows.find((r) => r.id == b.dataset.edit))));
  }

  // ---------- boot ----------
  applyLang();
  if (S.token) {
    api('GET', '/api/me').then(startApp).catch(() => logoutLocal());
  } else {
    showLogin();
  }
})();
