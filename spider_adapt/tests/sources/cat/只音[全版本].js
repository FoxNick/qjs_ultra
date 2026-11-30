/*
@header({
  searchable: 1,
  filterable: 1,
  quickSearch: 1,
  title: '只音[全版本]',
  lang: 'cat'
})
*/

const host = 'http://wapi.kuwo.cn';
const searchApi = 'https://kuwo.cn/search/searchMusicBykeyWord';

const commonHeaders = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Referer": "https://www.kuwo.cn/",
    "Connection": "Keep-Alive",
    "Accept-Encoding": "gzip"
};

const kuwoHeaders = {
    ...commonHeaders,
    "Cookie": "Hm_lvtcdb524f42f0ce19b169a8071123a4797=1749005756; HMACCOUNT=7400D86664661689; _ga=GA1.2.834396397.1749005756; _gid=GA1.2.607093385.1749005756; Hm_lpvt_cdb524f42f0ce19b169a8071123a4797=1749045577; _ga_ETPBRPM9ML=GS2.2.s1749045564$o3$g1$t1749045595$j29$l0$h0; Hm_Iuvt_cdb524f42f23cer9b268564v7y735ewrq2324=2XyC6cxC5wTf2jcP3W5nECECcjdrDFfN",
    "Secret": "1108f2e127441068eb52f4f779d0d27d3b98c4b972b9d9446aea1febc2c003c201473e73"
};

async function init(cfg) {}

async function home(filter) {
    const classes = [
        { type_id: "playlist", type_name: "热门歌单", type_flag: "0-0-S" },
        { type_id: "artist", type_name: "热门歌手", type_flag: "0-0-S" },
        { type_id: "toplist", type_name: "排行榜", type_flag: "0-0-S" }
    ];

    const filters = {
        playlist: [{
            key: "id",
            name: "歌单分类",
            value: [
                { n: "全部", v: "0" },
                { n: "抖音", v: "2189" },
                { n: "经典", v: "1265" },
                { n: "情歌", v: "2200" },
                { n: "DJ", v: "1" },
                { n: "国风", v: "12" },
                { n: "轻音乐", v: "13" },
                { n: "动漫", v: "6" },
                { n: "网络", v: "2" }
            ]
        }],
        artist: [
            {
                key: "category",
                name: "歌手分类",
                value: [
                    { n: "热门", v: "0" },
                    { n: "华语男", v: "1" },
                    { n: "华语女", v: "2" },
                    { n: "华语组合", v: "3" },
                    { n: "日韩男", v: "4" },
                    { n: "日韩女", v: "5" },
                    { n: "日韩组合", v: "6" },
                    { n: "欧美男", v: "7" },
                    { n: "欧美女", v: "8" },
                    { n: "欧美组合", v: "9" }
                ]
            },
            {
                key: "prefix",
                name: "首字母",
                value: [
                    { n: "热门", v: "" },
                    { n: "A", v: "A" }, { n: "B", v: "B" }, { n: "C", v: "C" }, { n: "D", v: "D" },
                    { n: "E", v: "E" }, { n: "F", v: "F" }, { n: "G", v: "G" }, { n: "H", v: "H" },
                    { n: "I", v: "I" }, { n: "J", v: "J" }, { n: "K", v: "K" }, { n: "L", v: "L" },
                    { n: "M", v: "M" }, { n: "N", v: "N" }, { n: "O", v: "O" }, { n: "P", v: "P" },
                    { n: "Q", v: "Q" }, { n: "R", v: "R" }, { n: "S", v: "S" }, { n: "T", v: "T" },
                    { n: "U", v: "U" }, { n: "V", v: "V" }, { n: "W", v: "W" }, { n: "X", v: "X" },
                    { n: "Y", v: "Y" }, { n: "Z", v: "Z" },
                    { n: "#", v: "0" }
                ]
            }
        ]
    };

    return JSON.stringify({
        class: classes,
        filters: filter ? filters : {}
    });
}

async function homeVod() {
    return JSON.stringify({ list: [] });
}

async function category(tid, pg, filter, extend) {
    let videos = [];
    try {
        if (tid === 'artist') {
            let catId = extend.category || '0';
            let prefix = extend.prefix || '';
            let url = `${host}/api/www/artist/artistInfo?category=${catId}&prefix=${prefix}&pn=${pg}&rn=32`;
            let res = await req(url, { headers: commonHeaders });
            let json = JSON.parse(res.content);
            videos = (json.data?.artistList || []).map(it => ({
                vod_id: 'artist_' + it.id,
                vod_name: it.name,
                vod_pic: it.pic300 || it.pic,
                vod_remarks: '粉丝: ' + (it.artistFans > 10000 ? (it.artistFans / 10000).toFixed(1) + '万' : it.artistFans)
            }));
        } else if (tid === 'playlist') {
            let tagId = extend.id || '0';
            let url = tagId === '0'
                ? `${host}/api/pc/classify/playlist/getRcmPlayList?pn=${pg}&rn=30`
                : `${host}/api/pc/classify/playlist/getTagPlayList?pn=${pg}&rn=30&id=${tagId}`;
            let res = await req(url, { headers: commonHeaders });
            let json = JSON.parse(res.content);
            videos = (json.data?.data || []).map(it => ({
                vod_id: 'playlist_' + it.id,
                vod_name: it.name,
                vod_pic: it.img,
                vod_remarks: '🔥 ' + (it.listencnt > 10000 ? (it.listencnt / 10000).toFixed(1) + '万' : it.listencnt)
            }));
        } else if (tid === 'toplist') {
            let res = await req(`${host}/api/pc/bang/list`, { headers: commonHeaders });
            let json = JSON.parse(res.content);
            let all = [];
            (json.child || []).forEach(g => {
                (g.child || []).forEach(b => all.push(b));
            });
            videos = all.map(it => ({
                vod_id: 'toplist_' + it.sourceid,
                vod_name: it.name,
                vod_pic: it.pic2 || it.pic,
                vod_remarks: it.intro || '排行榜'
            }));
        }
    } catch (e) {}

    return JSON.stringify({
        page: pg,
        pagecount: 99,
        list: videos
    });
}

async function detail(id) {
    let [type, realId] = id.split('_');
    let vod = { vod_id: id };

    try {
        if (type === 'playlist') {
            let res = await req(`${host}/api/www/playlist/playListInfo?pid=${realId}&pn=1&rn=100`, { headers: commonHeaders });
            let json = JSON.parse(res.content);
            let list = json.data?.musicList || [];
            vod.vod_name = json.data?.name || "歌单";
            vod.vod_pic = json.data?.img500 || json.data?.img;
            vod.vod_content = json.data?.info;
            vod.vod_play_from = "酷我歌单";
            vod.vod_play_url = list.map(i =>
                `${(i.name || '').replace(/[$#]/g,'')} [${(i.artist || '').replace(/[$#]/g,'')}]$${i.rid}`
            ).join('#');
        } else if (type === 'toplist') {
            let res = await req(`http://kbangserver.kuwo.cn/ksong.s?from=pc&type=bang&id=${realId}&pn=0&rn=1000`);
            let json = JSON.parse(res.content);
            let list = json.musiclist || [];
            vod.vod_name = json.name || "排行榜";
            vod.vod_pic = json.pic;
            vod.vod_play_from = "酷我榜单";
            vod.vod_play_url = list.map(i =>
                `${(i.name || '').replace(/[$#]/g,'')} [${(i.artist || '').replace(/[$#]/g,'')}]$${i.id}`
            ).join('#');
        } else if (type === 'artist') {
            let infoRes = await req(`${host}/api/www/artist/artist?artistid=${realId}`, { headers: commonHeaders });
            let infoJson = JSON.parse(infoRes.content);
            let info = infoJson.data;
            let musicRes = await req(`${host}/api/www/artist/artistMusic?artistid=${realId}&pn=1&rn=100`, { headers: commonHeaders });
            let musicJson = JSON.parse(musicRes.content);
            let musicList = musicJson.data?.list || [];
            vod.vod_name = info?.name || "歌手";
            vod.vod_pic = info?.pic300 || info?.pic;
            vod.vod_content = info?.info || "暂无简介";
            if (musicList.length > 0) {
                vod.vod_play_from = "热门歌曲";
                vod.vod_play_url = musicList.map(i =>
                    `${(i.name || '').replace(/[$#]/g,'')} [${(i.artist || '').replace(/[$#]/g,'')}]$${i.rid}`
                ).join('#');
            } else {
                vod.vod_play_from = "暂无";
                vod.vod_play_url = "暂无$0";
            }
        } else if (type === 'song') {
            let res = await req(`https://www.kuwo.cn/api/www/music/musicInfo?mid=${realId}&httpsStatus=1`, { headers: kuwoHeaders });
            let json = JSON.parse(res.content);
            if (json.code === 200) {
                let info = json.data || {};
                vod.vod_name = info.name || '歌曲';
                vod.vod_pic = info.pic || '';
                vod.vod_actor = info.artist || '';
                vod.vod_content = info.album || '';
                vod.vod_play_from = '酷我音乐';
                vod.vod_play_url = `${(info.name||'').replace(/[$#]/g,'')} [${(info.artist||'').replace(/[$#]/g,'')}]$${realId}`;
            }
        }
    } catch (e) {}

    return JSON.stringify({ list: [vod] });
}

async function search(wd, quick) {
    if (!wd) return JSON.stringify({ list: [] });
    try {
        let encodedKey = encodeURIComponent(wd);
        let url = `${searchApi}?vipver=1&client=kt&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&mobi=1&issubtitle=1&show_copyright_off=1&pn=0&rn=20&all=${encodedKey}`;
        let res = await req(url, { headers: kuwoHeaders, timeout: 8000 });
        let json = JSON.parse(res.content);

        if (!json.abslist) return JSON.stringify({ list: [] });

        let picPromises = json.abslist.map(song => {
            let rid = (song.MUSICRID || '').replace('MUSIC_', '');
            return getHighQualityPic(rid);
        });
        let pics = await Promise.allSettled(picPromises);

        let d = [];
        json.abslist.forEach((it, idx) => {
            let rid = (it.MUSICRID || '').replace('MUSIC_', '');
            if (!rid) return;
            let name = (it.SONGNAME || '').replace(/&nbsp;/g, ' ');
            let artist = (it.ARTIST || '').replace(/&nbsp;/g, ' ');
            let pic = (pics[idx].status === 'fulfilled' && pics[idx].value) ? pics[idx].value : '';
            d.push({
                vod_name: `${name} - ${artist}`,
                vod_id: `song_${rid}`,
                vod_pic: pic || `http://artistpicserver.kuwo.cn/pic.web?type=rid_pic&pictype=url&size=500&rid=${rid}`,
                vod_remarks: artist,
                type_name: '酷我音乐'
            });
        });

        return JSON.stringify({ list: d });
    } catch (e) {
        return JSON.stringify({ list: [] });
    }
}

async function getHighQualityPic(rid) {
    if (!rid) return '';
    try {
        let url = `https://kuwo.cn/api/www/music/musicInfo?mid=${rid}&httpsStatus=1`;
        let res = await req(url, { headers: kuwoHeaders, timeout: 3000 });
        let data = JSON.parse(res.content);
        if (data.code === 200 && data.data?.pic) {
            return data.data.pic;
        }
    } catch (e) {}
    return '';
}

async function play(flag, id, flags) {
    let result = { parse: 0, jx: 0, header: {} };
    let rid = id;
    if (id.includes('$')) rid = id.split('$').pop();
    rid = rid.replace(/[^0-9]/g, "");

    let qualityList = [
        { name: "无损FLAC", bitrate: "2000", format: "flac" },
        { name: "高品质320K", bitrate: "320", format: "mp3" },
        { name: "标准128K", bitrate: "128", format: "mp3" }
    ];

    let urls = [];
    for (let q of qualityList) {
        try {
            let apiUrl = `https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayer_ar_4.4.2.7_B_nuoweida_vh.apk&type=convert_url_with_sign&rid=${rid}&bitrate=${q.bitrate}&format=${q.format}`;
            let res = await req(apiUrl, { headers: commonHeaders, timeout: 3000 });
            let data = JSON.parse(res.content);
            if (data.code === 200 && data.data && data.data.url) {
                urls.push(q.name);
                urls.push(data.data.url.replace("http://", "https://"));
            }
        } catch (e) {}
    }

    if (urls.length > 0) {
        result.url = urls;

        try {
            let lrcApi = `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${rid}`;
            let lrcRes = await req(lrcApi, { timeout: 3000 });
            let lrcData = JSON.parse(lrcRes.content);
            console.log(lrcData);
            if (lrcData.data?.lrclist) {
                result.lrc = lrcData.data.lrclist.map(it => `[${convertToHMS(it.time)}]${it.lineLyric}`).join('\n');
            }
        } catch (e) {}

        try {
            let picApi = `http://artistpicserver.kuwo.cn/pic.web?type=rid_pic&pictype=url&size=500&rid=${rid}`;
            let picRes = await req(picApi, { timeout: 2000 });
            result.pic = picRes.content.includes("http") ? picRes.content.trim() : picApi;
        } catch (e) {
            result.pic = `http://artistpicserver.kuwo.cn/pic.web?type=rid_pic&pictype=url&size=500&rid=${rid}`;
        }
        result.cover = result.pic;
        result.height = 720;

        result.header = {
            "User-Agent": commonHeaders["User-Agent"],
            "Referer": commonHeaders["Referer"]
        };
    }

    return JSON.stringify(result);
}

export function __jsEvalReturn() {
    return {
        init,
        home,
        homeVod,
        category,
        detail,
        play,
        search
    };
}

function convertToHMS(minutesStr) {
    // 将输入转换为数字类型
    const totalMinutes = Number(minutesStr);
    
    // 验证输入是否为有效数字
    if (isNaN(totalMinutes) || totalMinutes < 0) {
        throw new Error('输入必须为非负的有效数字或数字字符串');
    }
    
    // 计算总秒数（避免浮点数精度问题，采用整数运算）
    const totalSeconds = Math.round(totalMinutes);
    
    // 计算小时数
    const hours = Math.floor(totalSeconds / 3600);
    // 计算剩余的秒数
    const remainingSeconds = totalSeconds % 3600;
    // 计算分钟数
    const minutes = Math.floor(remainingSeconds / 60);
    // 计算剩余的秒数
    const seconds = remainingSeconds % 60;
    
    // 格式化为两位数（不足补零）
    const formatPart = (value) => value.toString().padStart(2, '0');
    
    // 拼接成分:秒.00格式
    return `${formatPart(minutes)}:${formatPart(seconds)}.00`;
}

