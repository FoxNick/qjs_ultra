// ================= 全局自定义函数 =================

// 1. 生成随机 Nonce
function randomNonceLocal() {
    return CryptoJS.lib.WordArray.random(8).toString(CryptoJS.enc.Hex);
}
globalThis.randomNonceLocal = randomNonceLocal;

// 2. 动态生成通用 Headers，并确立全局设备ID
function getCommonHeadersLocal() {
    // 保证在当前上下文中拥有一个 device_id
    if (!rule.device_id) {
        rule.device_id = CryptoJS.lib.WordArray.random(16).toString();
    }
    var ts = Math.floor(Date.now() / 1000).toString();
    var nonce = randomNonceLocal();
    return {
        'User-Agent': 'Dart/3.6 (dart:io)',
        'x-timestamp': ts,
        'x-nonce': nonce,
        'x-device-id': rule.device_id
    };
}
globalThis.getCommonHeadersLocal = getCommonHeadersLocal;

// 3. AES-CBC 数据解密方法
function decryptResponseBodyLocal(dataValue) {
    try {
        var key = CryptoJS.enc.Utf8.parse('A3B9CD7EF2GH5JK8MN4PQ1RS6TVWX7YZ');
        var decoded = CryptoJS.enc.Base64.parse(dataValue);
        if (decoded.sigBytes < 16) throw new Error('Data too short');
        var iv = CryptoJS.lib.WordArray.create(decoded.words.slice(0, 4), 16);
        var ciphertext = CryptoJS.lib.WordArray.create(decoded.words.slice(4), decoded.sigBytes - 16);
        var decrypted = CryptoJS.AES.decrypt({ ciphertext: ciphertext }, key, {
            iv: iv,
            mode: CryptoJS.mode.CBC,
            padding: CryptoJS.pad.Pkcs7
        });
        return JSON.parse(decrypted.toString(CryptoJS.enc.Utf8));
    } catch (e) {
        print('解密异常: ' + e.message);
        return {};
    }
}
globalThis.decryptResponseBodyLocal = decryptResponseBodyLocal;

// 4. 封装统一的加密接口网络请求
function requestDecryptedLocal(url, options) {
    options = options || {};
    var opts = { headers: getCommonHeadersLocal(), verify: false };
    Object.assign(opts, options);
    var resp = request(url, opts);
    try {
        var json = JSON.parse(resp);
        // 如果数据是被加密的，则调用全局解密
        if (json.encrypted && json.data) {
            return decryptResponseBodyLocal(json.data);
        }
        return json;
    } catch (e) {
        return {};
    }
}
globalThis.requestDecryptedLocal = requestDecryptedLocal;

// 5. 判断是否为直链视频
function isDirectVideoLocal(url) {
    if (!url || !url.match(/^https?:\/\//)) return false;
    var lower = url.toLowerCase();
    var exts = ['.m3u8', '.mp4', '.mkv', '.flv', '.avi', '.mov', '.wmv', '.rmvb', '.ts', '.mpd'];
    for (var i = 0; i < exts.length; i++) {
        if (lower.indexOf(exts[i]) !== -1) return true;
    }
    return false;
}
globalThis.isDirectVideoLocal = isDirectVideoLocal;

// ================= DRpy2 规则配置 =================

var rule = {
    title: '新金牌',
    author: 'AI',
    类型: '影视',
    host: 'https://jpv6ht.dmapp.cc',
    homeUrl: '/',
    url: '/',
    detailUrl: '/',
    searchUrl: '/',
    searchable: 2,
    quickSearch: 1,
    filterable: 1,
    headers: {
        'User-Agent': 'Dart/3.6 (dart:io)'
    },
    timeout: 5000,
    play_parse: true,
    limit: 20,
    double: false,
    tab_order: ['4k', '2k'],

    class_parse: $js.toString(() => {
        // 请求分类导航
        let tabsData = requestDecryptedLocal(rule.host + '/api?action=get_home_tabs');
        let classesObj = (tabsData.data && tabsData.data.data || []);
        let classes = [];
        classesObj.forEach(c => {
            classes.push({
                type_id: c.type_id.toString(),
                type_name: c.display_name
            });
        });
        
        // 获取所有分类的筛选数据
        let typesData = requestDecryptedLocal(rule.host + '/api?action=get_video_types');
        let typeFilters = (typesData.data && typesData.data.data || []);
        let filterObj = {};
        
        let keyMapping = { class: 'classes', area: 'areas', lang: 'langs', year: 'years' };
        let nameMapping = { class: '类型', area: '地区', lang: '语言', year: '年代' };
        
        typeFilters.forEach(t => {
            let id = t.type_id.toString();
            let raw = t.filters || {};
            let arr = [];
            ['class', 'area', 'lang', 'year'].forEach(key => {
                let filterKey = keyMapping[key];
                let values = raw[filterKey] || [];
                if (values.length > 0) {
                    let options = [{ n: '全部', v: '' }];
                    values.forEach(v => options.push({ n: v, v: v }));
                    arr.push({ key: key, name: nameMapping[key], value: options });
                }
            });
            if (arr.length > 0) filterObj[id] = arr;
        });

        // 绑定分类与筛选菜单
        input = classes;
        if(typeof homeObj !== 'undefined') {
            homeObj.filter = filterObj;
        }
    }),

    推荐: $js.toString(() => {
        let data = requestDecryptedLocal(rule.host + '/api?action=get_home_content');
        let content = (data.data && data.data.data) || {};
        let bannerList = content.banner && content.banner.enabled ? content.banner.list : [];
        let recommendList = content.recommend && content.recommend.enabled ? content.recommend.list : [];
        let all = bannerList.concat(recommendList);
        
        VODS = all.map(v => ({
            vod_id: v.vod_id,
            vod_name: v.vod_name,
            vod_pic: v.vod_pic,
            vod_remarks: v.vod_remarks || ''
        }));
    }),

    一级: $js.toString(() => {
        let pg = typeof MY_PAGE !== 'undefined' ? MY_PAGE : 1;
        let tid = MY_CATE;
        let params = {
            action: 'get_category_videos',
            type_id: tid,
            sort_by: 'time',
            page: pg.toString(),
            limit: '20'
        };
        
        let extend = {};
        try {
            extend = typeof MY_FL === 'string' ? JSON.parse(MY_FL || '{}') : (MY_FL || {});
        } catch(e) {}
        
        if (extend.class) params.class = extend.class;
        if (extend.area) params.area = extend.area;
        if (extend.lang) params.lang = extend.lang;
        if (extend.year) params.year = extend.year;
        
        let query = Object.keys(params).map(k => k + '=' + encodeURIComponent(params[k])).join('&');
        let url = rule.host + '/api?' + query;
        let data = requestDecryptedLocal(url);
        let result = (data.data && data.data.data) || {};
        let list = result.list || [];
        
        VODS = list.map(v => ({
            vod_id: v.vod_id,
            vod_name: v.vod_name,
            vod_pic: v.vod_pic,
            vod_remarks: v.vod_remarks || ''
        }));
    }),

    二级: $js.toString(() => {
        let id = typeof MY_ID !== 'undefined' ? MY_ID : orId;
        let url = rule.host + '/duanju.php?vod_id=' + id;
        let data = requestDecryptedLocal(url);
        let detailData = (data.data && data.data.data) || {};
        
        let playSources = detailData.playSources || [];
        let vod_play_from = [];
        let vod_play_url = [];
        
        playSources.forEach(source => {
            let code = source.sourceKey || '';
            let name = source.name || '';
            let parseApi = (source.parseApis && source.parseApis.length > 0) ? source.parseApis[0].apiUrl : '';
            vod_play_from.push(name + '(' + code + ')');
            
            let episodes = [];
            if (source.url) {
                let parts = source.url.split('#');
                parts.forEach((part, idx) => {
                    let sepIdx = part.indexOf('$');
                    let epName = '';
                    let epUrl = '';
                    if (sepIdx !== -1) {
                        epName = part.substring(0, sepIdx);
                        epUrl = part.substring(sepIdx + 1);
                    } else {
                        epUrl = part;
                    }
                    if (epUrl) {
                        let obj = {
                            url: epUrl,
                            code: code,
                            id: detailData.vodId || id,
                            parseApi: parseApi,
                            episode: idx
                        };
                        episodes.push(epName + '$' + JSON.stringify(obj));
                    }
                });
            }
            vod_play_url.push(episodes.join('#'));
        });

        VOD = {
            vod_id: detailData.vodId || id,
            vod_name: detailData.vodName || '',
            vod_pic: detailData.vodPic || '',
            vod_remarks: detailData.vodRemarks || '',
            vod_year: detailData.vodYear || '',
            vod_area: detailData.vodArea || '',
            vod_actor: detailData.vodActor || '',
            vod_director: detailData.vodDirector || '',
            vod_content: detailData.vodContent || detailData.vodBlurb || '',
            type_name: detailData.vodClass || '',
            vod_play_from: vod_play_from.join('$$$'),
            vod_play_url: vod_play_url.join('$$$')
        };
    }),

    搜索: $js.toString(() => {
        let pg = typeof MY_PAGE !== 'undefined' ? MY_PAGE : 1;
        let wd = KEY;
        let url = rule.host + '/api?action=search_videos&keyword=' + encodeURIComponent(wd) + '&page=' + pg + '&limit=20';
        let data = requestDecryptedLocal(url);
        let result = (data.data && data.data.data) || {};
        let list = result.list || [];
        
        VODS = list.map(v => ({
            vod_id: v.vod_id,
            vod_name: v.vod_name,
            vod_pic: v.vod_pic,
            vod_remarks: v.vod_remarks || ''
        }));
    }),

    lazy: $js.toString(() => {
        let params;
        try {
            params = JSON.parse(input);
        } catch (e) {
            input = { jx: 0, parse: 0, url: input }
        }
        
        let url = params.url;
        let parseApi = params.parseApi || '';
        let source = params.code || '';
        
        // 若没有解析接口，走直链或默认方式返回
        if (!parseApi) {
            if (isDirectVideoLocal(url)) {
                input = { jx: 0, parse: 0, url: url, header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } };
            } else {
                input = { jx: 0, parse: 0, url: url };
            }
        }

        let ts = Math.floor(Date.now() / 1000).toString();
        let nonce = randomNonceLocal();
        let signStr = "device_id=" + rule.device_id + "&nonce=" + nonce + "&source=" + source + "&timestamp=" + ts + "&url=" + url;
        let signature = CryptoJS.HmacSHA256(signStr, 'ioszVideoAppSecurePlay2025v1').toString(CryptoJS.enc.Hex);

        let jiexiUrl = rule.host + parseApi + '?url=' + encodeURIComponent(url) + '&source=' + encodeURIComponent(source);
        let resp = request(jiexiUrl, {
            headers: {
                'User-Agent': 'Dart/3.6 (dart:io)',
                'X-Signature': signature,
                'x-timestamp': ts,
                'x-nonce': nonce,
                'x-device-id': rule.device_id
            }
        });

        let json;
        try {
            json = JSON.parse(resp);
        } catch (e) {
            input = { jx: 0, parse: 0, url: url }
        }

        if (json.code !== 200 || !json.url) {
            input = { jx: 0, parse: 0, url: url }
        }

        let playUrl = json.url;
        
        if (isDirectVideoLocal(playUrl)) {
            input = { jx: 0, parse: 0, url: playUrl, header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } }
        }

        // 尝试二次解析代理链接
        try {
            let proxyResp = request(playUrl, {
                headers: { 'User-Agent': 'Mozilla/5.0' }
            });
            if (proxyResp && proxyResp.startsWith('{')) {
                let proxyJson = JSON.parse(proxyResp);
                if (proxyJson.code === 200 && proxyJson.url) {
                    playUrl = proxyJson.url;
                }
            }
        } catch (e) {}

        input = { jx: 0, parse: 0, url: playUrl, header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' } };
    })
}
