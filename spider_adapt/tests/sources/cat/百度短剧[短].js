/*
@header({
  searchable: 1,
  filterable: 0,
  quickSearch: 1,
  title: '百度短剧',
  lang: 'cat'
})
*/

import { Crypto as CryptoJS } from 'assets://js/lib/cat.js';

let key = '百度短剧';
let HOST = 'https://mbd.baidu.com';
let DETAIL_HOST = 'https://sv.baidu.com';
let siteKey = '';
let siteType = 0;

async function md5(str) {
  return CryptoJS.MD5(str).toString(CryptoJS.enc.Hex).toLowerCase();
}

async function request(url, obj = {}) {
    const options = { 
        headers: {
            'User-Agent': 'Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36'
        },
        ...obj 
    };
    const result = await req(url, options);
    return result.content;
}

function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
}

function home(filter) {
    let he = ["新剧", "限时免费", "精选", "独播"];
    let ticailist = [
        "全部", "神医", "连续剧", "都市", "现代言情", "异能", "逆袭", "甜宠", "总裁", "萌宝", "战神", "宫斗宅斗", "神豪",
        "虐恋", "闪婚", "玄幻", "穿越重生", "年代", "家庭伦理", "古代言情", "武侠武打", "赘婿", "单元剧", "青春校园",
        "历史架空", "王妃", "鉴宝", "科幻", "军旅战争", "种田"
    ];
    
    let classes = he.map(name => ({
        type_id: name,
        type_name: name
    }));
    
    classes = classes.concat(ticailist.map(name => ({
        type_id: name === "全部" ? "全部题材" : name,
        type_name: name
    })));
    
    return JSON.stringify({
        class: classes,
        filters: {}
    });
}

async function homeVod() {
    const categoryResult = await category('新剧', 1, {}, {});
    const categoryList = JSON.parse(categoryResult).list || [];
    
    return JSON.stringify({
        list: [
            {
                vod_id: 'shua',
                vod_name: '发现精彩',
                vod_pic: 'https://t8.baidu.com/it/u=615012979,225344800&fm=193'
            },
            ...categoryList
        ]
    });
}

async function category(tid, pg, filter, extend) {
    if (pg <= 0) pg = 1;
    
    let sub = ["新剧", "限时免费", "精选", "独播"].includes(tid) ? tid : "新剧";
    let tcsub = tid === "全部" || tid === "全部题材" ? "" : tid;
    
    let t = Math.floor(Date.now() / 1000);
    let version = await md5(t + "v2");
    
    let innerData = {
        "extRequest": {
            "flow_tabid": "13"
        },
        "from": "feed",
        "page": "channel_video_landing",
        "pd": "feed",
        "refreshIndex": pg,
        "cursor": "",
        "theme": "",
        "timestamp": t,
        "version": version,
        "themes": [
            {
                "kind": "综合",
                "names": [sub]
            },
            {
                "kind": "题材",
                "names": [tcsub]
            }
        ]
    };
    
    const bdata = {
        'data': JSON.stringify({ data: innerData })
    };

    let html = await request(`${HOST}/feedapi/v1/videoserver/playlets/list?service=bdbox`, {
        method: 'POST',
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 9; 22081212C Build/PQ3B.190801.002) Talos/1.8.13 SP-engine/3.47.0 bd_dvt/1 baiduboxapp/15.21.0.10 (Baidu; P1 9)"
        },
        data: bdata
    });
    
    let res = JSON.parse(html);
    let items = res.data?.items || [];
    
    let videos = items.map(it => ({
        vod_id: it.collId || '',
        vod_name: it.title || '未知短剧',
        vod_pic: it.img || '',
        vod_remarks: it.updateStatus || "更新中",
        vod_content: it.description || ''
    }));
    
    return JSON.stringify({
        page: pg,
        pagecount: pg + 1,
        limit: 20,
        total: items.length * (pg + 1),
        list: videos,
    });
}

async function detail(id) {
    if (id === 'shua') {
        return JSON.stringify({
            list: [{
                vod_id: 'shua',
                vod_name: '发现精彩',
                vod_pic: 'https://t8.baidu.com/it/u=615012979,225344800&fm=193',
                vod_play_from: '百度短剧',
                vod_play_url: '刷刷看$shua',
                vod_tag: '[SHUA]'
            }]
        });
    }
    
    let detailurl = `${DETAIL_HOST}/haokan/ui-video/playlet/rec/detail?log=vhk&tn=1020970b&ctn=1008350n&blur=1`;
    
    let html = await request(detailurl, {
        method: 'POST',
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Mozilla/5.0 (Linux; Android 15; PGZ110 Build/AP3A.240617.008; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.58 Mobile Safari/537.36"
        },
        body: `playlet_id=${id}&vid=undefined`
    });
    
    let res = JSON.parse(html);
    let dthtml = res.data || {};
    
    let vids = dthtml.vid_list || [];
    let playArr = vids.map((vid, index) => {
        return `第${index + 1}集$${vid}`;
    });
    
    const vod = {
        vod_id: id,
        vod_name: dthtml.playlet_title || '未知短剧',
        vod_pic: dthtml.playlet_poster || '',
        vod_content: `热度值:${dthtml.hot_value || 0}\n题材:${dthtml.tag_text || ''}\n集数:${dthtml.episodes_num || 0}\n简介:${dthtml.description || ''}`,
        vod_remarks: `共${vids.length}集`,
        vod_director: dthtml.tag_text || '',
        vod_year: dthtml.create_time || '',
    };
    
    vod.vod_play_from = "百度短剧";
    vod.vod_play_url = playArr.join('#');
    
    return JSON.stringify({
        list: [vod],
    });
}

async function play(flag, id, flags) {
    if (id === 'shua') {
        try {
            const categories = ["新剧", "限时免费", "精选", "独播"];
            const randomCate = categories[Math.floor(Math.random() * categories.length)];
            const randomPage = Math.floor(Math.random() * 3) + 1;
            
            const categoryResult = await category(randomCate, randomPage, {}, {});
            const list = JSON.parse(categoryResult).list || [];
            
            if (list.length === 0) {
                return JSON.stringify({ parse: 0, url: '' });
            }
            
            const randomVod = list[Math.floor(Math.random() * list.length)];
            
            const detailResult = await detail(randomVod.vod_id);
            const detailObj = JSON.parse(detailResult);
            const vod = detailObj.list[0];
            
            if (!vod || !vod.vod_play_url) {
                return JSON.stringify({ parse: 0, url: '' });
            }
            
            const playUrls = vod.vod_play_url.split('#');
            if (playUrls.length === 0) {
                return JSON.stringify({ parse: 0, url: '' });
            }
            
            const firstEpisode = playUrls[0];
            const vid = firstEpisode.split('$')[1];
            
            return await play('百度短剧', vid, '');
        } catch (e) {
            return JSON.stringify({ parse: 0, url: '' });
        }
    }
    
    if (!id) return JSON.stringify({ parse: 0, url: '' });
    
    let url = `${DETAIL_HOST}/appui/api?cmd=video/relate&log=vhk&tn=1020970b&ctn=1008350n&blur=1`;
    
    let html = await request(url, {
        method: 'POST',
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 9; 22081212C Build/PQ3B.190801.002) Talos/1.8.13 SP-engine/3.47.0 bd_dvt/1 baiduboxapp/15.21.0.10 (Baidu; P1 9)"
        },
        body: "method=post&vid=" + id
    });
    
    let res = JSON.parse(html);
    let json = res["video/relate"]?.data?.cur_video;
    
    if (!json || !json.clarityUrl) {
        return JSON.stringify({ parse: 0, url: id });
    }
    
    const clarityOrder = {
        '蓝光': 1, '超清': 2, '标清': 3
    };
    
    let urls = json.clarityUrl
        .filter(item => item.url && item.title)
        .map(item => ({
            title: item.title,
            url: item.url,
            order: clarityOrder[item.title] || 999
        }))
        .sort((a, b) => a.order - b.order)
        .flatMap(item => [item.title, item.url]);
    
    return JSON.stringify({
        parse: urls.length > 0 ? 0 : 1,
        url: urls.length > 0 ? urls : id,
        header: { 
            'User-Agent': 'Dalvik/2.1.0 (Linux; U; Android 9; 22081212C Build/PQ3B.190801.002) Talos/1.8.13 SP-engine/3.47.0 bd_dvt/1 baiduboxapp/15.21.0.10 (Baidu; P1 9)',
            'Referer': 'https://mbd.baidu.com/'
        }
    });
}

async function search(wd, quick, pg) {
    if (pg <= 0) pg = 1;
    
    let innerData = {
        "query": wd,
        "page": pg,
        "attribute": ["title"],
        "fe_page_type": "search",
        "extra": {
            "tab_id": "216",
            "flow_tabid": "13",
            "shortplay_source": "feed",
            "from": "feed",
            "tab_type": "搜索",
            "sub_template": "playlet_search_result"
        }
    };
    
    const bdata = {
        'data': JSON.stringify(innerData)
    };

    let html = await request(`${HOST}/feedapi/v1/videoserver/playlets/search?service=bdbox`, {
        method: 'POST',
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 9; 22081212C Build/PQ3B.190801.002) Talos/1.8.13 SP-engine/3.47.0 bd_dvt/1 baiduboxapp/15.21.0.10 (Baidu; P1 9)"
        },
        data: bdata
    });
    
    let res = JSON.parse(html);
    let items = res.data?.itemList || [];
    
    let videos = items.map(it => ({
        vod_id: it.nid?.split("_")[1] || '',
        vod_name: it.title || '未知短剧',
        vod_pic: it.img || '',
        vod_remarks: it.collNum || "搜索短剧",
        vod_content: it.description || ''
    }));
    
    return JSON.stringify({
        page: pg,
        pagecount: pg + 1,
        limit: 20,
        total: items.length * (pg + 1),
        list: videos,
    });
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