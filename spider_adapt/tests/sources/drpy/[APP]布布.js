var rule = {
    title: '布布',
    host: 'https://bbys.app',
    homeUrl: '/',
    url: '/api.php/app/filter/vod?type_name=fyclass&page=fypage&sort=hits',
    searchUrl: '/api.php/app/search/index?wd=**&page=fypage&limit=15',
    searchable: 2,
    quickSearch: 0,
    filterable: 0,
    headers: {
        'User-Agent': 'okhttp/4.12.0'
    },
    timeout: 5000,
    play_parse: true,
    limit: 15,
    double: true,
    class_parse: $js.toString(() => {
        let res = JSON.parse(request(HOST + '/api.php/app/index/home', {
            headers: rule.getHeaders()
        }));
        log('res>>>>>' + res)
        let cats = res.data.categories;
        classes = [];
        for (let i = 0; i < cats.length; i++) {
            classes.push({
                type_id: cats[i].type_name,
                type_name: cats[i].type_name
            });
        }
    }),
    推荐: $js.toString(() => {
        let res = JSON.parse(request(HOST + '/api.php/app/index/home', {
            headers: rule.getHeaders()
        }));
        let cats = res.data.categories;
        VODS = [];
        for (let i = 0; i < cats.length; i++) {
            VODS = VODS.concat(rule.arr2vods(cats[i].videos));
        }
    }),
    一级: $js.toString(() => {
        let res = JSON.parse(request(input, {
            headers: rule.getHeaders()
        }));
        VODS = rule.arr2vods(res.data);
    }),
    搜索: $js.toString(() => {
        let res = JSON.parse(request(input, {
            headers: rule.getHeaders()
        }));
        VODS = rule.arr2vods(res.data);
    }),
    二级: $js.toString(() => {
        let url = HOST + '/api.php/app/vod/get_detail?vod_id=' + orId;
        let res = JSON.parse(request(url, {
            headers: rule.getHeaders()
        }));
        let data = res.data[0];
        let shows = [];
        let play_urls = [];
        let raw_shows = data.vod_play_from.split('$$$');
        let raw_urls_list = data.vod_play_url.split('$$$');

        for (let i = 0; i < raw_shows.length; i++) {
            let show_code = raw_shows[i];
            let urls_str = raw_urls_list[i];
            let need_parse = 0;
            let is_show = 0;
            let name = show_code;
            let urls = [];

            for (let j = 0; j < res.vodplayer.length; j++) {
                if (res.vodplayer[j].from === show_code) {
                    is_show = 1;
                    need_parse = res.vodplayer[j].decode_status;
                    if (show_code.toLowerCase() !== res.vodplayer[j].show.toLowerCase()) {
                        name = res.vodplayer[j].show + '\u2005(' + show_code + ')';
                    }
                    break;
                }
            }

            if (is_show === 1) {
                let url_items = urls_str.split('#');
                for (let k = 0; k < url_items.length; k++) {
                    let url_item = url_items[k];
                    if (url_item.indexOf('$') !== -1) {
                        // 使用 '@' 分割拼接传入 lazy
                        let parts = url_item.split('$');
                        let episode = parts[0];
                        let u = parts.slice(1).join('$');
                        urls.push(episode + '$' + show_code + '@' + need_parse + '@' + u);
                    }
                }
                if (urls.length > 0) {
                    play_urls.push(urls.join('#'));
                    shows.push(name);
                }
            }
        }

        VOD = {
            vod_id: data.vod_id,
            vod_name: data.vod_name,
            vod_pic: data.vod_pic,
            vod_remarks: data.vod_remarks,
            vod_year: data.vod_year,
            vod_area: data.vod_area,
            vod_actor: data.vod_actor,
            vod_director: data.vod_director,
            vod_content: data.vod_content,
            vod_play_from: shows.join('$$$'),
            vod_play_url: play_urls.join('$$$'),
            type_name: data.vod_class
        };
    }),
    lazy: $js.toString(() => {
        let parts = input.split('@', 3);
        let play_from = parts[0];
        let need_parse = parts[1];
        let raw_url = parts[2];
        let jx = 0;
        let url = '';

        if (need_parse === '1') {
            try {
                let parse_url = HOST + '/api.php/app/decode/url/?url=' + encodeURIComponent(raw_url) + '&vodFrom=' + play_from;
                let res = JSON.parse(request(parse_url, {
                    headers: rule.getHeaders()
                }));
                let play_url = res.data;
                if (play_url.indexOf('http') === 0) {
                    url = play_url;
                }
            } catch (e) {}
        }

        if (!url) {
            url = raw_url;
            if (/(www\.iqiyi|v\.qq|v\.youku|www\.mgtv|www\.bilibili)\.com/.test(raw_url)) {
                jx = 1;
            }
        }
        if (/nby|yynb/i.test(play_from)) {
            rule.skipproxyad = true;
        } else {
            rule.skipproxyad = false;
        }
        input = {
            jx: jx,
            parse: 0,
            url: url,
            header: {
                'User-Agent': 'com.sunshine.tv/1.2.0 (Linux;Android 15) AndroidXMedia3/1.4.1'
            }
        };
    }),
    getHeaders: function() {
        let timestamp = Math.floor(new Date().getTime() / 1000).toString();
        let nonce = '';
        for (let i = 0; i < 3; i++) {
            nonce += Math.floor(Math.random() * 10).toString();
        }
        let ver = '3';
        let pkg = 'com.sunshine.tv';
        let sign_str = "finger=SF-C3B2B41F6EFFFF9869176CF68F6790E8F07506FC88632C94B4F5F0430D5498CA&id=" + pkg + "&nonce=" + nonce + "&sk=SK-thanks&time=" + timestamp + "&v=" + ver;

        let sign = CryptoJS.SHA256(sign_str).toString().toUpperCase();

        let device_id = getItem('3qys_device_id', '');
        if (!device_id || device_id.length !== 16) {
            let chars = '0123456789abcdef';
            device_id = '';
            for (let j = 0; j < 16; j++) {
                device_id += chars.charAt(Math.floor(Math.random() * chars.length));
            }
            setItem('3qys_device_id', device_id);
        }

        return {
            'User-Agent': 'okhttp/4.12.0',
            'Accept': 'application/json',
            'x-aid': pkg,
            'x-ave': ver,
            'x-time': timestamp,
            'x-nonc': nonce,
            'x-sign': sign,
            'x-device-id': device_id,
            'x-device-brand': 'vivo',
            'x-device-model': 'V2309A',
            'x-update-id': '0245861b-2ebf-5524-389d-f983830651ec'
        };
    },
    arr2vods: function(arr) {
        let videos = [];
        for (let i = 0; i < arr.length; i++) {
            let item = arr[i];
            let type_name = item.type_name || '';
            if (item.vod_class) {
                type_name = type_name + ',' + item.vod_class;
            }
            videos.push({
                vod_id: item.vod_id,
                vod_name: item.vod_name,
                vod_pic: item.vod_pic,
                vod_remarks: item.vod_remarks,
                type_name: type_name,
                vod_year: item.vod_year || ''
            });
        }
        return videos;
    }
}