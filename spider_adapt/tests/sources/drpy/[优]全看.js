var rule = {
    模板: '自动',
    模板修改: $js.toString(() => {
        Object.assign(muban.自动.二级, {
            tabs: '.stui-pannel__head h3',
        });
    }),
    title: '全看网',
    host: 'https://www.qkw1.com',
    // https://www.91qkw.cc
    url: '/vod/show/fyclass--------fypage---.html',
    searchUrl: '/index.php/ajax/suggest?mid=1&wd=**&limit=50',
    detailUrl: '/vod/detail/fyid.html',
    搜索: 'json:list;name;pic;;id',
    lazy: $js.toString(() => {
        let {
            cookie,
            htmla
        } = reqCookie(input);
        let contentHtml = request(input, {
            headers: {
                Cookie: `${cookie}`
            },
        });
        let html = JSON.parse(contentHtml.match(/r player_.*?=(.*?)</)[1]);
        let url = html.url;
        if (html.encrypt == '1') {
            url = unescape(url);
        } else if (html.encrypt == '2') {
            url = unescape(base64Decode(url));
        }
        if (/m3u8|mp4/.test(url)) {
            input = {
                jx: 0,
                url: url,
                parse: 0
            };
        } else {
            let jx = request(HOST + '/static/player/' + html.from + '.js').match(/src="(.*?)'/)[1]
            log(jx);
            let hhost = HOST.replace('https:', '');
            let jk = request(jx + url + '&type=' + html.from + '&next=' + hhost + html.link_next + '&data=' + html.play_data, {
                headers: {
                    'Referer': input
                }
            })
            let lj = jk.match(/var config = {[\s\S]*?}/)[0];
            let Config = {};
            eval(lj + '\nConfig=config');
            log(Config);
            let body = 'url=' + Config.url + '&time=' + Config.time + '&key=' + Config.key + '&vkey=' + Config.vkey;
            let origin = jx.replace('/index.php?url=', '');
            let video = JSON.parse(request(jx.replace('index.php?url=', 'admin/mizhi_json.php'), {
                headers: {
                    'x-requested-with': 'XMLHttpRequest',
                    'origin': origin
                },
                body: body,
                method: 'POST'
            })).url;
            input = {
                jx: 0,
                url: video,
                parse: 0
            };
        }
    })
}