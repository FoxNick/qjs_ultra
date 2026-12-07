// ============================================================================
// webapi.js —— 标准 Fetch 对象模型（移植自 nordstjernen-sol-browser）
// ============================================================================
// 设计要点（对齐 sol-browser 的三条纪律）：
//   1. gen 防竞态：每个请求带唯一 id，异步回调回来时校验是否仍为当前请求
//   2. JSValue 线程隔离：底层 _http 已是异步（Java 线程完成 → pending 队列 → JS 线程 resolve），
//      本层只在 JS 线程构造对象，不触碰跨线程句柄
//   3. 错误形态：fetch 仅网络失败 reject；HTTP 4xx/5xx 仍 resolve 且 ok=false；
//      AbortError.name === 'AbortError'
//
// 网络桥：复用现有 _http(url, options)。传 buffer:1 拿原始字节数组(0-255)，
//   promise:true 保证异步返回 Promise。body 消费全部在 JS 层完成，不丢字节。
// ============================================================================

// ---- 安全定义：不覆盖宿主/源脚本已有的全局 ----
function __webapiDef(prop, value) {
  if (!Object.prototype.hasOwnProperty.call(globalThis, prop)) {
    try { Object.defineProperty(globalThis, prop, { value: value, writable: true, configurable: true }); }
    catch (e) { globalThis[prop] = value; }
  }
}

// ============================================================================
// DOMException（精简：name + message，继承 Error）
// ============================================================================
if (typeof globalThis.DOMException === 'undefined') {
  class DOMException extends Error {
    constructor(message, name) {
      super(message || '');
      this.name = name || 'Error';
    }
  }
  __webapiDef('DOMException', DOMException);
}

// ============================================================================
// 轻量 EventTarget
// ============================================================================
class __WebApiEventTarget {
  constructor() { this.__listeners = Object.create(null); }
  addEventListener(type, fn, options) {
    if (typeof fn !== 'function') return;
    var once = !!(options && (options === true || options.once));
    var list = this.__listeners[type];
    if (!list) list = this.__listeners[type] = [];
    list.push({ fn: fn, once: once });
  }
  removeEventListener(type, fn) {
    var list = this.__listeners[type];
    if (!list) return;
    for (var i = list.length - 1; i >= 0; i--) if (list[i].fn === fn) list.splice(i, 1);
  }
  dispatchEvent(event) {
    // 先触发 on* 属性处理器（对齐浏览器 onxxx = fn 语义）
    var handler = this['on' + event.type];
    if (typeof handler === 'function') {
      try { handler.call(this, event); } catch (e) { /* 监听器异常不外泄 */ }
    }
    var list = this.__listeners[event.type];
    if (!list) return true;
    var snapshot = list.slice();
    for (var i = 0; i < snapshot.length; i++) {
      var l = snapshot[i];
      try { if (typeof l.fn === 'function') l.fn.call(this, event); } catch (e) { /* 监听器异常不外泄 */ }
      if (l.once) this.removeEventListener(event.type, l.fn);
    }
    return !event.defaultPrevented;
  }
}
function __webapiEvent(type, init) {
  return {
    type: type,
    target: null,
    defaultPrevented: false,
    preventDefault: function () { this.defaultPrevented = true; },
    stopPropagation: function () {}
  };
}

// ============================================================================
// AbortSignal / AbortController
// ============================================================================
class AbortSignal extends __WebApiEventTarget {
  constructor() {
    super();
    this.aborted = false;
    this.reason = undefined;
  }
  throwIfAborted() { if (this.aborted) throw this.reason; }
  static abort(reason) {
    var s = new AbortSignal();
    s.aborted = true;
    s.reason = reason === undefined ? new DOMException('This operation was aborted', 'AbortError') : reason;
    return s;
  }
  static timeout(ms) {
    var s = new AbortSignal();
    var id = setTimeout(function () {
      s.aborted = true;
      s.reason = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      var e = __webapiEvent('abort'); e.target = s; s.dispatchEvent(e);
    }, Math.max(0, ms | 0));
    s.__timer = id;
    return s;
  }
  static any(signals) {
    var s = new AbortSignal();
    for (var i = 0; i < signals.length; i++) {
      (function (sig) {
        if (sig.aborted) { s.aborted = true; s.reason = sig.reason; return; }
        sig.addEventListener('abort', function () {
          if (s.aborted) return;
          s.aborted = true; s.reason = sig.reason;
          var e = __webapiEvent('abort'); e.target = s; s.dispatchEvent(e);
        });
      })(signals[i]);
    }
    return s;
  }
}

class AbortController {
  constructor() { this.signal = new AbortSignal(); }
  abort(reason) {
    if (this.signal.aborted) return;
    this.signal.aborted = true;
    this.signal.reason = reason === undefined
      ? new DOMException('This operation was aborted', 'AbortError') : reason;
    var e = __webapiEvent('abort'); e.target = this.signal; this.signal.dispatchEvent(e);
  }
}

__webapiDef('AbortSignal', AbortSignal);
__webapiDef('AbortController', AbortController);

// ============================================================================
// Headers —— 大小写不敏感，set-cookie 特殊合并（对齐 polyfills.js 274-368）
// ============================================================================
var __FORBIDDEN_HEADERS = {
  'host': 1, 'connection': 1, 'content-length': 1, 'origin': 1, 'referer': 1,
  'cookie': 1, 'cookie2': 1, 'proxy-authorization': 1, 'www-authenticate': 1,
  'upgrade': 1, 'te': 1, 'trailer': 1, 'transfer-encoding': 1, 'keep-alive': 1
};
function __headerNameToken(name) { return /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name); }
function __headerValueValid(v) { return !/[\0\r\n]/.test(v); }
function __checkHeaderName(name) {
  var s = String(name);
  if (!__headerNameToken(s)) throw new TypeError('invalid header name');
  return s.toLowerCase();
}
function __checkHeaderValue(value) {
  var s = String(value);
  if (!__headerValueValid(s)) throw new TypeError('invalid header value');
  return s;
}
// 标准迭代器：keys/values/entries/Symbol.iterator 都返回带 next() 的迭代器对象
function __makeIterator(arr) {
  var i = 0;
  return {
    next: function () { return i < arr.length ? { value: arr[i++], done: false } : { value: undefined, done: true }; }
  };
}

class Headers {
  constructor(init) {
    this.__map = Object.create(null);
    this.__cookies = [];
    if (init instanceof Headers) {
      var self = this;
      // 保持源顺序（Headers 构造另一 Headers 时按源 forEach 顺序）
      init.__sortedEntries().forEach(function (p) { self.append(p[0], p[1]); });
    } else if (init && typeof init === 'object') {
      if (Array.isArray(init)) {
        for (var i = 0; i < init.length; i++) {
          var pair = init[i];
          if (Array.isArray(pair) && pair.length >= 2) this.append(pair[0], pair[1]);
        }
      } else {
        var keys = Object.keys(init);
        for (var j = 0; j < keys.length; j++) this.append(keys[j], init[keys[j]]);
      }
    }
  }
  // 标准 forEach/迭代顺序：name 按小写字典序升序；同名(含 set-cookie)保持插入顺序
  __sortedEntries() {
    var self = this;
    var keys = Object.keys(this.__map).sort();
    var out = [];
    for (var i = 0; i < keys.length; i++) out.push([keys[i], self.__map[keys[i]]]);
    for (var j = 0; j < this.__cookies.length; j++) out.push(['set-cookie', self.__cookies[j]]);
    return out;
  }
  __normName(n) { return __checkHeaderName(n); }
  append(name, value) {
    var k = __checkHeaderName(name), v = __checkHeaderValue(value);
    if (k === 'set-cookie') { this.__cookies.push(v); return; }
    var cur = this.__map[k];
    this.__map[k] = cur === undefined ? v : (cur + ', ' + v);
  }
  set(name, value) {
    var k = __checkHeaderName(name), v = __checkHeaderValue(value);
    if (k === 'set-cookie') { this.__cookies = [v]; return; }
    this.__map[k] = v;
  }
  get(name) {
    var k = __checkHeaderName(name);
    if (k === 'set-cookie') return this.__cookies.length ? this.__cookies.join(', ') : null;
    var v = this.__map[k];
    return v === undefined ? null : v;
  }
  getSetCookie() { return this.__cookies.slice(); }
  has(name) {
    var k = __checkHeaderName(name);
    return k === 'set-cookie' ? this.__cookies.length > 0 : this.__map[k] !== undefined;
  }
  delete(name) {
    var k = __checkHeaderName(name);
    if (k === 'set-cookie') { this.__cookies = []; return; }
    delete this.__map[k];
  }
  forEach(cb, thisArg) {
    var ctx = thisArg === undefined ? null : thisArg;
    var self = this;
    var entries = this.__sortedEntries();
    for (var i = 0; i < entries.length; i++) cb.call(ctx, entries[i][1], entries[i][0], self);
  }
  keys() {
    var self = this;
    return __makeIterator(this.__sortedEntries().map(function (p) { return p[0]; }));
  }
  values() {
    var self = this;
    return __makeIterator(this.__sortedEntries().map(function (p) { return p[1]; }));
  }
  entries() { return __makeIterator(this.__sortedEntries()); }
  toJSON() { var o = {}; this.forEach(function (v, k) { o[k] = v; }); return o; }
}
// Headers 自身可迭代（for...of h → [name,value]）
Object.defineProperty(Headers.prototype, Symbol.iterator, {
  value: function () { return this.entries(); }, writable: true, configurable: true
});
__webapiDef('Headers', Headers);

// ============================================================================
// 状态码文本表（精简，覆盖常见码）
// ============================================================================
var __STATUS_TEXT = {
  100: 'Continue', 101: 'Switching Protocols', 200: 'OK', 201: 'Created', 202: 'Accepted',
  204: 'No Content', 206: 'Partial Content', 301: 'Moved Permanently', 302: 'Found',
  303: 'See Other', 304: 'Not Modified', 307: 'Temporary Redirect', 308: 'Permanent Redirect',
  400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone',
  413: 'Payload Too Large', 415: 'Unsupported Media Type', 418: "I'm a Teapot",
  422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error',
  501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout'
};

// ============================================================================
// Response —— status/statusText/ok/headers/url + text/json/arrayBuffer + bodyUsed
// ============================================================================
class Response {
  constructor(body, init) {
    init = init || {};
    var status = init.status === undefined ? 200 : (init.status | 0);
    var type = init.type !== undefined ? String(init.type) : 'default';
    // 标准：status 必须在 200-599；status=0 仅 Response.error() 内部允许
    if (status < 200 || status > 599) {
      if (!(status === 0 && type === 'error'))
        throw new RangeError('init["status"] must be in the range of 200 to 599, inclusive');
    }
    // 标准：statusText 不得含 CR/LF
    var statusText = init.statusText !== undefined ? String(init.statusText) : (__STATUS_TEXT[status] || '');
    if (/[\r\n]/.test(statusText)) throw new TypeError('init["statusText"] contains invalid characters');
    // 标准：null body status (204/205/304) 不得带 body
    if ((status === 204 || status === 205 || status === 304) && body !== null && body !== undefined)
      throw new TypeError('Response with null body status cannot have body');

    this.__bytes = null;
    if (body instanceof Uint8Array) this.__bytes = body;
    else if (body instanceof ArrayBuffer) this.__bytes = new Uint8Array(body);
    else if (Array.isArray(body)) this.__bytes = Uint8Array.from(body);
    else if (typeof body === 'string') this.__bytes = new TextEncoder().encode(body);
    else if (body === null || body === undefined) this.__bytes = new Uint8Array(0);
    else this.__bytes = new TextEncoder().encode(String(body));

    this.__status = status;
    this.__statusText = statusText;
    this.__headers = init.headers instanceof Headers ? init.headers : new Headers(init.headers);
    this.__url = init.url !== undefined ? String(init.url) : '';
    this.__type = type;
    this.__redirected = !!init.redirected;
    this.bodyUsed = false;
  }
  get status() { return this.__status; }
  get statusText() { return this.__statusText; }
  get ok() { return this.__status >= 200 && this.__status < 300; }
  get headers() { return this.__headers; }
  get url() { return this.__url; }
  get type() { return this.__type; }
  get redirected() { return this.__redirected; }
  get body() { return null; } // 流式 body 第二阶段；MVP 返回 null

  __consume() {
    if (this.bodyUsed) throw new TypeError('body already used');
    this.bodyUsed = true;
    return this.__bytes;
  }
  arrayBuffer() {
    var b = this.__consume();
    var copy = new Uint8Array(b.length);
    copy.set(b);
    return Promise.resolve(copy.buffer);
  }
  text() {
    var b = this.__consume();
    var ct = this.__headers.get('content-type') || '';
    var m = /charset\s*=\s*["']?\s*([^;"'\s]+)/i.exec(ct);
    var enc = m ? m[1] : 'utf-8';
    try { return Promise.resolve(new TextDecoder(enc).decode(b)); }
    catch (e) { return Promise.resolve(new TextDecoder('utf-8').decode(b)); }
  }
  json() {
    var self = this;
    return this.text().then(function (t) { return JSON.parse(t); });
  }
  blob() {
    var b = this.__consume();
    var ct = this.__headers.get('content-type') || '';
    try { return Promise.resolve(new Blob([b], { type: ct })); }
    catch (e) { return Promise.resolve({ __bytes: b, type: ct }); }
  }
  clone() {
    if (this.bodyUsed) throw new TypeError('body already used');
    return new Response(this.__bytes.slice(), {
      status: this.__status, statusText: this.__statusText, headers: this.__headers,
      url: this.__url, type: this.__type, redirected: this.__redirected
    });
  }
  static json(obj) {
    var text = JSON.stringify(obj);
    // 标准：Response.json() 的 Content-Type 为 "application/json"（无 charset）
    var h = new Headers({ 'content-type': 'application/json' });
    return new Response(text, { status: 200, headers: h });
  }
  static text(str) {
    // 标准：Response.text() 的 Content-Type 为 "text/plain;charset=UTF-8"
    return new Response(str, { status: 200, headers: new Headers({ 'content-type': 'text/plain;charset=UTF-8' }) });
  }
  static error() { return new Response('', { status: 0, statusText: '', type: 'error' }); }
  static redirect(url, status) {
    var s = status === undefined ? 302 : status;
    // 标准：redirect status 必须是 301/302/303/307/308
    if ([301, 302, 303, 307, 308].indexOf(s) < 0)
      throw new RangeError('init["status"] must be one of 301, 302, 303, 307, or 308');
    return new Response('', { status: s, headers: new Headers({ location: String(url) }) });
  }
}
__webapiDef('Response', Response);

// ============================================================================
// method 规范化（WHATWG：仅 DELETE/GET/HEAD/OPTIONS/POST/PUT 大小写归一为大写）
// ============================================================================
var __FORBIDDEN_METHODS = { CONNECT: 1, TRACE: 1, TRACK: 1 };
var __STANDARD_METHODS = { GET: 1, HEAD: 1, POST: 1, PUT: 1, DELETE: 1, OPTIONS: 1 };
function __normalizeMethod(m) {
  var s = String(m === undefined || m === null ? 'GET' : m);
  var u = s.toUpperCase();
  return __STANDARD_METHODS[u] ? u : s; // 非标准方法（如 patch/del）保留原样
}
function __checkMethod(m) {
  var s = __normalizeMethod(m);
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(s)) throw new TypeError('invalid method');
  return s;
}

// ============================================================================
// Request
// ============================================================================
class Request {
  constructor(input, init) {
    init = init || {};
    this.url = typeof input === 'string' ? input : (input && (input.url || input.__ns_url) ? (input.url || input.__ns_url) : String(input));
    this.method = __checkMethod(init.method !== undefined ? init.method : (input && input.method));
    this.headers = new Headers(init.headers || (input && input.headers));
    // 标准默认属性
    this.mode = init.mode !== undefined ? init.mode : ((input && input.mode) || 'cors');
    this.credentials = init.credentials !== undefined ? init.credentials : ((input && input.credentials) || 'same-origin');
    this.cache = init.cache !== undefined ? init.cache : 'default';
    this.redirect = init.redirect !== undefined ? init.redirect : 'follow';
    this.referrer = init.referrer !== undefined ? init.referrer : 'about:client';
    this.referrerPolicy = init.referrerPolicy !== undefined ? init.referrerPolicy : '';
    this.integrity = init.integrity !== undefined ? init.integrity : '';
    this.keepalive = init.keepalive !== undefined ? !!init.keepalive : false;
    this.signal = init.signal || (input && input.signal) || null;
    this.body = init.body !== undefined ? init.body : ((input && input.body) || null);
    this.bodyUsed = false;
    // 标准：GET/HEAD 不得带 body
    if ((this.method === 'GET' || this.method === 'HEAD') && this.body !== null && this.body !== undefined)
      throw new TypeError('Request with GET/HEAD method cannot have body');
  }
  clone() { return new Request(this, { method: this.method, headers: this.headers, body: this.body, signal: this.signal }); }
}
__webapiDef('Request', Request);

// ============================================================================
// fetch —— 核心
// ============================================================================
var __fetchSeq = 0;

// abort 立即 reject 的竞速 Promise（软取消：底层请求丢弃结果）
function __abortRace(promise, signal) {
  if (!signal || typeof signal.addEventListener !== 'function') return promise;
  if (signal.aborted) return Promise.reject(signal.reason || new DOMException('This operation was aborted', 'AbortError'));
  return new Promise(function (resolve, reject) {
    var settled = false;
    function onAbort() {
      if (settled) return;
      settled = true;
      reject(signal.reason || new DOMException('This operation was aborted', 'AbortError'));
    }
    signal.addEventListener('abort', onAbort);
    promise.then(
      function (v) { if (settled) return; settled = true; signal.removeEventListener('abort', onAbort); resolve(v); },
      function (e) { if (settled) return; settled = true; signal.removeEventListener('abort', onAbort); reject(e); }
    );
  });
}

async function fetch(input, init) {
  init = init || {};
  // input: string 或 Request
  var url, method, headersInit, bodyInit, signal;
  if (input instanceof Request) {
    url = input.url;
    method = input.method;
    headersInit = new Headers(input.headers);
    bodyInit = input.body;
    signal = input.signal;
  } else {
    url = String(input);
    method = 'GET';
    headersInit = new Headers();
    bodyInit = null;
  }
  method = __checkMethod(init.method !== undefined ? init.method : method);
  if (__FORBIDDEN_METHODS[method.toUpperCase()])
    throw new TypeError("fetch: '" + method + "' is a forbidden method");
  if (init.headers !== undefined) {
    var h = new Headers(init.headers);
    h.forEach(function (v, k) { headersInit.set(k, v); });
  }
  if (init.body !== undefined) bodyInit = init.body;
  signal = init.signal || signal || null;
  if (signal && signal.aborted)
    return Promise.reject(signal.reason || new DOMException('This operation was aborted', 'AbortError'));

  // GET/HEAD 不得带 body
  if ((method === 'GET' || method === 'HEAD') && bodyInit !== null && bodyInit !== undefined)
    throw new TypeError('Request with GET/HEAD method cannot have body');

  // 组装 headers 为普通对象（数据直通 → Java Map）
  var headerObj = {};
  headersInit.forEach(function (v, k) { if (!__FORBIDDEN_HEADERS[k]) headerObj[k] = v; });

  // body 归一化：字符串/URLSearchParams → 文本；无 content-type 时补 text/plain
  var bodyText = null;
  if (bodyInit !== null && bodyInit !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof bodyInit === 'string') bodyText = bodyInit;
    else if (bodyInit instanceof URLSearchParams) bodyText = bodyInit.toString();
    else if (bodyInit instanceof ArrayBuffer || bodyInit instanceof Uint8Array) bodyText = bodyInit;
    else bodyText = String(bodyInit);
    var hasCT = headersInit.has('content-type');
    if (!hasCT && typeof bodyText === 'string')
      headersInit.set('content-type', 'text/plain;charset=UTF-8');
    headerObj = {};
    headersInit.forEach(function (v, k) { if (!__FORBIDDEN_HEADERS[k]) headerObj[k] = v; });
  }

  // 请求唯一 id（gen 防竞态 + 预留硬取消钩子）
  var reqId = ++__fetchSeq;
  // redirect 语义下推：标准 'follow'/'error'/'manual' → 底层 _http 的 redirect 数字开关
  //（Connect.isRedirect: 缺省/1=跟随，0=不跟随）。'error'/'manual' 都要求不自动跟随，
  // 3xx 原样返回由调用方处理（标准 manual 需读 location，error 需转网络错误；底层同用 no-follow）。
  var redirectMode = init.redirect !== undefined ? String(init.redirect)
    : ((input && input.redirect) ? String(input.redirect) : 'follow');
  var opts = {
    method: method,
    headers: headerObj,
    timeout: init.timeout === undefined ? 10000 : (init.timeout | 0),
    buffer: 1,          // 关键：拿原始字节，JS 层自行解码
    promise: true,      // 恒异步
    redirect: (redirectMode === 'error' || redirectMode === 'manual') ? 0 : 1,
    __fetchId: reqId
  };
  if (bodyText !== null && bodyText !== undefined) opts.body = bodyText;

  // 预留 Java 硬取消钩子（若宿主注入 __webapiCancelFetch）
  if (signal && typeof globalThis.__webapiCancelFetch === 'function') {
    (function (sid, cid) {
      signal.addEventListener('abort', function () { globalThis.__webapiCancelFetch(cid); });
    })(reqId, reqId);
  }

  // 底层网络桥：_http 恒异步，网络失败走 reject（符合 Fetch 语义）
  var httpPromise;
  try {
    httpPromise = Promise.resolve(_http(url, opts));
  } catch (e) {
    return Promise.reject(new TypeError('Failed to fetch: ' + (e && e.message ? e.message : e)));
  }

  var respMap;
  try {
    respMap = await __abortRace(httpPromise, signal);
  } catch (e) {
    if (signal && signal.aborted) throw (signal.reason || new DOMException('This operation was aborted', 'AbortError'));
    throw new TypeError('Failed to fetch: ' + (e && e.message ? e.message : e));
  }

  // abort 竞速已 reject 时不再构造响应
  if (signal && signal.aborted)
    throw (signal.reason || new DOMException('This operation was aborted', 'AbortError'));

  // 网络失败/超时：底层 _http 保留原版 req 语义（连接失败以 status:'' 的 error Map 上报，
  // 供真源读 res.content 降级）。标准 Fetch 要求网络层失败 reject TypeError("Failed to fetch")；
  // 若直接构造 status=0 的 Response 会触发构造器 status 范围校验 → RangeError，违反标准。
  // 因此在 Fetch 对象模型层把 error Map 归一为 TypeError，既不改 Java 原版链路，又对齐标准。
  if (!respMap || respMap.status === '' || respMap.code === ''
      || (respMap.ok === false && respMap.error)) {
    var detail = respMap && respMap.error ? ': ' + respMap.error : '';
    throw new TypeError('Failed to fetch' + detail);
  }

  // 响应 Map → Response
  var status = respMap && respMap.status !== undefined ? (respMap.status | 0) : 0;
  var content = respMap && respMap.content !== undefined ? respMap.content : '';
  var bytes = Array.isArray(content) ? Uint8Array.from(content)
    : (content instanceof Uint8Array ? content : new TextEncoder().encode(String(content || '')));
  var respHeaders = respMap && respMap.headers ? respMap.headers : {};
  var h = new Headers(respHeaders);
  var type = 'basic';
  var resp = new Response(bytes, {
    status: status,
    statusText: __STATUS_TEXT[status] || '',
    headers: h,
    url: url,
    type: type,
    redirected: false
  });
  // HTTP 4xx/5xx 仍 resolve，ok=false —— 由 Response.ok 计算，无需特殊处理
  return resp;
}

__webapiDef('fetch', fetch);
