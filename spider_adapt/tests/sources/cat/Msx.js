// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

import { Crypto, _ } from 'assets://js/lib/cat.js';
let host = 'http://pc.appttt.cn', key = 'yiyiyingshi@2024msx.app.hhs', siteConfig = {}, myUsername = '', dj_id = '', dj_direct = [];
const headers = {
    'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64; rv:12.0) Gecko/20100101 Firefox/21.0',
    'accept-language': 'zh-CN,zh;q=0.8'
};

async function init(cfg) {
    try {
        if (cfg.ext) {
            let ext = cfg.ext;
            if (typeof ext === 'string') ext = JSON.parse(ext);
            if (ext.host && ext.host.startsWith('http') && ext.key) {
                host = ext.host;
                key = ext.key;
                const url = `${host}/MsXapp/api.php?app=config&token=${getToken()}`;
                const res = await req(url, { headers: headers });
                const data = JSON.parse(rc4Decrypt(res.content))[0];
                siteConfig = data;
                if (!siteConfig) host = '';
            }
        }
    } catch (e) {
        host = '';
    }
}

async function home(filter) {
    const data = siteConfig;
    const categories = data['自定义分类'].split(',');
    const classes = [];
    const filters = {};
    categories.forEach(i => {
        const category = i.split('|')[0];
        classes.push({type_id: category, type_name: category});
    });
    const buildFilterList = (str, defaultVal) => {
        const list = str.split(',').map(t => ({ n: t, v: t }));
        list.unshift({ n: '全部', v: defaultVal });
        return list;
    };
    const filter_type = buildFilterList(data['筛选类型'], '类型');
    const filter_area = buildFilterList(data['筛选地区'], '地区');
    const filter_year = buildFilterList(data['筛选年份'], '年份');
    const filter_sort = [
        { n: '最新', v: '最新' },
        { n: '综合', v: '综合' },
        { n: '最热', v: '最热' }
    ];
    classes.forEach(cls => {
        filters[cls.type_id] = [
            { key: 'class', name: '类型', value: filter_type, init: '类型' },
            { key: 'area', name: '地区', value: filter_area, init: '地区' },
            { key: 'year', name: '年份', value: filter_year, init: '年份' },
            { key: 'sort', name: '排序', value: filter_sort, init: '最新' }
        ];
    });
    return JSON.stringify({class: classes, filters: filters});
}

async function homeVod() {
    const url = `${host}/MsXapp/api.php?app=indexlevel&v=,1,,20&token=${getToken()}`;
    const res = await req(url, { headers: headers });
    const data = JSON.parse(rc4Decrypt(res.content));
    return JSON.stringify({
        list: arr2vods(data)
    });
}

async function category(tid, pg, filter, extend) {
    const year = extend.year || '年份';
    const area = extend.area || '地区';
    const type = extend.class || '类型';
    const sort = extend.sort || '最新';
    const url = `${host}/MsXapp/api.php?app=datafilter&v=${tid},${pg},${year},${area},${type},${sort}&token=${getToken()}`;
    const res = await req(url, { headers: headers });
    const data = JSON.parse(rc4Decrypt(res.content));
    return JSON.stringify({
        list: arr2vods(data),
        page: parseInt(pg),
    });
}

async function search(wd, quick, pg=1) {
    const url = `${host}/MsXapp/api.php?app=search&v=${wd}&token=${getToken()}`;
    const res = await req(url, { headers: headers });
    const data = JSON.parse(rc4Decrypt(res.content));
    return JSON.stringify({
        list: arr2vods(data),
        page: parseInt(pg)
    });
}

async function detail(id) {
    const uname = await getUsername();
    const url = `${host}/MsXapp/api.php?app=vod_info&v=${id},${uname}&token=${getToken()}`;
    const res = await req(url, { headers: headers });
    const data = JSON.parse(rc4Decrypt(res.content))[0];
    if (!dj_id || !dj_direct.length) {
        const cats = siteConfig['自定义分类'].split(',');
        for (const k of cats) {
            if (k.indexOf('短剧') !== -1) {
                dj_id = k.split('|')[1];
            }
        }
        if (siteConfig['短剧不走解析特征码']) {
            dj_direct = siteConfig['短剧不走解析特征码'].split('|');
        }
    }
    const vod_play_url = [];
    const playList = _.isArray(data.vod_play_url) ? data.vod_play_url : [];
    playList.forEach(i => {
        const play_urls = i.split('#');
        const urls2 = [];
        play_urls.forEach(j => {
            const urls = j.split('$');
            const name = urls[0];
            const link = urls[1];
            const isDirect = dj_direct.some(l => link.indexOf(l) !== -1);
            let sep = '$';
            if (dj_direct.length > 0 &&
                siteConfig['短剧启动解析'] == 1 &&
                data.type_id == dj_id) {
                sep = isDirect ? '$direct@' : '$';
            }
            urls2.push(`${name}${sep}${link}`);
        });
        vod_play_url.push(urls2.join('#'));
    });
    const video = {
        vod_id: data.vod_id,
        vod_name: data.vod_name,
        vod_pic: data.vod_pic,
        vod_remarks: data.vod_remarks,
        vod_year: data.vod_year,
        vod_area: data.vod_area,
        vod_actor: data.vod_actor,
        vod_director: data.vod_director,
        vod_content: data.vod_content,
        vod_play_from: _.isArray(data.vod_play_from) ? data.vod_play_from.join('$$$') : data.vod_play_from,
        vod_play_url: vod_play_url.join('$$$'),
        type_name: data.vod_class
    };
    return JSON.stringify({list: [video]});
}

async function play(flag, id, flags) {
    let jx = 0;
    let url = '';
    let play_headers = {};
    if (id.startsWith('direct@')) {
        url = id.substring(7);
    } else {
        try {
            const apiUrl = `${host}/MsXapp/api.php?app=jxapi&v=${id}&token=${getToken()}`;
            const res = await req(apiUrl, { headers: headers });
            const data = JSON.parse(rc4Decrypt(res.content))[0];
            const pUrl = data.url;
            if (pUrl.startsWith('http') && pUrl !== id) {
                url = pUrl;
                if (data.header) {
                    try {
                        data.header.forEach(i => {
                            if (url.indexOf(i.pin) !== -1) { play_headers[i.key] = i.value;}
                        });
                    } catch (e) {}
                }
            }
        } catch (e) {}
    }
    return JSON.stringify({jx: jx, parse: 0, url: url, header: {'User-Agent': 'Lavf/57.83.100', ...play_headers}});
}

async function getUsername() {
    if (myUsername) return myUsername;
    const deviceidStorage = 'msxapp_HQAhg9cZl8';
    let deviceid = await local.get(deviceidStorage,`${key}_deviceid`);
    if (!deviceid) {
        const uuidHex = 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
        deviceid = `2${uuidHex}`;
        await local.set(deviceidStorage, `${key}_deviceid`, deviceid);
    }
    let qun = ',msx@qq@qun@741107493';
    if (typeof getProxy !== 'function'){ qun = encodeURIComponent(qun); }
    const url = `${host}/MsXapp/api.php?app=reguser_auto&v=${deviceid}${qun}&token=${getToken()}`;
    const res = await req(url, { headers: headers });
    const data = JSON.parse(rc4Decrypt(res.content))[0];
    myUsername = data.user_name;
    return myUsername;
}

function rc4Encrypt(text) {
    const keyHex = Crypto.enc.Utf8.parse(key);
    const srcHex = Crypto.enc.Utf8.parse(text);
    const encrypted = Crypto.RC4.encrypt(srcHex, keyHex, {
        mode: Crypto.mode.ECB,
        padding: Crypto.pad.NoPadding
    });
    return encrypted.ciphertext.toString(Crypto.enc.Hex);
}

function rc4Decrypt(hexStr) {
    const keyHex = Crypto.enc.Utf8.parse(key);
    const ciphertext = Crypto.enc.Hex.parse(hexStr);
    const decrypted = Crypto.RC4.decrypt({
        ciphertext: ciphertext
    }, keyHex, {
        mode: Crypto.mode.ECB,
        padding: Crypto.pad.NoPadding
    });
    return decrypted.toString(Crypto.enc.Utf8);
}

function getToken() {
    const timestamp = Date.now();
    const rand = Math.floor(Math.random() * 268435455);
    const hexHashId = `[I@${rand.toString(16).padStart(7, '0')}`;
    const raw = `${hexHashId}|${timestamp}|msxapp|${hexHashId}|${timestamp}`;
    return rc4Encrypt(raw);
}

function arr2vods(arr) {
    return _.map(arr, (i) => ({
        vod_id: i.vod_id,
        vod_name: i.vod_name,
        vod_pic: i.vod_pic,
        vod_remarks: i.vod_remarks,
        vod_year: i.vod_year,
        vod_content: i.vod_content,
        type_name: i.vod_class
    }));
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        detail: detail,
        play: play,
        search: search
    };
}
