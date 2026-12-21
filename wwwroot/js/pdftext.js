/*
 * Извлечение текста из PDF в абзацы (для режима «перетекающего» чтения на телефоне/ПК).
 * Работает и в браузере (BL.pdfText), и в Node (для тестов).
 */
(function (root) {
    'use strict';
    const api = {};

    function clean(t) {
        return t.normalize('NFKC')            // лигатуры ﬁ → fi, ﬂ → fl
            .replace(/\u00ad/g, '')            // мягкие переносы
            .replace(/[\u0000-\u001f]/g, ' ')
            .replace(/\s+/g, ' ').trim();
    }

    /** @returns {Promise<{paras: {text:string, head:boolean}[], chars:number}>} */
    api.extractParagraphs = async function (pdf, n) {
        let tc;
        try {
            const page = await pdf.getPage(n);
            tc = await page.getTextContent();
        } catch (e) {
            return { paras: [], chars: 0, error: e };
        }

        // 1) элементы → строки (по близости координаты Y)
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
            l.text = clean(t);
        }
        let ls = lines.filter(l => l.text);
        if (ls.length && /^\d{1,4}$/.test(ls[0].text)) ls = ls.slice(1);                       // номер страницы сверху
        if (ls.length && /^\d{1,4}$/.test(ls[ls.length - 1].text)) ls = ls.slice(0, -1);       // и снизу

        // 2) строки → абзацы (интервал, абзацный отступ, размер шрифта, переносы слов)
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
        return { paras, chars: paras.reduce((a, p) => a + p.text.length, 0) };
    };

    /** Рисует страницу PDF на canvas (для страниц с картинками, сканов, обложек). */
    api.renderPage = async function (pdf, n, widthCss, dpr) {
        const page = await pdf.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = widthCss / base.width;
        const vp = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        canvas.style.width = Math.floor(vp.width / dpr) + 'px';
        canvas.style.height = Math.floor(vp.height / dpr) + 'px';
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
        return canvas;
    };

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else (root.BL = root.BL || {}).pdfText = api;
})(typeof window !== 'undefined' ? window : globalThis);
