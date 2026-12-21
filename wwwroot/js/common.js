/* BookLex — общие утилиты: IndexedDB (отдельная база на каждого пользователя), настройки, toast */
(function () {
    'use strict';
    const BL = (window.BL = window.BL || {});

    // ---------- IndexedDB ----------
    // books: метаданные | files: ArrayBuffer файла | state: прогресс чтения | words: «Мої слова» | seen: все переведённые слова (кэш + подсветка)
    // База открывается лениво и отдельная для каждого аккаунта — на общем компьютере данные не смешиваются.
    let dbPromise = null;
    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open('booklex-' + (window.BL_USER || 'guest'), 2);
            req.onupgradeneeded = () => {
                const db = req.result;
                const need = (name, key) => { if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: key }); };
                need('books', 'id'); need('files', 'id'); need('state', 'id'); need('words', 'word'); need('seen', 'word');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return dbPromise;
    }

    function run(store, mode, fn) {
        return openDb().then(db => new Promise((resolve, reject) => {
            const tx = db.transaction(store, mode);
            const req = fn(tx.objectStore(store));
            tx.oncomplete = () => resolve(req ? req.result : undefined);
            tx.onerror = () => reject(tx.error);
            tx.onabort = () => reject(tx.error);
        }));
    }
    const makeStore = name => ({
        all: () => run(name, 'readonly', s => s.getAll()),
        get: key => run(name, 'readonly', s => s.get(key)),
        put: val => run(name, 'readwrite', s => s.put(val)),
        del: key => run(name, 'readwrite', s => s.delete(key)),
        count: () => run(name, 'readonly', s => s.count())
    });
    BL.books = makeStore('books');
    BL.files = makeStore('files');
    BL.state = makeStore('state');
    BL.words = makeStore('words');
    BL.seen = makeStore('seen');

    // ---------- Настройки ----------
    const defaults = { theme: 'dark', font: 'serif', fontSize: 110, highlight: true, flow: 'paginated' };
    BL.settings = {
        get() {
            try { return Object.assign({}, defaults, JSON.parse(localStorage.getItem('bl.settings') || '{}')); }
            catch (e) { return Object.assign({}, defaults); }
        },
        set(patch) {
            const s = Object.assign(this.get(), patch);
            localStorage.setItem('bl.settings', JSON.stringify(s));
            document.documentElement.dataset.theme = s.theme;
            return s;
        }
    };

    // ---------- Утилиты ----------
    BL.toast = function (text, ms) {
        const el = document.getElementById('toast');
        if (!el) return;
        el.textContent = text;
        el.hidden = false;
        clearTimeout(BL._toastT);
        BL._toastT = setTimeout(() => { el.hidden = true; }, ms || 2500);
    };
    BL.uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
    BL.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    BL.normWord = w => w.toLowerCase().replace(/[’]/g, "'").replace(/'s$/, '');
    BL.withTimeout = (promise, ms, msg) => Promise.race([
        promise, new Promise((_, rej) => setTimeout(() => rej(new Error(msg || 'Час очікування вичерпано')), ms))
    ]);
    // fetch, который при потере сессии (401) отправляет на страницу входа
    BL.api = async function (url, opts) {
        const r = await fetch(url, opts);
        if (r.status === 401) { location.href = '/login?returnUrl=' + encodeURIComponent(location.pathname + location.search); throw new Error('401'); }
        return r;
    };
})();
