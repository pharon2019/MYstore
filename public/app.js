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
    route();
  }
  const isAdmin = () => S.user && S.user.role === 'admin';

  // ---------- dialog ----------
  // fields: [{ name, label, type, value, required, options:[[v,label]], hint }]
  function formDialog(title, fields, onSave) {
    const dlg = $('#dialog');
    const form = $('#dialog-form');
    form.innerHTML = `<h3>${esc(title)}</h3><div class="form-grid">${fields.map(fieldHtml).join('')}</div>
      <p class="error" id="dlg-error"></p>
      <div class="dialog-actions"><button type="button" class="btn" value="cancel" id="dlg-cancel">${esc(t('cancel'))}</button>
      <button class="btn primary" id="dlg-save">${esc(t('save'))}</button></div>`;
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
    dlg.showModal();
    const first = form.querySelector('input,select,textarea');
    if (first) first.focus();
  }
  function fieldHtml(f) {
    const v = f.value ?? '';
    const req = f.required ? 'required' : '';
    if (f.type === 'checkbox') {
      return `<label class="check"><input type="checkbox" name="${f.name}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>`;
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
  const pages = { dashboard, stock, new: newTxn, history, sections, items, users };
  window.addEventListener('hashchange', route);
  function route() {
    if (!S.user) return;
    const [, name = 'dashboard', query = ''] = location.hash.match(/^#\/([^?]*)\??(.*)$/) || [];
    const page = pages[name] || dashboard;
    document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + name));
    $('#nav').classList.remove('open');
    main.innerHTML = '';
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
    { label: t('type'), html: (r) => typeBadge(r.type) },
    { label: t('item'), html: (r) => `${esc(nm(r, 'item_name'))} <span class="muted small">${esc(r.sku)}</span>` },
    { label: t('quantity'), num: true, html: (r) => `<bdi>${esc(fmtNum(r.quantity))} ${esc(r.unit)}</bdi>` },
    { label: t('from_section'), html: (r) => sectionLabel(r.from_code, r, 'from_name') },
    { label: t('to_section'), html: (r) => sectionLabel(r.to_code, r, 'to_name') },
    { label: t('reference'), get: (r) => r.reference },
    { label: t('note'), wrap: true, get: (r) => r.note },
    { label: t('user'), get: (r) => r.full_name || r.username },
  ];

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
      <div class="card"><h3>${esc(t('recent_txns'))}</h3>${table(txnHeaders().slice(0, 8), d.recent)}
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
      </form>
      <div class="card">${table([
        { label: t('section'), html: (r) => `${esc(r.section_code)} · ${esc(nm(r, 'section_name'))}` },
        { label: t('sku'), get: (r) => r.sku },
        { label: t('item'), get: (r) => nm(r, 'item_name') },
        { label: t('quantity'), num: true, html: (r) => `<b>${esc(fmtNum(r.quantity))}</b>` },
        { label: t('unit'), get: (r) => r.unit },
        { label: '', html: (r) => `<a href="#/history?section_id=${r.section_id}&item_id=${r.item_id}">${esc(t('nav_history'))}</a>
            · <a href="#/new?type=transfer&from=${r.section_id}&item=${r.item_id}">${esc(t('t_transfer'))}</a>` },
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
        await api('POST', '/api/transactions', body);
        toast(t('txn_saved'));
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
      <div class="card">${table(txnHeaders(), data.rows)}
        <div class="pager">
          <span class="muted">${data.total ? `${offset + 1}–${offset + data.rows.length} ${esc(t('of'))} ${data.total}` : ''}</span>
          <button class="btn small" id="prev" ${offset ? '' : 'disabled'}>${esc(t('prev'))}</button>
          <button class="btn small" id="next" ${offset + limit < data.total ? '' : 'disabled'}>${esc(t('next'))}</button>
        </div></div>`;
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

  async function sections(qs) {
    const all = qs.get('all') === '1';
    const rows = await api('GET', '/api/sections' + (all ? '?all=1' : ''));
    const edit = (s = {}) => formDialog(s.id ? t('edit') : t('add'), [
      { name: 'code', label: t('code'), value: s.code, required: true, dir: 'ltr' },
      { name: 'name_ar', label: t('name_ar'), value: s.name_ar, required: true, dir: 'rtl' },
      { name: 'name_en', label: t('name_en'), value: s.name_en, required: true, dir: 'ltr' },
      { name: 'description', label: t('description'), value: s.description, type: 'textarea' },
      { name: 'active', label: t('active'), value: s.id ? s.active : true, type: 'checkbox' },
    ], (d) => api(s.id ? 'PUT' : 'POST', '/api/sections' + (s.id ? '/' + s.id : ''), d));

    main.innerHTML = `<h2>${esc(t('nav_sections'))}</h2>
      <div class="toolbar">
        ${isAdmin() ? `<button class="btn primary" id="add">+ ${esc(t('add'))}</button>` : ''}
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
            (isAdmin() ? ` · <button class="link" data-edit="${r.id}">${esc(t('edit'))}</button>` : '') },
      ], rows)}</div>`;
    if ($('#add')) $('#add').onclick = () => edit();
    $('#all').onchange = (e) => (location.hash = '#/sections' + (e.target.checked ? '?all=1' : ''));
    main.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => edit(rows.find((r) => r.id == b.dataset.edit))));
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
      { name: 'active', label: t('active'), value: s.id ? s.active : true, type: 'checkbox' },
    ], (d) => api(s.id ? 'PUT' : 'POST', '/api/items' + (s.id ? '/' + s.id : ''), d));

    main.innerHTML = `<h2>${esc(t('nav_items'))}</h2>
      <form class="toolbar" id="f">
        ${isAdmin() ? `<button type="button" class="btn primary" id="add">+ ${esc(t('add'))}</button>` : ''}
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
        { label: '', html: (r) => `<a href="#/stock?item_id=${r.id}">${esc(t('nav_stock'))}</a>` +
            (isAdmin() ? ` · <button class="link" data-edit="${r.id}">${esc(t('edit'))}</button>` : '') },
      ], rows)}</div>`;
    if ($('#add')) $('#add').onclick = () => edit();
    $('#f').onsubmit = (e) => { e.preventDefault(); location.hash = '#/items?' + new URLSearchParams(new FormData(e.target)); };
    $('#f [name=all]').onchange = () => $('#f').requestSubmit();
    main.querySelectorAll('[data-edit]').forEach((b) => (b.onclick = () => edit(rows.find((r) => r.id == b.dataset.edit))));
  }

  async function users() {
    if (!isAdmin()) { main.innerHTML = `<p class="error">${esc(t('err_forbidden'))}</p>`; return; }
    const rows = await api('GET', '/api/users');
    const roles = [['staff', t('role_staff')], ['admin', t('role_admin')]];
    const edit = (u = {}) => formDialog(u.id ? t('edit') : t('add'), [
      ...(u.id ? [] : [{ name: 'username', label: t('username'), required: true, dir: 'ltr' }]),
      { name: 'full_name', label: t('full_name'), value: u.full_name },
      { name: 'role', label: t('role'), type: 'select', value: u.role || 'staff', options: roles },
      { name: 'password', label: u.id ? t('new_password') : t('password'), type: 'password', required: !u.id,
        hint: u.id ? t('leave_blank_keep') : '' },
      ...(u.id ? [{ name: 'active', label: t('active'), value: u.active, type: 'checkbox' }] : []),
    ], (d) => api(u.id ? 'PUT' : 'POST', '/api/users' + (u.id ? '/' + u.id : ''), d));

    main.innerHTML = `<h2>${esc(t('nav_users'))}</h2>
      <div class="toolbar"><button class="btn primary" id="add">+ ${esc(t('add'))}</button></div>
      <div class="card">${table([
        { label: t('username'), get: (r) => r.username },
        { label: t('full_name'), get: (r) => r.full_name },
        { label: t('role'), get: (r) => t('role_' + r.role) },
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
