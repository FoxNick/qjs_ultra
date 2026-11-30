const host = 'https://music-dl.sayqz.com';
let siteKey = '';
let siteType = 3;
const pageSize = 300; // 每页显示记录数
let classes = [];

async function request(url) {
    const resp = await req(url, {
        method: 'GET',
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.95 Safari/537.36',
        }
    });
    return resp.content;
}

async function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
    let ext = cfg.ext;
    classes = [];
}

async function homeVod(params) {
    let videos = [];
    
    videos.push({
        vod_id: 'action',
        vod_name: '打印消息',
        action:'action'
    });
    
    return JSON.stringify({
        'list': videos,
    });
}

async function home(filter) {
    classes.push({
        type_id: JSON.stringify({type:'华语歌手',id:'1'}),
        type_name: '男歌手'
    }, {
        type_id: JSON.stringify({type:'华语歌手',id:'2'}),
        type_name: '女歌手'
    }, {
        type_id: JSON.stringify({type:'华语歌手',id:'3'}),
        type_name: '组合歌手'
    }, {
        type_id: JSON.stringify({type:'排行榜',id:'netease',name:'网易云音乐'}),
        type_name: '网易云排行榜'
    }, {
        type_id: JSON.stringify({type:'排行榜',id:'kuwo',name:'酷我音乐'}),
        type_name: '酷我排行榜'
    }, {
        type_id: JSON.stringify({type:'排行榜',id:'qq',name:'QQ音乐'}),
        type_name: 'QQ排行榜'
    });
    
    return JSON.stringify({
        'class': classes,
        'filters': null
    });
}

async function category(tid, pg, filter, extend) {
    pg = pg || 1;
    extend = extend || {};
    
    const pageIndex = pg - 1;
    const offset = pageIndex * pageSize; // 计算当前页的偏移量
    
    const cid = JSON.parse(tid);
    
    let videos = [];
    if (cid.type =='华语歌手') {
        const cate = cid.id;
        let letter = '';
        if (extend.custom_pinyin) {
            letter = extend.custom_pinyin.substring(0, 1);
        }
        const url = `https://wapi.kuwo.cn/api/www/artist/artistInfo?category=${cate}&prefix=${letter}&pn=${pg}&rn=60`;
        const data = JSON.parse(await request(url)).data.artistList;
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'singer-song',name:it.name}),
                vod_name: it.name,
                vod_pic: it.pic,
                vod_tag: 'folder'
            });
        });
    } else if (cid.type == '排行榜') {
        const url = `${host}/api/?source=${cid.id}&type=toplists`;
        const data = JSON.parse(await request(url)).data.list;
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'排行榜',name:it.name,url:it.url,pic:it.pic,source:cid.name}),
                vod_name: it.name,
                vod_pic: it.pic,
                vod_remarks: it.updateFrequency
            });
        });
    } else if (cid.type == 'singer-song') {
        const url = `${host}/api/?type=aggregateSearch&limit=20&page=${pg}&keyword=${encodeURIComponent(cid.name)}`;
        const data = JSON.parse(await request(url)).data.results;
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify(it),
                vod_name: it.name,
                vod_pic: it.pic,
                vod_remarks: it.platform + ' ' + it.artist
            });
        });
    } 
    
    return JSON.stringify({
        page: pg,
        list: videos,
    });
}

async function detail(id) {
    let vod = {};
    const d = JSON.parse(id);
    if (!d.type) {
        const play = {url:d.url,pic:d.pic,lrc:d.lrc,name:d.artist + '-' + d.name};
        vod = {
            vod_id: id,
            vod_name: d.artist + '-' + d.name,
            vod_pic: d.pic,
            vod_play_from: d.platform,
            vod_play_url: d.name + '$' + JSON.stringify(play)
        };
    } else if (d.type == '排行榜') {
        const data = JSON.parse(await request(d.url)).data.list;
        const urls = [];
        data.forEach(it => {
            const name = (it.artist ?  it.artist + '-' : '' ) + it.name
            const play = {url:it.url,pic:it.pic,lrc:it.lrc,name:name};
            urls.push(name + '$' + JSON.stringify(play));
        });
        
        vod = {
            vod_id: id,
            vod_name: d.source + '-' + d.name,
            vod_pic: d.pic,
            vod_play_from: '排行榜',
            vod_play_url: urls.join('#')
        };
    }
    
    return JSON.stringify({
        'list': [vod]
    });
}

async function play(flag, id, flags) {
    const d = JSON.parse(id);
    const listname = '&name=我的音乐@@@' + d.name
    const urls = [
        '无损', d.url + '&br=flac' + listname + '.flac',
        '320k', d.url + '&br=320k' + listname + '.mp3',
        '128k', d.url + '&br=128k' + listname + '.mp3',
        'Hi-Res', d.url + '&br=flac24bit' + listname + '.flac'
    ];
    
    return JSON.stringify({
        parse: 0,
        url: urls,
        pic: d.pic,
        danmaku: d.lrc,
        subs: [
            {
                'format': 'application/x-subrip'
            }
        ]
    });
}

async function search(wd, quick, pg) {
    const videos = [];
    pg = pg || 1;
    const url = `${host}/api/?type=aggregateSearch&limit=10&page=${pg}&keyword=${encodeURIComponent(wd)}`;
    const data = JSON.parse(await request(url)).data.results;
    data.forEach(it => {
        videos.push({
            vod_id: JSON.stringify(it),
            vod_name: it.name,
            vod_pic: it.pic,
            vod_remarks: it.platform + ' ' + it.artist
        });
    });
    
    return JSON.stringify({
        page: pg,
        list: videos,
    });
}

async function action(action) {
    if (action === 'action') {
        return JSON.stringify({
        msg: 'OK'
    });
    } else {
        return JSON.stringify({
        msg: action
    });
    }
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        //homeVod: homeVod,
        category: category,
        detail: detail,
        play: play,
        proxy: null,
        //action: action,
        search: search
    };
}
