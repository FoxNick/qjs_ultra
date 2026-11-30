// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

// 央视片库 (https://tv.cctv.com/yxg/) CatVod Open JS 源
// 协议: api.cntv.cn/list/getVideoAlbumList (片库列表)
//       api.cntv.cn/NewVideo/getVideoListByAlbumIdNew (专辑集数, mode=0/1)
//       vdn.apps.cntv.cn/api/getHttpVideoInfo.do?pid=<guid> (播放信息)
// 播放: 加密代理解密线路排在前, 档位名按位次映射 超清/高清/标清/流畅(超出用 m3u8 文件名), 带"(代理)"后缀;
//       明文可用的档位为直连线路排在其后; 加密档位固定走 js2Proxy 代理并按 letr007/CCTVVideoDownloader 的 h5e 算法解密 TS。
// 注意: h5e 解密仅实现 new-mode (type25 enable 标记), 未见标记的 NAL 原样透传,
//       避免对未加密流误操作 (legacy classic 模式不做, 现网片库样本均未用到)。
// 代理二进制: TS 响应必须 {buffer:2, content:base64}, 壳子(Res.java)对 buffer=2
//       自动 base64 解码输出二进制流; 请求侧 req 加 buffer:2 取 base64 避免文本损坏。

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
var H_API = { 'User-Agent': UA, 'Referer': 'https://tv.cctv.com/' };
var H_CDN = { 'User-Agent': UA, 'Referer': 'https://tv.cctv.com/' };   // 不带 content-type
var cat = typeof js2Proxy === 'function';

// ============ 全局收敛容器 ============
var C = {
    siteKey: '', siteType: 0,
    cacheOn: false,     // 缓存总开关(默认关): 控制 info/play/m3u8/dec 四处内存缓存, h5eSess 是解密会话状态不受其控
    infoCache: {},      // guid -> {t, info}
    INFO_TTL: 600000,
    playCache: {},      // clearUrl -> {t, ok}
    PLAY_TTL: 600000,
    h5eSess: {},        // sessKey -> {newMode: bool, t}
    m3u8Cache: {},      // m3u8Url -> {t, out} 改写结果缓存(拖拽/重拉清单不再逐行重写)
    M3U8_TTL: 600000,
    decCache: {},       // tsUrl -> {t, b64} 解密后分片缓存(回拖秒出)
    DEC_TTL: 900000
};
// 按时间淘汰最旧条目, 控制缓存条数
function cacheTrim(cache, cap) {
    var keys = Object.keys(cache);
    if (keys.length <= cap) return;
    keys.sort(function (a, b) { return cache[a].t - cache[b].t; });
    for (var i = 0; i < keys.length - cap; i++) delete cache[keys[i]];
}

// ============ 片库类目(均实测有效) ============
// dsj 地区值喂 area 参数; jlp/tbjm 类型值喂 sc 参数; dhp 地区值喂 area 参数(实测)
var LETTERS = 'A,B,C,D,E,F,G,H,I,J,K,L,M,N,O,P,Q,R,S,T,U,V,W,X,Y,Z';
function yearRange(from, to) {
    var out = [];
    for (var y = from; y >= to; y--) out.push(String(y));
    return out.join(',');
}
var CATS = [
    { tid: 'dsj', name: '电视剧', ch: 'CHAL1460955853485115',
      filters: [{ key: 'area', name: '地区', init: '', vals: '内地（大陆）,港澳台,欧美,其他' },
                { key: 'year', name: '年份', init: '', vals: yearRange(2026, 1997) },
                { key: 'letter', name: '首字母', init: '', vals: LETTERS }] },
    { tid: 'jlp', name: '纪录片', ch: 'CHAL1460955924871139',
      filters: [{ key: 'sc', name: '类型', init: '', vals: '人文历史,人物,军事,探索,社会,自然,时政,经济,科技' },
                { key: 'year', name: '年份', init: '', vals: yearRange(2026, 2008) },
                { key: 'letter', name: '首字母', init: '', vals: LETTERS }] },
    { tid: 'dhp', name: '动画片', ch: 'CHAL1460955899450127',
      filters: [{ key: 'area', name: '地区', init: '', vals: '内地（大陆）,港澳台,欧美' },
                { key: 'letter', name: '首字母', init: '', vals: LETTERS }] },
    { tid: 'tbjm', name: '特别节目', ch: 'CHAL1460955953877151',
      filters: [{ key: 'sc', name: '类型', init: '', vals: '新闻,经济,综艺,体育,军事,影视,科教,戏曲,青少,音乐,社会,文化,公益,其他' },
                { key: 'letter', name: '首字母', init: '', vals: LETTERS }] }
];
function catByTid(tid) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].tid === tid) return CATS[i];
    return null;
}

// ============ 通用工具 ============
function qs(obj) {
    var parts = [];
    for (var k in obj) {
        if (!obj.hasOwnProperty(k)) continue;
        var v = obj[k];
        if (v === undefined || v === null || v === '') continue;
        parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    }
    return parts.join('&');
}
function stripTags(s) {
    return String(s || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
}
// 兼容 JSONP(Callback({...})) 与纯 JSON
function parseApi(text) {
    var t = String(text || '').trim();
    var i = t.indexOf('('), j = t.lastIndexOf(')');
    if (i > 0 && j > i && /^[A-Za-z_$][\w$]*\s*\(/.test(t)) t = t.slice(i + 1, j);
    return JSON.parse(t);
}
function fmtDur(sec) {
    sec = parseInt(sec, 10);
    if (!(sec > 0)) return '';
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return h > 0 ? h + ':' + p(m) + ':' + p(s) : m + ':' + p(s);
}
function resolveUrl(base, rel) {
    if (!rel) return base;
    if (rel.indexOf('http://') === 0 || rel.indexOf('https://') === 0) return rel;
    if (rel.indexOf('//') === 0) return 'https:' + rel;
    var i = base.indexOf('?');
    var b = i > -1 ? base.slice(0, i) : base;
    var dir = b.slice(0, b.lastIndexOf('/') + 1);
    if (rel.charAt(0) === '/') {
        var m = base.match(/^(https?:\/\/[^\/]+)/);
        return m ? m[1] + rel : rel;
    }
    // 处理 ../
    while (rel.indexOf('../') === 0) {
        rel = rel.slice(3);
        dir = dir.slice(0, dir.slice(0, -1).lastIndexOf('/') + 1);
    }
    return dir + rel;
}

// ============ 片库 API ============
async function albumList(tid, extend, pg, n) {
    var c = catByTid(tid);
    if (!c) return { total: 0, list: [] };
    var param = { channelid: c.ch, fc: c.name, p: pg, n: n || 24, serviceId: 'tvcctv', topv: '1', t: 'jsonp', cb: 'Callback' };
    if (extend) {
        if (extend.area) param.area = extend.area;
        if (extend.sc) param.sc = extend.sc;
        if (extend.year) param.year = extend.year;
        if (extend.letter) param.letter = extend.letter;
    }
    var url = 'https://api.cntv.cn/list/getVideoAlbumList?' + qs(param);
    var resp = await req(url, { headers: H_API });
    var d = parseApi(resp.content);
    var data = d.data || {};
    return { total: parseInt(data.total, 10) || 0, list: data.list || [] };
}
function albumToVod(it) {
    var remarks = '';
    if (it.count) remarks = String(it.count).indexOf('集') > -1 ? String(it.count) : String(it.count) + '集';
    else if (it.year) remarks = String(it.year);
    // vod_id 携带片名/海报(encodeURIComponent 不会产生 '|', 可安全切分)
    var vodId = it.id;
    if (it.title) vodId += '|' + encodeURIComponent(stripTags(it.title));
    if (it.image) vodId += '|' + encodeURIComponent(it.image);
    return { vod_id: vodId, vod_name: stripTags(it.title), vod_pic: it.image || '', vod_remarks: remarks };
}

// ============ 播放信息 ============
async function getVideoInfo(guid, force) {
    var c = C.cacheOn ? C.infoCache[guid] : null;
    if (!force && c && Date.now() - c.t < C.INFO_TTL) return c.info;
    var url = 'https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do?' + qs({ pid: guid });
    var resp = await req(url, { headers: H_API });
    var info = null;
    try { info = parseApi(resp.content); } catch (e) { info = null; }
    if (C.cacheOn) C.infoCache[guid] = { t: Date.now(), info: info };
    return info;
}
// 明文档位直链(参考 CCTVVideoDownloader clearVariantUrl)
function clearVariantUrl(hlsUrl, q) {
    if (!hlsUrl) return '';
    var out = hlsUrl.replace(/\/asp\/hls\/(main|4000|3000|2000|1200|850|450)(?=\/)/, '/asp/hls/' + q);
    out = out.replace(/\/main\.m3u8(?=([?#]|$))/, '/' + q + '.m3u8');
    return out;
}
// 明文直链可用性探测(带缓存, detail 建线路与 play 共用)
async function probeClear(clearUrl) {
    var pc = C.cacheOn ? C.playCache[clearUrl] : null;
    if (pc && Date.now() - pc.t < C.PLAY_TTL) return pc.ok;
    var ok = false;
    try {
        var resp = await req(clearUrl, { headers: H_CDN });
        ok = !!(resp.content && resp.content.indexOf('#EXTINF') > -1);
    } catch (e) { ok = false; }
    if (C.cacheOn) C.playCache[clearUrl] = { t: Date.now(), ok: ok };
    return ok;
}
// h5e 主清单变体解析: [{q, bw, res, url}]
async function h5eVariants(info) {
    var mf = (info && info.manifest) || {};
    var master = mf.hls_h5e_url || mf.hls_enc_url || mf.hls_enc2_url || '';
    if (!master) return [];
    var resp = await req(master, { headers: H_CDN });
    var text = resp.content || '';
    if (text.indexOf('#EXT-X-STREAM-INF') < 0) {
        // 单档位媒体清单
        var mq = (master.match(/\/asp\/h5e\/hls\/(\d+)\//) || [])[1] || '2000';
        return [{ q: mq, bw: 0, res: '', url: master }];
    }
    var lines = text.replace(/\r\n/g, '\n').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
        var l = lines[i].trim();
        if (l.indexOf('#EXT-X-STREAM-INF') === 0) {
            var bw = (l.match(/BANDWIDTH=(\d+)/) || [])[1] || '0';
            var res = (l.match(/RESOLUTION=([0-9x]+)/) || [])[1] || '';
            var u = '';
            for (var j = i + 1; j < lines.length; j++) {
                var l2 = lines[j].trim();
                if (l2 && l2.charAt(0) !== '#') { u = l2; i = j; break; }
            }
            if (!u) continue;
            var full = resolveUrl(master, u);
            var q = (full.match(/\/asp\/h5e\/hls\/(\d+)\//) || [])[1] || (full.match(/\/(\d+)\.m3u8/) || [])[1] || '';
            out.push({ q: q, bw: parseInt(bw, 10) || 0, res: res, url: full });
        }
    }
    out.sort(function (a, b) { return b.bw - a.bw; });
    return out;
}
// 线路名: 按档位位次映射(高位在前) 超清/高清/标清/流畅, 超出 4 档用 m3u8 文件名(如 xxx.m3u8 -> xxx)
var LINE_NAMES = ['超清', '高清', '标清', '流畅'];
function lineName(idx, url, q) {
    if (idx < LINE_NAMES.length) return LINE_NAMES[idx];
    var m = String(url || '').match(/\/([^\/?#]+)\.m3u8/i);
    return (m && m[1]) || q || ('线路' + (idx + 1));
}

// ============ h5e 解密 (移植 letr007/CCTVVideoDownloader cctv_h5e_decrypt.hpp, new-mode) ============
function le32(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
function uadd(a, b) { return (a + b) >>> 0; }
function teaDecryptBlock(buf, off, key) {
    var v0 = le32(buf, off), v1 = le32(buf, off + 4);
    var k0 = le32(key, 0), k1 = le32(key, 4), k2 = le32(key, 8), k3 = le32(key, 12);
    var delta = 0x9E3779B9, sum = 0xE3779B90;
    for (var i = 0; i < 16; i++) {
        var t1 = uadd((v0 << 4) >>> 0, k2), t2 = uadd(v0, sum), t3 = uadd((v0 >>> 5), k3);
        v1 = (v1 - (t1 ^ t2 ^ t3)) >>> 0;
        var t4 = uadd((v1 << 4) >>> 0, k0), t5 = uadd(v1, sum), t6 = uadd((v1 >>> 5), k1);
        v0 = (v0 - (t4 ^ t5 ^ t6)) >>> 0;
        sum = (sum - delta) >>> 0;
    }
    buf[off] = v0 & 255; buf[off + 1] = (v0 >>> 8) & 255; buf[off + 2] = (v0 >>> 16) & 255; buf[off + 3] = (v0 >>> 24) & 255;
    buf[off + 4] = v1 & 255; buf[off + 5] = (v1 >>> 8) & 255; buf[off + 6] = (v1 >>> 16) & 255; buf[off + 7] = (v1 >>> 24) & 255;
}
var F5_BASE = [160, 192, 224, 256, 288, 320];
function type5StrideF5(k6) {
    var le = (k6[0] | (k6[1] << 8) | (k6[2] << 16) | (k6[3] << 24)) >>> 0;
    var idx = le % 6;
    return (F5_BASE[idx] | k6[idx]) >>> 0;
}
function type5StrideFromNal(nal, len) {
    if (len < 11) return 0;
    return type5StrideF5([nal[5], nal[6], nal[7], nal[8], nal[9], nal[10]]);
}
function type1StrideF1(nal, len) {
    if (len < 7) return 0;
    var s = type5StrideF5([nal[1], nal[2], nal[3], nal[4], nal[5], nal[6]]);
    return s || 511;
}
// RBSP 映射: 跳过 EPB(00 00 03) 的 0x03; 返回 {epbs:[], r2e:[]}
function buildRbspMap(nal, len) {
    var epbs = [], r2e = [];
    var i = 0;
    while (i < len) {
        if (i + 2 < len && nal[i] === 0 && nal[i + 1] === 0 && nal[i + 2] === 3) {
            epbs.push(i);
            r2e.push(i); r2e.push(i + 1);
            i += 3;
        } else {
            r2e.push(i);
            i++;
        }
    }
    return { epbs: epbs, r2e: r2e };
}
function dropEpbs(nal, len, epbs) {
    var nlen = len;
    for (var i = epbs.length - 1; i >= 0; i--) {
        var e = epbs[i];
        if (e + 2 < nlen && nal[e] === 0 && nal[e + 1] === 0 && nal[e + 2] === 3) {
            for (var j = e + 2; j < nlen - 1; j++) nal[j] = nal[j + 1];
            nlen--;
        }
    }
    return nlen;
}
// type1 G 变换
function type1Fbit(W) {
    var w0 = W & 1, w8 = (W >>> 8) & 1, w15 = (W >>> 15) & 1, w19 = (W >>> 19) & 1;
    var w25 = (W >>> 25) & 1, w30 = (W >>> 30) & 1, w31 = (W >>> 31) & 1;
    var t = w0 | w8;
    return (w31 ^ w15 ^ t ^ (w8 & w19) ^ (w25 & (w0 ^ w19))
        ^ (w0 & (1 ^ w8) & w30) ^ ((1 ^ w0) & w19 & w30)
        ^ (w25 & w30 & (w8 ^ w19))) & 1;
}
function type1IsB(s) { return s === 2 || s === 8 || s === 9 || s === 10; }
function type1FlipMask(h) {
    var b0 = h[0], b1 = h[1], b2 = h[2], m = 0;
    function sb(s) { m |= (1 << s); }
    if (b0 === 0x01 && b1 === 0xA8) {
        if ((b2 >> 7) & 1) sb(0);
        if ((b2 >> 6) & 1) sb(1);
        if (1 ^ ((b2 >> 5) & 1)) sb(2);
        if ((b2 >> 4) & 1) sb(3);
        if ((b2 >> 3) & 1) sb(4);
        if ((b2 >> 1) & 1) sb(6);
        if (b2 & 1) sb(7);
        sb(9); sb(12);
        return m;
    }
    if (b0 === 0x61) {
        if ((b2 >> 1) & 1) sb(0);
        if (b2 & 1) sb(1);
        if (1 ^ ((b2 >> 5) & 1)) sb(2);
        if ((b2 >> 3) & 1) sb(4);
        if ((b2 >> 2) & 1) sb(5);
        if ((b2 >> 1) & 1) sb(6);
        if (b2 & 1) sb(7);
        if ((b2 >> 3) & 1) sb(14);
        if ((b2 >> 2) & 1) sb(15);
        return m;
    }
    if ((b0 & 0x1f) === 1 && (b1 & 0xf0) === 0x90) {
        if ((b2 >> 7) & 1) sb(0);
        if ((b2 >> 6) & 1) sb(1);
        if ((b0 & 1) ^ ((b2 >> 5) & 1)) sb(2);
        if ((b2 >> 4) & 1) sb(3);
        if ((b2 >> 3) & 1) sb(4);
        if ((b2 >> 2) & 1) sb(5);
        if ((b2 >> 1) & 1) sb(6);
        if (b2 & 1) sb(7);
        if (b0 & 1) { sb(9); sb(10); sb(11); sb(12); sb(14); }
        if ((b0 & 1) ^ ((b0 >> 6) & 1)) sb(13);
        if (b1 & 1) sb(15);
        return m;
    }
    return 0;
}
function type1Gflips(X, Y, flipMask) {
    var W = (X | (Y << 16)) >>> 0;
    var P1 = 0;
    for (var s = 0; s < 16; s++) {
        var fv = type1Fbit(W) ^ ((flipMask >> s) & 1);
        var b = fv ^ (type1IsB(s) ? 1 : 0);
        P1 = (P1 | (b << (15 - s))) & 0xFFFF;
        W = ((W << 1) | b) >>> 0;
    }
    return P1;
}
function type1DecryptBlockNal(blk, hdr) {
    var X = blk[0] | (blk[1] << 8), Y = blk[2] | (blk[3] << 8);
    var P1 = type1Gflips(X, Y, type1FlipMask(hdr));
    blk[0] = P1 & 255; blk[1] = (P1 >> 8) & 255;
    blk[2] = X & 255; blk[3] = (X >> 8) & 255;
}
// type5: key@5, start=64, stride=F5, TEA 8 字节栅格
function decryptType5New(nal, len, stride) {
    if (len < 21 || stride < 8) return len;
    var key = nal.subarray(5, 21);
    var map = buildRbspMap(nal, len);
    var rbspLen = map.r2e.length;
    var tmp = new Uint8Array(8);
    for (var k = 0; ; k++) {
        var o = 64 + k * stride;
        if (o + 16 > rbspLen || o + 8 > rbspLen) break;
        for (var b = 0; b < 8; b++) tmp[b] = nal[map.r2e[o + b]];
        teaDecryptBlock(tmp, 0, key);
        for (var b2 = 0; b2 < 8; b2++) nal[map.r2e[o + b2]] = tmp[b2];
    }
    if (map.epbs.length === 0) return len;
    return dropEpbs(nal, len, map.epbs);
}
// type1: start=64, stride=F1(默认511), guard=17, 4 字节栅格 G 变换
function decryptType1New(nal, len, stride) {
    if (stride < 4 || len < 3) return len;
    var hdr = [nal[0], nal[1], nal[2]];
    var map = buildRbspMap(nal, len);
    var rbspLen = map.r2e.length;
    var blk = new Uint8Array(4);
    for (var k = 0; ; k++) {
        var o = 64 + k * stride;
        if (o + 17 > rbspLen || o + 4 > rbspLen) break;
        for (var b = 0; b < 4; b++) blk[b] = nal[map.r2e[o + b]];
        type1DecryptBlockNal(blk, hdr);
        for (var b2 = 0; b2 < 4; b2++) nal[map.r2e[o + b2]] = blk[b2];
    }
    if (map.epbs.length === 0) return len;
    return dropEpbs(nal, len, map.epbs);
}
// NAL 处理: 未见 type25 enable 标记 => 原样透传(视为未加密)
function h5eOnNal(nal, len, sess) {
    if (len < 1) return len;
    var ntype = nal[0] & 0x1f;
    if (ntype === 25) {
        if (len >= 4 && nal[2] === 0x01 && nal[3] === 0x09) sess.newMode = true;
        return len;
    }
    if (!sess.newMode) return len;
    if (ntype === 5) {
        var S = type5StrideFromNal(nal, len);
        if (S >= 8) return decryptType5New(nal, len, S);
        return len;
    }
    if (ntype === 1) {
        if (len < 129) return len;
        var s1 = type1StrideF1(nal, len);
        return decryptType1New(nal, len, s1);
    }
    return len;
}
// TS AF 塞充: 解密缩水后补齐 188 字节包长
function expandAfSteal(data, pktOff, need) {
    if (need === 0 || pktOff + 188 > data.length) return 0;
    var afc = (data[pktOff + 3] >> 4) & 3;
    if (afc === 1) {
        var afLen = need - 1;
        if (afLen > 182) afLen = 182;
        var steal = 1 + afLen;
        var old = data.slice(pktOff + 4, pktOff + 188);
        data[pktOff + 3] = (data[pktOff + 3] & 0xCF) | 0x30;
        data[pktOff + 4] = afLen;
        if (afLen > 0) {
            data[pktOff + 5] = 0;
            for (var i = 1; i < afLen; i++) data[pktOff + 5 + i] = 0xFF;
        }
        var newPl = 184 - steal;
        data.set(old.subarray(0, newPl), pktOff + 5 + afLen);
        return steal;
    }
    if (afc === 2 || afc === 3) {
        var afLen2 = data[pktOff + 4];
        var pi = 5 + afLen2;
        if (pi >= 188) return 0;
        var oldLen = 188 - pi;
        var add = need < oldLen ? need : oldLen;
        if (add === 0) return 0;
        if (afLen2 + add > 182) {
            add = 182 - afLen2;
            if (add === 0) return 0;
        }
        var newAf = afLen2 + add;
        var old2 = data.slice(pi, 188);
        for (var j = 0; j < add; j++) data[pktOff + 5 + afLen2 + j] = 0xFF;
        data[pktOff + 4] = newAf;
        var newPl2 = oldLen - add;
        data.set(old2.subarray(0, newPl2), pktOff + 5 + newAf);
        if (newPl2 === 0) data[pktOff + 3] = (data[pktOff + 3] & 0xCF) | 0x20;
        else data[pktOff + 3] = (data[pktOff + 3] & 0xCF) | 0x30;
        return add;
    }
    return 0;
}
// 整段 TS 解密(data 原地修改), vpid 固定 0x100
function h5eDecryptTs(data, sess) {
    var len = data.length;
    if (len < 188) return 0;
    var parts = [], plen = 0, spans = [], nalCount = 0;
    function flush() {
        if (plen === 0) return;
        var pes = new Uint8Array(plen), o = 0;
        for (var p = 0; p < parts.length; p++) { pes.set(parts[p], o); o += parts[p].length; }
        parts = []; plen = 0;
        var baseSkip = 0;
        if (pes.length >= 9 && pes[0] === 0 && pes[1] === 0 && pes[2] === 1) baseSkip = 9 + pes[8];
        if (baseSkip > pes.length) { spans = []; return; }
        var es = pes.subarray(baseSkip);
        var starts = [], i = 0;
        while (i + 3 < es.length) {
            if (i + 4 <= es.length && es[i] === 0 && es[i + 1] === 0 && es[i + 2] === 0 && es[i + 3] === 1) { starts.push([i, 4]); i += 4; }
            else if (es[i] === 0 && es[i + 1] === 0 && es[i + 2] === 1) { starts.push([i, 3]); i += 3; }
            else i++;
        }
        var newEs = new Uint8Array(es.length + 16);
        var ptr = 0, cursor = 0;
        for (var idx = 0; idx < starts.length; idx++) {
            var pos = starts[idx][0], sc = starts[idx][1];
            var end = idx + 1 < starts.length ? starts[idx + 1][0] : es.length;
            if (cursor < pos) { newEs.set(es.subarray(cursor, pos), ptr); ptr += pos - cursor; }
            newEs.set(es.subarray(pos, pos + sc), ptr); ptr += sc;
            if (pos + sc >= end) { cursor = end; continue; }
            var nal = es.subarray(pos + sc, end);
            var nlen = h5eOnNal(nal, nal.length, sess);
            nalCount++;
            newEs.set(nal.subarray(0, nlen), ptr); ptr += nlen;
            cursor = end;
        }
        if (cursor < es.length) { newEs.set(es.subarray(cursor), ptr); ptr += es.length - cursor; }
        var newPes = new Uint8Array(baseSkip + ptr);
        newPes.set(pes.subarray(0, baseSkip), 0);
        newPes.set(newEs.subarray(0, ptr), baseSkip);

        var capacity = 0, s2;
        for (s2 = 0; s2 < spans.length; s2++) capacity += 188 - spans[s2][1];
        if (capacity > newPes.length) {
            var remaining = capacity - newPes.length;
            for (s2 = spans.length - 1; s2 >= 0 && remaining > 0; s2--) {
                remaining -= expandAfSteal(data, spans[s2][0], remaining);
            }
            var ns = [];
            for (s2 = 0; s2 < spans.length; s2++) {
                var po = spans[s2][0];
                var afc2 = (data[po + 3] >> 4) & 3;
                if (afc2 === 0 || afc2 === 2) continue;
                var pi2 = afc2 === 1 ? 4 : 5 + data[po + 4];
                if (pi2 >= 188) continue;
                ns.push([po, pi2]);
            }
            spans = ns;
        }
        var off2 = 0;
        for (var s5 = 0; s5 < spans.length; s5++) {
            var pktOff = spans[s5][0], pi3 = spans[s5][1], pl = 188 - pi3;
            var chunk = newPes.length - off2;
            if (chunk > pl) chunk = pl;
            if (chunk > 0) data.set(newPes.subarray(off2, off2 + chunk), pktOff + pi3);
            if (chunk < pl) {
                for (var z = 0; z < pl - chunk; z++) data[pktOff + pi3 + chunk + z] = 0xFF;
            }
            off2 += pl;
        }
        spans = [];
    }
    for (var off = 0; off + 188 <= len; off += 188) {
        if (data[off] !== 0x47) continue;
        var pid = ((data[off + 1] & 0x1f) << 8) | data[off + 2];
        if (pid !== 0x100) continue;
        var pusi = (data[off + 1] & 0x40) !== 0;
        var afc = (data[off + 3] >> 4) & 3;
        if (afc === 0 || afc === 2) continue;
        var pi = afc === 1 ? 4 : 5 + data[off + 4];
        if (pi >= 188) continue;
        if (pusi) flush();
        parts.push(data.subarray(off + pi, off + 188));
        plen += 188 - pi;
        spans.push([off, pi]);
    }
    flush();
    return nalCount;
}

// ============ 纯 JS base64 编解码(不引入 cat.js, 便于字节码编译) ============
// 性能版: 编码用 charCode 缓冲区+分块 fromCharCode.apply, 解码用 128 项定长表单趟流式,
// 避免 charAt/对象属性查找/整串正则清洗 —— 2.7MB 分片在 QuickJS 上耗时显著下降
var B64A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
var B64C = new Uint8Array(64);           // 6bit -> charCode
var B64D8 = new Int8Array(128).fill(-1); // charCode(低7位) -> 6bit; -1 = 非法
for (var _bi = 0; _bi < 64; _bi++) {
    B64C[_bi] = B64A.charCodeAt(_bi);
    B64D8[B64A.charCodeAt(_bi)] = _bi;
}
function bytesToB64(bytes) {
    var n = bytes.length;
    var outLen = ((n + 2) / 3 | 0) * 4;
    var buf = new Uint8Array(outLen), o = 0, i = 0;
    for (; i + 2 < n; i += 3) {
        var trip = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        buf[o++] = B64C[(trip >> 18) & 63];
        buf[o++] = B64C[(trip >> 12) & 63];
        buf[o++] = B64C[(trip >> 6) & 63];
        buf[o++] = B64C[trip & 63];
    }
    var rem = n - i;
    if (rem === 1) {
        var t1 = bytes[i] << 16;
        buf[o++] = B64C[(t1 >> 18) & 63]; buf[o++] = B64C[(t1 >> 12) & 63];
        buf[o++] = 61; buf[o++] = 61;
    } else if (rem === 2) {
        var t2 = (bytes[i] << 16) | (bytes[i + 1] << 8);
        buf[o++] = B64C[(t2 >> 18) & 63]; buf[o++] = B64C[(t2 >> 12) & 63]; buf[o++] = B64C[(t2 >> 6) & 63];
        buf[o++] = 61;
    }
    var CH = 32768, parts = [];
    for (var p = 0; p < o; p += CH) {
        var e = Math.min(p + CH, o);
        parts.push(String.fromCharCode.apply(null, buf.subarray(p, e)));
    }
    return parts.join('');
}
function b64ToBytes(str) {
    var s = String(str || '');
    var len = s.length;
    if (!len) return new Uint8Array(0);
    var pad = 0;
    if (s.charCodeAt(len - 1) === 61) pad++;
    if (s.charCodeAt(len - 2) === 61) pad++;
    var outLen = (len >> 2) * 3 - pad;
    if (outLen <= 0) return new Uint8Array(0);
    var out = new Uint8Array(outLen), o = 0, acc = 0, bits = 0;
    var end = len - pad;
    for (var i = 0; i < end; i++) {
        var c = s.charCodeAt(i);
        if (c > 127) continue;                    // 非法字符跳过
        var d = B64D8[c];
        if (d < 0) continue;                      // 空白/非 base64 字符跳过
        acc = (acc << 6) | d;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[o++] = (acc >> bits) & 255;
        }
    }
    // 含非法字符时实际产出少于预估, 用视图裁剪(与底层缓冲共享, 后续原地解密不受影响)
    return o === outLen ? out : out.subarray(0, o);
}

// ============ 集数名称优化 ============
// ① 全部集数名对比求前置公共片名(容错包裹符号 [] 《》【】 与空白/分隔符), 命中则全部去除前置片名;
// ② 剩余为「第N集/话/期」或纯数字 -> 按总集数补零为 01 式序号; 有真集名则优先保留; 剩余为空按位置补序号
function optEpNames(vodName, names) {
    var n = names.length, out = names.slice(0), vn = String(vodName || '').trim();
    if (!n || !vn) return out;
    var reSkip = /[《》\[\]【】\s\-·—_]/;
    var core = function (s) { return String(s || '').replace(reSkip, ''); };
    var vnc = core(vn);
    if (!vnc) return out;
    // 在单条集数名前部累计出与片名 core 相同的段落, 返回其后剩余; 未匹配返回 null
    function cutTitle(s) {
        var acc = '', i = 0;
        for (; i < s.length; i++) {
            var ch = s.charAt(i);
            if (acc === vnc) break;          // 片名已完整: 后续是包裹/分隔符或集数内容
            if (reSkip.test(ch)) continue;   // 片名未完整: 跳过包裹/分隔符
            acc += ch;
            if (acc.length > vnc.length) return null;
        }
        if (acc !== vnc) return null;
        return s.slice(i + 1).replace(/^[\s\-·—_《》\[\]【】]+/, '');
    }
    var cut = [], allHit = true;
    for (var i = 0; i < n; i++) {
        var c = cutTitle(String(names[i] || ''));
        if (c === null) { allHit = false; break; }
        cut.push(c);
    }
    if (!allHit) {
        // 片名未全部命中 -> 退回公共前缀裁剪(尾部包裹/分隔符截齐), 任何一条吃空则放弃优化
        var lcp = String(names[0] || '');
        for (var j = 1; j < n; j++) {
            var s2 = String(names[j] || '');
            var lim = lcp.length < s2.length ? lcp.length : s2.length;
            var k = 0; while (k < lim && lcp.charAt(k) === s2.charAt(k)) k++;
            lcp = lcp.slice(0, k); if (!lcp) break;
        }
        lcp = lcp.replace(/[\s\-·—_《》\[\]【】]+$/, '');
        if (!lcp) return out;
        cut = [];
        for (var j2 = 0; j2 < n; j2++) {
            var s3 = String(names[j2] || '');
            if (s3.indexOf(lcp) !== 0) return out;
            var c3 = s3.slice(lcp.length).replace(/^[\s\-·—_]+/, '');
            if (!c3) return out;
            cut.push(c3);
        }
    }
    // ② 第N集/纯数字 -> 01 式补零序号(宽度随总集数), 真集名保留, 空按位置补序号
    function padNum(x, w) { var s = String(x); while (s.length < w) s = '0' + s; return s; }
    var w = Math.max(2, String(n).length);
    for (var i2 = 0; i2 < n; i2++) {
        var t = String(cut[i2] || '').trim();
        var m = /^(?:第)?\s*(\d+)\s*[集话期]?$/.exec(t);
        cut[i2] = m ? padNum(parseInt(m[1], 10), w) : (t ? t.replace(/[$#]/g, ' ') : padNum(i2 + 1, w));
    }
    return cut;
}

// ============ 生命周期 ============
async function init(cfg) {
    cfg = cfg || {};
    C.siteKey = cfg.skey || '';
    C.siteType = cfg.stype || 0;
    return '';
}

async function home(filter) {
    var classes = [];
    var filters = {};
    for (var i = 0; i < CATS.length; i++) {
        var c = CATS[i];
        classes.push({ type_id: c.tid, type_name: c.name });
        var fl = [];
        for (var j = 0; j < c.filters.length; j++) {
            var f = c.filters[j];
            var value = [{ n: '全部', v: '' }];
            var vals = f.vals.split(',');
            for (var k = 0; k < vals.length; k++) value.push({ n: vals[k], v: vals[k] });
            fl.push({ key: f.key, name: f.name, init: f.init, value: value });
        }
        filters[c.tid] = fl;
    }
    if (cat) classes.unshift({ type_id: 'home', type_name: '首页' });
    return JSON.stringify({ class: classes, filters: filters });
}

async function homeVod() {
    var list = [];
    var seen = {};
    var results = await Promise.all(CATS.map(function (c) {
        return albumList(c.tid, null, 1, 8).catch(function (e) { console.log('homeVod ' + c.tid + ': ' + e); return { total: 0, list: [] }; });
    }));
    for (var r = 0; r < results.length; r++) {
        var items = results[r].list || [];
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it || !it.id || seen[it.id]) continue;
            seen[it.id] = 1;
            list.push(albumToVod(it));
        }
    }
    return JSON.stringify({ list: list });
}

async function category(tid, pg, filter, extend) {
    var page = parseInt(pg, 10) || 1;
    if (tid === 'home') {
        var d = JSON.parse(await homeVod());
        return JSON.stringify({ list: d.list || [], page: 1, pagecount: 1 });
    }
    var ext = {};
    if (extend && typeof extend === 'string') {
        try { ext = JSON.parse(extend); } catch (e) { ext = {}; }
    } else if (extend) ext = extend;
    var videos = [], pagecount = page;
    try {
        var r = await albumList(tid, ext, page, 24);
        for (var i = 0; i < r.list.length; i++) {
            if (r.list[i]) videos.push(albumToVod(r.list[i]));
        }
        if (r.total > 0) pagecount = Math.ceil(r.total / 24);
        else pagecount = videos.length >= 24 ? page + 1 : page;
    } catch (e) {
        console.log('category: ' + e);
    }
    return JSON.stringify({ list: videos, page: page, pagecount: pagecount });
}

async function search(wd, quick, pg) {
    var page = parseInt(pg, 10) || 1;
    var videos = [], pagecount = page;
    try {
        var url = 'https://search.cctv.com/ifsearch.php?' + qs({
            page: page, qtext: wd, sort: 'relevance', pageSize: 20,
            type: 'video', vtime: '-1', datepid: '1', channel: '', pageflag: '0'
        });
        var resp = await req(url, { headers: H_API });
        var d = parseApi(resp.content);
        var list = d.list || [];
        for (var i = 0; i < list.length; i++) {
            var it = list[i];
            var m = String(it.urllink || '').match(/VIDE[a-zA-Z0-9]+/);
            if (!m || !it.title) continue;
            var dur = fmtDur(it.durations);
            videos.push({
                vod_id: m[0],
                vod_name: stripTags(it.title),
                vod_pic: it.imglink || '',
                vod_remarks: stripTags(it.channel) + (dur ? ' ' + dur : '')
            });
        }
        var tp = parseInt(d.totalpage, 10);
        pagecount = tp > 0 ? Math.min(tp, 50) : (videos.length >= 20 ? page + 1 : page);
    } catch (e) {
        console.log('search: ' + e);
    }
    return JSON.stringify({ list: videos, page: page, pagecount: pagecount });
}

// 专辑集数: mode=0 失败回落 mode=1(动画片实测)
async function albumEpisodes(albumId) {
    for (var mode = 0; mode <= 1; mode++) {
        var eps = [], page = 1, pagecount = 1;
        do {
            var url = 'https://api.cntv.cn/NewVideo/getVideoListByAlbumIdNew?' + qs({
                id: albumId, serviceId: 'tvcctv', pub: '1', sort: 'asc',
                mode: mode, p: page, n: 100
            });
            var resp = await req(url, { headers: H_API });
            var d = parseApi(resp.content);
            var data = d.data || {};
            var list = data.list || [];
            if (mode === 0 && page === 1 && list.length === 0) break;   // mode=0 无集数, 换 mode=1
            for (var i = 0; i < list.length; i++) if (list[i] && list[i].guid) eps.push(list[i]);
            var total = parseInt(data.total, 10) || 0;
            pagecount = total > 0 ? Math.ceil(total / 100) : (list.length >= 100 ? page + 1 : page);
            page++;
        } while (page <= pagecount && page <= 20);
        if (eps.length > 0) return eps;
    }
    return [];
}

async function detail(id) {
    var videos = [];
    try {
        var albumId = String(id), titleHint = '', picHint = '', album = null;
        var bar = albumId.indexOf('|');
        if (bar > -1) {
            var segs = albumId.split('|');
            albumId = segs[0];
            try { titleHint = decodeURIComponent(segs[1] || ''); } catch (e) { titleHint = segs[1] || ''; }
            try { picHint = decodeURIComponent(segs[2] || ''); } catch (e) { picHint = segs[2] || ''; }
        }
        if (albumId.indexOf('VIDE') === 0) {
            // 搜索结果的单视频 id -> 反查所属专辑
            var url = 'https://api.cntv.cn/NewVideoset/getVideoAlbumInfoByVideoId?' + qs({ id: albumId, serviceId: 'tvcctv' });
            var resp = await req(url, { headers: H_API });
            var d = parseApi(resp.content);
            album = d.data || {};
            if (!album.id) return JSON.stringify({ list: [] });
            albumId = album.id;
        }
        var eps = await albumEpisodes(albumId);
        if (eps.length === 0) return JSON.stringify({ list: [] });
        // 节目信息: 列表路径只有 VIDA id(反查接口不认), 用首集 url 中的 VIDE 再查专辑, brief 当详情简介
        var albumInfo = album;
        if (!albumInfo || !albumInfo.brief) {
            try {
                var mv = String(eps[0].url || '').match(/VIDE[a-zA-Z0-9]+/);
                if (mv) {
                    var rInf = await req('https://api.cntv.cn/NewVideoset/getVideoAlbumInfoByVideoId?' + qs({ id: mv[0], serviceId: 'tvcctv' }), { headers: H_API });
                    var dInf = parseApi(rInf.content);
                    if (dInf.data && dInf.data.id) albumInfo = dInf.data;
                }
            } catch (e0) { /* 简介获取失败不阻断 */ }
        }
        // 双路线路: 加密代理线路在前 + 明文直连, 档位名按位次映射(超清/高清/标清/流畅)
        var qualities = [];
        try {
            var info = await getVideoInfo(eps[0].guid);
            var vars = await h5eVariants(info);
            var hls = (info && info.hls_url) || '';
            function buildQuals(list, suffix, enc) {
                var seen = {};
                var out = [];
                for (var i = 0; i < list.length; i++) {
                    var nm = list[i].nm || list[i].q || ('线路' + (i + 1));
                    if (seen[nm]) nm = nm + '(' + list[i].q + ')';
                    if (seen[nm]) continue;
                    seen[nm] = 1;
                    out.push({ q: list[i].q, name: nm + suffix, enc: enc });
                }
                return out;
            }
            if (vars.length > 0) {
                // 档位名按位次预置(vars 已按带宽降序)
                for (var v = 0; v < vars.length; v++) vars[v].nm = lineName(v, vars[v].url, vars[v].q);
                // 第一遍: 明文直连档位(实测可用才列出)
                var clearAvail = [];
                for (var v2 = 0; v2 < vars.length; v2++) {
                    var ok = false;
                    try {
                        var cu = clearVariantUrl(hls, vars[v2].q);
                        if (cu && cu.indexOf('/asp/hls/') > -1) ok = await probeClear(cu);
                    } catch (e2) { ok = false; }
                    if (ok) clearAvail.push(vars[v2]);
                }
                // 加密代理排在前, 后缀统一为"(代理)"
                qualities = buildQuals(vars, '(代理)', true)
                    .concat(buildQuals(clearAvail, '', false));
            }
        } catch (e) { console.log('detail qualities: ' + e); }
        if (qualities.length === 0) qualities.push({ q: '2000', name: '超清', enc: false });
        var vodName = (albumInfo && albumInfo.title) ? stripTags(albumInfo.title) : (titleHint || stripTags(eps[0].title));
        var epNames = [];
        for (var e2 = 0; e2 < eps.length; e2++) epNames.push(stripTags(eps[e2].title).replace(/[$#]/g, ' '));
        var optNames = optEpNames(vodName, epNames);
        var fromNames = [], fromUrls = [];
        for (var q3 = 0; q3 < qualities.length; q3++) {
            fromNames.push(qualities[q3].name);
            var urls = [];
            for (var e3 = 0; e3 < eps.length; e3++) {
                urls.push(optNames[e3] + '$' + eps[e3].guid + '@' + qualities[q3].q + (qualities[q3].enc ? '@1' : ''));
            }
            fromUrls.push(urls.join('#'));
        }
        // 年份: 从集数时间截取(如 2026-08-14 23:40 -> 2026), 兜底专辑 year
        var vodYear = (String(eps[0].time || '').match(/^(\d{4})/) || [])[1] || (albumInfo ? String(albumInfo.year || '') : '');
        videos.push({
            vod_id: albumId,
            vod_name: vodName,
            vod_pic: (albumInfo && albumInfo.image) || picHint || eps[0].image || '',
            vod_year: vodYear,
            vod_area: albumInfo ? String(albumInfo.area || '') : '',
            type_name: albumInfo ? stripTags(albumInfo.sc || albumInfo.fc || '') : '',
            vod_remarks: eps.length + '集',
            vod_content: albumInfo ? stripTags(albumInfo.brief || '') : '',
            vod_play_from: fromNames.join('$$$'),
            vod_play_url: fromUrls.join('$$$')
        });
    } catch (e) {
        console.log('detail: ' + e);
    }
    return JSON.stringify({ list: videos });
}

async function play(flag, id, flags) {
    // id 格式: guid@q[@1]; 第三段 @1 = detail 阶段实测明文缺失的加密档位, 强制走代理解密
    var parts = String(id).split('@');
    var guid = parts[0], q = parts[1] || '2000', forceProxy = parts[2] === '1';
    var header = { 'User-Agent': UA, 'Referer': 'https://tv.cctv.com/' };
    try {
        var info = await getVideoInfo(guid);
        var hls = (info && info.hls_url) || '';
        if (!forceProxy) {
            // 明文直连档位(detail 已实测可用, 此处复验兜底)
            var clearUrl = clearVariantUrl(hls, q);
            if (clearUrl && clearUrl.indexOf('/asp/hls/') > -1 && await probeClear(clearUrl)) {
                return JSON.stringify({ parse: 0, url: clearUrl, header: header });
            }
        }
        // 加密档位 -> h5e 加密流, js2Proxy 代理改写分片并在 JS 内解密 TS
        var vars = await h5eVariants(info);
        if (vars.length > 0) {
            var pick = null;
            for (var i = 0; i < vars.length; i++) if (vars[i].q === q) { pick = vars[i]; break; }
            if (!pick) pick = vars[0];
            if (cat) {
                var proxyUrl = await getProxy(true) + '&url=M3U8@' + encodeURIComponent(pick.url);
                return JSON.stringify({ parse: 0, url: proxyUrl, header: header });
            }
            return JSON.stringify({ parse: 0, url: pick.url, header: header });
        }
    } catch (e) {
        console.log('play: ' + e);
    }
    return JSON.stringify({ parse: 0, url: '', header: {} });
}

async function proxy(params) {
    // 返回约定(fongmi Res.java): 响应 JSON 带 buffer:2 时壳子对 content 做 base64 解码输出二进制流;
    // 文本(如 m3u8)不带 buffer 直接输出。TS 必须走 base64, latin1 文本会被 UTF-8 编码损坏。
    try {
        // 壳子对 payload 已整体编码一次; play 侧又编码了一次, 共两层
        var payload = '';
        try { payload = decodeURIComponent((params && (params[0] || params.url)) || ''); } catch (e) { payload = (params && params[0]) || ''; }
        if (payload.indexOf('M3U8@') === 0) {
        var m3u8Url = '';
        try { m3u8Url = decodeURIComponent(payload.slice(5)); } catch (e) { m3u8Url = payload.slice(5); }
        // 改写结果缓存(cacheOn 开启时生效): 播放器拖拽/追帧会反复拉媒体清单, 命中缓存避免逐行 js2Proxy 重写
        var mc = C.cacheOn ? C.m3u8Cache[m3u8Url] : null;
        if (mc && Date.now() - mc.t < C.M3U8_TTL) {
            return [
                200, 'application/vnd.apple.mpegurl',mc.out,
                { 'Content-Type': 'application/vnd.apple.mpegurl' }
            ];
        }
        var resp;
        try { resp = await req(m3u8Url, { headers: H_CDN }); } catch (e) { resp = null; }
        if (!resp || !resp.content) {
            return [ 502, 'application/vnd.apple.mpegurl','' ];
        }
        var text = resp.content;
        var isMaster = text.indexOf('#EXT-X-STREAM-INF') > -1;
        var lines = text.replace(/\r\n/g, '\n').split('\n');
        var out = [];
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i].trim();
            if (!l) { out.push(''); continue; }
            if (l.charAt(0) === '#') { out.push(l); continue; }
            var abs = resolveUrl(m3u8Url, l);
            if (isMaster || abs.indexOf('.m3u8') > -1) {
                out.push(await getProxy(true) + '&url=M3U8@' + encodeURIComponent(abs));
            } else {
                out.push(await getProxy(true) + '&url=TS@' + encodeURIComponent(m3u8Url + '|' + abs));
            }
        }
        if (isMaster) {
            // 主清单请求即重置该流解密会话
            C.h5eSess[m3u8Url] = { newMode: false, t: Date.now() };
            cacheTrim(C.h5eSess, 4);
        }
        var outText = out.join('\n');
        if (C.cacheOn) {
            C.m3u8Cache[m3u8Url] = { t: Date.now(), out: outText };
            cacheTrim(C.m3u8Cache, 8);
        }
        return [
            200, 'application/vnd.apple.mpegurl',outText,
            { 'Content-Type': 'application/vnd.apple.mpegurl' }
        ];
    }
    if (payload.indexOf('TS@') === 0) {
        var inner = '';
        try { inner = decodeURIComponent(payload.slice(3)); } catch (e) { inner = payload.slice(3); }
        var sep = inner.indexOf('|');
        var sessKey2 = sep > -1 ? inner.slice(0, sep) : inner;
        var tsUrl = sep > -1 ? inner.slice(sep + 1) : inner;
        // 解密分片缓存(cacheOn 开启时生效): 回拖/重复请求直接出结果, 跳过 拉取->b64解码->解密->b64编码 全流程
        var dc = C.cacheOn ? C.decCache[tsUrl] : null;
        if (dc && Date.now() - dc.t < C.DEC_TTL) {
            return [
                200, 'video/MP2T',dc.b64,
                { 'Content-Type': 'video/mp2t' },1
            ];
        }
        var r2;
        try { r2 = await req(tsUrl, { headers: H_CDN, buffer: 1 }); } catch (e) { r2 = null; }
        if (!r2 || !r2.content) {
            return [ 502, 'video/MP2T',''];
        }
        var bytes = new Uint8Array(r2.content);
        var sess = C.h5eSess[sessKey2];
        if (!sess) { sess = { newMode: false, t: Date.now() }; C.h5eSess[sessKey2] = sess; }
        sess.t = Date.now();
        try { h5eDecryptTs(bytes, sess); } catch (de) { /* 解密异常按原样输出 */ }
        var outB64 = bytes.toBase64();
        //var outB64 = bytesToB64(bytes);
        if (C.cacheOn) {
            C.decCache[tsUrl] = { t: Date.now(), b64: outB64 };
            cacheTrim(C.decCache, 4);
        }
        //return bytes.buffer;
        return [
            200, 'video/MP2T',bytes.buffer,
            { 'Content-Type': 'video/mp2t' },0
        ];
    }
    return [ 404, 'video/MP2T',''];
    } catch (e) {
        // 任何异常都不得抛出, 否则壳子直接回 Internal Server Error
        console.log('proxy: ' + (e && e.message ? e.message : e));
        return [ 502, 'video/MP2T',''];
    }
}

export function __jsEvalReturn() {
    return { init: init, home: home, homeVod: homeVod, category: category, search: search, detail: detail, play: play, proxy: proxy };
}
// 兼容直接按模块命名导出派发的壳子(部分猫影视分支不走 __jsEvalReturn 对象取 proxy)
export { init, home, homeVod, category, search, detail, play, proxy };
