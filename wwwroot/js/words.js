/* Мои слова: список, поиск, удаление, экспорт CSV */
(function () {
    'use strict';
    const $ = id => document.getElementById(id);
    const list = $('wordList'), emptyEl = $('wordsEmpty'), search = $('search');
    let all = [];

    function render() {
        const q = search.value.trim().toLowerCase();
        const items = all.filter(w => !q || w.display.toLowerCase().includes(q) || (w.translation || '').toLowerCase().includes(q));
        emptyEl.hidden = all.length > 0;
        list.innerHTML = items.map(w => `
            <li class="word-item" data-w="${BL.esc(w.word)}">
                <div class="wi-main">
                    <div class="wi-word">${BL.esc(w.display)} <span class="ipa">${BL.esc(w.phonetic || '')}</span></div>
                    <div class="wi-tr">${BL.esc(w.translation || '')}</div>
                    ${w.sentence ? `<div class="wi-sent muted">${BL.esc(w.sentence)}</div>` : ''}
                    ${w.bookTitle ? `<div class="wi-book muted">📖 ${BL.esc(w.bookTitle)}</div>` : ''}
                </div>
                <button class="icon-btn" data-del="${BL.esc(w.word)}" aria-label="Видалити">✕</button>
            </li>`).join('');
    }

    async function load() {
        all = (await BL.words.all()).sort((a, b) => b.addedAt - a.addedAt);
        render();
    }

    list.addEventListener('click', async e => {
        const w = e.target.dataset && e.target.dataset.del;
        if (!w) return;
        await BL.words.del(w);
        load();
    });
    search.addEventListener('input', render);

    $('exportBtn').addEventListener('click', () => {
        if (!all.length) { BL.toast('Немає слів для експорту'); return; }
        // Формат "слово;переклад;речення" — підходить для імпорту в Anki / Quizlet
        const q = s => '"' + String(s ?? '').replace(/"/g, '""') + '"';
        const csv = '\ufeff' + all.map(w => [w.display, w.translation, w.sentence].map(q).join(';')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = 'booklex-words.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });

    load();
})();
