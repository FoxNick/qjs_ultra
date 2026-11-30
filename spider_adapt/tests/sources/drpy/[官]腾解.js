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
    filter: 'H4sIAAAAAAAA/+1YW08TQRT+L/sMSbeFFnxEYzQm+mJ80PCwwTU2IjW1EokhaS29AKZQxKJSKhcrFWkpili2tv6Zndndf+Fs6fSccVCb2MYXeNp+s3Pu5zuHfaZM3A8FJ3Tlwp1nygN9RrmgPA6FI8qAMqU9ZKhCMyvEWGK/p7XJJ6evTblwPmrFyy7MfgSGldmBDk5z1TY+4uvgpNiwD+Y4riqz4+7JqcLgjK6FQSM5OTLrO5JGkig58VJbwqDakez1eIfbaOsR4UOAD2HcB7gP417AvRhXARf0egD3IFwd7eDsEeEjgI9gPAB4AON+wP0YB3/ZI4vk+IASme5LBgOjZ2fQtQdl8J6uRZ6EddBpHdZJYbHrHFrpQxpPcNmgcum9vcNhyAh9vm/lsm0YEujEG6T2vA1DvknlmBjcT3CT5PJkfrcNQ3TN75ukmOLeg8ryB7O5ycsXhCTX6Ro3EEJFN+J2dZG7A6XhbHwk2QbHkfuZKqkUOI482lihr4scB5esFxkwUgWfrN0sOamjFHH8U4EuRDkeQHrn0Psj503Z46Z8GJoO/ldmjcw8+oemXDiwGntyPy0ckh9rUlMK/aR62B+q13jZ3oqiM796djO37kF2RFpwz35X6+xIRQQRW6bRHD7zIPNL1qpwD4U4/do05rE+yLBAI617UBXMcdFOVKmsUX+xE2QKrNI6Q9yXSZKlz1gmnNnRmDWfwvegHOziD8gmgitV0ngl3nL7AxXLecP/c8NPa+GgHpnpS8u7QTrn556ma0ILR0Khqf/J0FpY11AW81Xywug6iySZYDektYmuFWl+X16b9netZkZiBpI4NuucLId6OD7wcoE4HfM2FJhIhci65Irz5qNkNGNqmuNDCGVguWDtZ+WAxBbZKJGWOqe8Cqb8ZltCNSpOqgAON6nV5G2Mbm6R9c7EQPLz70zDQFsXfz9TspaT8rYnTgIUyfoSSdT+nE93KJ6TRm9J435w8m5//tlC2wamjF/m9GP9KdIX3SXpT90zRvELKfN2Qr26+g1gb58Iyoc75iyCEiv3L4XrNOdo5WvXlngGfeRzTHJ8aNAPMFgSGBwFGOxWPQw160WztiCvxYmSYNUp07Qq5m5oItSfghHpOhgJa8FJHccpZZCXMZo76TpOY2MXpSCR9Ya7/earQE/g95WxGzxOKrLz+pVrcn5bROZsZ53YS4mMr968xeUM+xDpZrato23hDtMD6m9fugww9I+daNqVAzu1R9LHMjOT5bTZyNO8QQu8x/xnV+Fw7+YhM8aaO5bix0ays/Ous5UD/r5pfn8rlSCbHDSXko0WZgT+PmEai1Ii2AyGCQf8aB9ts5kiDyCWA5jB+HNDY49upaVMil8b0P6xlqAwJ1v9PT77E9Yqzy+AFAAA',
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
        // 定义多个解析接口
        const jxUrls = [
            "http://192.140.162.186:6163/api/index?parsesId=4&appid=10002&videoUrl=",
            "http://14.103.129.80:777/api/index?parsesId=2&appid=10000&videoUrl=",
            "http://14.103.129.80:777/api/index?parsesId=1&appid=10000&videoUrl="
        ];
        const jxheader = {
            'User-Agent': 'okhttp/4.12.0'
        };
        console.log('可用解析接口数量:' + jxUrls.length);
        console.log('请求头:' + JSON.stringify(jxheader));
        // AES解密函数
        function decryptAes(data, key, iv) {
            key = CryptoJS.enc.Utf8.parse(key);
            iv = CryptoJS.enc.Utf8.parse(iv);
            const decrypted = CryptoJS.AES.decrypt(data, key, {
                iv: iv,
                mode: CryptoJS.mode.CBC,
                padding: CryptoJS.pad.Pkcs7
            });
            return decrypted.toString(CryptoJS.enc.Utf8);
        }
        // 遍历所有解析
        let videoUrl = null;
        let success = false;
        for (let i = 0; i < jxUrls.length; i++) {
            const jx = jxUrls[i];
            console.log(`尝试第 ${i + 1} 个接口: ${jx}`);
            try {
                let html = request(jx + input, {
                    headers: jxheader
                });
                console.log(`接口 ${i + 1} 响应: ${html}`);
                if (html.trim()) {
                    const parsedData = JSON.parse(html.trim());
                    if (parsedData && parsedData.url) {
                        console.log(`接口 ${i + 1} 返回有效URL，开始处理...`);
                        let url = parsedData.url;
                        url = url.split('/').slice(3).join('/');
                        let key = url.substring(0, 16);
                        let data = url.substring(url.indexOf(key) + 16);
                        console.log('提取的密钥:' + key);
                        console.log('加密数据长度:' + data.length);

                        // 添加长度检查
                        if (data.length < 100) {
                            console.log(`接口 ${i + 1} 加密数据长度不足100，解析失败`);
                            continue; // 跳过当前接口，继续下一个
                        }

                        try {
                            videoUrl = decryptAes(data, key, key);
                        } catch (error) {
                            key = key.split('').reverse().join('');
                            console.log('更换密钥:' + key);
                            videoUrl = decryptAes(data, key, key);
                        }
                        console.log('解密后的视频URL:' + videoUrl);

                        // 额外检查解密结果是否有效
                        if (videoUrl && videoUrl.includes('http')) {
                            success = true;
                            break;
                        } else {
                            console.log(`接口 ${i + 1} 解密结果无效`);
                        }
                    } else {
                        console.log(`接口 ${i + 1} 返回的JSON中没有有效的url字段`);
                    }
                } else {
                    console.log(`接口 ${i + 1} 返回空响应`);
                }
            } catch (error) {
                console.log(`接口 ${i + 1} 请求失败:`, error.message);
            }
        }
        if (success) {
            input = {
                url: videoUrl,
                parse: 0
            };
        } else {
            console.log('所有接口都失败，无法解析视频URL');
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