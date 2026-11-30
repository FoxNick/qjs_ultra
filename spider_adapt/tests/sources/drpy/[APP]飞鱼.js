function deriveKey(deviceId) {
    var h = CryptoJS.HmacSHA256(deviceId, rule.INITIAL_KEY);
    return CryptoJS.enc.Utf8.parse(h.toString(CryptoJS.enc.Hex));
}
globalThis.deriveKey = deriveKey;

// 2. 生成随机 Nonce
function randomNonce() {
    return CryptoJS.enc.Base64.stringify(CryptoJS.lib.WordArray.random(16));
}
globalThis.randomNonce = randomNonce;

// 3. SHA256 摘要
function sha256(message) {
    return CryptoJS.SHA256(message).toString(CryptoJS.enc.Hex);
}
globalThis.sha256 = sha256;

// 4. 计算签名
function computeSignature(method, path, query, timestamp, nonce, version, bodyHash) {
    var key = deriveKey(rule.device_id);
    var signStr = method + "\n" + path + "\n" + query + "\n" + timestamp + "\n" + nonce + "\n" + version;
    if (bodyHash) signStr += "\n" + bodyHash;
    return CryptoJS.HmacSHA256(signStr, key).toString(CryptoJS.enc.Hex);
}
globalThis.computeSignature = computeSignature;

// 5. 拆解 URL 的 Path 和 Query
function getPathAndQuery(urlStr) {
    var pEnd = urlStr.indexOf('://');
    if (pEnd === -1) return {
        path: '/',
        query: ''
    };
    var after = urlStr.substring(pEnd + 3);
    var pStart = after.indexOf('/');
    if (pStart === -1) return {
        path: '/',
        query: ''
    };
    var fullPath = after.substring(pStart);
    var qIdx = fullPath.indexOf('?');
    if (qIdx === -1) return {
        path: fullPath,
        query: ''
    };
    return {
        path: fullPath.substring(0, qIdx),
        query: fullPath.substring(qIdx + 1)
    };
}
globalThis.getPathAndQuery = getPathAndQuery;

// 6. 构建带有动态签名的 Headers
function buildHeaders(method, url, bodyStr) {
    var ts = Math.floor(Date.now() / 1000).toString();
    var nonce = randomNonce();
    var pq = getPathAndQuery(url);
    var path = pq.path;
    var query = pq.query;
    var bodyHash = null;
    if (bodyStr) bodyHash = sha256(bodyStr);

    var sig = computeSignature(method, path, query, ts, nonce, rule.appVersion, bodyHash);
    var headers = {
        'User-Agent': 'Dart/3.10 (dart:io)',
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Referer': '',
        'x-signature': sig,
        'x-timestamp': ts,
        'x-nonce': nonce,
        'x-device-id': rule.device_id,
        'x-app-version': rule.appVersion,
        'x-platform': 'android'
    };
    if (bodyHash) headers['x-body-hash'] = bodyHash;
    return headers;
}
globalThis.buildHeaders = buildHeaders;

var rule = {
    title: '飞鱼',
    类型: '影视',
    host: 'https://4kyszx.top',
    homeUrl: '/',
    searchUrl: '/',
    searchable: 1,
    quickSearch: 1,
    filterable: 1,
    play_parse: true,
    timeout: 5000,
    tab_order: ['4K','清'],

    预处理: $js.toString(() => {
        rule.device_id = '';
        rule.appVersion = '2.6.8+1';
        rule.lineSort = [];
        rule.INITIAL_KEY = "cms_device_salt_v1_2024cms_app_sign_key_v1_2024_secure";
        if (!rule.device_id) {
            rule.device_id = CryptoJS.lib.WordArray.random(16).toString();
        }
    }),

    class_parse: $js.toString(() => {
        let categories = [];
        let filters = {};
        var cateUrl = rule.host + '/api/app/categories';
        var resp = request(cateUrl, {
            headers: buildHeaders('GET', cateUrl)
        });
        var json = JSON.parse(resp);

        for (var i = 0; i < json.data.length; i++) {
            categories.push({
                type_id: json.data[i].id.toString(),
                type_name: json.data[i].name
            });
        }

        for (var j = 0; j < categories.length; j++) {
            var id = categories[j].type_id;
            var url = rule.host + '/api/app/categories/' + id;
            try {
                var r = request(url, {
                    headers: buildHeaders('GET', url)
                });
                var d = JSON.parse(r).data;
                var rawFilters = d && d.filters ? d.filters : null;
                if (rawFilters) {
                    var arr = [];
                    var orderKeys = ['class', 'area', 'lang', 'year'];
                    for (var oi = 0; oi < orderKeys.length; oi++) {
                        var key = orderKeys[oi];
                        if (!rawFilters[key] || !Array.isArray(rawFilters[key])) continue;
                        var values = rawFilters[key];
                        var options = [{
                            n: '全部',
                            v: ''
                        }];
                        for (var vi = 0; vi < values.length; vi++) {
                            options.push({
                                n: values[vi],
                                v: values[vi]
                            });
                        }
                        var name = key;
                        if (key === 'class') name = '类型';
                        else if (key === 'area') name = '地区';
                        else if (key === 'lang') name = '语言';
                        else if (key === 'year') name = '年代';
                        arr.push({
                            key: key,
                            name: name,
                            value: options
                        });
                    }
                    if (arr.length > 0) filters[id] = arr;
                }
            } catch (e) {}
        }

        input = categories;
        homeObj.filter = filters;
    }),

    推荐: $js.toString(() => {
        var cateUrl = rule.host + '/api/app/categories';
        var resp = request(cateUrl, {
            headers: buildHeaders('GET', cateUrl)
        });
        var json = JSON.parse(resp);
        var categories = json.code === 200 ? json.data : [];
        var movieId = '2'; // 默认 fallback

        for (var i = 0; i < categories.length; i++) {
            if (categories[i].name === '电影') {
                movieId = categories[i].id.toString();
                break;
            }
        }

        var url = rule.host + '/api/app/ranking/list?category=' + movieId;
        try {
            var r = request(url, {
                headers: buildHeaders('GET', url)
            });
            var list = JSON.parse(r).data || [];
            VODS = list.map(function(v) {
                return {
                    vod_id: v.id.toString(),
                    vod_name: v.title,
                    vod_pic: v.cover,
                    vod_remarks: v.subtitle || ''
                };
            });
        } catch (e) {
            VODS = [];
        }
    }),

    一级: $js.toString(() => {
        var pg = MY_PAGE || 1;
        var paramMap = {};
        paramMap['page'] = pg.toString();
        paramMap['page_size'] = '20';
        var e = MY_FL;

        if (e.class) paramMap['class'] = e.class;
        if (e.area) paramMap['area'] = e.area;
        if (e.year) paramMap['year'] = e.year;
        if (e.lang) paramMap['lang'] = e.lang;

        var sortedKeys = Object.keys(paramMap).sort();
        var partsArr = [];
        for (var i = 0; i < sortedKeys.length; i++) {
            var k = sortedKeys[i];
            partsArr.push(k + '=' + paramMap[k]);
        }

        var query = partsArr.join('&');
        var url = rule.host + '/api/app/categories/' + MY_CATE + '/videos?' + query;
        var resp = request(url, {
            headers: buildHeaders('GET', url)
        });
        var json = JSON.parse(resp);
        var list = (json.code === 200 && json.data && json.data.list) ? json.data.list : [];

        VODS = list.map(function(v) {
            return {
                vod_id: v.id.toString(),
                vod_name: v.name,
                vod_pic: v.pic,
                vod_remarks: v.subTitle || ''
            };
        });
    }),

    二级: $js.toString(() => {
        var url = rule.host + '/api/app/videos/' + orId;
        var resp = request(url, {
            headers: buildHeaders('GET', url)
        });
        var json = JSON.parse(resp);

        var data = json.data;
        var playGroups = data.playGroups || [];

        var vod_play_from = [];
        var vod_play_url = [];

        playGroups.forEach(function(group) {
            vod_play_from.push(group.name + '(' + group.code + ')');

            var plays = (group.playUrls || []).sort(function(a, b) {
                return a.sort - b.sort;
            });

            var parts = plays.map(function(item, idx) {
                var obj = {
                    url: item.url,
                    code: group.code,
                    id: data.id,
                    parseApi: group.parseApi || '',
                    episode: idx
                };
                return item.name + '$' + JSON.stringify(obj);
            });

            vod_play_url.push(parts.join('#'));
        });

        VOD = {
            vod_id: data.id.toString(),
            vod_name: data.name,
            vod_pic: data.pic,
            vod_remarks: data.subTitle || data.remarks || '',
            vod_year: data.year || '',
            vod_area: data.area || '',
            vod_actor: data.actor || '',
            vod_director: data.director || '',
            vod_content: data.content || '',
            type_name: data.categoryName || '',
            vod_play_from: vod_play_from.join('$$$'),
            vod_play_url: vod_play_url.join('$$$')
        };
    }),


    搜索: $js.toString(() => {
        var d = [];
        var url = rule.host + '/api/app/videos/search?keyword=' + KEY + '&page=' + MY_PAGE + '&page_size=20';
        var resp = request(url, {
            headers: buildHeaders('GET', url)
        });
        var json = JSON.parse(resp);
        var list = json.data.list;

        list.forEach(data => {
            d.push({
                title: data.name,
                desc: data.remarks,
                img: data.pic,
                url: data.id
            })
        })
        setResult(d);
    }),

    lazy: $js.toString(() => {
        var params = JSON.parse(input);
        var url = params.url;
        var parseApi = params.parseApi;
        var code = params.code;
        var videoId = parseInt(params.id) || 0;
        var episode = parseInt(params.episode) || 0;
        if (parseApi == "") {
            input = {
                jx: 0,
                parse: 0,
                url: params.url
            }
        } else {
            var bodyStr = JSON.stringify({
                videoId: videoId,
                episode: episode,
                groupCode: code
            });
            var tokenUrl = rule.host + '/api/app/play/token';
            var resp = request(tokenUrl, {
                method: 'POST',
                headers: buildHeaders('POST', tokenUrl, bodyStr),
                body: bodyStr
            });
            var json = JSON.parse(resp);
            var data = json.data;
            var playUrl = data.playUrl;
            var needParse = data.needParse;
            var tokenParseApi = data.parseApi;
            var finalHeader = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            };
            if (data.headers) {
                var keys = Object.keys(data.headers);
                for (var k = 0; k < keys.length; k++) {
                    finalHeader[keys[k]] = data.headers[keys[k]];
                }
            }
            if (needParse === true) {
                var secResp = request(tokenParseApi + playUrl, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0'
                    }
                });
                var secJson = JSON.parse(secResp);
                var playUrl = secJson.url;

                input = {
                    jx: 0,
                    parse: 0,
                    url: playUrl,
                    header: finalHeader
                }
            } else {
                input = {
                    jx: 0,
                    parse: 0,
                    url: playUrl,
                    header: finalHeader
                }
            }            
        }       
    })
}