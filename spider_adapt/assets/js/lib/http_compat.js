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

// ============ HTTP：原版双语义入口（真实源兼容层）============
// 对齐上传包 http.js：req 同步（直接返回响应对象，真实 cat 源 res.content 写法），
// reqAsync 返回 Promise（await 用）。_http 由宿主 Global._http 按 options.promise 分流：
//   无 promise / promise:false → 同步返回响应 Map；promise:true → PendingPromise。
// await 一个非 Promise 值在 JS 中直接透传，故用 await req(...) 的源也照常工作。
//
// options: method/headers/data|body/postType/timeout/buffer/redirect/complete/promise，原样透传。
function req(url, options) {
  return _http(url, options || {});
}

function reqAsync(url, options) {
  var o = {};
  if (options) for (var k in options) o[k] = options[k];
  o.promise = true;
  return _http(url, o);
}
var httpAsync = reqAsync;

function http(url, options) {
  try {
    return _http(url, options || {});
  } catch (err) {
    console.error(err && err.name, err && err.message);
    return { ok: false, status: 500, url: url };
  }
}
