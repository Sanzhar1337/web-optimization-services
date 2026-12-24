// Вход по логину и паролю. Это стандартный простой вариант: проверка идёт в браузере, пароль хранится только в виде хеша.
// Он закрывает сайт от случайных людей, но не защищает данные от того, кто откроет код страницы: для этого нужен вход на сервере.
// Новый пользователь или пароль: откройте сайт, нажмите F12 → Console, выполните  await Auth.make('логин', 'пароль')
// и вставьте полученную строку в USERS.
(function () {
  const USERS = [
    {"login": "planner", "salt": "04cbd2b2f90d64fbbb9e54013480e9c8", "hash": "1a61c85fad17125c10b4f49d4a4daf27092289fedce3c9a9a61dbe64a95a6707"},
    {"login": "sultan", "salt": "25f04a1652966ab8e83f99dacb73067f", "hash": "abe2ce1aab5c28d97a1e6ccc5ba973ffb43daa360d400185609003596f13ab11"},
  ];
  const KEY = 'to-plan-session', ROUNDS = 200000;
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const bytes = h => new Uint8Array(h.match(/../g).map(x => parseInt(x, 16)));
  async function hash(password, salt) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(salt), iterations: ROUNDS }, key, 256));
  }
  async function make(login, password) {
    const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return JSON.stringify({ login, salt, hash: await hash(password, salt) }) + ',';
  }
  const root = document.documentElement, form = document.getElementById('login'), msg = document.getElementById('loginMsg');
  const known = login => USERS.some(u => u.login === login);
  function show(login) {
    root.classList.toggle('locked', !login);
    document.getElementById('who').textContent = login || '';
    if (!login) form.elements.login.focus();
  }
  form.onsubmit = async ev => {
    ev.preventDefault();
    const login = form.elements.login.value.trim(), password = form.elements.password.value, btn = form.querySelector('button');
    if (!window.crypto?.subtle) { msg.textContent = 'Вход работает только по https или на localhost.'; return; }
    btn.disabled = true;
    msg.textContent = '';
    const u = USERS.find(q => q.login === login);
    const ok = await hash(password, (u || USERS[0]).salt) === (u && u.hash); // хеш считаем и для чужого логина, чтобы ответ был одинаковым
    if (!ok) await new Promise(r => setTimeout(r, 1000)); // замедляет перебор
    btn.disabled = false;
    form.elements.password.value = '';
    if (!ok) { msg.textContent = 'Неверный логин или пароль.'; form.elements.password.focus(); return; }
    sessionStorage.setItem(KEY, login); // до закрытия вкладки
    show(login);
  };
  document.getElementById('logout').onclick = () => { sessionStorage.removeItem(KEY); location.reload(); };
  const saved = sessionStorage.getItem(KEY);
  show(known(saved) ? saved : null);
  window.Auth = { make };
})();
