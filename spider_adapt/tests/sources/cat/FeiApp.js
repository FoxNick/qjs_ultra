// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

let host = 'https://ysc.yy-fun.cc/feiapp';
const headers = {'User-Agent': 'okhttp/4.9.3'};

async function init(cfg) {
    if (cfg.ext) {
        host = cfg.ext.trim();
        if (host.startsWith('http')) {
            host = host.replace(/\/$/, '');
        }
    }
}

async function home(filter) {
    const url = `${host}/api.php?type=getsort`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    const classes = [];
    const filters = {};
    if (json.list) {
        for (const i of json.list) {
            const type_id = i.type_id.toString();
            classes.push({type_id: type_id, type_name: i.type_name});
            if (i.type_extend) {
                const extend = i.type_extend;
                const filter_list = [];
                if (extend.class) {
                    const value_list = [{ "n": "全部", "v": "全部" }];
                    const splitClass = extend.class.split(',');
                    for (const val of splitClass) {
                        if (val.trim()) {
                            value_list.push({ "n": val.trim(), "v": val.trim() });
                        }
                    }
                    filter_list.push({ "key": "class", "name": "类型", "init": "全部", "value": value_list });
                }
                if (extend.year) {
                    const value_list = [{ "n": "全部", "v": "全部" }];
                    const splitYear = extend.year.split(',');
                    for (const val of splitYear) {
                        if (val.trim()) {
                            value_list.push({ "n": val.trim(), "v": val.trim() });
                        }
                    }
                    filter_list.push({ "key": "year", "name": "年份", "init": "全部", "value": value_list });
                }
                if (filter_list.length > 0) {
                    filters[type_id] = filter_list;
                }
            }
        }
    }
    return JSON.stringify({class: classes, filters: filters});
}

async function homeVod() {
    const url = `${host}/api.php?type=getHome`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    const videos = [];
    for (const key in json) {
        const j = json[key];
        if (typeof j === 'object' && j !== null) {
            const lis = j.list;
            if (Array.isArray(lis)) {
                lis.forEach(v => {
                    videos.push({
                        vod_id: v.vod_id,
                        vod_name: v.vod_name,
                        vod_pic: v.vod_pic,
                        vod_remarks: v.vod_remarks
                    });
                });
            }
        }
    }
    return JSON.stringify({ list: videos });
}

async function category(tid, pg, filter, extend) {
    const tag = extend.class || '全部';
    const year = extend.year || '全部';
    const url = `${host}/api.php?type=getvod&type_id=${tid}&page=${pg}&tag=${encodeURIComponent(tag)}&year=${encodeURIComponent(year)}`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    return JSON.stringify({list: json.list, page: parseInt(pg)});
}

async function search(wd, quick, pg) {
    const url = `${host}/api.php?type=getsearch&text=${encodeURIComponent(wd)}`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    if (json.list) {
        for (const i of json.list) {
            if (!i.vod_content) {
                i.vod_content = i.vod_blurb;
            }
        }
    }
    return JSON.stringify({list: json.list,page: parseInt(pg)});
}

async function detail(id) {
    const url = `${host}/api.php?type=getVodinfo&id=${id}`;
    const res = await req(url, { headers: headers });
    const json = JSON.parse(res.content);
    const show = [];
    const vod_play_url = [];
    if (json.vod_player && json.vod_player.list) {
        for (const i of json.vod_player.list) {
            const from = i.from || '';
            const ps = i.ps || '';
            if (ps === from) {
                show.push(from);
            } else {
                show.push(`${ps.replace('(广告勿信)', '')} (${from})`);
            }
            const play_url = i.url || '';
            const processedUrls = play_url.split('#').map(item => `${item}@${id}`).join('#');
            vod_play_url.push(processedUrls);
        }
    }
    const video = {
        vod_id: json.vod_id,
        vod_name: json.vod_name,
        vod_pic: json.vod_pic,
        vod_class: json.vod_class,
        vod_actor: json.vod_actor,
        vod_blurb: json.vod_blurb,
        vod_content: json.vod_blurb,
        vod_remarks: json.vod_remarks,
        vod_year: json.vod_year,
        vod_area: json.vod_area,
        vod_play_from: show.join('$$$'),
        vod_play_url: vod_play_url.join('$$$')
    };
    return JSON.stringify({ list: [video] });
}

async function play(flag, id, flags) {
    let jx = 0;
    let ua = 'Dalvik/2.1.0 (Linux; U; Android 14; Xiaomi 15 Build/SQ3A.220705.004)';
    const ua2 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36';
    let url = '';
    const parts = id.split('@');
    const vod_url = parts[0];
    const vod_id = parts[1] || '';
    try {
        const jxUrl = `${host}/api.php?type=jx&vodurl=${encodeURIComponent(vod_url)}&vodid=${vod_id}`;
        const res = await req(jxUrl, { headers: headers });
        const json = JSON.parse(res.content);
        const play_url = json.url;
        if (play_url && play_url.startsWith('http')) {
            url = play_url;
        }
    } catch (e) {}
    if (!url) {
        url = vod_url;
        if (/(?:www\.iqiyi|v\.qq|v\.youku|www\.mgtv|www\.bilibili)\.com/.test(vod_url)) {
            jx = 1;
            ua = ua2;
        }
    }
    return JSON.stringify({jx: jx, parse: 0, url: url, header: {'User-Agent': ua}});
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