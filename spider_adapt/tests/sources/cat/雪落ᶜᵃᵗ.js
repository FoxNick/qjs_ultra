/**
    {
        "key": "雪落ᶜᵃᵗ",
        "name": "优丨雪落ᶜᵃᵗ",
        "type": 3,
        "api": "./cat/雪落ᶜᵃᵗ.js",
        "ext": "https://v.xl01.eu.cc"
    },
*/
// 引入必要的工具库：Crypto 用于加解密，load 用于解析 HTML (类似 Cheerio)，_ 可能是 Lodash 工具库

import Crypto from './lib/crypto-d2.min.js'
// 站点基础地址，默认使用配置中的 ext，若 ext 为空则使用此值
let HOST = 'https://v.xl01.eu.cc';
// 下面几个变量会在 init 函数中被赋值，用于存储站点配置信息
let siteKey = "", siteType = "", sourceKey = "", ext = "";

// 默认的 User-Agent 标识
const UA = 'PC_UA';

/**
 * 封装 HTTP 请求函数
 * @param {string} reqUrl  请求的完整 URL
 * @param {object} options 可选的请求配置（method, headers, body 等）
 * @returns {Promise<string>} 返回响应体的文本内容
 */
async function request(reqUrl, options = {}) {
    const defaultOptions = {
        method: 'GET',
        headers: {
            'User-Agent': UA
        }
    };
    // 合并默认选项与用户传入选项，用户选项优先级更高
    const mergedOptions = {...defaultOptions, ...options};
    // 调用内置的 req 函数发送请求
    const res = await req(reqUrl, mergedOptions);
    return res.content; // 只返回响应体文本
}

/**
 * 初始化函数，用于接收外部传入的配置信息
 * @param {object} cfg - 外部配置对象
 */
function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
    sourceKey = cfg.sourceKey;
    ext = cfg.ext;
    // 如果存在 ext 且是 http 开头的链接，则将其作为新的 HOST 域名
    if (ext && ext.indexOf('http') === 0) {
        HOST = ext;
    }
}

/**
 * 文本提取辅助函数：从给定的 HTML 节点（$elem）中安全地提取纯文本内容
 * 包含异常处理及正则表达式过滤，防止解析出错
 * @param {object} $elem - Cheerio 节点对象
 * @returns {string} - 提取并去除前后空格的纯文本
 */
function getText($elem) {
    if (!$elem || !$elem.length) return '';
    let text = '';
    try {
        text = $elem.text(); // 标准方式
    } catch (e) {}
    // 如果 text() 方法提取为空，则尝试通过正则去掉 HTML 标签来获取文本
    if (!text || text.trim() === '') {
        try {
            const html = $elem.html();
            if (html) {
                text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
            }
        } catch (e) {}
    }
    return (text || '').trim();
}

/**
 * 首页分类接口：返回所有分类列表及筛选条件
 * @param {boolean} filter 是否启用筛选（此处未使用）
 * @returns {string} JSON 字符串，包含 class 和 filters
 */
async function home(filter) {
    // 定义两个大类：电影(type_id=0)、电视剧(type_id=1)
    const classes = [
        { type_id: "0", type_name: "电影" },
        { type_id: "1", type_name: "电视剧" }
    ];
    // 为每个分类定义一个筛选器：目前只有“类型”一个筛选项，值为“全部”
    const filterObj = {
        "0": [{key: "lx", name: "类型", value: [{n: "全部", v: "all"}]}],
        "1": [{key: "lx", name: "类型", value: [{n: "全部", v: "all"}]}]
    };

    return JSON.stringify({
        class: classes,
        filters: filterObj
    });
}

/**
 * 首页推荐数据：抓取主页最新/热门影片列表
 * @returns {string} JSON 字符串，包含 list 数组
 */
async function homeVod() {
    try {
        const html = await request(`${HOST}/`); // 请求首页
        if (!html) return JSON.stringify({ list: [] });
        const $ = cheerio.load(html); // 用 cat.js 内置的 load 解析 HTML（类似 cheerio）

        // 选取所有 class="movie-card" 的元素作为影片卡片
        const items = $('.movie-card');
        const videos = [];
        
        // 遍历提取每个卡片的 标题、图片、备注、详情链接
        items.each((index, item) => {
            const $item = $(item);
            const title = getText($item.find('h4'));           // 标题
            const imgSrc = $item.find('img').attr('data-src'); // 图片链接（懒加载属性 data-src）
            const remarks = getText($item.find('a'));          // 备注（比如更新状态）
            const href = $item.find('a').attr('href');         // 详情页链接

            if (title && href) {
                videos.push({
                    vod_id: href.startsWith('http') ? href : HOST + href, // 补全完整 URL
                    vod_name: title,
                    vod_pic: imgSrc ? (imgSrc.startsWith('http') ? imgSrc : HOST + imgSrc) : '',
                    vod_remarks: remarks
                });
            }
        });

        return JSON.stringify({ list: videos });
    } catch (error) {
        return JSON.stringify({ list: [] }); // 出错时返回空列表
    }
}

/**
 * 分类列表页：根据分类ID、页码、筛选条件获取影片列表
 * @param {string} tid      分类ID（"0"或"1"）
 * @param {number} pg       页码（从1开始）
 * @param {*} filter        筛选对象（未直接使用）
 * @param {object} extend   扩展参数，如 lx（类型过滤）、type（子分类）
 * @returns {string} JSON 字符串，包含 list 数组
 */
async function category(tid, pg, filter, extend) {
    if (pg <= 0) pg = 1;
    const lx = extend.lx || 'all';      // 类型筛选值，默认为 all
    const type = extend.type || tid;    // 子分类ID，默认与 tid 相同
    const link = `${HOST}/s/${lx}/${pg}?type=${type}`; // 构造分页URL

    try {
        const html = await request(link);
        if (!html) return JSON.stringify({ list: [] });
        const $ = cheerio.load(html);

        const items = $('.movie-card');
        const videos = [];
        
        // 提取与首页逻辑相同：标题、封面、备注和链接
        items.each((index, item) => {
            const $item = $(item);
            const title = getText($item.find('h4'));
            const imgSrc = $item.find('img').attr('data-src');
            const remarks = getText($item.find('a'));
            const href = $item.find('a').attr('href');

            if (title && href) {
                videos.push({
                    vod_id: href.startsWith('http') ? href : HOST + href,
                    vod_name: title,
                    vod_pic: imgSrc ? (imgSrc.startsWith('http') ? imgSrc : HOST + imgSrc) : '',
                    vod_remarks: remarks
                });
            }
        });

        return JSON.stringify({ list: videos });
    } catch (error) {
        return JSON.stringify({ list: [] });
    }
}

/**
 * 详情页：获取单个影片的详细信息，包括简介、演员、播放源等
 * @param {string} id 影片的唯一标识（可以是相对路径或完整URL）
 * @returns {string} JSON 字符串，包含 list 数组，其中只有一个元素
 */
async function detail(id) {
    try {
        const targetUrl = id.startsWith('http') ? id : HOST + id;
        const html = await request(targetUrl);
        if (!html) return JSON.stringify({ list: [] });
        const $ = cheerio.load(html);

        const VOD = { vod_id: id }; // 保留原始ID

        /**
         * 内部辅助函数：通过正则从原始 HTML 中提取指定标签的信息
         * 因为某些页面 DOM 结构复杂，直接用 jQuery 可能漏掉，所以用正则兜底
         * @param {string} label 标签名，如 "类型"、"导演"
         * @returns {string} 提取到的文本
         */
        const getInfo = function(label) {
            const reg = new RegExp('<span class="info-label">' + label + '：<\\/span>([\\s\\S]*?)<\\/div>');
            const match = html.match(reg);
            return match ? match[1].replace(/<[^>]+>/g, '').trim() : '';
        };

        // 影片名称（去掉末尾括号内的年份数字）
        const titleText = getText($('.movie-title'));
        VOD.vod_name = titleText ? titleText.replace(/ \(\d+\)/, '') : '';
        // 年份（从标题括号中提取）
        VOD.vod_year = (titleText.match(/\((\d+)\)/) || [])[1] || '';

        // 海报图片
        let picSrc = $('.movie-poster img').attr('src');
        VOD.vod_pic = picSrc ? (picSrc.startsWith('http') ? picSrc : HOST + picSrc) : '';

        // 其他基本信息（通过正则提取）
        VOD.type_name = getInfo('类型');
        VOD.vod_director = getInfo('导演');
        VOD.vod_actor = getInfo('主演');
        VOD.vod_area = getInfo('制片国家');

        const episodeCount = getInfo('集数');
        VOD.vod_remarks = episodeCount ? '共' + episodeCount + '集' : ''; // 备注总集数
        VOD.vod_content = getText($('.desc')); // 简介

        // ---------- 处理播放源 ----------
        // 三个源名称：自建（直链）、电驴（ed2k）、磁力（magnet）
        const ktabs = ["自建", "电驴", "磁力"];
        const klists = [];      // 存放每个源的播放列表（用 # 分隔剧集）
        const validTabs = [];   // 记录实际有数据的源名称

        // 选择器：自建源链接（class="play-list" 下的 <a>）
        const zx_plists = $('.play-list a');
        // 选择器：表格中的所有行（用于提取电驴和磁力链接）
        const allLinks = $('.table-wrap tbody tr');

        ktabs.forEach((tab) => {
            let cl_plist = []; // 当前源的剧集数组，每项格式 "集名$链接"

            if (tab === "电驴") {
                // 收集所有 ed2k:// 开头的链接
                let ed2kLinks = [];
                allLinks.each((i, tr) => {
                    const linkText = $(tr).find('a').attr('href');
                    if (linkText && linkText.startsWith('ed2k://')) {
                        ed2kLinks.push(linkText);
                    }
                });

                // 对电驴链接按集数排序（从文件名中提取 EP 数字）
                const sortedLinks = ed2kLinks.map(link => {
                    let episodeNum = 0;
                    const fileNameMatch = link.match(/file\|([^|]+)\|/);
                    if (fileNameMatch) {
                        const episodeMatch = fileNameMatch[1].match(/EP?(\d+)/i);
                        if (episodeMatch) {
                            episodeNum = parseInt(episodeMatch[1]);
                        }
                    }
                    return { link, episodeNum };
                }).sort((a, b) => a.episodeNum - b.episodeNum);

                // 生成剧集条目，例如 "1集$ed2k://..."
                cl_plist = sortedLinks.map((item, index) => {
                    let episode = '电驴' + (index + 1) + '集';
                    if (item.episodeNum > 0) {
                        episode = item.episodeNum + '集';
                    }
                    return episode + '$' + item.link;
                });

            } else if (tab === "磁力") {
                // 收集所有 magnet:?xt=urn:btih: 开头的链接
                let magnetLinks = [];
                allLinks.each((i, tr) => {
                    const linkText = $(tr).find('a').attr('href');
                    if (linkText && linkText.startsWith('magnet:')) {
                        magnetLinks.push(linkText);
                    }
                });

                cl_plist = magnetLinks.map((link, index) => {
                    return '磁力' + (index + 1) + '集$' + link;
                });

            } else if (tab === "自建") {
                // 自建源：直接取 .play-list 下的 <a> 标签的文本和 href
                zx_plists.each((i, it) => {
                    cl_plist.push(getText($(it)) + '$' + ($(it).attr('href') || ''));
                });
            }

            // 如果当前源有剧集，则记录源名称和播放列表
            if (cl_plist.length > 0) {
                validTabs.push(tab);
                klists.push(cl_plist.join('#')); // 同一源的剧集用 # 连接
            }
        });

        // 最终格式：多个源之间用 $$$ 分隔
        VOD.vod_play_from = validTabs.join('$$$');
        VOD.vod_play_url = klists.join('$$$');

        return JSON.stringify({ list: [VOD] });
    } catch (error) {
        return JSON.stringify({ list: [] });
    }
}

/**
 * 搜索功能：通过外部搜索接口查找影片
 * @param {string} wd 搜索关键词
 * @returns {string} JSON 字符串，包含 list 数组
 */
async function search(wd) {
    try {
        // 注意：这里使用了硬编码的第三方搜索接口（bidisearch.php）
        const searchUrl = `https://czzy.xn--m7r412advb92j21st65a.tk/bidisearch.php?wd=${encodeURIComponent(wd)}`;
        const html = await request(searchUrl);
        const d = [];

        // 返回格式猜测：多个结果用 $$$ 分隔，每个结果字段用 | 分隔
        // 格式：ID|名称|图片|备注
        if (html && html.indexOf('|') > 0) {
            const episodes = html.split('$$$');
            episodes.forEach(function(ep) {
                const tp = ep.split('|');
                if (tp.length >= 4) {
                    d.push({
                        vod_name: tp[1],
                        vod_pic: tp[2],
                        vod_remarks: tp[3],
                        vod_id: tp[0]
                    });
                }
            });
        }
        return JSON.stringify({ list: d });
    } catch (error) {
        return JSON.stringify({ list: [] });
    }
}

/**
 * 播放解析：根据源标识和剧集ID返回可直接播放的链接
 * @param {string} flag  源名称（如 "自建"、"电驴"、"磁力"）
 * @param {string} id    剧集对应的具体链接或ID
 * @param {array} flags  所有源的名称数组（未使用）
 * @returns {string} JSON 字符串，包含 parse（0表示不解码直接播放）和 url
 */
async function play(flag, id, flags) {
    // 如果是 ed2k 或 magnet 链接，直接返回，不进行额外解析
    if (/ed2k|magnet/.test(id)) {
        return JSON.stringify({ parse: 0, url: id });
    }

    try {
        const targetUrl = id.startsWith('http') ? id : HOST + id;
        const html = await request(targetUrl);

        // 从页面中提取 pid（播放器ID），形如 var pid = 12345;
        const pidMatch = html.match(/var pid = (\d+);/);
        if (!pidMatch) return JSON.stringify({ parse: 0, url: id });
        const pid = pidMatch[1];

        // 生成时间戳和签名
        const currentTimeMillis = Date.now();
        const str4 = pid + '-' + currentTimeMillis;
        
        // 对 "pid-时间戳" 进行 MD5 加密并补零到32位
        let md5Hash = Crypto.MD5(str4).toString(Crypto.enc.Hex);
        while (md5Hash.length < 32) {
            md5Hash = '0' + md5Hash;
        }
        md5Hash = md5Hash.toLowerCase();
        
        // 将 MD5 结果的前 16 位作为 AES 加密的密钥
        const key = Crypto.enc.Utf8.parse(md5Hash.substring(0, 16));
        // 使用 AES ECB 模式对 str4 进行加密生成验证签名 (sg)
        const encrypted = Crypto.AES.encrypt(Crypto.enc.Utf8.parse(str4), key, {
            mode: Crypto.mode.ECB,
            padding: Crypto.pad.Pkcs7
        });

        const encryptedString = encrypted.ciphertext.toString(Crypto.enc.Hex).toUpperCase();
        
        // 拼接带有时间戳、签名和 pid 的接口以获取真实的播放线路数据
        const linesUrl = HOST + '/lines?t=' + currentTimeMillis + '&sg=' + encryptedString + '&pid=' + pid;
        const linesJsonStr = await request(linesUrl);
        const linesData = JSON.parse(linesJsonStr).data;

        // 提取所有以 http 开头的链接（可能有多个画质或线路）
        const httpUrls = [];
        for (const k in linesData) {
            const value = linesData[k];
            if (typeof value === 'string' && value.startsWith('http') && value !== '') {
                // 有些返回可能包含逗号分隔，先移除逗号再按 'http' 分割
                const urls = value.replace(/,/g, '').split('http');
                urls.forEach(url => {
                    url = url.trim();
                    if (url) {
                        httpUrls.push('http' + url);
                    }
                });
            }
        }

        // 如果有多个链接，构造多画质/多线路数组返回，让播放器展示菜单供用户选择
        if (httpUrls.length > 0) {
            let urlArray = [];
            for (let i = 0; i < httpUrls.length; i++) {
                let fg = httpUrls[i].split('#'); // 假设链接后可能跟 # 描述，如 "http://... #1080P"
                let name = `线路${i+1}${fg[1] ? ('('+fg[1]+')') : ''}`;
                urlArray.push(name);
                urlArray.push(fg[0]); // 纯链接
            }
            return JSON.stringify({ 
                parse: 0, 
                url: urlArray,   // 数组形式触发播放器多画质菜单
                header: { 'User-Agent': UA }
            });
        }

        // 如果没有找到任何 http 链接，则回退到原始 id
        return JSON.stringify({ 
            parse: 0, 
            url: id,
            header: { 'User-Agent': UA }
        });
    } catch (error) {
        return JSON.stringify({ parse: 0, url: id });
    }
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        detail: detail,
        search: search,
        play: play
    };
}
