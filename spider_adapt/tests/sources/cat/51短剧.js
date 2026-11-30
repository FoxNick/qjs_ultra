import { Crypto, _ } from 'assets://js/lib/cat.js';

let HOST = 'https://51hub.com';
let OAUTH_ID = '';
let TOKEN = '';
let proxyImgUrl = getProxy(true) + '&type=img&url=';

const HEADER = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    "Connection": "keep-alive",
    "X-Requested-With": "XMLHttpRequest"
};

const AES_CONFIG = {
    video: { key: '2acf7e91e9864673', iv: '1c29882d3ddfcfd6' },
    img: { key: 'f5d965df75336270', iv: '97b60394abc2fbe1' }
};

function toUrlEncoded(obj) {
    let params = [];
    for (let key in obj) {
        if (obj.hasOwnProperty(key)) {
            let value = obj[key];
            if (value !== undefined && value !== null) {
                params.push(encodeURIComponent(key) + '=' + encodeURIComponent(value));
            }
        }
    }
    return params.join('&');
}

function aesDecrypt(encryptedData, type = 'video') {
    try {
        if (!encryptedData) return null;
        
        const config = AES_CONFIG[type];
        const key = Crypto.enc.Utf8.parse(config.key);
        const iv = Crypto.enc.Utf8.parse(config.iv);
        
        let wordArray;
        
        if (typeof encryptedData === 'string') {
            wordArray = Crypto.enc.Base64.parse(encryptedData);
        } else if (encryptedData instanceof Uint8Array) {
            wordArray = Crypto.lib.WordArray.create(encryptedData);
        } else {
            return null;
        }
        
        const decrypted = Crypto.AES.decrypt(
            { ciphertext: wordArray },
            key,
            { iv: iv, mode: Crypto.mode.CBC, padding: Crypto.pad.Pkcs7 }
        );
        
        let decryptedBytes = new Uint8Array(decrypted.sigBytes);
        for (let i = 0; i < decrypted.sigBytes; i++) {
            decryptedBytes[i] = (decrypted.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xFF;
        }
        
        if (type === 'video') {
            const plaintext = Crypto.enc.Utf8.stringify(Crypto.lib.WordArray.create(decryptedBytes));
            return JSON.parse(plaintext);
        }
        
        return decryptedBytes;
    } catch(e) {
        return null;
    }
}

function aesDecrypt1(encryptedData, type = 'video') {
    try {
        if (!encryptedData) return null;

        const config = AES_CONFIG[type];
        
        // 1. 将字符串密钥和IV转换为 ArrayBuffer
        const encoder = new TextEncoder();
        const keyBuffer = encoder.encode(config.key);
        const ivBuffer = encoder.encode(config.iv);

        // 2. 导入 AES 密钥
        const cryptoKey = crypto.subtle.importKey(
            'raw',             // 密钥数据格式
            keyBuffer,         // 密钥数据
            { name: 'AES-CBC' }, // 算法
            false,             // 密钥是否可导出
            ['decrypt']        // 密钥用途
        );

        // 3. 将密文转换为 ArrayBuffer
        let dataBuffer;
        if (typeof encryptedData === 'string') {
            // Base64 解码为 Uint8Array，然后取其 buffer
            const binaryString = atob(encryptedData);
            const bytes = new Uint8Array(binaryString.length);
            for (let i = 0; i < binaryString.length; i++) {
                bytes[i] = binaryString.charCodeAt(i);
            }
            dataBuffer = bytes.buffer;
        } else if (encryptedData instanceof Uint8Array) {
            dataBuffer = encryptedData.buffer;
        } else {
            return null;
        }

        // 4. 执行解密
        const decryptedBuffer = crypto.subtle.decrypt(
            {
                name: 'AES-CBC',
                iv: ivBuffer
            },
            cryptoKey,
            dataBuffer
        );

        // 5. 根据类型处理解密后的数据
        if (type === 'video') {
            // 将 ArrayBuffer 解码为 UTF-8 字符串，然后解析 JSON
            const decoder = new TextDecoder('utf-8');
            const plaintext = decoder.decode(decryptedBuffer);
            return JSON.parse(plaintext);
        }

        // 非 video 类型，返回 Uint8Array
        return new Uint8Array(decryptedBuffer);

    } catch (e) {
        // 解密失败（如填充错误、密钥错误等）会抛出异常，这里捕获并返回 null
        console.error("Decryption failed:", e);
        return null;
    }
}

async function request(url, options = {}) {
    const defaultOptions = {
        method: 'GET',
        headers: Object.assign({}, HEADER, options.headers || {})
    };
    const finalOptions = Object.assign(defaultOptions, options);
    
    if (finalOptions.method === 'POST' && finalOptions.data) {
        if (typeof finalOptions.data === 'object') {
            finalOptions.body = toUrlEncoded(finalOptions.data);
        } else {
            finalOptions.body = finalOptions.data;
        }
    }
    
    return await req(url, finalOptions);
}

async function fetchOauthId() {
    if (OAUTH_ID) return OAUTH_ID;
    OAUTH_ID = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        let r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
    return OAUTH_ID;
}

function parseHomeVideos(html) {
    let videos = [];
    if (!html) return videos;
    
    let regex = /<a[^>]*href="\/(?:video|play)(?:\?id=|\/)(\d+)"[^>]*>[\s\S]*?<img[^>]*src="([^"]+)"[^>]*>[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>/gi;
    
    let match;
    while ((match = regex.exec(html)) !== null) {
        let id = match[1];
        let pic = match[2];
        let name = match[3].replace(/<[^>]+>/g, '').trim();
        
        if (pic && pic.startsWith('blob:')) {
            let dataSrcMatch = html.substring(match.index, match.index + 500).match(/data-src="([^"]+)"/);
            if (dataSrcMatch) pic = dataSrcMatch[1];
            else continue;
        }
        pic = proxyImgUrl + encodeURIComponent(pic);
        //pic = pic + "@Option:{mode:'aes', inbase64:true, key: 'f5d965df75336270', iv: '97b60394abc2fbe1'}";
        if (name) {
            videos.push({ vod_id: id, vod_name: name, vod_pic: pic, vod_remarks: '' });
        }
    }
    return videos;
}

function parseSearchVideos(html) {
    let videos = [];
    if (!html) return videos;
    
    let cardRegex = /<div class="video-card[\s\S]*?<\/div>\s*<\/div>\s*(?=<div class="video-card|$)/gi;
    let cards = html.match(cardRegex);
    if (!cards) return videos;
    
    for (let card of cards) {
        let linkMatch = card.match(/href="\/video\/(\d+)"/);
        if (!linkMatch) continue;
        
        let vod_id = linkMatch[1];
        let titleMatch = card.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
        let vod_name = titleMatch ? titleMatch[1].trim() : '未知标题';
        
        let pic = '';
        let imgMatch = card.match(/<img[^>]*src="([^"]+)"/);
        if (imgMatch && imgMatch[1] && !imgMatch[1].startsWith('blob:')) {
            pic = imgMatch[1];
        } else {
            let dataSrcMatch = card.match(/data-src="([^"]+)"/);
            if (dataSrcMatch) pic = dataSrcMatch[1];
        }
        
        if (pic) pic = proxyImgUrl + encodeURIComponent(pic);
        //if (pic) pic = pic + "@Option:{mode:'aes', inbase64:true, key: 'f5d965df75336270', iv: '97b60394abc2fbe1'}";
        
        let hotMatch = card.match(/<span class="text-white[^"]*">([\d.]+万?热度)<\/span>/);
        let vod_remarks = hotMatch ? hotMatch[1] : '';
        if (!vod_remarks) {
            let collectMatch = card.match(/收藏(\d+)/);
            if (collectMatch) vod_remarks = `收藏${collectMatch[1]}`;
        }
        
        if (vod_name) {
            videos.push({ vod_id, vod_name, vod_pic: pic, vod_remarks });
        }
    }
    return videos;
}

async function init(cfg) {
    if (cfg && cfg.HOST) HOST = cfg.HOST;
    await fetchOauthId();
}

async function home(filter) {
    try {
        let res = await request(HOST + '/new-theater-category/');
        let html = res.content || '';
        
        let classes = [
            { type_id: '0-0-0-0-0-0', type_name: '全部短剧' },
            { type_id: '0-0-0-1-0-0', type_name: '男频' },
            { type_id: '0-0-0-2-0-0', type_name: '女频' }
        ];
        
        let filters = {
            '0-0-0-0-0-0': [],
            '0-0-0-1-0-0': [],
            '0-0-0-2-0-0': []
        };
        
        let filterConfig = [
            { label: '主题', key: 'theme', idx: 0 },
            { label: '设定', key: 'setting', idx: 1 },
            { label: '背景', key: 'background', idx: 2 },
            { label: '时间', key: 'time', idx: 4 },
            { label: '推荐', key: 'order', idx: 5 }
        ];
        
        for (let cfg of filterConfig) {
            let section = html.match(new RegExp(`<div class="nv-filter-row">[\\s\\S]*?<h2 class="nv-filter-label">${cfg.label}<\\/h2>[\\s\\S]*?<ul class="nv-filter-tags">([\\s\\S]*?)<\\/ul>`, 'i'));
            if (section) {
                let list = [];
                let tagRegex = /<a[^>]*href="\/new-theater-category\/([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
                let match;
                while ((match = tagRegex.exec(section[1]))) {
                    let v = match[1].replace(/\/$/, '');
                    let n = match[2].replace(/<[^>]+>/g, '').trim();
                    if (n && n !== '全部') list.push({ n, v });
                }
                if (list.length) {
                    for (let id of ['0-0-0-0-0-0', '0-0-0-1-0-0', '0-0-0-2-0-0']) {
                        filters[id].push({ key: cfg.key, name: cfg.label, value: list });
                    }
                }
            }
        }
        
        return JSON.stringify({ class: classes, filters: filters });
    } catch (e) {
        let classes = [
            { type_id: '0-0-0-0-0-0', type_name: '全部短剧' },
            { type_id: '0-0-0-1-0-0', type_name: '男频' },
            { type_id: '0-0-0-2-0-0', type_name: '女频' }
        ];
        return JSON.stringify({ class: classes, filters: {} });
    }
}

async function category(tid, pg, filter, extend) {
    let page = parseInt(pg) || 1;
    let fl = extend || {};
    
    let params = tid;
    if (fl.theme) params = fl.theme;
    if (fl.setting) params = fl.setting;
    if (fl.background) params = fl.background;
    if (fl.time) params = fl.time;
    if (fl.order) params = fl.order;
    
    let url = `${HOST}/new-theater-category/${params}`;
    if (page > 1) url += `/page/${page}`;
    
    let res = await request(url);
    return JSON.stringify({ page, list: parseHomeVideos(res.content || '') });
}

async function homeVod() {
    let res = await request(HOST + '/');
    let videos = parseHomeVideos(res.content || '');
    return JSON.stringify({ list: videos });
}

async function detail(id) {
    let res = await request(HOST + '/video/videolist', {
        method: 'POST',
        data: { id: parseInt(id), page: 0, oauth_id: OAUTH_ID, token: TOKEN }
    });
    
    if (!res.content) return JSON.stringify({ list: [] });
    
    let resJson = JSON.parse(res.content);
    if (!resJson.data) return JSON.stringify({ list: [] });
    
    let decrypted = aesDecrypt1(resJson.data, 'video');
    if (!decrypted) return JSON.stringify({ list: [] });
    
    let videoInfo = decrypted.data?.list?.[0] || decrypted.list?.[0];
    if (!videoInfo) return JSON.stringify({ list: [] });
    
    let playUrls = (videoInfo.episodeAll || []).map(ep => {
        let title = ep.episode_title || ('第' + ep.sort + '集');
        return title + '$' + ep.video_url;
    }).filter(Boolean);
    
    if (playUrls.length === 0) return JSON.stringify({ list: [] });
    
    let vod = {
        vod_id: id,
        vod_name: videoInfo.drama_name || videoInfo.video_title || '短剧',
        vod_pic: (videoInfo.cover_img || videoInfo.first_img || '').replace(/^/, u => proxyImgUrl + encodeURIComponent(u)),
        //vod_pic: (videoInfo.cover_img || videoInfo.first_img || '').replace(/^/, u => u + "@Option:{mode:'aes', inbase64:true, key: 'f5d965df75336270', iv: '97b60394abc2fbe1'}"),
        vod_content: videoInfo.description || '',
        vod_actor: (videoInfo.actorList || []).map(a => a.name).join(' '),
        vod_play_from: '51短剧',
        vod_play_url: playUrls.join('#')
    };
    
    return JSON.stringify({ list: [vod] });
}

async function play(flag, id, flags) {
    let playUrl = '';
    if (id && id.includes('$')) {
        let parts = id.split('$');
        if (parts.length >= 2) playUrl = parts[1];
    } else if (id && (id.startsWith('http://') || id.startsWith('https://'))) {
        playUrl = id;
    }
    return JSON.stringify({ parse: playUrl ? 0 : 1, url: playUrl });
}

async function search(wd, quick, pg) {
    let page = parseInt(pg) || 1;
    let searchUrl = `${HOST}/search/${encodeURIComponent(wd)}`;
    if (page > 1) searchUrl += `/page/${page}`;
    let res = await request(searchUrl, { method: 'GET' });
    if (!res || !res.content) return JSON.stringify({ list: [] });
    let videos = parseSearchVideos(res.content);
    let pageMatch = res.content.match(/第\s*\d+\s*\/\s*(\d+)\s*页/);
    let totalPage = pageMatch ? parseInt(pageMatch[1]) : page;
    return JSON.stringify({ page: page, pagecount: totalPage, list: videos });
}

async function proxy(params) {
    let { type, url } = params;
    
    if (type === 'img' && url) {
        try {
            let imgUrl = url;
            try { if (url.includes('%')) imgUrl = decodeURIComponent(url); } catch(e) {}
            
            let response = await req(imgUrl, {
                method: 'GET',
                timeout: 30000,
                buffer: 1
            });
            
            if (response.code == 200 && response.content) {
                let encryptedBytes;
                
                if (response.content instanceof ArrayBuffer) {
                    encryptedBytes = new Uint8Array(response.content);
                } else if (response.content instanceof Uint8Array) {
                    encryptedBytes = response.content;
                } else if (Array.isArray(response.content)) {
                    encryptedBytes = new Uint8Array(response.content);
                } else if (typeof response.content === 'string') {
                    encryptedBytes = new Uint8Array(response.content.length);
                    for (let i = 0; i < response.content.length; i++) {
                        encryptedBytes[i] = response.content.charCodeAt(i) & 0xFF;
                    }
                } else {
                    return [500, 'text/plain', 'Unknown content type'];
                }
                
                if (!encryptedBytes || encryptedBytes.length === 0) {
                    return [404, 'text/plain', 'Empty image data'];
                }
                
                if (encryptedBytes[0] === 0xFF && encryptedBytes[1] === 0xD8) {
                    return [200, 'image/jpeg', encryptedBytes];
                }
                if (encryptedBytes[0] === 0x89 && encryptedBytes[1] === 0x50) {
                    return [200, 'image/png', encryptedBytes];
                }
                
                let decryptedBytes = aesDecrypt1(encryptedBytes, 'img');
                if (!decryptedBytes || decryptedBytes.length === 0) {
                    return [500, 'text/plain', 'Decrypt failed'];
                }
                
                let finalBytes = decryptedBytes;
                if (decryptedBytes[0] !== 0xFF || decryptedBytes[1] !== 0xD8) {
                    for (let i = 0; i < Math.min(100, decryptedBytes.length - 2); i++) {
                        if (decryptedBytes[i] === 0xFF && decryptedBytes[i+1] === 0xD8) {
                            finalBytes = decryptedBytes.slice(i);
                            break;
                        }
                    }
                }
                
                return [200, 'image/jpeg', Array.from(finalBytes)];
            }
            return [404, 'text/plain', 'Image not found'];
        } catch (e) {
            return [500, 'text/plain', `Proxy error: ${e.message}`];
        }
    }
    
    if (params.url) {
        return [302, '', '', { 'Location': params.url }];
    }
    
    return [404, 'text/plain', 'not found'];
}

export function __jsEvalReturn() {
    return { init, home, homeVod, category, detail, play, search, proxy };
}