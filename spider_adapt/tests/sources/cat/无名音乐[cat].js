import { Crypto, load, _ } from 'assets://js/lib/cat.js';

let siteUrl = 'http://www.mvmp3.com';
let siteKey = '';
let siteType = 0;
let headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Upgrade-Insecure-Requests': '1',
    'Referer': siteUrl + '/',
    'Cookie': ''
};

function aesDecrypt(encryptedBase64, keyStr, ivStr) {
    try {
        const ciphertext = Crypto.enc.Base64.parse(encryptedBase64);
        const keyUtf8 = Crypto.enc.Utf8.parse(keyStr);
        const ivUtf8 = Crypto.enc.Utf8.parse(ivStr);
        const decrypted = Crypto.AES.decrypt({ ciphertext: ciphertext }, keyUtf8, {
            iv: ivUtf8,
            mode: Crypto.mode.CBC,
            padding: Crypto.pad.Pkcs7
        });
        return decrypted.toString(Crypto.enc.Utf8);
    } catch (e) {
        return '';
    }
}

function updateCookies(resHeaders) {
    if (!resHeaders) return;
    let setCookies = resHeaders['set-cookie'] || resHeaders['Set-Cookie'];
    if (!setCookies) return;
    
    let cookieArr = Array.isArray(setCookies) ? setCookies : [setCookies];
    let cookieObj = {};
    
    let currentCookie = headers['Cookie'] || headers['cookie'] || '';
    if (currentCookie) {
        currentCookie.split(';').forEach(c => {
            let parts = c.split('=');
            if (parts.length >= 2) cookieObj[parts[0].trim()] = parts.slice(1).join('=').trim();
        });
    }
    
    cookieArr.forEach(c => {
        let match = c.match(/^([^=]+)=([^;]+)/);
        if (match) {
            cookieObj[match[1].trim()] = match[2].trim();
        }
    });
    
    headers['Cookie'] = Object.keys(cookieObj).map(k => `${k}=${cookieObj[k]}`).join('; ');
    if (headers['cookie']) delete headers['cookie'];
}

async function request(reqUrl, postData, get) {
    let res = await req(reqUrl, {
        method: get ? 'get' : 'post',
        headers: headers,
        data: postData || {},
        postType: get ? '' : 'form',
        redirect: 1
    });

    updateCookies(res.headers);

    if (res.content && res.content.includes('name="csrf_token"') && res.content.includes('human_check')) {
        let tokenMatch = res.content.match(/name="csrf_token"\s+value="([^"]+)"/i);
        if (tokenMatch) {
            let csrfToken = tokenMatch[1];
            
            let verifyRes = await req(siteUrl + '/', {
                method: 'post',
                headers: Object.assign({}, headers, {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'Origin': siteUrl
                }),
                data: {
                    csrf_token: csrfToken,
                    human_check: 'on'
                },
                postType: 'form',
                redirect: 1
            });
            
            updateCookies(verifyRes.headers);
            
            if (reqUrl === siteUrl || reqUrl === siteUrl + '/') {
                return verifyRes.content;
            } else {
                let retryRes = await req(reqUrl, {
                    method: get ? 'get' : 'post',
                    headers: headers,
                    data: postData || {},
                    postType: get ? '' : 'form',
                    redirect: 1
                });
                updateCookies(retryRes.headers);
                return retryRes.content;
            }
        }
    }
    return res.content;
}

function getHdPic(src) {
    if (!src) return '';
    let hdUrl = src.replace('/120/', '/400/');
    return hdUrl + '@Referer=http://c1.kgimg.com/';
}

async function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
}

async function home(filter) {
    let classes = [
        { type_id: 'list/top', type_name: 'TOP榜单' },
        { type_id: 'singers/index', type_name: '原创歌手' },
        { type_id: 'gdlist/index', type_name: '音乐歌单' },
        { type_id: 'mvlist/top', type_name: '高清MV' }
    ];
    let filterObj = genFilterObj();
    return JSON.stringify({
        class: classes,
        filters: filterObj
    });
}

async function homeVod() {
    let videos = await getVideos(siteUrl, 'div.play_list > ul > li');
    return JSON.stringify({
        list: videos,
    });
}

async function category(tid, pg, filter, extend) {
    let url = siteUrl;
    if (tid === 'singers/index') {
        let region = extend.region || 'index';
        let gender = extend.gender || 'index';
        url += `/singers/${region}/${gender}/${pg}.html`;
    } else if (tid.startsWith('list/')) {
        let listType = extend.type || 'list/top';
        url += `/${listType}/${pg}.html`;
    } else if (tid.startsWith('gdlist/')) {
        let gdType = extend.type || 'gdlist/index';
        url += `/${gdType}/${pg}.html`;
    } else if (tid.startsWith('mvlist/')) {
        url += `/mvlist/top/${pg}.html`;
    }
    let videos = await getVideos(url, 'ul > li:has(.pic)');
    return JSON.stringify({
        list: videos,
    });
}

async function detail(id) {
    try {
        let extraId = '';
        if (id.includes('||')) {
            let parts = id.split('||');
            id = parts[0];
            extraId = parts[1];
        }

        let baseUrl = siteUrl + id;
        let html = await request(baseUrl, null, true);
        let $ = load(html);
        let title = $('div.list_r h1').text().trim() || $('div.popup-body li').first().text().replace('歌曲名称：', '').trim();
        let pic = getHdPic($('div.pic img').attr('src'));
        let content = $('div.info p').text().trim() || $('div.info').text().trim();
        let director = $('div.singer_info h1').text().trim();
        let playListMp3 = [];
        let playListMp4 = [];
        let songPicArr = [];
        let mvPicArr = [];
        let currentLi = $(`li:has(a[href="${id}"])`);
        let selfMp3 = '';
        let selfMp4 = '';
        
        if (currentLi.length > 0) {
            selfMp3 = currentLi.find('a[href*="/mp3/"], a[href*="/share/"]').first().attr('href') || '';
            selfMp4 = currentLi.find('a.mv[href*="/mp4/"], a[href*="/mp4/"]').first().attr('href') || '';
        }

        if (!selfMp4 && extraId.includes('/mp4/')) selfMp4 = extraId;
        if (!selfMp3 && (extraId.includes('/mp3/') || extraId.includes('/share/'))) selfMp3 = extraId;

        let isSingerPage = id.includes('/singer/');
        let pageUrls = [baseUrl];
        if (isSingerPage) {
            let match = id.match(/\/singer\/(\d+)\/(\d+)\.html/);
            if (match) {
                let singerId = match[1];
                for (let p = 2; p <= 10; p++) {
                    pageUrls.push(`${siteUrl}/singer/${singerId}/${p}.html`);
                }
            }
        }
        
        for (let i = 0; i < pageUrls.length; i++) {
            let pageHtml = i === 0 ? html : await request(pageUrls[i], null, true);
            if (!pageHtml) continue;
            let $page = i === 0 ? $ : load(pageHtml);
            $page('ul > li').each((idx, n) => {
                let mp3Link = $page(n).find('a[href*="/mp3/"], a[href*="/share/"]').first().attr('href');
                let mp4Link = $page(n).find('a.mv[href*="/mp4/"], a[href*="/mp4/"]').first().attr('href');
                let songPic = $page(n).find('.pic img').attr('src') || '';
                if ((mp3Link && mp3Link === selfMp3) || (mp4Link && mp4Link === selfMp4)) {
                    return; 
                }
                let name = $page(n).find('.name a.url, .name a[target="ilingku_play"], .name a[target="_mp3"]').first().text().trim() || $page(n).find('.name').text().trim();
                if (name) {
                    name = name.replace(/\n/g, '').trim();
                    if (mp3Link) {
                        playListMp3.push(name + '$' + mp3Link);
                        songPicArr.push(getHdPic(songPic));
                    }
                    if (mp4Link) {
                        playListMp4.push(name + ' MV$' + mp4Link);
                        mvPicArr.push(getHdPic(songPic));
                    }
                }
            });
        }
        
        if (id.includes('/mp3/') || id.includes('/share/')) {
            playListMp3.unshift('原曲播放$' + id);
            songPicArr.unshift(pic);
            if (selfMp4) {
                playListMp4.unshift('原曲MV$' + selfMp4);
                mvPicArr.unshift(pic);
            }
        } else if (id.includes('/mp4/')) {
            playListMp4.unshift('原曲MV$' + id);
            mvPicArr.unshift(pic);
            if (selfMp3) {
                playListMp3.unshift('原曲播放$' + selfMp3);
                songPicArr.unshift(pic);
            }
        }
        
        let playFroms = [];
        let playUrls = [];
        let playPics = [];
        
        if (playListMp3.length > 0) {
            playFroms.push('无名音乐');
            playUrls.push(playListMp3.join('#'));
            playPics.push(songPicArr.join('#'));
        }
        if (playListMp4.length > 0) {
            playFroms.push('高清MV');
            playUrls.push(playListMp4.join('#'));
            playPics.push(mvPicArr.join('#'));
        }
        
        const video = {
            vod_id: id,
            vod_name: title,
            vod_pic: pic,
            vod_director: director,
            vod_content: content,
            vod_play_from: playFroms.join('$$$'),
            vod_play_url: playUrls.join('$$$'),
            vod_play_pic: playPics.join('$$$'),
            vod_play_pic_ratio: 1.0
        };
        return JSON.stringify({ list: [video] });
    } catch (e) {}
    return null;
}

async function search(wd, quick, pg) {
    let url = siteUrl + '/so.php?wd=' + encodeURIComponent(wd) + '&page=' + (pg || 1);
    let videos = await getVideos(url, 'div.play_list > ul > li');
    return JSON.stringify({
        list: videos,
    });
}

async function play(flag, id, flags) {
    let playUrl = id.startsWith('http') ? id : siteUrl + (id.startsWith('/') ? '' : '/') + id;
    let result = { parse: 0, url: playUrl, header: {}, lrc: '', cover: '', height: 480 };
    try {
        let midMatch = playUrl.match(/\/([^\/]+)\.html/);
        if (midMatch) {
            let mid = midMatch[1];
            if (playUrl.includes('/mp3/') || flag === '无名音乐') {
                let apiRes = await req(siteUrl + '/style/js/play.php', {
                    method: 'post',
                    data: { id: mid, type: 'dance' },
                    postType: 'form',
                    headers: headers
                });
                if (apiRes && apiRes.content) {
                    let json = JSON.parse(apiRes.content);
                    if (json) {
                        if (json.url || json.data) result.url = json.url || json.data;
                        if (json.pic) {
                            result.cover = getHdPic(json.pic);
                            result.pic = getHdPic(json.pic);
                        }
                        if (json.lrc) {
                            let titleStr = (json.name && json.singer) ? `${json.name} - ${json.singer}` : (json.title || json.name || '').trim();
                            result.lrc = json.lrc.replace(/\[00:00\.00\]无名音乐网 www\.mvmp3\.com \s*\n?/, `[00:00.00]无名音乐网${titleStr} \n`);
                            result.sub = result.lrc;
                        }
                        result.height = 480;
                    }
                }
            }
            else if (playUrl.includes('/mp4/') || flag === '高清MV') {
                let apiContent = await request(siteUrl + '/style/js/play.php', { id: mid, type: 'mp4' }, false);
                if (apiContent) {
                    let json = JSON.parse(apiContent);
                    if (json && json.list) {
                        let decrypted = aesDecrypt(json.list, "52c7f81cd24c9699", "42e07d2f7199c35d");
                        if (decrypted) {
                            let items = [];
                            let regex = /name:\s*['"]([^'"]+)['"],\s*url:\s*['"]([^'"]+)['"]/g;
                            let match;
                            while ((match = regex.exec(decrypted)) !== null) {
                                let downUrl = match[2];
                                if (!downUrl.startsWith('http')) {
                                    downUrl = siteUrl + downUrl;
                                }
                                let realUrl = downUrl;
                                try {
                                    let downHeaders = Object.assign({}, headers, {
                                        'Referer': playUrl,
                                        'Accept': '*/*'
                                    });
                                    let r = await req(downUrl, {
                                        method: 'get',
                                        headers: downHeaders,
                                        redirect: 0
                                    });
                                    if (r && r.headers) {
                                        let loc = r.headers.location || r.headers.Location || r.headers.LOCATION;
                                        if (Array.isArray(loc) && loc.length > 0) {
                                            loc = loc[0];
                                        }
                                        if (loc && typeof loc === 'string') {
                                            if (loc !== '/' && !loc.includes('www.mvmp3.com')) {
                                                realUrl = loc.startsWith('http') ? loc : (siteUrl + loc);
                                            }
                                        }
                                    }
                                } catch (e) {}
                                items.push({
                                    name: match[1],
                                    url: realUrl
                                });
                            }
                            if (items.length) {
                                let flat = [];
                                items.forEach(i => { flat.push(i.name, i.url); });
                                result.url = flat;
                            }
                            let picMatch = decrypted.match(/pic:\s*['"]([^'"]+)['"]/);
                            if (picMatch) {
                                result.cover = getHdPic(picMatch[1]);
                                result.pic = getHdPic(picMatch[1]);
                            }
                        }
                    }
                }
            }
        }
        return JSON.stringify(result);
    } catch (e) {
        return JSON.stringify({ parse: 1, jx: 1, url: playUrl});
    }
}

async function getVideos(url, selector) {
    const html = await request(url, null, true);
    const $ = load(html);
    const cards = $(selector);
    let videos = _.map(cards, (n) => {
        let aNode = $(n).find('div.pic > a').first();
        if (aNode.length === 0) aNode = $(n).find('a').first();
        let id = aNode.attr('href');
        let rawPic = aNode.find('img').attr('src');
        let pic = getHdPic(rawPic);
        let name = aNode.find('img').attr('alt') || $(n).find('.name a').text().trim();
        let remark = $(n).find('span.stime, span.playtime, .pagedata, span.size').first().text().trim();
        if (!name) name = $(n).find('.name').text().trim();
        
        let mp4Url = $(n).find('a.mv[href*="/mp4/"], a[href*="/mp4/"]').first().attr('href');
        let mp3Url = $(n).find('a[href*="/mp3/"], a[href*="/share/"]').first().attr('href');
        
        if (id && id.includes('/mp3/') && mp4Url) {
            id = id + '||' + mp4Url;
        } else if (id && id.includes('/mp4/') && mp3Url) {
            id = id + '||' + mp3Url;
        }

        return {
            vod_id: id,
            vod_name: name,
            vod_pic: pic,
            vod_remarks: remark,
        };
    });
    return videos.filter(v => v.vod_id);
}

function genFilterObj() {
    return {
        'list/top': [
            {
                key: 'type',
                name: '榜单',
                value: [
                    {n:'TOP排行榜',v:'list/top'},
                    {n:'酷狗飙升榜',v:'list/kugou'},
                    {n:'抖音热歌榜',v:'list/douyin'},
                    {n:'快手热歌榜',v:'list/kuaishou'},
                    {n:'DJ热歌榜',v:'list/djtop'},
                    {n:'内地排行榜',v:'list/ndtop'},
                    {n:'香港排行榜',v:'list/hktop'},
                    {n:'台湾排行榜',v:'list/twtop'},
                    {n:'欧美排行榜',v:'list/ustop'},
                    {n:'ACG新歌榜',v:'list/newacg'},
                    {n:'电音热歌榜',v:'list/dytop'},
                    {n:'说唱先锋榜',v:'list/sctop'},
                    {n:'影视金曲榜',v:'list/ystop'},
                    {n:'80后热歌榜',v:'list/blhot'},
                    {n:'90后热歌榜',v:'list/jlhot'},
                    {n:'美国单曲榜',v:'list/mgtop'},
                    {n:'英国单曲榜',v:'list/ygtop'},
                    {n:'日本歌曲榜',v:'list/rbtop'},
                    {n:'洗脑神曲',v:'list/song'}
                ]
            }
        ],
        'singers/index': [
            {
                key: 'region',
                name: '地区',
                value: [
                    {n:'全部',v:'index'},
                    {n:'华语歌手',v:'huayu'},
                    {n:'韩国歌手',v:'hanguo'},
                    {n:'日本歌手',v:'ribrn'},
                    {n:'欧美歌手',v:'oumei'},
                    {n:'其他',v:'other'}
                ]
            },
            {
                key: 'gender',
                name: '组合',
                value: [
                    {n:'全部',v:'index'},
                    {n:'男',v:'male'},
                    {n:'女',v:'girl'},
                    {n:'乐队组合',v:'band'}
                ]
            }
        ],
        'gdlist/index': [
            {
                key: 'type',
                name: '分类',
                value: [
                    {n:'推荐歌单',v:'gdlist/index'},
                    {n:'热门歌单',v:'gdlist/hot'},
                    {n:'国语经典',v:'gdlist/jyjd'},
                    {n:'睡前推荐',v:'gdlist/sqtj'},
                    {n:'纯音精选',v:'gdlist/cyjx'},
                    {n:'运动必备',v:'gdlist/ydbb'},
                    {n:'网络伤感',v:'gdlist/wlsg'},
                    {n:'流行专区',v:'gdlist/lxzq'},
                    {n:'电子专区',v:'gdlist/dyzq'},
                    {n:'摇滚专区',v:'gdlist/ygzq'},
                    {n:'民谣专区',v:'gdlist/myzq'},
                    {n:'古典专区',v:'gdzq'},
                    {n:'爵士专区',v:'jszq'},
                    {n:'70后',v:'gdlist/qlhou'},
                    {n:'80后',v:'gdlist/blhou'},
                    {n:'90后',v:'gdlist/jlhou'},
                    {n:'00后',v:'gdlist/llhou'}
                ]
            }
        ]
    };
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