/* BookLex reader: EPUB (epub.js) и PDF (pdf.js → перетекающий текст) + окно перевода по тапу на слово */
(async function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const UK = {
        notFound: 'Книгу не знайдено на цьому пристрої',
        page: (p, t) => `Сторінка ${p} з ${t}`,
        noText: 'На цій сторінці немає тексту (схоже на скан або зображення).',
        err: 'Не вдалося перекласти. Спробуйте ще раз.',
        added: '✓ Додано', add: '＋ Додати'
    };
    const FONTS = {
        serif: 'Georgia, "Times New Roman", serif',
        sans: '-apple-system, "Helvetica Neue", Arial, sans-serif'
    };
    const THEMES = {
        dark: { bg: '#000000', fg: '#e9e6df' },
        sepia: { bg: '#f4ecd8', fg: '#3b2f22' },
        light: { bg: '#ffffff', fg: '#1a1a1a' }
    };

    // ---------- загрузка книги ----------
    const id = new URLSearchParams(location.search).get('id');
    const meta = id ? await BL.books.get(id) : null;
    const file = id ? await BL.files.get(id) : null;
    if (!meta || !file) { $('loading').textContent = UK.notFound; return; }

    $('bookTitle').textContent = meta.title;
    document.title = meta.title + ' — BookLex';
    meta.openedAt = Date.now();

    let saveTimer;
    const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => BL.books.put(meta), 600); };

    // ---------- окно перевода ----------
    const Sheet = (() => {
        const el = $('sheet');
        let token = 0, ctrl = null, ctx = null, data = null, sentenceLoaded = false, open = false;
        const audio = new Audio();

        function reset() {
            $('shIpa').textContent = '';
            $('shTr').innerHTML = '<span class="spinner"></span>';
            $('shAlt').innerHTML = '';
            $('shDefs').innerHTML = '<span class="muted">…</span>';
            $('shSentenceTr').textContent = '…';
            $('dSentence').open = false;
            $('dDefs').open = false;
            const add = $('shAdd');
            add.disabled = true; add.textContent = UK.add; add.classList.remove('done');
            data = null; sentenceLoaded = false;
        }

        async function refreshAddState() {
            if (!ctx || !data) return;
            const saved = await BL.words.get(ctx.key);
            const add = $('shAdd');
            add.disabled = false;
            add.textContent = saved ? UK.added : UK.add;
            add.classList.toggle('done', !!saved);
        }

        function renderDefs(d) {
            const parts = [];
            if (d.definitions && d.definitions.length) {
                parts.push('<ul class="defs">' + d.definitions.map(x =>
                    `<li>${x.partOfSpeech ? `<i>${BL.esc(x.partOfSpeech)}</i> ` : ''}${BL.esc(x.definition)}` +
                    (x.example ? `<div class="ex muted">“${BL.esc(x.example)}”</div>` : '') + '</li>').join('') + '</ul>');
            }
            if (d.synonyms && d.synonyms.length) {
                parts.push('<div class="syn"><b>Синоніми:</b> ' + d.synonyms.map(BL.esc).join(', ') + '</div>');
            }
            $('shDefs').innerHTML = parts.join('') || '<span class="muted">Англійських визначень для цього слова не знайдено.</span>';
        }

        async function show(info) {
            const my = ++token;
            if (ctrl) ctrl.abort();
            ctrl = new AbortController();

            ctx = { key: BL.normWord(info.word), word: info.word.replace(/['’]s$/i, ''), sentence: info.sentence };
            BL.highlight(info.range, info.doc);

            el.classList.toggle('top', info.tapY > window.innerHeight * 0.48);
            el.hidden = false; open = true;
            $('shWord').textContent = ctx.word;
            $('shSentence').textContent = ctx.sentence;
            reset();

            try {
                const r = await fetch('/api/translate/word?word=' + encodeURIComponent(ctx.word), { signal: ctrl.signal });
                if (!r.ok) throw new Error(r.status);
                const d = await r.json();
                if (my !== token) return;
                data = d;
                $('shTr').textContent = d.translation;
                $('shIpa').textContent = d.phonetic || '';
                $('shAlt').innerHTML = (d.alternatives || []).slice(0, 5).map(a => `<span class="chip">${BL.esc(a)}</span>`).join('');
                renderDefs(d);
                refreshAddState();
            } catch (e) {
                if (e.name === 'AbortError' || my !== token) return;
                $('shTr').innerHTML = `<span class="muted">${UK.err}</span>`;
                $('shDefs').innerHTML = '';
            }
        }

        async function loadSentence() {
            if (sentenceLoaded || !ctx || !ctx.sentence) return;
            sentenceLoaded = true;
            const my = token;
            try {
                const r = await fetch('/api/translate/sentence', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ text: ctx.sentence.slice(0, 900) })
                });
                if (!r.ok) throw new Error(r.status);
                const d = await r.json();
                if (my === token) $('shSentenceTr').textContent = d.translation;
            } catch (e) {
                sentenceLoaded = false;
                if (my === token) $('shSentenceTr').textContent = UK.err;
            }
        }

        function speak() {
            if (!ctx) return;
            const tts = () => {
                if (!('speechSynthesis' in window)) return;
                speechSynthesis.cancel();
                const u = new SpeechSynthesisUtterance(ctx.word);
                u.lang = 'en-US'; u.rate = 0.9;
                speechSynthesis.speak(u);
            };
            if (data && data.audioUrl) {
                audio.src = data.audioUrl;
                audio.play().catch(tts);
            } else tts();
        }

        async function toggleSaved() {
            if (!ctx || !data) return;
            const saved = await BL.words.get(ctx.key);
            if (saved) await BL.words.del(ctx.key);
            else await BL.words.put({
                word: ctx.key, display: ctx.word, translation: data.translation,
                alternatives: data.alternatives || [], phonetic: data.phonetic || '',
                sentence: ctx.sentence, bookId: meta.id, bookTitle: meta.title, addedAt: Date.now()
            });
            refreshAddState();
        }

        function close() {
            if (!open) return;
            open = false; token++;
            if (ctrl) ctrl.abort();
            el.hidden = true;
            BL.clearHighlight();
        }

        $('dSentence').addEventListener('toggle', e => { if (e.target.open) loadSentence(); });
        $('shSpeak').addEventListener('click', speak);
        $('shAdd').addEventListener('click', toggleSaved);

        // свайп вниз/вверх по «ручке» закрывает окно
        let y0 = null;
        const dragEl = el.querySelector('.sheet-head');
        dragEl.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
        dragEl.addEventListener('touchend', e => {
            if (y0 === null) return;
            const dy = e.changedTouches[0].clientY - y0; y0 = null;
            const downClose = !el.classList.contains('top') && dy > 50;
            const upClose = el.classList.contains('top') && dy < -50;
            if (downClose || upClose) close();
        }, { passive: true });
        $('sheetHandle').addEventListener('click', close);

        return { show, close, get isOpen() { return open; } };
    })();

    // ---------- общая обработка тапов и свайпов ----------
    let adapter;
    function attachInput(doc, frameEl, target) {
        target = target || doc;
        let sx = 0, sy = 0, st = 0;
        target.addEventListener('touchstart', e => {
            const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
        }, { passive: true });
        target.addEventListener('touchend', e => {
            const t = e.changedTouches[0];
            const dx = t.clientX - sx, dy = t.clientY - sy;
            if (Math.abs(dx) > 60 && Math.abs(dy) < 50 && Date.now() - st < 700) {
                Sheet.close();
                dx < 0 ? adapter.next() : adapter.prev();
            }
        }, { passive: true });

        target.addEventListener('mousedown', e => { if (e.detail > 1) e.preventDefault(); });
        target.addEventListener('click', e => {
            const hit = BL.wordAt(doc, e.clientX, e.clientY);
            if (!hit) { Sheet.close(); return; }
            const top = frameEl ? frameEl.getBoundingClientRect().top : 0;
            Sheet.show({ word: hit.word, sentence: hit.sentence, range: hit.range, doc: hit.doc, tapY: top + e.clientY });
        });
        if (target === doc) doc.addEventListener('keydown', onKey);
    }
    function onKey(e) {
        if (e.key === 'ArrowRight') { Sheet.close(); adapter.next(); }
        else if (e.key === 'ArrowLeft') { Sheet.close(); adapter.prev(); }
        else if (e.key === 'Escape') Sheet.close();
    }
    document.addEventListener('keydown', onKey);

    // ---------- EPUB ----------
    async function openEpub() {
        const book = ePub(file.data.slice(0));
        const view = $('epubView');
        view.hidden = false;
        const rendition = book.renderTo(view, { width: '100%', height: '100%', flow: 'paginated', spread: 'none' });

        rendition.hooks.content.register(contents => {
            contents.addStylesheetRules({
                '.bl-hl': { 'background': 'rgba(76,175,125,.35)', 'border-radius': '4px', 'box-shadow': '0 0 0 2px rgba(76,175,125,.6)' },
                'body': { '-webkit-touch-callout': 'none', '-webkit-tap-highlight-color': 'transparent' },
                'img': { 'max-width': '100% !important', 'height': 'auto !important' }
            });
            const frame = contents.document.defaultView && contents.document.defaultView.frameElement;
            attachInput(contents.document, frame);
        });

        function applyStyle() {
            const s = BL.settings.get(), c = THEMES[s.theme] || THEMES.dark;
            rendition.themes.override('color', c.fg, true);
            rendition.themes.override('background', c.bg, true);
            rendition.themes.override('line-height', '1.55', true);
            rendition.themes.font(FONTS[s.font] || FONTS.serif);
            rendition.themes.fontSize(s.fontSize + '%');
        }
        applyStyle();

        const slider = $('slider');
        function updateInfo(loc) {
            const total = book.locations && book.locations.total;
            if (total && loc && loc.start) {
                const idx = book.locations.locationFromCfi(loc.start.cfi);
                const pct = book.locations.percentageFromCfi(loc.start.cfi);
                $('pageInfo').textContent = UK.page(Math.max(1, idx + 1), total);
                slider.value = Math.round(pct * 1000);
                meta.progress = pct;
            } else {
                $('pageInfo').textContent = '…';
            }
        }

        let lastLoc = null;
        rendition.on('relocated', loc => {
            lastLoc = loc;
            meta.cfi = loc.start.cfi;
            updateInfo(loc);
            persist();
        });

        try { await rendition.display(meta.cfi || undefined); }
        catch (e) { await rendition.display(); }
        $('loading').hidden = true;

        // «страницы» = locations по ~1600 символов; считаем один раз и кэшируем в метаданных
        book.ready.then(async () => {
            try {
                if (meta.locations) book.locations.load(meta.locations);
                else {
                    await book.locations.generate(1600);
                    meta.locations = book.locations.save();
                    persist();
                }
                slider.disabled = false;
                if (lastLoc) updateInfo(lastLoc);
            } catch (e) { console.warn('locations failed', e); }
        });

        slider.addEventListener('change', () => {
            if (!book.locations.total) return;
            Sheet.close();
            rendition.display(book.locations.cfiFromPercentage(slider.value / 1000));
        });

        // оглавление
        book.loaded.navigation.then(nav => {
            const items = [];
            (function walk(list, depth) {
                list.forEach(i => { items.push({ label: (i.label || '').trim(), href: i.href, depth }); if (i.subitems) walk(i.subitems, depth + 1); });
            })(nav.toc || [], 0);
            $('tocList').innerHTML = items.map((i, n) =>
                `<li style="padding-left:${i.depth * 16}px"><button data-n="${n}">${BL.esc(i.label)}</button></li>`).join('');
            $('tocList').onclick = e => {
                const n = e.target.dataset && e.target.dataset.n;
                if (n === undefined) return;
                Sheet.close();
                rendition.display(items[n].href);
                $('tocSheet').hidden = true;
            };
        });

        return {
            next: () => rendition.next(),
            prev: () => rendition.prev(),
            applyStyle,
            hasToc: true
        };
    }

    // ---------- PDF ----------
    async function openPdf() {
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';
        const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(file.data.slice(0)) }).promise;
        const total = pdf.numPages;
        const view = $('pdfView');
        view.hidden = false;
        const cache = new Map();
        let page = Math.min(Math.max(meta.page || 1, 1), total);
        const slider = $('slider');
        slider.disabled = total < 2;

        // строки → абзацы (эвристика): учитываем межстрочный интервал, абзацный отступ, размер шрифта, переносы
        async function extract(n) {
            if (cache.has(n)) return cache.get(n);
            const p = await pdf.getPage(n);
            const tc = await p.getTextContent();
            const lines = [];
            let cur = null;
            for (const it of tc.items) {
                if (typeof it.str !== 'string' || !it.str.length) continue;
                const x = it.transform[4], y = it.transform[5];
                const h = Math.abs(it.transform[3]) || it.height || 10;
                if (!it.str.trim() && !cur) continue;
                if (cur && Math.abs(cur.y - y) < Math.max(cur.h, h) * 0.45) {
                    cur.parts.push({ s: it.str, x, w: it.width || 0 });
                    if (it.str.trim()) cur.h = Math.max(cur.h, h);
                } else {
                    cur = { y, x, h, parts: [{ s: it.str, x, w: it.width || 0 }] };
                    lines.push(cur);
                }
            }
            for (const l of lines) {
                let t = '', prevEnd = null;
                for (const pt of l.parts) {
                    if (prevEnd !== null && pt.x - prevEnd > l.h * 0.18 && !/\s$/.test(t) && !/^\s/.test(pt.s)) t += ' ';
                    t += pt.s; prevEnd = pt.x + pt.w;
                }
                l.text = t.replace(/\s+/g, ' ').trim();
            }
            let ls = lines.filter(l => l.text);
            // номера страниц в начале/конце
            if (ls.length && /^\d{1,4}$/.test(ls[0].text)) ls = ls.slice(1);
            if (ls.length && /^\d{1,4}$/.test(ls[ls.length - 1].text)) ls = ls.slice(0, -1);

            const hs = ls.map(l => l.h).sort((a, b) => a - b);
            const med = hs.length ? hs[Math.floor(hs.length / 2)] : 10;
            const minX = ls.length ? Math.min(...ls.map(l => l.x)) : 0;
            const isHead = l => l.h > med * 1.25;

            const paras = [];
            let prev = null;
            for (const l of ls) {
                const gap = prev ? prev.y - l.y : 0;
                const newPara = !prev || gap < 0 || gap > med * 1.7 || isHead(l) !== isHead(prev) ||
                    (l.x - minX > med * 0.9 && /[.!?…”"’)]$/.test(prev.text));
                if (newPara) paras.push({ text: l.text, head: isHead(l) && l.text.length < 120 });
                else {
                    const last = paras[paras.length - 1];
                    if (/[A-Za-z]-$/.test(last.text) && /^[a-z]/.test(l.text)) last.text = last.text.slice(0, -1) + l.text;
                    else last.text += ' ' + l.text;
                }
                prev = l;
            }
            cache.set(n, paras);
            if (cache.size > 8) cache.delete(cache.keys().next().value);
            return paras;
        }

        async function show(n, toBottom) {
            Sheet.close();
            page = Math.min(Math.max(n, 1), total);
            const paras = await extract(page);
            view.innerHTML = '<article class="pdf-page">' + (paras.length
                ? paras.map(p => p.head ? `<h3>${BL.esc(p.text)}</h3>` : `<p>${BL.esc(p.text)}</p>`).join('')
                : `<p class="muted center">${UK.noText}</p>`) + '</article>';
            view.scrollTop = toBottom ? view.scrollHeight : 0;
            $('pageInfo').textContent = UK.page(page, total);
            slider.value = total > 1 ? Math.round((page - 1) / (total - 1) * 1000) : 0;
            meta.page = page; meta.progress = total > 1 ? (page - 1) / (total - 1) : 1;
            persist();
            if (page < total) extract(page + 1).catch(() => { });
        }

        attachInput(document, null, view); // слушаем только область текста, не кнопки интерфейса

        slider.addEventListener('change', () => show(Math.round(slider.value / 1000 * (total - 1)) + 1));

        await show(page);
        $('loading').hidden = true;

        const step = () => view.clientHeight * 0.9;
        return {
            next() {
                if (view.scrollTop + view.clientHeight < view.scrollHeight - 24) view.scrollBy({ top: step(), behavior: 'smooth' });
                else if (page < total) show(page + 1);
            },
            prev() {
                if (view.scrollTop > 24) view.scrollBy({ top: -step(), behavior: 'smooth' });
                else if (page > 1) show(page - 1, true);
            },
            applyStyle() { },
            hasToc: false
        };
    }

    // ---------- настройки вида ----------
    function applySettings() {
        const s = BL.settings.get();
        document.documentElement.dataset.theme = s.theme;
        document.documentElement.style.setProperty('--reader-font', FONTS[s.font] || FONTS.serif);
        document.documentElement.style.setProperty('--reader-px', (18 * s.fontSize / 100).toFixed(1) + 'px');
        document.querySelectorAll('#themeSeg button').forEach(b => b.classList.toggle('on', b.dataset.theme === s.theme));
        document.querySelectorAll('#fontSeg button').forEach(b => b.classList.toggle('on', b.dataset.font === s.font));
        if (adapter) adapter.applyStyle();
    }
    $('themeSeg').addEventListener('click', e => { if (e.target.dataset.theme) { BL.settings.set({ theme: e.target.dataset.theme }); applySettings(); } });
    $('fontSeg').addEventListener('click', e => { if (e.target.dataset.font) { BL.settings.set({ font: e.target.dataset.font }); applySettings(); } });
    $('fontPlus').addEventListener('click', () => { BL.settings.set({ fontSize: Math.min(220, BL.settings.get().fontSize + 10) }); applySettings(); });
    $('fontMinus').addEventListener('click', () => { BL.settings.set({ fontSize: Math.max(70, BL.settings.get().fontSize - 10) }); applySettings(); });
    $('settingsBtn').addEventListener('click', () => { Sheet.close(); $('settingsSheet').hidden = false; });
    $('settingsClose').addEventListener('click', () => { $('settingsSheet').hidden = true; });
    $('tocBtn').addEventListener('click', () => {
        if (!adapter || !adapter.hasToc) { BL.toast('Для PDF зміст недоступний — скористайтесь повзунком'); return; }
        Sheet.close(); $('tocSheet').hidden = false;
    });
    $('tocClose').addEventListener('click', () => { $('tocSheet').hidden = true; });
    $('prevBtn').addEventListener('click', () => { Sheet.close(); adapter.prev(); });
    $('nextBtn').addEventListener('click', () => { Sheet.close(); adapter.next(); });

    // ---------- старт ----------
    applySettings();
    try {
        adapter = meta.type === 'epub' ? await openEpub() : await openPdf();
        applySettings();
    } catch (e) {
        console.error(e);
        $('loading').hidden = false;
        $('loading').textContent = 'Не вдалося відкрити книгу: ' + (e && e.message ? e.message : e);
    }
})();
