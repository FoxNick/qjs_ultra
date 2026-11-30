function deStr(url) {
// v7解密
    function customStrDecode(str) {
        var key = md5("test");
        str = base64Decode(str);
        var keyLength = key.length;
        var decodedStr = "";
      
        for (var i = 0; i < str.length; i++) {
            var keyIndex = i % keyLength;
            decodedStr += String.fromCharCode(str.charCodeAt(i) ^ key.charCodeAt(keyIndex));
        }
        return base64Decode(decodedStr);
    }
      
    function deString(arr1, arr2, str) {
        var result = "";
        var charArray = str.split("");
        
        function indexOfVal(array, value) {
            for (var i = 0; i < array.length; i++) {
                if (value === array[i]) {
                   return true;
                }
            }
            return false;
        }
    
        for (var i = 0; i < charArray.length; i++) {
            var char = charArray[i];
            var isAlpha = /^[a-zA-Z]+$/.test(char);
         
            if (isAlpha && indexOfVal(arr2, char)) {
                result += arr2[arr1.indexOf(char)];
            } else {
                result += char;
            }
        }
        return result;
    }
 
    var url = customStrDecode(url);
    var urlParts = url.split("/");
    var newUrlPart = "";

    for (var i = 0; i < urlParts.length; i++) {
        var separator = (i + 1 == urlParts.length) ? "" : "/";
        if (i == 0 || i == 1) {
            continue;
        }
        newUrlPart += urlParts[i] + separator;
    }

    var decodedUrlPart = base64Decode(newUrlPart);
    var finalUrl = deString(JSON.parse(base64Decode(urlParts[1])), JSON.parse(base64Decode(urlParts[0])), decodedUrlPart);
    return finalUrl;
}

function deStr2(url) {
    // 自定义字符映射表
    const charMap = "PXhw7UT1B0a9kQDKZsjIASmOezxYG4CHo5Jyfg2b8FLpEvRr3WtVnlqMidu6cN";
    let decoded = atob(url); // Base64解码
    let result = "";

    // 按规则提取并映射字符
    for (let i = 1; i < decoded.length; i += 3) {
        const char = decoded[i];
        const index = charMap.indexOf(char);
        const decodedChar = index === -1 ? char : charMap[(index + 59) % 62];
        result += decodedChar;
    }

    return result;
}

globalThis.deStr = deStr;
globalThis.deStr2 = deStr2;


var rule = {
    类型: '影视',
    title: '剧巴巴',
    host: 'https://www.jubaba.cc',
    /*
    https://www.jubaba.vip
    hostJs: 'let html=request(HOST,{headers:{"User-Agent":MOBILE_UA}}); let src= jsp.pdfh(html,".content-top&&a:eq(0)&&href");HOST=src',
    */
    headers: {
        'User-Agent': 'MOBILE_UA'
    },
    编码: 'utf-8',
    timeout: 5000,
    homeUrl: '/',
    url: '/vodshow/fyclass-fyfilter.html',
    filter_url: '{{fl.area}}-{{fl.by}}-{{fl.class}}-{{fl.lang}}-{{fl.letter}}---fypage---{{fl.year}}',
    detailUrl: '',
    searchUrl: '/vodsearch/**----------fypage---.html',
    searchable: 1,
    quickSearch: 1,
    filterable: 1,
    class_name: '电影&剧集&综艺&动漫',
    class_url: '1&2&3&4',
    filter_def: {},
    play_parse: true,
    /*
    lazy: $js.toString(() => {
      let pclick = 'document.querySelector("#playleft iframe").contentWindow.document.querySelector("#start").click()';
      input = {
        parse: 1,
        url: input,
        js: pclick,
        click: pclick
      }
    }),
    */
    lazy: $js.toString(() => {
        let html = JSON.parse(request(input).match(/r player_.*?=(.*?)</)[1]);
        let url = html.url;
        let videoUrl;
        let body= 'vid=' + url;
        let playerdata = JSON.parse(post(HOST + '/bbplayer/api.php',{body:body}));
        if (playerdata.data.urlmode == "1") {
            videoUrl = deStr(playerdata.data.url);
        } else if (playerdata.data.urlmode == "2") {
            videoUrl = deStr2(playerdata.data.url);
        }
        log("videoUrl:" + videoUrl);
        input = {parse: 0, jx: 0, url: videoUrl}
    }),
    limit: 9,
    double: false,
    推荐: '*',
    一级: '.lazyload;.lazyload&&title;.lazyload&&data-original;.text-right&&Text;a&&href',
    二级: {
        title: 'h1&&span:eq(0)&&Text;.data--span:eq(0)&&Text',
        img: 'img.lazyload&&data-original',
        desc: '.v-thumb&&span&&Text;.data:eq(0)&&a:eq(-1)&&Text;.data:eq(0)&&a:eq(-2)&&Text;.data--span:eq(1)&&Text;.data--span:eq(2)&&Text',
        content: 'meta[name^=description]&&content',
        tabs: '.nav-tabs&&a',
        tab_text: 'body&&Text',
        lists: '.ewave-content__playlist:eq(#id)&&a',
        list_text: 'body&&Text',
        list_url: 'a&&href',
    },
    预处理: $js.toString(() => {
        let xrequest = request;
        rule.headers["Cookie"] = getItem(rule.host + "ck", "");
        log(rule.headers);
        if (typeof btoa == "undefined") {
            btoa = window0.btoa;
        }
        if (typeof atob == "undefined") {
            atob = window0.atob;
        }
        (function() {
            request = function(u, obj) {
                let result = xrequest(u, obj);
                let window = {
                    location: {
                        href: u
                    }
                }
                //log(result)
                if (result.includes("人机验证") && !result.startsWith("var rule = {")) {
                    log("进入验证");
                    //log(result)
                    let s = jsp.pdfh(result, "script&&Html")
                        .replace(/request\.post.*[\s\S]+/g, "")
                        .replace(/request/g, "rrequest")

                    s = "(function(){" + s + "return { url, data }})()";
                    //log("s");
                    //log(s);
                    let {
                        url,
                        data
                    } = eval(s);
                    log(data)
                    //request=xrequest;
                    try {
                        let r = JSON.parse(post(getHome(u) + url, {
                            body: data,
                            withHeaders: true
                        }))
                        //log(r)
                        let json = JSON.parse(r.body);
                        if (json.msg == "ok") {
                            let cookie = r["set-cookie"];
                            request = xrequest;
                            setItem(rule.host + "ck", cookie);
                            rule.headers["Cookie"] = cookie;
                            result = xrequest(u, obj);
                        }
                    } catch {}
                }
                return result;
            }
        })()
    }),
    搜索: '*',
    filter: 'H4sIAAAAAAAAA+2ZW08bRxTH3/kYfqbSLqRJmrfc7/d7ojy4kdVGpakEtFIUIQHGxJAEAyI41CaEhlsoBgMpBVPDl/Hs2t8iY885/zNuy8pqaaU2+7a//9mZnXNmZ+ev2adNETdy5H7T08g3sSeRI5GHbdGOjkhz5HH025hGNTDvxROaf4i2fa+F+08jj6tyYqESX6jKGiJdzaSOZ/X9pBJwzE+uUkcCHPN6hr3ucYoRoM/BhVIxy30aQJ/zI2prm/s0gHYYuACel3xdKgzw8wxwrJybUy8WKUaA5w2u+EWOEVjj9Me2ZZxVQGz2mYyTAGPJzZV23vJYDKBd/2hl4j23M4B2bxb1yLmdAcR6l/zxEY4ZQCw+6PX+yDEDyG87pRKbnJ8BjlUmR73XsxQjQJ/jz8oDBe7TAHLYWfbHflHFVU4DjDtSM+V3mCkDiA31q9QaxwxgpnaHdZ15pgxI5bLe5AgqVwPE+nb9nzkTAlSgOOJvZ+sGXCd1PehqxlKJtsei1krJ5tWLQqMrZWa+MtHPYzCASs9NeJsrXGkDUqu8t7WDWtUAY98ZUpkij9oAZmj9lcQIUMfnqxIjQLv0rJdd4nYGMM6p99KOQGb9V4kRyFjy9ljyde1e5lVhjtsZQLu+lK6USvKCEEYms7t+KucPTHAyYFmlb73nu7oZFioz7khslLb5W0RQN+tt0cdfyayXV3Llhe5GZz1T1Pdz3wasWZAYAWZ2bUZiBJiFdFG9TEtY2JonK2zAml+JEVjvjBUzYM2vlYkBq4JqOS4VrEJdBZ/Eou1SQS+9UUl/aLCCLU7L56TVLi39gOgHbL1V9FZbbxG9xdZd0V1bd0R3LN39Arq+tPTDoh+29UOiH7L1g6IftHXJ17XzdSVf187XlXxdO19X8nXtfF3J17XzdSVffVm/AmKdnTFrBlUu7a28bHAGj5JwFMoxUo5BOU7KcSgnSDkB5SQpJ6GcIuUUlNOknIZyhpQzUM6SchbKOVLOQTlPynkoF0i5AOUiKRehXCLlEpTLpFyGcoWUK1CuknIVyjVSrkG5Tsp1KDdIuQHlJik3odwi5RaU26TchnKHlDtQ7pJyF8o9Uu5BcT7jRVC9qntXvnxirfShUVVI/eE9kQ+Ahs5H+lbut1QoePkxinz9qLNDvpYrfSrJ+2fHw+/aY9XHNj1oboq07JubDfAlQQ7SmCPVs6HiqTq/RFIjblktb6gCvq8GGnShe7rlIBca5JaDPFiQYyxtTYsHIxAXmvAm2OMQ4Hmv+sXZElj+TGpG0PDO/Xf8Wn9C3w8/WYNGfNBf9XJBvivY5+3trQJ93nheWyE1OQ0Tzxz6ot/7otDf/A/9DXRH8nXsfB3J17HzdSRfx87XkXwdO19H8nXsfB3JV1+Gfiv0W/8Rv9W6X36r0j3gz3fz99iA7Rf6piy/oAFjW94t55O8QxhAu9GcN8hnPQTyjU94m+xdCGRvWC9tDWNvqIG1/1be8VgIECssquU3HDOA52XWrFMyA2g3NuV9wEmmAbTb3PSSqVJhVE676iTU4cNP2oFxHQygj9Xecs8Lbm3g3/BG2u9oZ4NR18DaY/WuK3tsFRBbmteV5ZiB0G2EbiN0G6HbCN3GJ+w2DuyX2whyFEH/Ff14rjzNLoUAfQ4t+MM8bgLEht/4S/gnZ0B20L3/85WHJ8tDfNJEgD7fTqsM9g0D6DPgJMjLFqx/hwbwvIC/akGnXiqvy8TzTGDHZtetmAbUc2an9Bv/jyRAu6EplcxwOwPy9qypHDs0AvSZGfQm2GkRSF1W1W4adamBtdf+cydImWKpgNM+A9b+v+dpT6CD+jOX1GguoYMKHVTooEIHFQkd1KfjoJq6mj4CTXxeuPElAAA='
}