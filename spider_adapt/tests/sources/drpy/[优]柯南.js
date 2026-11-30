var rule = {
    author: '源动力&平凡&优雅',
    title: '柯南影视',
    类型: '影视',
    host: 'https://www.knvod.com',
    headers: {
        'User-Agent': 'MOBILE_UA',
        'Cookie': 'X-Robots-Tag=CDN-VERIFY'
    },
    编码: 'utf-8',
    timeout: 10000,
    url: '/show/fyclassfyfilter/',
    filter_url: '-{{fl.area}}-{{fl.by or "time"}}-{{fl.class}}-{{fl.lang}}-{{fl.letter}}---fypage---{{fl.year}}',
    searchUrl: '/daxiaoren/**----------fypage---/',
    searchable: 1,
    quickSearch: 1,
    filterable: 1,
    limit: 9,
    double: false,
    play_parse: true,
    class_name: '电影&电视剧&综艺&动漫&短剧',
    class_url: '1&2&4&3&6',
    filter: 'H4sIAAAAAAAAA+2aW08bRxTHv8s+87AL5MZb7vf7PVUe3MhqoxIqAa2EIiTAmNoOsQ0igLHB0NiYIIzNRdSYYr6MZ3b9LSJ7zmVQ29U+QILovuX/O5zZOTPDnD+7eW9YRtcP741fggNGl/GmO9DXZ7QZPYF3QaPLENGCDIWNNuP3QPdvwdbP9TRxeKURWmlio8swBtuATmdEtAAUBMbsyAYMxAJjcjgph6YhBoLGjK3U9zM4phI0ZmFC7O7hmEpQbLjWmKthTAkak4piQXOJzNarUZyLEhhzistifBViIOh5sZK9jzEQWg321B7X0BQUy//BNYCguRSX67VFnIsSlDc22Uh9wTwlKG9hVUZmMU8JL2stR9bs6QmMKUGxUEyOzGFMicHXzag6N4HeYEA7NpmyGK96PTa5QiM1hqUogbHGckpWShADQUtei4v0Pi65EjTdrU8cA0Hb+GGDYyAobyYvM2uYpwTNJfuF80BQDbW/OAaC51LW51I+lPexLKrLmKcE5Y0mRK4gIrjLrKmS/IGdKNrRFBZDmo/eovxwIHL0W0mafiK8U9/DAwFC39juQM9PvLFOqeisDHncWJlabwzNOaV5LIC0thVOqchb0RS0vZs5joHQtoJjILQt5BgI7VhoMSW0LeQYCG2RxHqIF6kp9EUaCAZ6eZHkzE5jZtvjIrWb7WeAtf6p8U7mnTrvYN6h83bm7Tq3mFs6N5mbGrcuELcu6Pw88/M6P8f8nM7PMj+rc67X0uu1uF5Lr9fiei29XovrtfR6La7X0uu1uF7LPHzGg/39QW0DRXFGlj563MCLAC4SuQTkEpHLQC4TuQLkCpGrQK4SuQbkGpHrQK4TuQHkBpGbQG4SuQXkFpHbQG4TuQPkDpG7QO4SuQfkHpH7QO4TeQDkAZGHQB4SeQTkEZHHQB4TeQLkCZGnQJ4SeQbkGZHnQJ4TeQHkBZGXQF4SeQXk1aFD8eOA9hsdnxTVxD8OBP+iG11G/9t3QRqyXq3K8hREfn7b38dXXmlURLDb9b35tTfYfOrrNqP9qFxYIud8JnejhBd305iflLN5MbwjQgm8WXXkxeWJ9R1RpTtUCY8O6T9dnptDcnNyIj4mEpsYU4LmspcQ4QrORQnaut0lOY8uCAS7oLBMoR0BQc/7NMauCwQ9b3+C1wyE1wZ8TM7KzT25OR03RyYSZblbo6PXEl6clZtDcnVr02URWxTzS5hK+hu4G5He1/yCEt/L1/j+5PT5E+Im12vq9Zpcr6nXa3Jdpl6XyXWZel0m12V2+r7I90Unyxd1HJEvagxF7cIQ3q1K6H19NKv19dEsT2z9wClH8C5XgvImizKWxzwl+L4Oywp6DBB8z2/Vd5N0z7eE1pgbn3EuIChWXRXrCxhTgp6X3nSiVXyeEpQ3lZXb9KZMCcqrVGQkUa9Oihiu2SFE67D9p72HzhAEjbEx4gyPY7YS38DDyEpJJMo06ZbQ2mUjS69OlKDYWsGuxTGmxKl95+F7g9PnDfwe7ffok9SjO4+oR7v1YdevPaGis4S9HQSNGV+xkzhpEBRLLthr9MVDCbo3Xb6wOMl5J47vUUDQmItLIk13sRI0pst7Dpmpal9tlKDnHSS5O4OgPJd3OqI8IXZxk0HosfyWFstv8XrmavW/8WsPCMqLZ0UkjXlK8NHZFEX0NSBozHRMptCfgOB12RAHM7QuLaH1r+/xfsT1fcW/+QeP0/W9he8tfG/hewvfW3j0Fmc0b3FMd70YC4sM/h0Jgq7NY/hfBv+rHuF/c/d7i99b/N5y8nrL4FdzwZ3U+ygAAA==',
    推荐: '*',
    一级: 'body&&.public-list-box;a&&title;img&&data-src;.sBottom&&Text;a&&href',
    二级: {
        title: '.slide-info-title&&Text;.slide-info:eq(2)--strong&&Text',
        img: '.detail-pic&&data-original',
        desc: '.slide-info-remarks&&Text;.slide-info-remarks:eq(1)&&Text;.slide-info-remarks:eq(2)&&Text;.slide-info:eq(1)--strong&&Text;.info-parameter&&ul&&li:eq(3)&&Text',
        content: '#height_limit&&Text',
        tabs: '.anthology.wow.fadeInUp.animated&&.swiper-wrapper&&a',
        tab_text: 'a--span&&Text',
        lists: '.anthology-list-box:eq(#id) li',
    },
    搜索: $js.toString(() => {
        let yzm_url = `${HOST}/verify/index.html`;
        console.log(`验证码链接:${yzm_url}`);
        let submit_url = `${HOST}/index.php/ajax/verify_check`;
        console.log(`post登录链接:${submit_url}`);

        let cookie = '';
        let cnt = 0; // 初始化计数器
        let content = null; // 用于存储成功结果
        let success = false; // 明确声明success变量

        while (cnt < OCR_RETRY) {
            cnt++;
            console.log(`第${cnt}次验证流程开始`);

            try {
                // 1. 获取验证码
                let html = request(yzm_url, {
                    withHeaders: true,
                    toBase64: true,
                    headers: rule.headers
                }, true);
                let json = JSON.parse(html);

                if (!cookie) {
                    let setCk = Object.keys(json).find(it => it.toLowerCase() === "set-cookie");
                    cookie = setCk ? json[setCk].split(";")[0] : "";
                }
                console.log("cookie:" + cookie);

                // 2. OCR识别验证码
                let imgbody = json.body;
                let code = post('https://api.nn.ci/ocr/b64/text', {
                    body: imgbody
                });
                print(code);

                // 3. 提交搜索请求
                const params = {
                    headers: {
                        headers: rule.headers,
                        Cookie: `${rule.headers.Cookie}; ${cookie}`
                    },
                    body: `type=search&verify=${code}`
                };
                const searchRes = post(submit_url, params);
                let searchcode = JSON.parse(searchRes).code;
                console.log("searchcode:" + searchcode);

                if (searchcode == '1') {
                    console.log(`第${cnt}次验证通过，获取数据`);
                    let contentHtml = request(input, {
                        headers: {
                            headers: rule.headers,
                            Cookie: `${rule.headers.Cookie}; ${cookie}`
                        },
                    });
                    // console.log("contentHtml:" + contentHtml);
                    let d = [];
                    const list = pdfa(contentHtml, ".search-box");
                    list.forEach(it => {
                        d.push({
                            title: pdfh(it, ".thumb-txt&&Text"),
                            desc: pdfh(it, "span&&Text"),
                            pic_url: pdfh(it, "img&&data-src"),
                            url: HOST + pdfh(it, "a&&href")
                        })
                    });
                    setResult(d);
                    console.log("VODS:" + JSON.stringify(d));
                    content = searchRes; // 保存成功结果
                    success = true;
                    break; // 成功则退出循环
                } else {
                    console.log(`第${cnt}次验证未通过`);
                    // 最后一次尝试且失败时需要处理cookie
                    if (cnt >= OCR_RETRY) {
                        cookie = ''; // 清空cookie
                    }
                }
            } catch (e) {
                console.log(`第${cnt}次验证流程异常: ${e.message}`);
                // 最后一次尝试且发生异常时需要处理cookie
                if (cnt >= OCR_RETRY) {
                    cookie = ''; // 清空cookie
                }
            }
        }

        // 所有尝试都失败时的处理
        if (!success && cnt >= OCR_RETRY) {
            console.log(`所有${OCR_RETRY}次尝试均失败`);
        }
    }),

    lazy: $js.toString(() => {
        try {
            const html = request(input);
            const title = pdfh(html, 'title&&Text');
            const player_aaaa = JSON.parse(/var player_aaaa=({[^;]+})/.exec(html)[1]);
            const parseUrl = `https://vip.cdnjson.xyz/ppy.php?url=${player_aaaa.url}&next=//${player_aaaa.link}&title=${title}`;
            const parseHtml = request(parseUrl);
            const newUrl = /"url":"([^"]*)",/i.exec(parseHtml)[1];
            const pbgjz = /"pbgjz":"([^"]*)",/i.exec(parseHtml)[1];
            const dmkey = /"dmkey":"([^"]*)",/i.exec(parseHtml)[1];
            const key = CryptoJS.SHA256(`${Math.floor(Date.now() / 3600000) * 3600}knvod`).toString(CryptoJS.enc.Hex);
            const res = JSON.parse(post('https://vip.cdnjson.xyz/post.php', {
                data: {
                    url: newUrl,
                    pbgjz,
                    dmkey,
                    key
                }
            }));
            console.log("post:" + JSON.stringify(res));
            if (res.knvod) {
                input = {
                    parse: 0,
                    url: res.knvod,
                    type: res.type
                }
            } else {
                input = {
                    parse: 1,
                    url: parseUrl,
                    parse_extra: `&init_script=${encodeURIComponent(base64Encode('document.querySelector(".art-state").click()'))}&custom_regex=tos&sniffer_exclude=20250102102756054`
                };
            }
        } catch {
            input = {
                parse: 1,
                url: input,
                parse_extra: `&init_script=${encodeURIComponent(base64Encode('document.querySelector(".art-state").click()'))}&custom_regex=tos&sniffer_exclude=20250102102756054`
            };
        }
    }),
}