/**
    key: "ktv30w",
    title: "三十万曲库",
    author: "phototake",
    logo: "assets://ktvlogo.jpg",
    playerType: 2,
    ext: "song.db",
    more: {
        sourceTag: "KTV,曲库",
        errorPlayNext: true,
        parseApi: [
            {
                host: "(http://em.21dtv.com/[^?]+)",
                url: "sitekey:{sitekey}",
                comment: "跳转指定sitekey站源的getplay方式"
            },
            {
                host: "(http://em.21dtv.com/[^?]+)",
                url: "play://link=2&sitekey={sitekey}&play=",
                comment: "通过指定sitekey站源getplay代理并302访问"
            }
        ]
    },
    comment: "需要自行寻找song.db数据库放置到tvbox下。"
*/
//import './lib/sqlite.js'
//import {Crypto} from 'assets://js/lib/cat.js';
import Crypto from './lib/crypto-d2.min.js'

let dataKey = 'K2q3kuCJEJex1RvkrmGUX4SnTWNeLprp';

//let dbName = 'song.db';  // 数据库路径
let dbName = '/storage/emulated/0/tvbox/song.db';  // 数据库路径
// let dbName = 'song_V3.1.0.db';  // 数据库路径
let songWordNums = "";
const pageSize = 500; // 每页显示记录数
const fixUrl = 'http://em.21dtv.com/songs/';
const fixScoreUrl = 'http://em.21dtv.com/scores/music/';

function dbQuery1(dbName, query) {
    const songDb = new DataBase(dbName);
    const data = songDb.prepare(query).all();
    songDb.close();
    return data;
}

function dbExecSql1(dbName, query) {
    const songDb = new DataBase(dbName);
    const data = songDb.exec(query);
    songDb.close();
    //console.log("eee:"+data);
    return data;
}

function dbInsert(dbName, query, ...ars) {
    const songDb = new DataBase(dbName);
    ongDb.prepare(query).run(ars);
    songDb.close();
}

let classes = [];

function init(ext) {
    if (ext && ext.indexOf(".db") > 0) {
        //dbName = ext;
    }
    //const songDb = new DataBase(dbName);
    /*const createSingerSQL = "CREATE TABLE IF NOT EXISTS singer_collect (" +
        "id TEXT PRIMARY KEY, " +
        "val TEXT NOT NULL, " +
        "ts INTEGER);";
    songDb.exec(createSingerSQL);
    
    createSongSQL = "CREATE TABLE IF NOT EXISTS song_collect (" +
        "id TEXT PRIMARY KEY, " +
        "val TEXT NOT NULL, " +
        "ts INTEGER);";
    songDb.exec(createSongSQL);*/
    /*const startTime = Date.now();
    dbExecSql1(dbName, "CREATE INDEX IF NOT EXISTS idx_song_language_acronym ON song(language_id, acronym_length)");
    const creationTime = Date.now() - startTime;
    console.log(`   ✅ 索引创建完成，耗时: ${creationTime}ms`);
    */
    //dbExecSql1(dbName, "CREATE INDEX IF NOT EXISTS idx_song_language_acronym ON song(language_id, acronym_length)");
    
    const query = "SELECT acronym_length, count(*) as num FROM song WHERE language_id IN (1,2,5,7) group by acronym_length order by acronym_length";
    const d = dbQuery1(dbName, query);
    //songDb.close();
    songWordNums = d.map(it => `${it.acronym_length} 字:=${it.acronym_length}`).join(',');
    // console.log(songWordNums);
}

async function home(filter) {
    classes = [];
    classes.push({
        type_id: JSON.stringify({type:'singer_collect',id:'singer_collect',name:'喜爱歌手',lname:'喜爱歌手'}),
        type_name: '喜爱歌手',
        type_flag: '[AN:取消歌手]1'
    }, {
        type_id: JSON.stringify({type:'song_collect',id:'song_collect',name:'喜爱的歌',lname:'喜爱的歌'}),
        type_name: '喜爱的歌',
        type_flag: '[AN:欢唱此歌,取消歌曲]1-11'
    }, {
        type_id: JSON.stringify({type:'singer',id:'singer'}),
        type_name: '歌手',
        type_flag: '[CFS][CFPY][AN:喜爱歌手][CFS:男性:=A1,女性:=A2,组合:=A3,大陆:=B1,港台:=B2,国外:=B3]4-00-S'
    },{
        type_id: JSON.stringify({type:'song',id:'song',name:'曲库',lname:'曲库'}),
        type_name: '曲库',
        type_flag: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]' + (songWordNums=='' ? '' : '[CFS:' + songWordNums + ']') + '1-11'
    },{
        type_id: JSON.stringify({type:'cate',id:'cate'}),
        type_name: '类型',
        type_flag: '1'
    },{
        type_id: JSON.stringify({type:'language',id:'language'}),
        type_name: '语言',
        type_flag: '1'
    }, {
        type_id: JSON.stringify({type:'华语歌手',id:'1'}),
        type_name: '男歌手',
        type_flag: '[CFPY][PY1][AN:喜爱歌手]2-00-S'
    }, {
        type_id: JSON.stringify({type:'华语歌手',id:'2'}),
        type_name: '女歌手',
        type_flag: '[CFPY][PY1][AN:喜爱歌手]2-00-S'
    }, {
        type_id: JSON.stringify({type:'华语歌手',id:'3'}),
        type_name: '组合歌手',
        type_flag: '[CFPY][PY1][AN:喜爱歌手]2-00-S'
    }, {
        type_id: JSON.stringify({type:'module_song',id:'3',name:'抖音',lname:'抖音'}),
        type_name: '抖音',
        type_flag: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]1-11'
    }, {
        type_id: JSON.stringify({type:'module_song',id:'4',name:'精选',lname:'精选'}),
        type_name: '精选',
        type_flag: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]1-11'
    }, {
        type_id: JSON.stringify({type:'module_song',id:'5',name:'高清',lname:'高清'}),
        type_name: '高清',
        type_flag: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]1-11'
    },{
        type_id: JSON.stringify({type:'score',id:'score',name:'乐谱',lname:'乐谱'}),
        type_name: '乐谱',
        type_flag: '1'
    });
    
    return JSON.stringify({
        'class': classes,
        'filters': null,
        'type_flag': '3-0-S',
        'invalid': false,
    });
}

async function homeVod(params) {
    let videos = [];
    let position = 0;
    classes.forEach(it => {
        const pic = svg[it.type_name] ? 'clan://svgtoimg?fill=99000000&bg=' + position + '&padding=400&svg=' + encodeURIComponent(svg[it.type_name]) : 'clan://assets/tab.png?bgcolor=' + position;
        videos.push({
            vod_id: 'tab:' + position,
            vod_name: it.type_name,
            vod_pic: pic,
        });
        position++;
    });
    
    try {
        const res = req('http://song.mysoto.cc/lycoosong/client/v5/app_db_version/latest', {
            method: 'get',
            headers: {
                'User-Agent': 'okhttp/3.8.0',
                'validator': await validator()
            },
            timeout: 5000,
        });
        const data = JSON.parse(res.content).data;
        
        videos.push({
            vod_id: '下载数据库$' + data.url,
            vod_name: '数据库 ' + data.versionName,
            vod_pic: 'clan://svgtoimg?fill=CC000000&bg=' + position + '&padding=400&svg=' + encodeURIComponent(svg.下载),
            vod_tag: 'action',
            vod_remarks: data.mediaUpdateTime.split(' ')[0],
        });
    } catch(e) {
        console.error('获取最新数据库:\n', e);
    }
    
    // videos.push({
    //     vod_id: '解密',
    //     vod_name: '解密',
    //     vod_pic: 'clan://svgtoimg?fill=CC000000&bg=' + position + '&padding=400&svg=' + encodeURIComponent(svg.下载),
    //     vod_tag: 'action',
    // });
    
    return JSON.stringify({
        'list': videos,
    });
}

function category(tid, pg, filter, extend) {
    pg = pg || 1;
    extend = extend || {};
    
    let pageIndex = pg - 1;
    let offset = pageIndex * pageSize; // 计算当前页的偏移量
    const cid = JSON.parse(tid);
    
    let videos = [];
    let query = '';
    let data = [];
    let cnt = 0;
    if (cid.type == 'cate') {
        query = "SELECT id, name, (SELECT COUNT(*) FROM song_type WHERE category_id=song_category.id) AS num FROM song_category LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'type',id:it.id,name:it.name,lname:it.name}),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.num + '条',
                vod_tag: 'folder',
                vod_style: '1',
            });
        });
    } else if (cid.type == 'type') {
        query = "SELECT id, name, (SELECT COUNT(*) FROM song WHERE type_id=song_type.id) AS num"
            + " FROM song_type"
            + " WHERE category_id=" + cid.id
            + " LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'type_song',id:it.id,name:it.name,lname:cid.lname+'-'+it.name}),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.num + '首',
                vod_tag: 'folder',
                vod_style: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]' + (songWordNums=='' ? '' : '[CFS:' + songWordNums + ']') + '1-11',
            });
        });
    } else if (cid.type == 'type_song') {
        let customFilter = '1';
        let wd = '';
        if (extend.selection) {
            wd = extend.selection.trim();
            customFilter = "acronym_length=" + wd + " AND language_id IN (1,2,5,7)";
        } else if (extend.custom) {
            wd = extend.custom.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(singer_names like '%" + words[0] + "%' AND name like '%" + words[1] + "%')";
            } else {
                customFilter = "(singer_names like '%" + wd + "%' OR name like '%" + wd + "%')";
            }
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(acronym like '%" + words[1] + "%' AND singer_names in (SELECT name FROM singer WHERE acronym like '%" + words[0] + "%'))";
            } else {
                customFilter = "(acronym like '%" + wd + "%' OR singer_names in (SELECT name FROM singer WHERE acronym like '%" + wd + "%'))";
            }
        }
        query = "SELECT name, singer_names, number, format, mtv_or_vcd, edition"
            + " FROM song"
            + " WHERE type_id=" + cid.id + " AND " + customFilter
            + " ORDER BY temperature DESC, acronym COLLATE NOCASE"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        console.log(query);
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: fixUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format + '#' + it.singer_names + '-' + it.name + '#' + cid.lname + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.singer_names + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
            });
        });
        if (videos.length > 1 && pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE type_id=" + cid.id + " AND " + customFilter;
            const d = dbQuery1(dbName, query);
            videos.unshift({
                vod_id: JSON.stringify({type:'type_song_page',id:cid.id,name:cid.name + (wd == '' ? '' : '-' + wd),lname:cid.lname + (wd == '' ? '' : '-' + wd),filter:customFilter}),
                vod_name: cid.name + (wd == '' ? '' : '-' + wd) + ' [分页]',
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: d[0].num + '首 ' + Math.floor((d[0].num - 1) / pageSize + 1) + '页',
                vod_tag: 'folder',
                vod_style: '1',
            });
        }
    } else if (cid.type == 'type_song_page') {
        if (pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE type_id=" + cid.id + " AND " + cid.filter;
            data = dbQuery1(dbName, query);
            if (data.length > 0) {
                for (let i = 0; i < data[0].num; i += pageSize) {
                    const pageNo = i / pageSize + 1;
                    const name = cid.lname + (data[0].num > pageSize ? ' (第' + pageNo + '页)' : '');
                    videos.push({
                        vod_id: 'multi_type_song#' + name + '#' + cid.id + '#' + i + '#' + cid.filter,
                        vod_name: '第 ' + pageNo + ' 页',
                        vod_pic: 'clan://assets/collect.png',
                        vod_remarks: (i + 1) + '~' + (data[0].num > pageNo * pageSize ? i + pageSize : data[0].num)
                    });
                }
            }
        }
    } else if (cid.type == 'singer') {
        let customFilter = '1';
        let wd = '';
        if (extend.selection) {
            wd = extend.selection.trim();
            const fix = wd.substring(0, 1);
            const val = wd.substring(1);
            if (fix == 'A') {
                customFilter = "singer.form_id='" + val + "'";
            } else if (fix == 'B') {
                customFilter = "singer.region_id='" + val + "'";
            } else {
                customFilter = "singer.name like '%" + wd + "%'";
            }
        } else if (extend.custom) {
            wd = extend.custom.trim();
            customFilter = "singer.name like '%" + wd + "%'";
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            customFilter = "singer.acronym like '%" + wd + "%'";
        }
        query = "SELECT distinct singer.id, singer.name, singer_form.name as form_name, singer_region.name as region_name, (SELECT COUNT(*) FROM song WHERE singer_names=singer.name) AS num"
            + " FROM singer left join singer_form on singer.form_id=singer_form.id left join singer_region on singer.region_id=singer_region.id"
            + " WHERE " + customFilter
            + " ORDER BY singer.id"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        console.log(query);
        data = dbQuery1(dbName, query);
        console.log(JSON.stringify(data));
        data.forEach(it => {
            videos.push({
                vod_id: 'singer#' + it.name,
                vod_name: it.name,
                vod_pic: 'http://txysong.mysoto.cc/singers/' + it.id + '.jpg',
                vod_remarks: it.region_name + ' ' + it.form_name + ' ' + it.num + '首',
            });
        });
    } else if (cid.type == 'song') {
        let customFilter = '1';
        let wd = '';
        let extPageSize = extend.pageSize ? extend.pageSize : pageSize;
        offset = pageIndex * extPageSize; // 计算当前页的偏移量
        if (extend.selection) {
            wd = extend.selection.trim();
            customFilter = "(acronym_length=" + wd + " AND language_id IN (1,2,5,7))";
        } else if (extend.custom) {
            wd = extend.custom || extend.selection;
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(singer_names like '%" + words[0] + "%' AND name like '%" + words[1] + "%')";
            } else {
                customFilter = "(singer_names like '%" + wd + "%' OR name like '%" + wd + "%')";
            }
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(acronym like '%" + words[1] + "%' AND singer_names in (SELECT name FROM singer WHERE acronym like '%" + words[0] + "%'))";
            } else {
                // customFilter = "(acronym like '%" + wd + "%' OR singer_names in (SELECT name FROM singer WHERE acronym like '%" + wd + "%'))";
                customFilter = "(acronym like '%" + wd + "%')";
            }
        }
        query = "SELECT name, singer_names, number, format, mtv_or_vcd, edition"
            + " FROM song"
            + " WHERE " + customFilter
            + " ORDER BY temperature DESC, acronym COLLATE NOCASE"
            + " LIMIT " + extPageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: fixUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format + '#' + it.singer_names + '-' + it.name + '#' + cid.lname + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.singer_names + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
            });
        });
        if (videos.length > 1 && pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE " + customFilter;
            const d = dbQuery1(dbName, query);
            videos.unshift({
                vod_id: JSON.stringify({type:'song_page',id:cid.id,name:cid.name + (wd == '' ? '' : '-' + wd),lname:cid.lname + (wd == '' ? '' : '-' + wd),filter:customFilter}),
                vod_name: cid.name + (wd == '' ? '' : '-' + wd) + ' [分页]',
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: d[0].num + '首 ' + Math.floor((d[0].num - 1) / pageSize + 1) + '页',
                vod_tag: 'folder',
                vod_style: '1',
            });
        }
    } else if (cid.type == 'song_page') {
        if (pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE " + cid.filter;
            data = dbQuery1(dbName, query);
            if (data.length > 0) {
                for (let i = 0; i < data[0].num; i += pageSize) {
                    const pageNo = i / pageSize + 1;
                    const name = cid.lname + (data[0].num > pageSize ? ' (第' + pageNo + '页)' : '');
                    videos.push({
                        vod_id: 'multi_song#' + name + '#' + i + '#' + cid.filter,
                        vod_name: '第 ' + pageNo + ' 页',
                        vod_pic: 'clan://assets/collect.png',
                        vod_remarks: (i + 1) + '~' + (data[0].num > pageNo * pageSize ? i + pageSize : data[0].num)
                    });
                }
            }
        }
    } else if (cid.type == 'language') {
        query = "SELECT id, name, (SELECT COUNT(*) FROM song WHERE language_id=song_language.id) AS num"
            + " FROM song_language"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        console.log(query);
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'language_song',id:it.id,name:it.name,lname:it.name}),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.num + '首',
                vod_tag: 'folder',
                vod_style: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]' + (songWordNums=='' ? '' : '[CFS:' + songWordNums + ']') + '1-11',
            });
        });
    } else if (cid.type == 'language_song') {
        let customFilter = '1';
        let wd = '';
        if (extend.selection) {
            wd = extend.selection.trim();
            customFilter = "acronym_length=" + wd + " AND language_id IN (1,2,5,7)";
        } else if (extend.custom) {
            wd = extend.custom.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(singer_names like '%" + words[0] + "%' AND name like '%" + words[1] + "%')";
            } else {
                customFilter = "(singer_names like '%" + wd + "%' OR name like '%" + wd + "%')";
            }
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(acronym like '%" + words[1] + "%' AND singer_names in (SELECT name FROM singer WHERE acronym like '%" + words[0] + "%'))";
            } else {
                customFilter = "(acronym like '%" + wd + "%' OR singer_names in (SELECT name FROM singer WHERE acronym like '%" + wd + "%'))";
            }
        }
        query = "SELECT name, singer_names, number, format, mtv_or_vcd, edition"
            + " FROM song"
            + " WHERE language_id=" + cid.id + " AND " + customFilter
            + " ORDER BY temperature DESC, acronym COLLATE NOCASE"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: fixUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format + '#' + it.singer_names + '-' + it.name + '#' + cid.lname + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.singer_names + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
            });
        });
        if (videos.length > 1 && pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE language_id=" + cid.id + " AND " + customFilter;
            const d = dbQuery1(dbName, query);
            videos.unshift({
                vod_id: JSON.stringify({type:'language_song_page',id:cid.id,name:cid.name + (wd == '' ? '' : '-' + wd),lname:cid.lname + (wd == '' ? '' : '-' + wd),filter:customFilter}),
                vod_name: cid.name + (wd == '' ? '' : '-' + wd) + ' [分页]',
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: d[0].num + '首 ' + Math.floor((d[0].num - 1) / pageSize + 1) + '页',
                vod_tag: 'folder',
                vod_style: '1',
            });
        }
    } else if (cid.type == 'language_song_page') {
        if (pg == 1) {
            query = "SELECT COUNT(*) as num FROM song WHERE language_id=" + cid.id + " AND " + cid.filter;
            data = dbQuery1(dbName, query);
            if (data.length > 0) {
                for (let i = 0; i < data[0].num; i += pageSize) {
                    const pageNo = i / pageSize + 1;
                    const name = cid.lname + (data[0].num > pageSize ? ' (第' + pageNo + '页)' : '');
                    videos.push({
                        vod_id: 'multi_language_song#' + name + '#' + cid.id + '#' + i + '#' + cid.filter,
                        vod_name: '第 ' + pageNo + ' 页',
                        vod_pic: 'clan://assets/collect.png',
                        vod_remarks: (i + 1) + '~' + (data[0].num > pageNo * pageSize ? i + pageSize : data[0].num)
                    });
                }
            }
        }
    } else if (cid.type == 'module_song') {
        let customFilter = '1';
        let wd = '';
        if (extend.custom) {
            wd = extend.custom.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(singer_names like '%" + words[0] + "%' AND name like '%" + words[1] + "%')";
            } else {
                customFilter = "(singer_names like '%" + wd + "%' OR name like '%" + wd + "%')";
            }
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(acronym like '%" + words[1] + "%' AND singer_names in (SELECT name FROM singer WHERE acronym like '%" + words[0] + "%'))";
            } else {
                // customFilter = "(acronym like '%" + wd + "%' OR singer_names in (SELECT name FROM singer WHERE acronym like '%" + wd + "%'))";
                customFilter = "(acronym like '%" + wd + "%')";
            }
        }
        query = "SELECT name, singer_names, number, format, mtv_or_vcd, edition"
            + " FROM song_module_item left join song on song_module_item.song_number=song.number"
            + " WHERE song_module_item.song_module_id=" + cid.id + " AND " + customFilter
            + " ORDER BY song.temperature DESC"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: fixUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format + '#' + it.singer_names + '-' + it.name + '#' + cid.lname + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.singer_names + ' · ' + it.mtv_or_vcd + (it.edition == '' ? '' : ' · ' + it.edition),
            });
        });
        if (videos.length > 1 && pg == 1) {
            query = "SELECT COUNT(*) as num"
                + " FROM song_module_item left join song on song_module_item.song_number=song.number"
                + " WHERE song_module_item.song_module_id=" + cid.id + " AND " + customFilter;
            const d = dbQuery1(dbName, query);
            videos.unshift({
                vod_id: JSON.stringify({type:'module_song_page',id:cid.id,name:cid.name + (wd == '' ? '' : '-' + wd),lname:cid.lname + (wd == '' ? '' : '-' + wd),filter:customFilter}),
                vod_name: cid.name + (wd == '' ? '' : '-' + wd) + ' [分页]',
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: d[0].num + '首 ' + Math.floor((d[0].num - 1) / pageSize + 1) + '页',
                vod_tag: 'folder',
                vod_style: '1',
            });
        }
    } else if (cid.type == 'module_song_page') {
        if (pg == 1) {
            query = "SELECT COUNT(*) as num"
                + " FROM song_module_item left join song on song_module_item.song_number=song.number"
                + " WHERE song_module_item.song_module_id=" + cid.id + " AND " + cid.filter;
            data = dbQuery1(dbName, query);
            if (data.length > 0) {
                for (let i = 0; i < data[0].num; i += pageSize) {
                    const pageNo = i / pageSize + 1;
                    const name = cid.lname + (data[0].num > pageSize ? ' (第' + pageNo + '页)' : '');
                    videos.push({
                        vod_id: 'multi_module_song#' + name + '#' + cid.id + '#' + i + '#' + cid.filter,
                        vod_name: '第 ' + pageNo + ' 页',
                        vod_pic: 'clan://assets/collect.png',
                        vod_remarks: (i + 1) + '~' + (data[0].num > pageNo * pageSize ? i + pageSize : data[0].num)
                    });
                }
            }
        }
    } else if (cid.type == 'score') {
        query = "SELECT type, type_name, count(*) as num"
            + " FROM music_score"
            + " GROUP BY type"
            + " ORDER BY type"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: JSON.stringify({type:'score_song',id:it.type,name:it.type_name,lname:it.type_name}),
                vod_name: it.type_name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.num + '首',
                vod_tag: 'folder',
                vod_style: '[CFS][CFPY][AN:欢唱此歌,喜爱的歌]1-11',
            });
        });
    } else if (cid.type == 'score_song') {
        let customFilter = '1';
        let wd = '';
        if (extend.custom) {
            wd = extend.custom.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(singer like '%" + words[0] + "%' AND name like '%" + words[1] + "%')";
            } else {
                customFilter = "(singer like '%" + wd + "%' OR name like '%" + wd + "%')";
            }
        } else if (extend.custom_pinyin) {
            wd = extend.custom_pinyin.trim();
            const words = wd.split('-');
            if (words.length > 1) {
                customFilter = "(acronym like '%" + words[1] + "%' AND singer in (SELECT name FROM singer WHERE acronym like '%" + words[0] + "%'))";
            } else {
                customFilter = "(acronym like '%" + wd + "%' OR singer in (SELECT name FROM singer WHERE acronym like '%" + wd + "%'))";
            }
        }
        query = "SELECT name, singer, number, format"
            + " FROM music_score"
            + " WHERE type=" + cid.id + " AND " + customFilter
            // + " ORDER BY acronym COLLATE NOCASE"
            + " LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: fixScoreUrl + it.number + '.' + it.format + '#' + it.singer + '-' + it.name + '#' + cid.lname,
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_remarks: it.singer,
            });
        });
        if (videos.length > 1 && pg == 1) {
            query = "SELECT COUNT(*) as num FROM music_score WHERE type=" + cid.id + " AND " + customFilter;
            const d = dbQuery1(dbName, query);
            videos.unshift({
                vod_id: JSON.stringify({type:'score_song_page',id:cid.id,name:cid.name + (wd == '' ? '' : '-' + wd),lname:cid.lname + (wd == '' ? '' : '-' + wd),filter:customFilter}),
                vod_name: cid.name + (wd == '' ? '' : '-' + wd) + ' [分页]',
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: d[0].num + '首 ' + Math.floor((d[0].num - 1) / pageSize + 1) + '页',
                vod_tag: 'folder',
                vod_style: '1',
            });
        }
    } else if (cid.type == 'score_song_page') {
        if (pg == 1) {
            query = "SELECT COUNT(*) as num FROM music_score WHERE type=" + cid.id + " AND " + cid.filter;
            data = dbQuery1(dbName, query);
            if (data.length > 0) {
                for (let i = 0; i < data[0].num; i += pageSize) {
                    const pageNo = i / pageSize + 1;
                    const name = cid.lname + (data[0].num > pageSize ? ' (第' + pageNo + '页)' : '');
                    videos.push({
                        vod_id: 'multi_score_song#' + name + '#' + cid.id + '#' + i + '#' + cid.filter,
                        vod_name: '第 ' + pageNo + ' 页',
                        vod_pic: 'clan://assets/collect.png',
                        vod_remarks: (i + 1) + '~' + (data[0].num > pageNo * pageSize ? i + pageSize : data[0].num)
                    });
                }
            }
        }
    } else if (cid.type =='华语歌手') {
        const cate = cid.id;
        let letter = '';
        if (extend.custom_pinyin) {
            letter = extend.custom_pinyin.substring(0, 1);
        }
        const url = `https://wapi.kuwo.cn/api/www/artist/artistInfo?category=${cate}&prefix=${letter}&pn=${pg}&rn=60`;
        const _data = req(url);
        const data = JSON.parse(_data.content).data.artistList;
        data.forEach(it => {
            videos.push({
                vod_id: 'singer#' + it.name,
                vod_name: it.name,
                vod_pic: 'clan://assets/ktvlogo.jpg',
                vod_pic: it.pic
            });
        });
    } else if (cid.type == 'singer_collect') {
        /*query = "SELECT val"
            + " FROM singer_collect"
            + " ORDER BY ts DESC"
            + " LIMIT ? OFFSET ?";
        data = dbQuery1(dbName, query, [pageSize, offset]);
        */
        query = "SELECT val"
             + " FROM singer_collect"
             + " ORDER BY ts DESC"
             + " LIMIT " + pageSize + " OFFSET " + offset;
         data = dbQuery1(dbName, query);
        data.forEach(it => {
            videos.push({
                vod_id: 'singer#' + it.val,
                vod_name: it.val,
                vod_pic: 'clan://assets/ktvlogo.jpg',
            });
        });
    } else if (cid.type == 'song_collect') {
        query = "SELECT val FROM song_collect ORDER BY ts DESC LIMIT " + pageSize + " OFFSET " + offset;
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            try {
                console.warn(it);
                const its = it.val.split('$');
                const arr = its[1].split('#');
                videos.push({
                    vod_id: its[1],
                    vod_name: its[0],
                    vod_pic: 'clan://assets/ktvlogo.jpg',
                    vod_remarks: arr.length > 2 ? arr[1].split('-')[0] : '',
                });
            } catch(e) {
                console.error(e);
            }
        });
        if (data.length > 1) {
            videos.unshift({
                vod_id: '喜爱的歌#合集',
                vod_name: '[合集] 喜爱的歌' + (pg > 1 ? ' ' + pg : ''),
                vod_pic: 'clan://assets/collect.png',
                vod_remarks: data.length + ' 首',
            });
        }
    }
    
    return JSON.stringify({
        'page': pg,
        'list': videos,
    });
}

function detail(id) {
    const urls = [];
    
    const ids = id.split('#');
    
    let _stype = ids[0];
    let _sname = ids[1];
    let _vname = '';
    let _content = '';
    
    let query = '';
    let data = [];
    switch (_stype) {
        case 'singer':
            _vname = '歌手';
            query = "SELECT name, singer_names, number, format, edition FROM song WHERE singer_names LIKE '%" + _sname + "%' ORDER BY temperature DESC, acronym COLLATE NOCASE LIMIT 1000";
            break;
        case 'name':
            _vname = '歌名';
            query = "SELECT name, singer_names, number, format, edition FROM song WHERE name LIKE '%" + _sname + "%' ORDER BY temperature DESC, acronym COLLATE NOCASE LIMIT 1000";
            break;
        case 'multi_song':
            _vname = '合集';
            query = "SELECT name, singer_names, number, format, edition FROM song WHERE " + ids[3] + " ORDER BY temperature DESC, acronym COLLATE NOCASE LIMIT " + pageSize + " OFFSET " + ids[2];
            break;
        case 'multi_type_song':
            _vname = '合集';
            query = "SELECT name, singer_names, number, format, edition FROM song WHERE type_id=" + ids[2] + " AND " + ids[4] + " ORDER BY temperature DESC, acronym COLLATE NOCASE LIMIT " + pageSize + " OFFSET " + ids[3];
            break;
        case 'multi_language_song':
            _vname = '合集';
            query = "SELECT name, singer_names, number, format, edition FROM song WHERE language_id=" + ids[2] + " AND " + ids[4] + " ORDER BY temperature DESC, acronym COLLATE NOCASE LIMIT " + pageSize + " OFFSET " + ids[3];
            break;
        case 'multi_module_song':
            _vname = '合集';
            query = "SELECT name, singer_names, number, format, mtv_or_vcd, edition"
                + " FROM song_module_item left join song on song_module_item.song_number=song.number"
                + " WHERE song_module_item.song_module_id=" + ids[2] + " AND " + ids[4]
                + " ORDER BY song.temperature DESC"
                + " LIMIT " + pageSize + " OFFSET " + ids[3];
            break;
        case 'multi_score_song':
            _vname = '合集';
            query = "SELECT name, singer as singer_names, number, format, '' as mtv_or_vcd, '' as edition"
                + " FROM music_score"
                + " WHERE type=" + ids[2] + " AND " + ids[4]
                // + " ORDER BY acronym COLLATE NOCASE"
                + " LIMIT " + pageSize + " OFFSET " + ids[3];
            data = dbQuery1(dbName, query);
            data.forEach(it => {
                urls.push(it.singer_names + '-' + it.name + (it.edition == '' ? '' : ' · ' + it.edition) + '$' + fixScoreUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format);
            });
            break;
        case '点唱历史':
            _vname = '点唱历史';
            const ktv = JSON.parse(getCaches('ktvHistory'));
            ktv.forEach(it => {
                try {
                    const its = it.data.split('$');
                    urls.push(its[0] + '$' + its[1].split('#')[0]);
                } catch(e){}
            });
            if (urls.length == 0) {
                urls.push('没有点唱历史$null');
            }
            break;
        case '喜爱的歌':
            _vname = '喜爱的歌';
            query = "SELECT val FROM song_collect ORDER BY ts DESC";
            data = dbQuery1(dbName, query);
            data.forEach(it => {
                try {
                    if (it.val.indexOf('$http') > 0) {
                        const its = it.val.split('$');
                        urls.push(its[0] + '$' + its[1].split('#')[0]);
                    }
                } catch(e){
                    console.error(e);
                }
            });
            if (urls.length == 0) {
                urls.push('没有喜爱的歌$null');
            }
            break;
        default:
            _vname = '单曲';
            _content = ids[2];
            urls.push(_sname + '$' + _stype);
            break;
    }
    
    if (urls.length == 0) {
        data = dbQuery1(dbName, query);
        data.forEach(it => {
            urls.push(it.singer_names + '-' + it.name + (it.edition == '' ? '' : ' · ' + it.edition) + '$' + fixUrl + (it.edition.indexOf('NewHD') < 0 ? '' : '720/') + it.number + '.' + it.format);
        });
    }
    
    let vod = {
        vod_id: id,
        vod_name: `${_vname}: ${_sname}`,
        vod_pic: 'clan://assets/ktvlogo.jpg',
        vod_play_from: 'mv30w',
        vod_play_url: urls.join('#'),
        vod_content: _content,
        vod_action: '选歌欢唱:=select,选歌协同推送:=select,批量下载:=select'
    };
    
    return JSON.stringify({
        'list': [vod]
    });
    
}

async function search(wd, quick, pg) {
    pg = pg || 1;
    const tid = JSON.stringify({type:'song',id:'song',name:'曲库',lname:'曲库'});
    const extend = {custom:wd, pageSize:10};
    return category(tid, pg, true, extend);
}

async function action(action, value) {
    if (action === '喜爱歌手') {
        value = value.split('$')[0].split('-')[0];
        const key = MD5('singer:' + value);
        const sql = "INSERT OR REPLACE INTO singer_collect (id, val, ts) VALUES ('" + key + "','" + value + "', strftime('%s', 'now'));";
        if (dbExecSql1(dbName, sql)) {
            console.log(dbQuery1(dbName, "select * from singer_collect"));
            return JSON.stringify({
                action: {
                    actionId: '__refresh_list__',
                    listTab: '喜爱歌手'
                },
                toast: '喜爱歌手：' + value
            });
        } else {
            return '保存失败';
        }
    }
    if (action === '取消歌手') {
        value = value.split('$')[0].split('-')[0];
        const key = MD5('singer:' + value);
        const sql = "DELETE FROM singer_collect WHERE id='" + key + "';";
        if (dbExecSql1(dbName, sql)) {
            console.log(dbQuery1(dbName, "select * from singer_collect"));
            return JSON.stringify({
                action: {
                    actionId: '__refresh_list__',
                },
                toast: '取消收藏：' + value
            });
        } else {
            return '保存失败';
        }
    }
    
    if (action === '喜爱的歌') {
        console.warn('喜爱的歌:', value);
        try {
            let songName, key;
            if (value.indexOf('$http') > 0) {
                songName = value.split('$')[0];
            } else {
                const d = JSON.parse(value);
                songName = d.series[0].name;
                value = d.series[0].name + '$' + d.series[0].url + '#' + d.name;
            }
            key = MD5('song:' + value);
            const sql = "INSERT OR REPLACE INTO song_collect (id, val, ts) VALUES ('" + key + "','" + value + "', strftime('%s', 'now'));";
            if (dbExecSql1(dbName, sql, [key, value])) {
                console.log(dbQuery1(dbName, "select * from song_collect"));
                return JSON.stringify({
                    action: {
                        actionId: '__refresh_list__',
                        listTab: '喜爱的歌'
                    },
                    toast: '喜爱的歌：' + songName
                });
            } else {
                return '保存失败';
            }
        } catch(e) {
            console.error(e);
            return '出错了';
        }
    }
    if (action === '取消歌曲') {
        const songName = value.split('$')[0];
        const key = MD5('song:' + value);
        const sql = "DELETE FROM song_collect WHERE id='" + key + "';";
        if (dbExecSql1(dbName, sql)) {
            console.log(dbQuery1(dbName, "select * from song_collect"));
            return JSON.stringify({
                action: {
                    actionId: '__refresh_list__',
                },
                toast: '取消收藏：' + songName
            });
        } else {
            return '保存失败';
        }
    }
    
    if (action == '欢唱此歌') {
        console.log(value);
        const d = value.split('#')[0].split('$');
        if (d.length < 2) return '欢唱参数缺失';
        return JSON.stringify({
            action: {
                actionId: '__ktvplayer__',
                name: d[0],
                url: 'play://link=2&sitekey=' + __sourceKey + '&play=' + d[1]
            },
            toast: ''
        });        
    }
    
    // if (action == '单推协同') {
    //     const data = JSON.parse(value);
    //     const d = data.series[0];
    //     return {
    //         action: {
    //             type: 'remote',
    //             actionId: 'ktv',
    //             name: d.name,
    //             url: await getPlayUrl(d.url)
    //         }
    //     }
    // }
    
    if (action == '选歌协同推送') {
        const data = JSON.parse(value);
        const ktv = [];
        let n = 0;
        let msg = '';
        // const sign = await validator();
        // const proxy = getAddress(true) + "getplay?link=2&sitekey=" + __sourceKey + "&play=";
        const proxy = "play://link=2&sitekey=" + __sourceKey + "&play=";
        for (let d of data.series) {
            try {
                ktv.push({
                    name: d.name,
                    // url: await getPlayUrl(d.url, sign)
                    url: proxy + d.url
                });
                // n++;
                // if (n >= 20) {
                //     msg = '限定20条';
                //     break;
                // }
            } catch(e) {
                console.error(e);
            }
        }
        return {
            action: {
                type: 'remote',
                actionId: 'ktv',
                name: data.name,
                url: ktv
            },
            toast: msg,
        }
    }
    
    if (action == '选歌欢唱') {
        // {"name":"单曲: 王琪-可可托海的牧羊人","flag":"mv30w","series":[{"name":"王琪-可可托海的牧羊人","url":"http://em.21dtv.com/songs/60194695.mkv"}]}
        const data = JSON.parse(value);
        const ktv = [];
        let n = 0;
        let msg = '';
        // const sign = await validator();
        // const proxy = getAddress(true) + "getplay?link=2&sitekey=" + __sourceKey + "&play=";
        const proxy = "play://link=2&sitekey=" + __sourceKey + "&play=";
        for (let d of data.series) {
            try {
                ktv.push({
                    name: d.name,
                    // url: await getPlayUrl(d.url, sign)
                    url: proxy + d.url
                });
                // n++;
                // if (n >= 20) {
                //     msg = '限定20条';
                //     break;
                // }
            } catch(e) {
                console.error(e);
            }
        }
        return {
            action: {
                actionId: '__ktvplayer__',
                name: data.name,
                url: ktv
            },
            toast: msg,
        }
    }
    
    if (action == '批量下载') {
        const obj = JSON.parse(value);
        const items = [];
        let n = 0;
        let msg = '';
        // const sign = await validator();
        const proxy = "play://link=2&sitekey=" + __sourceKey + "&play=";
        for (let d of obj.series) {
            try {
                items.push({
                    name: obj.name + '_' + d.name,
                    // url: await getPlayUrl(d.url, sign)
                    url: proxy + d.url
                });
                n++;
                if (n >= 100) {
                    msg = '限定100条';
                    break;
                }
            } catch(e) {
                console.error(e);
            }
        }
        return {
            action: {
                type: 'download',
                data: {
                    items: items,
                    headers: {}
                }
            },
            toast: msg,
        }
    }
    
    if (action == '下载数据库') {
        return {
            action: {
                type: 'download',
                data: {
                    items: [
                        {
                            name: value.match(/\/([^\/]+)\.db$/)[1],
                            url: value
                        }
                    ],
                    headers: {}
                }
            }
        }
    }
    
    if (action == '解密') {
        return JSON.stringify({
            action: {
                actionId: '执行解密',
                id: 'content',
                type: 'input',
                title: '解密',
                tip: '请输入解密内容',
                button: 3,
			    keep: true,
            }
        });
    }
    if (action === '执行解密') {
        const content = JSON.parse(value).content;
        if (content === '') return '';
        
        const data = decrypt(content, dataKey);
        return JSON.stringify({
            action: {
                actionId: '__keep__',
                msg: data
            }
        });
    }
    
    return '';
}


async function getPlayUrl(id, sign) {
    const number = id.match(/\/(\d+)\./)[1];
    let data = JSON.stringify(encrypt(`{"number":${number}}`,dataKey));
    // console.warn(data)
    try {
        let options = {
            headers: {
                'User-Agent': 'okhttp/3.8.0',
                'validator': sign,
                'Content-Type': 'application/json; charset=utf-8'
            },
            method: 'post',
            data: data,
            timeout: 5000,
        };
        let res = await req('http://song.mysoto.cc/lycoosong/client/v5/song/query/url', options);
        // console.warn(res.content)
        let res2 = JSON.parse(decrypt(JSON.parse(res.content), dataKey));
        return res2.data || id;
    } catch (e) {
        console.error(e);
    }
    return id;
}

async function play(flag, id, flags) {
    const number = id.match(/\/(\d+)\./)[1];
    let data = JSON.stringify(encrypt(`{"number":${number}}`,dataKey));
    // console.warn(data)
    try {
        let options = {
            headers: {
                'User-Agent': 'okhttp/3.8.0',
                'validator': await validator(),
                'Content-Type': 'application/json; charset=utf-8'
            },
            method: 'post',
            data: data,
            timeout: 5000,
        };
        let res = await req('http://song.mysoto.cc/lycoosong/client/v5/song/query/url', options);
        let res2 = JSON.parse(decrypt(JSON.parse(res.content), dataKey));
        // console.warn('返回数据：', res.content, '\n解密数据：', res2);
        return JSON.stringify({
            parse: 0,
            url: res2.data || id,
            header: {
                'User-Agent': 'okhttp/3.8.0'
            },
            playerType: 2,
            errorPlayNext: true
        });
    } catch (e) {
        console.error(e);
    }
}

function encrypt(data, key, iv) {
    try {
        let encKey = Crypto.enc.Utf8.parse(key);
        let encOpts = {
            padding: Crypto.pad.Pkcs7
        };
        if (iv && iv.trim() !== '') {
            let encIv = Crypto.enc.Utf8.parse(iv);
            encOpts.iv = encIv;
            encOpts.mode = Crypto.mode.CBC;
        } else {
            encOpts.mode = Crypto.mode.ECB;
        }
        let encResult = Crypto.AES.encrypt(data, encKey, encOpts);
        return encResult.toString();
    } catch (e) {
        return null;
    }
}

function decrypt(encryptedData, key, iv) {
    try {
        if (!encryptedData) { return null; }
        let decKey = Crypto.enc.Utf8.parse(key);
        let decOpts = {
            padding: Crypto.pad.Pkcs7
        };
        if (iv && iv.trim() !== '') {
            let decIv = Crypto.enc.Utf8.parse(iv);
            decOpts.iv = decIv;
            decOpts.mode = Crypto.mode.CBC;
        } else {
            decOpts.mode = Crypto.mode.ECB;
        }
        let decResult = Crypto.AES.decrypt(encryptedData, decKey, decOpts);
        return decResult.toString(Crypto.enc.Utf8);
    } catch (e) {
        return null;
    }
}


async function validator(){
    // http://txysong.mysoto.cc/singers/160.jpg
    // /lycoosong/client/v5/singer/query/list
    
    // return 'XIrREYaaqHAt/mdtC5fNDuxuM3SKCqoJQdNqLcRnxQCs5M4WZLZCUPltChWEH9WnDcET8sthZgJY62nbstpcYb85UMy8xQWNWv1ECKa3VRPDngBZDe5YrWvdGvVyf6flK5dzwCY5fKxpjK4aVqtJpDPA1oNcZyM3L8efSKoX0XWJOFWR12KsDoPMIoO1eUNQ';
    const data = {
        mac: "0A0ADB298C24",
        sn: "n70LMjY7fCa8OBCO8Y",
        timestamp: Date.now(),
        status: "success"
    };
    
    data.sign = MD5(MD5(data.sn + data.mac + data.timestamp + "-1469574415MYSOTO_BOOMING") + data.mac + data.sn);
    
    // 签名加密算法
    // AES/CBC/PKCS
    // key：wojiubugaosunimenglalisadeyauoei
    // iv: nglalisadeyanlei
    
    // String aesX(String mode, boolean encrypt, String input, boolean inBase64, String key, String iv, boolean outBase64)

    // const data = '{"mac":"0A0ADB298C24","sign":"a6d8cbee928e2e515064183d40a2d583","sn":"n70LMjY7fCa8OBCO8Y","timestamp":"9999999999999","status":"success"}';
    const sign = encrypt(JSON.stringify(data), 'wojiubugaosunimenglalisadeyauoei', 'nglalisadeyanlei');
    console.warn(sign);
    return sign;
}

__JS_SPIDER__ = {
    init: init,
    home: home,
    homeVod: homeVod,
    category: category,
    detail: detail,
    play: play,
    search: search,
    extResult: null,
    action: action
};


const svg = {
    下载: '<svg t="1767791703097" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="2632" width="200" height="200"><path d="M892.5 879.2h-761c-18.4 0-33.3-14.9-33.3-33.3V679.5c0-18.4 14.9-33.3 33.3-33.3h30c18.4 0 33.3 14.9 33.3 33.3 0 4.5-0.9 8.9-2.6 12.8l-13 64.8c0 18.4 14.9 33.3 33.3 33.3h599c18.4 0 33.3-14.9 33.3-33.3l-13-64.8c-1.7-3.9-2.6-8.3-2.6-12.8 0-18.4 14.9-33.3 33.3-33.3h30c18.4 0 33.3 14.9 33.3 33.3v166.4c0 18.4-14.9 33.3-33.3 33.3z m-66.6-500.3v0.6c2.6 1.1 4.4 3.7 4.4 6.7s-1.8 5.6-4.4 6.7v0.4L520.7 706.1h-0.4c-1.1 2.6-3.7 4.4-6.7 4.4s-5.6-1.8-6.7-4.4h-0.4L201.4 393.2v-0.4c-2.6-1.1-4.4-3.7-4.4-6.7s1.8-5.6 4.4-6.7v-0.6h-13.9 207v-51c0-18.4 14.9-33.3 33.3-33.3h168.6c18.4 0 33.3 14.9 33.3 33.3v51H840h-14.1z m-224-115.4H422.1c-15.3 0-27.7-12.4-27.7-27.7s12.4-27.7 27.7-27.7h179.7c15.3 0 27.7 12.4 27.7 27.7s-12.3 27.7-27.6 27.7z m11-84.3H411.1c-9.2 0-16.6-7.5-16.6-16.6 0-9.2 7.5-16.6 16.6-16.6H613c9.2 0 16.6 7.5 16.6 16.6 0 9.2-7.5 16.6-16.7 16.6z" fill="" p-id="2633"></path></svg>',
    喜爱歌手: '<svg t="1767800652077" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="12569" width="200" height="200"><path d="M533.981867 929.245867v61.371733c0 18.432-14.779733 33.3824-32.9728 33.3824a33.1776 33.1776 0 0 1-32.938667-33.3824v-61.371733a100.1472 100.1472 0 0 1-65.911467-94.446934v-111.3088c0-55.330133 44.270933-100.181333 98.850134-100.181333 54.613333 0 98.884267 44.8512 98.884266 100.181333v111.274667a100.1472 100.1472 0 0 1-65.911466 94.481067zM347.682133 1024H255.044267C131.140267 1024 68.266667 966.656 68.266667 853.674667v-58.094934c0-88.746667 127.249067-204.049067 235.2128-263.850666-51.234133-61.44-83.694933-152.610133-83.694934-241.902934C219.784533 121.856 342.664533 0 512 0c169.301333 0 292.181333 121.856 292.181333 289.792 0 89.326933-32.426667 180.497067-83.694933 241.902933C828.484267 591.530667 955.733333 706.798933 955.733333 795.579733v58.094934c0 112.981333-62.8736 170.325333-186.811733 170.325333h-114.210133a33.1776 33.1776 0 0 1-32.9728-33.416533c0-18.432 14.779733-33.3824 32.9728-33.3824h114.210133c100.352 0 120.900267-41.403733 120.900267-103.5264v-58.094934c0-56.7296-127.044267-175.991467-238.4896-223.914666l-51.234134-22.016 43.690667-34.9184c54.784-43.793067 94.5152-138.376533 94.5152-224.938667 0-131.310933-93.047467-222.993067-226.304-222.993067S285.696 158.481067 285.696 289.792c0 86.493867 39.7312 181.077333 94.549333 224.904533l43.656534 34.9184-51.2 22.016c-111.479467 47.9232-238.523733 167.185067-238.523734 223.914667v58.094933c0 62.122667 20.5824 103.5264 120.900267 103.5264h92.603733c18.193067 0 32.9728 14.984533 32.9728 33.416534S365.8752 1024 347.682133 1024z m153.326934-333.9264c18.193067 0 32.9728 15.018667 32.9728 33.416533v111.274667c0 18.432-14.779733 33.416533-32.9728 33.416533a33.211733 33.211733 0 0 1-32.938667-33.3824v-111.3088c0-18.432 14.779733-33.416533 32.938667-33.416533" fill="#000000" p-id="12570"></path></svg>',
    喜爱的歌: '<svg t="1767800764925" class="icon" viewBox="0 0 1024 1024" version="1.1" xmlns="http://www.w3.org/2000/svg" p-id="15404" width="200" height="200"><path d="M877.7 300.2l-355.9-134c-16.4-6.2-34.9-3.9-49.3 6.1-14.5 10-23.1 26.4-23.1 44v69.9c-0.1 0.8-0.1 1.7 0 2.5v297.2c-32.7-41.7-84.7-68.7-143.2-68.7-98.6 0-178.9 76.8-178.9 171.2s80.3 171.2 178.9 171.2c97.9 0 177.7-75.7 178.9-169.2 0.1-0.6 0.1-1.3 0.1-1.9V313.3l391.6 147.4v123.2c-24.9-26.2-60.8-42.6-100.6-42.6-75.1 0-136.2 58.6-136.2 130.5 0 72 61.1 130.5 136.2 130.5s136.2-58.6 136.2-130.5V350.3c0-22.2-14-42.3-34.7-50.1z" p-id="15405"></path></svg>',
};


