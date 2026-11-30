var rule = {
    title: '99app',
    author: '道长',
    version: '20260105 beta1',
    host: '',
    searchUrl: '/',
    searchable: 2,
    quickSearch: 1,
    filterable: 1,
    headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36'
    },
    // 加密body
    encrypt: function(data, key) {
        try {
            if (!key) key = rule.uuid || '';
            // 处理key：移除短横线
            let processedKey = key.replace(/-/g, '');
            let keyBytes = CryptoJS.enc.Utf8.parse(processedKey);
            
            // 将数据转换为WordArray
            let dataBytes = CryptoJS.enc.Utf8.parse(data);
            
            // 生成随机IV（16字节）
            let iv = CryptoJS.lib.WordArray.random(16);
            
            // AES加密配置：CBC模式，PKCS7填充
            let encrypted = CryptoJS.AES.encrypt(dataBytes, keyBytes, {
                iv: iv,
                mode: CryptoJS.mode.CBC,
                padding: CryptoJS.pad.Pkcs7
            });
            
            // 将IV和密文合并，然后进行Base64编码
            let ivAndCiphertext = iv.concat(encrypted.ciphertext);
            return CryptoJS.enc.Base64.stringify(ivAndCiphertext);
            
        } catch (error) {
            throw new Error("Encryption failed");
        }
    },
    // 解密响应
    decrypt: function(encryptedData, key) {
        try {
            if (!key) key = rule.uuid || '';
            let processedKey = key.replace(/-/g, '');
            let keyBytes = CryptoJS.enc.Utf8.parse(processedKey);
            
            // Base64解码
            let encryptedWords = CryptoJS.enc.Base64.parse(encryptedData);
            
            // 提取IV（前16字节）和密文
            let iv = CryptoJS.lib.WordArray.create(encryptedWords.words.slice(0, 4));
            let ciphertext = CryptoJS.lib.WordArray.create(encryptedWords.words.slice(4));
            
            // 解密
            let decrypted = CryptoJS.AES.decrypt(
                { ciphertext: ciphertext },
                keyBytes,
                {
                    iv: iv,
                    mode: CryptoJS.mode.CBC,
                    padding: CryptoJS.pad.Pkcs7
                }
            );
            
            // 将解密结果转换为Latin1字符串
            let decryptedString = CryptoJS.enc.Latin1.stringify(decrypted);
            
            // 将字符串转换为字节数组
            let decryptedBytes = [];
            for (let i = 0; i < decryptedString.length; i++) {
                decryptedBytes.push(decryptedString.charCodeAt(i));
            }
            /*
            // zlib解压缩 - 使用pako，旧版Qjs支持
            let inflatedData = pako.inflate(decryptedBytes, { to: 'string' });
            return inflatedData;
            */
            // Qjs260107测试
            const data = zlib.inflate(new Uint8Array(decryptedBytes));
            return Buffer.from(data, 'utf8').toString();
            
        } catch (error) {
            console.log("解密失败: " + error.message);
            return "";
        }
    },

    generateUUID: function () {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            let r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    },
    generateSign: function (body, timestamp, nonce, uuid, appkey) {
        let combined = `${body}:${timestamp}:${nonce}:${uuid}:${appkey}`;
        let sha256Hash = CryptoJS.SHA256(combined);
        return sha256Hash.toString(CryptoJS.enc.Hex);
    },
    generateNonce: function () {
        let randomBytes = CryptoJS.lib.WordArray.random(16);
        return CryptoJS.enc.Base64.stringify(randomBytes);
    },

    hostJs: $js.toString(() => {
        rule.uuid = rule.generateUUID();
        HOST = "http://103.45.132.22:19987";
        rule.appkey = "2aa6e4ecea0f2e8dcebc9aee6fb60c59";
        rule.appname = "咕噜咕噜";
        rule.buildSignature = "AA31E832E8A5E2849B5F2DBD148FC2A9F81B0D836F34CEF26C00E77B585D8338";
        rule.buildNumber = "2001";
        rule.appversion = "1.8.8";
        rule.apppackage = "co.faria.mobilemanagebac.glxiatian";
        rule.version = 'ec34b8659dea42caf87b4b935a5d2cc8';
        rule.token = '';
        let nonce = rule.generateNonce();
        log("nonce>>>>>" + nonce);
        let timestamp = Date.now().toString();
        log("timestamp>>>>>" + timestamp);
        let body = rule.encrypt(JSON.stringify({
            "v": rule.appversion,
            "n": rule.appname,
            "s": rule.buildSignature,
            "pl": "1",
            "apiVersion": "v2",
            "token": "",
            "timestamp": timestamp,
            "nonce": nonce
        }));
        let sign = rule.generateSign(body, timestamp, nonce, rule.uuid, rule.appkey);
        log("sign>>>>>" + sign);
        let response = request(`${HOST}/app/bn/app/systemInit`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36',
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'uuid': rule.uuid,
                'client_type': 'android',
                'timestamp': timestamp,
                'sign': sign,
                'version': rule.version,
                'appkey': rule.appkey,
                'api_version': 'v1',
                'nonce': nonce
            },
            body: body,
            method: 'POST'
        });
        response = rule.decrypt(response);
        // log("response>>>>>" + response);
        let data = JSON.parse(response);
        rule.player = data.player;
        rule.parses = data.parser_api;
        rule.categories = data.categorys.data;
    }),
    class_parse: $js.toString(() => {
        let classes = [];
        let filterObj = {};
        let homeCate = rule.categories; // typeList也是同一个数据源

        // 处理分类列表及对应筛选条件
        homeCate.forEach(cate => {
            // 处理每个分类对象
            if (cate.id && cate.name) {
                classes.push({
                    type_id: cate.id,
                    type_name: cate.name
                });

                let filters = [];

                // 定义筛选器名称映射
                let nameMap = {
                    'class': '类型',
                    'area': '地区', 
                    'lang': '语言',
                    'year': '年份',
                    'sort': '排序'
                };

                // 处理分类特有的筛选条件（从 type_extend 字段解析）
                if (cate.type_extend && typeof cate.type_extend === 'string') {
                    try {
                        let typeExtend = JSON.parse(cate.type_extend);
                        Object.entries(typeExtend).forEach(([key, value]) => {
                            if (['class', 'area', 'lang', 'year'].includes(key) && typeof value === 'string') {
                                let options = value.split(',').map(item => ({
                                    n: item.trim(),
                                    v: item.trim()
                                }));
                                filters.push({
                                    key,
                                    name: nameMap[key] || key,
                                    value: options,
                                    init: ''
                                });
                            }
                        });
                    } catch (e) {
                        console.log('解析 type_extend 失败:', e);
                    }
                }

                // 添加统一的排序筛选器
                filters.push({
                    key: 'sort',
                    name: nameMap['sort'],
                    value: [
                        { n: '更新时间', v: 'time' },
                        { n: '人气排序', v: 'vod_hits' },
                        { n: '评分排序', v: 'vod_score' }
                    ],
                    init: 'time' // 默认按更新时间排序
                });

                filterObj[cate.id] = filters;
            }
        });

        input = classes;
        homeObj.filter = filterObj;
    }),

    一级: $js.toString(() => {
        let nonce = rule.generateNonce();
        let timestamp = Date.now().toString();
        let requestData = {
            "kw": MY_FL.class || "",
            "page": MY_PAGE,
            "limit": 21,
            "pid": MY_CATE,
            "year": MY_FL.year || "",
            "area": MY_FL.area || "",
            "lang": MY_FL.lang || "",
            "type": "class",
            "orderBy": MY_FL.sort || "time",
            "isCategory": 1,
            "token": "",
            "timestamp": timestamp,
            "nonce": nonce
        };
        // 删除空值属性
        ["year", "area", "lang"].forEach(key => {
            if (requestData[key] === "") {
                delete requestData[key];
            }
        });

        requestData = JSON.stringify(requestData);
        let body = rule.encrypt(requestData);
        let sign = rule.generateSign(body, timestamp, nonce, rule.uuid, rule.appkey);
        
        let response = request(`${HOST}/app/bn/vod/search`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36',
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'uuid': rule.uuid,
                'client_type': 'android',
                'timestamp': timestamp,
                'sign': sign,
                'version': rule.version,
                'appkey': rule.appkey,
                'api_version': 'v1',
                'nonce': nonce
            },
            body: body,
            method: 'POST'
        });
        response = rule.decrypt(response);
        let data = JSON.parse(response);
        VODS = data.data.map(item => {
            return {
                vod_id: item.id,
                vod_name: item.name,
                vod_pic: item.pic,
                vod_remarks: item.remarks,
                vod_actor: item.actor,
                vod_director: item.director,
                vod_year: item.year,
                vod_area: item.area,
                vod_content: item.blurb
            };
        });
    }),

    二级: $js.toString(() => {
        let nonce = rule.generateNonce();
        let timestamp = Date.now().toString();
        let body = rule.encrypt(JSON.stringify({
            "id": orId,
            "eps": "1",
            "v": rule.appversion,
            "pl": 1,
            "token": "",
            "timestamp": timestamp,
            "nonce": nonce
        }));
        let sign = rule.generateSign(body, timestamp, nonce, rule.uuid, rule.appkey);
        log("sign>>>>>" + sign);
        let response = request(`${HOST}/app/bn/vod/detail`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36',
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'uuid': rule.uuid,
                'client_type': 'android',
                'timestamp': timestamp,
                'sign': sign,
                'version': rule.version,
                'appkey': rule.appkey,
                'api_version': 'v1',
                'nonce': nonce
            },
            body: body,
            method: 'POST'
        });
        response = rule.decrypt(response);
        // log("response>>>>>" + response);
        let data = JSON.parse(response).data;
        let playTabs = data.play_from ? data.play_from.split('$$$') : ['默认线路'];
        let playUrls = data.play_url ? data.play_url.split('$$$') : ['第1集$' + (data.url || '')];

        // 修改playTabs显示格式：从rule.player中获取对应的播放器配置，显示为"名称 code"格式
        playTabs = playTabs.map(tab => {
            let playerConfig = rule.player[tab];
            if (playerConfig) {
                return playerConfig.name + ' ' + tab;
            } else {
                return tab;
            }
        });

        // 自定义线路排序
        let tab_keyword_order = ["xfyun", "MLHG", "CO4K", "Disney", "Netflix", "rose", "NBY"];
        if (tab_keyword_order.length) {
            // 关联tabs和urls，避免排序后匹配混乱
            const combined = playTabs.map((tab, index) => ({
                tab: tab,
                url: playUrls[index]
            }));

            // 按关键字排序
            combined.sort((a, b) => {
                const getIndex = (tab) => {
                    const idx = tab_keyword_order.findIndex(k => tab.includes(k));
                    return idx === -1 ? 9999 : idx;
                };
                return getIndex(a.tab) - getIndex(b.tab);
            });

            // 拆分排序后的结果
            playTabs = combined.map(item => item.tab);
            playUrls = combined.map(item => item.url);
        }

        VOD = {
            vod_id: data.id || data.vod_id,
            vod_name: data.name || data.vod_name,
            vod_pic: data.pic || data.vod_pic,
            type_name: data.class || data.vod_type,
            vod_remarks: data.remarks || data.vod_remarks,
            vod_year: data.year || data.vod_year,
            vod_area: data.area || data.vod_area,
            vod_actor: data.actor || data.vod_actor,
            vod_director: data.director || data.vod_director,
            vod_content: data.content || data.vod_content,
            vod_play_from: Array.isArray(playTabs) ? playTabs.join('$$$') : playTabs,
            vod_play_url: Array.isArray(playUrls) ? playUrls.join('$$$') : playUrls
        };
    }),

    搜索: $js.toString(() => {
        let nonce = rule.generateNonce();
        let timestamp = Date.now().toString();
        let requestData = {
            "kw": KEY,
            "page": MY_PAGE,
            "limit": 21,
            "orderBy": "vod_hits_week",
            "sort": "desc",
            "token": "",
            "timestamp": timestamp,
            "nonce": nonce
        };

        requestData = JSON.stringify(requestData);
        let body = rule.encrypt(requestData);
        let sign = rule.generateSign(body, timestamp, nonce, rule.uuid, rule.appkey);
        
        let response = request(`${HOST}/app/bn/vod/search`, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6299.95 Safari/537.36',
                'Accept': 'application/json',
                'Content-Type': 'application/json',
                'uuid': rule.uuid,
                'client_type': 'android',
                'timestamp': timestamp,
                'sign': sign,
                'version': rule.version,
                'appkey': rule.appkey,
                'api_version': 'v1',
                'nonce': nonce
            },
            body: body,
            method: 'POST'
        });
        response = rule.decrypt(response);
        let data = JSON.parse(response);
        VODS = data.data.map(item => {
            return {
                vod_id: item.id,
                vod_name: item.name,
                vod_pic: item.pic,
                vod_remarks: item.remarks,
                vod_actor: item.actor,
                vod_director: item.director,
                vod_year: item.year,
                vod_area: item.area,
                vod_content: item.blurb
            };
        });
    }),

    play_parse: true,
    lazy: $js.toString(() => {
        console.log('解析类型>>>' + MY_FLAG);
        if (/^https?:\/\/.*\.(m3u8|mp4|mkv|jpg)/.test(input)) {
            input = {parse: 0, url: input + '#isVideo=true#'}
        } else {
            // 从MY_FLAG中提取code
            let code = MY_FLAG;
            // 如果MY_FLAG包含空格，说明是"名称 code"格式，需要提取code部分
            if (MY_FLAG.includes(' ')) {
                code = MY_FLAG.split(' ').pop();
            }
            
            // 从rule.player对象中获取对应的播放器配置
            let parseInfo = rule.player[code];
            if (parseInfo) {
                // 获取parseUrl，需要转换为数字，因为rule.parses中的id是数字
                let parseUrlId = parseInt(parseInfo.parseUrl);
                // 在rule.parses数组中查找对应的解析器配置
                let parseApi = rule.parses.find(api => api.id === parseUrlId);
                if (parseApi) {
                    let jx = parseApi.api_url;
                    let parseurl = jx + input;
                    let parsedata = request(parseurl, {
                        method: "GET"
                    });
                    console.log('parsedata>>>' + parsedata);
                    let parsejson = null;
                    if (parsedata.includes('200') || parsedata.includes('成功')) {
                        parsejson = JSON.parse(parsedata);
                    }
                    input = {
                        url: parsejson.url,
                        parse: 0
                    };
                } else {
                    console.log('未找到对应的解析API，parseUrl:' + parseInfo.parseUrl);
                }
            } else {
                console.log('未找到对应的播放器配置:' + code);
            }
        }
    }),
};
