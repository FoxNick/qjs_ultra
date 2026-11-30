import 'assets://js/lib/crypto-js.js';

let shuaCache = [];
let host = 'https://api.drama.9ddm.com';

async function request(url, options = {}) {
    const { method = 'GET', headers = {}, body, timeout = 5000 } = options;
    const isPost = method.toUpperCase() === 'POST';
    
    let requestBody = body;
    if (body && typeof body === 'object') {
        requestBody = JSON.stringify(body);
    }
    
    const reqOptions = {
        method: method,
        headers: headers,
        body: isPost ? requestBody : null,  
        timeout: timeout,
    };
    
    const response = await req(url, reqOptions);
    return response.content;
}

/* 生成指定范围的随机数（最小数，最大数，进制数, 是否大写）*/
function getRnd(min, max, hexNum, isUpper){
	var r = parseInt(Math.random()*(max-min+1)+min,10);
	if(hexNum){
		if(isUpper)
			r = r.toString(hexNum).toUpperCase(); 
		else
			r = r.toString(hexNum); 
	}
	return r;
}

//初始化
async function init(cfg) {
}

//分类
async function home(filter, param) {
    let classes = [
        {
            type_name: '全部',
            type_id: '全部'
        }
    ];

  return JSON.stringify({class: classes, type_flag: '4-00-S'});
}

//推荐
async function homeVod(params) {
    return JSON.stringify({
        list: [
            {
                vod_id: 'shua',
                vod_name: '发现精彩',
                vod_pic: 'https://t8.baidu.com/it/u=615012979,225344800&fm=193'
            }
        ]
    });
}

//分类页
async function category(tid, pg, filter, extend) {
    const videos = [];
    const page = pg || 1;
    const postData = JSON.stringify({
        "audience": "全部受众",
        "page": page,
        "pageSize": 30,
        "searchWord": "",
        "subject": "全部主题"
    });
    const response = await request(`${host}/drama/home/search`, { 
        method: 'POST', 
        headers: {
            'User-Agent': 'okhttp/3.12.11',
            'content-type': 'application/json; charset=utf-8'
        }, 
        body: postData 
    });
    const res = JSON.parse(response);
    if (res && res.data) {
        res.data.forEach(it => {
            videos.push({
                vod_id: it.oneId,
                vod_name: it.title || '',
                vod_pic: it.vertPoster || '',
                vod_remarks: `集数:${it.episodeCount || 0} 播放:${it.viewCount || 0}`,
                vod_content: it.description || ''
            });
        });
    }

    return JSON.stringify({
        list: videos,
        page: page,
        pagecount: page + 1,
        limit: videos.length,
        total: videos.length * (page + 1)
    });
}

//详情页
async function detail(id) {
    if (id === 'shua') {
    return JSON.stringify({
            list: [
                {
                vod_id: id,
                vod_name: '发现精彩',
                vod_pic: 'https://t8.baidu.com/it/u=615012979,225344800&fm=193',
                vod_play_from: '围观',
                vod_play_url: '刷刷看$shua',
                vod_tag: '[SHUA]'
                }
            ]
        });
    }
    
    let vod = {};

    const response = await request(`https://api.drama.9ddm.com/drama/home/shortVideoDetail?oneId=${id}&page=1&pageSize=1000`, {
        headers:  {
            'User-Agent': 'okhttp/3.12.11',
            'content-type': 'application/json; charset=utf-8'
        }
    });
    const res = JSON.parse(response);
    if (res && res.data && res.data.length > 0) {
        const data = res.data;
        const firstEpisode = data[0];
        vod = {
            vod_id: id,
            vod_name: firstEpisode.title || '',
            vod_pic: firstEpisode.vertPoster || '',
            vod_remarks: `共${data.length || 0}集`,
            vod_content: `播放量${firstEpisode.collectionCount || 0}，评论${firstEpisode.commentCount || 0}`,
            vod_play_from: '围观短剧',
            vod_play_url: data.map(episode => {
                return `${episode.playOrder || 1}$${episode.playSetting || ''}`;
            }).join('#')
        };
    }

    return JSON.stringify({list: [vod]});
}

//播放页
async function play(flag, id, flags) {
    if (id == 'shua') {
        if (shuaCache.length == 0) {
            const postData = JSON.stringify({
                "audience": "全部受众",
                "page": getRnd(1, 280),
                "pageSize": 10,
                "searchWord": "",
                "subject": "全部主题"
            });
            const response = await request(`${host}/drama/home/search`, { 
                method: 'POST', 
                headers: {
                    'User-Agent': 'okhttp/3.12.11',
                    'content-type': 'application/json; charset=utf-8'
                }, 
                body: postData 
            });
            const res = JSON.parse(response);
    
            const videos = [];
            if (res && res.data) {
                res.data.forEach(it => {
                    videos.push({
                        parse: 0,
                        url: it.oneId,
                        shuaTitle: it.title,
                        shuaDes: '共' + it.episodeCount + '集 | ' + it.description.replace(/\s/g, ''),
                        shuaActions: {
                            play: it.oneId,
                        },
                        errorPlayNext: true
                    });
                });
            }
            shuaCache.push(...videos);
        }
        if (shuaCache.length < 1) {
            return null;
        }
        
        const cache = shuaCache.shift();
        
        const response = await request(`https://api.drama.9ddm.com/drama/home/shortVideoDetail?oneId=${cache.url}&page=1&pageSize=1`, {
            headers:  {
                'User-Agent': 'okhttp/3.12.11',
                'content-type': 'application/json; charset=utf-8'
            }
        });
        const res = JSON.parse(response);
        if (res && res.data && res.data.length > 0) {
            try {
                id = res.data[0].playSetting;
                const playSetting = typeof id === 'string' ? JSON.parse(id) : id;
                cache.url = playSetting.super || playSetting.high || playSetting.normal;
            } catch (e) {
            }
        }
        return JSON.stringify(cache);
    }

    let playSetting;
    try {
        playSetting = typeof id === 'string' ? JSON.parse(id) : id;
    } catch (e) {
        return JSON.stringify({ parse: 0, url: id });
    }
    
    const urls = [];
    if (playSetting.super) {
        urls.push("超清", playSetting.super);
    }
    if (playSetting.high) {
        urls.push("高清", playSetting.high);
    }
    if (playSetting.normal) {
        urls.push("流畅", playSetting.normal);
    }
    
    return JSON.stringify({ parse: 0, url: urls });
}

//搜索
async function search(wd, quick, pg) {
    let videos = [];
    
    const postData = JSON.stringify({
        "audience": "",
        "page": pg || 1,
        "pageSize": 10,
        "searchWord": wd,
        "subject": ""
    });

    const response = await request(`${host}/drama/home/search`, { 
        method: 'POST', 
        headers: {
            'User-Agent': 'okhttp/3.12.11',
            'content-type': 'application/json; charset=utf-8'
        }, 
        body: postData,
        timeout: 6000
    });

    const res = JSON.parse(response);
    if (res && res.data && Array.isArray(res.data)) {
        videos = res.data.map(it => ({
            vod_id: it.oneId || '',
            vod_name: it.title || '未知标题',
            vod_pic: it.vertPoster || '',
            vod_remarks: `集数${it.episodeCount || 0}，播放${it.viewCount || 0}`,
            vod_content: it.description || ''
        }));
    }

    return JSON.stringify({
        list: videos,
        page: pg
    });
}

//动作
async function action(action, value) {
    console.warn('action:', action, '\nvalue:', value);
    if (action === 'shuaPlay') {
        return JSON.stringify({
            action: {
				actionId: '__detail__',
				ids: value,
				keep: true,
            }
        });
    }
}

export function __jsEvalReturn() {
  return {
    init: init,
    home: home,
    homeVod: homeVod,
    category: category,
    detail: detail,
    play: play,
    proxy: null,
    search: search,
    action: action
  };
}
