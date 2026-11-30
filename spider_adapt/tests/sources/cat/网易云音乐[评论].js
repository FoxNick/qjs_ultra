/*
@header({
  title: '网易云音乐[评论]',
  author: 'EylinSir',
  more: {
    sourceTag: "音乐,评论",
    errorPlayNext: true
  },
  '类型': '音乐',
  logo: 'https://s1.music.126.net/style/favicon.ico?v20180823',
  lang: 'cat'
})
*/

let host = 'https://ncm.zhenxin.me';
let play_api = 'https://api.cenguigui.cn/api/netease/music_v1.php';
let headers = {
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1'
};

const init = async () => {};

const generateFilters = () => {
    return {
        "cat_lang": [{ "key": "cat", "name": "语种", "value": [{ "n": "华语", "v": "华语" }, { "n": "欧美", "v": "欧美" }, { "n": "日语", "v": "日语" }, { "n": "韩语", "v": "韩语" }, { "n": "粤语", "v": "粤语" }, { "n": "全部", "v": "全部" }] }],
        "cat_style": [{ "key": "cat", "name": "风格", "value": [{ "n": "流行", "v": "流行" }, { "n": "摇滚", "v": "摇滚" }, { "n": "民谣", "v": "民谣" }, { "n": "电子", "v": "电子" }, { "n": "舞曲", "v": "舞曲" }, { "n": "说唱", "v": "说唱" }, { "n": "轻音乐", "v": "轻音乐" }, { "n": "爵士", "v": "爵士" }, { "n": "乡村", "v": "乡村" }, { "n": "R&B/Soul", "v": "R&B/Soul" }, { "n": "古典", "v": "古典" }, { "n": "民族", "v": "民族" }, { "n": "英伦", "v": "英伦" }, { "n": "金属", "v": "金属" }, { "n": "朋克", "v": "朋克" }, { "n": "蓝调", "v": "蓝调" }, { "n": "雷鬼", "v": "雷鬼" }, { "n": "世界音乐", "v": "世界音乐" }, { "n": "拉丁", "v": "拉丁" }, { "n": "New Age", "v": "New Age" }, { "n": "古风", "v": "古风" }, { "n": "后摇", "v": "后摇" }, { "n": "Bossa Nova", "v": "Bossa Nova" }] }],
        "cat_scene": [{ "key": "cat", "name": "场景", "value": [{ "n": "夜晚", "v": "夜晚" }, { "n": "清晨", "v": "清晨" }, { "n": "学习", "v": "学习" }, { "n": "工作", "v": "工作" }, { "n": "午休", "v": "午休" }, { "n": "下午茶", "v": "下午茶" }, { "n": "地铁", "v": "地铁" }, { "n": "驾车", "v": "驾车" }, { "n": "运动", "v": "运动" }, { "n": "旅行", "v": "旅行" }, { "n": "散步", "v": "散步" }, { "n": "酒吧", "v": "酒吧" }] }],
        "cat_emo": [{ "key": "cat", "name": "情感", "value": [{ "n": "治愈", "v": "治愈" }, { "n": "怀旧", "v": "怀旧" }, { "n": "清新", "v": "清新" }, { "n": "浪漫", "v": "浪漫" }, { "n": "伤感", "v": "伤感" }, { "n": "放松", "v": "放松" }, { "n": "孤独", "v": "孤独" }, { "n": "感动", "v": "感动" }, { "n": "兴奋", "v": "兴奋" }, { "n": "快乐", "v": "快乐" }, { "n": "安静", "v": "安静" }, { "n": "思念", "v": "思念" }] }],
        "cat_theme": [{ "key": "cat", "name": "主题", "value": [{ "n": "ACG", "v": "ACG" }, { "n": "综艺", "v": "综艺" }, { "n": "影视原声", "v": "影视原声" }, { "n": "儿童", "v": "儿童" }, { "n": "校园", "v": "校园" }, { "n": "游戏", "v": "游戏" }, { "n": "70后", "v": "70后" }, { "n": "80后", "v": "80后" }, { "n": "90后", "v": "90后" }, { "n": "网络歌曲", "v": "网络歌曲" }, { "n": "KTV", "v": "KTV" }, { "n": "经典", "v": "经典" }, { "n": "翻唱", "v": "翻唱" }, { "n": "吉他", "v": "吉他" }, { "n": "钢琴", "v": "钢琴" }, { "n": "器乐", "v": "器乐" }, { "n": "榜单", "v": "榜单" }, { "n": "00后", "v": "00后" }] }]
    };
};

const home = async () => {
    const classes = [
        { type_id: "toplist", type_name: "排行榜" },
        { type_id: "recommend_playlist", type_name: "歌单" },
        { type_id: "cat_lang", type_name: "语种" },
        { type_id: "cat_style", type_name: "风格" },
        { type_id: "cat_scene", type_name: "场景" },
        { type_id: "cat_emo", type_name: "情感" },
        { type_id: "cat_theme", type_name: "主题" },
        { type_id: "top_artists", type_name: "热门歌手" }
    ];

    const url = host + '/personalized?limit=30';
    let res = await req(url, { headers });
    let json = JSON.parse(res.content || res);
    let list = (json.result || []).map(it => ({
        vod_name: it.name,
        vod_pic: it.picUrl + '?param=300y300',
        vod_remarks: it.playCount ? '🎧' + (it.playCount > 10000 ? (it.playCount / 10000).toFixed(1) + '万' : it.playCount) : '',
        vod_id: 'playlist_' + it.id
    }));

    return JSON.stringify({
        class: classes,
        filters: generateFilters(),
        list: list
    });
};

const category = async (tid, pg, filter, extend) => {
    let limit = 20;
    let offset = (pg - 1) * limit;
    let cat = extend.cat || { 'cat_lang': '华语', 'cat_style': '流行', 'cat_scene': '清晨', 'cat_emo': '怀旧', 'cat_theme': '综艺' }[tid] || '全部';
    
    let url = tid === 'toplist' ? `${host}/toplist` :
              tid === 'recommend_playlist' ? `${host}/personalized?limit=${pg * limit}` :
              tid === 'top_artists' ? `${host}/top/artists?limit=${pg * limit}` :
              `${host}/top/playlist?cat=${encodeURIComponent(cat)}&limit=${limit}&offset=${offset}`;

    let res = await req(url, { headers });
    let json = JSON.parse(res.content || res);
    let rawList = json.list || json.result || json.playlists || json.artists || [];
    
    if (pg > 1 && (tid === 'recommend_playlist' || tid === 'top_artists')) {
        rawList = rawList.slice(offset);
    }

    let list = rawList.map(it => ({
        vod_name: it.name,
        vod_pic: (it.coverImgUrl || it.picUrl || it.img1v1Url) + '?param=300y300',
        vod_remarks: it.updateFrequency || (it.playCount ? (it.playCount > 10000 ? (it.playCount / 10000).toFixed(1) + '万' : it.playCount) : '歌手'),
        vod_id: (tid === 'toplist' ? 'toplist_' : tid === 'top_artists' ? 'artist_' : 'playlist_') + it.id
    }));

    return JSON.stringify({
        list: list,
        page: +pg,
        limit: limit
    });
};

const detail = async (id) => {
    let did = id.toString();
    let realId = did.split('_')[1];
    let url = did.startsWith('artist_') ? `${host}/artists?id=${realId}` :
              did.startsWith('album_') ? `${host}/album?id=${realId}` :
              `${host}/playlist/detail?id=${realId}`;

    let res = await req(url, { headers });
    let json = JSON.parse(res.content || res);
    let data = json.artist || json.album || json.playlist;
    let songs = json.hotSongs || json.songs || data.tracks || [];
    const qs = [["无损", "lossless"], ["极高", "exhigh"], ["标准", "standard"]];

    let playUrl = qs.map(q => {
        let items = songs.map(s => {
            let name = s.name;
            return `${name}$${s.id}|${q[1]}$${(s.ar || s.artists).map(a => a.name).join('/')}`;
        }).join('#');
        return items;
    }).join('$$$');

    return JSON.stringify({
        list: [{
            vod_id: did,
            vod_name: data.name,
            vod_pic: (data.picUrl || data.coverImgUrl) + '?param=500y500',
            vod_content: data.description || data.briefDesc || data.name,
            vod_play_from: qs.map(q => q[0]).join('$$$'),
            vod_play_url: playUrl,
            vod_action: '最新评论'
        }]
    });
};

const search = async (wd, _, pg = 1) => {
    const url = `${host}/search?keywords=${encodeURIComponent(wd)}&limit=30&offset=${(pg - 1) * 30}`;
    let res = await req(url, { headers });
    let json = JSON.parse(res.content || res);
    let list = (json.result.songs || []).map(s => ({
        vod_name: s.name,
        vod_pic: s.artists[0].img1v1Url + '?param=300y300',
        vod_remarks: s.artists.map(a => a.name).join('/'),
        vod_id: 'album_' + (s.album ? s.album.id : s.id)
    }));
    return JSON.stringify({ list });
};

const play = async (flag, id) => {
    let [musicId, qa] = id.split('|');
    let url = `${play_api}?id=${musicId}&type=json&level=${qa || 'standard'}`;
    
    let res = await req(url, { headers });
    let json = JSON.parse(res.content || res);
    let data = json.data || {};

    return JSON.stringify({
        parse: 0,
        url: data.url,
        header: headers,
        lrc: data.lyric || '',
        cover: data.pic || '',
        pic: data.pic || '',
        height: 720
    });
};


async function request(url) {
    const resp = await req(url, {
        method: 'GET',
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.95 Safari/537.36',
        }
    });
    return resp.content;
}

const action = async (action, value) => {
    if (action == '最新评论') {
        console.log(value);
        try {
            if (value.indexOf('${') > 0) {
                const v = value.split('$');
                value = JSON.stringify({
                    id: v[1],
                    name: v[0],
                    flag: '',
                    page: 1,
                    series: []
                });
            }
            const info = JSON.parse(value);
            const id = info.series[0].url.split('\|')[0];
            
            const page = info.page;
            const limit = 30;
            const offset = (page - 1) * limit;
            
            let url = `http://music.163.com/api/v1/resource/comments/R_SO_4_${id}?limit=${limit}&offset=${offset}`;
            let data = JSON.parse(await request(url));
            // console.warn(url, '\n', data);
            const list = [];
            if (page == 1 && data.topComments) {
                for (let it of data.topComments) {
                    list.push({
                       id: it.user.nickname,   
                       title: it.user.nickname,
                       subtitle: it.timeStr,
                       logo: it.user.avatarUrl,
                       content: it.content,
                       remarks: '👆',
                       remarks2: it.ipLocation.location
                    });
                }
            }
            if (page == 1 && data.hotComments) {
                for (let it of data.hotComments) {
                    list.push({
                       id: it.user.nickname,   
                       title: it.user.nickname,
                       subtitle: it.timeStr,
                       logo: it.user.avatarUrl,
                       content: it.content,
                       remarks: '🔥',
                       remarks2: it.ipLocation.location
                    });
                }
            }
            if (data.comments) {
                for (let it of data.comments) {
                    list.push({
                       id: it.user.nickname,   
                       title: it.user.nickname,
                       subtitle: it.timeStr,
                       logo: it.user.avatarUrl,
                       content: it.content,
                       remarks: '',
                       remarks2: it.ipLocation.location
                    });
                }
            }
            if (list.length == 0 && info.page == 1) {
                list.push({
                   id: '没有评论',
                   title: '没有评论',
                   subtitle: '',
                   logo: '',
                   content: '',
                   remarks: '',
                   remarks2: ''
                });
            }
            
            return JSON.stringify({
                action: {
                    type: 'comment',
                    actionId: '最新评论',
                    title: '最新评论',
                    subtitle: info.name + ' - ' + info.series[0].name,
                    remarks: '共 ' + (data.total || 0) + ' 条评论',
                    list: list,
                    info: info,
                    keep: true,
               } 
            });
        } catch(e) {
            console.error(e);
            return '没有评论';
        }
    }
    
    return '';
}
    

export default { init, home, category, detail, search, play, action };
