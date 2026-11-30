import { load, _ } from 'assets://js/lib/cat.js';
import './fetch.js';

let nameId = {};
const ACTION_NAME = "豆瓣评论";
const star = ["☆☆☆☆☆", "★☆☆☆☆", "★★☆☆☆", "★★★☆☆", "★★★★☆", "★★★★★"];
async function action(action, value) {
    console.warn('收到动作：', action);
    if (action == '豆瓣评论') {
        console.log(value);
        try {
            if (value.indexOf('$') > 0) {
                const v = value.split('$');
                value = JSON.stringify({
                    name: v[0],
                    page: 1
                });
            }
            const info = JSON.parse(value);
            let vid = info.vid || nameId[info.name];
            if (!vid) {
                const url = 'https://bao.lanmeio.com/douban/dban.php?msg=' + encodeURIComponent(info.name);
                const res = await request(url);
                console.warn(url, '\n', res);
                const data = res.results;
                if (!data || data.length < 1) {
                    return '没有搜索到影视剧';
                }
                
                if (data.length > 1) {
                    const option = [];
                    for (let it of data) {
                        if (it.target_type == 'tv' || it.target_type == 'movie') {
                            option.push( it.title + '$' + JSON.stringify({vid:it.id, name:it.title, page:1}) + '$' + it.type_name );
                        }
                    };
                    if (option.length > 1) {
                        return JSON.stringify({
                            action: {
                                actionId: '豆瓣评论',
                                id: 'vodname',
                                type: 'menu',
                                title: '评论搜索选择',
                                width: 520,
                                option: option,
                                selectedIndex: 0
                            }
                        });
                    }
                }
                
                vid = data[0].id;
                info.id = data[0].vid;
                nameId[info.name] = vid;
                info.name = data[0].title;
                nameId[info.name] = vid;
            }
            
            const list = [];
            
            let commentTotal = 0;
            try {
                const url = `https://bao.lanmeio.com/douban/dban.php?id=${vid}&type=hot&page=${info.page}`;
                const data = await request(url);

                if (data && data.interests) {
                    for (let it of data.interests) {
                        list.push({
                           id: '',
                           title: it.name,
                           subtitle: it.create_time,
                           logo: it.avatar,
                           content: it.comment,
                           remarks: it.ip_location,
                           remarks2: star[it.star_count],
                        });
                    }
                    commentTotal = data.total;
                }
            } catch(e) {
                console.error(e);
            }
            
            if (list.length == 0 && info.page == 1) {
                list.push({
                   id: '没有找到评论',
                   title: '没有找到评论',
                   subtitle: '',
                   logo: '',
                   content: '',
                   remarks: '',
                   remarks2: ''
                });
            }
            
            return JSON.stringify({
                action: {
                    type: 'comment',
                    actionId: '豆瓣评论',
                    title: '豆瓣评论搜索',
                    subtitle: info.name,
                    remarks: '共 ' + commentTotal + ' 条评论',
                    list: list,
                    info: info,
                    keep: true,
               } 
            });
        } catch(e) {
            console.error(e);
            return '没有评论';
        }
    }
    
    if (action == '豆瓣评论_longclick') {
        return JSON.stringify({
            action: {
                actionId: '__comment_close__',
            },
        });
    }
    
    return '';
}

async function request(reqUrl) {
    let res = await fetch(reqUrl, {
        method: 'GET',
        headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36'
        }
    });
    const data = await res.json();
    console.log(`${res.httpVersion ?? '1.1'}`);
    return data;
}

export {
    action,
    ACTION_NAME as actionName
}