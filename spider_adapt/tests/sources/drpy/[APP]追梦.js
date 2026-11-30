// m3u8代理 ts代理
// 河马壳子
function Decrypt(word) {
    // DES解密函数
    // 1. 修复数据（Malformed UTF-8 data）
    const cleanWord = word.replace(/\s|\r?\n|\r/g, '').replace(/-/g, '+').replace(/_/g, '/');
    // 2. 补充Base64填充符（关键步骤）
    const paddedWord = cleanWord.padEnd(cleanWord.length + (4 - (cleanWord.length % 4)) % 4, '=');

    // 3. 解析密钥和密文
    const key = CryptoJS.enc.Utf8.parse("ZT8g6QH2kS3Xj7G5wG4JtU1F");
    const fullData = CryptoJS.enc.Base64.parse(paddedWord);

    // 4. 验证数据长度, IV(8) + 最小密文块(8)
    if (fullData.sigBytes < 16) {
        throw new Error(`数据长度不足: ${fullData.sigBytes}bytes`);
    }

    // 5. 提取IV和密文,CBC模式随机IV前8位+密文
    const ivData = CryptoJS.lib.WordArray.create(fullData.words.slice(0, 2), 8);
    const ciphertext = CryptoJS.lib.WordArray.create(fullData.words.slice(2), fullData.sigBytes - 8);

    // 6. 执行解密
    const decrypted = CryptoJS.TripleDES.decrypt(
        {ciphertext: ciphertext},
        key, {
            iv: ivData,
            mode: CryptoJS.mode.CBC,
            padding: CryptoJS.pad.Pkcs7
        }
    );

    // 7. 返回结果
    return decrypted.toString(CryptoJS.enc.Utf8);
}

function GetParamsQuery(queryString, keys) {
  const params = {};
  const items = queryString.split('&');
  
  const temp = {};
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const equalIndex = item.indexOf('=');
    if (equalIndex !== -1) {
      const key = item.substring(0, equalIndex);
      const value = item.substring(equalIndex + 1);
      temp[key] = value;
    }
  }
  
  keys.forEach(key => {
    params[key] = temp[key];
  });
  
  return params;
}

function GetWsTime() {
    const currentTimestamp = Math.floor(Date.now() / 1000);
    let hexStr = currentTimestamp.toString(16).toLowerCase();
    hexStr = hexStr.padStart(8, '0').slice(-8);
    return hexStr;
}

function HLS_sign(url) {
    const play_domain = getItem("play_domain", "");
    const replaceEncryptDomain = 'vT1RQRz8YzlzTgN26pIXNJ7Mi65juwSP';
    const hex_time = GetWsTime();
    
    if (url.includes('?')) {
        url = url.split('?')[0];
    }
    
    const data = url.replace(play_domain, replaceEncryptDomain) + hex_time;
    const wsSecret = CryptoJS.MD5(data).toString();
    
    return `&wsSecret=${wsSecret}&wsTime=${hex_time}`;
}

globalThis.Decrypt = Decrypt;
globalThis.GetParamsQuery = GetParamsQuery;
globalThis.GetWsTime = GetWsTime;
globalThis.HLS_sign = HLS_sign;

var rule = {
    title: '追梦视频app',
    host: 'https://dy.stxbed.com',
    url: '/api/block/category',
    searchUrl: '/api.php/getappapi.index/searchList#keywords=**&type_id=0&page=1;post',
    searchable: 2,
    quickSearch: 1,
    class_name: '电影&剧集&综艺&动漫&纪录片&短剧',
    class_url: '1&2&3&4&5&6',
    
    headers: {
        'User-Agent': "Android",
        'Device-Id': "b3d31a61155d1408",
        'Channel': "zhuan",
        'prefersex': "1",
        'appid': "qihang",
        'Version-Code': "11000"
    },

    预处理: $js.toString(() => {
        let html = request(`${HOST}/api/user/init`, {
            headers: rule.headers,
            body: 'password=&account=',
            method: 'POST'
        });
        let html1 = Decrypt(JSON.parse(html).data);
        html1 = html1.replace('10000,"message"', '{"code":10000,"message"');
        let data = JSON.parse(html1).result;
        let token = data.user_info.token;
        let play_domain = data.sys_conf.play_domain;
        HOST = data.sys_conf.host_main;
        rule.headers['token'] = token;
        const replaceEncryptDomain = 'vT1RQRz8YzlzTgN26pIXNJ7Mi65juwSP';
        setItem('play_domain', play_domain);
        setItem('replaceEncryptDomain', replaceEncryptDomain);
    }),

    一级: $js.toString(() => {
        let d = [];
        let html = request(`${HOST}/api/block/category`, {
            headers: rule.headers,
            body: `area=全部&cate=全部&type_pid=${MY_CATE}&year=全部&length=12&page=${MY_PAGE}&order=最热`,
            method: 'POST'
        });
        try {
            let html1 = Decrypt(JSON.parse(html).data);
            html1 = html1.replace('10000,"message"', '{"code":10000,"message"');
            let list = JSON.parse(html1).result;
            list.forEach(item => {
                d.push({
                    title: item.title,
                    desc: item.score,
                    pic_url: item.pic,
                    url: HOST + '/api/vod/info#' + 'vod_id=' + item.vod_id
                });
            });
        } catch(e) {
            log(e.message);
        }
        setResult(d);
    }),

    二级: $js.toString(() => {
        let[url, id] = MY_URL.split('#');
        let html = request(url, {
            headers: rule.headers,
            body: id,
            method: 'POST'
        });
        let html1 = Decrypt(JSON.parse(html).data);
        html1 = html1.replace('10000,"message"', '{"code":10000,"message"');
        let data = JSON.parse(html1).result;
        VOD = {};
        VOD.vod_name = data.title;
        VOD.vod_pic = data.pic;
        VOD.vod_year = data.year;
        VOD.vod_area = data.area;
        VOD.vod_remarks = data.remarks;
        VOD.vod_content = data.intro;
        VOD.vod_actor = data.actor;
        VOD.vod_play_from = '道长在线';

        let playUrls = [];
        let currentSourceEpisodes = [];
        data.map_list.forEach((item) => {
            currentSourceEpisodes.push(`${item.title}$${item.id}@@${data.vod_id}`);
        });
        let plist = currentSourceEpisodes.join('#');
        playUrls.push(plist);
        VOD.vod_play_url = playUrls.join('$$$');
    }),

    搜索: $js.toString(() => {
        let d = [];
        let html = request(`${HOST}/api/search/result`, {
            headers: rule.headers,
            body: `type_pid=0&kw=${KEY}&pn=1`,
            method: 'POST'
        });
        try {
            let html1 = Decrypt(JSON.parse(html).data);
            html1 = html1.replace('10000,"message"', '{"code":10000,"message"');
            let list = JSON.parse(html1).result;
            list.forEach(item => {
                d.push({
                    title: item.title,
                    desc: item.score,
                    pic_url: item.pic,
                    url: HOST + '/api/vod/info#' + 'vod_id=' + item.vod_id
                });
            });
        } catch(e) {
            log(e.message);
        }
        setResult(d);
    }),

    play_parse: true,
    lazy: $js.toString(() => {
        let url = input;
        let[vod_map_id, vod_id] = url.split('@@');
        let html = request(`${HOST}/api/vod/play_url`, {
            headers: rule.headers,
            body: `xz=0&vod_map_id=${vod_map_id}&vod_id=${vod_id}&collection=1`,
            method: 'POST'
        });
        let html1 = Decrypt(JSON.parse(html).data);
        log('解密play_url:' + html1);
        html1 = html1.replace('10000,"message"', '{"code":10000,"message"');
        let data = JSON.parse(html1).result;
        let vod_url = data.vod_url;
        let ck = atob(data.ck);
        
        // 直接返回签名后的URL，不需要通过代理
        let signed_url = vod_url + '?' + ck + HLS_sign(vod_url);
        console.log("signed_url:" + signed_url);
        input = {
            parse: 0,
            url: getProxyUrl() + '&url=' + signed_url
        };
    }),

    proxy_rule: $js.toString(() => {
        log('proxy_rule_input:' + JSON.stringify(input));
        rule.skipproxyad = true;
        const play_domain = getItem("play_domain", "");
        const replaceEncryptDomain = getItem("replaceEncryptDomain", "");
        // 检查是否是TS文件请求
        if (input.url && /\.ts($|\?)/.test(input.url)) {
            log('TS文件请求:' + JSON.stringify(input));
            
            // 设置TS请求的headers
            const tsHeaders = {
                'Host': input.url.split('//')[1].split('/')[0],
                'User-Agent': 'Mozi',
                'Accept': '*/*',
                'Referer': '',
                'Connection': '',
                'Accept-Encoding': ''
            };
            
            let tsurl = `${input.url}&Time=${input.Time}&uid=${input.uid}` + HLS_sign(input.url);
            log('tsurl:' + tsurl);
            // 获取TS内容
            const tsResponse = request(tsurl, {
                headers: tsHeaders,
                buffer: 1
            });
            
            log('TS响应状态:' + (tsResponse ? '成功' : '失败'));
            input = [200, 'video/mp2t;charset=UTF-8', tsResponse];
        } else {
            // 处理M3U8请求
            log('M3U8请求处理');
            log('proxy_rule_input.url:' + input.url);
            log('proxy_rule_input.Time:' + input.Time);
            log('proxy_rule_input.uid:' + input.uid);
            log('proxy_rule_input.wsSecret:' + input.wsSecret);
            log('proxy_rule_input.wsTime:' + input.wsTime);
            
            let videoUrl = `${input.url}&Time=${input.Time}&uid=${input.uid}&wsSecret=${input.wsSecret}&wsTime=${input.wsTime}`;
            log('proxy_rule_videoUrl:' + videoUrl);
            
            // 设置M3U8请求的headers
            const m3u8Headers = {
                'Host': input.url.split('//')[1].split('/')[0],
                'User-Agent': 'Mozi',
                'Accept': '*/*',
                'Referer': '',
                'Connection': '',
                'Accept-Encoding': ''
            };
            
            let videoResponse = request(videoUrl, {
                headers: m3u8Headers
            });
            
            // 处理M3U8内容，重写TS URL
            function processM3U8(m3u8Text, baseDomain, queryParams) {
                return m3u8Text.split('\n').map(line => {
                    const trimmedLine = line.trim();

                    if (trimmedLine && !trimmedLine.startsWith('#')) {
                        // 提取文件名（去掉可能存在的查询参数）
                        let fileName = trimmedLine.split('?')[0];
                        
                        // 构建完整的TS URL
                        let fullTsUrl;
                        if (fileName.startsWith('http')) {
                            fullTsUrl = fileName;
                        } else {
                            fullTsUrl = baseDomain + fileName;
                        }
                        
                        // 添加查询参数
                        if (queryParams) {
                            fullTsUrl += (fullTsUrl.includes('?') ? '&' : '?') + queryParams;
                        }
                        
                        // 返回代理URL
                        return getProxyUrl() + '&url=' + fullTsUrl;
                    }
                    return line;
                }).join('\n');
            }
            
            const Domain = videoUrl.split('index3.m3u8?')[0];
            log('Domain:' + Domain);
            const queryParams = videoUrl.split('index3.m3u8?')[1].split('&wsSecret')[0];
            log('queryParams:' + queryParams);
            
            let processed_m3u8 = processM3U8(videoResponse, Domain, queryParams);
             log('processed_m3u8:' + processed_m3u8);
            input = [200, 'application/vnd.apple.mpegurl', processed_m3u8];
        }
    }),
}