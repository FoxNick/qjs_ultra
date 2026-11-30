// 安全属性定义辅助函数。
// 仅在属性不存在于 globalThis 时才定义，
// 防止意外覆盖 spider 模块自身的定义。
function safeDef(prop, desc) {
  if (!Object.prototype.hasOwnProperty.call(globalThis, prop)) {
    Object.defineProperty(globalThis, prop, desc);
  }
}

// 全局别名 —— 许多 spider 脚本引用 global、window 或 self。
safeDef('global', {
  enumerable: true,
  get() { return globalThis; },
  set() {}
});
safeDef('window', {
  enumerable: true,
  get() { return globalThis; },
  set() {}
});
safeDef('self', {
  enumerable: true,
  get() { return globalThis; },
  set() {}
});

// 将 md5/MD5 别名到原生 md5X（由 registerCrypto 注册）。
// safeDef 确保不会覆盖 spider 模块顶层代码已定义的 md5 实现
//（顶层代码先于 initScripts 执行）。
safeDef('MD5', { value: md5X, writable: true, configurable: true });
safeDef('md5', { value: md5X, writable: true, configurable: true });

// ============ HTTP：req 统一异步入口 ============
// _http 由宿主注入（Global._http）：发起请求即返回真 Promise，后台 HttpProvider 完成/失败后
// 跨线程 resolve/reject，JS 侧 await req(...) 恢复。因此 req 恒为异步，必须 await 取结果。
//
// options 配置（原样透传给宿主 HttpProvider，按真实 cat/drpy 源用法）：
//   method:'GET'|'POST'   headers:{}   data|body:POST 负载   postType:'form'|'json'
//   timeout:毫秒   buffer:1(返回字节)   redirect:false
//   promise:true —— 兼容旧脚本；req 恒异步，此开关已无意义（保留以兼容）
//   complete:fn —— fire-and-forget，完成后回调 (resp, err)
//
// 统一别名：req / reqAsync / httpAsync / http 全部等价，均返回 Promise。
function req(url, options) {
  var o = {};
  if (options) for (var k in options) o[k] = options[k];
  // 默认恒 Promise（纯异步框架语义）；同步兼容请用 http_compat.js 的 req。
  o.promise = true;
  var p = _http(url, o);
  if (typeof o.complete === 'function') {
    var cb = o.complete;
    p.then(function (r) { try { cb(r, null); } catch (e) {} },
           function (e) { try { cb(null, e); } catch (e2) {} });
  }
  return p;
}

var reqAsync = req;
var httpAsync = req;
function http(url, options) { return req(url, options); }
