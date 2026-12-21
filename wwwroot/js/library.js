/* Библиотека: загрузка epub/pdf, список книг */
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const grid = $('grid'), empty = $('empty'), input = $('fileInput');

    pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';

    const COLORS = ['#3b6e57', '#6e4b3b', '#3b4f6e', '#6e3b5f', '#5f6e3b', '#3b6e6a'];

    function titleFromName(name) {
        return name.replace(/\.(epub|pdf)$/i, '').replace(/[_\-]+/g, ' ').trim();
    }

    function blobToDownscaledDataUrl(blob, width) {
        return new Promise(resolve => {
            const img = new Image();
            const url = URL.createObjectURL(blob);
            img.onload = () => {
                const scale = Math.min(1, width / img.width);
                const c = document.createElement('canvas');
                c.width = Math.round(img.width * scale);
                c.height = Math.round(img.height * scale);
                c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                resolve(c.toDataURL('image/jpeg', 0.8));
            };
            img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
            img.src = url;
        });
    }

    async function readEpubMeta(buffer, fallbackTitle) {
        const meta = { title: fallbackTitle, author: '', cover: null };
        let book;
        try {
            book = ePub(buffer);
            await BL.withTimeout(book.ready, 20000, 'EPUB не відкривається (пошкоджений файл?)');
            const md = await book.loaded.metadata;
            if (md.title) meta.title = md.title;
            if (md.creator) meta.author = md.creator;
            try {
                const coverUrl = await BL.withTimeout(book.coverUrl(), 8000, 'cover timeout');
                if (coverUrl) meta.cover = await blobToDownscaledDataUrl(await (await fetch(coverUrl)).blob(), 300);
            } catch (e) { /* обложки может не быть */ }
        } finally { try { book && book.destroy(); } catch (e) { } }
        return meta;
    }

    async function readPdfMeta(buffer, fallbackTitle) {
        const meta = { title: fallbackTitle, author: '', cover: null, pages: 0 };
        const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)), isEvalSupported: false });
        task.onPassword = (cb, reason) => {
            const pw = prompt(reason === 2 ? 'Невірний пароль. Введіть пароль до PDF:' : 'Цей PDF захищено паролем. Введіть пароль:');
            if (pw === null) task.destroy(); else cb(pw);
        };
        const pdf = await BL.withTimeout(task.promise, 60000, 'PDF не відкривається (пошкоджений файл?)');
        meta.pages = pdf.numPages;
        try {
            const info = (await pdf.getMetadata()).info || {};
            if (info.Title && info.Title.trim().length > 2) meta.title = info.Title.trim();
            if (info.Author) meta.author = info.Author;
        } catch (e) { }
        try { // обложка = первая страница
            const page = await pdf.getPage(1);
            const vp = page.getViewport({ scale: 1 });
            const scale = 300 / vp.width;
            const c = document.createElement('canvas');
            const v = page.getViewport({ scale });
            c.width = v.width; c.height = v.height;
            await page.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
            meta.cover = c.toDataURL('image/jpeg', 0.75);
        } catch (e) { }
        pdf.destroy();
        return meta;
    }

    async function addFile(file) {
        const isEpub = /\.epub$/i.test(file.name) || file.type === 'application/epub+zip';
        const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
        if (!isEpub && !isPdf) { BL.toast('Підтримуються лише EPUB і PDF'); return; }

        const buffer = await file.arrayBuffer();
        const fallback = titleFromName(file.name);
        const m = isEpub ? await readEpubMeta(buffer, fallback) : await readPdfMeta(buffer, fallback);

        const id = BL.uid();
        await BL.files.put({ id, data: buffer });
        await BL.books.put({
            id, type: isEpub ? 'epub' : 'pdf', fileName: file.name,
            title: m.title, author: m.author, cover: m.cover, pages: m.pages || 0,
            progress: 0, addedAt: Date.now(), openedAt: 0
        });
    }

    async function render() {
        const states = new Map((await BL.state.all()).map(x => [x.id, x]));
        const books = (await BL.books.all()).sort((a, b) => (b.openedAt || b.addedAt) - (a.openedAt || a.addedAt));
        empty.hidden = books.length > 0;
        grid.innerHTML = books.map((b, i) => {
            const cover = b.cover
                ? `<img src="${b.cover}" alt="" />`
                : `<div class="cover-ph" style="background:${COLORS[i % COLORS.length]}"><span>${BL.esc((b.title || '?').trim().charAt(0).toUpperCase())}</span></div>`;
            const pct = Math.round(((states.get(b.id) || {}).progress || 0) * 100);
            return `<article class="book" data-id="${b.id}">
                <a class="book-cover" href="/reader?id=${b.id}">${cover}<span class="tag">${b.type.toUpperCase()}</span></a>
                <div class="book-title">${BL.esc(b.title)}</div>
                <div class="book-meta"><span>${BL.esc(b.author || '')}</span></div>
                <div class="bar"><i style="width:${pct}%"></i></div>
                <div class="book-foot"><span>${pct}%</span><button class="link-danger" data-del="${b.id}">Видалити</button></div>
            </article>`;
        }).join('');

        const wc = await BL.words.count();
        const badge = $('wordsCount');
        badge.hidden = !wc;
        badge.textContent = wc;
    }

    input.addEventListener('change', async () => {
        const files = Array.from(input.files || []);
        for (const f of files) {
            BL.toast('Додаю «' + f.name + '»…', 60000);
            try { await addFile(f); }
            catch (e) { console.error(e); BL.toast('Не вдалося додати «' + f.name + '»: ' + (e && e.message ? e.message : 'помилка читання'), 6000); await new Promise(r => setTimeout(r, 3500)); }
        }
        input.value = '';
        BL.toast('Готово');
        render();
    });

    grid.addEventListener('click', async e => {
        const id = e.target.dataset && e.target.dataset.del;
        if (!id) return;
        if (!confirm('Видалити книгу з пристрою? Збережені слова залишаться.')) return;
        await BL.books.del(id);
        await BL.files.del(id);
        await BL.state.del(id);
        render();
    });

    render();
})();
