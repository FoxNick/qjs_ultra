var rule = {
  title: '只音(酷我歌手)',
  host: 'http://wapi.kuwo.cn',
  url: '/api/www/artist/artistInfo?category=fyclass&prefix=&pn=fypage&rn=30',
  searchUrl: 'https://search.kuwo.cn/r.s?client=kt&pn=0&rn=30&all=**&vipver=1&ft=music&encoding=utf8&rformat=json&mobi=1',
  searchable: 2,
  quickSearch: 0,
  filterable: 0,
  class_name: '华语男&华语女&华语组合&日韩男&日韩女&日韩组合&欧美男&欧美女&欧美组合&其他',
  class_url: '1&2&3&4&5&6&7&8&9&0',
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    'Referer': 'http://www.kuwo.cn/'
  },
  play_parse: true,

  lazy: $js.toString(() => {
    let rid = (input + '').trim();
    if (/^https?:\/\/.*\.(m3u8|mp3|m4a|aac)(\?|$)/i.test(rid)) {
      input = { parse: 0, jx: 0, url: rid };
    } else {
      let ridNum = rid.replace(/\D/g, '');
      if (ridNum) {
        // 使用更稳定的 mobi 接口
        let api = `https://nmobi.kuwo.cn/mobi.s?f=web&user=0&source=kwplayer_ar_4.4.2.7_B_nuoweida_vh.apk&type=convert_url_with_sign&rid=${ridNum}`;
        let txt = request(api, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 10)', 'Referer': 'https://www.kuwo.cn/' }
        }) || '';

        let playUrl = '';
        try {
          let j = JSON.parse(txt);
          playUrl = (j.code === 200 && j.data) ? j.data.url : '';
        } catch (e) {}

        if (playUrl) {
          // 歌词逻辑优化：增加 try-catch 保护和空值过滤
          const getLrc = (id) => {
            try {
              let lrcApi = `https://kuwo.cn/openapi/v1/www/lyric/getlyric?musicId=${id}`;
              let lj = JSON.parse(request(lrcApi) || '{}');
              if (lj.data && Array.isArray(lj.data.lrclist)) {
                return lj.data.lrclist.map(it => {
                  let t = parseFloat(it.time || 0);
                  let m = Math.floor(t / 60).toString().padStart(2, '0');
                  let s = (t % 60).toFixed(2).padStart(5, '0');
                  return `[${m}:${s}]${it.lineLyric || ''}`;
                }).filter(l => l.length > 10).join('\n');
              }
            } catch (e) {}
            return '';
          };

          input = {
            parse: 0, url: playUrl,
            pic: `http://artistpicserver.kuwo.cn/pic.web?type=rid_pic&pictype=url&size=500&rid=${ridNum}`,
            lyric: getLrc(ridNum)
          };
        }
      }
    }
  }),

  一级: $js.toString(() => {
    let cate = MY_CATE || '1';
    let page = MY_PAGE || 1;
    let api = `${rule.host}/api/www/artist/artistInfo?category=${cate}&prefix=&pn=${page}&rn=30&_=${Date.now()}`;
    let d = JSON.parse(request(api, { headers: rule.headers }) || '{}');
    let list = (d.data && d.data.artistList) ? d.data.artistList : [];
    
    setResult(list.map(it => ({
      title: it.name,
      pic_url: it.pic300 || it.pic || it.pic120,
      desc: `🎵歌曲:${it.musicNum}  💿专辑:${it.albumNum}`,
      url: it.id.toString()
    })));
  }),

  二级: $js.toString(() => {
    let aid = (orId + '').trim() || (input + '').trim();
    // 1. 获取歌手信息
    let infoApi = `${rule.host}/api/www/artist/artist?artistid=${aid}&_=${Date.now()}`;
    let info = JSON.parse(request(infoApi, { headers: rule.headers }) || '{}').data || {};

    // 2. 获取歌曲列表 (优化：增加每页数量，减少请求次数)
    let rn = 100; // 酷我单页支持较大数值
    let musicApi = `${rule.host}/api/www/artist/artistMusic?artistid=${aid}&pn=1&rn=${rn}&_=${Date.now()}`;
    let musicData = JSON.parse(request(musicApi, { headers: rule.headers }) || '{}').data || {};
    
    let songs = musicData.list || [];
    let playArr = songs.map(it => `${it.name.replace(/[$#]/g, '')}$${it.rid}`);

    VOD = {
      vod_id: aid,
      vod_name: info.name || '未知歌手',
      vod_pic: info.pic300 || info.pic,
      vod_content: (info.info || '').replace(/&nbsp;/g, ' '),
      vod_play_from: '酷我音乐',
      vod_play_url: playArr.join('#')
    };
  }),

  搜索: $js.toString(() => {
    let wd = encodeURIComponent(KEY);
    // 搜索接口优化：直接搜索歌曲并展示
    let api = `https://search.kuwo.cn/r.s?client=kt&pn=${MY_PAGE - 1}&rn=30&all=${wd}&vipver=1&ft=music&encoding=utf8&rformat=json&mobi=1`;
    let json = JSON.parse(request(api, { headers: rule.headers }) || '{}');
    let list = json.abslist || [];

    setResult(list.map(it => {
      let rid = it.DC_TARGETID || it.MUSICRID.replace('MUSIC_', '');
      return {
        title: `${it.SONGNAME} - ${it.ARTIST}`,
        desc: it.ALBUM ? `专辑: ${it.ALBUM}` : '',
        pic_url: it.web_albumpic_short ? `https://img1.kuwo.cn/star/albumcover/${it.web_albumpic_short}` : '',
        url: rid,
        display: true // 标记为搜索结果
      };
    }));
  }),
};