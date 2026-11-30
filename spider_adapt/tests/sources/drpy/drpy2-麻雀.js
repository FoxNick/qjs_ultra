function decryptVideoUrl(encryptedUrl, viewportMetaId, utf8MetaId) {
    // 创建配对数组
    const pairedArray = [];
    for (let i = 0; i < utf8MetaId.length; i++) {
        pairedArray.push({
            id: utf8MetaId[i],
            text: viewportMetaId[i]
        });
    }

    // 按id排序（数字比较）
    const sortedArray = pairedArray.sort((a, b) => a.id - b.id);

    // 连接排序后的文本
    let concatenatedKey = '';
    for (let i = 0; i < sortedArray.length; i++) {
        concatenatedKey += sortedArray[i].text;
    }

    // 计算MD5
    const fullKey = CryptoJS.MD5(concatenatedKey + "lemon").toString();
    const encryptionKey = CryptoJS.enc.Utf8.parse(fullKey.substring(16));
    const initializationVector = CryptoJS.enc.Utf8.parse(fullKey.substring(0, 16));

    // 解密
    const decryptedData = CryptoJS.AES.decrypt(encryptedUrl, encryptionKey, {
        iv: initializationVector,
        mode: CryptoJS.mode.CBC,
        padding: CryptoJS.pad.Pkcs7
    });

    return decryptedData.toString(CryptoJS.enc.Utf8);
}
globalThis.decryptVideoUrl = decryptVideoUrl;


var rule = {
    title: '麻雀视频[优]',
    host: 'https://www.mqtv.cc',
    parse_url: 'https://player.mcue.cc/fun/?url=',
    url: '/libs/VodList.api.php?type=fyclass&rank=rankhot&cat=&year=&area=&page=fypage',
    searchUrl: '/libs/VodList.api.php?search=**',
    searchable: 2,
    quickSearch: 0,
    filterable: 1,
    filter: '',
    filter_url: '',
    filter_def: {},
    headers: {
        'User-Agent': 'MOBILE_UA',
    },
    timeout: 5000,
    class_name: '电影&电视剧&综艺&动漫',
    class_url: 'movie&tv&va&ct',
    cate_exclude: '',
    play_parse: true,
    lazy: $js.toString(() => {
        log("待解析url:" + input);
        let html = fetch(input);
        log("html:" + html);
        let configMatch = html.match(/var config\s*=\s*({[\s\S]*?})\s*;/);
        if (!configMatch) {
            // 如果第一种模式失败，尝试匹配没有分号的情况
            configMatch = html.match(/var config\s*=\s*({[\s\S]*?})\s*\n/);
        }
        if (configMatch && configMatch[1]) {
            try {
                // 直接解析 JSON 字符串
                rule.ConFig = JSON.parse(configMatch[1]);
            } catch (e) {
                // 如果 JSON 解析失败，使用 eval 执行赋值
                eval('rule.ConFig = ' + configMatch[1]);
            }
        } else {
            throw new Error("无法从 HTML 中提取 config 对象");
        }
        
        const utf8MetaReg = /<meta\s+charset="UTF-8"\s+id="now_(.*?)"/i;
        const viewportMetaReg = /<meta\s+name="viewport"\s+[^>]*id="now_(.*?)"/i;
        const utf8MetaId = html.match(utf8MetaReg)?.[1] || '';
        const viewportMetaId = html.match(viewportMetaReg)?.[1] || '';
        console.log("utf8MetaId:" + utf8MetaId);
        console.log("viewportMetaId" + viewportMetaId);
        
        let VideoUrl = decryptVideoUrl(rule.ConFig.url, viewportMetaId, utf8MetaId);
        input = {jx: 0,url: VideoUrl,parse: 0}
    }),
    double: true,
    推荐: '',
    预处理: $js.toString(() => {
        let xrequest = request;
        let t = getItem("tk", "");
        let k = (html) => {
            function je(o) {
                var m = "Mcxos@mucho!nmme",
                    b = {
                        encode: base64Encode,
                        decode: base64Decode
                    }
                o = JSON.stringify(o);
                var a = b.encode(o),
                    ii = m.length,
                    r = "";
                for (var i = 0; i < a.length; i++) {
                    var c = i % ii;
                    r += String.fromCharCode(a.charCodeAt(i) ^ m.charCodeAt(c));
                }
                return b.encode(r);
            }
            let pid = /window\.pageid = (?:'|")(.*?)(?:'|")/g.exec(html)[1];
            let r = je(pid);
            //setItem("tk", r);
            return "&token=" + encodeURIComponent(r);
        }

        function jd(o) {
            var m = "Mcxos@mucho!nmme",
                b = {
                    encode: base64Encode,
                    decode: base64Decode
                }
            a = b.decode(o),
            ii = m.length,
            r = "";
            for (var i = 0; i < a.length; i++) {
                var c = i % ii;
                r += String.fromCharCode(a.charCodeAt(i) ^ m.charCodeAt(c));
            }
            var rc = b.decode(r);
            return JSON.parse(rc);
        }
        (function() {
            request = function(url, obj) {
                let tk = (t ? "&token=" + encodeURIComponent(t) : "&token=BAkTGCo6IwM2Pj0UCgMrIRo0KVs9OglGLTADUDRfAVAUCTo%2BEAcBJi0uLWQ%2FOT9TKCYhXSIsCQw6EjVYJwpQWA%3D%3D");

                function setCookie() {
                    let {
                        cookie, html
                    } = reqCookie(HOST);
                    //rule.headers["cookie"] = cookie;
                    return rule.headers;
                }
                let surl = url;
                if (url.includes("?")) {
                    let {
                        cookie, html
                    } = reqCookie(HOST);
                    tk = k(html);
                    url = url + tk;
                }
                let result = xrequest(url, obj);
                try {
                    let json = JSON.parse(result);
                    if (typeof json.data == "string") {
                        json.data = jd(json.data);
                        result = JSON.stringify(json);
                    }
                } catch {}
                if (result == "") {
                    let {
                        cookie, html
                    } = reqCookie(HOST);
                    tk = k(html);
                    result = xrequest(surl + tk, {
                        //headers: setCookie()
                    });

                }
                return result;
            }
        })()
    }),
    
    一级: 'json:data;title;img;remark;url;desc',
    二级: $js.toString(() => {
        VOD = {};
        let regex = /play\/([^\/]+)\/(\d+)/;
        let[_, type, ctid] = input.match(regex);
        //log("c:" + ctid);

        let detailUrl = `${HOST}/libs/VodInfo.api.php?type=${type}&id=${ctid}`;
        log('detailUrl:' + detailUrl);
        let html = request(detailUrl);
        let json = JSON.parse(html);
        VOD.vod_name = json.data.title;
        VOD.vod_id = input;
        VOD.vod_pic = json.data.img;
        VOD.vod_year = json.data.year;
        VOD.vod_area = json.data.area;
        VOD.vod_remarks = json.data.remark;
        VOD.vod_play_from = json.data.playinfo.map(it => it.cnsite).join('$$$');

        let playUrls = [];
        json.data.playinfo.forEach((playSource) => {
            const playApi = json.data.playapi[0];
            let plist = playSource.player.map(episode => {
                const fullPlayUrl = `https:${playApi.url}${episode.url}`;
                return `${episode.no}$${fullPlayUrl}`;
            }).join('#');
            playUrls.push(plist);
        });
        VOD.vod_play_url = playUrls.join('$$$'); 
    }),
    搜索: 'json:data.vod_all[0].show;title;img;remark;url;desc',
}