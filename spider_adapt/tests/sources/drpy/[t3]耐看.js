function verifyLogin(key) {
    let cnt = 0;
    let cookie = '';
    let content = '';
    let yzm_url = rule.host + '/verify/index.html';
    log(`验证码链接:${yzm_url}`);
    let submit_url = rule.host + '/index.php/ajax/verify_check?type=search&verify=';
    log(`验证登录链接:${submit_url}`);
    while (cnt < OCR_RETRY) {
        try {
            let {cookie, html} = reqCookie(yzm_url, {toBase64: true});
            let imgbody = {
                "image_base64": "data:image\/png; charset=utf-8;base64," + html
            }
            let code = post('http://113.45.243.233:8977/verification-code', {
                body: imgbody
            });
            code = JSON.parse(code).captcha_value;
            log(`第${cnt + 1}次验证码识别结果:${code}`);
            html = request(submit_url + code, {
                headers: {Cookie: cookie},
                method: 'GET'
            });
            if (/ok/.test(html)) {
                content = html;
                return {cookie, html: content} // 需要返回cookie
            } else if (!/ok/.test(html) && cnt + 1 >= OCR_RETRY) {
                cookie = ''; // 需要清空返回cookie
            }
        } catch (e) {
            log(`第${cnt + 1}次验证码提交失败:${e.message}`);
            if (cnt + 1 >= OCR_RETRY) {
                cookie = '';
            }
        }
        cnt += 1
    }
    return {cookie, html: content}
}

globalThis.verifyLogin = verifyLogin;

function decryptData(encryptedHex, rawKeyArray, ivArray) {
    // 将原始密钥数组转换为 WordArray 类型
    const rawKey = CryptoJS.lib.WordArray.create(new Uint8Array(rawKeyArray));
    // 将初始化向量数组转换为 WordArray 类型
    const iv = CryptoJS.lib.WordArray.create(new Uint8Array(ivArray));
    // 将十六进制加密数据转换为 WordArray 类型
    const encrypted = CryptoJS.enc.Hex.parse(encryptedHex);

    const modes = [{
            name: 'CBC',
            mode: CryptoJS.mode.CBC
        },
        {
            name: 'OFB',
            mode: CryptoJS.mode.OFB
        },
        {
            name: 'CTR',
            mode: CryptoJS.mode.CTR
        },
        {
            name: 'ECB',
            mode: CryptoJS.mode.ECB
        },
        {
            name: 'CFB',
            mode: CryptoJS.mode.CFB
        }
    ];

    for (let modeInfo of modes) {
        try {
            let decryptionOptions = {
                mode: modeInfo.mode,
                padding: CryptoJS.pad.Pkcs7
            };

            if (modeInfo.name !== 'ECB') {
                decryptionOptions.iv = iv;
            }

            const decrypted = CryptoJS.AES.decrypt({
                ciphertext: encrypted
            }, rawKey, decryptionOptions);
            const result = decrypted.toString(CryptoJS.enc.Utf8);

            if (result) {
                console.log(`使用 ${modeInfo.name} 模式解密成功`);
                return result;
            }
        } catch (error) {
            console.log(`使用 ${modeInfo.name} 模式解密失败: ${error}`);
        }
    }

    console.error('所有解密模式均失败');
    return null;
}

function aesGcmDecrypt(encryptedHex, rawKeyArray, ivArray, tagArray) {
    // 将十六进制密文转换为 Buffer
    const encrypted = Buffer.from(encryptedHex, 'hex');
    // 将密钥、IV 和认证标签转换为 Buffer
    const keyBuffer = Buffer.from(rawKeyArray);
    const ivBuffer = Buffer.from(ivArray);
    const tag = Buffer.from(tagArray);
    // Web Crypto 需要将密文和 Tag 合并在一起
    const combined = new Uint8Array([...encrypted, ...tag]);
    const key = crypto.subtle.importKey(
        "raw", keyBuffer, "AES-GCM", false, ["decrypt"]
    );
    const decrypted = crypto.subtle.decrypt(
        { name: "AES-GCM", iv: ivBuffer },
        key,
        combined
    );
    return new TextDecoder().decode(decrypted);
}

function getrandom(url) {
    let randStr = url.substring(0, 10);
    let string = url.substring(10, url.length);
    let substr = atob(string);
    return decodeURIComponent(substr.substring(10, substr.length - 10));
}

function hexDecode(hexStr) {
    // 1. 移除干扰后缀
    var cleanHex = hexStr.split('_')[0];
    var result = "";
    
    // 2. 自动对齐循环
    for (var i = 0; i < cleanHex.length; ) {
        var hexPair = cleanHex.substring(i, i + 2);
        var charCode = parseInt(hexPair, 16);
        
        // 判定标准：如果是标准的可见 ASCII 字符（如 h, t, p, :, /, ., a-z, 0-9）
        if (charCode >= 32 && charCode <= 126) {
            result += String.fromCharCode(charCode);
            i += 2; // 匹配成功，步进 2 位十六进制
        } else {
            // 核心修复：如果不是正常字符，说明遇到干扰位，只跳过 1 位重新寻找对齐边界
            i += 1; 
        }
    }
    return result;
}

globalThis.decryptData = decryptData;
globalThis.aesGcmDecrypt = aesGcmDecrypt;
globalThis.getrandom = getrandom;
globalThis.hexDecode = hexDecode;

var rule = {
    title: '耐看',
    host: 'https://nkvod.com',
    url: '/show/fyfilter.html',
    filterable: 1, //是否启用分类筛选,
    filter: "H4sIAAAAAAAAA+2Wz0rDQBCH32XPPcxs+s++ivRQJGBRK9gqSOlJK4rQgog9CHqSVhBaoRRNaZ8mm5q3cFNsfpOLFy815DbzTbLZb2cW0lasKrttdeCeq4pavc/N063KqUbtyJX5We3w1F0/2LDYdEfhxSjCNmHVqXZymxXM59SfL7BCnP+ygopej6gmnf9h61BwB9yRXINryRmcJSdwEpx3Ym5DwcvgZclL4CXJi+BFyQvgBcnhy9KX4cvSl+HL0pfhy9KX4WtD2aigd2e8PhoV58lGBYNZOJiiaFGrbl/YfML3vGByn6jv11vNuP41vjTXV4l6c+/4xI32Us0p/cfhwxmYx4XvDc3NcDOWOLbgY2z6E1HCSQeDl/D5VZTQnOBtuFr2RAn9NN2ZP39ASVN2B/7NHYg5wZekL8GXpC/Bi6QXwYukF8HLhtt39xxx97KRTefIwpdKKR7lfDbK2SinY5S1/B/fhi11vgFV7DDnIwwAAA==",
    filter_url: "{{fl.类型}}--{{fl.排序}}------fypage---{{fl.年份}}",
    filter_def: {
        1: {
            类型: "1"
        },
        2: {
            类型: "2"
        },
        3: {
            类型: "3"
        },
        4: {
            类型: "4"
        },
        21: {
            类型: "21"
        }
    },
    searchUrl: '/nk/-------------.html?wd=**',
    headers: {
        'User-Agent': 'PC_UA',
    },
    searchable: 2,
    quickSearch: 0,
    filterable: 0,
    class_name: '电影&电视剧&动漫&综艺',
    class_url: '1&2&3&4',
    limit: 6,
    double: false,
    play_parse: true,
    lazy: $js.toString(() => {
        let html = JSON.parse(request(input).match(/r player_.*?=(.*?)</)[1]);
        let url = html.url;
        let from = html.from;
        if (/m3u8|mp4/.test(url)) {
            input = {
                jx: 0,
                url: url,
                parse: 0
            }
        } else {
            let Config = {};
            let jscode = request(HOST + '/static/js/playerconfig.js');
            eval(jscode + '\nConfig=MacPlayerConfig');
            let jx = Config.player_list[from].parse;
            if (jx == '') {
                jx = request(HOST + "/static/player/" + from + ".js").match(/src="(.*?)'/)[1];
            }
            log("jx>>>>>" + jx);
            try {
                let jxhtml = request(jx + url, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
                        'referer': 'https://nkvod.com/',
                        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7'
                    }
                });
                // console.log('jxhtml:' + jxhtml);

                let tag, encrypted, raw_key, iv;

                const tagMatch = jxhtml.match(/var\s+tag\s*=\s*.*?\[([^\]]*)\]/);
                if (tagMatch) {
                    tag = tagMatch[1];
                    tag = JSON.parse(`[${tag}]`);
                } else {
                    tag = null;
                }
                console.log("tag:" + tag);

                // 匹配 encrypted 变量
                const encryptedMatch = jxhtml.match(/var\s+encrypted\s*=\s*"(.*?)"/);
                if (encryptedMatch) {
                    encrypted = encryptedMatch[1];
                } else {
                    encrypted = null;
                }
                console.log("encrypted:" + encrypted);

                // 匹配 raw_key 变量
                const rawKeyMatch = jxhtml.match(/var\s+raw_key\s*=\s*.*?\[([^\]]*)\]/);
                if (rawKeyMatch) {
                    raw_key = rawKeyMatch[1];
                    raw_key = JSON.parse(`[${raw_key}]`);
                } else {
                    raw_key = null;
                }
                console.log("raw_key:" + raw_key);

                // 匹配 iv 变量
                const ivMatch = jxhtml.match(/var\s+iv\s*=\s*.*?\[([^\]]*)\]/);
                if (ivMatch) {
                    iv = ivMatch[1];
                    iv = JSON.parse(`[${iv}]`);
                } else {
                    iv = null;
                }
                console.log("iv:" + iv);

                let decryptedText;
                if (tag) {
                    console.log('进入GCM解密');
                    decryptedText = aesGcmDecrypt(encrypted, raw_key, iv, tag);
                } else {
                    console.log('正在使用随机解密');
                    decryptedText = decryptData(encrypted, raw_key, iv);
                }

                if (decryptedText) {
                    console.log('解密成功:' + decryptedText);
                } else {
                    console.log('解密失败');
                }

                let match = decryptedText.match(/getrandom\('(.*?)'\)/)[1];
                console.log('待解密的url:' + match);
                let playurl = getrandom(match);
                console.log('getrandom解密的url:' + playurl);
                playurl = hexDecode(playurl);
                console.log('hexDecode解密的url:' + playurl);
                input = {
                    jx: 0,
                    url: playurl,
                    parse: 0
                }
            } catch (error) {
                console.error('请求过程中出现错误:' + error);
            }

        }
    }),

    推荐: '*;*;*;*;*',
    double: true, // 推荐内容是否双层定位
    一级: 'body&&.public-list-box;a&&title;img&&data-src;.public-list-subtitle&&Text;a&&href',

    二级: {
        "title": "h3&&Text",
        "img": "img&&data-src",
        //更新状态;年份;地区;演员;导演
        "desc": ".slide-info:eq(2)--strong&&Text;.slide-info:eq(1)&&Text;;.slide-info:eq(4)--strong&&Text;.slide-info:eq(3)--strong&&Text",
        "content": ".cor3&&Text",
        "tabs": ".anthology-tab&&a",
        "tab_text": 'a--span&&Text',
        "lists": ".anthology-list-play:eq(#id)&&a",
        "list_text": "a&&Text",
        "list_url": "a&&href"
    },

    搜索: $js.toString(() => {
        let cookie = getItem(RULE_CK, '');
        log('储存的cookie:' + cookie);
        let ret = request(MY_URL, {
            headers: {
                Cookie: cookie,
            }
        });
        if (/验证/.test(ret)) {
            let login = verifyLogin(KEY);
            cookie = login.cookie;
            if (cookie) {
                log(`本次成功过验证,cookie:${cookie}`);
                setItem(RULE_CK, cookie);
            } else {
                log(`本次自动过搜索验证失败,cookie:${cookie}`);
            }
            ret = request(MY_URL, {
                headers: {
                    Cookie: cookie,
                }
            });
        }
        let d = [];
        let arr = pdfa(ret, "body&&.public-list-box");
        arr.forEach(it => {
            d.push({
                title: pdfh(it, ".thumb-txt&&a&&Text"),
                pic_url: pdfh(it, "img&&data-src"),
                desc: pdfh(it, ".public-list-prb&&Text"),
                url: pdfh(it, "a&&href")
            });

        });
        setResult(d);
    }),
}