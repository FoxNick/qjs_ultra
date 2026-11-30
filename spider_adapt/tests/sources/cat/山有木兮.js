// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

import { Crypto } from 'assets://js/lib/cat.js';
const BASE_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Cache-Control': 'no-cache',
    'Pragma': 'no-cache',
    'Priority': 'u=1, i',
    'Sec-Ch-Ua': '"Not(A:Brand";v="8", "Chromium";v="144", "Google Chrome";v="144"',
    'Sec-Ch-Ua-Mobile': '?0',
    'Sec-Ch-Ua-Platform': '"Windows"',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'same-origin',
    'X-Platform': 'web'
};
let security = {
    reportId: 'x-report-id',
    session: '',
    traceId: ''
}, HOST = 'https://film.symx.club';

function decryptHex(str) {
    const CONFIG_KEY = '0x1A2B3C4D5E6F7A8B9C';
    let res = '';
    for (let i = 0; i < str.length; i += 2) {
        const charCode = parseInt(str.substr(i, 2), 16);
        res += String.fromCharCode(charCode ^ CONFIG_KEY.charCodeAt((i / 2) % CONFIG_KEY.length));
    }
    return res;
}

function getTimestamp() {
    const ts = new Date().getTime().toString();
    const prefix = ts.slice(0, -1);
    const sum = prefix.split('').reduce((acc, curr) => acc + parseInt(curr), 0);
    return prefix + (sum % 10);
}

function generateSign(apiPath, ts) {
    const cleanPath = apiPath.split('?')[0].replace(HOST, '').replace(/^\/api/, '');
    const s = {
        p: cleanPath,
        t: ts,
        s: 'symx_' + security.session
    };
    let u = security.traceId.split('').map(c => s[c] || '').join('');
    u = u.replace(/1/g, 'i').replace(/0/g, 'o').replace(/5/g, 's');
    return Crypto.HmacSHA256(u, security.session).toString();
}

function buildQuery(params) {
    return Object.keys(params)
        .map(key => {
            return key + '=' + encodeURIComponent(params[key]);
        })
        .join('&');
}

async function requestApi(path, options = {}) {
    const url = path.startsWith('http') ? path : `${HOST}${path}`;
    const ts = getTimestamp();
    const sign = generateSign(url, ts);
    const headers = {
        ...BASE_HEADERS,
        [security.reportId]: sign,
        'x-timestamp': ts,
        'referer': options.referer || `${HOST}/index`
    };
    try {
        const resp = await req(url, { headers: headers });
        const json = JSON.parse(resp.content);
        if (json.code === 200 && json.data) {
            return json.data;
        }
        return null;
    } catch (e) {
        console.log(`Req Error [${path}]: ${e.message}`);
        return null;
    }
}

async function init(cfg) {
    if (cfg.ext && cfg.ext.startsWith('http')) {
        HOST = cfg.ext.trim().replace(/\/$/, '');
    }
    const data = await requestApi('/api/system/config');
    if (data) {
        security = {
            reportId: decryptHex(data.reportId),
            session: decryptHex(data.session),
            traceId: decryptHex(data.traceId)
        };
        console.log('Security Initialized');
    }
}

async function home(filter) {
    const categoryList = await requestApi('/api/category/top');
    if (!categoryList) return '{}';
    const classes = [];
    const filters = {};
    const filterTasks = categoryList.map(async (item) => {
        const typeId = item.id.toString();
        classes.push({ type_id: typeId, type_name: item.name });
        try {
            const filterData = await requestApi(`/api/film/category/filter?categoryId=${typeId}`, {
                referer: `${HOST}/category/${typeId}`
            });
            if (filterData) {
                const typeFilters = [];
                const addOpt = (key, name, opts) => {
                    if (opts && opts.length) {
                        typeFilters.push({
                            key, name, init: '',
                            value: [{ n: '全部', v: '' }, ...opts.map(o => ({ n: o, v: o }))]
                        });
                    }
                };
                addOpt('area', '地区', filterData.areaOptions);
                addOpt('year', '年份', filterData.yearOptions);
                addOpt('language', '语言', filterData.languageOptions);
                if (filterData.sortOptions && filterData.sortOptions.length) {
                    typeFilters.push({
                        key: 'sort', name: '排序',
                        init: filterData.sortOptions[0].value,
                        value: filterData.sortOptions.map(o => ({ n: o.label, v: o.value }))
                    });
                }
                if (typeFilters.length) filters[typeId] = typeFilters;
            }
        } catch (e) {}
    });
    await Promise.all(filterTasks);
    return JSON.stringify({ class: classes, filters: filters });
}

async function homeVod() {
    const data = await requestApi('/api/film/category');
    const videos = [];
    if (data) {
        data.forEach(cat => {
            (cat.filmList || []).forEach(v => {
                videos.push({
                    vod_id: v.id.toString(),
                    vod_name: v.name,
                    vod_pic: v.cover,
                    vod_remarks: v.doubanScore || ''
                });
            });
        });
    }
    return JSON.stringify({ list: videos });
}

async function category(tid, pg, filter, extend) {
    const params = {
        area: extend.area || '',
        categoryId: tid,
        language: extend.language || '',
        pageNum: pg,
        pageSize: '15',
        sort: extend.sort || 'updateTime',
        year: extend.year || ''
    };
    const query = buildQuery(params);
    const data = await requestApi(`/api/film/category/list?${query}`, {
        referer: `${HOST}/category/${tid}`
    });
    const videos = [];
    if (data && data.list) {
        data.list.forEach(v => {
            videos.push({
                vod_id: v.id.toString(),
                vod_name: v.name,
                vod_pic: v.cover,
                vod_remarks: v.updateStatus
            });
        });
    }
    return JSON.stringify({ list: videos, page: parseInt(pg) });
}

async function search(wd, quick, pg = 1) {
    const data = await requestApi(`/api/film/search?keyword=${encodeURIComponent(wd)}&pageNum=${pg}&pageSize=10`, {
        referer: `${HOST}/search?keyword=${encodeURIComponent(wd)}`
    });
    const videos = [];
    if (data && data.list) {
        data.list.forEach(v => {
            videos.push({
                vod_id: v.id.toString(),
                vod_name: v.name,
                vod_pic: v.cover,
                vod_remarks: v.updateStatus,
                vod_year: v.year,
                vod_area: v.area,
                vod_director: v.director
            });
        });
    }
    return JSON.stringify({ list: videos, page: parseInt(pg) });
}

async function detail(id) {
    const data = await requestApi(`/api/film/detail?id=${id}`, { referer: `${HOST}/` });
    if (!data) return '{}';
    const playFrom = [];
    const playUrls = [];
    (data.playLineList || []).forEach(line => {
        playFrom.push(line.playerName);
        const urls = line.lines.map(u => `${u.name}$${u.id}`).join('#');
        playUrls.push(urls);
    });
    const video = {
        vod_id: data.id.toString(),
        vod_name: data.name,
        vod_pic: data.cover,
        vod_year: data.year,
        vod_area: data.other,
        vod_actor: data.actor,
        vod_director: data.director,
        vod_content: data.blurb,
        vod_score: data.doubanScore,
        vod_play_from: playFrom.join('$$$'),
        vod_play_url: playUrls.join('$$$'),
        type_name: data.vod_class || ''
    };
    return JSON.stringify({ list: [video] });
}

async function play(flag, id, flags) {
    const data = await requestApi(`/api/line/play/parse?lineId=${id}`, {
        referer: `${HOST}/`
    });
    return JSON.stringify({ jx: 0, parse: 0, url: data || '', header: { 'User-Agent': BASE_HEADERS['User-Agent']} });
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        search: search,
        detail: detail,
        play: play
    };
}