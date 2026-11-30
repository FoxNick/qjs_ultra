/*
@header({
  searchable: 1,
  filterable: 1,
  quickSearch: 1,
  title: '爱玩音乐',
  '类型': '音乐',
  lang: 'ds'
})
*/

var rule = {
    类型: '音乐',
    title: '爱玩音乐',
    host: 'https://www.22a5.com',
    url: '/fyclass/fyfilter-fypage/',
    class_name: '电台&歌单&专辑&歌手&高清MV&新歌榜&TOP榜单',
    class_url: '/radiolist/index.html&/playtype/index.html&/albumlist/index.html&/singerlist/index/index/index/index.html&/mvlist/huayu.html&/list/new.html&/list/top.html',
    searchUrl: '/so/**/fypage.html',
    searchable: 1,
    quickSearch: 1,
    filterable: 1,
    filter: {
        "/radiolist/index.html": [{ key: "id", name: "分类", value: [{ "n": "最新", "v": "index" }, { "n": "最热", "v": "hot" }, { "n": "有声小说", "v": "novel" }, { "n": "相声", "v": "xiangyi" }, { "n": "音乐", "v": "music" }, { "n": "情感", "v": "emotion" }, { "n": "国漫", "v": "game" }, { "n": "影视", "v": "yingshi" }, { "n": "脱口秀", "v": "talkshow" }, { "n": "历史", "v": "history" }, { "n": "儿童", "v": "children" }, { "n": "教育", "v": "education" }, { "n": "八卦", "v": "gossip" }, { "n": "推理", "v": "tuili" }, { "n": "头条", "v": "headline" }] }],
        "/singerlist/index/index/index/index.html": [
            { "key": "area", "name": "地区", "value": [{ "n": "全部", "v": "index" }, { "n": "华语", "v": "huayu" }, { "n": "欧美", "v": "oumei" }, { "n": "韩国", "v": "hanguo" }, { "n": "日本", "v": "ribrn" }] },
            { "key": "sex", "name": "性别", "value": [{ "n": "全部", "v": "index" }, { "n": "男", "v": "male" }, { "n": "女", "v": "girl" }, { "n": "组合", "v": "band" }] },
            { "key": "genre", "name": "流派", "value": [{ "n": "全部", "v": "index" }, { "n": "流行", "v": "liuxing" }, { "n": "电子", "v": "dianzi" }, { "n": "摇滚", "v": "yaogun" }, { "n": "嘻哈", "v": "xiha" }, { "n": "R&B", "v": "rb" }, { "n": "民谣", "v": "minyao" }, { "n": "爵士", "v": "jueshi" }, { "n": "古典", "v": "gudian" }] },
            { "key": "char", "name": "字母", "value": [{ "n": "全部", "v": "index" }, { "n": "A", "v": "a" }, { "n": "B", "v": "b" }, { "n": "C", "v": "c" }, { "n": "D", "v": "d" }, { "n": "E", "v": "e" }, { "n": "F", "v": "f" }, { "n": "G", "v": "g" }, { "n": "H", "v": "h" }, { "n": "I", "v": "i" }, { "n": "J", "v": "j" }, { "n": "K", "v": "k" }, { "n": "L", "v": "l" }, { "n": "M", "v": "m" }, { "n": "N", "v": "n" }, { "n": "O", "v": "o" }, { "n": "P", "v": "p" }, { "n": "Q", "v": "q" }, { "n": "R", "v": "r" }, { "n": "S", "v": "s" }, { "n": "T", "v": "t" }, { "n": "U", "v": "u" }, { "n": "V", "v": "v" }, { "n": "W", "v": "w" }, { "n": "X", "v": "x" }, { "n": "Y", "v": "y" }, { "n": "Z", "v": "z" }] }
        ],
        "/mvlist/huayu.html": [{ "key": "id", "name": "类型", "value": [{ "n": "华语精选", "v": "huayu" }, { "n": "日韩精选", "v": " rihan" }, { "n": "欧美精选", "v": "oumei" }] }]
    },
    headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        'Referer': 'https://www.22a5.com/'
    },
    timeout: 5000,
    play_parse: true,

    _abs: (url) => {
        if (!url || typeof url !== 'string') return '';
        return url.startsWith('http') ? url : `https://www.22a5.com${url.startsWith('/') ? url : '/' + url}`;
    },

    _clean: (text) => (text || '').replace(/(爱玩音乐网|视频下载说明|视频下载地址|www\.2t58\.com|MP3免费下载|LRC歌词下载|全部歌曲|\[第\d+页\]|刷新|每日推荐|最新|热门|推荐|MV|高清|无损)/gi, '').trim(),

    _get_items: function(html, pdfa, pd, pdfh) {
        if (typeof html !== 'string') return [];
        const selectors = ['.video_list li', '.play_list li', '.pic_list li', '.singer_list li', '.ali li', '.layui-row li', '.base_l li', '.list li', '.item li'];
        let items = [];
        for (let sel of selectors) {
            let list = pdfa(html, sel) || [];
            if (list.length === 0) continue;
            for (let it of list) {
                let href = pd(it, 'a&&href');
                if (!href || href === '/' || /(\/user\/|\/login\/|javascript)/.test(href)) continue;
                let title = this._clean(pdfh(it, '.name&&Text') || pd(it, 'a&&title') || pd(it, 'a&&Text'));
                if (!title) continue;
                let img_src = pd(it, 'img&&data-original') || pd(it, 'img&&data-src') || pd(it, 'img&&src');
                let pic_url = this._abs((img_src || '').replace('120', '500'));
                
                items.push({
                    title: title,
                    url: this._abs(href),
                    pic_url: pic_url,
                    desc: ''
                });
            }
        }
        return items;
    },

    推荐: async function() {
        return [];
    },

    一级: async function(tid, pg, filter, extend) {
        let page = pg || 1;
        let url = tid.replace(/\/\//g, '/').replace('/fyfilter-1/', '');
        if (/\/singerlist\//.test(tid)) {
            let p = tid.split('/');
            if (p.length >= 2) {
                let area = extend.area || p[2] || 'index';
                let sex = extend.sex || p[3] || 'index';
                let genre = extend.genre || p[4] || 'index';
                let char = extend.char || 'index';
                url = `/${p[1]}/${area}/${sex}/${genre}/${char}.html`;
            }
        }

        if (extend.id && !['index', 'top'].includes(extend.id)) {
            url = url.replace(/(\w+)\.html$/, extend.id + '.html');
        }

        if (page > 1) {
            let sep = /(\/singerlist\/|\/radiolist\/|\/mvlist\/|\/playtype\/|\/list\/)/.test(url) ? '/' : '_';
            url = url.replace(/(_\d+|\/\d+)?\.html$/, `${sep}${page}.html`);
        }
        
        let finalUrl = this._abs(url);
        let response = await req(finalUrl);
        return setResult(this._get_items(response.content || response, this.pdfa, this.pd, this.pdfh));
    },

    搜索: async function(wd, quick, pg) {
        let page = pg || 1;
        let url = this._abs(`/so/${encodeURIComponent(wd)}/${page}.html`);
        let response = await req(url);
        return setResult(this._get_items(response.content || response, this.pdfa, this.pd, this.pdfh));
    },

    二级: async function(ids) {
        const { pdfa, pdfh, pd } = this;
        let url = (Array.isArray(ids) ? ids[0] : ids).replace(/[` ]/g, '');
        url = this._abs(url);
        let html = (await req(url)).content;
        let cover = this._abs(pdfh(html, 'meta[property="og:image"]&&content') || pd(html, '.djpg img&&src') || pd(html, '.pic img&&src') || pd(html, '.djpic img&&src') || pd(html, 'img&&src'));
        let vod = {
            vod_name: this._clean(pdfh(html, 'h1&&Text') || pdfh(html, 'title&&Text') || '未知标题'),
            vod_pic: cover,
            vod_play_from: '爱玩音乐',
            vod_content: pdfh(html, '.content&&Text,.desc&&Text,.intro&&Text') || '',
            vod_remarks: ''
        };
        
        let play_list = [];
        let makeId = (u, lrc = '') => `${u}|||${cover}|||${lrc}`;
        let getLrcLink = (link) => {
            let match = link.match(/\/(song|mp3|radio|radiolist|radioplay)\/([^/]+)\.html/);
            return match ? this._abs(`/plug/down.php?ac=music&lk=lrc&id=${match[2]}`) : '';
        };

        if (/\/(video|mp4)\/([^/]+)\.html/.test(url)) {
            let vid = url.match(/\/(video|mp4)\/([^/]+)\.html/)[2];
            let qualities = [{ name: '蓝光', q: '1080' }, { name: '超清', q: '720' }, { name: '高清', q: '480' }];
            qualities.forEach(q => {
                play_list.push(`${q.name}$${makeId(this._abs(`/plug/down.php?ac=vplay&id=${vid}&q=${q.q}`))}`);
            });
        } 

        else {
            let items = pdfa(html, '.play_list&&li') || [];
            if (!items.length) items = pdfa(html, '.song_list&&li') || [];
            if (!items.length) items = pdfa(html, '.music_list&&li') || [];
            if (!items.length) items = pdfa(html, 'ul&&li') || [];
            if (items.length === 0 && /\/(song|mp3|radio|radiolist|radioplay)\//.test(url)) {
                play_list.push(`播放$${makeId(url, getLrcLink(url))}`);
            } 
            else {
                items.forEach(it => {
                    let a = pd(it, 'a&&href');
                    if (!a) return;
                    if (/\/(song|mp3|radio|radiolist|radioplay|video|mp4)\//.test(a)) {
                        let title = this._clean(pdfh(it, '.name&&Text') || pd(it, 'a&&Text') || '未知标题');
                        play_list.push(`${title}$${makeId(this._abs(a), getLrcLink(a))}`);
                    }
                });
            }
        }
        vod.vod_play_url = play_list.join('#');
        return vod;
    },

    lazy: async function(flag, id, flags) {
        let [url, pic, lrcUrl] = id.split('|||');
        url = (url || '').replace(/@.+$/, '').trim();
        let apiHeaders = {
            'Referer': this.host + '/',
            'User-Agent': this.headers['User-Agent']
        };

        let playUrl = '';
        let isVideo = url.includes('down.php') && url.includes('ac=vplay');

        if (isVideo) {
            let res = await req(url, { method: 'GET', redirect: 0, headers: apiHeaders });
            playUrl = res.headers.Location || res.headers.location || this._process_api_response(res);
        }

        else if (/\/(song|mp3|radio|radiolist|radioplay)\/([^/]+)\.html/.test(url)) {
            let mid = url.match(/\/([^/]+)\.html/)[1];
            let res = await req(this._abs('/js/play.php'), {
                method: 'POST',
                headers: {
                    ...apiHeaders,
                    'X-Requested-With': 'XMLHttpRequest',
                    'Content-Type': 'application/x-www-form-urlencoded'
                },
                data: { id: mid, type: 'music' }
            });
            playUrl = this._process_api_response(res);
        }

        let finalUrl = this._abs(playUrl || url);
        let playerHeaders = {
            'User-Agent': apiHeaders['User-Agent'],
            ...(finalUrl.includes('22a5.com') && { 'Referer': apiHeaders['Referer'] })
        };

        if (isVideo) {
            return { parse: 0, url: finalUrl, header: playerHeaders };
        }

        let lrcData = '';
        if (lrcUrl) {
            try {
                let lrcRes = await req(lrcUrl, { headers: apiHeaders });
                let content = typeof lrcRes === 'object' ? lrcRes.content : lrcRes;
                if (typeof content === 'string' && content.includes('[') && content.includes(']')) {
                    lrcData = content;
                }
            } catch {}
        }

        return {
            parse: 0,
            url: finalUrl,
            header: playerHeaders,
            lrc: lrcData,
            pic: pic || '',
            cover: pic || '',
            height: 720
        };
    },

    _process_api_response: (res) => {
        if (!res) return '';
        const content = typeof res === 'object' ? res.content : res;
        const trimmed = content.trim();
        let json;
        try { json = JSON.parse(content); } catch {} 
        
        return json?.url ? json.url.replace(/\\\//g, '/') : (trimmed.startsWith('http') ? trimmed : '');
    }
};