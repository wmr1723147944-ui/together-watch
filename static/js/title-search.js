(function (root, factory) {
    if (typeof module === 'object' && module.exports)
        module.exports = factory(require('./catalog-adapters.js'), require('../vendor/pinyin-2.11.2-syllables.js'));
    else root.TogetherWatchTitleSearch = factory(root.TogetherWatchCatalogAdapters, root.TogetherWatchPinyin);
})(globalThis, function (adapters, syllables) {
    'use strict';
    const {filmKey} = adapters;

    // These are search terms only, never programme IDs or playable results.
    const seeds = [
        '斗破苍穹', '斗破苍穹 年番', '斗罗大陆', '斗罗大陆2绝世唐门', '完美世界', '凡人修仙传',
        '咒术回战', '进击的巨人', '吞噬星空', '神印王座', '仙逆', '牧神记', '石纪元', '鬼灭之刃',
        '从零开始的异世界生活', '名侦探柯南', '火影忍者', '海贼王', '航海王', '一拳超人',
        '庆余年', '琅琊榜', '漫长的季节', '流浪地球', '三体', '甄嬛传', '长安十二时辰'
    ];
    const aliases = [['海贼王', '航海王'], ['名侦探柯南', '名探偵柯南'], ['一拳超人', '一击男'],
        ['re从零开始的异世界生活','从零开始的异世界生活'],['进击的巨人','進擊的巨人']];
    const han = /\p{Script=Han}/u;
    let readings;
    function pronunciations(c) {
        if (!readings) {
            readings = new Map();
            for (const [syllable, chars] of Object.entries(syllables || {})) {
                for (const char of chars) {
                    if (!readings.has(char)) readings.set(char, []);
                    readings.get(char).push(syllable);
                }
            }
        }
        return readings.get(c) || [c];
    }

    // Keep possible offsets, not every combination of polyphonic characters.
    function phonetic(title, query, initials) {
        let offsets = new Set([0]);
        for (const c of title) {
            const next = new Set();
            for (const syllable of pronunciations(c)) {
                const token = initials ? syllable[0] : syllable;
                for (const i of offsets) {
                    if (query.startsWith(token, i)) next.add(i + token.length);
                    else if (token.startsWith(query.slice(i))) return 'prefix';
                }
            }
            if (!next.size) return '';
            offsets = next;
        }
        return offsets.has(query.length) ? 'full' : '';
    }

    function oneEdit(a, b) {
        if (Math.abs(a.length - b.length) > 1 || a === b) return false;
        if (a.length > b.length) return oneEdit(b, a);
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        return a.slice(i + Number(a.length === b.length)) === b.slice(i + 1);
    }
    function edition(key) {
        return (key.match(/第\d+[季部期]|\d+|剧场版|电影版|特别篇|新编集版|年番|国语|粤语|日语|ova|oad/g) || []).join('|');
    }
    function closeTitle(key, title) {
        return key.length >= 3 && han.test(key) && han.test(title)
            && edition(key) === edition(title) && oneEdit(key, title);
    }
    function matchesProbe(key, name) {
        if (name.includes(key) || closeTitle(key, name)) return true;
        // A provider may list only labelled seasons. Match the base title if
        // the query did not specify an edition; keep the actual label on cards.
        if (edition(key)) return false;
        const base = name.replace(/(?:第\d+[季部]|剧场版|电影版|特别篇|年番|ova|oad)+$/, '');
        return base !== name && closeTitle(key, base);
    }
    function alternate(key) {
        for (const [a, b] of aliases) {
            if (key.startsWith(a)) return b + key.slice(a.length);
            if (key.startsWith(b)) return a + key.slice(b.length);
        }
        return '';
    }

    function createIndex() {
        const titles = new Map();
        function add(title) {
            if (typeof title !== 'string' || title.length > 80) return;
            const key = filmKey(title);
            if (!key || titles.has(key) || !han.test(key)) return;
            titles.set(key, title.trim());
            if (titles.size > 600) titles.delete(titles.keys().next().value);
        }
        function reset() { titles.clear(); seeds.forEach(add); }
        reset();
        function rank(key) {
            const latin = /^[a-z][a-z0-9]{1,39}$/.test(key);
            const matches = [];
            for (const [name, title] of titles) {
                let score;
                if (key === name) score = 0;
                else if (name.startsWith(key)) score = 1;
                else if (name.includes(key)) score = 2;
                else if (latin) {
                    const full = phonetic(name, key, false), short = phonetic(name, key, true);
                    if (full === 'full' || short === 'full') score = 3;
                    else if (full || short) score = 5;
                } else if (closeTitle(key, name)) score = 4;
                if (score !== undefined) matches.push({title, score});
            }
            return matches.sort((a,b) => a.score - b.score || a.title.length - b.title.length);
        }
        function suggest(value) {
            const key = filmKey(value);
            if (!key) return [];
            const names = rank(key).filter(m => m.score !== 0).map(m => m.title);
            const alias = alternate(key);
            if (alias) names.unshift(alias);
            return [...new Set(names)].slice(0, 5);
        }
        function plan(value) {
            const key = filmKey(value);
            if (!key) return [];
            const alias = alternate(key);
            const matches = rank(key);
            // Never guess between two equally plausible corrections. Suggestions
            // remain clickable even when a single automatic correction is unsafe.
            const best = matches[0];
            const resolved = alias || (best && [3,4].includes(best.score)
                && best.score !== matches[1]?.score ? best.title : '');
            if (resolved) {
                const target = filmKey(resolved);
                return [{q:resolved, accept:title => filmKey(title).includes(target)}];
            }
            if (best?.score <= 2 || !han.test(key) || key.length < 3 || key.length > 40) return [];
            // One wrong character cannot damage both non-overlapping halves.
            // Never ask a site to enumerate everything containing just one Hanzi.
            const width = Math.max(2, Math.floor(key.length / 2));
            const parts = new Set([key.slice(0,width), key.slice(-width)]);
            return [...parts].filter(part => han.test(part) && !/^第?\d+[季部]$/.test(part))
                .map(q => ({q, accept:title => matchesProbe(key, filmKey(title))}));
        }
        return {add, reset, suggest, plan};
    }
    // Alternative-source searches must not merge a fuzzy hit into an exact
    // catalogue card. Present it separately and require a deliberate selection.
    function sourceRank(query,title){
        const key=filmKey(query), candidate=filmKey(title);
        if(!key || !candidate)return -1;
        if(candidate===key)return 0;
        if(alternate(key)===candidate)return 1;
        return closeTitle(key,candidate)?2:-1;
    }
    function sourceTerms(value,index){
        const key=filmKey(value);
        if(!key)return [];
        const terms=[value];
        const base=key.replace(/(?:第\d+[季部期]|年番|剧场版|电影版|特别篇|新编集版)+$/,'');
        const alias=alternate(key);
        if(alias)terms.push(alias.replace(/第\d+[季部期]$/,'').replace(/^re从零开始/,'Re:从零开始'));
        for(const step of index.plan(value)){
            if(closeTitle(key,filmKey(step.q)))terms.push(step.q);
        }
        if(!alias && terms.length===1 && han.test(base) && base.length>=4 && base.length<=40){
            const width=Math.floor(base.length/2);
            for(const part of [base.slice(0,width),base.slice(-width)])if(han.test(part))terms.push(part);
        }
        if(base.length>=2 && han.test(base) && base!==key)terms.push(base.replace(/^re从零开始/,'Re:从零开始'));
        return [...new Set(terms)].slice(0,3);
    }
    return {createIndex,sourceRank,sourceTerms};
});
