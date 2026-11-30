import { Crypto, _ } from 'assets://js/lib/cat.js';

let host = 'https://api.dbokutv.com';
const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    'Connection': 'Keep-Alive',
    'Accept-Encoding': 'gzip',
    'Referer': 'https://www.duboku.tv/'
};

async function init(cfg) {}

async function home(filter) {
    const classes = [
        { 'type_id': 2, 'type_name': '连续剧' },
        { 'type_id': 3, 'type_name': '综艺' },
        { 'type_id': 1, 'type_name': '电影' },
        { 'type_id': 4, 'type_name': '动漫' }
    ];
    const filters = {};
    const tasks = classes.map(async (cls) => {
        const tid = cls.type_id;
        const rawUrl = `${host}/vodshow/${tid}-----------`;
        const url = getSignedUrl(rawUrl);
        try {
            const res = await req(url, { headers: headers });
            const json = JSON.parse(res.content);
            if (json && json.FilterList) {
                const typeFilters = [];
                for (const f of json.FilterList) {
                    let key = '';
                    switch (f.Class) {
                        case '剧情': key = 'class'; break;
                        case '地区': key = 'area'; break;
                        case '年份': key = 'year'; break;
                        case '语言': key = 'lang'; break;
                        case '字母': key = 'letter'; break;
                        case '排序': key = 'sort'; break;
                        case '类型': key = 'scat'; break;
                    }
                    if (key && f.OptionList && f.OptionList.length > 0) {
                        const values = [];
                        let initValue = '';
                        if (key === 'sort') {
                            f.OptionList.forEach(opt => {
                                values.push({ n: opt.Option, v: opt.Option });
                            });
                            initValue = '时间';
                        }
                        else {
                            values.push({ n: '全部', v: '' });
                            f.OptionList.forEach(opt => {
                                if (opt.Option !== '全部') {
                                    values.push({ n: opt.Option, v: opt.Option });
                                }
                            });
                            initValue = '';
                        }
                        typeFilters.push({key: key, name: f.Class, value: values, init: initValue});
                    }
                }
                if (typeFilters.length > 0) {
                    filters[tid] = typeFilters;
                }
            }
        } catch (e) {}
    });

    await Promise.all(tasks);

    return JSON.stringify({ class: classes, filters: filters });
}

async function homeVod() {
    const url = getSignedUrl(`${host}/home`);
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);

    let videos = [];
    if (json && Array.isArray(json)) {
        for (const i of json) {
            const list = i.VodList || [];
            for (const j of list) {
                videos.push({
                    'vod_id': decode(j.DId || j.DuId),
                    'vod_name': j.Name,
                    'vod_pic': decode(j.TnId),
                    'vod_remarks': j.Tag
                });
            }
        }
    }
    return JSON.stringify({ list: videos });
}

async function category(tid, pg, filter, extend) {
    const segments = new Array(12).fill('');
    segments[0] = tid;
    segments[1] = extend.area || '';
    segments[2] = extend.sort || '时间';
    segments[3] = extend.class || '';
    segments[4] = extend.lang || '';
    segments[5] = extend.letter || '';
    segments[6] = extend.scat || '';
    segments[8] = (pg.toString() === '1') ? '' : pg;
    segments[11] = extend.year || '';
    const rawUrl = `${host}/vodshow/${segments.join('-')}`;
    const url = getSignedUrl(rawUrl);
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    let videos = [];
    if (json.VodList) {
        for (const i of json.VodList) {
            videos.push({
                'vod_id': decode(i.DId || i.DuId),
                'vod_name': i.Name,
                'vod_pic': decode(i.TnId),
                'vod_remarks': i.Tag
            });
        }
    }
    let pagecount = 0;
    try {
        if (json.PaginationList) {
            for (const j of json.PaginationList) {
                if (j.Type === 'StartEnd') {
                    const pidDecoded = decode(j.PId || j.PuId);
                    const parts = pidDecoded.split('-');
                    if (parts.length > 8) {
                        const pgcount = parseInt(parts[8]);
                        if (pgcount) pagecount = pgcount;
                    }
                }
            }
            if (pagecount === 0) {
                for (const j of json.PaginationList) {
                    if (j.Type === 'ShortPage') {
                        const parts = j.Name.split('/');
                        if (parts.length > 1) {
                            const pgcount = parseInt(parts[1]);
                            if (pgcount) pagecount = pgcount;
                        }
                    }
                }
            }
        }
    } catch (e) {
        pagecount = 1;
    }
    if (pagecount === 0) pagecount = 1;
    return JSON.stringify({list: videos, page: parseInt(pg), pagecount: pagecount});
}

async function search(wd, quick, pg=1) {
    let url = getSignedUrl(`${host}/vodsearch`);
    url += `&wd=${encodeURIComponent(wd)}`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    let videos = [];
    if (json && Array.isArray(json)) {
        for (const i of json) {
            videos.push({
                'vod_id': decode(i.DId || i.DuId),
                'vod_name': i.Name,
                'vod_pic': decode(i.TnId),
                'vod_remarks': i.Tag,
                'vod_actor': i.Actor,
                'vod_score': i.Rating
            });
        }
    }
    return JSON.stringify({list: videos, page: parseInt(pg)});
}

async function detail(id) {
    const url = getSignedUrl(`${host}${id}`);
    const res = await req(url, { headers: headers });
    const data = JSON.parse(res.content);
    let play_urls = [];
    if (data.Playlist) {
        play_urls = data.Playlist.map(i => {
            return `${i.EpisodeName}$${decode(i.VId)}`;
        });
    }
    const video = {
        'vod_id': id,
        'vod_name': data.Name,
        'vod_pic': decode(data.TnId),
        'vod_remarks': `评分：${data.Rating}`,
        'vod_year': data.ReleaseYear,
        'vod_area': data.Region,
        'vod_actor': Array.isArray(data.Actor) ? data.Actor.join(',') : data.Actor,
        'vod_director': data.Director,
        'vod_content': data.Description,
        'vod_play_from': '独播库',
        'vod_play_url': play_urls.join('#'),
        'type_name': `${data.Genre},${data.Scenario},${data.Language}`
    };
    return JSON.stringify({ list: [video] });
}

async function play(flag, id, flags) {
    const url = getSignedUrl(`${host}${id}`);
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    const playHeaders = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36',
        'Accept-Encoding': 'gzip, deflate',
        'origin': 'https://w.duboku.io',
        'referer': 'https://w.duboku.io/',
        'priority': 'u=1, i'
    };
    const realUrl = decode(json.HId);
    return JSON.stringify({jx: 0, parse: 0, url: realUrl, header: playHeaders});
}

function decode(data) {
    if (!data || typeof data !== 'string') return '';
    let stripped = data.replace(/['"]/g, '');
    if (!stripped) return '';
    const segmentLength = 10;
    let processed = '';
    for (let i = 0; i < stripped.length; i += segmentLength) {
        let segment = stripped.substring(i, i + segmentLength);
        processed += segment.split('').reverse().join('');
    }
    processed = processed.replace(/\./g, '=');
    try {
        const words = Crypto.enc.Base64.parse(processed);
        return Crypto.enc.Utf8.stringify(words);
    } catch (e) {
        return '';
    }
}

function getSignedUrl(rawUrl) {
    const randomNum = Math.floor(Math.random() * 800000001);
    const valA = randomNum + 100000000;
    const valB = 900000000 - randomNum;
    const currentTimestamp = Math.floor(Date.now() / 1000).toString();
    const interleaved = interleaveStrings(`${valA}${valB}`, currentTimestamp);
    const words = Crypto.enc.Utf8.parse(interleaved);
    const ssid = Crypto.enc.Base64.stringify(words).replace(/=/g, '.');
    const randomSign = randomString(60);
    const randomToken = randomString(38);
    return `${rawUrl}?sign=${randomSign}&token=${randomToken}&ssid=${ssid}`;
}

function interleaveStrings(str1, str2) {
    let res = [];
    const minLen = Math.min(str1.length, str2.length);
    for (let i = 0; i < minLen; i++) {
        res.push(str1[i]);
        res.push(str2[i]);
    }
    res.push(str1.substring(minLen));
    res.push(str2.substring(minLen));
    return res.join('');
}

function randomString(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let res = '';
    for (let i = 0; i < len; i++) {
        res += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return res;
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
