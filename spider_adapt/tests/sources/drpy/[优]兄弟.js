var rule = {
    title: '兄弟影视',
    host: 'https://www.brovod.com',
    // url:'/show/fyclass--------fypage---/',
    url: '/show/fyclassfyfilter/',
    searchUrl: '/ss/-------------/?wd=**',
    filterable: 1, //是否启用分类筛选,
    filter_url: '-{{fl.area}}-{{fl.by}}-{{fl.class}}-{{fl.lang}}-{{fl.letter}}---fypage---{{fl.year}}',
    filter: 'H4sIAAAAAAAA/+2aW08bRxTH3/spKj/zsEuSJs0bCbmH3CDkUuXBRVaDSkACkgpFSIAxMYTYBhGIudNgIAhjcxEFU8yX8aztb5Gx59xQm5UfIEnL8uTf//jMzpkZ9vy169c//Ah/vrq2V82BDt/FX177fg90+S76mlr8HR2+Kl+r/0VAoxpcdoIhza/8LS8D5e+1luTQSjG4UpI1+LqrQB2f1t8HFQBj+fAGDMSAMac35vSMQwyAxhxayR1M45gGaMzlEbW3j2MaoFhvtjiZxZgBGpOKYqC5hD/kMoM4FwMYKySX1PAqxADoekOp/AHGAEQN+bF9rqEEFEu84RoAaC7JpVx2HudigPIGRovxT5hngPJmV/XMMc9AJWvt9K3lx0cwZoBiwSGnbxJjBrqflaLm3PjbA35xbKbTajhT6bFZXC7GB7AUAxgrLsWd3RTEAGjJsxE1dYBLboCmu/WeYwC0jW83OAZAeRMJZ3oN8wzQXOY+cR4A1ZD9i2MAPJe0nEv6SN67tMosYZ4ByuuP6tVQYdxlZqokcZiPJvODcSyGmI/evPP2UKfR6UOmb4R2cvt4IADkxrb4W3/jjS2kkoWVngo31omvF3smC6kZLIBYbIUekbeiBLS9m4scAxBbwTEAsYUcAxDHQsQMiC3kGIBYJLUe5EUqgVykroC/nRfJmdgpTmxXuEjVVvVPoJU/Cv0c6+ekfpb1s1I/w/oZqVezXi11m3Vb6hbrltDtn0nXH4V+gfULUj/P+nmpc722rNfmem1Zr8312rJem+u1Zb0212vLem2u15b12lyv/njk7Ac6OwNiY1Vywkm9q3Bja0CoIeUSKJdIuQzKZVJqQakl5QooV0i5CspVUq6Bco2U66BcJ+UGKDdIuQnKTVJugXKLlNug3CalDpQ6Uu6AcoeUu6DcJeUeKPdIuQ/KfVIegPKAlHpQ6klpAKWBlIegPCSlEZRGUh6B8oiUx6A8JuUJKE9IeQrK0yOH4tcu8Z8eGVWZ6D8OBN8ANHQ266/ikLlMxkmPQeR5c2cH3wpT/SqMXbCjqa09ULrqsyr2ag2Nx+XToouFj+R/DFTif4ozo86HhOrdUcEo3nulVIkPVOs7KkN3WQMVeqgv+kA3D+Xm9VRkQEU3MWaA5rIfVaFdnIsB2sS9BWcGfRIA+6SQE0fDAkDXez/AvgyArncwwmsGUGmLPiHv5eav3LyQm2dT0bSzl6WjV4ZKvJebh3L1c+NpbXnUzAKmEn8F/6MnIhyFgW/lfDwHc3ocDOkW12vJei2u15L1WlyXJeuyuC5L1mVxXfqj55x8nnP6Lp1T/fO2P47rIVexZzC/3IM3YAOy+ffPieavgWa5flhIh/GGb4DyRpPOUALzDPBNPeTsohEB4GawlduLUTMog+jexY84FwCKZVbV+izGDND1pjYLgxm8ngHKG5tztumBmwHK2911wtFcZlSbM8yWEq3D9p/aTuE6GKAxNvoKvcOYbeArGB1tULQVoUmXQfRU3WW5p5aAYmvLemExZuB/++jEMxCnx0B4jdxr5N9lI69pLY10PI3crVm7vlkKJgsLaAAAaMzISj6GFQBQLDabX6O3Kwbo5uryNqcQmylE8IkMAI05v6Cm6IZtgMZ0eWLiTGfEGyIDdL3DGLdwAMpzeTqk0nqZcMcBZCyxJWIaaD0Xs7m/8c0SAOVF5lR4CvMM8DnaVEk0PwA05tSQE0cTA8DrsqEOJ2hdyiCa3Ld40uL65OPfTEaF0/UMiGdAPAPi8wyIZ0COyYDUtjW9fBFo7fS3H/3ZzAk1BjUQ0mORLygD3WNP4OcPp6qheD8G8BqR14i8RvTfaUTlPtT9GROjsVG/KQAA',
    filter_def: {
        Movies: {
            by: 'time'
        },
        TV: {
            by: 'time'
        },
        Shows: {
            by: 'time'
        },
        Anime: {
            by: 'time'
        },
        Documentaries: {
            by: 'time'
        }
    },
    class_parse: 'ul&&li.swiper-slide;a&&Text;a&&href;/show/(.*?)-----------/',
    cate_exclude: '留言|APP',
    headers: {
        'User-Agent': 'MOBILE_UA',
    },
    play_parse: true,

    // 视频过滤代码
    // sniffer: 1, 
    // isVideo: 'http(?!.dmku\.126.net\.brovod\.top).\.(m3u8|mp4|flv|avi|mkv|wmv|mpg|mpeg|mov|ts|3gp|rm|rmvb|asf|m4a|mp3|wma)|.video/tos.|.nanjing.myqcloud.com.sanjitv.com.|.hls/dhz.',
    推荐: '*',
    一级: 'body&&.public-list-box;a&&title;img&&data-src;span&&Text;a&&href',
    二级: {
        "title": "h3.slide-info-title&&Text",
        "img": ".detail-pic img&&data-src",
        "desc": ".info-parameter li:eq(1)&&Text;.info-parameter li:eq(4)&&Text;.info-parameter li:eq(5)&&Text;.info-parameter li:eq(2)&&Text;.info-parameter li:eq(3)&&Text",
        "content": "#height_limit&&Text",
        "tabs": ".anthology-tab a",
        "tab_text": "body&&Text",
        "lists": ".anthology-list-box:eq(#id) li",
        "list_text": "body&&Text",
        "list_url": "a&&href",
        "list_url_prefix": ""
    },
    lazy: $js.toString(() => {
        let phtml = request(input);
        let title = pdfh(phtml, 'title&&Text').split("-")[0];
        log('title>>>>>' + title)
        let html = JSON.parse(phtml.match(/r player_.*?=(.*?)</)[1]);
        var next = html.link_next;
        var from = html.from;
        var url = html.url;
        if (html.encrypt == '1') {
            url = unescape(url);
        } else if (html.encrypt == '2') {
            url = unescape(base64Decode(url));
        }
        if (/m3u8/.test(url)) {
            input = {
                parse: 0,
                url: url,
                js: 0
            };
        } else {
            // var jx = request(HOST + '/static/player/' + from + '.js').match(/src="(.*?)'/)[1];
            var jx = 'https://play.brovod.com/?url=';
            if (/mytv/.test(from)) {
                var url = request(jx + url).match(/url: '(.*?)'/)[1];
                input = {
                    parse: 0,
                    url: url,
                    js: 0
                };
            } else {
                var psrc = request(jx + url + '&next=//www.brovod.com' + next + '&title=' + title, {
                    headers: {
                        'Referer': MY_URL
                    }
                });
                var configStr = psrc.match(/var config\s*=\s*(\{[\s\S]*?\})\s*;/)[1].replace(/,\s*}/g, '}');
                var config = JSON.parse(configStr);
                log('config>>>>>' + config)
                let t = new Date();
                t.setMinutes(0, 0, 0);
                let hourlyStamp = t.getTime();
                let hashInput = hourlyStamp / 1000 + "cnmdhb";
                let key = CryptoJS.SHA256(hashInput).toString(CryptoJS.enc.Hex).toLowerCase();
                log('key>>>>>' + key)
                let play = fetch('https://play.brovod.com/JX', {
                    headers: {
                        'Content-Type': 'application/json',
                        'Referer': 'https://play.brovod.com/',
                        'Priority': 'u=1, i'
                    },
                    method: 'POST',
                    body: JSON.stringify({
                        "url": config.url.replace(/%20/g, '+'),
                        "pbgjz": config.pbgjz,
                        "dmkey": config.dmkey,
                        "key": key
                    })
                });
                let video = JSON.parse(play).cnmdhb;
                input = {
                    parse: 0,
                    url: video,
                    js: 0
                };
            }
        }
    }),
    搜索: 'body&&.public-list-box;.thumb-txt&&Text;img&&data-src;span&&Text;a&&href'
}