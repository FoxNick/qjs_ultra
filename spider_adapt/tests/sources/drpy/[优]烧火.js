// 搜索验证 -> drpy_ocr自动过搜索验证失败
var rule = {
    title: '烧火影视[优]',
    host: 'https://shdy2.com',
    //host: 'http://shapp.us',
    //hostJs: 'print(HOST);let html=request(HOST,{headers:{"User-Agent":PC_UA}});let src=jsp.pdfh(html,"a:eq(2)&&href");print(src);HOST=src',
    // url:'/list/fyclass-fypage.html',
    url: '/list/fyfilter-fypage.html',
    filterable: 1, //是否启用分类筛选,
    filter_url: '{{fl.cateId}}',
    filter: {
        "1": [{
            "key": "cateId",
            "name": "类型",
            "value": [{
                "v": "1",
                "n": "全部"
            }, {
                "v": "6",
                "n": "喜剧"
            }, {
                "v": "7",
                "n": "爱情"
            }, {
                "v": "8",
                "n": "恐怖"
            }, {
                "v": "9",
                "n": "动作"
            }, {
                "v": "10",
                "n": "科幻"
            }, {
                "v": "11",
                "n": "战争"
            }, {
                "v": "12",
                "n": "犯罪"
            }, {
                "v": "13",
                "n": "动画"
            }, {
                "v": "14",
                "n": "奇幻"
            }, {
                "v": "15",
                "n": "剧情"
            }, {
                "v": "16",
                "n": "冒险"
            }, {
                "v": "17",
                "n": "悬疑"
            }, {
                "v": "18",
                "n": "惊悚"
            }, {
                "v": "19",
                "n": "其它"
            }]
        }],
        "2": [{
            "key": "cateId",
            "name": "类型",
            "value": [{
                "v": "2",
                "n": "全部"
            }, {
                "v": "20",
                "n": "大陆"
            }, {
                "v": "21",
                "n": "TVB"
            }, {
                "v": "22",
                "n": "韩剧"
            }, {
                "v": "23",
                "n": "美剧"
            }, {
                "v": "24",
                "n": "日剧"
            }, {
                "v": "25",
                "n": "英剧"
            }, {
                "v": "26",
                "n": "台剧"
            }, {
                "v": "27",
                "n": "其它"
            }]
        }],
        // "28":[{"key":"cateId","name":"综艺","value":[{"v":"28","n":"脱口秀"},{"v":"29","n":"真人秀"},{"v":"30","n":"选秀"},{"v":"31","n":"美食"},{"v":"32","n":"旅游"},{"v":"33","n":"汽车"},{"v":"34","n":"访谈"},{"v":"35","n":"纪实"},{"v":"36","n":"搞笑"},{"v":"37","n":"其它"}]}]
    },
    filter_def: {
        1: {
            cateId: '1'
        },
        2: {
            cateId: '2'
        },
        4: {
            cateId: '4'
        }
        // 28:{cateId:'28'}
    },
    searchable: 1,
    quickSearch: 0,
    headers: {
        'User-Agent': 'MOBILE_UA',
        'accept-language': 'zh-CN,zh;q=0.8'
    },
    timeout: 5000, //网站的全局请求超时,默认是3000毫秒
    class_parse: '.clearfix&&a;a&&Text;a&&href;.*/(.*?).html',
    cate_exclude: '排行',
    play_parse: true,
    lazy: $js.toString(() => {
        let html = jsp.pdfh(request(input), 'iframe&&src');
        log('html>>>>>>>>>' + html);
        let php_html = request(html);
        log('php_html>>>>>>>>>' + php_html);
        // 解密key
        let matche = php_html.match(/const.*?\{(.*?)\}/)[1];
        log('matche>>>>>>>>>' + matche);
        let e = JSON.parse('{' + matche + '}');
        log('e>>>>>>>>>' + e);

        function OKOK(t) {
            let n = "";
            let o = atob(t);
            for (let t = 0; t < o.length; t++) {
                let l = o[t];
                for (let [n, c] of Object.entries(e))
                    if (o.slice(t, t + n.length) === n) {
                        l = c, t += n.length - 1;
                        break
                    } n += l
            }
            return n
        }

        let data = {
            'url': php_html.match(/ var url = "(.*)"/)[1],
            't': php_html.match(/ var t = "(.*)"/)[1],
            'key': OKOK(php_html.match(/OKOK\("([^"]+)"\)/g)[0].match(/"(.*?)"/)[1]),
            'act': php_html.match(/ var act = "(.*)"/)[1],
            'play': php_html.match(/ var play = "(.*)"/)[1]
        }
        log('data>>>>>>>>>' + data);
        let origin = html.split('/index.php')[0];
        let Host = origin.split('https://')[1];
        var purl = JSON.parse(request(html.split('?url=')[0].replace('index.php', 'api.php'), {
            headers: {
                'User-Agent': MOBILE_UA,
                'Host': Host,
                'Accept': 'application/json, text/javascript, */*; q=0.01',
                'accept-language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
                'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
                'origin': origin,
                'Referer': html
            },
            body: data,
            method: 'POST'
        })).url;
        log('purl>>>>>>>>>' + purl);
        if (!purl.startsWith('http')) {
            input = {
                url: origin + purl,
                parse: 0
            };
        } else {
            input = {
                url: purl,
                parse: 0
            };
        }
    }),
    推荐: '.v_list,0&&li;*;*;*;*',
    一级: '.v_list li;a&&title;.lazyload&&data-original;.v_note&&Text;a&&href',
    二级: {
        "title": "h1&&Text;",
        "img": ".m_background&&style",
        "desc": ";;;.v_info_box&&p&&Text",
        "content": ".p_txt.show_part&&Text",
        "tabs": ".from_list&&li",
        "lists": "#play_link&&li:eq(#id)&&a"
    },
    searchUrl: '/search.php?searchword=**',

    搜索: `js:
       let d=[];
       var query = 'https://czzy.xn--m7r412advb92j21st65a.tk/saohuosearch.php?wd='+KEY;
       let html = request(query);
       if (html.indexOf('|')>0){
           let episodes = html.split('$$$');
           episodes.forEach(function(ep) {
               let tp=ep.split('|');
               d.push({
               title:tp[1],
               img:tp[2],
               desc:tp[3],
               url:'/movie/'+tp[0]+'.html'})
           })
           setResult(d);
       }
       setResult(d);
       `,
    /*
    searchUrl: '/search.php?searchword=**',
    搜索: `js:
     let cookie = "";
     let submit_url = "";
     let html = "";
     log("-----------------------------");
     for (var i = 0; i < 2; i++) {
      let yzm = HOST + "/include/vdimgck.php";
      let html = request(yzm, {
       withHeaders: true,
       toBase64: true
      }, true);
      print(yzm);
      let json = JSON.parse(html);

      if (!cookie) {
       let setCk = Object.keys(json).find(it => it.toLowerCase() === "set-cookie");
       cookie = setCk ? json[setCk].split(";")[0] : "";
      }
      console.log("cookie:" + cookie);
      let img = json.body;
      html=post('https://api.nn.ci/ocr/b64/text',{body:img});
      print(html);
      submit_url = HOST + "/search.php?scheckAC=check&page=&searchtype=&order=&tid=&area=&year=&letter=&yuyan=&state=&money=&ver=&jq=" ;
      
      fetch_params.headers["Cookie"]=cookie;
      fetch_params.body ="validate="+ html+"&searchword="+KEY ;
      html = post(submit_url, fetch_params);
      if (html.indexOf(KEY)>0) {
       log("********************");
       let list = pdfa(html, ".v_list li");
       list.forEach(it => {
        d.push({
        title: pdfh(it, "a&&title"),
        desc: pdfh(it, ".v_note&&Text"),
        pic_url: pdfh(it, ".lazyload&&data-original"),
        url: HOST+pdfh(it, "a&&href")
        })
       });
       setResult(d);
       break;
      }	
     }`,
     */
}