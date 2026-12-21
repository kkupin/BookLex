/*
 * Определение слова и предложения по месту касания.
 * Работает и в обычном документе (PDF-режим), и внутри iframe EPUB (передаём doc iframe-а).
 */
(function () {
    'use strict';
    const BL = (window.BL = window.BL || {});

    const WORD_CH = /[\p{L}\p{M}'’\-]/u;
    const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TD', 'TH', 'SECTION', 'ARTICLE', 'BODY', 'PRE', 'DD', 'DT', 'FIGCAPTION']);
    const ABBR = /\b(Mr|Mrs|Ms|Dr|Prof|St|Jr|Sr|vs|etc|No|Inc|Ltd|Co|Fig|e\.g|i\.e)\.$/i;

    function caretFromPoint(doc, x, y) {
        if (doc.caretPositionFromPoint) {
            const p = doc.caretPositionFromPoint(x, y);
            return p ? { node: p.offsetNode, offset: p.offset } : null;
        }
        if (doc.caretRangeFromPoint) {
            const r = doc.caretRangeFromPoint(x, y);
            return r ? { node: r.startContainer, offset: r.startOffset } : null;
        }
        return null;
    }

    function blockOf(node) {
        let el = node.parentNode;
        while (el && el.nodeType === 1 && !BLOCK_TAGS.has(el.tagName)) el = el.parentNode;
        return el || node.ownerDocument.body;
    }

    function sentenceAround(doc, block, node, start, end) {
        const walker = doc.createTreeWalker(block, 4 /* SHOW_TEXT */);
        let text = '', pos = -1;
        while (walker.nextNode()) {
            const n = walker.currentNode;
            if (n === node) pos = text.length + start;
            text += n.nodeValue;
        }
        if (pos < 0) return '';
        const wordEnd = pos + (end - start);

        // границы предложений: .!?… + необязательные закрывающие кавычки + пробел
        const re = /[.!?…]+["”’')\]]*\s+/g;
        let sStart = 0, sEnd = text.length, m;
        while ((m = re.exec(text))) {
            const boundary = m.index + m[0].length;
            const before = text.slice(0, m.index + m[0].trimEnd().length);
            if (ABBR.test(before)) continue;
            if (boundary <= pos) sStart = boundary;
            else if (m.index >= wordEnd - 1) { sEnd = m.index + m[0].trimEnd().length; break; }
        }
        return text.slice(sStart, sEnd).replace(/\s+/g, ' ').replace(/\u00ad/g, '').trim();
    }

    /**
     * @returns {{word:string, sentence:string, range:Range, doc:Document}|null}
     */
    BL.wordAt = function (doc, x, y) {
        const caret = caretFromPoint(doc, x, y);
        if (!caret || !caret.node || caret.node.nodeType !== 3) return null;

        const node = caret.node;
        const text = node.nodeValue;
        let s = Math.min(caret.offset, text.length), e = s;
        while (s > 0 && WORD_CH.test(text[s - 1])) s--;
        while (e < text.length && WORD_CH.test(text[e])) e++;
        while (s < e && /['’\-]/.test(text[s])) s++;
        while (e > s && /['’\-]/.test(text[e - 1])) e--;
        if (s >= e) return null;

        const range = doc.createRange();
        range.setStart(node, s);
        range.setEnd(node, e);

        // касание должно быть действительно по слову (а не по пустому месту рядом)
        let hit = false;
        for (const r of range.getClientRects()) {
            if (x >= r.left - 6 && x <= r.right + 6 && y >= r.top - 6 && y <= r.bottom + 6) { hit = true; break; }
        }
        if (!hit) return null;

        const word = text.slice(s, e);
        if (!/\p{L}/u.test(word)) return null;
        const sentence = sentenceAround(doc, blockOf(node), node, s, e);
        return { word, sentence, range, doc };
    };

    // ---------- подсветка выбранного слова ----------
    let current = null;
    BL.highlight = function (range, doc) {
        BL.clearHighlight();
        try {
            const span = doc.createElement('span');
            span.className = 'bl-hl';
            range.surroundContents(span);
            current = span;
        } catch (e) { current = null; }
    };
    BL.clearHighlight = function () {
        if (!current) return;
        try {
            const parent = current.parentNode;
            if (parent) {
                while (current.firstChild) parent.insertBefore(current.firstChild, current);
                parent.removeChild(current);
                parent.normalize();
            }
        } catch (e) { /* узел мог исчезнуть при перелистывании */ }
        current = null;
    };

    // ---------- подсветка уже переведённых слов ----------
    /**
     * Оборачивает в <span class="bl-seen"> все вхождения слов из набора words (нормализованные ключи).
     * Обходит только текстовые узлы, меняет лишь те, где есть совпадения — быстро даже для длинных глав.
     * Повторный вызов безопасен: уже размеченные слова пропускаются.
     */
    BL.markWords = function (root, words) {
        if (!root || !words || !words.size) return 0;
        const doc = root.ownerDocument;
        const nodes = [];
        const walker = doc.createTreeWalker(root, 4, {
            acceptNode(n) {
                const p = n.parentNode;
                if (!p || !n.nodeValue || n.nodeValue.length < 2) return 2;
                const tag = p.nodeName;
                if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return 2;
                if (p.className === 'bl-seen') return 2;
                return 1;
            }
        });
        while (walker.nextNode()) nodes.push(walker.currentNode);

        const re = /[\p{L}\p{M}][\p{L}\p{M}'’\-]*/gu;
        let count = 0;
        for (const n of nodes) {
            const text = n.nodeValue;
            let m, last = 0, frag = null;
            re.lastIndex = 0;
            while ((m = re.exec(text))) {
                const tok = m[0].replace(/['’\-]+$/, '');
                if (!tok) continue;
                if (!words.has(BL.normWord(tok))) continue;
                frag = frag || doc.createDocumentFragment();
                if (m.index > last) frag.appendChild(doc.createTextNode(text.slice(last, m.index)));
                const span = doc.createElement('span');
                span.className = 'bl-seen';
                span.textContent = tok;
                frag.appendChild(span);
                last = m.index + tok.length;
                count++;
            }
            if (frag) {
                if (last < text.length) frag.appendChild(doc.createTextNode(text.slice(last)));
                n.parentNode.replaceChild(frag, n);
            }
        }
        return count;
    };

    // для тестов в Node (jsdom)
    if (typeof module !== 'undefined' && module.exports) module.exports = BL;
})();
