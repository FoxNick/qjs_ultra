var rule = {
    title: '腾讯视频',
    host: 'https://v.qq.com',
    homeUrl: '/x/bu/pagesheet/list?_all=1&append=1&channel=cartoon&listpage=1&offset=0&pagesize=21&iarea=-1&sort=18',
    detailUrl: 'https://node.video.qq.com/x/api/float_vinfo2?cid=fyid',
    searchUrl: '**',
    searchable: 2,
    filterable: 1,
    multi: 1,
    url: '/x/bu/pagesheet/list?_all=1&append=1&channel=fyclass&listpage=1&offset=((fypage-1)*21)&pagesize=21&iarea=-1',
    filter_url: 'sort={{fl.sort or 75}}&iyear={{fl.iyear}}&year={{fl.year}}&itype={{fl.type}}&ifeature={{fl.feature}}&iarea={{fl.area}}&itrailer={{fl.itrailer}}&gender={{fl.sex}}',
    filter: 'H4sIAAAAAAAA/+1YW08TQRT+L/sMSbelFHxEYzQm+mJ80PCwwTU2IjW1EokhaS29AKZQxKJSKhcrFWkpili2tv6Zndndf+Fs6fScYVCbaPGFPm2/2Tn3853TPlPG7oeCY7py4c4z5YE+pVxQHofCEaVPmdAeMlShmSViLLDvk9r4k+PXJlw4H7XiZRdmXwJ+Zbqvg9NctY0P+To4KTbsvRmOq8r0qHtyrDA4pWth0EiODsz6lqSRJEpOvNSW0K92JHs93sE22npEuB9wP8YHAB/AuA9wH8a9gHsxrgIu2OMB3INwdbiDs0eEDwE+hPEA4AGMg78q9lcFf9kji/BonxKZ7ElmA8OnZ9a1B2X2nq5FnoR10Gnt10lhvuvcWul9Gk9w2aBy4b29xWHICH2+a+WybRgS6MQbpPa8DUO+SeWQGNxPcJPk8mR2uw1DdM3v66SY4t6DyvIHs7nOyxqEJFfpCjcQQkXX4nZ1nrsDpeGsfSTZBseR+5kqqRQ4jjxaW6KvixwHl6wXGTBSBZ+s7Sw5qqMUcfxTgc5FOR5AemfQ+0PnzXpGzfowNBn8r0wcmXr0F806t2c1duQ+m9snP1akZhX6TPWwD6rjeNneiKKzQdAiNHnrHmRHpAv37Fc9wI5URByxRRrN4TMPMr9kLQv3UIjTr01jFuuDDAv00roHVcEcF+1Elcoa+ISdIFNgm9YZ4sRMkix8xjLhzI7GrNkUvgflYBd/QDYRXKmSxivxltsfqFjOiaBnRDCphYN6ZKonVOAG6ZzPzySNY1o4EgpN/E9G18K6hrKbr5IXRtfZJckEuyGtX3SlSPO78vq1u201MxKTkMShWefkOvAPxw1eUtAMwDwPBSZSJ7IuueS8+SgZzZid5vjQQhlYLFi7WTkgsXk2eqTl0Ckvgym/2LpQjYqTLYDDTWo1eauj6xtktTNhkPz8O9Mw0PbG38+UrMWkvDWKkwNFsr5AErXf59MdoudkcjZkcj84frc3P+bQ1oKp5MS8f6w/Rfqi2yT9qXsmKX4hZd5mqIeXvwHs7RFx+XAnnUZcYkX/oaCd5gytfO3aEk+/j3yOSY4P9A8CDJYE+ocBBrtVD0PNetGszcnrdaIkWHXMQK2KuRsaC/WmYEQaD0bCWnBcx3FKGeRljOaOuo7TyMhFKUhkteFu0fkq0Bb4fWXkBo+Tiuy8fuWanN8WwTmbWSf2UiLpqzdvcTl+HyLjzKZ1sCncYXpA/e1LlwGG/rETTbuyZ6d2SPpQZmyymDYbeZo3aIH32ODpVej/d3OSGWPNHErxY6Pa2XrX2e4Bf980v7+VSpBNFJpLyUYLswP136ppzEuJYLMZJh/wo32wyWaNPJhYDmA2478zGjt0Iy1lUvw3A+0lKwkK87PV36PTPwEtl6Q8+BQAAA==',
    headers: {
        'User-Agent': 'PC_UA'
    },
    timeout: 5000,
    cate_exclude: '会员|游戏|全部',
    class_name: '精选&电影&电视剧&综艺&动漫&少儿&纪录片',
    class_url: 'choice&movie&tv&variety&cartoon&child&doco',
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
                                'User-Agent': 'Lavf/58.12.100'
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
    推荐: '.list_item;img&&alt;img&&src;a&&Text;a&&data-float',
    一级: '.list_item;img&&alt;img&&src;a&&Text;a&&data-float',
    二级: $js.toString(() => {
        VOD = {};
        let d = [];
        let video_list = [];
        let video_lists = [];
        let QZOutputJson;
        let html = fetch(input, fetch_params);
        let sourceId = /get_playsource/.test(input) ? input.match(/id=(\d*?)&/)[1] : input.split("cid=")[1];
        let cid = sourceId;
        let detailUrl = "https://v.qq.com/detail/m/" + cid + ".html";
        try {
            let json = JSON.parse(html);
            VOD = {
                vod_url: input,
                vod_name: json.c.title,
                type_name: json.typ.join(","),
                vod_actor: json.nam.join(","),
                vod_year: json.c.year,
                vod_content: json.c.description,
                vod_remarks: json.rec,
                vod_pic: urljoin2(input, json.c.pic)
            }
        } catch (e) {
            log("解析片名海报等基础信息发生错误:" + e.message);
        }
        if (/get_playsource/.test(input)) {
            eval(html);
            let indexList = QZOutputJson.PlaylistItem.indexList;
            indexList.forEach(function(it) {
                let dataUrl = "https://s.video.qq.com/get_playsource?id=" + sourceId + "&plat=2&type=4&data_type=3&range=" + it + "&video_type=10&plname=qq&otype=json";
                eval(fetch(dataUrl, fetch_params));
                let vdata = QZOutputJson.PlaylistItem.videoPlayList;
                vdata.forEach(function(item) {
                    d.push({
                        title: item.title,
                        pic_url: item.pic,
                        desc: item.episode_number + "\t\t\t播放量：" + item.thirdLine,
                        url: item.playUrl
                    })
                });
                video_lists = video_lists.concat(vdata)
            })
        } else {
            let json = JSON.parse(html);
            video_lists = json.c.video_ids;
            let url = "https://v.qq.com/x/cover/" + sourceId + ".html";
            if (video_lists.length === 1) {
                let vid = video_lists[0];
                url = "https://v.qq.com/x/cover/" + cid + "/" + vid + ".html";
                d.push({
                    title: "在线播放",
                    url: url
                })
            } else if (video_lists.length > 1) {
                for (let i = 0; i < video_lists.length; i += 30) {
                    video_list.push(video_lists.slice(i, i + 30))
                }
                video_list.forEach(function(it, idex) {
                    let o_url = "https://union.video.qq.com/fcgi-bin/data?otype=json&tid=1804&appid=20001238&appkey=6c03bbe9658448a4&union_platform=1&idlist=" + it.join(",");
                    let o_html = fetch(o_url, fetch_params);
                    eval(o_html);
                    QZOutputJson.results.forEach(function(it1) {
                        it1 = it1.fields;
                        let url = "https://v.qq.com/x/cover/" + cid + "/" + it1.vid + ".html";
                        d.push({
                            title: it1.title,
                            pic_url: it1.pic160x90.replace("/160", ""),
                            desc: it1.video_checkup_time,
                            url: url,
                            type: it1.category_map && it1.category_map.length > 1 ? it1.category_map[1] : ""
                        })
                    })
                })
            }
        }
        let yg = d.filter(function(it) {
            return it.type && it.type !== "正片"
        });
        let zp = d.filter(function(it) {
            return !(it.type && it.type !== "正片")
        });
        VOD.vod_play_from = yg.length < 1 ? "QQ" : "QQ$$$预告及花絮";
        VOD.vod_play_url = yg.length < 1 ? d.map(function(it) {
            return it.title + "$" + it.url
        }).join("#") : [zp, yg].map(function(it) {
            return it.map(function(its) {
                return its.title + "$" + its.url
            }).join("#")
        }).join("$$$")
    }),
    搜索: $js.toString(() => {
        log('input>>>>' + input)
        let d = [],
            keyword = input.split("/")[3];

        function vodSearch(keyword, page = 0) {
            return request('https://pbaccess.video.qq.com/trpc.videosearch.mobile_search.MultiTerminalSearch/MbSearch?vplatform=2', {
                body: JSON.stringify({
                    version: "25042201",
                    clientType: 1,
                    filterValue: "",
                    uuid: "B1E50847-D25F-4C4B-BBA0-36F0093487F6",
                    retry: 0,
                    query: keyword,
                    pagenum: page,
                    isPrefetch: true,
                    pagesize: 30,
                    queryFrom: 0,
                    searchDatakey: "",
                    transInfo: "",
                    isneedQc: true,
                    preQid: "",
                    adClientInfo: "",
                    extraInfo: {
                        isNewMarkLabel: "1",
                        multi_terminal_pc: "1",
                        themeType: "1",
                        sugRelatedIds: "{}",
                        appVersion: ""
                    }
                }),
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/98.0.4758.139 Safari/537.36',
                    'Content-Type': 'application/json',
                    'Origin': 'https://v.qq.com',
                    'Referer': 'https://v.qq.com/'
                },
                method: 'POST'
            });
        }

        const nonMainContentKeywords = [
            '预告', '花絮', '特辑', '片段', '剪辑', '片花', '独家', '专访', '纯享',
            '制作', '幕后', '宣传', 'MV', '主题曲', '插曲', '彩蛋', '抢先看',
            '精彩', '集锦', '盘点', '回顾', '解说', '评测', '反应', 'reaction'
        ];

        function isMainContent(title) {
            if (!title) return false;
            if (title.includes('<em>') || title.includes('</em>')) return false;
            return !nonMainContentKeywords.some(keyword => title.includes(keyword));
        }

        try {
            let html = vodSearch(keyword, 0),
                json = JSON.parse(html);

            if (json.data && json.data.normalList && json.data.normalList.itemList) {
                json.data.normalList.itemList.forEach(it => {
                    if (it.doc && it.doc.id && it.videoInfo && isMainContent(it.videoInfo.title)) {
                        // 新增：检查标题是否与关键字完全一致
                        if (it.videoInfo.title === keyword) {
                            d.push({
                                title: it.videoInfo.title,
                                img: it.videoInfo.imgUrl || "",
                                url: it.doc.id,
                                desc: it.videoInfo.secondLine || ""
                            });
                        }
                    }
                });
            }

            if (json.data && json.data.areaBoxList) {
                json.data.areaBoxList.forEach(box => {
                    if (box.itemList) {
                        box.itemList.forEach(it => {
                            if (it.doc && it.doc.id && it.videoInfo && isMainContent(it.videoInfo.title)) {
                                // 新增：检查标题是否与关键字完全一致
                                if (it.videoInfo.title === keyword) {
                                    d.push({
                                        title: it.videoInfo.title,
                                        img: it.videoInfo.imgUrl || "",
                                        url: it.doc.id,
                                        desc: it.videoInfo.secondLine || ""
                                    });
                                }
                            }
                        });
                    }
                });
            }

            if (d.length === 0 && json.data && json.data.hasMore) {
                for (let page = 1; page < 3; page++) {
                    try {
                        let moreHtml = vodSearch(keyword, page),
                            moreJson = JSON.parse(moreHtml);
                        if (moreJson.data && moreJson.data.normalList && moreJson.data.normalList.itemList) {
                            moreJson.data.normalList.itemList.forEach(it => {
                                if (it.doc && it.doc.id && it.videoInfo && isMainContent(it.videoInfo.title)) {
                                    // 新增：检查标题是否与关键字完全一致
                                    if (it.videoInfo.title === keyword) {
                                        d.push({
                                            title: it.videoInfo.title,
                                            img: it.videoInfo.imgUrl || "",
                                            url: it.doc.id,
                                            desc: it.videoInfo.secondLine || ""
                                        });
                                    }
                                }
                            });
                        }
                        if (!moreJson.data || !moreJson.data.hasMore) break;
                    } catch (e) {
                        break;
                    }
                }
            }
        } catch (e) {
            log("搜索出错: " + e.message);
        }

        setResult(d);

    })
};