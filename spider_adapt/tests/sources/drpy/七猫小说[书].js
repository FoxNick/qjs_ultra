/*
@header({
  searchable: 2,
  filterable: 1,
  quickSearch: 0,
  title: '七猫小说[书]',
  logo: 'https://cdn-front.qimao.com/global/static/images/favicon2022.ico',
  author: '道长',
  '类型': '小说',
  lang: 'ds'
})
*/

var rule = {
  author: '道长',
  类型: '小说',
  title: '七猫小说[书]',
  host: 'https://www.qimao.com/',
  url: '/shuku/fyclass-fyfilter-fypage/',
  class_name: '全部&女生原创&男生原创&出版图书',
  // 详情页用于提取 book_id
  detailUrl: 'https://www.qimao.com/shuku/fyid/',
  // JSON 分类 API（一级），不需要 sign
  listUrl: 'https://www.qimao.com/qimaoapi/api/classify/book-list?channel=fyclass&category1=fytype&category2=a&words=fyword&update_time=fytime&is_vip=a&is_over=fystatus&order=fysort&page=fypage',
  // 章节列表 API（不需要 sign）
  listUrl2: 'https://www.qimao.com/api/book/chapter-list',
  // 内容 API（需要 sign，但 sign 暂时失效，保留结构）
  contentUrl: 'https://api-ks.wtzw.com/api/v1/chapter/content',
  class_url: 'a&1&0&2',
  // 搜索 API（sign 失效，暂时无法使用）
  searchUrl: 'https://api-bc.wtzw.com/search/v1/words#fypage',
  searchable: 2,
  quickSearch: 0,
  filterable: 1,
  filter: "H4sIAAAAAAAAAO1W3U4aQRR+l72GZF1EGh+iL9AYs1GaEBUbKzSNIaEgLFDKlqJujURLCohpEaTErrtFXmZ+lrfoALszO3BRbrig2ZtN9vvOzPmZ+c6ZE0EUNl+dCHvh98KmAAZVWPkAc1n8YAo+ISofhOfRuLwfC08WRQkJM61RujWGyY8sJHw2XMpCtWfDwQ2GZ6+A8dHGN0SK49syfDIdfJ3iSNdRTrXxUJDZl06JPWwobJUkSpQepQdQTwHDwGc3lA6wKBrKSDPhnxSLRRJdTttN8PwNmJfkS2nmGwwqVqpHCZbcS/SzBjNpyoSExNaY44rb1tB5d664DrpQcQMi0BVgNoDuRL/Gc/7g+OvEQbkJ6l8TXSSryRT2S26WlWQKT3wWnFPlskNXfXTRRdrjSOuz7GbQxbKD9TuYzcxlFuJwyZUxRwT4sL524OcmvC9is+IKi0cXu9G/e2wBF5g1vLYGA6C3bUbkIyh9gYbq8u38815RMY9TT1AxR4pz3Xf2Izt77FIW8yhpsotCoHeHR7tvt6OxA2ZUTVrD8rTqtlHsza58HN4+jhDv7r3OHi1NZXu9luOHRxFiGIuPw9/ykQSX0RhwqQvM71YridLzRwzV+izJzpkoHaV/ceRsn8A/rlEhSfXH2otV+0Q6Ab9xyJOnJ8/Vlae0FHmiCwW2m1beQNWOc5TrTEdkohILXH8m85rSrNTYVPF9DRYe4FCjtOSmYUafuqC0ayorBs7nYFe1On2HDoYY3S3D0yE6v3QN3+ALT8OehldWw/IqjdhlP+n/McJX5cW/uo3Ueyt5ffZ/7LOJv/U9eHXlEAAA",
  filter_url: "{{fl.作品分类 or 'a'}}-a-{{fl.作品字数 or 'a'}}-{{fl.更新时间 or 'a'}}-a-{{fl.是否完结 or 'a'}}-{{fl.排序 or 'click'}}",
  filter_def: {},
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36'
  },
  sign_headers: {
    "app-version": "51110",
    "platform": "android",
    "reg": "0",
    "AUTHORIZATION": "",
    "application-id": "com.****.reader",
    "net-env": "1",
    "channel": "unknown",
    "qm-params": "",
    "sign": "fc697243ab534ebaf51d2fa80f251cb4"
  },
  timeout: 5000,
  play_parse: true,
  lazy: async function () {
    // 内容 API 的 sign 目前失效，内容获取暂不可用
    let {input} = this;
    let parts = input.split('@@');
    let book_id = parts[0];
    let chapterId = parts[1];
    let title = parts[2] || '';
    
    // 尝试获取内容（sign 可能失效）
    let params = { id: book_id, chapterId: chapterId };
    params['sign'] = getSignStr(params);
    let contentUrl = buildUrl(rule.contentUrl, params);
    
    let html = await request(contentUrl, {
      headers: rule.sign_headers
    });
    
    let ret = JSON.stringify({ title, content: '内容获取失败（sign验签失败），请在七猫小说APP中阅读' });
    try {
      let json = JSON.parse(html);
      if (json.data && json.data.content) {
        let result = json.data.content;
        let content = decodeContent(result);
        ret = JSON.stringify({ title, content });
      }
    } catch (e) {}
    
    return { parse: 0, url: 'novel://' + ret, js: '' }
  },
  double: false,
  推荐: '',
  
// 一级：使用 JSON API（网站已改为 Vue SSR，HTML 解析失效）
 一级: async function (tid, pg, filter, extend) {
 // extend 格式: {type: 'a', word: 'a', time: 'a', status: 'a', sort: 'click'}
 let f_type = extend && extend.type !== undefined ? extend.type : 'a';
 let f_word = extend && extend.word !== undefined ? extend.word : 'a';
 let f_time = extend && extend.time !== undefined ? extend.time : 'a';
 let f_status = extend && extend.status !== undefined ? extend.status : 'a';
 let f_sort = extend && extend.sort !== undefined ? extend.sort : 'click';
 let f_page = pg || 1;
 tid = tid || 'a';

 let apiUrl = `https://www.qimao.com/qimaoapi/api/classify/book-list?channel=${tid}&category1=${f_type}&category2=a&words=${f_word}&update_time=${f_time}&is_vip=a&is_over=${f_status}&order=${f_sort}&page=${f_page}`;
 let html = await request(apiUrl, { headers: rule.headers });
 let json = JSON.parse(html);
 let books = json.data.book_list || [];
 let d = [];
 books.forEach((it) => {
 // 将书籍信息编码到 URL 中传递给详情页
 let info = btoa(unescape(encodeURIComponent(JSON.stringify({
 t: it.title || '',
 p: it.image_link || '',
 c: (it.intro || '').substring(0, 300),
 a: it.author || '',
 w: it.words_num || ''
 }))));
 let detailUrl = `https://www.qimao.com/shuku/${it.book_id}/?i=${info}`;
 d.push({
 title: it.title || '',
 pic_url: it.image_link || '',
 desc: [it.author, it.words_num, it.is_over_txt].filter(Boolean).join(' | '),
 url: detailUrl,
 content: (it.intro || '').replace(/[\r\n]+/g, '\n').substring(0, 200)
 });
 });
 return setResult(d)
 },
  
// 二级：书籍详情页
 二级: async function () {
 let {input} = this;
 let VOD = {
 vod_name: '', type_name: '', vod_pic: '', vod_content: '',
 vod_remarks: '', vod_year: '', vod_area: '', vod_actor: '',
 vod_director: '', vod_play_from: '七猫小说', vod_play_url: ''
 };

 // 从 URL 提取 book_id 和 info 参数
 let book_id = '';
 let m = input.match(/shuku\/(\d+)/);
 if (m) book_id = m[1];

 // 尝试从 URL 参数中提取书籍信息
 try {
 let infoMatch = input.match(/i=([^&]+)/);
 if (infoMatch) {
 let infoStr = decodeURIComponent(escape(atob(infoMatch[1])));
 let info = JSON.parse(infoStr);
 VOD.vod_name = info.t || '';
 VOD.vod_pic = info.p || '';
 VOD.vod_content = info.c || '';
 VOD.vod_actor = info.a || '';
 VOD.vod_remarks = info.w || '';
 }
 } catch (e) {}

 // 如果 URL 没有 info，从 Vue SSR 页面提取（备用）
 if (!VOD.vod_name) {
 try {
 let nameMatch = input.match(/"title"\s*:\s*"([^"]+)"/);
 if (nameMatch) VOD.vod_name = nameMatch[1];
 let picMatch = input.match(/"image_link"\s*:\s*"([^"]+)"/);
 if (picMatch) VOD.vod_pic = picMatch[1];
 let descMatch = input.match(/"intro"\s*:\s*"([^"]+)"/);
 if (descMatch) VOD.vod_content = descMatch[1].replace(/\\n/g, '\n').substring(0, 500);
 } catch (e) {}
 }

 // 获取章节列表
 let chapterHtml = await request(rule.listUrl2 + '?book_id=' + book_id, { headers: rule.headers });

 // 如果还没名字，显示书籍ID
 if (!VOD.vod_name) {
 try {
 let chapterJson = JSON.parse(chapterHtml);
 let chapters = chapterJson.data.chapters || [];
 if (chapters.length > 0) {
 VOD.vod_name = '书籍ID:' + book_id;
 }
 } catch (e) {}
 }

 // 解析章节列表
 try {
 let chapterJson = JSON.parse(chapterHtml);
 let chapters = chapterJson.data.chapters || [];
 let playItems = chapters.map(it => it.title + '$' + book_id + '@@' + it.id + '@@' + it.title);
 VOD.vod_play_url = [playItems.join('#')].join('$$$');
 } catch (e) {
 VOD.vod_play_url = '';
 }

 return VOD
 },

  // 搜索：sign 失效，暂返回空
  搜索: async function () {
    let {KEY, MY_PAGE} = this;
    
    // 尝试计算 sign（如果 API 恢复）
    let params = {
      'extend': '', 'tab': '0', 'gender': '0',
      'refresh_state': '8', 'page': MY_PAGE, 'wd': KEY, 'is_short_story_user': '0'
    };
    params['sign'] = getSignStr(params);
    let _url = buildUrl(rule.searchUrl.split('#')[0], params);
    
    let html = await request(_url, { headers: rule.sign_headers });
    
    let d = [];
    try {
      let json = JSON.parse(html);
      if (json.data && json.data.books) {
        json.data.books.forEach(it => {
if (it.show_type === '0') {
 let info = btoa(unescape(encodeURIComponent(JSON.stringify({
 t: it.original_title || '',
 p: it.image_link || '',
 c: (it.intro || '').substring(0, 300),
 a: it.author || ''
 }))));
 let detailUrl = `https://www.qimao.com/shuku/${it.id}/?i=${info}`;
 d.push({
 title: it.original_title,
 desc: it.author,
 img: it.image_link,
 url: detailUrl,
 });
 }
        });
      }
    } catch (e) {
      // sign 失效时返回空
    }
    return setResult(d);
  },
}

function getSignStr(params) {
  const sign_key = "d3dGiJc651gSQ8w1";
  let keys = Object.keys(params).sort();
  let sign_str = keys.reduce((pre, n) => pre + n + "=" + params[n], "") + sign_key;
  return md5(sign_str);
}

function novelContentDecrypt(data, iv) {
  let key = CryptoJS.enc.Hex.parse("32343263636238323330643730396531");
  iv = CryptoJS.enc.Hex.parse(iv);
  let HexStr = CryptoJS.enc.Hex.parse(data);
  let Base64Str = CryptoJS.enc.Base64.stringify(HexStr);
  let decrypted = CryptoJS.AES.decrypt(Base64Str, key, {
    iv, mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7
  });
  return decrypted.toString(CryptoJS.enc.Utf8);
}

function decodeContent(response) {
  let txt = CryptoJS.enc.Base64.parse(response).toString();
  let iv = txt.slice(0, 32);
  let _content = novelContentDecrypt(txt.slice(32), iv).trim();
  return _content;
}