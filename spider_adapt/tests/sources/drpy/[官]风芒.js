var rule = {
    title: '百忙无果[官]',
    host: 'https://pianku.api.%6d%67%74%76.com',
    homeUrl: '',
    searchUrl: 'https://mobileso.bz.mgtv.com/msite/search/v2?q=**&pc=30&pn=1&sort=0&ty=0&du=0&pt=0&corr=1&abroad=0&_support=10000000000000000',
    detailUrl: 'https://pcweb.api.mgtv.com/episode/list?page=1&size=50&video_id=fyid',
    searchable: 2,
    quickSearch: 0,
    filterable: 1,
    multi: 1,
    // 分类链接fypage参数支持1个()表达式
    // https://www.mgtv.com/lib/3?lastp=list_index&kind=a1&year=all&chargeInfo=a1&sort=c2
    url: '/rider/list/pcweb/v3?platform=pcweb&channelId=fyclass&pn=fypage&pc=80&hudong=1&_support=10000000&kind=a1&area=a1',
    filter_url: 'year={{fl.year or "all"}}&sort={{fl.sort or "all"}}&chargeInfo={{fl.chargeInfo or "all"}}',
    headers: {
        'User-Agent': 'PC_UA'
    },
    timeout: 5000,
    class_name: '电视剧&电影&综艺&动漫&纪录片&教育&少儿',
    class_url: '2&3&1&50&51&115&10',
    filter: 'H4sIAAAAAAAA/+2XvUrDUBSA3+XOGc5JGlv7Bt2cXKRDLPEHaytRC6UExKIUxApFpIPoIEJBBIUOxr5OfuxbeBuTnCMujhnOln6H5J4v5Bs6UKjqWwN14PZVXbX2HG/XbXR2uspQHefQ1SxcTL/mQfK+iB6uNO057VM3vaWjh9HFbDmcrbD+4bTbyjfywbW+KxtsY8F7+0c5NAu42dhIbmfR6CMfWcUoO/08iCev+bSi/OZq/rPzcdc7oW3j8ST6vPmzZ3x/Ft+9ZQ9o0TqaJ8P8wS3aKHl8DoPx8mUajS7z6e9j+67j0bFRMA8XT/9/PSaYaxlOLxm3iducV4hXOLeIW5ybxE3OkThyDsSBcVwvuL5kvEa8xnmVeJVz8kXui+SL3BfJF7kvki9yXyRf5L5Ivsh9kXyR+wL5AvcF8gXuC+QL3BfIF7gvkC9wXyBfSL+0pqFMSVPSlDTLmKYlaUqakmYZ07RB2pQ2pc1Stin/NqVNabOUbaJ+IxKnxClxli5O/xtD9UcGpxUAAA==',
    limit: 20,
    play_parse: true,
    lazy: $js.toString(() => {
        // 1. 基础配置信息
        var api_url = "http://49.232.165.72:1802/api.php?act=ini&app=10000&pay";
        var app_key = "HaTN33Xsne48P7HfhyQCajKsGFExSP2p";

        // 2. 提取解密密钥 (从 API URL 中提取域名)
        // 逻辑：匹配 // 之后到下一个 / 之前的内容
        var match = api_url.match(/\/\/([^\/]+)/);
        var key = (match && match[1]) ? match[1] : "";
        console.log("提取到的密钥 (域名): " + key);

        // 3. 构造请求参数与签名 (MD5 校验)
        var timestamp = Math.floor(Date.now() / 1000).toString();
        var signStr = "pay&t=" + timestamp + "&" + app_key;
        var sign = CryptoJS.MD5(signStr).toString();

        var body = {
            't': timestamp,
            'sign': sign
        };

        // 4. 发起 POST 请求
        var res = request(api_url, {
            headers: {
                'User-Agent': 'okhttp/3.12.11',
                'Accept-Language': 'zh-CN,zh;q=0.8'
            },
            body: body,
            method: 'POST'
        });

        // 5. 处理响应并执行 RC4 解密
        if (res && key) {
            var decryptedStr = "";
            try {
                var hexRegex = /^[0-9a-fA-F]+$/;
                var ciphertext;

                // 自动识别数据格式 (Hex 还是 Base64)
                if (hexRegex.test(res) && res.length % 2 === 0) {
                    ciphertext = CryptoJS.enc.Hex.parse(res);
                } else {
                    ciphertext = CryptoJS.enc.Base64.parse(res);
                }

                var key_data = CryptoJS.enc.Utf8.parse(key);

                // RC4 解密
                var decrypted = CryptoJS.RC4.decrypt({
                        ciphertext: ciphertext
                    },
                    key_data, {
                        mode: CryptoJS.mode.ECB,
                        padding: CryptoJS.pad.NoPadding
                    }
                );
                decryptedStr = decrypted.toString(CryptoJS.enc.Utf8);
            } catch (e) {
                console.log("解密过程出错: " + e.message);
            }

            // 6. 解析结果并输出最终 URL
            if (decryptedStr) {
                try {
                    var json = JSON.parse(decryptedStr);
                    if (json.msg && json.msg.analysis && json.msg.analysis.length > 0) {
                        var jx = json.msg.analysis[0].url;
                        console.log("最终解析地址: " + jx);
                        var jxjson = request(jx + input, {
                            headers: {
                                'User-Agent': 'okhttp/3.12.11',
                                'Accept-Language': 'zh-CN,zh;q=0.8'
                            },
                            method: 'GET'
                        });
                        var videoUrl = JSON.parse(jxjson).url;
                        input = {
                            jx: 0,
                            parse: 0,
                            url: videoUrl,
                            header: {
                                'User-Agent': 'okhttp/3.12.11',
                                'Accept-Language': 'zh-CN,zh;q=0.8'
                            }
                        };
                    } else {
                        console.log("JSON 结构中未找到 analysis 数据");
                    }
                } catch (e) {
                    console.log("JSON 解析失败，解密内容可能不完整: " + decryptedStr);
                }
            } else {
                console.log("解密结果为空，请检查密钥。");
            }
        } else {
            console.log("请求失败或未获取到有效密钥。");
        }
    }),
    一级: 'json:data.hitDocs;title;img;updateInfo||rightCorner.text;playPartId',
    // 一级:'json:data.hitDocs;title;img;updateInfo;playPartId',
    二级: $js.toString(() => {
        fetch_params.headers.Referer = "https://www.mgtv.com";
        fetch_params.headers["User-Agent"] = UA;
        pdfh = jsp.pdfh;
        pdfa = jsp.pdfa;
        pd = jsp.pd;
        VOD = {};
        let d = [];
        let html = request(input);
        let json = JSON.parse(html);
        let host = "https://www.mgtv.com";
        let ourl = json.data.list.length > 0 ? json.data.list[0].url : json.data.series[0].url;
        if (!/^http/.test(ourl)) {
            ourl = host + ourl
        }
        fetch_params.headers["User-Agent"] = MOBILE_UA;
        html = request(ourl);
        if (html.includes("window.location =")) {
            print("开始获取ourl");
            ourl = pdfh(html, "meta[http-equiv=refresh]&&content").split("url=")[1];
            print("获取到ourl:" + ourl);
            html = request(ourl)
        }
        try {
            let details = pdfh(html, ".m-details&&Html").replace(/h1>/, "h6>").replace(/div/g, "br");
            print(details);
            let actor = "",
                director = "",
                time = "";
            if (/播出时间/.test(details)) {
                actor = pdfh(html, "p:eq(5)&&Text").substr(0, 25);
                director = pdfh(html, "p:eq(4)&&Text");
                time = pdfh(html, "p:eq(3)&&Text")
            } else {
                actor = pdfh(html, "p:eq(4)&&Text").substr(0, 25);
                director = pdfh(html, "p:eq(3)&&Text");
                time = "已完结"
            }
            let _img = pd(html, ".video-img&&img&&src");
            let JJ = pdfh(html, ".desc&&Text").split("简介：")[1];
            let _desc = time;
            VOD.vod_name = pdfh(html, ".vt-txt&&Text");
            VOD.type_name = pdfh(html, "p:eq(0)&&Text").substr(0, 6);
            VOD.vod_area = pdfh(html, "p:eq(1)&&Text");
            VOD.vod_actor = actor;
            VOD.vod_director = director;
            VOD.vod_remarks = _desc;
            VOD.vod_pic = _img;
            VOD.vod_content = JJ;
            if (!VOD.vod_name) {
                VOD.vod_name = VOD.type_name;
            }
        } catch (e) {
            log("获取影片信息发生错误:" + e.message)
        }

        function getRjpg(imgUrl, xs) {
            xs = xs || 3;
            let picSize = /jpg_/.test(imgUrl) ? imgUrl.split("jpg_")[1].split(".")[0] : false;
            let rjpg = false;
            if (picSize) {
                let a = parseInt(picSize.split("x")[0]) * xs;
                let b = parseInt(picSize.split("x")[1]) * xs;
                rjpg = a + "x" + b + ".jpg"
            }
            let img = /jpg_/.test(imgUrl) && rjpg ? imgUrl.replace(imgUrl.split("jpg_")[1], rjpg) : imgUrl;
            return img
        }

        if (json.data.total === 1 && json.data.list.length === 1) {
            let data = json.data.list[0];
            let url = "https://www.mgtv.com" + data.url;
            d.push({
                title: data.t4,
                desc: data.t2,
                pic_url: getRjpg(data.img),
                url: url
            })
        } else if (json.data.list.length > 1) {
            for (let i = 1; i <= json.data.total_page; i++) {
                if (i > 1) {
                    json = JSON.parse(fetch(input.replace("page=1", "page=" + i), {}))
                }
                json.data.list.forEach(function(data) {
                    let url = "https://www.mgtv.com" + data.url;
                    if (data.isIntact == "1") {
                        d.push({
                            title: data.t4,
                            desc: data.t2,
                            pic_url: getRjpg(data.img),
                            url: url
                        })
                    }
                })
            }
        } else {
            print(input + "暂无片源")
        }
        VOD.vod_play_from = "mgtv";
        VOD.vod_play_url = d.map(function(it) {
            return it.title + "$" + it.url
        }).join("#");
        setResult(d);
    }),

    搜索: $js.toString(() => {
        // 自定义请求头
        // fetch_params.headers.Referer = "https://www.mgtv.com";
        // fetch_params.headers["User-Agent"] = UA;
        let d = [];
        let html = request(input);
        let json = JSON.parse(html);
        json.data.contents.forEach(function(data) {
            if (data.type && data.type == 'media') {
                let item = data.data[0];
                let desc = item.desc.join(',');
                let fyclass = '';
                if (item.source === "imgo") {
                    let img = item.img ? item.img : '';
                    try {
                        fyclass = item.rpt.match(/idx=(.*?)&/)[1] + '$';
                    } catch (e) {
                        log(e.message);
                        fyclass = '';
                    }
                    log(fyclass);
                    d.push({
                        title: item.title.replace(/<B>|<\/B>/g, ''),
                        img: img,
                        content: '',
                        desc: desc,
                        url: item.url.match(/.*\/(.*?)\.html/)[1]
                    })
                }
            }
        });
        setResult(d);
    }),
}