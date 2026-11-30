/*
@header({
  searchable: 1,
  filterable: 1,
  quickSearch: 1,
  title: '小汇音乐',
  lang: 'cat'
})
*/

let HOST = 'http://wapi.kuwo.cn';

let headers = {
    'User-Agent': 'okhttp/5.0.0-alpha.14',
    'Host': 'wapi.kuwo.cn',
    'Connection': 'Keep-Alive'
};

let PlayUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36';

async function init(cfg) {}

async function home(filter) {
    let classes = [
        { type_id: 'toplist', type_name: '排行榜' },
        { type_id: 'playlist', type_name: '歌单广场' },
        { type_id: 'artist', type_name: '歌手大全' }
    ];

    let filters = {
        playlist: [{
            key: 'id',
            name: '歌单分类',
            value: [
                { n: '全部', v: '0' }, { n: '抖音', v: '2189' }, { n: '经典', v: '1265' },
                { n: '开车', v: '376' }, { n: 'DJ', v: '168' }, { n: '流行', v: '393' },
                { n: '华语', v: '37' }, { n: '伤感', v: '146' }, { n: '轻音乐', v: '173' },
                { n: '网络', v: '621' }
            ]
        }],
        artist: [
            {
                key: 'category',
                name: '歌手分类',
                value: [
                    { n: '热门', v: '0' }, { n: '华语男', v: '1' }, { n: '华语女', v: '2' },
                    { n: '华语组合', v: '3' }, { n: '日韩男', v: '4' }, { n: '日韩女', v: '5' },
                    { n: '日韩组合', v: '6' }, { n: '欧美男', v: '7' }, { n: '欧美女', v: '8' },
                    { n: '欧美组合', v: '9' }
                ]
            },
            {
                key: 'prefix',
                name: '首字母',
                value: [
                    { n: '热门', v: '' }, { n: 'A', v: 'A' }, { n: 'B', v: 'B' }, { n: 'C', v: 'C' },
                    { n: 'D', v: 'D' }, { n: 'E', v: 'E' }, { n: 'F', v: 'F' }, { n: 'G', v: 'G' },
                    { n: 'H', v: 'H' }, { n: 'I', v: 'I' }, { n: 'J', v: 'J' }, { n: 'K', v: 'K' },
                    { n: 'L', v: 'L' }, { n: 'M', v: 'M' }, { n: 'N', v: 'N' }, { n: 'O', v: 'O' },
                    { n: 'P', v: 'P' }, { n: 'Q', v: 'Q' }, { n: 'R', v: 'R' }, { n: 'S', v: 'S' },
                    { n: 'T', v: 'T' }, { n: 'U', v: 'U' }, { n: 'V', v: 'V' }, { n: 'W', v: 'W' },
                    { n: 'X', v: 'X' }, { n: 'Y', v: 'Y' }, { n: 'Z', v: 'Z' }, { n: '#', v: '0' }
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
    let url = 'http://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?pn=1&rn=30&order=hot';
    let res = await req(url, { headers });
    let data = JSON.parse(res.text || res.content || '{}');
    let list = (data.data?.data || []).map(it => ({
        vod_id: `playlist$${it.id}`,
        vod_name: it.name || '',
        vod_pic: it.img || '',
        vod_remarks: `播放:${it.listencnt || 0}`
    }));
    return JSON.stringify({ list });
}

async function category(tid, pg, filter, extend) {
    pg = parseInt(pg || 1);
    let videos = [];
    if (tid === 'toplist') {
        let url = 'http://wapi.kuwo.cn/api/pc/bang/list';
        let res = await req(url, { headers });
        let data = JSON.parse(res.text || res.content || '{}');
        let getBang = (arr) => {
            arr.forEach(it => {
                if (it.child && it.child.length > 0) {
                    getBang(it.child);
                } else if (it.id && it.name) {
                    videos.push({
                        vod_id: `toplist$${it.sourceid || it.id}`,
                        vod_name: it.name,
                        vod_pic: it.pic2 || it.pic5 || it.pic || '',
                        vod_remarks: it.info || ''
                    });
                }
            });
        };
        getBang(data.child || []);
        return JSON.stringify({ page: 1, pagecount: 1, limit: videos.length, total: videos.length, list: videos });
    }
    if (tid === 'playlist') {
        let id = extend.id || '0';
        let url = id === '0' ? `http://wapi.kuwo.cn/api/pc/classify/playlist/getRcmPlayList?pn=${pg}&rn=30&order=hot` : `http://wapi.kuwo.cn/api/pc/classify/playlist/getTagPlayList?pn=${pg}&rn=30&id=${id}`;
        let res = await req(url, { headers });
        let data = JSON.parse(res.text || res.content || '{}');
        (data.data?.data || []).forEach(it => {
            videos.push({
                vod_id: `playlist$${it.id}`,
                vod_name: it.name || '',
                vod_pic: it.img || it.pic || '',
                vod_remarks: `播放:${it.listencnt || 0}`
            });
        });
        return JSON.stringify({ page: pg, pagecount: pg + 1, limit: 30, total: 9999, list: videos });
    }
    if (tid === 'artist') {
        let url = `http://wapi.kuwo.cn/api/www/artist/artistInfo?category=${extend.category || '0'}&prefix=${extend.prefix || ''}&pn=${pg}&rn=32`;
        let res = await req(url, { headers });
        let data = JSON.parse(res.text || res.content || '{}');
        (data.data?.artistList || []).forEach(it => {
            videos.push({
                vod_id: `artist$${it.id}`,
                vod_name: it.name || '',
                vod_pic: it.pic300 || it.pic || '',
                vod_remarks: `单曲:${it.musicNum || 0}`
            });
        });
        return JSON.stringify({ page: pg, pagecount: pg + 1, limit: 32, total: 9999, list: videos });
    }
    return JSON.stringify({ page: pg, list: [] });
}

async function detail(id) {
    let realId = id.split('$')[1];
    let vod = { vod_id: id, vod_play_from: '小汇音乐' };
    let playlist = [];
    let mobileHeaders = { 'User-Agent': 'okhttp/5.0.0-alpha.14' };

    if (id.startsWith('toplist$')) {
        let infoUrl = `http://mobilebasedata.kuwo.cn/basedata.s?type=get_bang_info_m&id=${realId}`;
        let listUrl = `http://kbangserver.kuwo.cn/ksong.s?from=pc&type=bang&id=${realId}&pn=0&rn=500`;
        let [infoRes, listRes] = await Promise.all([req(infoUrl, { headers: mobileHeaders }), req(listUrl, { headers: mobileHeaders })]);
        let info = JSON.parse(infoRes.text || infoRes.content || '{}').bang_data || {};
        let list = JSON.parse(listRes.text || listRes.content || '{}').musiclist || [];
        vod.vod_name = info.name;
        vod.vod_pic = info.big_pic || info.pic || '';
        vod.vod_remarks = info.intro || '';
        playlist = list.map(m => `${m.artist}-${m.name}$${m.id}&&${vod.vod_pic}`);
    } else if (id.startsWith('playlist$')) {
        let infoUrl = `https://mobilebasedata.kuwo.cn/basedata.s?type=get_songlist_info2&prod=0&id=${realId}`;
        let listUrl = `https://mobilist.kuwo.cn/list.s?type=songlist&id=${realId}&pn=0&rn=500`;
        let [infoRes, listRes] = await Promise.all([req(infoUrl, { headers: mobileHeaders }), req(listUrl, { headers: mobileHeaders })]);
        let info = JSON.parse(infoRes.text || infoRes.content || '{}').sl_data || {};
        let list = JSON.parse(listRes.text || listRes.content || '{}').data?.musiclist || [];
        vod.vod_name = info.title;
        vod.vod_pic = info.big_pic || info.pic || '';
        vod.vod_remarks = info.desc || '';
        playlist = list.map(m => `${m.artist}-${m.name}$${m.rid}&&${m.img || vod.vod_pic}`);
    } else if (id.startsWith('artist$')) {
        let infoUrl = `http://wapi.kuwo.cn/api/www/artist/artist?artistid=${realId}`;
        let listUrl = `http://wapi.kuwo.cn/api/www/artist/artistMusic?artistid=${realId}&pn=1&rn=100`;
        let [infoRes, listRes] = await Promise.all([req(infoUrl, { headers }), req(listUrl, { headers })]);
        let info = JSON.parse(infoRes.text || infoRes.content || '{}').data || {};
        let list = JSON.parse(listRes.text || listRes.content || '{}').data?.list || [];
        vod.vod_name = info.name;
        vod.vod_pic = info.pic300 || info.pic || '';
        
        // ==================== 完善歌手详情数据 ====================
        let remarks = [];
        if (info.gener) remarks.push(`性别:${info.gener}`);
        if (info.country) remarks.push(`地区:${info.country}`);
        if (info.musicNum) remarks.push(`单曲:${info.musicNum}`);
        if (info.albumNum) remarks.push(`专辑:${info.albumNum}`);
        vod.vod_remarks = remarks.join(' | ');
        
        if (info.info) {
            vod.vod_content = info.info.replace(/&nbsp;/g, ' ');
        }
        // =========================================================

        playlist = list.map(m => `${m.artist}-${m.name}$${m.musicrid.replace('MUSIC_', '')}&&${m.pic120 || vod.vod_pic}`);
    }

    vod.vod_play_url = playlist.join('#');
    return JSON.stringify({ list: [vod] });
}

async function search(wd, quick) {

    let ft = 'music';
    let keyword = wd.trim();

    if (keyword.startsWith('歌手:')) {
        ft = 'artist';
        keyword = keyword.replace('歌手:', '').trim();
    }
    else if (keyword.startsWith('歌单:')) {
        ft = 'playlist';
        keyword = keyword.replace('歌单:', '').trim();
    }

    let url = `https://search.kuwo.cn/r.s?client=kt&pn=0&rn=30&all=${encodeURIComponent(keyword)}&vipver=1&ft=${ft}&encoding=utf8&rformat=json&mobi=1`;

    let response = await req(url, {
        headers: {
            'User-Agent': PlayUA || 'Mozilla/5.0',
            'Referer': 'https://www.kuwo.cn/'
        }
    });

    let data = {};

    try {
        data = JSON.parse(response.text || response.content || '{}');
    } catch (e) {}

    let abslist = data.abslist || [];
    let videos = [];

    // ================= 歌手 =================
    if (ft === 'artist') {

        abslist.forEach(it => {

            let artistId =
                it.ARTISTID ||
                it.DC_TARGETID ||
                '';

            if (!artistId) return;

            let pic =
                it.hts_PICPATH ||
                '';

            if (!pic && it.PICPATH) {
                let base =
                    data.BASEPICPATH ||
                    'https://img4.kuwo.cn/star/starheads/';

                pic = base + it.PICPATH;
            }

            videos.push({
                vod_id: `artist$${artistId}`,
                vod_name: it.ARTIST || '',
                vod_pic: String(pic).replace('http://', 'https://'),
                vod_remarks: `单曲:${it.SONGNUM || 0} MV:${it.MVNUM || 0}`
            });
        });
    }

    // ================= 歌单 =================
    else if (ft === 'playlist') {

        abslist.forEach(it => {

            let pid =
                it.playlistid ||
                it.id ||
                it.DC_TARGETID ||
                '';

            if (!pid) return;

            let pic =
                it.hts_img ||
                it.hts_pic ||
                it.pic ||
                '';

            videos.push({
                vod_id: `playlist$${pid}`,
                vod_name:
                    it.name ||
                    it.NAME ||
                    '',
                vod_pic: String(pic).replace('http://', 'https://'),
                vod_remarks:
                    `歌单:${it.songnum || it.total || 0}首`
            });
        });
    }

    // ================= 单曲 =================
    else {

        abslist.forEach(it => {

            let rid =
                it.MUSICRID ||
                it.musicrid ||
                it.DC_TARGETID ||
                '';

            rid = String(rid).replace('MUSIC_', '');

            if (!rid) return;

            let pic =
                it.hts_MVPIC ||
                it.MVPIC ||
                it.web_albumpic_short ||
                '';

            if (pic.includes('wmvpic')) {
                pic = pic.replace(
                    'wmvpic',
                    'star/albumcover'
                );
            }

            if (pic && !pic.startsWith('http')) {
                pic =
                    'https://img4.kuwo.cn/star/albumcover/' +
                    pic;
            }

            videos.push({
                vod_id: `MUSIC_${rid}`,
                vod_name:
                    it.SONGNAME ||
                    it.NAME ||
                    '',
                vod_pic:
                    String(pic).replace('http://', 'https://'),
                vod_remarks:
                    `${it.ARTIST || ''}${it.ALBUM ? ' · ' + it.ALBUM : ''}`
            });
        });
    }

    return JSON.stringify({
        list: videos
    });
}

async function play(flag, id, flags) {
    let parts = id.split('&&');
    let firstPart = parts[0] || '';
    let firstParts = firstPart.split('$');
    let songId = firstParts.length > 1 ? firstParts[firstParts.length - 1] : firstPart;

    songId = songId.replace('MUSIC_', '');
    let picUrl = (parts[1] || parts[2] || '').replace('/120/', '/500/');

    async function getUrl(rid, br) {
        let api = `http://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayerhd_ar_4.3.0.8_tianbao_T1A_qirui.apk&type=convert_url_with_sign&rid=${rid}&br=${br}`;

        try {
            let res = await req(api, {
                headers: {
                    'User-Agent': PlayUA,
                    'Referer': 'https://www.kuwo.cn/'
                }
            });

            let data = JSON.parse(res.text || res.content || '{}');
            return data?.data?.url?.trim() || '';
        } catch (e) {
            return '';
        }
    }

    async function getLyric(rid) {
        try {
            let url = `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${rid}`;
            let res = await req(url, {
                headers: {
                    'User-Agent': PlayUA,
                    'Referer': 'https://www.kuwo.cn/'
                }
            });

            let json = JSON.parse(res.text || res.content || '{}');
            let lrclist = json?.data?.lrclist;

            if (!lrclist) return '';

            return lrclist.map(item => {
                let time = +item.time;
                let min = Math.floor(time / 60).toString().padStart(2, '0');
                let sec = Math.floor(time % 60).toString().padStart(2, '0');
                let ms = Math.floor((time % 1) * 100).toString().padStart(2, '0');
                return `[${min}:${sec}.${ms}]${item.lineLyric}`;
            }).join('\n');
        } catch (e) {
            return '';
        }
    }

    let playUrl =
        await getUrl(songId, '320kmp3') ||
        await getUrl(songId, '128kmp3') ||
        `https://antiserver.kuwo.cn/anti.s?type=convert_url&rid=${songId}&format=mp3&response=url`;

    let lrc = await getLyric(songId);

    return JSON.stringify({
        parse: 0,
        url: playUrl,
        pic: picUrl,
        cover: picUrl,
        header: {
            'User-Agent': PlayUA,
            'Referer': 'https://www.kuwo.cn/'
        },
        lrc: lrc
    });
}

async function proxy(segments, headers) {
    return [200, 'text/plain', 'OK'];
}

export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        detail: detail,
        play: play,
        search: search
    };
}