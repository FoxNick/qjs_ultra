// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

import {_, Crypto} from 'assets://js/lib/cat.js';
let host = '', token = '', req_uuid = '', appConfig = {}, serverConfig = {};
const def_headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36',
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'client_type': 'android',
    'api_version': 'v1'
};

async function init(cfg) {
    try {
        req_uuid = uuidV4();
        let ext = cfg.ext;
        if (typeof ext === 'string') ext = JSON.parse(ext);
        appConfig = ext;
        if (!appConfig.appkey || !ext.host) return;
        host = ext.host.replace(/\/$/, '') + (ext.MainPath || '/api').replace(/\/+$/, '');
        const initData = {
            v: appConfig.versionName,
            n: appConfig.name,
            s: appConfig.buildSignature,
            pl: "1",
            apiVersion: "v2",
            token: "",
            timestamp: Math.floor(Date.now()).toString(),
            nonce: getNonce()
        };
        const sysData = await post(`${host}/app/systemInit`, initData);
        serverConfig = sysData || {};
        const deviceKey = `device_${appConfig.appkey}`;
        let deviceData = await local.get('99appInfo', deviceKey);
        if (deviceData) {
            if (typeof deviceData === 'string') {deviceData = JSON.parse(deviceData);}
        } else{
            deviceData = { did: uuidV4(), install_time: Math.floor(Date.now()) };
            await local.set('99appInfo',  deviceKey, JSON.stringify(deviceData));
        }
        const loginPayload = {
            os: "android", name: "xiaomi", version: "15", sdkInt: 32, device: "xiaomi",
            brand: "xiaomi", manufacturer: "xiaomi", product: "b0q", hardware: "xiaomi",
            isPhysicalDevice: true, androidId: "V417IR", bootloader: "unknown",
            display: "V417IR release-keys", host: "a11-gz01-test", tags: "release-keys",
            type: "user", finger: "xiaomi/b0q/b0q:15/V619IR/613:user/release-keys",
            app: {
                version: appConfig.versionName, name: appConfig.name, package: appConfig.package,
                buildNumber: appConfig.buildNumber, buildSignature: appConfig.buildSignature,
                install: deviceData.install_time, update: deviceData.install_time
            },
            did: deviceData.did, apiVersion: "v2", channel: "", token: "",
            timestamp: Math.floor(Date.now()).toString(), nonce: getNonce()
        };
        const loginPath = appConfig.LoginPath || '/app/userInfo';
        const loginRes = await post(`${host}${loginPath}`, loginPayload);
        token = (loginRes.userInfo && loginRes.userInfo.user_token) ? loginRes.userInfo.user_token : uuidV4().replace(/-/g, '');
    } catch (e) {
        console.log(e)}
}

async function home(filter) {
    const classes = [];
    const filters = {};
    const categories = (serverConfig.categorys && serverConfig.categorys.data) ? serverConfig.categorys.data : [];
    const sortOptions = [
        { n: "最新", v: "time" },
        { n: "高分", v: "vod_score" },
        { n: "最热", v: "vod_hits" },
        { n: "日热度", v: "vod_hits_day" },
        { n: "周热度", v: "vod_hits_week" },
        { n: "月热度", v: "vod_hits_month" }
    ];
    categories.forEach(i => {
        classes.push({ type_id: i.id, type_name: i.name });
        try {
            let extend = {};
            if (i.type_extend) {
                try {
                    extend = JSON.parse(i.type_extend);
                } catch (e) {}
            }
            const typeId = i.id.toString();
            filters[typeId] = [];
            if (extend.class && extend.class.trim().length > 0) {
                let typeData = extend.class.split(',').map(item => ({ n: item, v: item }));
                typeData.unshift({ n: "全部", v: "" });
                filters[typeId].push({ key: "class", name: "类型", init: "", value: typeData });
            }
            let areaList = [];
            if (extend.area && extend.area.trim().length > 0) {
                areaList = extend.area.split(',');
            } else if (serverConfig.categorys && serverConfig.categorys.area) {
                areaList = serverConfig.categorys.area;
            }
            if (areaList.length > 0) {
                let areaData = areaList.map(item => ({ n: item, v: item }));
                areaData.unshift({ n: "全部", v: "" });
                filters[typeId].push({ key: "area", name: "地区", init: "", value: areaData });
            }
            let langList = [];
            if (extend.lang && extend.lang.trim().length > 0) {
                langList = extend.lang.split(',');
            } else if (serverConfig.categorys && serverConfig.categorys.langs) {
                langList = serverConfig.categorys.langs;
            }
            if (langList.length > 0) {
                let langData = langList.map(item => ({ n: item, v: item }));
                langData.unshift({ n: "全部", v: "" });
                filters[typeId].push({ key: "lang", name: "语言", init: "", value: langData });
            }
            let yearList = [];
            if (extend.year && extend.year.trim().length > 0) {
                yearList = extend.year.split(',');
            } else if (serverConfig.categorys && serverConfig.categorys.years) {
                yearList = serverConfig.categorys.years;
            }
            if (yearList.length > 0) {
                let yearData = yearList.map(item => ({ n: item, v: item }));
                yearData.unshift({ n: "全部", v: "" });
                filters[typeId].push({ key: "year", name: "年份", init: "", value: yearData });
            }
            filters[typeId].push({ key: "sort", name: "排序", init: "time", value: sortOptions });
        } catch (e) {}
    });
    return JSON.stringify({ class: classes, filters: filters });
}

async function homeVod() {
    const payload = {
        kw: "", page: "1", limit: 21, pid: "1", orderBy: "time", isCategory: 1,
        token: "", timestamp: Math.floor(Date.now()).toString(), nonce: getNonce()
    };
    const data = await post(`${host}/vod/search`, payload);
    return JSON.stringify({ list: arr2vods(data.data || []) });
}

async function category(tid, pg, filter, extend) {
    const ext = extend || {};
    const payload = {
        pid: tid.toString(),
        page: pg.toString(),
        limit: 21,
        kw: ext.class || "",
        orderBy: ext.sort || "time",
        isCategory: 1,
        token: token,
        timestamp: Math.floor(Date.now()).toString(),
        nonce: getNonce()
    };
    if (payload.kw) {
        payload.type = "class";
    }
    ['area', 'lang', 'year'].forEach(key => {
        if (ext[key]) {
            payload[key] = ext[key];
        }
    });
    const data = await post(`${host}/vod/search`, payload);
    return JSON.stringify({
        list: arr2vods(data.data || []),
        page: parseInt(pg),
        pagecount: data.page_count || 1
    });
}

async function search(wd, quick, pg=1) {
    const payload = {
        kw: wd, page: parseInt(pg), limit: 21, orderBy: "vod_hits_month", sort: "desc",
        token: token, timestamp: Math.floor(Date.now()).toString(), nonce: getNonce()
    };
    const data = await post(`${host}/vod/search`, payload);
    return JSON.stringify({
        list: arr2vods(data.data || []),
        page: parseInt(pg),
        pagecount: data.page_count || 1
    });
}

async function detail(id) {
    const payload = {
        id: id, eps: "1", v: "2.0.0", pl: 1, token: token,
        timestamp: Math.floor(Date.now()).toString(), nonce: getNonce()
    };
    const res = await post(`${host}/vod/detail`, payload);
    const data = res.data;
    const players = serverConfig.player || {};
    const playFromArr = data.play_from.split('$$$');
    const playUrlArr = data.play_url.split('$$$');
    const resources = {};
    playFromArr.forEach((key, index) => { resources[key] = playUrlArr[index]; });
    const sortedKeys = Object.keys(players).sort((a, b) => (players[b] ? players[b].sort : 0) - (players[a] ? players[a].sort : 0));
    const show = [];
    const play_urls = [];
    for (const key of sortedKeys) {
        if (resources[key]) {
            const player = players[key];
            const enableState = String(player.enable_show);
            if (enableState === '1' || enableState === 'true') {
                const name = (player.name && player.name !== key) ? `${player.name} (${key})` : key;
                show.push(name);
                const urls = resources[key].split('#');
                const processedUrls = urls.map(u => {
                    if (u.includes('$')) {
                        const parts = u.split('$');
                        return `${parts[0]}$${key}@${parts[1]}`;
                    }
                    return null;
                }).filter(u => u);
                play_urls.push(processedUrls.join('#'));
            }
        }
    }

    const video = {
        vod_id: data.id, vod_name: data.name, vod_pic: data.pic, vod_remarks: data.remarks,
        vod_year: data.year, vod_area: data.area, vod_actor: data.actor, vod_director: data.director,
        vod_content: data.content, vod_play_from: show.join('$$$'), vod_play_url: play_urls.join('$$$'),
        type_name: data.class
    };
    return JSON.stringify({ list: [video] });
}

async function play(flag, id, flags) {
    let jx = 0, parse = 0, url = '', play_headers = {'User-Agent': 'Lavf/58.12.100'};
    const parts = id.split('@'), play_from = parts[0], raw_url = parts[1];
    const webview_headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.95 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.9',
        'upgrade-insecure-requests': '1',
        'sec-fetch-site': 'none',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-user': '?1',
        'sec-fetch-dest': 'document',
        'accept-language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7'
    };
    const players = serverConfig.player || {}, parses = serverConfig.parser_api || [];
    try {
        const player = players[play_from];
        try {
            if (player && player.headers) {
                const sHeaders = JSON.parse(player.headers);
                if (_.isPlainObject(sHeaders)) {
                    Object.assign(play_headers, sHeaders);
                }
            }
        } catch (e) {}
        if (player && player.type === 0) {
            url = raw_url;
        } else if (player && player.type === 1) {
            if (player.isParse === 1) {
                const parseRule = player.parseUrl ? player.parseUrl.split(',') : [];
                const webviewParses = [];
                for (const p of parses) {
                    try {
                        if (parseRule.length > 0 && !parseRule.includes(p.id.toString())) continue;
                        if (p.api_supports_code && !p.api_supports_code.split(',').includes(play_from)) continue;
                        if (p.api_type === 'webview') {
                            if (p.api_url) webviewParses.push(p);
                        } else if (p.api_type === 'json' && p.is_server_parser === 1) {
                            const pPayload = {
                                id: p.id,
                                url: raw_url,
                                token: token,
                                timestamp: Math.floor(Date.now()).toString(),
                                nonce: getNonce()
                            };
                            const pRes = await post(`${host}/app/vodParser`, pPayload);
                            if (pRes.data) {
                                const pUrl = pRes.data;
                                if (pUrl.startsWith('http')) {
                                    url = pUrl;
                                    break;
                                }
                            }
                        } else {
                            const jx_headers = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36'};
                            const reqUrl = p.api_url + raw_url;
                            const r = await req(reqUrl, { headers: jx_headers });
                            const rJson = JSON.parse(r.content);
                            const key = p.idx_play_url || 'url';
                            const pUrl = rJson[key];
                            if (pUrl && pUrl.startsWith('http')) {
                                url = pUrl;
                                break;
                            }
                        }
                    } catch (e) {}
                }
                if (!url) {
                    for (const wp of webviewParses) {
                        try {
                            if (parseRule.length > 0 && !parseRule.includes(wp.id.toString())) continue;
                            if (wp.api_url && wp.api_url.startsWith('http')) {
                                return JSON.stringify({jx: 0, parse: 1, url: wp.api_url + raw_url, header: play_headers});
                            }
                        } catch (e) {}
                    }
                }
            }
        } else if (player && player.type === 2) {
            url = raw_url;
            parse = 1;
            play_headers = webview_headers;
        }
    } catch (e) {}
    if (!url) {
        url = id;
        if (/www\.iqiyi|v\.qq|v\.youku|www\.mgtv|www\.bilibili/.test(url)) {
            jx = 1;
        }
    }
    return JSON.stringify({jx: jx, parse: parse, url: url, header: play_headers});
}

const UZIP = {};
(function(){
    function inflateRaw(file, buf) {  return UZIP["F"]["inflate"](file, buf);  }
    function inflate(file, buf) {
        const CMF = file[0];
        let FLG = file[1];
        if(CMF===31 && FLG===139) {
            let CM = file[2];
            FLG = file[3];
            if(CM!==8) throw CM;
            let off = 4;
            off+=4;
            off+=2;
            if((FLG& 4)!==0) throw "e";
            if((FLG& 8)!==0) {
                while(file[off]!==0) off++;  off++;
            }
            if((FLG&16)!==0) throw "e";
            if((FLG& 2)!==0) throw "e";
            return inflateRaw(new Uint8Array(file.buffer, file.byteOffset+off, file.length-off-8), buf);
        }
        return inflateRaw(new Uint8Array(file.buffer, file.byteOffset+2, file.length-6), buf);
    }
    UZIP.inflate = inflate;
    UZIP.inflateRaw = inflateRaw;
})();
(function() {
    const U = (function () {
        const u16 = Uint16Array, u32 = Uint32Array;
        return {
            next_code: new u16(16),
            bl_count: new u16(16),
            ordr: [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15],
            of0: [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258, 999, 999, 999],
            exb: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0, 0, 0, 0],
            ldef: new u16(32),
            df0: [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577, 65535, 65535],
            dxb: [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13, 0, 0],
            ddef: new u32(32),
            flmap: new u16(512), fltree: [],
            fdmap: new u16(32), fdtree: [],
            lmap: new u16(32768), ltree: [], ttree: [],
            dmap: new u16(32768), dtree: [],
            imap: new u16(512), itree: [],
            rev15: new u16(1 << 15),
            lhst: new u32(286), dhst: new u32(30), ihst: new u32(19),
            lits: new u32(15000),
            strt: new u16(1 << 16),
            prev: new u16(1 << 15)
        };
    })();

    function makeCodes(tree, MAX_BITS) {
        const max_code = tree.length;
        let code, bits, n, i, len;
        const bl_count = U.bl_count;
        for(i = 0; i<=MAX_BITS; i++) bl_count[i]=0;
        for(i=1; i<max_code; i+=2) bl_count[tree[i]]++;
        const next_code = U.next_code;
        code = 0;
        bl_count[0] = 0;
        for (bits = 1; bits <= MAX_BITS; bits++) {
            code = (code + bl_count[bits-1]) << 1;
            next_code[bits] = code;
        }
        for (n = 0; n < max_code; n+=2) {
            len = tree[n+1];
            if (len !== 0) {
                tree[n] = next_code[len];
                next_code[len]++;
            }
        }
    }
    function codes2map(tree, MAX_BITS, map) {
        const max_code = tree.length;
        const r15 = U.rev15;
        for(let i=0; i<max_code; i+=2) if(tree[i+1]!==0)  {
            const lit = i >> 1;
            const cl = tree[i + 1], val = (lit << 4) | cl;
            let rest = (MAX_BITS - cl), i0 = tree[i] << rest, i1 = i0 + (1 << rest);
            while(i0!==i1) {
                const p0 = r15[i0] >>> (15 - MAX_BITS);
                map[p0]=val;  i0++;
            }
        }
    }
    function revCodes(tree, MAX_BITS) {
        const r15 = U.rev15, imb = 15 - MAX_BITS;
        for(let i=0; i<tree.length; i+=2) {
            const i0 = (tree[i] << (MAX_BITS - tree[i + 1]));
            tree[i] = r15[i0]>>>imb;  }
    }

    function _bitsE(dt, pos, length) {  return ((dt[pos>>>3] | (dt[(pos>>>3)+1]<<8)                        )>>>(pos&7))&((1<<length)-1);  }
    function _bitsF(dt, pos, length) {  return ((dt[pos>>>3] | (dt[(pos>>>3)+1]<<8) | (dt[(pos>>>3)+2]<<16))>>>(pos&7))&((1<<length)-1);  }
    function _get17(dt, pos) {
        return (dt[pos>>>3] | (dt[(pos>>>3)+1]<<8) | (dt[(pos>>>3)+2]<<16) )>>>(pos&7);
    }
    (function(){
        const len = 1 << 15;
        for(let i = 0; i<len; i++) {
            let x = i;
            x = (((x & 0xaaaaaaaa) >>> 1) | ((x & 0x55555555) << 1));
            x = (((x & 0xcccccccc) >>> 2) | ((x & 0x33333333) << 2));
            x = (((x & 0xf0f0f0f0) >>> 4) | ((x & 0x0f0f0f0f) << 4));
            x = (((x & 0xff00ff00) >>> 8) | ((x & 0x00ff00ff) << 8));
            U.rev15[i] = (((x >>> 16) | (x << 16)))>>>17;
        }
        function pushV(tgt, n, sv) {  while(n--!==0) tgt.push(0,sv);  }
        for(let i = 0; i<32; i++) {  U.ldef[i]=(U.of0[i]<<3)|U.exb[i];  U.ddef[i]=(U.df0[i]<<4)|U.dxb[i];  }
        pushV(U.fltree, 144, 8);  pushV(U.fltree, 255-143, 9);  pushV(U.fltree, 279-255, 7);  pushV(U.fltree,287-279,8);
        makeCodes(U.fltree, 9);
        codes2map(U.fltree, 9, U.flmap);
        revCodes (U.fltree, 9)
        pushV(U.fdtree,32,5);
        makeCodes(U.fdtree, 5);
        codes2map(U.fdtree, 5, U.fdmap);
        revCodes (U.fdtree, 5)
        pushV(U.itree,19,0);  pushV(U.ltree,286,0);  pushV(U.dtree,30,0);  pushV(U.ttree,320,0);
    })();

    function inflate(data, buf) {
        const u8 = Uint8Array;
        if(data[0]===3 && data[1]===0) return (buf ? buf : new u8(0));
        const noBuf = (buf == null);
        if(noBuf) buf = new u8((data.length>>>2)<<3);
        let BFINAL = 0, BTYPE = 0, HLIT = 0, HDIST = 0, HCLEN = 0, ML = 0, MD = 0;
        let off = 0, pos = 0;
        let lmap, dmap;
        while(BFINAL===0) {
            BFINAL = _bitsF(data, pos  , 1);
            BTYPE  = _bitsF(data, pos+1, 2);  pos+=3;
            if(BTYPE===0) {
                if((pos&7)!==0) pos+=8-(pos&7);
                const p8 = (pos >>> 3) + 4, len = data[p8 - 4] | (data[p8 - 3] << 8);
                if(noBuf) buf=_check(buf, off+len);
                buf.set(new u8(data.buffer, data.byteOffset+p8, len), off);
                pos = ((p8+len)<<3);  off+=len;  continue;
            }
            if(noBuf) buf=_check(buf, off+(1<<17));
            if(BTYPE===1) {  lmap = U.flmap;  dmap = U.fdmap;  ML = (1<<9)-1;  MD = (1<<5)-1;   }
            if(BTYPE===2) {
                HLIT  = _bitsE(data, pos   , 5)+257;
                HDIST = _bitsE(data, pos+ 5, 5)+  1;
                HCLEN = _bitsE(data, pos+10, 4)+  4;  pos+=14;
                for(let i = 0; i<38; i+=2) {  U.itree[i]=0;  U.itree[i+1]=0;  }
                let tl = 1;
                for(let i = 0; i<HCLEN; i++) {
                    const l = _bitsE(data, pos + i * 3, 3);
                    U.itree[(U.ordr[i]<<1)+1] = l;  if(l>tl)tl=l;  }     pos+=3*HCLEN;
                makeCodes(U.itree, tl);
                codes2map(U.itree, tl, U.imap);
                lmap = U.lmap;  dmap = U.dmap;
                pos = _decodeTiny(U.imap, (1<<tl)-1, HLIT+HDIST, data, pos, U.ttree);
                const mx0 = _copyOut(U.ttree, 0, HLIT, U.ltree);
                ML = (1<<mx0)-1;
                const mx1 = _copyOut(U.ttree, HLIT, HDIST, U.dtree);
                MD = (1<<mx1)-1;
                makeCodes(U.ltree, mx0);
                codes2map(U.ltree, mx0, lmap);
                makeCodes(U.dtree, mx1);
                codes2map(U.dtree, mx1, dmap);
            }
            while(true) {
                const code = lmap[_get17(data, pos) & ML];
                pos += code&15;
                const lit = code >>> 4;
                if((lit>>>8)===0) {  buf[off++] = lit;  }
                else if(lit===256) {  break;  }
                else {
                    let end = off + lit - 254;
                    if(lit>264) {
                        const ebs = U.ldef[lit - 257];
                        end = off + (ebs>>>3) + _bitsE(data, pos, ebs&7);  pos += ebs&7;  }
                    const dcode = dmap[_get17(data, pos) & MD];
                    pos += dcode&15;
                    const dlit = dcode >>> 4;
                    const dbs = U.ddef[dlit], dst = (dbs >>> 4) + _bitsF(data, pos, dbs & 15);
                    pos += dbs&15;
                    if(noBuf) buf=_check(buf, off+(1<<17));
                    while(off<end) {  buf[off]=buf[off++-dst];    buf[off]=buf[off++-dst];  buf[off]=buf[off++-dst];  buf[off]=buf[off++-dst];  }
                    off=end;
                }
            }
        }
        return buf.length===off ? buf : buf.slice(0,off);
    }
    function _check(buf, len) {
        const bl = buf.length;
        if(len<=bl) return buf;
        const nbuf = new Uint8Array(Math.max(bl << 1, len));
        nbuf.set(buf,0);
        return nbuf;
    }

    function _decodeTiny(lmap, LL, len, data, pos, tree) {
        let i = 0;
        while(i<len) {
            const code = lmap[_get17(data, pos) & LL];
            pos+=code&15;
            const lit = code >>> 4;
            if(lit<=15) {  tree[i]=lit;  i++;  }
            else {
                let ll = 0, n = 0;
                if(lit===16) {
                    n = (3  + _bitsE(data, pos, 2));  pos += 2;  ll = tree[i-1];
                }
                else if(lit===17) {
                    n = (3  + _bitsE(data, pos, 3));  pos += 3;
                }
                else if(lit===18) {
                    n = (11 + _bitsE(data, pos, 7));  pos += 7;
                }
                const ni = i + n;
                while(i<ni) {  tree[i]=ll;  i++; }
            }
        }
        return pos;
    }

    function _copyOut(src, off, len, tree) {
        let mx = 0, i = 0, tl = tree.length >>> 1;
        while(i<len) {
            const v = src[i + off];
            tree[(i<<1)]=0;  tree[(i<<1)+1]=v;  if(v>mx)mx=v;  i++;  }
        while(i<tl ) {  tree[(i<<1)]=0;  tree[(i<<1)+1]=0;  i++;  }
        return mx;
    }

    UZIP.F={"inflate":inflate};
})();

function bytesToString(bytes) {
    let str = '';
    let i = 0;
    const len = bytes.length;
    while (i < len) {
        let c = bytes[i++];
        if (c < 0x80) {
            str += String.fromCharCode(c);
            continue;
        }
        let charCode;
        if (c > 0xBF && c < 0xE0) {
            charCode = (c & 0x1F) << 6;
            charCode |= (bytes[i++] & 0x3F);
        } else if (c > 0xDF && c < 0xF0) {
            charCode = (c & 0x0F) << 12;
            charCode |= (bytes[i++] & 0x3F) << 6;
            charCode |= (bytes[i++] & 0x3F);
        } else if (c > 0xEF && c < 0xF8) {
            charCode = (c & 0x07) << 18;
            charCode |= (bytes[i++] & 0x3F) << 12;
            charCode |= (bytes[i++] & 0x3F) << 6;
            charCode |= (bytes[i++] & 0x3F);
        } else {
            charCode = 0xFFFD;
        }
        str += String.fromCodePoint(charCode);
    }
    return str;
}

(function() {
    try {
        Crypto.lib.WordArray.random(1);
    } catch (e) {
        Crypto.lib.WordArray.random = function(nBytes) {
            var words = [];
            for (var i = 0; i < nBytes; i += 4) {
                var timeEntrophy = new Date().getTime() & 0xFFFFFFFF;
                var randomInt = (Math.random() * 0x100000000) ^ timeEntrophy;
                words.push(randomInt >>> 0);
            }
            return Crypto.lib.WordArray.create(words, nBytes);
        };
    }
})();

function getHeaders(bodyStr) {
    const timestamp = Math.floor(Date.now()).toString();
    const nonce = getNonce();
    const signature = sign(bodyStr, timestamp, nonce, req_uuid, appConfig.appkey || '');
    return {
        ...def_headers,
        'appkey': appConfig.appkey || '',
        'version': appConfig.version || '',
        'uuid': req_uuid,
        'timestamp': timestamp,
        'sign': signature,
        'nonce': nonce
    };
}

function decrypt(dataStr) {
    try {
        const keyStr = req_uuid.replace(/-/g, '');
        const key = Crypto.enc.Utf8.parse(keyStr);
        const combined = Crypto.enc.Base64.parse(dataStr);
        const iv = Crypto.lib.WordArray.create(combined.words.slice(0, 4), 16);
        const ciphertext = Crypto.lib.WordArray.create(combined.words.slice(4), combined.sigBytes - 16);
        const decryptedWA = Crypto.AES.decrypt(
            { ciphertext: ciphertext }, key,
            { iv: iv, mode: Crypto.mode.CBC, padding: Crypto.pad.Pkcs7 }
        );
        const compressedBytes = wordArrayToUint8Array(decryptedWA);
        const decompressedBytes = UZIP.inflate(compressedBytes);
        return bytesToString(decompressedBytes);
    } catch (e) {
        return '{}';
    }
}

function encrypt(dataStr) {
    const keyStr = req_uuid.replace(/-/g, '');
    const key = Crypto.enc.Utf8.parse(keyStr);
    const iv = Crypto.lib.WordArray.random(16);
    const encrypted = Crypto.AES.encrypt(dataStr, key, {
        iv: iv,
        mode: Crypto.mode.CBC,
        padding: Crypto.pad.Pkcs7
    });
    const ivHex = iv.toString(Crypto.enc.Hex);
    const cipherHex = encrypted.ciphertext.toString(Crypto.enc.Hex);
    return Crypto.enc.Base64.stringify(Crypto.enc.Hex.parse(ivHex + cipherHex));
}

function wordArrayToUint8Array(wordArray) {
    const words = wordArray.words;
    const sigBytes = wordArray.sigBytes;
    const u8 = new Uint8Array(sigBytes);
    for (let i = 0; i < sigBytes; i++) {
        u8[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
    }
    return u8;
}

async function post(url, dataObj) {
    const payload = encrypt(JSON.stringify(dataObj));
    const headers = getHeaders(payload);
    const res = await req(url, { method: 'POST', headers: headers, data: payload });
    const decrypted = decrypt(res.content);
    return JSON.parse(decrypted);
}

function arr2vods(arr) {
    return _.map(arr, i => ({
        vod_id: i.id, vod_name: i.name, vod_pic: i.pic, vod_remarks: i.remarks,
        vod_year: i.year, vod_content: i.blurb, type_name: i.class,
        vod_area: i.area, vod_actor: i.actor, vod_director: i.director
    }));
}

function uuidV4() {
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

function getNonce() {
    const randomWord = Crypto.lib.WordArray.random(16);
    return Crypto.enc.Base64.stringify(randomWord);
}

function sign(body, timestamp, nonce, uuid, appKey) {
    const raw = `${body}:${timestamp}:${nonce}:${uuid}:${appKey}`;
    return Crypto.SHA256(raw).toString(Crypto.enc.Hex);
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