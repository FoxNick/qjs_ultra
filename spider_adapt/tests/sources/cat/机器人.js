/**
    title: "机器人",
    author: "phototake",
    logo: "https://img.xp811.com/d/file/2023/0322/b12e2d00a06f6d59c27920d3ad2a6aa8.png",
    more: {
      actions: [
        {
          name: "随机一言",
          action: "随机一言"
        },
        {
          name: "一言18种",
          action: "一言18种"
        },
        {
          name: "日历",
          action: "日历"
        },
      ]
    }
*/

// import {cheerio, 模板} from 'assets://js/lib/drpy-core-lite.min.js';

// 导入所有依赖库
// import 'http://127.0.0.1:9978/open/drpy/src/libs/gb18030.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/crypto-js.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/jsencrypt.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/node-rsa.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/pako.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/json5.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/jsonpathplus.min.js';
// import 'http://127.0.0.1:9978/open/drpy/src/libs/jinja.min.js';
//import 'http://127.0.0.1:9978/open/drpy/src/libs/polywasm.min.js';
//import 'http://127.0.0.1:9978/open/drpy/src/libs/encoding.min.js'
import 'http://127.0.0.1:9978/open/drpy/src/libs/xxhash-wasm.min.js';


let siteKey = "", siteType = "", sourceKey = "", ext = "";

async function init(cfg) {
    siteKey = cfg.skey;
    siteType = cfg.stype;
    sourceKey = cfg.sourceKey;
    ext = cfg.ext;
}

async function home(filter) {
    const classes = [
        {
            type_id: '1',
            type_name: '动作',
            type_flag: '3-00-S',
        }        
    ];
    
    return JSON.stringify({
        'class': classes,
        'type_flag': '3-0-S'
    });    
}

async function homeVod(params) {
    return null;
}

async function category(tid, pg, filter, extend) {
    if (pg > 1) return null;
    
    const videos = [{
        vod_id: '随机一言',
        vod_name: '随机一言',
        vod_pic: 'https://pic.rmb.bdstatic.com/bjh/user/f633341c3264fe0b2a63fbae6b429886.png',
        vod_tag: 'action'
    },{
        vod_id: '一言18种',
        vod_name: '一言18种',
        vod_pic: 'https://img1.baidu.com/it/u=978268202,2754499186&fm=253&fmt=auto&app=120&f=JPEG?w=800&h=800',
        vod_tag: 'action'
    },{
        vod_id: '日历',
        vod_name: '日历',
        vod_pic: 'https://img0.baidu.com/it/u=3154199085,1944899480&fm=253&fmt=auto&app=138&f=PNG?w=500&h=500',
        vod_tag: 'action'
    },{
        vod_id: '测试',
        vod_name: '测试',
        vod_pic: 'https://img0.baidu.com/it/u=3154199085,1944899480&fm=253&fmt=auto&app=138&f=PNG?w=500&h=500',
        vod_tag: 'action'
    },{
        vod_id: '异步测试',
        vod_name: '异步测试',
        vod_pic: 'clan://assets/set.png?bgcolor=54',
        vod_tag: 'action'
    },{
        vod_id: 'WASM测试',
        vod_name: 'WASM测试',
        vod_pic: 'clan://assets/folder.png?bgcolor=55',
        vod_tag: 'action'
    },{
        vod_id: '302测试',
        vod_name: '302测试',
        vod_pic: 'clan://assets/folder.png?bgcolor=56',
        vod_tag: 'action'
    },{
        vod_id: '字串连接测试',
        vod_name: '字串连接测试',
        vod_pic: 'clan://assets/folder.png?bgcolor=57',
        vod_tag: 'action'
    }];
    
    return JSON.stringify({
        'list': videos
    });            
}

async function detail(tid) {
    return null;
}

async function play(flag, id, flags) {
    return null;
}

async function search(wd) {
    return null;
}

async function extResult(flag, id, params) {
    return null;
}

async function action(action, value) {
    
    const val = value ? JSON.parse(value) : {};
    
    if (action === '随机一言') {
        return JSON.stringify({
            action: {
    			actionId: '随机一言请求',
    			id: 'talk',
    			type: 'input',
    			title: '随机一言',
			    msg: 随机一言(),
    			button: 2,
    			keep: true,
    			width: 700,
    			bottom: 10,
        	}
        });
    }
    if (action === '随机一言请求') {
		return JSON.stringify({
            action: {
				actionId: '__keep__',
				msg: 随机一言(),
				reset: true
            },
            toast: ''
		});
    }
    
    if (action === '一言18种') {
        return JSON.stringify({
            action: {
    			actionId: '一言18种请求',
    			id: 'talk',
    			type: 'input',
    			title: '一言18种',
			    msg: 一言18种(),
    			button: 2,
    			keep: true,
    			width: 700,
    			bottom: 10,
        	}
        });
    }
    if (action === '一言18种请求') {
		return JSON.stringify({
            action: {
				actionId: '__keep__',
				msg: 一言18种(),
				reset: true
            },
            toast: ''
		});
    }
    
    if (action === '日历') {
        const startDate = new Date();
        const dates = [];
        
        for (let i = 0; i < 30; i++) {
            let date = new Date(startDate);
            date.setDate(startDate.getDate() + i);
            
            const year = date.getFullYear();
            const month = (date.getMonth() + 1).toString();
            const day = date.getDate().toString();
            const dateFactor = year+'-'+month+'-'+day; 
            dates.push(dateFactor);
        }
        
        return JSON.stringify({
            action: {
    			actionId: '日历请求',
    			id: 'talk',
    			type: 'input',
    			title: '日历',
                name: '查询日期(格式2025-7-1)',
                tip: '请输入查询日期',
                // selectData: '[日期]' + dates.join(','),
                selectData: '[calendar]',
                value: dates[0],
			    msg: 日历(dates[0]),
    			button: 3,
    			keep: true,
    			width: 700,
    			height1: 700,
    			bottom: 10,
        	}
        });
    }
    if (action === '日历请求') {
        
		return JSON.stringify({
            action: {
				actionId: '__keep__',
				msg: 日历(val.talk),
				reset: false
            },
            toast: ''
		});
    }
    
    
    if (action === '302测试') {

        let url = 'https://akongwu.com/goto?down=SUV0WGlhUGRIVjRhYlFrb0tJdStPNTBDMHZSSUF6QWw';
        console.warn('url:', url);
        let res = req(url, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.95 Safari/537.36',
            },
            redirect: 0
        });
        console.warn(res);
        
        if (res.headers.location) {
            url = res.headers.location;
            console.warn('location:', url);
        }      
        
        // let url = 'https://akongwu.com/goto/?down=SUV0WGlhUGRIVjRhYlFrb0tJdStPNTBDMHZSSUF6QWw';
        console.warn('url:', url);
        res = req(url, {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.95 Safari/537.36',
            },
            redirect: 0
        });
        console.warn(res);
        
        if (res.headers.location) {
            url = res.headers.location;
            console.warn('location:', url);
        }        
		return url;
    }
    
    if (action === '字串连接测试') {
        let a = 'a'.repeat(5000);
        let b = 'abc\n' + a;
        console.log('b:', b.length, '\n', b);
        b = b.substring(0);
        console.log('b:', b.length, '\n', b);
        return 'b.length: ' + b.length;
    }
    
    if (action === 'WASM测试') {
        
        try {

            // const str = "Hello百度Comate";
            // const buf = Buffer.from(str, 'utf-8'); // 指定UTF-8编码
            // console.log(buf); // 输出Buffer对象
            // console.log(Array.from(buf)); // 转换为普通数组
            
            // let byteArray = new Uint8Array(10); // 创建长度为10的字节数组
            // byteArray = 49; // 设置第一个元素为49（ASCII码对应'1'）

            // function stringToByteArray(str) {
            //     const encoder = new TextEncoder(); // 创建一个TextEncoder实例
            //     return encoder.encode(str); // 编码字符串并返回Uint8Array
            // }
            
            // const exampleString = "Hello, World!";
            // const byteArray = stringToByteArray(exampleString);
            
            // console.log(byteArray);


            // console.warn(test(byteArray));
            
   

            console.log('typeof 模板:', typeof (模板));
            console.log('typeof cheerio:', typeof (cheerio));
            console.log('typeof gbkTool:', typeof gbkTool);
            console.log('typeof CryptoJS:', typeof CryptoJS);
            console.log('typeof JSEncrypt:', typeof JSEncrypt);
            console.log('typeof NODERSA:', typeof NODERSA);
            console.log('typeof pako:', typeof pako);
            console.log('typeof JSON5:', typeof JSON5);
            console.log('typeof JSONPath:', typeof JSONPath);
            console.log('typeof jinja:', typeof jinja);
            console.log('typeof WebAssembly:', typeof WebAssembly);
            console.log('typeof TextEncoder:', typeof TextEncoder);
            console.log('typeof TextDecoder:', typeof TextDecoder);
            console.log('typeof WXXH:', typeof WXXH);
            
            console.log('typeof fs:', typeof fs);
            
    
            console.log('typeof crypto:', typeof crypto.subtle.importKey);
            console.log('typeof Buffer:', typeof Buffer); 
            
            // 示例：加密数据
            const secretData = "数据加密测试";
            const encrypted = await aesGcmEncrypt(secretData);
            
            // 将加密数据转为 Base64 便于传输（参考网页4）
            const dataToSend = Buffer.from(JSON.stringify(encrypted)).toString("base64");
            console.log(`AES-GCM加密“数据加密测试”结果: ${dataToSend}`);
            
            // 示例：解密数据
            const encryptedData = JSON.parse(Buffer.from(dataToSend, "base64"));
            const decrypted = await aesGcmDecrypt(encryptedData);
            
            console.log(`AES-GCM解密结果: ${decrypted}`);
            
            const s = '{"method":"GET","timestamp":1745206708456,"path":"/index/fuck","parameters":{"timestamp":["1745206708456"]},"body":""}';
            const seed = 1745206708;
            const hash = WXXH.h64(s, seed).toString(16);
            console.log(`xxhash-wasm: ${hash}`); 
            
            console.log("GB18030enc('你好'):", GB18030enc('你好')); 
            // console.log("GB18030dec('%C4%E3%BA%C3'):", GB18030dec('%C4%E3%BA%C3'));
            
            console.log(gbkTool.encode('你好'));
            console.log(gbkTool.decode('%C4%E3%BA%C3'));
            
            console.log(cheerio.jinja2('渲染一个变量{{hash}}', {hash}));
            console.log('jsonpath取值测试:', cheerio.jp('$.name', {name: '道长', project: 'drpys'}));
    
            
            return "ok: " + hash;
        } catch(e) {
            console.error(e);
        }
        return 'error';
    }
    
    
    if (action === '测试') {
        let url = 'http://cdn.535p.cn/api/v5/find/app/zone';
        let res = req(url, {
            method: 'POST',
            headers: {
    			'Content-Type': 'application/x-protobuf',
    			'publicParams': '{"paramsData":"5ea68e70413b0f5bcc3045fdd2546b09f4ff0b3f5dc6e055e8cf60456d314f7344d142405bd55dff0b2b6575a9c804fca80757dabe3a4015b6ff8628e6ef6efaddf46fa4952db2e62e53c7f553dcbeb660cfb9dc934cec9e65697fb8c1ae495868469839c806e2498e3c48df997841012f6ba5d8326d1b1ab9ee1c79717a8e2fdf1efa13af58ed0ba94870f41df1a0fdba640a7c5d641fb3e01211e3dd9cc44be32f2b02e3d4edae78e7730f4c34d564f0caa3ecec9684cfe127ca1e03d1453338aa40c1c663246cd574db4724824cee2aae4c0671ccdd75f3dfea53794934aede646cb91a94d428c662771717304922c59b88031f8ac0c0aaa3955bdb6a548046ca481c685a155e4182396ba0724e655c88dcc587db4092866e3e8b9644680f94d59193b35d847006b470b0d85e827e859b7ff0ebb297feb9d845cf78ba91b8b56853d0f4a0958b513bc41346f584d40229eef1736870b6a6407e7e89c94f3a20e61d14f97c1a3f43010c4453c654916ee3a5f726a6842e776e482733f30f9e1b5808eae3c1cc7c460e64fc6113b5b03929f86ff1f8f7966ebbcb64e7ecfd404dcab518240e776e67614a8cb14cea274a12099c05447836bca6b445d1e1edc9432bf96778fef81ead383f851a479a38153fafa8931402c90e039092789a7a58f9f147c635e7ffaaa2593c36068e48d459223d1c834a278d39fcaecbceede6addfb9816f5af26c6a70514b4c08c0c292ed96f18e7be2c1413638d055ee35682dec354966e07d9311442caf48400ceae208765200b4b635971cfe9f2194404507e7521884091400a04ca321d137164ba1"}',
    			'Accept': 'application/x-protobuf'
    		},
            body: '08E4E0FCC0FF3212AC014934757065466E65344E6B42636B373474674B64577059623346544831316D6C4658796B2F51775A716B464741734F2B51594E616C4178764A4E6D3142446E6B756F667353654248496B632F6B52536735365077416B486D57616476414F64716D714D4B3678355773704F436B47624E5772416A6A52794C67476461387750456859306B4161394C4261486A7A416F477066435254726C71414D6131302B472B5450776D5A526F344A64633D1A106C786D794A42567731647A3470384B3D22104A69467351434B386837356A6732503D2A107442485457716373434B506A6F59623D',
            postType: 'hexBody',
        });
        console.warn(res);
		return JSON.stringify(res.content);
    }
    
    
    if (action === '异步测试') {

        /****************** 使用示例 ******************/
        // 1. 创建队列（并发数=2）
        // const queue = new ConcurrentQueue(5);
        
        // 2. 模拟异步请求函数
        // const mockRequest = req(url, {async: true});

        // 3. 添加请求（将自动按并发数执行）
        //queue.add(mockRequest("http://baidu.com"));

        // const mockRequest = (id, delay = 1000) => () => 
        //       new Promise(resolve => {
        //         console.log(`[开始] 请求 ${id}`);
        //         setTimeout(() => {
        //           console.log(`[完成] 请求 ${id} (${delay}ms)`);
        //           resolve(`结果 ${id}`);
        //         }, delay);
        //       });

        // queue.add(mockRequest(1, 1200));
        // queue.add(mockRequest(2, 800));
        // queue.add(mockRequest(3, 1500));
        // queue.add(mockRequest(4, 600));
        // queue.add(mockRequest(5, 900));
        // queue.add(mockRequest(6, 700));
        
        
        //queue.add(http("http://baidu.com", {async: true}));        
        

/****************** 使用示例 ******************/
// 1. 创建队列（并发数=2）
const queue = new ConcurrentQueue(2);

// 2. 模拟异步请求函数

const mockRequest = (url, options = {}) => () => 
  new Promise((resolve, reject) => _http(url, Object.assign({
        complete: res => resolve(res)
    }, options))).catch(err => {
        reject(err.message)
    });    

// 3. 添加请求（带唯一ID标识）
queue.add(mockRequest("http://baidu.com"), "百度");
queue.add(mockRequest("http://google.com"), "谷歌");
queue.add(mockRequest("http://example.com"), "示例");
queue.add(mockRequest("http://test.com"), "测试");

// 4. 可选：获取所有结果
setTimeout(async () => {
  console.log("📊 所有请求结果:", queue.getAllResults());
}, 3000);        
        
        

        return 'ok';
        
    }


    return '';
}

function hexToString(hex) {
    let str = '';
    for (let i = 0; i < hex.length; i += 2) {
        // 获取每两个字符作为一个十六进制数字
        let hexCode = hex.substr(i, 2);
        // 将十六进制转换成字符
        str += String.fromCharCode(parseInt(hexCode, 16));
    }
    return str;
}


function 随机一言() {
    return req('https://api.cenguigui.cn/api/yyan/api.php').content.replace(/——/g, '\n\n　　—— ');
}

function 一言18种() {
    return req('https://api.cenguigui.cn/api/yiyan2/').content;
}

function 日历(date) {
    const dates = date.split('-');
    const d = JSON.parse(req('http://api.tiax.cn/almanac/?year='+dates[0]+'&month='+dates[1]+'&day='+dates[2]).content);
    const dd = [];
    for (let k in d) {
        dd.push('[' + k + ']：' + d[k]);
    }
    return dd.join('\n');
}


export function __jsEvalReturn() {
    return {
        init: init,
        home: home,
        homeVod: homeVod,
        category: category,
        detail: detail,
        play: play,
        proxy: null,
        search: search,
        extResult: extResult,
        action: action,
    };
}



class ConcurrentQueue {
  constructor(concurrency = 3) {
    this.concurrency = concurrency;  // 最大并发数
    this.queue = [];                 // 请求队列
    this.active = 0;                 // 当前活跃请求数
    this.results = [];               // 存储所有请求结果
    this.completedCount = 0;         // 已完成请求计数
  }

  // 添加请求到队列
  add(reqFn, id = '') {
    return new Promise((resolve, reject) => {
      const task = async () => {
        try {
          const result = await reqFn();
          this.results.push({ id, result, status: 'success' });
          console.log(`✅ [${id || '任务'}] 请求成功:`, result); // 输出成功结果
          resolve(result);
          return result;
        } catch (error) {
          this.results.push({ id, error, status: 'failed' });
          console.error(`❌ [${id || '任务'}] 请求失败:`, error); // 输出错误信息
          reject(error);
          throw error;
        } finally {
          this.completedCount++;
        }
      };
      
      this.queue.push(task);
      this.run();
    });
  }

  // 执行队列
  async run() {
    while (this.active < this.concurrency && this.queue.length) {
      const task = this.queue.shift();
      this.active++;
      try {
        await task();
      } finally {
        this.active--;
        this.run();  // 递归执行下一个
      }
    }
  }

  // 获取所有结果
  getAllResults() {
    return this.results;
  }
}


/****************** 使用示例 ******************/
// 1. 创建队列（并发数=2）
//const queue = new ConcurrentQueue(2);

// 2. 模拟异步请求函数
//const mockRequest = req(url, {async: true});

// 3. 添加请求（将自动按并发数执行）
//queue.add(mockRequest("http://baidu.com"));


// class ConcurrentQueue {
//   constructor(concurrency = 3) {
//     this.concurrency = concurrency;  // 最大并发数
//     this.queue = [];                 // 请求队列
//     this.active = 0;                 // 当前活跃请求数
//   }

//   // 添加请求到队列
//   add(reqFn) {
//     return new Promise((resolve, reject) => {
//       this.queue.push(() => 
//         reqFn().then(resolve).catch(reject)
//       );
//       this.run();
//     });
//   }

//   // 执行队列
//   async run() {
//     while (this.active < this.concurrency && this.queue.length) {
//       const task = this.queue.shift();
//       this.active++;
//       try {
//         await task();
//       } finally {
//         this.active--;
//         this.run();  // 递归执行下一个
//       }
//     }
//   }
// }

// /****************** 使用示例 ******************/
// // 1. 创建队列（并发数=2）
// const queue = new ConcurrentQueue(2);

// // 2. 模拟异步请求函数
// const mockRequest = req(url, {async: true});

// // 3. 添加请求（将自动按并发数执行）
// queue.add(mockRequest("http://baidu.com"));





function GB18030enc(str) {
  const bytes = new TextEncoder('gb18030', {
  NONSTANDARD_allowLegacyEncoding: true
}).encode(str); 
  return Array.from(bytes).map(b => '%' + b.toString(16)).join('').toUpperCase();
}

function GB18030dec(urlEncoded) {
  // 移除非百分号编码字符（如字母、数字），仅保留 %XX 格式
  const hexStrings = urlEncoded.match(/%[0-9a-fA-F]{2}/g) || [];
  const bytes = new Uint8Array(hexStrings.length);
  hexStrings.forEach((hex, index) => {
    // 解析 % 后的两位十六进制数
    bytes[index] = parseInt(hex.slice(1), 16);
  });
  return new TextDecoder('gb18030').decode(bytes);
}


async function aesGcmEncrypt(plaintext) {
    try {
        // 生成密钥（NJS 中直接使用 crypto.subtle）
        const key = await crypto.subtle.generateKey(
            { name: "AES-GCM", length: 256 },
            true, // 密钥可导出（用于存储或传输）
            ["encrypt", "decrypt"]
        );

        // 生成随机 IV（12字节）
        const iv = crypto.getRandomValues(new Uint8Array(12));
        
        
        // 执行加密
        const encoder = new TextEncoder();
        const encrypted = await crypto.subtle.encrypt(
            { name: "AES-GCM", iv },
            key,
            encoder.encode(plaintext)
        );

        // 序列化密钥和加密数据
        const exportedKey = await crypto.subtle.exportKey("jwk", key);
        const encryptedData = Array.from(new Uint8Array(encrypted));
        const ivArray = Array.from(iv);
        
        return { encryptedData, iv: ivArray, key: exportedKey };
    } catch (err) {
        throw new Error(`加密失败: ${err.message}`);
    }
}

async function aesGcmDecrypt(encryptedPacket) {
    try {
        const { encryptedData, iv, key } = encryptedPacket;
        
        // 导入密钥（JWK 格式）
        const importedKey = await crypto.subtle.importKey(
            "jwk",
            key,
            { name: "AES-GCM" },
            false,
            ["decrypt"]
        );

        // 转换数据为 Uint8Array
        const encryptedBuffer = new Uint8Array(encryptedData).buffer;
        const ivBuffer = new Uint8Array(iv);

        // 执行解密
        const decrypted = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv: ivBuffer },
            importedKey,
            encryptedBuffer
        );

        return new TextDecoder().decode(decrypted);
    } catch (err) {
        throw new Error(`解密失败: ${err.message}`);
    }
}



    