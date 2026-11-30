// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

import {Crypto} from 'assets://js/lib/cat.js';
const cat = typeof js2Proxy === 'function' && typeof desX === 'function' && typeof getProxy !== 'function';

// ==================== 配置区 ====================
const HOST = 'http://tv.ising.migu.cn';
const E_KEY = '9HkocpYLeG1LNi5m';
const LRC_KEY = '%$457632';
const VERSION = '2.0';
const PAGE_SIZE = 20;
const HEADERS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'};

const CUSTOM_MAC = '';
const CUSTOM_STBID = '';

// 分类ID
const TID_RECOMMEND = 'recommend';
const TID_RANK = 'rank';
const TID_SONGLIST = 'songlist';
const TID_SINGER = 'singer';

// 歌手榜特殊columnno前缀(不会与真实columnno冲突)
const SINGER_PREFIX = 'singer_';

// 榜单列表(伪筛选项) - home() 中动态获取，此处为 fallback
let RANK_COLUMNS = [
    { n: '咪咕热歌榜', v: '22495f10dc0248daa6ec0159ced4bee3' },
    { n: '咪咕飙升榜', v: '8c355f9ef2e24790b3dcddd5dc8276e2' },
    { n: '华语金曲榜', v: 'b0cbe2648a3f46d2b4a9327f1c439533' },
    { n: '童歌精选榜', v: 'b21a6f302f1444d3a3238036940c050d' },
    { n: '红歌军旅榜', v: '7b5f4f9026e14cc089dc93360ce27221' },
    { n: '影视金曲榜', v: '6fdea7719ada4d428570056d04a45055' },
    { n: '粤语劲歌榜', v: '93cdde25bee94b57bc4e24cca67cc8a8' },
    { n: '经典对唱榜', v: '4f8a4dcf15364f598b05b8aa4a935ff7' },
    { n: '新歌推荐榜', v: '0f27bda24f00421cabc2a31377d90150' },
    { n: '热门男歌手榜', v: SINGER_PREFIX + '1' },
    { n: '热门女歌手榜', v: SINGER_PREFIX + '2' },
    { n: '热门组合榜', v: SINGER_PREFIX + '3' }
];

// ==================== 工具函数 ====================

let cachedMac = '';
let cachedStbid = '';

function genMac() {
    let hex = '0123456789ABCDEF';
    let mac = '';
    for (let i = 0; i < 12; i++) mac += hex[Math.floor(Math.random() * 16)];
    return '|' + mac;
}

function genStbid() {
    let hex = '0123456789abcdef';
    let stbid = '';
    for (let i = 0; i < 16; i++) stbid += hex[Math.floor(Math.random() * 16)];
    return stbid;
}

async function initDevice() {
    if (cachedMac && cachedStbid) return;
    if (CUSTOM_MAC) {
        cachedMac = CUSTOM_MAC;
    } else {
        try {
            let v = await local.get('migu', 'mac');
            if (v) { cachedMac = v; } else { cachedMac = genMac(); await local.set('migu', 'mac', cachedMac); }
        } catch (e) { cachedMac = genMac(); }
    }
    if (CUSTOM_STBID) {
        cachedStbid = CUSTOM_STBID;
    } else {
        try {
            let v = await local.get('migu', 'stbid');
            if (v) { cachedStbid = v; } else { cachedStbid = genStbid(); await local.set('migu', 'stbid', cachedStbid); }
        } catch (e) { cachedStbid = genStbid(); }
    }
}

function genSalt() {
    let salt = '';
    for (let i = 0; i < 6; i++) salt += Math.floor(Math.random() * 10);
    return salt;
}

function genKey(salt) {
    return md5X(salt + E_KEY).substring(0, 24);
}

function encrypt(plaintext, key) {
    let encKey = Crypto.enc.Utf8.parse(key);
    return Crypto.TripleDES.encrypt(plaintext, encKey, { mode: Crypto.mode.ECB, padding: Crypto.pad.Pkcs7 }).toString();
}

function decrypt(ciphertext, key) {
    let decKey = Crypto.enc.Utf8.parse(key);
    let decResult = Crypto.TripleDES.decrypt(
        { ciphertext: Crypto.enc.Base64.parse(ciphertext) },
        decKey,
        { mode: Crypto.mode.ECB, padding: Crypto.pad.Pkcs7 }
    );
    return decResult.toString(Crypto.enc.Utf8);
}

function buildRequestBody(service, extra) {
    let body = {
        count: extra.count || PAGE_SIZE,
        start: extra.start || 1,
        apn: '',
        channel: '014BD23',
        imei: '',
        imsi: '',
        osid: 'Android-TV',
        protocolver: '2.0.0',
        stbid: cachedStbid,
        stbserial: '',
        version: '9.9.012',
        accountid: '',
        hwlevel: '0',
        ip: '|10.0.2.15',
        mac: cachedMac,
        mobilephone: '',
        ua: 'SM-S9260'
    };
    if (service === 'tvGetSongInfoById') {
        body.resourceno = extra.resourceno;
    } else if (service === 'tvGetColumnByNo') {
        body.programno = extra.programno;
    } else if (service === 'tvGetRecommendSongs') {
        if (extra.toplist) body.toplist = extra.toplist;
    } else if (service === 'tvGetSingersByCapital') {
        body.programno = '';
        body.signinfo = '';
        if (extra.toplist) body.toplist = extra.toplist;
    } else if (service === 'tvGetSongsByMuliType') {
        body.signinfo = extra.signinfo || '';
        body.signtype = extra.signtype || '1';
    } else if (service === 'tvGetSingersByClm') {
        body.programno = extra.programno || '';
    } else {
        body.programno = extra.programno || '';
    }
    return JSON.stringify(body);
}

function buildMultipart(fields, boundary) {
    let body = '';
    for (let key in fields) {
        body += '--' + boundary + '\r\n';
        body += 'Content-Disposition: form-data; name="' + key + '"\r\n\r\n';
        body += fields[key] + '\r\n';
    }
    body += '--' + boundary + '--\r\n';
    return body;
}

async function request(service, extra) {
    await initDevice();
    let ver = extra.version || VERSION;
    let salt = genSalt();
    let key = genKey(salt);
    let plaintext = buildRequestBody(service, extra);
    let encryptedData = encrypt(plaintext, key);
    let time = Math.floor(Date.now() / 1000).toString();
    let token = md5X(service + time + encryptedData + salt + ver + E_KEY);

    let boundary = '----WebKitFormBoundary' + Math.random().toString(36).substring(2);
    let body = buildMultipart({
        salt: salt,
        data: encryptedData,
        service: service,
        time: time,
        version: ver,
        token: token
    }, boundary);

    let reqOpt = {
        method: 'post',
        headers: Object.assign({}, HEADERS, { 'Content-Type': 'multipart/form-data; boundary=' + boundary }),
        timeout: 10000
    };
    if (cat) reqOpt.data = body;
    else reqOpt.body = body;

    let res = await req(HOST + '/do', reqOpt);
    if (!res || !res.content) return null;

    let resJson = JSON.parse(res.content);
    if (resJson.status !== 200 || !resJson.body) return null;

    let resKey = genKey(resJson.salt);
    let decrypted = decrypt(resJson.body, resKey);
    return JSON.parse(decrypted);
}

function getPlayUrl(song) {
    if (song.resourceinfos && song.resourceinfos.length > 0) {
        let videos = song.resourceinfos.filter(info => info.path && info.type && info.type.indexOf('mv') === 0);
        if (videos.length > 0) {
            videos.sort((a, b) => (parseInt(b.type.replace('mv', '')) || 0) - (parseInt(a.type.replace('mv', '')) || 0));
            return videos[0].path;
        }
    }
    if (song.mv720) return song.mv720;
    if (song.resourcepath) return song.resourcepath;
    if (song.resourceinfos && song.resourceinfos.length > 0) {
        for (let info of song.resourceinfos) {
            if (info.path) return info.path;
        }
    }
    if (song.resourcecpath) return song.resourcecpath;
    if (song.resourcepathbackup) return song.resourcepathbackup;
    return '';
}

function getLyricPath(song) {
    if (song.encryptlyricspath) return song.encryptlyricspath;
    if (song.resourceinfos && song.resourceinfos.length > 0) {
        for (let info of song.resourceinfos) {
            if (info.lrc) return info.lrc;
        }
    }
    return '';
}

function xmlToLrc(xml) {
    let lines = [];
    let sentenceRegex = /<sentence>([\s\S]*?)<\/sentence>/g;
    let sentence;
    while ((sentence = sentenceRegex.exec(xml)) !== null) {
        let content = sentence[1];
        let beginMatch = /<tone\s+begin="([\d.]+)"/.exec(content);
        if (!beginMatch) continue;
        let begin = parseFloat(beginMatch[1]);
        let words = [];
        let wordRegex = /<word>([^<]*)<\/word>/g;
        let word;
        while ((word = wordRegex.exec(content)) !== null) {
            words.push(word[1]);
        }
        if (words.length === 0) continue;
        let text = words.join('');
        let mm = Math.floor(begin / 60);
        let ss = Math.floor(begin % 60);
        let xx = Math.floor((begin * 100) % 100);
        lines.push('[' + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0') + '.' + String(xx).padStart(2, '0') + ']' + text);
    }
    return lines.join('\n');
}

async function decryptLyrics(lyricUrl) {
    try {
        let res = await req(lyricUrl, { headers: HEADERS, timeout: 10000 });
        if (!res || !res.content) return '';
        let decoded = Crypto.enc.Base64.parse(res.content);
        let key = Crypto.enc.Utf8.parse(LRC_KEY);
        let decrypted = Crypto.DES.decrypt(
            { ciphertext: decoded },
            key,
            { mode: Crypto.mode.ECB, padding: Crypto.pad.Pkcs7 }
        );
        let text = decrypted.toString(Crypto.enc.Utf8);
        return xmlToLrc(text);
    } catch (e) {
        return '';
    }
}

function songToVod(song) {
    let playUrl = getPlayUrl(song);
    let lyricPath = getLyricPath(song);
    return {
        vod_id: song.resourceno + '@@' + (song.resourcename || '') + '@@' + playUrl + '@@' + lyricPath,
        vod_name: song.resourcename || '',
        vod_pic: song.picpath || '',
        vod_remarks: song.singername || ''
    };
}

// ==================== 生命周期函数 ====================

async function init(cfg) {}

async function home(filter) {
    let classes = [
        { type_id: TID_RECOMMEND, type_name: '推荐歌曲' },
        { type_id: TID_RANK, type_name: '榜单' },
        { type_id: TID_SONGLIST, type_name: '歌单推荐' }
    ];

    if (cat) classes.unshift({ type_id: 'home', type_name: '首页' });

    let filters = {};

    try {
        let rankData = await request('tvGetColumnByNo', { programno: '1', start: 1, count: 2147483647 });
        if (rankData && rankData.list && rankData.list.length > 0) {
            RANK_COLUMNS = rankData.list.map(item => ({ n: item.columnname, v: item.columnno }));
        }
    } catch (e) {}

    if (!RANK_COLUMNS.some(c => c.v.startsWith(SINGER_PREFIX))) {
        RANK_COLUMNS.push(
            { n: '热门男歌手榜', v: SINGER_PREFIX + '1' },
            { n: '热门女歌手榜', v: SINGER_PREFIX + '2' },
            { n: '热门组合榜', v: SINGER_PREFIX + '3' }
        );
    }

    filters[TID_RANK] = [
        { key: 'column', name: '榜单', init: RANK_COLUMNS[0].v, value: RANK_COLUMNS }
    ];

    return JSON.stringify({ class: classes, filters: filters });
}

async function homeVod() {
    let videos = [];
    try {
        let data = await request('tvGetRecommendSongs', { start: 1, count: 30, toplist: [], version: '2.0' });
        if (data && data.list) {

            videos = data.list.map(songToVod);
        }
    } catch (e) {}
    return JSON.stringify({ list: videos });
}

async function category(tid, pg, filter, extend) {
    if (tid === 'home') {
        let d = JSON.parse(await homeVod());
        return JSON.stringify({ list: d.list || [], page: 1, pagecount: 1 });
    }

    let page = parseInt(pg) || 1;
    let start = (page - 1) * PAGE_SIZE + 1;
    let videos = [];
    let pagecount = 1;

    try {
        if (tid === TID_RECOMMEND) {
            let data = await request('tvGetRecommendSongs', { start: start, version: '3.0' });
            if (data && data.list) {
                videos = data.list.map(songToVod);
                pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
            }
        } else if (tid === TID_RANK) {
            let columnno = (extend && extend.column) || RANK_COLUMNS[0].v;
            if (columnno.startsWith(SINGER_PREFIX)) {
                let singerType = columnno.substring(SINGER_PREFIX.length);
                let data = await request('tvGetSingersByClm', { programno: singerType, start: start });
                if (data && data.list) {
                    videos = data.list.map(singer => ({
                        vod_id: TID_SINGER + '@@' + singer.singerno + '@@' + (singer.singername || ''),
                        vod_name: singer.singername || '',
                        vod_pic: singer.avatar || '',
                        vod_remarks: (singer.singedcount || '') + '首'
                    }));
                    pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
                }
            } else {
                let data = await request('tvGetSongsByClm', { programno: columnno, start: start });
                if (data && data.list) {
                    videos = data.list.map(songToVod);
                    pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
                }
            }
        } else if (tid === TID_SONGLIST) {
            let data = await request('tvGetColumnByNo', { programno: '0', start: start, count: PAGE_SIZE });
            if (data && data.list) {
                videos = data.list.map(item => ({
                    vod_id: TID_SONGLIST + '$' + item.columnno + '$$' + (item.columnname || ''),
                    vod_name: item.columnname || '',
                    vod_pic: item.tvsmallpic || item.tvbigpic || '',
                    vod_remarks: ''
                }));
                pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
            }
        } else {
            let data = await request('tvGetSongsByClm', { programno: tid, start: start });
            if (data && data.list) {
                videos = data.list.map(songToVod);
                pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
            }
        }
    } catch (e) {}

    return JSON.stringify({ list: videos, page: page, pagecount: pagecount });
}

async function search(wd, quick, pg) {
    let page = parseInt(pg) || 1;
    let start = (page - 1) * PAGE_SIZE + 1;
    let videos = [];
    let pagecount = 1;

    try {
        let data = await request('tvGetSongsByMuliType', { signinfo: wd, start: start });
        if (data && data.list) {
            videos = data.list.map(songToVod);
            pagecount = Math.ceil((parseInt(data.total) || 0) / PAGE_SIZE) || 1;
        }
    } catch (e) {}

    return JSON.stringify({ list: videos, page: page, pagecount: pagecount });
}

async function detail(id) {
    let list = [];
    try {
        if (id.startsWith(TID_SINGER + '@@')) {
            let parts = id.split('@@');
            let singerno = parts[1] || '';
            let singername = parts[2] || '歌手';
            let data = await request('tvGetSongsByMuliType', { signinfo: singerno, signtype: '3', start: 1, count: 200 });
            if (data && data.list && data.list.length > 0) {
                let playUrls = data.list.map(song => {
                    let url = getPlayUrl(song);
                    if (!url) return '';
                    let lrc = getLyricPath(song);
                    return (song.resourcename || '未知') + '$' + url + '@@' + lrc;
                }).filter(Boolean).join('#');

                return JSON.stringify({
                    list: [{
                        vod_id: id,
                        vod_name: singername,
                        vod_pic: '',
                        vod_play_from: '咪咕',
                        vod_play_url: playUrls
                    }]
                });
            }
            return JSON.stringify({ list: [] });
        }

        if (id.startsWith(TID_SONGLIST + '$')) {
            let idParts = id.split('$$');
            let columnno = idParts[0].split('$')[1];
            let columnName = idParts[1] || '歌单';
            let colData = await request('tvGetColumnByNo', { programno: '0', start: 1, count: 2147483647 });
            let colItem = null;
            if (colData && colData.list) {
                colItem = colData.list.find(c => c.columnno === columnno);
            }
            if (colItem && colItem.isleafcolumn === 0) {
                let subData = await request('tvGetColumnByNo', { programno: columnno, start: 1, count: 2147483647 });
                if (subData && subData.list && subData.list.length > 0) {
                    let allPlayUrls = [];
                    for (let sub of subData.list) {
                        if (sub.isleafcolumn === 0) continue;
                        let songData = await request('tvGetSongsByClm', { programno: sub.columnno, start: 1, count: 200 });
                        if (songData && songData.list) {
                            for (let song of songData.list) {
                                let url = getPlayUrl(song);
                                if (!url) continue;
                                let lrc = getLyricPath(song);
                                allPlayUrls.push((song.resourcename || '未知') + '$' + url + '@@' + lrc);
                            }
                        }
                    }
                    if (allPlayUrls.length > 0) {
                        return JSON.stringify({
                            list: [{
                                vod_id: id,
                                vod_name: columnName,
                                vod_pic: '',
                                vod_play_from: '咪咕',
                                vod_play_url: allPlayUrls.join('#')
                            }]
                        });
                    }
                }
            }
            let data = await request('tvGetSongsByClm', { programno: columnno, start: 1, count: 200 });
            if (data && data.list && data.list.length > 0) {
                let playUrls = data.list.map(song => {
                    let url = getPlayUrl(song);
                    if (!url) return '';
                    let lrc = getLyricPath(song);
                    return (song.resourcename || '未知') + '$' + url + '@@' + lrc;
                }).filter(Boolean).join('#');

                return JSON.stringify({
                    list: [{
                        vod_id: id,
                        vod_name: columnName,
                        vod_pic: '',
                        vod_play_from: '咪咕',
                        vod_play_url: playUrls
                    }]
                });
            }
            return JSON.stringify({ list: [] });
        }

        let parts = id.split('@@');
        let resourceno = parts[0];
        let songName = parts[1] || '';
        let playUrl = parts[2] || '';
        let lyricPath = parts[3] || '';

        let vod = {
            vod_id: resourceno,
            vod_name: songName,
            vod_pic: '',
            vod_remarks: '',
            vod_play_from: '咪咕',
            vod_play_url: ''
        };

        if (playUrl) {
            vod.vod_play_url = '播放$' + playUrl + '@@' + lyricPath;
        } else {
            let data = await request('tvGetSongInfoById', { resourceno: resourceno });
            if (data && data.singresource) {
                let song = data.singresource;
                if (!songName) vod.vod_name = song.resourcename || '';
                playUrl = getPlayUrl(song);
                if (!lyricPath) lyricPath = getLyricPath(song);
                if (playUrl) vod.vod_play_url = '播放$' + playUrl + '@@' + lyricPath;
            }
        }

        if (vod.vod_play_url) list = [vod];
    } catch (e) {}
    return JSON.stringify({ list: list });
}

function parsePlayId(id) {
    let parts = id.split('@@');
    return { url: parts[0] || '', lrc: parts[1] || '' };
}

async function play(flag, id, flags) {
    let info = parsePlayId(id);
    let result = { parse: 0, url: info.url, header: HEADERS };

    if (!cat && info.lrc) {
        try {
            let lrc = await decryptLyrics(info.lrc);
            if (lrc) result.lrc = lrc;
        } catch (e) {}
    }

    return JSON.stringify(result);
}

// ==================== 入口导出(勿删) ====================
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


