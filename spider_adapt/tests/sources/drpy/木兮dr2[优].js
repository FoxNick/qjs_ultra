function decryptHex(str) {
	const K = '0x1A2B3C4D5E6F7A8B9C';
	let r = '';
	for (let i = 0; i < str.length; i += 2) {
		r += String.fromCharCode(parseInt(str.substr(i, 2), 16) ^ K.charCodeAt((i / 2) % K.length));
	}
	return r;
}

// 签名生成
function generateSign(p, t, s) {
	// 直接引用 rule.host
	const clean = p.split('?')[0].replace(rule.host, '').replace(/^\/api/, '');
	const m = { p: clean, t: t, s: 'symx_' + s.session };
	let u = s.traceId.split('').map(c => m[c] || '').join('');
	u = u.replace(/1/g, 'i').replace(/0/g, 'o').replace(/5/g, 's');
	return CryptoJS.HmacSHA256(u, s.session).toString();
}

// 核心请求函数
globalThis.requestSymx=function (url) {
	log(url)
	// 直接引用 rule.headers
	let h = Object.assign({}, rule.headers);
	
	// 获取安全配置 (Session)
	let sec = globalThis.symx_sec;
	if (!sec) {
		try {
			// 首次获取配置，使用 rule.host 拼接
			let cReq = request(rule.host + '/api/system/config', { headers: h });
			let c = JSON.parse(cReq).data;
			sec = { 
				reportId: decryptHex(c.reportId), 
				session: decryptHex(c.session), 
				traceId: decryptHex(c.traceId) 
			};
			globalThis.symx_sec = sec;
		} catch (e) { return null; }
	}

	// 计算时间戳
	let t = new Date().getTime().toString();
	t = t.slice(0, -1) + (t.slice(0, -1).split('').reduce((a, b) => a + parseInt(b), 0) % 10);
	
	// 动态添加 Headers
	h['x-timestamp'] = t;
	h[sec.reportId] = generateSign(url, t, sec);

	try {
		let res =  request(url, { headers: h });
		return JSON.parse(res);
	} catch (e) { return null; }
}

var rule = {
	类型: '影视',
	author: 'EylinSir&平凡',
	title: '木兮[优]',
	host: 'https://film.symx.club',
	logo: 'https://film.symx.club/favicon.ico',
	url: '/api/film/category/list?fyfilter',
	detailUrl: '/api/film/detail?id=fyid',
	searchUrl: '/api/film/search?keyword=**&pageNum=fypage&pageSize=10',
	filter_url: 'categoryId=fyclass&language={{fl.lang}}&pageNum=fypage&pageSize=15&sort={{fl.by or "updateTime"}}&year={{fl.year}}',
	searchable: 2,
	quickSearch: 1,
	filterable: 0,
	play_parse: true,
	class_name: '电视剧&电影&综艺&动漫&短剧',
	class_url: '1&2&3&4&5',
	headers: {
		'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36',
		'Accept': 'application/json, text/plain, */*',
		'Accept-Language': 'zh-CN,zh;q=0.9',
		'Cache-Control': 'no-cache',
		'Pragma': 'no-cache',
		'Priority': 'u=1, i',
		'Sec-Ch-Ua': '"Not(A:Brand";v="8", "Chromium";v="144", "Google Chrome";v="144"',
		'Sec-Ch-Ua-Mobile': '?0',
		'Sec-Ch-Ua-Platform': '"Windows"',
		'Sec-Fetch-Dest': 'empty',
		'Sec-Fetch-Mode': 'cors',
		'Sec-Fetch-Site': 'same-origin',
		'X-Platform': 'web'
	},


	推荐: `js:
		let json = requestSymx(rule.host + '/api/film/category');
		let d = [];
		if (json && json.data) {
			json.data.forEach(c => c.filmList.forEach(it => {
				if (!/名称|排除/.test(it.name)) {
					d.push({
						title: it.name,
						desc: it.updateStatus,
						img: it.cover,
						url: it.id,
						content: it.blurb
					});
				}
			}));
		}
		setResult(d);
	`,

	一级: `js:
		let json = requestSymx(input);
		let d = [];
		if (json && json.data && json.data.list) {
			d = json.data.list
				.filter(it => !/名称|排除/.test(it.name))
				.map(it => ({
					title: it.name,
					desc: it.updateStatus,
					img: it.cover,
					url: it.id,
					content: it.blurb
				}));
		}
		setResult(d);
	`,

	二级: `js:
		let json =  requestSymx(input);
		let data = json.data;
		let vod = {
			vod_id: data.id,
			vod_name: data.name,
			type_name: data.categoryId,
			vod_pic: data.cover,
			vod_remarks: data.updateStatus,
			vod_content: data.blurb,
			vod_actor: data.actor,
			vod_director: data.director,
			vod_year: data.year,
			vod_area: data.other
		};

		let playFrom = [];
		let playUrl = [];
		(data.playLineList || []).forEach(line => {
			playFrom.push(line.playerName);
			let u = line.lines.map(tag => tag.name + '$' + tag.id).join('#');
			playUrl.push(u);
		});

		vod.vod_play_from = playFrom.join("$$$");
		vod.vod_play_url = playUrl.join("$$$");
		VOD=vod;
	`,

	搜索: `js:
		let json = requestSymx(input);
		let d = [];
		if (json && json.data && json.data.list) {
			d = json.data.list.map(it => ({
				title: it.name,
				desc: it.updateStatus,
				img: it.cover,
				url: it.id,
				content: it.blurb
			}));
		}
		setResult(d);
	`,

	lazy: `js:
		let json = requestSymx(rule.host + '/api/line/play/parse?lineId=' + input);
		input={
			parse: 0,
			url: json.data,
			header: rule.headers
		};
	`,
}