/* BookLex reader: EPUB (epub.js) и PDF (pdf.js → перетекающий текст + картинка страницы) + окно перевода по тапу */
(async function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const UK = {
        notFound: 'Книгу не знайдено на цьому пристрої',
        page: (p, t) => `Сторінка ${p} з ${t}`,
        noText: 'На цій сторінці немає тексту — показано зображення сторінки. Слова на зображеннях перекласти не можна (розпізнавання тексту не підтримується).',
        err: 'Не вдалося перекласти. Спробуйте ще раз.',
        added: '✓ Додано', add: '＋ Додати',
        showImg: '🖼 Показати сторінку як зображення', showTxt: '📄 Показати текст'
    };
    const FONTS = {
        serif: 'Georgia, "Times New Roman", serif',
        sans: '-apple-system, "Segoe UI", "Helvetica Neue", Arial, sans-serif'
    };
    const THEMES = {
        dark: { bg: '#000000', fg: '#e9e6df' },
        sepia: { bg: '#f4ecd8', fg: '#3b2f22' },
        light: { bg: '#ffffff', fg: '#1a1a1a' }
    };

    // ---------- загрузка книги и состояния ----------
    const id = new URLSearchParams(location.search).get('id');
    const meta = id ? await BL.books.get(id) : null;
    const file = id ? await BL.files.get(id) : null;
    if (!meta || !file) { $('loading').textContent = UK.notFound; return; }

    $('bookTitle').textContent = meta.title;
    document.title = meta.title + ' — BookLex';
    meta.openedAt = Date.now();
    BL.books.put(meta);

    // прогресс хранится отдельно от метаданных (маленькая запись — быстрые сохранения)
    const state = Object.assign({ id }, await BL.state.get(id));
    let saveTimer;
    const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => BL.state.put(state), 500); };
    window.addEventListener('pagehide', () => { BL.state.put(state); });

    // все когда-либо переведённые слова: и кэш ответов (мгновенный повторный перевод), и подсветка в тексте
    const seen = new Map((await BL.seen.all()).map(w => [w.word, w]));
    const seenKeys = new Set(seen.keys());

    let adapter;
    const markNewWord = key => {
        if (!adapter) return;
        const one = new Set([key]);
        adapter.roots().forEach(r => BL.markWords(r, one));
    };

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

        function apply(d) {
            data = d;
            $('shTr').textContent = d.translation;
            $('shIpa').textContent = d.phonetic || '';
            $('shAlt').innerHTML = (d.alternatives || []).slice(0, 5).map(a => `<span class="chip">${BL.esc(a)}</span>`).join('');
            renderDefs(d);
            refreshAddState();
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

            // уже переводили это слово — показываем сразу, без сети
            const cached = seen.get(ctx.key);
            if (cached && cached.data) {
                apply(cached.data);
                cached.count = (cached.count || 1) + 1; cached.lastAt = Date.now();
                BL.seen.put(cached);
                return;
            }

            try {
                const r = await BL.api('/api/translate/word?word=' + encodeURIComponent(ctx.word), { signal: ctrl.signal });
                if (!r.ok) throw new Error(r.status);
                const d = await r.json();
                if (my !== token) return;
                apply(d);

                const rec = { word: ctx.key, data: d, count: 1, firstAt: Date.now(), lastAt: Date.now() };
                seen.set(ctx.key, rec); seenKeys.add(ctx.key);
                BL.seen.put(rec);
                markNewWord(ctx.key); // подсветить это слово по всему загруженному тексту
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
                const r = await BL.api('/api/translate/sentence', {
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
            if (data && data.audioUrl) { audio.src = data.audioUrl; audio.play().catch(tts); }
            else tts();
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

        let y0 = null;
        const dragEl = el.querySelector('.sheet-head');
        dragEl.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; }, { passive: true });
        dragEl.addEventListener('touchend', e => {
            if (y0 === null) return;
            const dy = e.changedTouches[0].clientY - y0; y0 = null;
            if ((!el.classList.contains('top') && dy > 50) || (el.classList.contains('top') && dy < -50)) close();
        }, { passive: true });
        $('sheetHandle').addEventListener('click', close);

        return { show, close, get isOpen() { return open; } };
    })();

    // ---------- общая обработка тапов, кликов и свайпов ----------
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

        target.addEventListener('mousedown', e => { if (e.detail > 1) e.preventDefault(); }); // двойной клик не выделяет текст
        target.addEventListener('click', e => {
            const hit = BL.wordAt(doc, e.clientX, e.clientY);
            if (!hit) { Sheet.close(); return; }
            const top = frameEl ? frameEl.getBoundingClientRect().top : 0;
            Sheet.show({ word: hit.word, sentence: hit.sentence, range: hit.range, doc: hit.doc, tapY: top + e.clientY });
        });
        if (target === doc) doc.addEventListener('keydown', onKey);
    }
    function onKey(e) {
        if (e.key === 'ArrowRight') { Sheet.close(); adapter && adapter.next(); }
        else if (e.key === 'ArrowLeft') { Sheet.close(); adapter && adapter.prev(); }
        else if (e.key === 'Escape') Sheet.close();
    }
    document.addEventListener('keydown', onKey);

    // ---------- EPUB ----------
    async function openEpub() {
        const book = ePub(file.data); // без копирования буфера
        const view = $('epubView');
        view.hidden = false;
        const flowOf = () => (BL.settings.get().flow === 'scrolled' ? 'scrolled-doc' : 'paginated');
        let curFlow = flowOf();
        const rendition = book.renderTo(view, { width: '100%', height: '100%', flow: curFlow, spread: 'none' });

        rendition.hooks.content.register(contents => {
            try {
                contents.addStylesheetRules({
                    '.bl-hl': { 'background': 'rgba(76,175,125,.35)', 'border-radius': '4px', 'box-shadow': '0 0 0 2px rgba(76,175,125,.6)' },
                    '.bl-seen': { 'text-decoration': 'underline', 'text-decoration-color': 'rgba(67,165,110,.95)', 'text-decoration-thickness': '2px', 'text-underline-offset': '4px' },
                    'body.bl-off .bl-seen': { 'text-decoration': 'none' },
                    'body': { '-webkit-touch-callout': 'none', '-webkit-tap-highlight-color': 'transparent' }
                });
                const doc = contents.document;
                BL.markWords(doc.body, seenKeys);
                doc.body.classList.toggle('bl-off', !BL.settings.get().highlight);
                const frame = doc.defaultView && doc.defaultView.frameElement;
                attachInput(doc, frame);
            } catch (e) { console.warn('content hook failed', e); }
        });

        function applyStyle() {
            const s = BL.settings.get(), c = THEMES[s.theme] || THEMES.dark;
            rendition.themes.override('color', c.fg, true);
            rendition.themes.override('background', c.bg, true);
            rendition.themes.override('line-height', '1.55', true);
            rendition.themes.font(FONTS[s.font] || FONTS.serif);
            rendition.themes.fontSize(s.fontSize + '%');
            const f = flowOf();
            if (f !== curFlow) { curFlow = f; rendition.flow(f); rendition.display(state.cfi || undefined); }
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
                state.progress = pct;
            } else $('pageInfo').textContent = '…';
        }

        let lastLoc = null;
        rendition.on('relocated', loc => {
            lastLoc = loc;
            state.cfi = loc.start.cfi;
            updateInfo(loc);
            persist();
        });

        const display = cfi => BL.withTimeout(rendition.display(cfi), 25000, 'Розділ книги не завантажився');
        try { await display(state.cfi || undefined); }
        catch (e) { console.warn('display failed, retry from start', e); state.cfi = null; await display(); }
        $('loading').hidden = true;

        // «страницы» = locations по ~1600 символов; считаем один раз в фоне (когда браузер свободен) и кэшируем
        const idle = window.requestIdleCallback ? f => requestIdleCallback(f, { timeout: 4000 }) : f => setTimeout(f, 1500);
        book.ready.then(() => idle(async () => {
            try {
                if (state.locations) book.locations.load(state.locations);
                else {
                    await book.locations.generate(1600);
                    state.locations = book.locations.save();
                    persist();
                }
                slider.disabled = false;
                if (lastLoc) updateInfo(lastLoc);
            } catch (e) { console.warn('locations failed', e); }
        }));

        slider.addEventListener('change', () => {
            if (!book.locations.total) return;
            Sheet.close();
            rendition.display(book.locations.cfiFromPercentage(slider.value / 1000));
        });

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
        }).catch(() => { });

        return {
            next: () => rendition.next(),
            prev: () => rendition.prev(),
            applyStyle,
            hasToc: true,
            roots: () => rendition.getContents().map(c => c.document.body),
            setHighlight: on => rendition.getContents().forEach(c => c.document.body.classList.toggle('bl-off', !on))
        };
    }

    // ---------- PDF ----------
    async function openPdf() {
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs/pdf.worker.min.js';
        const task = pdfjsLib.getDocument({ data: new Uint8Array(file.data), isEvalSupported: false });
        task.onPassword = (cb, reason) => {
            const pw = prompt(reason === 2 ? 'Невірний пароль. Введіть пароль до PDF:' : 'Цей PDF захищено паролем. Введіть пароль:');
            if (pw === null) task.destroy(); else cb(pw);
        };
        const pdf = await BL.withTimeout(task.promise, 60000, 'PDF відкривається занадто довго');
        const total = pdf.numPages;
        const view = $('pdfView');
        view.hidden = false;
        const slider = $('slider');
        slider.disabled = total < 2;

        const cache = new Map();
        const modes = new Map(); // страница → 'text' | 'image'
        let page = Math.min(Math.max(state.page || 1, 1), total);
        let pageToken = 0;

        async function extract(n) {
            if (cache.has(n)) return cache.get(n);
            const r = await BL.pdfText.extractParagraphs(pdf, n);
            cache.set(n, r);
            if (cache.size > 10) cache.delete(cache.keys().next().value);
            return r;
        }

        async function show(n, toBottom) {
            Sheet.close();
            const my = ++pageToken;
            page = Math.min(Math.max(n, 1), total);
            const r = await extract(page);
            if (my !== pageToken) return;

            const sparse = r.chars < 80;                       // пустая/почти пустая страница: картинка, скан, обложка
            const mode = modes.get(page) || (sparse ? 'image' : 'text');
            const showFigure = mode === 'image';
            const showText = !showFigure || (sparse && r.paras.length > 0);

            let h = '<article class="pdf-page"><div class="pdf-tools"><button class="pill small" data-act="toggle">' +
                (showFigure ? UK.showTxt : UK.showImg) + '</button></div>';
            if (showFigure) h += '<div class="pdf-figure" id="pdfFig"><span class="spinner"></span></div>';
            if (showFigure && r.chars === 0) h += `<p class="muted center note">${UK.noText}</p>`;
            if (showText) h += r.paras.map(p => p.head ? `<h3>${BL.esc(p.text)}</h3>` : `<p>${BL.esc(p.text)}</p>`).join('');
            if (!showFigure && r.paras.length === 0) h += `<p class="muted center">Не вдалося отримати текст сторінки.</p>`;
            h += '</article>';

            view.innerHTML = h;
            if (!showFigure) BL.markWords(view, seenKeys);
            else if (showText) BL.markWords(view, seenKeys);
            view.scrollTop = toBottom ? view.scrollHeight : 0;

            $('pageInfo').textContent = UK.page(page, total);
            slider.value = total > 1 ? Math.round((page - 1) / (total - 1) * 1000) : 0;
            state.page = page; state.progress = total > 1 ? (page - 1) / (total - 1) : 1;
            persist();

            if (showFigure) {
                try {
                    const width = Math.min(view.clientWidth - 40, 900);
                    const canvas = await BL.pdfText.renderPage(pdf, page, width, Math.min(window.devicePixelRatio || 1, 2));
                    const fig = $('pdfFig');
                    if (my === pageToken && fig) { fig.innerHTML = ''; fig.appendChild(canvas); }
                } catch (e) {
                    const fig = $('pdfFig');
                    if (fig) fig.innerHTML = '<p class="muted center">Не вдалося відобразити сторінку.</p>';
                }
            }
            if (page < total) extract(page + 1).catch(() => { });  // заранее готовим следующую страницу
        }

        // кнопка «показать как изображение / текст» — до общего обработчика кликов
        view.addEventListener('click', e => {
            const b = e.target.closest && e.target.closest('[data-act="toggle"]');
            if (!b) return;
            e.stopImmediatePropagation();
            const cur = modes.get(page) || ((cache.get(page) || { chars: 100 }).chars < 80 ? 'image' : 'text');
            modes.set(page, cur === 'image' ? 'text' : 'image');
            show(page);
        });
        attachInput(document, null, view);

        slider.addEventListener('change', () => show(Math.round(slider.value / 1000 * (total - 1)) + 1));

        await show(page);
        $('loading').hidden = true;
        view.classList.toggle('no-seen', !BL.settings.get().highlight);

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
            hasToc: false,
            roots: () => [view],
            setHighlight: on => view.classList.toggle('no-seen', !on)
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
        document.querySelectorAll('#flowSeg button').forEach(b => b.classList.toggle('on', b.dataset.flow === s.flow));
        const hl = $('hlBtn');
        hl.classList.toggle('on', s.highlight);
        hl.setAttribute('aria-pressed', String(s.highlight));
        if (adapter) { adapter.applyStyle(); adapter.setHighlight(s.highlight); }
    }
    $('themeSeg').addEventListener('click', e => { if (e.target.dataset.theme) { BL.settings.set({ theme: e.target.dataset.theme }); applySettings(); } });
    $('fontSeg').addEventListener('click', e => { if (e.target.dataset.font) { BL.settings.set({ font: e.target.dataset.font }); applySettings(); } });
    $('flowSeg').addEventListener('click', e => {
        if (!e.target.dataset.flow) return;
        BL.settings.set({ flow: e.target.dataset.flow }); applySettings();
        if (meta.type === 'pdf') BL.toast('Режим прокрутки стосується лише EPUB');
    });
    $('fontPlus').addEventListener('click', () => { BL.settings.set({ fontSize: Math.min(220, BL.settings.get().fontSize + 10) }); applySettings(); });
    $('fontMinus').addEventListener('click', () => { BL.settings.set({ fontSize: Math.max(70, BL.settings.get().fontSize - 10) }); applySettings(); });
    $('hlBtn').addEventListener('click', () => {
        const on = !BL.settings.get().highlight;
        BL.settings.set({ highlight: on }); applySettings();
        BL.toast(on ? 'Підсвічування перекладених слів увімкнено' : 'Підсвічування вимкнено');
    });
    $('settingsBtn').addEventListener('click', () => { Sheet.close(); $('settingsSheet').hidden = false; });
    $('settingsClose').addEventListener('click', () => { $('settingsSheet').hidden = true; });
    $('tocBtn').addEventListener('click', () => {
        if (!adapter || !adapter.hasToc) { BL.toast('Для PDF зміст недоступний — скористайтесь повзунком'); return; }
        Sheet.close(); $('tocSheet').hidden = false;
    });
    $('tocClose').addEventListener('click', () => { $('tocSheet').hidden = true; });
    $('prevBtn').addEventListener('click', () => { Sheet.close(); adapter && adapter.prev(); });
    $('nextBtn').addEventListener('click', () => { Sheet.close(); adapter && adapter.next(); });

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
