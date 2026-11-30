// 发布页 https://www.nmdvd.com/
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
    title: '农民影视',
    host: 'https://www.nmdvd.cc',
    url: '/vodshowfyfilter.html',
    filterable:1,limit:6,searchable:1,play_parse: true,timeout: 5000,
    filter_url: '{{fl.area}}{{fl.by}}{{fl.class}}{{fl.类型}}/page/fypage{{fl.year}}.html',
    filter_def: {'/id/dianying':{类型:'/id/dianying'},'/id/juji':{类型:'/id/juji'},'/id/dongman':{类型:'/id/dongman'},'/id/zongyi':{类型:'/id/zongyi'},'/id/duanju':{类型:'/id/duanju'}},
    headers: {'User-Agent': 'MOBILE_UA'},
    class_name: '电影&连续剧&综艺&动漫&短剧',
    class_url: '/id/dianying&/id/juji&/id/zongyi&/id/dongman&/id/duanju',
    play_parse: true,
    lazy: $js.toString(() => {
        let html = JSON.parse(request(input).match(/r player_.*?=(.*?)</)[1]);
        let url = html.url;
        let videoUrl;
        let body= 'vid=' + url;
        let playerdata = JSON.parse(post(HOST + '/jx/api.php',{body:body}));
        if (playerdata.data.urlmode == "1") {
            videoUrl = deStr(playerdata.data.url);
        } else if (playerdata.data.urlmode == "2") {
            videoUrl = deStr2(playerdata.data.url);
        }
        log("videoUrl" + videoUrl);
        input = {parse: 0, jx: 0, url: videoUrl}
    }),
    推荐: '*',
    一级: 'ul.stui-vodlist li;a&&title;.lazyload&&data-original;span.pic-text&&Text;a&&href',
    二级: {
        "title": ".stui-content__detail&&h3&&Text",
        "img": ".lazyload&&data-original",
    //desc: '主要信息;年代;地区;演员;导演',
        "desc": ".stui-content__detail&&p:eq(0)&&Text;;;.stui-content__detail&&p:eq(3)&&Text;.stui-content__detail&&p:eq(1)&&Text",
        "content": ".detail&&span&&Text",
        "tabs": "ul.nav li",
        "lists": "ul.stui-content__playlist:eq(#id) li"
    },
    searchUrl: '/rss.xml?wd=**',
    搜索: $js.toString(() => {
        let html = post(input.split('?')[0], {
            body: input.split('?')[1]
        });
        let items = pdfa(html, 'rss&&item');
        // log(items);
        let d = [];
        items.forEach(it => {
            it = it.replace(/title|link|author|pubdate|description/g, 'p');
            let url = pdfh(it, 'p:eq(1)&&Text');
            let html = request(url);
            d.push({
                title: pdfh(html, '.stui-content__detail&&h3&&Text'),
                url: url,
                desc: pdfh(it, 'p:eq(3)&&Text'),
                content: pdfh(it, 'p:eq(2)&&Text'),
                pic_url: pdfh(html, '.lazyload&&data-original'),
            });
        });
        setResult(d);
    }),
    // searchUrl: '/vodsearch**/page/fypage.html',
    // 搜索: 'ul.stui-vodlist__media li;*;*;*;*;.detail&&p:eq(0)&&Text',
    filter: {"/id/dianying":[{"key":"class","name":"分类","value":[{"n":"全部","v":""},{"n":"Netflix","v":"/class/Netflix"},{"n":"爱情","v":"/class/爱情"},{"n":"言情","v":"/class/言情"},{"n":"都市","v":"/class/都市"},{"n":"家庭","v":"/class/家庭"},{"n":"战争","v":"/class/战争"},{"n":"喜剧","v":"/class/喜剧"},{"n":"古装","v":"/class/古装"},{"n":"武侠","v":"/class/武侠"},{"n":"偶像","v":"/class/偶像"},{"n":"历史","v":"/class/历史"},{"n":"悬疑","v":"/class/悬疑"},{"n":"科幻","v":"/class/科幻"},{"n":"冒险","v":"/class/冒险"},{"n":"惊悚","v":"/class/惊悚"},{"n":"犯罪","v":"/class/犯罪"},{"n":"运动","v":"/class/运动"},{"n":"恐怖","v":"/class/恐怖"},{"n":"剧情","v":"/class/剧情"},{"n":"奇幻","v":"/class/奇幻"},{"n":"纪录片","v":"/class/纪录片"},{"n":"灾难","v":"/class/灾难"},{"n":"动作","v":"/class/动作"}]},{"key":"area","name":"地区","value":[{"n":"全部","v":""},{"n":"中国大陆","v":"/area/中国大陆"},{"n":"美国","v":"/area/美国"},{"n":"韩国","v":"/area/韩国"},{"n":"日本","v":"/area/日本"},{"n":"泰国","v":"/area/泰国"},{"n":"中国香港","v":"/area/中国香港"},{"n":"中国台湾","v":"/area/中国台湾"},{"n":"新加坡","v":"/area/新加坡"},{"n":"马来西亚","v":"/area/马来西亚"},{"n":"印度","v":"/area/印度"},{"n":"英国","v":"/area/英国"},{"n":"法国","v":"/area/法国"},{"n":"德国","v":"/area/德国"},{"n":"加拿大","v":"/area/加拿大"},{"n":"西班牙","v":"/area/西班牙"},{"n":"俄罗斯","v":"/area/俄罗斯"},{"n":"其它","v":"/area/其它"}]},{"key":"year","name":"年份","value":[{"n":"全部","v":""},{"n":"2025","v":"/year/2025"},{"n":"2024","v":"/year/2024"},{"n":"2023","v":"/year/2023"},{"n":"2022","v":"/year/2022"},{"n":"2021","v":"/year/2021"},{"n":"2020","v":"/year/2020"},{"n":"2019","v":"/year/2019"},{"n":"2018","v":"/year/2018"},{"n":"2017","v":"/year/2017"},{"n":"2016","v":"/year/2016"},{"n":"2015","v":"/year/2015"},{"n":"2014","v":"/year/2014"},{"n":"2013","v":"/year/2013"},{"n":"2012","v":"/year/2012"},{"n":"2011","v":"/year/2011"},{"n":"2010","v":"/year/2010"},{"n":"2009","v":"/year/2009"},{"n":"2008","v":"/year/2008"},{"n":"2007","v":"/year/2007"},{"n":"2006","v":"/year/2006"},{"n":"2005","v":"/year/2005"},{"n":"2004","v":"/year/2004"},{"n":"2003","v":"/year/2003"},{"n":"2002","v":"/year/2002"},{"n":"2001","v":"/year/2001"},{"n":"2000","v":"/year/2000"}]},{"key":"by","name":"排序","value":[{"n":"最近更新","v":"/by/time"},{"n":"添加时间","v":"/by/id"},{"n":"人气指数","v":"/by/hits"}]}],
    "/id/juji":[{"key":"class","name":"分类","value":[{"n":"全部","v":""},{"n":"偶像","v":"/class/偶像"},{"n":"爱情","v":"/class/爱情"},{"n":"言情","v":"/class/言情"},{"n":"历史","v":"/class/历史"},{"n":"都市","v":"/class/都市"},{"n":"家庭","v":"/class/家庭"},{"n":"战争","v":"/class/战争"},{"n":"喜剧","v":"/class/喜剧"},{"n":"古装","v":"/class/古装"},{"n":"武侠","v":"/class/武侠"},{"n":"悬疑","v":"/class/悬疑"},{"n":"科幻","v":"/class/科幻"},{"n":"冒险","v":"/class/冒险"},{"n":"惊悚","v":"/class/惊悚"},{"n":"犯罪","v":"/class/犯罪"},{"n":"运动","v":"/class/运动"},{"n":"恐怖","v":"/class/恐怖"},{"n":"剧情","v":"/class/剧情"},{"n":"奇幻","v":"/class/奇幻"},{"n":"纪录片","v":"/class/纪录片"},{"n":"灾难","v":"/class/灾难"},{"n":"动作","v":"/class/动作"}]},{"key":"area","name":"地区","value":[{"n":"全部","v":""},{"n":"中国大陆","v":"/area/中国大陆"},{"n":"美国","v":"/area/美国"},{"n":"韩国","v":"/area/韩国"},{"n":"日本","v":"/area/日本"},{"n":"泰国","v":"/area/泰国"},{"n":"中国香港","v":"/area/中国香港"},{"n":"中国台湾","v":"/area/中国台湾"},{"n":"新加坡","v":"/area/新加坡"},{"n":"马来西亚","v":"/area/马来西亚"},{"n":"印度","v":"/area/印度"},{"n":"英国","v":"/area/英国"},{"n":"法国","v":"/area/法国"},{"n":"德国","v":"/area/德国"},{"n":"加拿大","v":"/area/加拿大"},{"n":"西班牙","v":"/area/西班牙"},{"n":"俄罗斯","v":"/area/俄罗斯"},{"n":"其它","v":"/area/其它"}]},{"key":"year","name":"年份","value":[{"n":"全部","v":""},{"n":"2025","v":"/year/2025"},{"n":"2024","v":"/year/2024"},{"n":"2023","v":"/year/2023"},{"n":"2022","v":"/year/2022"},{"n":"2021","v":"/year/2021"},{"n":"2020","v":"/year/2020"},{"n":"2019","v":"/year/2019"},{"n":"2018","v":"/year/2018"},{"n":"2017","v":"/year/2017"},{"n":"2016","v":"/year/2016"},{"n":"2015","v":"/year/2015"},{"n":"2014","v":"/year/2014"},{"n":"2013","v":"/year/2013"},{"n":"2012","v":"/year/2012"},{"n":"2011","v":"/year/2011"},{"n":"2010","v":"/year/2010"},{"n":"2009","v":"/year/2009"},{"n":"2008","v":"/year/2008"},{"n":"2007","v":"/year/2007"},{"n":"2006","v":"/year/2006"},{"n":"2005","v":"/year/2005"},{"n":"2004","v":"/year/2004"},{"n":"2003","v":"/year/2003"},{"n":"2002","v":"/year/2002"},{"n":"2001","v":"/year/2001"},{"n":"2000","v":"/year/2000"}]},{"key":"by","name":"排序","value":[{"n":"最近更新","v":"/by/time"},{"n":"添加时间","v":"/by/id"},{"n":"人气指数","v":"/by/hits"}]}],
    "/id/zongyi":[{"key":"class","name":"分类","value":[{"n":"全部","v":""},{"n":"Netflix","v":"/class/Netflix"},{"n":"真人秀","v":"/class/真人秀"},{"n":"音乐","v":"/class/音乐"},{"n":"喜剧","v":"/class/喜剧"},{"n":"脱口秀","v":"/class/脱口秀"},{"n":"文化","v":"/class/文化"},{"n":"美食","v":"/class/美食"},{"n":"纪录片","v":"/class/纪录片"}]},{"key":"area","name":"地区","value":[{"n":"全部","v":""},{"n":"中国大陆","v":"/area/中国大陆"},{"n":"美国","v":"/area/美国"},{"n":"韩国","v":"/area/韩国"},{"n":"日本","v":"/area/日本"},{"n":"泰国","v":"/area/泰国"},{"n":"中国香港","v":"/area/中国香港"},{"n":"中国台湾","v":"/area/中国台湾"},{"n":"新加坡","v":"/area/新加坡"},{"n":"马来西亚","v":"/area/马来西亚"},{"n":"印度","v":"/area/印度"},{"n":"英国","v":"/area/英国"},{"n":"法国","v":"/area/法国"},{"n":"德国","v":"/area/德国"},{"n":"加拿大","v":"/area/加拿大"},{"n":"西班牙","v":"/area/西班牙"},{"n":"俄罗斯","v":"/area/俄罗斯"},{"n":"其它","v":"/area/其它"}]},{"key":"year","name":"年份","value":[{"n":"全部","v":""},{"n":"2025","v":"/year/2025"},{"n":"2024","v":"/year/2024"},{"n":"2023","v":"/year/2023"},{"n":"2022","v":"/year/2022"},{"n":"2021","v":"/year/2021"},{"n":"2020","v":"/year/2020"},{"n":"2019","v":"/year/2019"},{"n":"2018","v":"/year/2018"},{"n":"2017","v":"/year/2017"},{"n":"2016","v":"/year/2016"},{"n":"2015","v":"/year/2015"},{"n":"2014","v":"/year/2014"},{"n":"2013","v":"/year/2013"},{"n":"2012","v":"/year/2012"},{"n":"2011","v":"/year/2011"},{"n":"2010","v":"/year/2010"},{"n":"2009","v":"/year/2009"},{"n":"2008","v":"/year/2008"},{"n":"2007","v":"/year/2007"},{"n":"2006","v":"/year/2006"},{"n":"2005","v":"/year/2005"},{"n":"2004","v":"/year/2004"},{"n":"2003","v":"/year/2003"},{"n":"2002","v":"/year/2002"},{"n":"2001","v":"/year/2001"},{"n":"2000","v":"/year/2000"}]},{"key":"by","name":"排序","value":[{"n":"最近更新","v":"/by/time"},{"n":"添加时间","v":"/by/id"},{"n":"人气指数","v":"/by/hits"}]}],
    "/id/dongman":[{"key":"class","name":"分类","value":[{"n":"全部","v":""},{"n":"Netflix","v":"/class/Netflix"},{"n":"奇幻","v":"/class/奇幻"},{"n":"动作","v":"/class/动作"},{"n":"科幻","v":"/class/科幻"},{"n":"喜剧","v":"/class/喜剧"},{"n":"冒险","v":"/class/冒险"},{"n":"后宫","v":"/class/后宫"},{"n":"爱情","v":"/class/爱情"},{"n":"悬疑","v":"/class/悬疑"},{"n":"机战","v":"/class/机战"},{"n":"战争","v":"/class/战争"},{"n":"其他","v":"/class/其他"}]},{"key":"area","name":"地区","value":[{"n":"全部","v":""},{"n":"中国大陆","v":"/area/中国大陆"},{"n":"美国","v":"/area/美国"},{"n":"日本","v":"/area/日本"},{"n":"其它","v":"/area/其它"}]},{"key":"year","name":"年份","value":[{"n":"全部","v":""},{"n":"2025","v":"/year/2025"},{"n":"2024","v":"/year/2024"},{"n":"2023","v":"/year/2023"},{"n":"2022","v":"/year/2022"},{"n":"2021","v":"/year/2021"},{"n":"2020","v":"/year/2020"},{"n":"2019","v":"/year/2019"},{"n":"2018","v":"/year/2018"},{"n":"2017","v":"/year/2017"},{"n":"2016","v":"/year/2016"},{"n":"2015","v":"/year/2015"},{"n":"2014","v":"/year/2014"},{"n":"2013","v":"/year/2013"},{"n":"2012","v":"/year/2012"},{"n":"2011","v":"/year/2011"},{"n":"2010","v":"/year/2010"},{"n":"2009","v":"/year/2009"},{"n":"2008","v":"/year/2008"},{"n":"2007","v":"/year/2007"},{"n":"2006","v":"/year/2006"},{"n":"2005","v":"/year/2005"},{"n":"2004","v":"/year/2004"},{"n":"2003","v":"/year/2003"},{"n":"2002","v":"/year/2002"},{"n":"2001","v":"/year/2001"},{"n":"2000","v":"/year/2000"}]},{"key":"by","name":"排序","value":[{"n":"最近更新","v":"/by/time"},{"n":"添加时间","v":"/by/id"},{"n":"人气指数","v":"/by/hits"}]}],
    "/id/duanju":[{"key":"by","name":"排序","value":[{"n":"最近更新","v":"/by/time"},{"n":"添加时间","v":"/by/id"},{"n":"人气指数","v":"/by/hits"}]}],
    },
}