// 本资源来源于互联网公开渠道，仅可用于个人学习爬虫技术。
// 严禁将其用于任何商业用途，下载后请于 24 小时内删除，搜索结果均来自源站，本人不承担任何责任。

import Crypto from './lib/crypto-d2.min.js'
let siteUrl = 'https://fdzys.net',cat,
    qlHost = 'https://svip.qlplayer.cyou',
    headers = {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
        'Referer': siteUrl + '/'
    };

async function init(cfg) {
    cat = typeof js2Proxy === 'function' && typeof desX === 'function' && typeof getProxy !== 'function';
    try { if (cfg.host) siteUrl = cfg.host; } catch (e) {}
}

async function home(filter) {
    let data = {"class":[{"type_id":"movie","type_name":"电影"},{"type_id":"tv","type_name":"电视剧"},{"type_id":"dongman","type_name":"动漫片"},{"type_id":"zongyi","type_name":"综艺片"},{"type_id":"tiyu","type_name":"体育"},{"type_id":"duanju","type_name":"短剧"}],"filters":{"tiyu":[{"key":"class","name":"类型","init":"all","value":[{"n":"全部","v":"all"},{"n":"足球","v":"zuqiu"},{"n":"篮球","v":"lanqiu"},{"n":"网球","v":"wangqiu"},{"n":"斯诺克","v":"taiqiu"}]},{"key":"by","name":"排序","init":"hot","value":[{"n":"热门","v":"hot"},{"n":"最新","v":"latest"},{"n":"高分","v":"score"}]}],"zongyi":[{"key":"class","name":"类型","init":"all","value":[{"n":"全部","v":"all"},{"n":"大陆","v":"dalu"},{"n":"港台","v":"goutong"},{"n":"日韩","v":"rihan"},{"n":"欧美","v":"oumei"}]},{"key":"area","name":"地区","init":"all","value":[{"n":"全部","v":"all"},{"n":"国产","v":"guochan"},{"n":"日本","v":"riben"},{"n":"欧美","v":"oumei"},{"n":"其他","v":"qita"}]},{"key":"lang","name":"语言","init":"all","value":[{"n":"全部","v":"all"},{"n":"国语","v":"guoyu"},{"n":"英语","v":"yingyu"},{"n":"粤语","v":"yueyu"},{"n":"闽南语","v":"minnanyu"},{"n":"韩语","v":"hanyu"},{"n":"日语","v":"riyu"},{"n":"其它","v":"qitayu"}]},{"key":"year","name":"年份","init":"all","value":[{"n":"全部","v":"all"},{"n":"2026","v":"2026"},{"n":"2025","v":"2025"},{"n":"2024","v":"2024"},{"n":"2023","v":"2023"},{"n":"2022","v":"2022"},{"n":"2021","v":"2021"},{"n":"2020","v":"2020"},{"n":"2019","v":"2019"},{"n":"2018","v":"2018"},{"n":"2016","v":"2016"},{"n":"2015","v":"2015"},{"n":"2014","v":"2014"},{"n":"2013","v":"2013"}]},{"key":"by","name":"排序","init":"hot","value":[{"n":"热门","v":"hot"},{"n":"最新","v":"latest"},{"n":"高分","v":"score"}]}],"movie":[{"key":"class","name":"类型","init":"all","value":[{"n":"全部","v":"all"},{"n":"动作","v":"dongzuo"},{"n":"喜剧","v":"xiju"},{"n":"爱情","v":"aiqing"},{"n":"科幻","v":"kehuan"},{"n":"恐怖片","v":"kongbupian"},{"n":"剧情","v":"juqing"},{"n":"战争","v":"zhanzheng"}]},{"key":"area","name":"地区","init":"all","value":[{"n":"全部","v":"all"},{"n":"大陆","v":"dalu"},{"n":"香港","v":"xianggang"},{"n":"台湾","v":"taiwan"},{"n":"美国","v":"meiguo"},{"n":"法国","v":"faguo"},{"n":"英国","v":"yingguo"},{"n":"日本","v":"riben"},{"n":"韩国","v":"hanguo"},{"n":"德国","v":"deguo"},{"n":"泰国","v":"taiguo"},{"n":"印度","v":"yindu"},{"n":"意大利","v":"yidali"},{"n":"西班牙","v":"xibanya"},{"n":"加拿大","v":"jianada"},{"n":"其他","v":"qita"}]},{"key":"lang","name":"语言","init":"all","value":[{"n":"全部","v":"all"},{"n":"国语","v":"guoyu"},{"n":"英语","v":"yingyu"},{"n":"粤语","v":"yueyu"},{"n":"闽南语","v":"minnanyu"},{"n":"韩语","v":"hanyu"},{"n":"日语","v":"riyu"},{"n":"法语","v":"fayu"},{"n":"德语","v":"deyu"},{"n":"其它","v":"qitayu"}]},{"key":"year","name":"年份","init":"all","value":[{"n":"全部","v":"all"},{"n":"2026","v":"2026"},{"n":"2025","v":"2025"},{"n":"2024","v":"2024"},{"n":"2023","v":"2023"},{"n":"2022","v":"2022"},{"n":"2021","v":"2021"},{"n":"2020","v":"2020"},{"n":"2019","v":"2019"},{"n":"2018","v":"2018"}]},{"key":"by","name":"排序","init":"hot","value":[{"n":"热门","v":"hot"},{"n":"最新","v":"latest"},{"n":"高分","v":"score"}]}],"tv":[{"key":"class","name":"类型","init":"all","value":[{"n":"全部","v":"all"},{"n":"国产剧","v":"guochan"},{"n":"欧美剧","v":"oumei"},{"n":"日本剧","v":"riben"},{"n":"韩国剧","v":"hanguo"}]},{"key":"area","name":"地区","init":"all","value":[{"n":"全部","v":"all"},{"n":"内地","v":"dalu"},{"n":"韩国","v":"hanguo"},{"n":"香港","v":"xianggang"},{"n":"台湾","v":"taiwan"},{"n":"日本","v":"riben"},{"n":"美国","v":"meiguo"},{"n":"泰国","v":"taiguo"},{"n":"英国","v":"yingguo"},{"n":"新加坡","v":"xinjiapo"},{"n":"其他","v":"qita"}]},{"key":"lang","name":"语言","init":"all","value":[{"n":"全部","v":"all"},{"n":"国语","v":"guoyu"},{"n":"英语","v":"yingyu"},{"n":"粤语","v":"yueyu"},{"n":"闽南语","v":"minnanyu"},{"n":"韩语","v":"hanyu"},{"n":"日语","v":"riyu"},{"n":"其它","v":"qitayu"}]},{"key":"year","name":"年份","init":"all","value":[{"n":"全部","v":"all"},{"n":"2026","v":"2026"},{"n":"2025","v":"2025"},{"n":"2024","v":"2024"},{"n":"2023","v":"2023"},{"n":"2022","v":"2022"},{"n":"2021","v":"2021"},{"n":"2020","v":"2020"},{"n":"2019","v":"2019"},{"n":"2018","v":"2018"},{"n":"2017","v":"2017"},{"n":"2016","v":"2016"},{"n":"2015","v":"2015"}]},{"key":"by","name":"排序","init":"hot","value":[{"n":"热门","v":"hot"},{"n":"最新","v":"latest"},{"n":"高分","v":"score"}]}],"dongman":[{"key":"class","name":"类型","init":"all","value":[{"n":"全部","v":"all"},{"n":"国漫","v":"guochan"},{"n":"日韩","v":"rihan"},{"n":"欧美","v":"oumei"},{"n":"港台","v":"gangtai"},{"n":"海外","v":"haiwai"}]},{"key":"area","name":"地区","init":"all","value":[{"n":"全部","v":"all"},{"n":"内地","v":"dalu"},{"n":"港台","v":"gangtai"},{"n":"日韩","v":"rihan"},{"n":"欧美","v":"oumei"}]},{"key":"lang","name":"语言","init":"all","value":[{"n":"全部","v":"all"},{"n":"国语","v":"guoyu"},{"n":"英语","v":"yingyu"},{"n":"粤语","v":"yueyu"},{"n":"闽南语","v":"minnanyu"},{"n":"韩语","v":"hanyu"},{"n":"日语","v":"riyu"},{"n":"其它","v":"qitayu"}]},{"key":"year","name":"年份","init":"all","value":[{"n":"全部","v":"all"},{"n":"2026","v":"2026"},{"n":"2025","v":"2025"},{"n":"2024","v":"2024"},{"n":"2023","v":"2023"},{"n":"2022","v":"2022"},{"n":"2021","v":"2021"},{"n":"2020","v":"2020"},{"n":"2019","v":"2019"},{"n":"2018","v":"2018"},{"n":"2017","v":"2017"},{"n":"2016","v":"2016"},{"n":"2015","v":"2015"}]},{"key":"by","name":"排序","init":"hot","value":[{"n":"热门","v":"hot"},{"n":"最新","v":"latest"},{"n":"高分","v":"score"}]}]}};
    if (cat) { data.class.unshift({ type_id: 'home', type_name: '首页' }); }
    if(!filter){data.filters = {};}
    return JSON.stringify(data);
}

async function homeVod() {
    try {
        let $ = await requestLoad(siteUrl);
        let videos = getVideos($);
        return JSON.stringify({ list: videos, page: 1, pagecount: 1 });
    } catch (e) {
        return JSON.stringify({ list: [] });
    }
}

async function category(tid, pg, filter, extend) {
    if (tid === 'home') { return  await homeVod(); }
    try {
        let linkParam = 'all';
        let byVal = 'hot'; // 默认排序为热门

        // 1. 动态参数拼接 (完美适配该站的参数坍缩规则)
        if (extend) {
            let classVal = extend.class || 'all';
            let areaVal = extend.area || 'all';
            let langVal = extend.lang || 'all';
            let yearVal = extend.year || 'all';

            if (extend.by) byVal = extend.by;

            linkParam = classVal;
            if (areaVal !== 'all') linkParam += '-' + areaVal;
            if (langVal !== 'all') linkParam += '-' + langVal;
            if (yearVal !== 'all') linkParam += '-' + yearVal;
        }

        let url = `${siteUrl}/${tid}`;
        if (tid !== 'duanju') {
            url += `/${linkParam}/${byVal}`;
            if (String(pg) !== '1') {
                url += `?page=${pg || 1}`;
            }
        }
        let $ = await requestLoad(url);

        // 4. 【核心改动】：直接调用公共的 getVideos 函数提取视频列表
        let videos = getVideos($);

        // 5. 动态计算最大页数 pagecount
        let maxPage = parseInt(pg) || 1;
        $('.pagination .pages-box a.page').each((_, el) => {
            let text = $(el).text().trim();
            let p = parseInt(text);
            if (!isNaN(p) && p > maxPage) {
                maxPage = p;
            }
        });

        return JSON.stringify({
            list: videos,
            page: parseInt(pg),
            pagecount: maxPage
        });

    } catch (e) {
        return JSON.stringify({ list: [], page: parseInt(pg), pagecount: 1 });
    }
}

async function search(wd, quick, pg = '1') {
    let pgUrl = String(pg) === '1' ? '' : `?page=${pg}`;
    let url = `${siteUrl}/yu-${encodeURIComponent(wd)}-xianguan-de-yingpian-shippin-zhibo${pgUrl}`
    let videos = getVideos(load(await request(url)));
    return JSON.stringify({ page: parseInt(pg), pagecount: videos.length > 0 ? parseInt(pg) + 1 : parseInt(pg), list: videos });
}

// 详情页 (兼容多套模板与播放页直达机制)
async function detail(id) {
    try {
        let url = id.startsWith('http') ? id : siteUrl + id;
        let $ = await requestLoad(url);

        // 1. 基础信息解析 (多重防弹兜底，兼容播放页模板)
        let title = $('.video_title').text().trim() || $('h1.title').text().trim();
        if (!title) {
            let fullTitle = $('h1.title_name').text().trim();
            let epText = $('h1.title_name span').text().trim();
            title = fullTitle.replace(epText, '').trim();
        }
        if (!title) {
            let ogTitle = $('meta[property="og:title"]').attr('content') || '';
            title = ogTitle.split('_')[0].replace(/ 正片| 高清| 免费.*/g, '').trim();
        }
        let imgBox = $('.img-box img.lazyload')
        let vod = {
            vod_id: id,
            vod_name: title,
            vod_pic: imgBox.attr('data-original') || imgBox.attr('src') || $('meta[property="og:image"]').attr('content') || '',
            vod_content: $('.vod-content .intro').text().trim().replace(/\s+/g, ' ') || $('meta[name="description"]').attr('content') || '',
        };

        // 状态与分类兼容提取
        let remark = $('.bottom.one .info .score').text().trim() || $('.title_ep').text().trim();
        if (remark) vod.vod_remarks = remark;

        let typeArr = [];
        $('.title-box .tags .tag').each((_, el) => typeArr.push($(el).text().trim()));
        if (typeArr.length > 0) vod.type_name = typeArr.join(',');

        // 导演/主演双模板兼容提取
        $('.detail-box .director, .detail-meta').each((_, el) => {
            let text = $(el).text().trim();
            let names = text.replace(/导演:|主演:|导演：|主演：/g, '').trim();
            if (text.includes('导演')) vod.vod_director = names;
            else if (text.includes('主演')) vod.vod_actor = names;
        });

        // 2. 播放线路与列表解析 (SID 唯一键防重与精准解析)
        let playFrom = [], playUrl = [];
        let playMap = {};

        // 步骤A：提取剧集列表并绑定 SID
        $('.tab-content .tab-pane').each((_, el) => {
            let sid = $(el).attr('data-sid') || $(el).attr('id');
            if (!sid || playMap[sid]) return;

            let episodes = [];
            $(el).find('.listitem a').each((_, a) => {
                let epTitle = $(a).text().trim();
                let link = $(a).attr('href');
                if (link && !link.startsWith('http')) link = siteUrl + link;
                if (epTitle && link) {
                    episodes.push(`${epTitle}$${link}`);
                }
            });
            if (episodes.length > 0) {
                playMap[sid] = episodes.join('#');
            }
        });

        // 步骤B：提取线路名称，剔除污染元素并与 SID 配对
        $('.swiper-slide').each((_, el) => {
            let sid = $(el).attr('data-sid');
            if (!sid || !playMap[sid]) return;

            let fromName = '';
            let nameNode = $(el).find('.mzady-route__name');

            if (nameNode.length > 0) {
                fromName = nameNode.text().trim();
            } else {
                let aNode = $(el).find('a.swiper-slide-text').clone();
                // 核心去污：精准砍掉污染名字的 style 和特定测速图标 span，保留正常文本
                aNode.find('style, script, .mzady-route__ping').remove();
                fromName = aNode.text().trim();
            }

            // 查重并压入
            if (fromName && !playFrom.includes(fromName)) {
                playFrom.push(fromName);
                playUrl.push(playMap[sid]);
            }
        });

        vod.vod_play_from = playFrom.join('$$$');
        vod.vod_play_url = playUrl.join('$$$');

        return JSON.stringify({ list: [vod] });

    } catch (e) {
        console.log('详情页解析失败:', e);
        return JSON.stringify({ list: [] });
    }
}

async function play(flag, id, flags) {
    let url = id.startsWith('http') ? id : siteUrl + id;
    let html = await request(url);
    let scriptObj = html.match(/var player_aaaa=({.+?})</);
    let realUrl = url;

    // 1. 获取基础视频连接
    if (scriptObj) {
        try {
            let player = JSON.parse(scriptObj[1]);
            realUrl = player.url;
            if (String(player.encrypt) === '1') {
                realUrl = unescape(realUrl);
            } else if (String(player.encrypt) === '2') {
                realUrl = unescape(base64Decode(realUrl));
            }
        } catch (e) {}
    }

    // 提取直链判断逻辑
    const isDirectLink = (link) => /\.(mp4|m3u8|flv|mkv)(\?.*)?$/i.test(link);

    // 2. 检测视频类型，并调度到对应的处理器
    let finalUrl = realUrl;
    let isDirect = isDirectLink(realUrl);

    if (!isDirect) {
        let isVipPlayer = /qq|qiyi|youku|mgtv|bilibili|djplayer|rrmj/i.test(flag) ||
            /v\.qq\.com|iqiyi\.com|youku\.com|mgtv\.com|bilibili\.com/i.test(realUrl);

        if (isVipPlayer) {
            // 是官源：主动拼接QLPlayer
            finalUrl = await QlPlayer(`${qlHost}/?url=${realUrl}`);
        } else if (/svip\.qlplayer\.cyou/i.test(realUrl)) {
            // 是饭搭子自带的 QLPlayer 线路
            finalUrl = await QlPlayer(realUrl);
        } else if (/https?:\/\/.*?(?:dytt|lzfile|ffzy|ryplay).*?\.com\/share\//i.test(realUrl)) {
            // 是电影天堂内置播放器
            finalUrl = await ZyArtPlayer(realUrl);
        }

        // 经过二次提取后，再判断一次是否拿到直链
        if (isDirectLink(finalUrl)) {
            isDirect = true;
        }
    }

    // 3. 返回解析结果 (直链=0, 网页=1)
    return JSON.stringify({
        parse: isDirect ? 0 : 1,
        jx: isDirect ? 0 : 1,
        url: finalUrl,
        header: {'User-Agent': headers['User-Agent']}
    });
}

// QLPlayer播放器解析
async function QlPlayer(url) {
    try {
        let html = await request(url);
        // 尝试从网页匹配 token (通常格式是 "token": "xxx" 或 token=xxx)
        let tokenMatch = html.match(/token['"]?\s*[:=]\s*['"]([^'"]+)['"]/i) || html.match(/resolve\.php\?token=([^"'\s&]+)/i);
        if (tokenMatch && tokenMatch[1]) {
            let token = tokenMatch[1];
            let apiRes = await request(`${qlHost}/api/resolve.php?token=${encodeURIComponent(token)}`);
            let json = JSON.parse(apiRes);
            if (json.code === 200 && json.url) {
                return json.url; // 成功拿到类似 https://png.ruyijx.com/m3u8/LQ4UG4IilN5QPa.m3u8... 的真实地址
            }
        }
    } catch (e) {}
    return url; // 解析失败则原路返回，走兜底嗅探
}

// 资源站播放器解析
async function ZyArtPlayer(url) {
    try {
        let html = await request(url);
        // 使用非捕获组合并匹配 url 或 main
        const urlMatch = html.match(/(?:const|var|let)\s+(?:url|main)\s*=\s*['"]([^'"]+)['"]/i);
        if (urlMatch && urlMatch[1]) {
            // 使用正则 /\\/g 全局替换所有反斜杠
            let m3u8 = urlMatch[1].replace(/\\/g, '');

            // 若提取出来的是相对路径（以/开头），需要补全原始域名
            if (m3u8.startsWith('/')) {
                let hostMatch = url.match(/^(https?:\/\/[^\/]+)/i);
                if (hostMatch) {
                    m3u8 = hostMatch[1] + m3u8;
                }
            }
            return m3u8;
        }
    } catch (e) {}
    return url; // 解析失败则原路返回
}

function getVideos($) {
    let videos = [];
    // 兼容多种常见列表框 class
    $('.myui-vodbox-content, .myui-vodlist__box').each((i, el) => {
        let $el = $(el);
        let a = $el.find('a').eq(0);
        // 优先获取懒加载图片标签
        let img = $el.find('img.mizhiady-defer-card-img').length > 0 ? $el.find('img.mizhiady-defer-card-img') : $el.find('img');

        let title = $el.find('.title').eq(0).text().trim() || img.attr('alt') || a.attr('title');
        let href = a.attr('href') || '';
        let pic = img.attr('data-src') || img.attr('data-original') || img.attr('src') || '';
        let remark = $el.find('.tag-box .tag').eq(0).text().trim() || $el.find('.score').eq(0).text().trim();

        if (href && title) {
            // 清理 ID
            let id = href;
            if (id.startsWith(siteUrl)) {
                id = id.replace(siteUrl, '');
            }
            // 补全图片路径并压入数组
            videos.push({
                vod_id: id,
                vod_name: title,
                vod_pic: pic.startsWith('http') ? pic : siteUrl + pic,
                vod_remarks: remark
            });
        }
    });
    return videos;
}

async function request(reqUrl, extOpt) {
    let opt = extOpt || {};
    opt.headers = Object.assign({}, headers, opt.headers || {});
    let res = await req(reqUrl, opt);
    return res.content;
}

async function requestLoad(reqUrl, extOpt) {
    let htmlObj = await request(reqUrl, extOpt);
    let html = typeof htmlObj === 'object' ? htmlObj.content : htmlObj;
    return cheerio.load(html || '');
}

const base64Decode = (str) => Crypto.enc.Utf8.stringify(Crypto.enc.Base64.parse(str));

export function __jsEvalReturn() {
    return { init: init, home: home, homeVod: homeVod, category: category, detail: detail, search: search, play: play };
}