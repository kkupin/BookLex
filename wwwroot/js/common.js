/* BookLex — общие утилиты: IndexedDB (книги, слова), настройки, toast */
(function () {
    'use strict';
    const BL = (window.BL = window.BL || {});

    // ---------- IndexedDB ----------
    // books: метаданные | files: ArrayBuffer файла | words: сохранённые слова
    const dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('booklex', 1);
        req.onupgradeneeded = () => {
            const db = req.result;
            db.createObjectStore('books', { keyPath: 'id' });
            db.createObjectStore('files', { keyPath: 'id' });
            db.createObjectStore('words', { keyPath: 'word' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

    function run(store, mode, fn) {
        return dbPromise.then(db => new Promise((resolve, reject) => {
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
    BL.words = makeStore('words');

    // ---------- Настройки ----------
    const defaults = { theme: 'dark', font: 'serif', fontSize: 110 };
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
})();
