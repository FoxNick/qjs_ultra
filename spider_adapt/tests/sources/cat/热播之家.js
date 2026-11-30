/**
    {
        "key": "热播ᶜᵃᵗ",
        "name": "T3丨热播ᶜᵃᵗ",
        "type": 3,
        "api": "./cat/热播ᶜᵃᵗ.js",
        "ext": "https://www.rebozj.art"
    },
*/

import { Crypto, load, _ } from 'assets://js/lib/cat.js';

let HOST = 'https://www.rebozj.art';
let siteKey = "", siteType = "", sourceKey = "", ext = "";

let headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
    'Referer': `${HOST}/`
};

async function request(reqUrl, postData, agentSp, get) {
    let res = await req(reqUrl, {
        method: get ? 'get' : 'post',
        headers: headers,
        data: postData || {},
        postType: get ? '' : 'form',
    });
    return res.content;
}

async function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
    ext = cfg.ext;
    // 如果存在 ext 且是 http 开头的链接，则将其作为新的 HOST 域名
    if (ext && ext.indexOf('http') === 0) {
        HOST = ext;
    }
}

async function home(filter) {
    let classes = [
        { type_id: '1', type_name: '电影' },
        { type_id: '2', type_name: '电视剧' },
        { type_id: '3', type_name: '纪录片' },
        { type_id: '4', type_name: '动漫' },
        { type_id: '5', type_name: '综艺' }
    ];
    let filterObj = genFilterObj();
    return JSON.stringify({
        class: classes,
        filters: filterObj
    });
}

async function homeVod() {
    let url = HOST;
    let videos = await getVideos(url, 'ul.stui-vodlist > li > div.stui-vodlist__box > a');
    return JSON.stringify({
        list: videos,
    });
}

async function category(tid, pg, filter, extend) {
    if (pg <= 0 || typeof pg === 'undefined') pg = 1;
    let area = extend.area || '';
    let clazz = extend.class || '';
    let year = extend.year || '';
    
    let url = `${HOST}/show/${tid}-${encodeURIComponent(area)}--${encodeURIComponent(clazz)}-----${pg}---${year}.html`;
    let videos = await getVideos(url, 'ul.stui-vodlist > li > div.stui-vodlist__box > a');
    
    return JSON.stringify({
        list: videos,
    });
}

async function detail(id) {
    try {
        const url = id.startsWith('http') ? id : HOST + id;
        const html = await request(url, null, null, true);
        const $ = load(html);
        let detailBox = $('div.stui-content__detail');
        
        let vod_name = detailBox.find('h1.title').text().trim();
        let vod_pic = $('div.stui-content__thumb a.pic img').attr('data-original') || '';
        if (vod_pic && vod_pic.startsWith('/')) {
            vod_pic = HOST + vod_pic;
        }
        
        let vod_remarks = detailBox.find('p.data').eq(0).text().trim();
        
        let vod_class = '', vod_area = '', vod_year = '';
        let infoText = detailBox.find('p.data.hidden-xs').text();
        let classMatch = infoText.match(/类型：(.*?)\//);
        let areaMatch = infoText.match(/地区：(.*?)\//);
        let yearMatch = infoText.match(/年份：(\d+)/);
        
        if (classMatch) vod_class = classMatch[1].trim();
        if (areaMatch) vod_area = areaMatch[1].trim();
        if (yearMatch) vod_year = yearMatch[1].trim();
        
        let vod_director = '';
        let vod_actor = '';
        detailBox.find('p.data').each((i, e) => {
            let text = $(e).text();
            if (text.includes('导演：')) {
                vod_director = $(e).find('a').map((i2, a) => $(a).text().trim()).get().join(' ');
            } else if (text.includes('主演：')) {
                vod_actor = $(e).find('a').map((i2, a) => $(a).text().trim()).get().join(' ');
            }
        });
        
        let vod_content = detailBox.find('span.detail-content').text().trim() || detailBox.find('span.detail-sketch').text().trim();
        
        let playFrom = [];
        $('ul.nav-tabs li a').each((i, a) => {
            let name = $(a).text().trim();
            playFrom.push(name);
        });
        
        let playUrls = [];
        let vod_episode = {};
        let tabPane = $('div.tab-pane');
        
        if (tabPane.length > 0) {
            tabPane.each((i, pane) => {
                let fromName = playFrom[i];
                if (!fromName) return;
                let urls = [];
                let epList = [];
                $(pane).find('ul.stui-content__playlist > li > a').each((j, a) => {
                    let name = $(a).text().trim();
                    let href = $(a).attr('href');
                    urls.push(name + '$' + href);
                    epList.push({ text: name, link: href });
                });
                playUrls.push(urls.join('#'));
                vod_episode[fromName] = epList;
            });
        }
        
        return JSON.stringify({
            list: [{
                vod_id: id,
                vod_name: vod_name,
                vod_pic: vod_pic,
                vod_remarks: vod_remarks,
                vod_year: vod_year,
                vod_area: vod_area,
                vod_class: vod_class,
                vod_actor: vod_actor,
                vod_director: vod_director,
                vod_content: vod_content,
                vod_play_from: playFrom.join('$$$'),
                vod_play_url: playUrls.join('$$$'),
                vod_episode: vod_episode
            }]
        });
    } catch (e) {}
    
    return JSON.stringify({
        list: []
    });
}

async function search(wd, quick, pg) {
    let url = `${HOST}/search/-------------.html?wd=${encodeURIComponent(wd)}`;
    const html = await request(url, null, null, true);
    const $ = load(html);
    const cards = $('ul.stui-vodlist > li > div.stui-vodlist__box > a');
    let videos = _.map(cards, (n) => {
        let id = $(n).attr('href');
        let name = $(n).attr('title');
        let pic = $(n).attr('data-original');
        if (pic && pic.startsWith('/')) pic = HOST + pic;
        let remark = $(n).find('span.pic-text').text().trim() || $(n).find('span.pic-tag').text().trim();
        return {
            vod_id: id,
            vod_name: name,
            vod_pic: pic,
            vod_remarks: remark,
        };
    });
    return JSON.stringify({
        list: videos,
    });
}

function decryptSmartPlay(encryptedUrl, t) {
    const salt = "RY7e48naFXPsLJC";
    const md5Hash = Crypto.MD5(t + salt).toString();
    const keyStr = md5Hash.substring(16);
    const ivStr = md5Hash.substring(0, 16);
    const key = Crypto.enc.Utf8.parse(keyStr);
    const iv = Crypto.enc.Utf8.parse(ivStr);
    const decryptedWord = Crypto.AES.decrypt(encryptedUrl, key, {
        iv: iv,
        mode: Crypto.mode.CBC,
        padding: Crypto.pad.Pkcs7
    });
    return decryptedWord.toString(Crypto.enc.Utf8);
}

async function play(flag, id, flags) {
    try {
        let url = id.startsWith('http') ? id : HOST + id;
        const html = await request(url, null, null, true);
        
        let playerMatch = html.match(/var player_aaaa=({.+?})</) || html.match(/var player_aaaa=({.+?});/);
        if (playerMatch) {
            let playerObj = JSON.parse(playerMatch[1]);
            let playUrl = playerObj.url;
            
            if (playerObj.encrypt === 3) {
                let jxUrl = `${HOST}/static/player/artplayer/?url=${encodeURIComponent(playUrl)}&next=`;
                let playerHtml = await request(jxUrl, null, null, true);
                
                const extractParam = (text, name) => {
                    const regex = new RegExp(`const\\s+${name}\\s*=\\s*["']([^"']+)["']`);
                    const match = text.match(regex);
                    return match ? match[1] : '';
                };
                
                let t = extractParam(playerHtml, 'timestamp');
                let vkey = extractParam(playerHtml, 'playPageUrl');
                let code = extractParam(playerHtml, 'secretKeySeed');
                
                if (t && vkey && code) {
                    let signature = Crypto.MD5(t).toString();
                    let payload = {
                        vkey: vkey,
                        code: code,
                        t: parseInt(t) || t,
                        signature: signature
                    };
                    
                    let apiRes = await req('https://hd.ticktockwow.com/smartplay-cache/api/webvideo_ty.php', {
                        method: 'post',
                        headers: {
                            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
                            'Content-Type': 'application/json',
                            'Origin': HOST,
                            'Referer': HOST + '/'
                        },
                        data: payload,
                        postType: 'json'
                    });
                    
                    let apiJson = typeof apiRes.content === 'string' ? JSON.parse(apiRes.content) : apiRes.content;
                    if (apiJson && apiJson.url) {
                        let finalUrl = decryptSmartPlay(apiJson.url, t);
                        if (finalUrl) {
                            return JSON.stringify({
                                parse: 0,
                                url: finalUrl,
                                header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36' }
                            });
                        }
                    }
                }
            } else if (playerObj.encrypt === 1 || playerObj.encrypt === 2) {
                playUrl = base64Decode(playUrl);
                return JSON.stringify({
                    parse: 0,
                    url: playUrl,
                    header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36' }
                });
            }
            
            if (playUrl && (playUrl.startsWith('http') || playUrl.includes('.m3u8') || playUrl.includes('.mp4'))) {
                return JSON.stringify({
                    parse: 0,
                    url: (flag.includes('网盘') ? 'push://' : '') + playUrl,
                    header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36' }
                });
            }
        }
    } catch (e) {
        console.log("Play error:", e);
    }
    
    return JSON.stringify({
        parse: 1,
        url: HOST + id,
        header: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36' }
    });
}

async function getVideos(url, selector) {
    const html = await request(url, null, null, true);
    const $ = load(html);
    const cards = $(selector);
    let videos = _.map(cards, (n) => {
        let id = $(n).attr('href');
        let name = $(n).attr('title');
        let pic = $(n).attr('data-original');
        if (pic && pic.startsWith('/')) pic = HOST + pic;
        let remark = $(n).find('span.pic-text').text().trim() || $(n).find('span.pic-tag').text().trim();
        return {
            vod_id: id,
            vod_name: name,
            vod_pic: pic,
            vod_remarks: remark,
        };
    });
    return videos;
}

function genFilterObj() {
    const years = [
        {n:"全部",v:""},{n:"2026",v:"2026"},{n:"2025",v:"2025"},{n:"2024",v:"2024"},{n:"2023",v:"2023"},
        {n:"2022",v:"2022"},{n:"2021",v:"2021"},{n:"2020",v:"2020"},{n:"2019",v:"2019"},{n:"2018",v:"2018"},
        {n:"2017",v:"2017"},{n:"2016",v:"2016"},{n:"2015",v:"2015"},{n:"2014",v:"2014"},{n:"2013",v:"2013"},
        {n:"2012",v:"2012"},{n:"2011",v:"2011"}
    ];
    
    return {
        "1": [
            { key: "class", name: "剧情", value: [{n:"全部",v:""},{n:"爱情",v:"爱情"},{n:"奇幻",v:"奇幻"},{n:"喜剧",v:"喜剧"},{n:"动作",v:"动作"},{n:"科幻",v:"科幻"},{n:"武侠",v:"武侠"},{n:"冒险",v:"冒险"},{n:"惊悚",v:"惊悚"},{n:"恐怖",v:"恐怖"},{n:"犯罪",v:"犯罪"},{n:"动画",v:"动画"},{n:"剧情",v:"剧情"},{n:"悬疑",v:"悬疑"},{n:"战争",v:"战争"},{n:"家庭",v:"家庭"},{n:"运动",v:"运动"},{n:"灾难",v:"灾难"},{n:"传记",v:"传记"},{n:"历史",v:"历史"},{n:"短片",v:"短片"},{n:"西部",v:"西部"},{n:"纪录片",v:"纪录片"},{n:"歌舞",v:"歌舞"},{n:"古装",v:"古装"},{n:"音乐",v:"音乐"},{n:"剧情片",v:"剧情片"},{n:"儿童",v:"儿童"},{n:"真人秀",v:"真人秀"}] },
            { key: "area", name: "地区", value: [{n:"全部",v:""},{n:"大陆",v:"大陆"},{n:"香港",v:"香港"},{n:"台湾",v:"台湾"},{n:"日本",v:"日本"},{n:"美国",v:"美国"},{n:"英国",v:"英国"},{n:"韩国",v:"韩国"},{n:"西班牙",v:"西班牙"},{n:"泰国",v:"泰国"},{n:"法国",v:"法国"},{n:"丹麦",v:"丹麦"},{n:"智利",v:"智利"},{n:"土耳其",v:"土耳其"},{n:"德国",v:"德国"},{n:"瑞典",v:"瑞典"},{n:"印度",v:"印度"},{n:"新西兰",v:"新西兰"},{n:"爱尔兰",v:"爱尔兰"},{n:"比利时",v:"比利时"},{n:"希腊",v:"希腊"},{n:"澳大利亚",v:"澳大利亚"},{n:"芬兰",v:"芬兰"},{n:"巴西",v:"巴西"},{n:"俄罗斯",v:"俄罗斯"},{n:"加拿大",v:"加拿大"},{n:"意大利",v:"意大利"},{n:"其它",v:"其它"}] },
            { key: "year", name: "年份", value: years }
        ],
        "2": [
            { key: "class", name: "剧情", value: [{n:"全部",v:""},{n:"喜剧",v:"喜剧"},{n:"科幻",v:"科幻"},{n:"悬疑",v:"悬疑"},{n:"欧美",v:"欧美"},{n:"剧情",v:"剧情"},{n:"奇幻",v:"奇幻"},{n:"古装",v:"古装"},{n:"动作",v:"动作"},{n:"犯罪",v:"犯罪"},{n:"冒险",v:"冒险"},{n:"惊悚",v:"惊悚"},{n:"恐怖",v:"恐怖"},{n:"历史",v:"历史"},{n:"爱情",v:"爱情"},{n:"音乐",v:"音乐"},{n:"家庭",v:"家庭"},{n:"国产",v:"国产"},{n:"运动",v:"运动"},{n:"动画",v:"动画"},{n:"西部",v:"西部"},{n:"战争",v:"战争"},{n:"传记",v:"传记"},{n:"灾难",v:"灾难"},{n:"纪录片",v:"纪录片"},{n:"短片",v:"短片"},{n:"海外",v:"海外"},{n:"真人秀",v:"真人秀"}] },
            { key: "area", name: "地区", value: [{n:"全部",v:""},{n:"美国",v:"美国"},{n:"韩国",v:"韩国"},{n:"英国",v:"英国"},{n:"日本",v:"日本"},{n:"大陆",v:"大陆"},{n:"台湾",v:"台湾"},{n:"德国",v:"德国"},{n:"哥伦比亚",v:"哥伦比亚"},{n:"意大利",v:"意大利"},{n:"西班牙",v:"西班牙"},{n:"丹麦",v:"丹麦"},{n:"挪威",v:"挪威"},{n:"法国",v:"法国"},{n:"香港",v:"香港"},{n:"泰国",v:"泰国"},{n:"其它",v:"其它"}] },
            { key: "year", name: "年份", value: years }
        ],
        "3": [
            { key: "class", name: "剧情", value: [{n:"全部",v:""},{n:"科幻",v:"科幻"},{n:"纪录片",v:"纪录片"},{n:"欧美",v:"欧美"},{n:"犯罪",v:"犯罪"},{n:"记录",v:"记录"},{n:"喜剧",v:"喜剧"},{n:"真人秀",v:"真人秀"},{n:"音乐",v:"音乐"},{n:"歌舞",v:"歌舞"},{n:"动画",v:"动画"},{n:"历史",v:"历史"},{n:"传记",v:"传记"},{n:"悬疑",v:"悬疑"},{n:"运动",v:"运动"},{n:"短片",v:"短片"},{n:"剧情",v:"剧情"},{n:"家庭",v:"家庭"},{n:"冒险",v:"冒险"},{n:"灾难",v:"灾难"}] },
            { key: "area", name: "地区", value: [{n:"全部",v:""},{n:"大陆",v:"大陆"},{n:"英国",v:"英国"},{n:"日本",v:"日本"},{n:"韩国",v:"韩国"},{n:"美国",v:"美国"},{n:"其它",v:"其它"}] },
            { key: "year", name: "年份", value: years }
        ],
        "4": [
            { key: "class", name: "剧情", value: [{n:"全部",v:""},{n:"动画",v:"动画"},{n:"日韩动漫",v:"日韩动漫"},{n:"喜剧",v:"喜剧"},{n:"剧情",v:"剧情"},{n:"科幻",v:"科幻"},{n:"家庭",v:"家庭"},{n:"奇幻",v:"奇幻"},{n:"冒险",v:"冒险"},{n:"欧美动漫",v:"欧美动漫"},{n:"动作",v:"动作"},{n:"悬疑",v:"悬疑"},{n:"犯罪",v:"犯罪"},{n:"爱情",v:"爱情"},{n:"惊悚",v:"惊悚"},{n:"灾难",v:"灾难"},{n:"音乐",v:"音乐"},{n:"恐怖",v:"恐怖"},{n:"战争",v:"战争"},{n:"运动",v:"运动"},{n:"歌舞",v:"歌舞"},{n:"古装",v:"古装"},{n:"历史",v:"历史"},{n:"短片",v:"短片"},{n:"国产动漫",v:"国产动漫"},{n:"战斗",v:"战斗"}] },
            { key: "area", name: "地区", value: [{n:"全部",v:""},{n:"大陆",v:"大陆"},{n:"日本",v:"日本"},{n:"美国",v:"美国"},{n:"韩国",v:"韩国"},{n:"西班牙",v:"西班牙"},{n:"其它",v:"其它"}] },
            { key: "year", name: "年份", value: years }
        ],
        "5": [
            { key: "class", name: "剧情", value: [{n:"全部",v:""},{n:"大陆综艺",v:"大陆综艺"},{n:"欧美综艺",v:"欧美综艺"},{n:"港台综艺",v:"港台综艺"},{n:"日韩综艺",v:"日韩综艺"},{n:"真人秀",v:"真人秀"},{n:"脱口秀",v:"脱口秀"},{n:"音乐",v:"音乐"},{n:"歌舞",v:"歌舞"},{n:"综艺",v:"综艺"},{n:"相声",v:"相声"},{n:"历史",v:"历史"},{n:"爱情",v:"爱情"},{n:"冒险",v:"冒险"},{n:"喜剧",v:"喜剧"},{n:"运动",v:"运动"},{n:"晚会",v:"晚会"},{n:"家庭",v:"家庭"}] },
            { key: "year", name: "年份", value: years }
        ]
    };
}

function base64Encode(text) {
    return Crypto.enc.Base64.stringify(Crypto.enc.Utf8.parse(text));
}

function base64Decode(text) {
    return Crypto.enc.Utf8.stringify(Crypto.enc.Base64.parse(text));
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        detail: detail,
        play: play,
        search: search,
    };
}