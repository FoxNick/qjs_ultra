// import { UC } from "./pan/uc.js";      // 注释掉UC模块
import { Quark } from "./lib/quark.js";  
import { Baidu } from "./lib/baidu.js";  

//import { Quark, UC,  Baidu } from "./lib/pans.js";
import cheerio from 'assets://js/lib/cheerio.min.js';

let host = 'https://mihdr.top';
let headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Referer": host + "/"
};

async function request(url, obj) {
    if (!obj) {
        obj = {
            headers: headers,
            timeout: 5000
        }
    }
    const response = await req(url, obj);
    return response.content;
}

// 获取基础URL
function getHome(url) {
    if (!url) return '';
    let tmp = url.split('//');
    url = tmp[0] + '//' + tmp[1].split('/')[0];
    try {
        url = decodeURIComponent(url);
    } catch (e) {}
    return url;
}

async function init(cfg) {
    console.log('初始化');
    
    let ext = cfg;
    let quarkCookie = "ctoken=G588kziPXIgJ3hGB_V3bcAZB; grey-id=0e07b557-d9de-93fd-f5f3-064d30d15f85; grey-id.sig=d7XkMsKfFM8KUWRblI8eoK5lmUtdaM_qzWWBfh-fs0A; b-user-id=daea57ea-f069-fe8c-367b-41d4a93d669e; _UP_A4A_11_=wb9d0163945c42229501510043a95665; __wpkreporterwid_=3f9d5a77-ad16-4514-0a07-2bfa16632975; isQuark=false; isQuark.sig=DWPHMZYiiwQ-v58AbcP-rBdSIpzO8ZnrD67BdJuPatU; web-grey-id=de51878a-71bb-70a4-cafa-764a806f47ba; web-grey-id.sig=mYIF-OZK7kKCl8NFoQXcqMPyCwgiMkHggfFnnBX92MQ; tfstk=gqzxawc0UFsAjE75pEjlI2aOsHVO-gV2y-PBSADDf8e8t8kifmcmWcwjErmiltutCYwwmEDioPe8U8y0i54T4FFU_rfqSsu4gVu1K9b3WSPq7JrDTEXuN1GZWjGa7m_ugVu1E9bh-SP4nJgBNs31w4GiTFgscV1-PXkWlfTj1L1-_Ygs5Vw_N_hZFAgs5RN5wfkWNbBrIZDyWoA7gt-gTYL65zhfpvNxeblzyjnxdwkJ5o4-MmHQiy9iFXhQvzn3cssjFow48ci2Od372-ztxPvfNVisBDzbN6KIBoV3kDIzpy4LHDvna4KAw_KwbmGr5Bxh8GYdeNh-K_bXbhoYybHhw_KwbmGrwvfrAh-ZDzC..; _UP_D_=pc; _UP_F7E_8D_=i74i77uRTzvJP2hS4tfdy2PpA5dAjstkQkCMm9WK6VXzbALXaGRGY8r40ryQTENoU96HneeVqd1LHpvA%2Fhicy1HUTu2LBlCPom4qTWeMFqCgN55FQx3lIyu%2B1OsWIKjG1w4pOGWcZjvuo4m2jHof9eRj66wpeTPO4r7NBD%2F4wEE0IpjIBHWretgcndtvmRjO15bgU97bZnXnSbDhcm4e5Lzk4nczcPLP1rSgCMVm5ws2Z%2BPyTAVLm1SatvOIYeQF0Q%2Fkoug%2BtNEi%2F4iiGeexZX29I6RbqW36RGXJ8cd30OEVOMEdD6uzZJXMxBnUatpyAHLu79tlMNqP8TGNMQXXgvSqK5ufzR58ZeivnehV0qE%2FWt1yDEDt%2BfWrmT4mVs6zZWXvqpzmoV3MeygIUCEakjmqUpi%2BMoCaK%2BK%2BYrCYUbg6F8u7yQFbh%2F0Q7RCSfK2U6tAXQttwc%2FtDK7HYGyvolg%3D%3D; __pus=7c0d4048385a24d139ce08e85ae79bf4AARhuQ7EgoS8rAqypMRuvt2L6NpZEwDwimU9ecbMwJB5pwxN3PUjxDBq4mcN+qmEuPdVBif44TIoCEhhN79CHivH; __kp=863e0ba0-026d-11f1-95b9-e7e582f8edb5; __kps=AAQWIW/qUcf6aZmlY9GVOcRd; __ktd=qcIg/IwPkC0T3TlDj8wQHQ==; __uid=AAQWIW/qUcf6aZmlY9GVOcRd; __puus=e0fa927fa27f3bfbe76a6dbddb6a15afAAR2+2xotSrCKBP024PH5G62ViQGMzU4upu/aeJlylDyXyCJKm7qRh23J8pxJt0X4jeNcB2C5qZVDr7j/a/hMHpNApq8Qh+2DWwPdi6BpOnxStjv0C6GOmP+uft5QvN9zw6QIhnLTdlGPXZYnpJW5Iqfopc9o33Nz6AZMpRTdCL5m4F/XzvUwHeks6ARmda/gUYztoYyI1uPnMF/Q7Tl1E8N; __sdid=AASZ6jTI8z7JqdHKcuI6fWvYLxDhisj+s+NikYzqLw6V0nXbqazZUkoUvtNoHdhFeag=; Video-Auth=z7i1Fx2YyqF4ymHxWlzb7RW8RSdmgCPeY2Cl+mujZ8qBwNRATxVlF8L5SYEgW8dptd0DEmNetpVtKA7IsLb5POlGKO9b8U+oTLg/7TbXwxCPAhS3n5bwaH6UMAxOC2rngPo39dPtr7TD1tbFhz9yRA==";  // 加入夸克相关变量
    let baiduCookie = "BDUSS=0Y5eEtqZ0FEYTRSSmZqSjlFSHdwcVBVZ0RqY3ZpM0EtYTYtaVZlRXpsOGdGUHhvSVFBQUFBJCQAAAAAAAAAAAEAAADjaIikycvQxM3tt-cyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACCH1Gggh9RoQ; STOKEN=856f592a76a752c8679881918fa701da85756dc026d04bddf6dd26ea75e1535c;BDCLND=ZCBLkVQK8qNur2fXj%2FkW805N%2FFBt%2Fvk19dp%2BqX6UWZ8%3D";
    
    if (ext && typeof ext === 'object') {
        quarkCookie = ext.quark_cookie || "";  // 加入夸克
        baiduCookie = ext.baidu_cookie || "";
        
    } else if (ext && typeof ext === 'string') {
        let html = await request(ext);
        let json = JSON.parse(html);
        quarkCookie = json.quark_cookie || "";  // 加入夸克
        baiduCookie = json.baidu_cookie || "";
    }
    
    console.log(`夸克Cookie: ${quarkCookie ? quarkCookie.substring(0, 20) + '...' : '空'}`);
    console.log(`百度Cookie: ${baiduCookie ? baiduCookie.substring(0, 20) + '...' : '空'}`);
    
    // 设置Cookie到夸克模块 - 只处理CK
    if (quarkCookie && quarkCookie.length > 10) {
        Quark.cookie = quarkCookie;
        console.log('夸克配置已设置');
    } else {
        console.log('未获取到有效的夸克Cookie');
    }
    
    // 设置百度Cookie
    if (baiduCookie && baiduCookie.length > 10) {
        Baidu.cookie = baiduCookie;
        console.log('百度配置已设置');
    }
    
    return JSON.stringify({});
}

function getList(html) {
    let videos = [];
    let items = pdfa(html, ".module-items .module-item");
    console.log(`✅[items]: ${items}`);
    items.forEach((it) => {
        let htmlStr = cheerio.html(it);
        let name = pdfh(htmlStr, "a&&title");
        let pic = pd(htmlStr, "img&&data-src", host);
        let desc = pdfh(htmlStr, ".module-item-text&&Text");
        let url = pd(htmlStr, "a&&href", host);
        
        if (name && url) {
            videos.push({
                "vod_id": url,
                "vod_name": name,
                "vod_pic": pic,
                "vod_remarks": desc || ""
            });
        }
    });
    
    return videos;
}

async function home(filter) {
    let classes = [
        { "type_name": "电影", "type_id": "1" },
        { "type_name": "剧集", "type_id": "2" },
        { "type_name": "动漫", "type_id": "3" },
        { "type_name": "综艺", "type_id": "4" },
        { "type_name": "短剧", "type_id": "5" }
    ];
    return JSON.stringify({ class: classes });
}

async function homeVod() {
    let html = await request(host);
    return JSON.stringify({ list: getList(html) });
}

async function category(tid, pg, filter, extend) {
    let p = pg || 1;
    let url = host + '/index.php/vod/show/id/' + tid + (p > 1 ? '/page/' + p + '.html' : '.html');
    let html = await request(url);
    
    return JSON.stringify({ 
        list: getList(html), 
        page: p,
        pagecount: 999,
        limit: 20,
        total: 999
    });
}

async function detail(id) {
    let html = await request(id);
    
    // 提取基本信息
    let vod_name = pdfh(html, '.video-info h1&&Text') || '未知';
    let vod_pic = pd(html, '.lazyload&&data-original', id) || '';
    let vod_content = pdfh(html, '.sqjj_a--span&&Text') || '暂无简介';
    let vod_remarks = pdfh(html, '.video-info-items:contains(上映)&&Text') || '';
    
    // 提取网盘链接并解析
    let playFrom = [];
    let playUrl = [];
    
    let module_titles = pdfa(html, '.module-row-title');
    let panCounters = {
        '夸克': 1,  
        '百度': 1
    };
    
    let allLines = [];
    
    module_titles.forEach((item) => {
        let htmlStr = cheerio.html(item);
        let text = pdfh(htmlStr, 'p&&Text');
        if (text) {
            let link = text.trim();
            if (/\.quark/.test(link)) {
                allLines.push({ type: '夸克', link: link });
            }
            else if (/\.baidu/.test(link)) {
                allLines.push({ type: '百度', link: link });
            }
        }
    });
    
    // 解析所有收集到的链接
    for (let item of allLines) {
        let lineName = '';
        let playUrlStr = '';
        
        try {
            // 夸克网盘 - 与模板处理方式一致
            if (item.type === '夸克') {
                let shareData = Quark.getShareData(item.link);
                if (shareData) {
                    let videos = await Quark.getFilesByShareUrl(shareData);
                    lineName = '夸克#' + panCounters.夸克;
                    
                    if (videos && videos.length > 0) {
                        let videoItems = videos.map(v => {
                            let params = [
                                shareData.shareId,
                                v.stoken,
                                v.fid,
                                v.share_fid_token,
                                v.subtitle?.fid || '',
                                v.subtitle?.share_fid_token || ''
                            ].join('*');
                            return `${v.file_name}$${params}`;
                        }).join('#');
                        playUrlStr = videoItems;
                    } else {
                        playUrlStr = "资源已经失效，请访问其他资源";
                    }
                    
                    panCounters.夸克++;
                }
            }
            // 百度网盘 - 与模板处理方式一致
            else if (item.type === '百度') {
                let baiduData = await Baidu.getShareData(item.link);
                if (baiduData && Object.keys(baiduData).length > 0) {
                    Object.keys(baiduData).forEach((it, index) => {
                        let lineName = '百度#' + panCounters.百度;
                        
                        if (Object.keys(baiduData).length > 1) {
                            let lastPart = it.split('/').pop();
                            lineName = '百度-' + lastPart;
                        }
                        
                        const urls = baiduData[it].map(item => 
                            item.name + "$" + [item.path, item.uk, item.shareid, item.fsid].join('*')
                        ).join('#');
                        
                        playFrom.push(lineName);
                        playUrl.push(urls);
                        panCounters.百度++;
                    });
                    continue; // 跳过下面的push，因为上面已经处理了
                }
            }
        } catch (error) {
            console.error(`解析${item.type}链接失败:`, error);
            continue;
        }
        
        // 添加播放源
        if (lineName && playUrlStr) {
            playFrom.push(lineName);
            playUrl.push(playUrlStr);
        }
    }
    
    // 如果没有链接，添加提示
    if (playFrom.length === 0) {
        playFrom.push('多种网盘');
        playUrl.push('暂无资源$$请访问其他资源');
    }
    
    let vod = {
        'vod_id': id,
        'vod_name': vod_name,
        'vod_pic': vod_pic,
        'vod_content': vod_content,
        'vod_remarks': vod_remarks,
        'vod_play_from': playFrom.join('$$$'),
        'vod_play_url': playUrl.join('$$$')
    };
    
    return JSON.stringify({ list: [vod] });
}

async function search(wd, quick, pg) {
    let p = pg || 1;
    let url = host + '/index.php/vod/search/page/' + p + '/wd/' + encodeURIComponent(wd) + '.html';
    let html = await request(url);
    
    let videos = [];
    let items = pdfa(html, ".module-search-item");
    
    items.forEach((it) => {
        let htmlStr = cheerio.html(it);
        let name = pdfh(htmlStr, '.video-info&&a&&title');
        let pic = pd(htmlStr, 'img&&data-src', host);
        let desc = pdfh(htmlStr, '.module-item-text');
        let url = pd(htmlStr, '.video-info&&a&&href', host);
        
        if (name && url) {
            videos.push({
                "vod_id": url,
                "vod_name": name,
                "vod_pic": pic,
                "vod_remarks": desc || ""
            });
        }
    });
    
    const filteredResults = videos.filter(item => {
        const title = item.vod_name || '';
        return title.toLowerCase().includes(wd.toLowerCase());
    });
    
    return JSON.stringify({ 
        list: filteredResults,
        page: p,
        pagecount: 10,
        limit: 20,
        total: 100
    });
}

async function play(flag, id, flags) {
    if (flag.startsWith('夸克')) {
        let ids = id.split('*');
        if (ids.length >= 4) {
            let [shareId, stoken, fid, share_fid_token] = ids;
            
            // 获取下载链接
            let down = await Quark.getDownload(shareId, stoken, fid, share_fid_token, true);
            let headers = {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'origin': 'https://pan.quark.cn',
                'referer': 'https://pan.quark.cn/',
                'Cookie': Quark.cookie || ''
            };
            
            let urls = [];
            urls.push("原画", down.download_url);
            
            // 尝试获取转码流
            let transcoding = (await Quark.getLiveTranscoding(shareId, stoken, fid, share_fid_token)).filter((t) => t.accessable);
            transcoding.forEach((t) => {
                let resolutionName = t.resolution === 'low' ? "流畅" : 
                                    t.resolution === 'high' ? "高清" : 
                                    t.resolution === 'super' ? "超清" : 
                                    t.resolution;
                urls.push(resolutionName, t.video_info.url);
            });
            
            return JSON.stringify({
                parse: 0,
                url: urls,
                header: headers
            });
        }
    }
    // 百度网盘
    else if (flag.startsWith('百度')) {
        let ids = id.split('*');
        if (ids.length >= 4) {
            let [path, uk, shareid, fsid] = ids;
            
            let url = await Baidu.getAppShareUrl(path, uk, shareid, fsid);
            let urls = [];
            urls.push("原画", url);
            
            return JSON.stringify({
                parse: 0,
                url: urls,
                header: {
                    "User-Agent": 'netdisk;P2SP;2.2.91.136;android-android;'
                }
            });
        }
    }
    
    return JSON.stringify({
        parse: 0,
        url: ["错误", "播放解析失败"],
        header: headers
    });
}

function proxy(params) {
    return [200, 'text/plain;charset=utf-8', 'hello drpyS, 我是猫测试的本地代理', null];
}

export default { init, home, homeVod, category, detail, search, play, proxy };