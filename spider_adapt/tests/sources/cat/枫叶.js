/*
@header({
  searchable: 1,
  filterable: 1,
  quickSearch: 1,
  title: '枫叶音乐',
  author: 'Diudiumiao_Opt',
  '类型': '音乐',
  logo: 'https://fy-musicbox-api.mu-jie.cc/favicon.ico',
  lang: 'zh'
})
*/

const host = 'https://fy-musicbox-api.mu-jie.cc';
const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
    "Referer": "https://mu-jie.cc/",
    "Origin": "https://mu-jie.cc"
};

const request = async (url, opts = {}) => {
    try {
        const res = await req(url, { headers: { ...headers, ...opts.headers }, ...opts });
        return JSON.parse(res.content || res);
    } catch {
        return null;
    }
};

const home = async () => {
    const classes = [];
    const data = await request(`${host}/getPlaylistCategory`);
    
    // 分类处理
    if (data?.[0]?.category) {
        data[0].category.forEach(c => {
            c.sub?.forEach(s => classes.push({ type_id: s.name, type_name: s.name }));
        });
    } else {
        ['华语', '欧美', '日韩', '综艺', '影视', '电子', '摇滚', '民谣', '古风']
            .forEach(name => classes.push({ type_id: name, type_name: name }));
    }
    
    // 推荐歌单
    const list = [];
    const hotPlaylists = await request(`${host}/netease/playlist/category?type=热门&limit=6`);
    hotPlaylists?.forEach(it => {
        list.push({
            vod_name: it.name,
            vod_pic: it.coverImgUrl,
            vod_remarks: `${(it.playCount / 10000).toFixed(1)}万播放 · ${it.trackCount}首`,
            vod_id: it.id.toString(),
            type_id: '推荐'
        });
    });
    
    return JSON.stringify({ class: classes, list });
};

const category = async (tid, pg) => {
    const json = await request(`${host}/netease/playlist/category?type=${encodeURIComponent(tid)}&limit=60`);
    const list = (json || []).map(it => ({
        vod_name: it.name,
        vod_pic: it.coverImgUrl,
        vod_remarks: `${(it.playCount / 10000).toFixed(1)}万播放 · ${it.trackCount}首`,
        vod_id: it.id.toString()
    }));

    return JSON.stringify({
        list,
        page: parseInt(pg),
        limit: 60,
        total: 9999,
        pagecount: 999
    });
};

const detail = async (id) => {
    const vod = { vod_id: id, type_name: "音乐专线", vod_play_from: "音乐专线" };
    let tracks = [];

    // 如果是纯数字 ID（歌单或歌曲）
    if (/^\d+$/.test(id)) {
        // 先尝试作为歌单处理
        const playlist = await request(`${host}/meting/?server=netease&type=playlist&id=${id}`);
        if (playlist?.tracks) {
            // 是歌单
            vod.vod_name = playlist.name;
            vod.vod_pic = playlist.coverImgUrl;
            vod.vod_content = `播放量：${playlist.playCount ? (playlist.playCount / 10000).toFixed(1) + '万' : '0'}\n歌曲数量：${playlist.tracks.length}首`;
            tracks = playlist.tracks.map(s => `${s.name} - ${s.artist}$${s.url}`);
        } else {
            // 可能是单曲，尝试获取单曲信息
            const songInfo = await request(`${host}/meting/?server=netease&type=song&id=${id}`);
            if (songInfo) {
                vod.vod_name = songInfo.name || '未知歌曲';
                vod.vod_pic = songInfo.pic || '';
                vod.vod_content = `歌手: ${songInfo.artist || '未知歌手'}`;
                tracks.push(`${songInfo.name} - ${songInfo.artist}$${songInfo.url}`);
            }
        }
    } else if (id.startsWith('song$')) {
        // 兼容旧格式
        try {
            const data = JSON.parse(id.substring(5));
            vod.vod_name = data.name;
            vod.vod_pic = data.pic;
            vod.vod_content = `歌手: ${data.artist}`;
            tracks.push(`${data.name} - ${data.artist}$${data.url}`);
        } catch {}
    }

    vod.vod_play_url = tracks.join('#');
    return JSON.stringify({ list: [vod] });
};

const search = async (wd, quick, pg = 1) => {
    const json = await request(`${host}/netease/search/song/?keywords=${encodeURIComponent(wd)}&pn=${pg}&limit=20`);
    const list = (json || []).map(s => {
        // 从 URL 中提取歌曲 ID
        let songId = '';
        if (s.url && typeof s.url === 'string') {
            const match = s.url.match(/id=(\d+)/);
            if (match) {
                songId = match[1];
            }
        }
        
        return {
            vod_name: s.name,
            vod_pic: s.pic,
            vod_remarks: s.artist,
            vod_content: `歌手: ${s.artist}`,
            // 使用纯数字 ID，而不是 JSON 字符串
            vod_id: songId || s.id || s.url || ''
        };
    });

    return JSON.stringify({ 
        list, 
        page: parseInt(pg), 
        total: 9999,
        pagecount: 999,
        limit: 20
    });
};

const play = async (flag, id) => {
    const parts = id.split('$');
    const playApi = parts[1] || id;
    const songName = parts[0] || '';
    let realUrl = playApi;
    let lyrics = '';

    // 处理重定向
    try {
        const res = await req(playApi, { headers, redirect: false, timeout: 8000 });
        const text = res?.content || '';
        
        // HTTP 重定向
        if (res?.status === 301 || res?.status === 302) {
            const loc = res.headers?.location || res.headers?.Location;
            if (loc) realUrl = loc;
        }
        // 文本重定向
        const match = text.match(/Redirecting to (https?:\/\/[^\s]+)/);
        if (match) realUrl = match[1];
    } catch {}

    // 获取歌词
    try {
        if (playApi.includes('type=url')) {
            const lrcUrl = playApi.replace('type=url', 'type=lrc');
            const lrcRes = await req(lrcUrl, { headers, timeout: 8000 });
            lyrics = lrcRes?.content || lrcRes || '';
        }
    } catch {}

    const result = {
        parse: 0,
        url: realUrl,
        header: {
            "User-Agent": headers["User-Agent"],
            "Referer": "https://music.163.com/",
            "Origin": "https://music.163.com"
        }
    };

    if (lyrics?.includes('[')) {
        result.lyrics = lyrics;
        result.subtitle = lyrics;
    }

    return JSON.stringify(result);
};

export default { init: () => {}, home, category, detail, search, play };