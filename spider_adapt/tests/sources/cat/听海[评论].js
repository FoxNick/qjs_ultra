/*
@header({
  searchable: 2,
  filterable: 1,
  quickSearch: 0,
  title: '听海[评论]',
  author: 'EylinSir',
  more: {
    sourceTag: "音乐,评论",
    errorPlayNext: true
  },
  '类型': '音乐',
  logo: 'https://pic.qqtf.com/up/2025-11/20251127175478238.png',
  lang: 'cat'
})
*/

let host = 'http://wapi.kuwo.cn';
let headers = {
    'User-Agent': 'okhttp/5.0.0-alpha.14',
    'Referer': 'http://www.kuwo.cn/',
    'Cookie': 'kw_token=123',
    'csrf': '123',
    'Connection': 'Keep-Alive',
    'Accept-Encoding': 'gzip'
};

const init = async () => {};

const generateFilters = () => {
    return {
        "12": [{key: "type", name: "专区", value: [{"n":"国风专区","v":"12"},{"n":"老歌专区","v":"13"},{"n":"BGM专区","v":"143"},{"n":"伤感专区","v":"147"}]}],
        "2189": [{key: "type", name: "主题", value: [{"n":"抖音","v":"2189"},{"n":"经典","v":"1265"},{"n":"情歌","v":"2200"},{"n":"BGM","v":"2199"},{"n":"演唱会","v":"2212"},{"n":"游戏","v":"1877"},{"n":"怀旧","v":"155"},{"n":"合唱","v":"2201"},{"n":"网络","v":"621"},{"n":"儿童","v":"171"},{"n":"ACG","v":"181"},{"n":"影视","v":"180"},{"n":"网红","v":"1879"},{"n":"春节","v":"2190"},{"n":"翻唱","v":"1848"}]}],
        "146": [{key: "type", name: "心情", value: [{"n":"伤感","v":"146"},{"n":"解压","v":"62"},{"n":"励志","v":"58"},{"n":"开心","v":"143"},{"n":"甜蜜","v":"137"},{"n":"兴奋","v":"139"},{"n":"安静","v":"67"},{"n":"思念","v":"160"}]}],
        "376": [{key: "type", name: "场景", value: [{"n":"开车","v":"376"},{"n":"运动","v":"366"},{"n":"睡眠","v":"354"},{"n":"跳舞","v":"378"},{"n":"学习","v":"1876"},{"n":"清晨","v":"353"},{"n":"KTV","v":"361"},{"n":"店铺专用","v":"263"},{"n":"校园","v":"382"},{"n":"旅行","v":"375"},{"n":"工作","v":"386"},{"n":"广场舞","v":"334"},{"n":"通勤","v":"2202"},{"n":"宅家","v":"2203"},{"n":" Citywalk","v":"2214"},{"n":" 露营","v":"2213"}]}],
        "637": [{key: "type", name: "年代", value: [{"n":"70后","v":"637"},{"n":"80后","v":"638"},{"n":"90后","v":"639"},{"n":"00后","v":"640"}]}],
        "393": [{key: "type", name: "曲风", value: [{"n":"流行","v":"393"},{"n":"DJ","v":"168"},{"n":"古风","v":"127"},{"n":"佛乐","v":"220"},{"n":"轻音乐","v":"173"},{"n":"纯音乐","v":"577"},{"n":"电子","v":"391"},{"n":"喊麦","v":"216"},{"n":"3D","v":"1366"},{"n":"器乐","v":"578"},{"n":"摇滚","v":"389"},{"n":"民歌","v":"1921"},{"n":"民谣","v":"392"},{"n":"古典","v":"390"},{"n":"嘻哈","v":"387"},{"n":"乡村","v":"399"},{"n":"爵士","v":"397"},{"n":"R&B","v":"394"}]}],
        "37": [{key: "type", name: "语言", value: [{"n":"华语","v":"37"},{"n":"欧美","v":"35"},{"n":"韩语","v":"1093"},{"n":"粤语","v":"13"},{"n":"日语","v":"1091"},{"n":"小语种","v":"12"}]}]
    };
};

const home = async () => {
    const classes = [
        {type_id: "12", type_name: "专区"},
        {type_id: "2189", type_name: "主题"},
        {type_id: "146", type_name: "心情"},
        {type_id: "376", type_name: "场景"},
        {type_id: "637", type_name: "年代"},
        {type_id: "393", type_name: "曲风流派"},
        {type_id: "37", type_name: "语言"}
    ];
    const url = host + '/api/pc/classify/playlist/getRcmPlayList?pn=1&rn=30&order=hot';
    let res = await req(url, { headers });
    let list = JSON.parse(res.content || res).data.data.map(it => ({
        vod_name: it.name,
        vod_pic: it.img,
        vod_remarks: '🎧' + it.listencnt,
        vod_id: it.id
    }));
    return JSON.stringify({
        class: classes,
        filters: generateFilters(),
        list: list
    });
};

const category = async (tid, pg, filter, extend) => {
    const id = extend?.type || tid;
    const url = host + `/api/pc/classify/playlist/getTagPlayList?pn=${pg}&rn=30&id=${id}`;
    let res = await req(url, { headers });
    let list = JSON.parse(res.content || res).data.data.map(it => ({
        vod_name: it.name,
        vod_pic: it.img,
        vod_remarks: '🎧' + it.listencnt,
        vod_id: it.id
    }));
    return JSON.stringify({
        list: list,
        page: +pg,
        limit: 30
    });
};

const detail = async (id) => {
    let input = id.toString();
    if (input.indexOf('$') > -1) {
        let s = input.split('$');
        return JSON.stringify({
            list: [{
                vod_id: s[1],
                vod_name: s[0],
                vod_pic: s[2],
                vod_play_from: '听海[单曲]',
                vod_play_url: s[0] + '$' + s[1]
            }]
        });
    }

    const limit = 100;
    let baseUrl = host + '/api/www/playlist/playListInfo?pid=' + input + '&rn=' + limit + '&httpsStatus=1&pn=';
    let res = await req(baseUrl + '1', { headers });
    let json = JSON.parse(res.content || '{}');
    let data = json.data || {};
    let songs = data.musicList || data.musiclist || [];
    let total = parseInt(data.total || 0);

    if (total > limit) {
        let tasks = [];
        for (let p = 2; p <= Math.min(Math.ceil(total / limit), 5); p++) {
            tasks.push(req(baseUrl + p, { headers }));
        }
        let results = await Promise.all(tasks);
        results.forEach(r => {
            let d = JSON.parse(r.content || r).data || {};
            songs = songs.concat(d.musicList || d.musiclist || []);
        });
    }

    let playUrl = songs.map(it => {
        let rid = (it.rid || it.musicrid || '').toString().replace('MUSIC_', '');
        let name = (it.name || '').replace(/&nbsp;/g, ' ');
        return rid ? `${name}$${rid}$${(it.artist ? it.artist.replace(/&nbsp;/g, ' ') : '')}` : null;
    }).filter(Boolean).join('#');

    return JSON.stringify({
        list: [{
            vod_id: input,
            vod_name: data.name,
            vod_pic: data.img || data.img500,
            vod_content: data.info,
            vod_play_from: '听海[歌单]',
            vod_play_url: playUrl,
            vod_action: '最新评论'
        }]
    });
};

const search = async (wd, _, pg = 1) => {
    const url = `http://search.kuwo.cn/r.s?client=kt&pn=${pg - 1}&rn=30&all=${encodeURIComponent(wd)}&vipver=1&ft=music&encoding=utf8&rformat=json&mobi=1`;
    let res = await req(url, { headers });
    let list = JSON.parse((res.content || res).replace(/'/g, '"')).abslist.map(it => {
        let rid = it.DC_TARGETID || it.MUSICRID.replace('MUSIC_', '');
        let pic = it.web_albumpic_short ? 'http://img1.kuwo.cn/star/albumcover/' + it.web_albumpic_short : (it.hts_MVPIC || it.web_artistpic_short ? 'http://img1.kuwo.cn/star/albumcover/' + it.web_artistpic_short : '');
        let name = it.SONGNAME + ' - ' + it.ARTIST;
        return {
            vod_name: name,
            vod_pic: pic,
            vod_remarks: it.ALBUM,
            vod_id: name + '$' + rid + '$' + pic
        };
    });
    return JSON.stringify({ list });
};

const play = async (flag, id) => {
    let rid = id.replace(/\D/g, '');
    let GET = async (f) => {
        try {
            let res = await req(`https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayer_ar_4.4.2.7_B_nuoweida_vh.apk&type=convert_url_with_sign&rid=${rid}${f}`);
            return JSON.parse(res.content).data.url;
        } catch (e) { return '' }
    };

    let url = await GET('&format=flac&br=2000k');
    if (!url || url.includes('.mgg')) url = await GET('&format=flac');
    let lrc = '', pic = '';
    if (url && !url.includes('.mgg')) {
        try {
            let lrcRes = await req(`https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${rid}`);
            lrc = JSON.parse(lrcRes.content).data.lrclist.map(t => `[${Math.floor(t.time / 60).toString().padStart(2, '0')}:${(t.time % 60).toFixed(2).padStart(5, '0')}]${t.lineLyric}`).join('\n');
        } catch (e) {}
        try {
            let picRes = await req(`http://artistpicserver.kuwo.cn/pic.web?type=rid_pic&pictype=url&size=500&rid=${rid}`);
            pic = picRes.content.trim().replace('/500/', '/2160/');
        } catch (e) {}
    }

    return JSON.stringify({
        parse: 0,
        url: url,
        lrc: lrc,
        cover: pic,
        pic: pic,
        playerType: 1,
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


async function action(action, value) {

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
            const id = info.series[0].url;
            
            const page = info.page;
            const limit = 10;
            
            let url = `http://kw-api.cenguigui.cn?id=${id}&page=${page}&limit=${limit}&type=comments`;
            let data = JSON.parse(await request(url));
            // console.warn(url, '\n', data);
            const list = [];
            if (page == 1 && data.data.hot_comment) {
                for (let it of data.data.hot_comment) {
                    list.push({
                       id: it.user.name,   
                       title: it.user.name,
                       subtitle: it.time,
                       logo: it.user.avatar,
                       content: it.content,
                       remarks: '🔥',
                       remarks2: it.like_num
                    });
                }
            }
            if (data.data.comment) {
                for (let it of data.data.comment) {
                    list.push({
                       id: it.user.name,   
                       title: it.user.name,
                       subtitle: it.time,
                       logo: it.user.avatar,
                       content: it.content,
                       remarks: '',
                       remarks2: it.like_num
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
                    remarks: '共 ' + (data.total_all.total || 0) + ' 条评论',
                    list: list,
                    info: info,
                    keep: true,
               } 
            });
        } catch(e) {
            console.error(e);
            return '没有评论'
        }
    }
}

export default { init, home, category, detail, search, play, action };