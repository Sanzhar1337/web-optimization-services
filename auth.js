// Вход по логину и паролю с ролями. Проверка идёт в браузере, пароль хранится только в виде хеша.
// Роли: 'admin' — полный доступ и создание аккаунтов; 'edit' — правка плана; 'view' — только просмотр.
// Это защита от случайных людей, а не от того, кто откроет код страницы: для этого нужен вход на сервере.
//
// Базовые аккаунты (ниже, массив USERS) работают у всех, кто открыл сайт, — их добавляют в код и коммитят.
// Как добавить базовый аккаунт: откройте сайт, F12 → Console, выполните  await Auth.make('логин', 'пароль', 'view')
// и вставьте полученную строку в USERS. Админ может заводить аккаунты и через кнопку «Аккаунты»
// (они хранятся в этом браузере; чтобы работали у всех — там же есть строка для вставки в этот файл).
(function () {
  const USERS = [
    {"login": "planner", "salt": "04cbd2b2f90d64fbbb9e54013480e9c8", "hash": "1a61c85fad17125c10b4f49d4a4daf27092289fedce3c9a9a61dbe64a95a6707", "role": "admin"},
    {"login": "sultan", "salt": "25f04a1652966ab8e83f99dacb73067f", "hash": "abe2ce1aab5c28d97a1e6ccc5ba973ffb43daa360d400185609003596f13ab11", "role": "admin"},
    {"login": "stadler", "salt": "7e8edb199ebe73a70c65d8660783bc0f", "hash": "0ac86400d6fb158acd0a2fcf0a2a4a2ba715e349ac9cf1e3b63dfdb3afdde904", "role": "view"},
  ];
  const KEY = 'to-plan-session', ACCKEY = 'to-plan-accounts', ROUNDS = 200000;
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const bytes = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
  async function hash(password, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: ROUNDS }, key, 256));
  }
  async function make(login, password, role = 'edit') {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return JSON.stringify({ login, salt, hash: await hash(password, salt), role }) + ',';
  }
  // аккаунты, заведённые админом в этом браузере (роль только view или edit)
  const local = () => { try { return JSON.parse(localStorage.getItem(ACCKEY)) || []; } catch { return []; } };
  const saveLocal = list => localStorage.setItem(ACCKEY, JSON.stringify(list));
  const all = () => [...USERS, ...local().filter(a => !USERS.some(u => u.login === a.login))];
  const find = login => all().find(u => u.login === login);
  const roleOf = login => (find(login) || {}).role || 'edit';

  const root = document.documentElement, form = document.getElementById('login'), msg = document.getElementById('loginMsg');
  let current = null; // роль вошедшего

  function show(login) {
    current = login ? roleOf(login) : null;
    root.classList.toggle('locked', !login);
    root.classList.toggle('role-view', current === 'view');
    root.classList.toggle('role-admin', current === 'admin');
    document.getElementById('who').textContent = login ? `${login}${current === 'view' ? ', просмотр' : current === 'admin' ? ', админ' : ''}` : '';
    if (!login) form.elements.login.focus();
    document.dispatchEvent(new CustomEvent('authchange', { detail: { login, role: current } }));
  }
  form.onsubmit = async ev => {
    ev.preventDefault();
    const login = form.elements.login.value.trim(), password = form.elements.password.value, btn = form.querySelector('button');
    if (!window.crypto?.subtle) { msg.textContent = 'Вход работает только по https или на localhost.'; return; }
    btn.disabled = true;
    msg.textContent = '';
    const u = find(login);
    const ok = await hash(password, (u || USERS[0]).salt) === (u && u.hash); // хеш считаем и для чужого логина, чтобы ответ был одинаковым
    if (!ok) await new Promise(r => setTimeout(r, 1000)); // замедляет перебор
    btn.disabled = false;
    form.elements.password.value = '';
    if (!ok) { msg.textContent = 'Неверный логин или пароль.'; form.elements.password.focus(); return; }
    sessionStorage.setItem(KEY, login); // до закрытия вкладки
    show(login);
  };
  document.getElementById('logout').onclick = () => { sessionStorage.removeItem(KEY); location.reload(); };

  // ---------- панель админа: создание аккаунтов ----------
  const dlg = document.getElementById('accounts');
  function renderAccounts() {
    const esc = v => String(v).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`); // логин вводит человек
    const rows = all().map(u => {
      const isLocal = local().some(a => a.login === u.login);
      const r = u.role === 'view' ? 'просмотр' : u.role === 'admin' ? 'админ' : 'редактирование';
      return `<tr><td>${esc(u.login)}</td><td>${r}</td><td>${isLocal ? 'этот браузер' : 'в коде (у всех)'}</td>
        <td>${isLocal ? `<button type="button" class="small" data-del="${esc(u.login)}">Удалить</button>` : ''}</td></tr>`;
    }).join('');
    dlg.querySelector('#accList').innerHTML = `<table class="stack"><thead><tr><th>Логин</th><th>Права</th><th>Где</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  if (dlg) {
    document.getElementById('accountsBtn').onclick = () => { dlg.querySelector('#accLine').hidden = true; dlg.querySelector('#accForm').reset(); renderAccounts(); dlg.showModal(); };
    dlg.querySelector('#accForm').onsubmit = async ev => {
      ev.preventDefault();
      const f = ev.target, login = f.login.value.trim(), password = f.password.value, role = f.role.value, out = dlg.querySelector('#accMsg');
      out.textContent = '';
      if (!login || !password) return;
      if (find(login)) { out.textContent = 'Такой логин уже есть.'; return; }
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const entry = { login, salt, hash: await hash(password, salt), role };
      const list = local(); list.push(entry); saveLocal(list);
      f.reset();
      renderAccounts();
      // строка для auth.js — чтобы аккаунт работал у всех
      const box = dlg.querySelector('#accLine');
      box.hidden = false;
      box.querySelector('code').textContent = JSON.stringify(entry) + ',';
    };
    dlg.querySelector('#accList').onclick = e => {
      const login = e.target.dataset.del;
      if (login) { saveLocal(local().filter(a => a.login !== login)); renderAccounts(); }
    };
    dlg.querySelector('#accCopy').onclick = () => navigator.clipboard?.writeText(dlg.querySelector('#accLine code').textContent);
    dlg.querySelector('#accClose').onclick = () => dlg.close();
  }

  const saved = sessionStorage.getItem(KEY);
  show(find(saved) ? saved : null);
  window.Auth = { make, hash, canEdit: () => current && current !== 'view', isAdmin: () => current === 'admin', role: () => current };
})();
