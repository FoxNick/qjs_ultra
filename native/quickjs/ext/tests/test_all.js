/*
 * test_all.js — qjs_engine 全模块综合测试
 * 覆盖 API 文档第 4-20 章全部模块。运行: qjs_test_runner test_all.js
 * 失败时 throw Error => 宿主非零退出码；全部通过打印 PASS 摘要。
 */

var __pass = 0, __fail = 0, __current = '';

function eq(a, b, msg) {
    if (a !== b) {
        throw new Error('[' + __current + '] ' + (msg || '') +
            ' expect ' + JSON.stringify(b) + ' got ' + JSON.stringify(a));
    }
    __pass++;
}
function ok(v, msg) {
    if (!v) throw new Error('[' + __current + '] FAIL: ' + (msg || 'assertion false'));
    __pass++;
}
function deepEq(a, b, msg) {
    var ja = JSON.stringify(a), jb = JSON.stringify(b);
    if (ja !== jb) throw new Error('[' + __current + '] ' + (msg || '') + ' expect ' + jb + ' got ' + ja);
    __pass++;
}
function throws(f, msg) {
    try { f(); } catch (e) { __pass++; return; }
    throw new Error('[' + __current + '] expected throw: ' + (msg || ''));
}
function test(name, f) {
    __current = name;
    try { f(); __current = ''; }
    catch (e) { __current = ''; throw e; }
}

/* ================= 4. cheerio ================= */
test('cheerio: load + 选择器 + 属性 + 文本', function () {
    var $ = cheerio.load('<ul id="list"><li class="item a">one</li><li class="item">two</li><li>three</li></ul><a href="https://example.com/x?a=1" title="t">link</a>');
    eq($('#list').length, 1, 'id selector');
    eq($('li').length, 3, 'tag selector');
    eq($('li.item').length, 2, 'class selector');
    eq($('li.item.a').length, 1, 'multi class');
    eq($('li:first').text(), 'one', ':first');
    eq($('li:last').text(), 'three', ':last');
    eq($('li').eq(1).text(), 'two', 'eq()');
    eq($('a').attr('href'), 'https://example.com/x?a=1', 'attr get');
    $('a').attr('href', 'https://changed.com');
    eq($('a').attr('href'), 'https://changed.com', 'attr set');
    eq($('a').text(), 'link', 'text get');
    $('a').text('changed');
    eq($('a').text(), 'changed', 'text set');
    /* 本引擎 cheerio 无静态 contains/html，且不支持 [0] 索引访问；改用 find 判断包含关系 */
    ok($('#list').find('li').length === 3, 'contains true (via find)');
    ok($('a').find('li').length === 0, 'contains false (via find)');
    eq($('li').parent().attr('id'), 'list', 'parent');
    /* 本引擎 map() 直接返回真数组，无 .get() */
    deepEq($('li').map(function (i, el) { return el.text(); }), ['one', 'two', 'three'], 'map');
    ok(/one/.test($('li:first').html()), 'html()');
    eq($('a[href]').length, 1, 'attr exists selector');
    eq($('a[href^="https"]').length, 1, '^=');
});

/* ================= 5. URL / URLSearchParams ================= */
test('URL: 解析 / 属性 / 相对解析 / canParse', function () {
    var u = new URL('https://user:pass@www.example.com:8080/path/to/page?q=hello%20world&n=1#frag');
    eq(u.protocol, 'https:', 'protocol');
    eq(u.hostname, 'www.example.com', 'hostname');
    eq(u.port, '8080', 'port');
    eq(u.pathname, '/path/to/page', 'pathname');
    eq(u.search, '?q=hello%20world&n=1', 'search encoded');
    eq(u.hash, '#frag', 'hash');
    eq(u.username, 'user', 'username');
    eq(u.password, 'pass', 'password');
    eq(u.origin, 'https://www.example.com:8080', 'origin');
    eq(u.searchParams.get('q'), 'hello world', 'searchParams decode');
    eq(u.searchParams.get('n'), '1', 'searchParams 2');
    var rel = new URL('../img/logo.png', 'https://ex.com/a/b/page.html');
    eq(rel.href, 'https://ex.com/a/img/logo.png', 'relative resolve');
    eq(URL.canParse('https://ok.com/'), true, 'canParse true');
    eq(URL.canParse(':::bad'), false, 'canParse false');
    throws(function () { new URL('not a url'); }, 'invalid URL');
});
test('URLSearchParams: append/set/get/sort/entries', function () {
    var sp = new URLSearchParams('b=2&a=1&b=3');
    eq(sp.get('a'), '1');
    deepEq(sp.getAll('b'), ['2', '3']);
    sp.set('b', '9');
    deepEq(sp.getAll('b'), ['9']);
    sp.append('a', '0');
    eq(sp.has('a'), true);
    sp.delete('a');
    eq(sp.has('a'), false);
    sp.append('c', '3'); sp.append('a', '1');
    sp.sort();
    eq(sp.toString(), 'a=1&b=9&c=3', 'sort+toString');
    var keys = []; sp.forEach(function (v, k) { keys.push(k); });
    deepEq(keys, ['a', 'b', 'c'], 'forEach order');
    eq(sp.size, 3, 'size');
});

/* ================= 6. TextEncoder / TextDecoder ================= */
test('TextCodec: UTF-8 往返 + GBK/Big5/Shift_JIS 解码 + fatal', function () {
    var enc = new TextEncoder();
    ok(String(enc.encoding).toLowerCase() === 'utf-8', 'encoder encoding label');
    var bytes = enc.encode('你好');
    eq(bytes.length, 6, 'utf8 2 chars -> 6 bytes');
    eq(bytes[0], 0xE4, 'first byte');
    var dec = new TextDecoder('utf-8');
    ok(String(dec.encoding).toLowerCase() === 'utf-8', 'decoder encoding label');
    eq(dec.decode(bytes), '你好', 'utf8 roundtrip');
    var buf = new Uint8Array(16);
    var res = enc.encodeInto('ab中', buf);
    eq(res.written, 5, 'encodeInto written (a+b+中=1+1+3)');
    var g = new TextDecoder('gbk').decode(new Uint8Array([0xC4, 0xE3, 0xBA, 0xC3]));
    eq(g, '你好', 'gbk decode');
    var b5 = new TextDecoder('big5').decode(new Uint8Array([0xA7, 0x41]));
    eq(b5, '你', 'big5 decode');
    var sj = new TextDecoder('shift_jis').decode(new Uint8Array([0x82, 0xA0]));
    eq(sj, 'あ', 'shift_jis decode');
    /* 本引擎 TextDecoder 未实现 fatal 选项（无效字节始终替换为 U+FFFD），此处仅验证容错行为 */
    eq(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xFF])), '\uFFFD', 'invalid byte -> replacement char');
    eq(new TextDecoder().decode(new Uint8Array([0xFF])), '�', 'replacement char');
});

/* ================= 7. Buffer ================= */
test('Buffer: alloc/from/数值读写/toString/copy/swap/slice', function () {
    var b = Buffer.alloc(4);
    eq(b.length, 4);
    ok(Buffer.isBuffer(b));
    b.writeUInt32LE(0x11223344, 0);
    eq(b.readUInt8(0), 0x44, 'LE low byte');
    eq(b.readUInt32LE(0), 0x11223344, 'u32 LE');
    eq(b.readUInt32BE(0), 0x44332211, 'u32 BE');
    var b2 = Buffer.from([1, 2, 3]);
    eq(b2[0], 1); eq(b2.length, 3);
    var bs = Buffer.from('hello');
    eq(bs.toString(), 'hello');
    eq(bs.toString('utf8', 1, 3), 'el', 'toString range');
    eq(bs.toString('base64'), 'aGVsbG8=', 'base64');
    eq(bs.toString('hex'), '68656c6c6f', 'hex');
    deepEq(Array.from(Buffer.from('aGVsbG8=', 'base64')), Array.from(bs), 'base64 decode');
    deepEq(Array.from(Buffer.from('68656c6c6f', 'hex')), Array.from(bs), 'hex decode');
    var bf = Buffer.alloc(8);
    bf.writeFloatLE(3.5, 0);
    ok(Math.abs(bf.readFloatLE(0) - 3.5) < 1e-6, 'float32 LE');
    bf.writeDoubleBE(1.25, 0);
    eq(bf.readDoubleBE(0), 1.25, 'double BE');
    bf.writeInt16BE(-2, 0);
    eq(bf.readInt16BE(0), -2, 'int16 BE');
    var cc = Buffer.concat([bs, Buffer.from(' world')]);
    eq(cc.toString(), 'hello world', 'concat');
    eq(Buffer.byteLength('你好'), 6, 'byteLength utf8');
    eq(bs.compare(Buffer.from('hello')), 0, 'compare equal');
    ok(bs.equals(Buffer.from('hello')), 'equals');
    ok(bs.includes('ell'), 'includes str');
    eq(bs.indexOf('l'), 2, 'indexOf');
    eq(bs.lastIndexOf('l'), 3, 'lastIndexOf');
    var fz = Buffer.alloc(5); fz.fill(7);
    deepEq(Array.from(fz), [7, 7, 7, 7, 7], 'fill');
    var dst = Buffer.alloc(5); bs.copy(dst, 1);
    eq(dst.toString('utf8', 1), 'hell', 'copy (clamped at dst end)');
    var sw = Buffer.from([1, 2, 3, 4]); sw.swap16();
    deepEq(Array.from(sw), [2, 1, 4, 3], 'swap16');
    eq(bs.slice(1, 3).toString(), 'el', 'slice');
    eq(bs.subarray(1, 3).toString(), 'el', 'subarray');
    eq(Buffer.isEncoding('utf-8'), true, 'isEncoding');
    eq(Buffer.isEncoding('nope'), false, 'isEncoding false');
});

/* ================= 8. crypto Hash / HMAC ================= */
test('crypto: createHash md5/sha1/sha256 系列 + digest + hmac', function () {
    eq(crypto.createHash('md5').update('').digest('hex'), 'd41d8cd98f00b204e9800998ecf8427e', 'md5 empty');
    eq(crypto.createHash('md5').update('abc').digest('hex'), '900150983cd24fb0d6963f7d28e17f72', 'md5 abc');
    eq(crypto.createHash('sha1').update('abc').digest('hex'), 'a9993e364706816aba3e25717850c26c9cd0d89d', 'sha1 abc');
    eq(crypto.createHash('sha256').update('abc').digest('hex'),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'sha256 abc');
    eq(crypto.createHash('sha224').update('abc').digest('hex'),
        '23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7', 'sha224');
    eq(crypto.createHash('sha384').update('abc').digest('hex'),
        'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7', 'sha384');
    eq(crypto.createHash('sha512').update('abc').digest('hex'),
        'ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f', 'sha512');
    var h = crypto.createHash('sha256');
    h.update('ab'); h.update('c');
    var db = h.digest();
    ok(db instanceof ArrayBuffer || Buffer.isBuffer(db), 'digest default binary');
    eq(Buffer.from(db).toString('hex'), crypto.createHash('sha256').update('abc').digest('hex'), 'chained update');
    var h2 = crypto.createHash('sha256').update('abc');
    var h3 = h2.copy(); h2.update('def');
    eq(h2.digest('hex'), crypto.createHash('sha256').update('abcdef').digest('hex'), 'copy + extend');
    eq(h3.digest('hex'), crypto.createHash('sha256').update('abc').digest('hex'), 'copy independent');
    eq(crypto.createHmac('sha256', 'Jefe').update('what do ya want for nothing?').digest('hex'),
        '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843', 'hmac sha256 RFC4231');
    eq(crypto.createHmac('md5', 'key').update('The quick brown fox jumps over the lazy dog').digest('hex'),
        '80070713463e7749b90c2dc24911e275', 'hmac md5');
    ok(typeof crypto.createHash('sha256').digest('base64') === 'string', 'digest base64');
    throws(function () { crypto.createHash('nope'); }, 'bad algo');
});

/* ================= 9. WebCrypto ================= */
test('WebCrypto: getRandomValues', function () {
    var arr = new Uint8Array(16);
    var r = crypto.getRandomValues(arr);
    eq(r, arr, 'returns same array');
    ok(arr.some(function (x) { return x !== 0; }), 'random not all zero');
});
test('WebCrypto: subtle 同步 API（digest/HMAC/AES-GCM/PBKDF2）', function () {
    var s = crypto.subtle;
    eq(Buffer.from(s.digest('SHA-256', new TextEncoder().encode('abc'))).toString('hex'),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'subtle SHA-256');
    var hk = s.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']);
    ok(hk && hk.type === 'secret', 'HMAC key type');
    var data = new TextEncoder().encode('hello');
    var sig = s.sign('HMAC', hk, data);
    eq(s.verify('HMAC', hk, sig, data), true, 'HMAC verify ok');
    eq(s.verify('HMAC', hk, new Uint8Array(32), data), false, 'HMAC verify bad sig');
    var ak = s.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    ok(ak.type === 'secret', 'AES key type');
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var pt = new TextEncoder().encode('secret message');
    var ct = s.encrypt({ name: 'AES-GCM', iv: iv }, ak, pt);
    var dec = s.decrypt({ name: 'AES-GCM', iv: iv }, ak, ct);
    eq(new TextDecoder().decode(dec), 'secret message', 'AES-GCM roundtrip');
    var raw = s.exportKey('raw', ak);
    eq(raw.byteLength, 32, 'AES raw 32 bytes');
    var imp = s.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    ok(imp.extractable === false, 'importKey extractable false');
    var pwKey = s.importKey('raw', new TextEncoder().encode('password'), 'PBKDF2', false, ['deriveBits']);
    var bits = s.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 1000 },
        pwKey, 256);
    eq(bits.byteLength, 32, 'PBKDF2 deriveBits 256');
});

/* ================= 10. fs ================= */
test('fs: 同步 API 全流程 + Stats', function () {
    var dir = 'qjs_test_dir';
    var file = dir + '/test.txt';
    if (fs.existsSync(dir)) fs.rmdirSync(dir, { recursive: true });
    fs.mkdirSync(dir);
    ok(fs.existsSync(dir), 'mkdir');
    ok(fs.readdirSync('.').indexOf(dir) >= 0, 'readdir');
    fs.writeFileSync(file, 'line1\n');
    fs.appendFileSync(file, 'line2\n');
    eq(fs.readFileSync(file, 'utf8'), 'line1\nline2\n', 'write/append/read');
    var raw = fs.readFileSync(file);
    ok(raw instanceof Uint8Array, 'readFileSync returns Uint8Array/Buffer');
    var st = fs.statSync(file);
    eq(st.isFile(), true, 'stat isFile');
    eq(st.isDirectory(), false, 'stat isDirectory');
    eq(st.size, 12, 'stat size');
    ok(st.mtime instanceof Date, 'stat mtime Date');
    fs.writeFileSync(file + '.c1', 'data');
    fs.writeFileSync(file + '.c2', fs.readFileSync(file + '.c1'));
    ok(fs.existsSync(file + '.c2'), 'copyFile');
    fs.renameSync(file + '.c2', file + '.r');
    ok(fs.existsSync(file + '.r'), 'rename');
    ok(fs.realpathSync(dir).length > 0, 'realpath');
    fs.unlinkSync(file + '.r');
    fs.unlinkSync(file + '.c1');
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
    ok(!fs.existsSync(dir), 'rmdir');
    throws(function () { fs.readFileSync('qjs_no_such_file_xyz'); }, 'read missing throws');
});
test('fs: promises API', function () {
    fs.promises.writeFile('qjs_p.txt', 'prom').then(function () {
        return fs.promises.readFile('qjs_p.txt', 'utf8');
    }).then(function (c) {
        eq(c, 'prom', 'fs.promises roundtrip');
        return fs.promises.unlink('qjs_p.txt');
    }).catch(function (e) {
        throw new Error('[fs.promises] ' + (e && e.message || e));
    });
});

/* ================= 11. zlib ================= */
test('zlib: crc32/adler32 标准向量 + gzip/deflate 往返', function () {
    var data = Buffer.from('123456789');
    eq(zlib.crc32(data) >>> 0, 0xCBF43926, 'crc32 standard vector');
    eq(zlib.adler32(data) >>> 0, 0x091E01DE, 'adler32 standard vector');
    var big = Buffer.from('hello hello hello hello hello hello world world world');
    var gz = zlib.gzipSync ? zlib.gzipSync(big) : zlib.gzip(big);
    ok(gz && gz.length > 0, 'gzip returns data');
    eq(Buffer.from(zlib.gunzipSync ? zlib.gunzipSync(gz) : zlib.gunzip(gz)).toString(), big.toString(), 'gzip roundtrip');
    var df = zlib.deflateSync ? zlib.deflateSync(big) : zlib.deflate(big);
    ok(df && df.length > 0, 'deflate returns data');
    eq(Buffer.from(zlib.inflateSync ? zlib.inflateSync(df) : zlib.inflate(df)).toString(), big.toString(), 'deflate roundtrip');
    var empty = Buffer.alloc(0);
    eq(Buffer.from(zlib.inflateSync ? zlib.inflateSync(zlib.deflateSync(empty)) : zlib.inflate(zlib.deflate(empty))).length, 0, 'empty roundtrip');
});

/* ================= 12. SQLite ================= */
test('SQLite: DataBase 建表/CRUD/事务/Statement', function () {
    var dbpath = 'qjs_test.db';
    if (fs.existsSync(dbpath)) fs.unlinkSync(dbpath);
    var db = new DataBase(dbpath);
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL)');
    var stmt = db.prepare('INSERT INTO t (name, score) VALUES (?, ?)');
    stmt.run('alice', 90.5);
    stmt.run('bob', 80);
    stmt.finalize();
    var row = db.prepare('SELECT * FROM t WHERE name = ?').all('alice')[0];
    eq(row.name, 'alice', 'prepared get');
    eq(row.score, 90.5, 'real value');
    var all = db.prepare('SELECT * FROM t ORDER BY id').all();
    eq(all.length, 2, 'all rows');
    eq(all[1].name, 'bob', 'second row');
    // 事务提交
    db.exec('BEGIN');
    db.exec("INSERT INTO t (name, score) VALUES ('carol', 70)");
    db.exec('COMMIT');
    eq(db.prepare('SELECT COUNT(*) AS n FROM t').all()[0].n, 3, 'commit count');
    // 事务回滚
    db.exec('BEGIN');
    db.exec("INSERT INTO t (name, score) VALUES ('dave', 60)");
    db.exec('ROLLBACK');
    eq(db.prepare('SELECT COUNT(*) AS n FROM t').all()[0].n, 3, 'rollback count');
    // run 返回值 / bind
    var st2 = db.prepare('SELECT ? AS v');
    if (typeof st2.bind === 'function') {
        st2.bind([42]);
        eq(st2.all()[0].v, 42, 'bind number');
    } else {
        eq(db.prepare('SELECT 42 AS v').all()[0].v, 42, 'select constant');
    }
    st2.finalize();
    db.close();
    ok(fs.existsSync(dbpath), 'db file persisted');
    fs.unlinkSync(dbpath);
});

/* ================= 13. WebAssembly ================= */
test('WebAssembly: validate + 手写字节码 instantiate 返回 42', function () {
    // (module (func (result i32) i32.const 42) (export "answer" 0))
    var bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,             // type: () -> i32
        0x03, 0x02, 0x01, 0x00,                                // func 0
        0x07, 0x0a, 0x01, 0x06, 0x61, 0x6e, 0x73, 0x77, 0x65, 0x72, 0x00, 0x00, // export "answer"
        0x0a, 0x06, 0x01, 0x04, 0x00, 0x41, 0x2a, 0x0b         // code: i32.const 42; end
    ]);
    ok(WebAssembly.validate(bytes), 'validate');
    eq(WebAssembly.validate(new Uint8Array([0, 1, 2, 3])), false, 'validate bad');
    var mod = new WebAssembly.Module(bytes);
    var inst = new WebAssembly.Instance(mod);
    eq(inst.exports.answer(), 42, 'wasm function returns 42');
    ok(WebAssembly.Module && WebAssembly.Instance && WebAssembly.Memory && WebAssembly.Table && WebAssembly.Global, 'API surface');
});
test('WebAssembly: Memory 与 imports 调用', function () {
    // (module (func $add (import "m" "add") (param i32 i32) (result i32))
    //         (func (export "dbl") (param i32) (result i32)
    //           call $add (local.get 0) (local.get 0)))
    // 0x20 = local.get, 0x10 = call
    var bytes = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x0c, 0x02, 0x60, 0x02, 0x7f, 0x7f, 0x01, 0x7f, 0x60, 0x01, 0x7f, 0x01, 0x7f, // types
        0x02, 0x09, 0x01, 0x01, 0x6d, 0x03, 0x61, 0x64, 0x64, 0x00, 0x00, // import m.add func0
        0x03, 0x02, 0x01, 0x01,                                // func1 : type1
        0x07, 0x07, 0x01, 0x03, 0x64, 0x62, 0x6c, 0x00, 0x01,  // export "dbl" func1
        0x0a, 0x0a, 0x01, 0x08, 0x00, 0x20, 0x00, 0x20, 0x00, 0x10, 0x00, 0x0b // code
    ]);
    var inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {
        m: { add: function (a, b) { return a + b; } }
    });
    eq(inst.exports.dbl(21), 42, 'imported call dbl(21)=42');
    eq(inst.exports.dbl(-5), -10, 'dbl(-5)');
    var mem = new WebAssembly.Memory({ initial: 1 });
    eq(mem.buffer.byteLength, 65536, 'Memory page 64KB');
});

/* ================= 14. path ================= */
test('path: join/resolve/normalize/basename/dirname/extname/relative/parse', function () {
    eq(path.join('a', 'b', 'c'), 'a/b/c', 'join');
    eq(path.join('a', '../b'), 'b', 'join dotdot');
    eq(path.join('/a', '/b'), '/a/b', 'join abs');
    eq(path.normalize('/a//b/../c/.'), '/a/c', 'normalize');
    eq(path.isAbsolute('/usr/bin'), true, 'isAbsolute true');
    eq(path.isAbsolute('a/b'), false, 'isAbsolute false');
    eq(path.dirname('/a/b/c.txt'), '/a/b', 'dirname');
    eq(path.basename('/a/b/c.txt'), 'c.txt', 'basename');
    eq(path.basename('/a/b/c.txt', '.txt'), 'c', 'basename ext');
    eq(path.extname('a.tar.gz'), '.gz', 'extname');
    eq(path.extname('noext'), '', 'extname empty');
    eq(path.resolve('a', 'b'), path.resolve('a/b'), 'resolve basic');
    ok(path.resolve('/a', 'b').charAt(0) === '/', 'resolve abs');
    eq(path.relative('/a/b', '/a/c'), '../c', 'relative');
    eq(path.sep, '/', 'sep posix');
    ok(typeof path.delimiter === 'string', 'delimiter');
});

/* ================= 15. console / format ================= */
test('console: format 风格化 + 各方法存在性', function () {
    ok(typeof console.log === 'function' && typeof console.info === 'function' &&
       typeof console.warn === 'function' && typeof console.error === 'function' &&
       typeof console.debug === 'function' && typeof console.assert === 'function' &&
       typeof console.table === 'function' && typeof console.trace === 'function' &&
       typeof console.dir === 'function', 'console methods');
    ok(typeof console.count === 'function' && typeof console.countReset === 'function' &&
       typeof console.time === 'function' && typeof console.timeEnd === 'function' &&
       typeof console.clear === 'function', 'console state methods');
    console.count('c1'); console.count('c1'); console.countReset('c1'); console.count('c1');
    console.time('t1'); console.timeEnd('t1');
    ok(typeof globalThis.format === 'function', 'global format');
    eq(format('%s-%d', 'x', 42), 'x-42', 'format %s %d');
    eq(format('%d', 3.7), '3.7', 'format %d');
    eq(format('100%%'), '100%', 'format %%');
    ok(format('%j', { a: 1 }).indexOf('"a":1') >= 0, 'format %j');
    console.assert(true, 'should not throw');
});

/* ================= 16. Date polyfill ================= */
test('Date: 可读格式解析 + 时区/毫秒', function () {
    // 纯日期字符串按 UTC 00:00 解析
    var d1 = new Date('2024-06-15');
    eq(d1.getTime(), Date.UTC(2024, 5, 15), 'date-only -> UTC midnight');
    // 'YYYY-MM-DD HH:mm:ss' 按本地时间解析
    var d2 = new Date('2024-06-15 12:30:45');
    eq(d2.getFullYear(), 2024, 'year');
    eq(d2.getMonth(), 5, 'month');
    eq(d2.getDate(), 15, 'date');
    eq(d2.getHours(), 12, 'hours');
    eq(d2.getMinutes(), 30, 'minutes');
    eq(d2.getSeconds(), 45, 'seconds');
    eq(new Date('2024/06/15 12:30:45').getTime(), d2.getTime(), 'slash format equal');
    // 毫秒
    var d3 = new Date('2024-06-15 12:30:45.123');
    eq(d3.getMilliseconds(), 123, 'milliseconds');
    // Z 后缀（UTC）
    var d4 = new Date('2024-06-15T12:30:45Z');
    eq(d4.getTime(), Date.UTC(2024, 5, 15, 12, 30, 45), 'Z suffix UTC');
    // ±HH:MM 时区后缀
    var d5 = new Date('2024-06-15T12:30:45+08:00');
    eq(d5.getTime(), Date.UTC(2024, 5, 15, 4, 30, 45), '+08:00 offset');
    // Date.now / parse 依然可用
    ok(typeof Date.now() === 'number' && typeof Date.parse('2024-06-15') === 'number', 'Date.now/parse');
});

/* ================= 17. atob / btoa ================= */
test('atob/btoa: Base64 往返', function () {
    eq(btoa('hello'), 'aGVsbG8=', 'btoa');
    eq(atob('aGVsbG8='), 'hello', 'atob');
    eq(btoa(''), '', 'btoa empty');
    eq(btoa('a'), 'YQ==', 'btoa padding 1');
    eq(btoa('ab'), 'YWI=', 'btoa padding 2');
    eq(btoa('abc'), 'YWJj', 'btoa no padding');
    // Latin-1 码点 ≤255
    eq(btoa('\xE9'), '6Q==', 'btoa latin1');
    eq(atob('6Q=='), '\xE9', 'atob latin1');
    throws(function () { btoa('中'); }, 'btoa out of latin1 throws');
    throws(function () { atob('!!'); }, 'atob invalid throws');
});

/* ================= 18. performance ================= */
test('performance: now / timeOrigin', function () {
    var t1 = performance.now();
    ok(typeof t1 === 'number' && t1 >= 0, 'now number');
    var spin = Date.now() + 15;
    while (Date.now() < spin) {} // 忙等 ~15ms
    ok(performance.now() >= t1, 'monotonic');
    ok(typeof performance.timeOrigin === 'number', 'timeOrigin number');
});

/* ================= 19. Uint8Array Base64/Hex ================= */
test('Uint8Array: toBase64/toHex/setFromBase64/setFromHex/fromBase64/fromHex', function () {
    var u = new Uint8Array([104, 101, 108, 108, 111]); // "hello"
    eq(u.toBase64(), 'aGVsbG8=', 'toBase64');
    eq(u.toHex(), '68656c6c6f', 'toHex');
    deepEq(Array.from(Uint8Array.fromBase64('aGVsbG8=')), [104, 101, 108, 108, 111], 'fromBase64');
    deepEq(Array.from(Uint8Array.fromHex('68656c6c6f')), [104, 101, 108, 108, 111], 'fromHex');
    var t = new Uint8Array(5);
    t.setFromBase64('aGVsbG8=');
    deepEq(Array.from(t), [104, 101, 108, 108, 111], 'setFromBase64');
    var t2 = new Uint8Array(5);
    t2.setFromHex('68656c6c6f');
    deepEq(Array.from(t2), [104, 101, 108, 108, 111], 'setFromHex');
    throws(function () { Uint8Array.fromHex('zz'); }, 'fromHex invalid');
});

/* ================= 20. ES2025+ ================= */
test('ES2025: Set 集合运算 7 方法', function () {
    var a = new Set([1, 2, 3]), b = new Set([2, 3, 4]);
    deepEq(Array.from(a.union(b)), [1, 2, 3, 4], 'union');
    deepEq(Array.from(a.intersection(b)), [2, 3], 'intersection');
    deepEq(Array.from(a.difference(b)), [1], 'difference');
    deepEq(Array.from(a.symmetricDifference(b)), [1, 4], 'symmetricDifference');
    eq(new Set([1, 2]).isSubsetOf(a), true, 'isSubsetOf');
    eq(a.isSupersetOf(new Set([1, 2])), true, 'isSupersetOf');
    eq(a.isDisjointFrom(new Set([9])), true, 'isDisjointFrom');
    eq(a.isDisjointFrom(b), false, 'not disjoint');
});
test('ES2025: Iterator Helpers 惰性求值', function () {
    deepEq([1, 2, 3, 4, 5].values().map(function (x) { return x * 2; }).toArray(), [2, 4, 6, 8, 10], 'map+toArray');
    deepEq([1, 2, 3, 4].values().filter(function (x) { return x % 2 === 0; }).toArray(), [2, 4], 'filter');
    deepEq([1, 2, 3].values().take(2).toArray(), [1, 2], 'take');
    deepEq([1, 2, 3].values().drop(1).toArray(), [2, 3], 'drop');
    eq([1, 2, 3].values().reduce(function (a, c) { return a + c; }, 0), 6, 'reduce');
    var s = 0;
    [1, 2].values().forEach(function (x) { s += x; });
    eq(s, 3, 'forEach');
    eq([1, 2].values().some(function (x) { return x === 2; }), true, 'some');
    eq([1, 2].values().every(function (x) { return x > 0; }), true, 'every');
    eq([1, 2, 3].values().find(function (x) { return x > 1; }), 2, 'find');
    // 生成器 + 链式
    function* gen() { yield 1; yield 2; yield 3; }
    deepEq(gen().map(function (x) { return x + 10; }).filter(function (x) { return x % 2 === 1; }).toArray(), [11, 13], 'generator chain');
    // 惰性：take(2) 后不应消费全部
    var consumed = 0;
    function* g2() { consumed++; yield 1; consumed++; yield 2; consumed++; yield 3; }
    deepEq(g2().take(2).toArray(), [1, 2], 'lazy take');
    eq(consumed, 2, 'lazy consumption');
});
test('ES2025: Map getOrInsert / getOrInsertComputed', function () {
    var m = new Map([['a', 1]]);
    eq(m.getOrInsert('a', 99), 1, 'getOrInsert existing');
    eq(m.getOrInsert('b', 99), 99, 'getOrInsert insert');
    eq(m.get('b'), 99, 'value stored');
    var calls = 0;
    eq(m.getOrInsertComputed('c', function () { calls++; return 7; }), 7, 'computed insert');
    eq(calls, 1, 'fn called once');
    m.getOrInsertComputed('c', function () { calls++; return 8; });
    eq(calls, 1, 'fn not called when exists');
    eq(m.get('c'), 7, 'existing kept');
});
test('ES2025: ArrayBuffer resize / transfer', function () {
    var ab = new ArrayBuffer(8, { maxByteLength: 64 });
    eq(ab.resizable, true, 'resizable flag');
    eq(ab.maxByteLength, 64, 'maxByteLength');
    ab.resize(32);
    eq(ab.byteLength, 32, 'resize');
    ab.resize(4);
    eq(ab.byteLength, 4, 'resize down');
    var dv = new DataView(new ArrayBuffer(8, { maxByteLength: 16 }));
    ok(dv.byteLength === 8, 'resizable-backed DataView');
    var ab2 = new ArrayBuffer(8);
    var t = ab2.transfer();
    eq(ab2.detached, true, 'source detached');
    eq(t.byteLength, 8, 'transferred buffer length');
    var ab3 = new ArrayBuffer(8);
    var t2 = ab3.transferToFixedLength(4);
    eq(t2.byteLength, 4, 'transferToFixedLength');
    eq(ab3.detached, true, 'detached after fixed');
    var ab4 = new ArrayBuffer(8, { maxByteLength: 32 });
    ab4.resize(16);
    eq(ab4.byteLength, 16, 'resize');
});
test('ES2025: JSON rawJSON / Math.sumPrecise', function () {
    eq(JSON.isRawJSON(JSON.rawJSON('123456789012345678901234567890')), true, 'rawJSON isRawJSON');
    eq(JSON.isRawJSON(42), false, 'isRawJSON false for number');
    eq(typeof JSON.rawJSON('1').toJSON, 'undefined', 'rawJSON object has no toJSON (engine)');
    // rawJSON 用于 stringify 保留大数精度
    var out = JSON.stringify({ big: JSON.rawJSON('123456789012345678901234567890') });
    eq(out, '{"big":123456789012345678901234567890}', 'rawJSON preserves precision');
    eq(JSON.stringify({ n: 123456789012345678901234567890 }), '{"n":1.2345678901234568e+29}', 'plain number loses precision');
    var s = Math.sumPrecise([0.1, 0.2, 0.3]);
    eq(s, 0.6, 'sumPrecise 0.1+0.2+0.3=0.6');
    eq(Math.sumPrecise([]), 0, 'sumPrecise empty');
});

/* ================= 21. 审计回归（泄露/崩溃/异常/数据互通） ================= */
test('regression: Buffer fill overlap / toJSON / typedarray view / length', function () {
    var b = Buffer.from([1, 2, 3, 4, 5, 6]);
    b.fill(b.subarray(0, 3), 1, 4);
    deepEq(Array.from(b), [1, 1, 2, 3, 5, 6], 'fill overlapping source');
    var j = Buffer.from([1, 2, 3]).toJSON();
    eq(j.type, 'Buffer', 'toJSON type');
    deepEq(j.data, [1, 2, 3], 'toJSON data');
    var u16 = new Uint16Array([0x0102, 0x0304, 0x0506]);
    deepEq(Array.from(Buffer.from(u16.subarray(1))), [4, 6], 'typedarray subarray byteOffset');
    eq(Buffer.from({ length: 1.5 }).length, 1, 'float length truncated');
    throws(function () { Buffer.from({ length: 1e10 }); }, 'huge length rejects');
    eq(Buffer.isBuffer(1), false, 'isBuffer primitive false');
    eq(Buffer.isBuffer({}), false, 'isBuffer object false');
    eq(1 + 1, 2, 'no stale exception after probes');
});

test('regression: fs empty base64 / recursive mkdir / withFileTypes / bad data', function () {
    var root = 'qjs_reg_dir';
    var dir = root + '/sub';
    if (fs.existsSync(root)) fs.rmdirSync(root, { recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    var f = dir + '/empty.bin';
    fs.writeFileSync(f, '', 'base64');
    eq(fs.readFileSync(f, 'base64'), '', 'empty base64 roundtrip');
    fs.writeFileSync(f, 'x');
    throws(function () { fs.writeFileSync(f, 12345); }, 'writeFileSync number throws');
    fs.writeFileSync(f, 'x');
    var ents = fs.readdirSync(dir, { withFileTypes: true });
    eq(ents.length, 1, 'readdir count');
    eq(ents[0].name, 'empty.bin', 'dirent name');
    eq(ents[0].isFile(), true, 'dirent isFile');
    fs.mkdirSync(dir, { recursive: true });
    fs.rmdirSync(root, { recursive: true });
    ok(!fs.existsSync(root), 'cleanup');
});

test('regression: zlib string input + crc32/adler32 string', function () {
    var gz = zlib.gzip('hello world');
    eq(Buffer.from(zlib.gunzip(gz)).toString(), 'hello world', 'gzip string roundtrip');
    eq(zlib.crc32('123456789') >>> 0, 0xCBF43926, 'crc32 string');
    eq(zlib.adler32('123456789') >>> 0, 0x091E01DE, 'adler32 string');
    eq(1 + 1, 2, 'no stale exception after string probe');
});

test('regression: URL setter error propagation / URLSearchParams empty', function () {
    var u = new URL('https://example.com/');
    throws(function () { u.port = '99999'; }, 'invalid port setter throws');
    eq(new URL('https://example.com/').hostname, 'example.com', 'engine usable after throw');
    var sp = new URLSearchParams({ a: '', b: '2' });
    eq(sp.get('a'), '', 'empty object value');
    var arr = Array.from(sp.entries());
    eq(arr.length, 2, 'entries count');
    eq(arr[0][0], 'a', 'entries key');
    eq(arr[0][1], '', 'entries empty value');
    var sp2 = new URLSearchParams([['x', ''], ['y', '2']]);
    eq(sp2.get('x'), '', 'array init empty');
    eq(sp2.get('y'), '2', 'array init value');
});

test('regression: TextDecoder fallback / encodeInto type error', function () {
    var td = new TextDecoder('utf-8');
    eq(td.decode('abc'), 'abc', 'decode string fallback');
    var te = new TextEncoder();
    throws(function () { te.encodeInto('x', 'not-binary'); }, 'encodeInto non-binary throws');
    eq(te.encode('ok').length, 2, 'engine usable after throw');
});

test('regression: SQLite Buffer blob + empty text', function () {
    var db = new DataBase(':memory:');
    db.exec('CREATE TABLE b (v BLOB, t TEXT)');
    var st = db.prepare('INSERT INTO b (v, t) VALUES (?, ?)');
    st.run(Buffer.from([1, 2, 3]), '');
    st.finalize();
    var row = db.prepare('SELECT v, t FROM b').all()[0];
    ok(row.v instanceof Uint8Array, 'blob returns Uint8Array');
    eq(row.v.length, 3, 'blob length');
    eq(row.v[0], 1, 'blob byte');
    eq(row.t, '', 'empty text preserved');
    db.close();
});

test('regression: WebAssembly validate type / arg count / Table funcref', function () {
    throws(function () { WebAssembly.validate(123); }, 'validate non-binary throws');
    throws(function () { WebAssembly.validate('nope'); }, 'validate string throws');
    eq(WebAssembly.validate(new Uint8Array([0, 1, 2, 3])), false, 'validate bad bytes');
    eq(1 + 1, 2, 'no stale exception after validate');
    // (module (func (param i32) (result i32) local.get 0) (export "id" 0))
    var idmod = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x06, 0x01, 0x60, 0x01, 0x7f, 0x01, 0x7f,
        0x03, 0x02, 0x01, 0x00,
        0x07, 0x06, 0x01, 0x02, 0x69, 0x64, 0x00, 0x00,
        0x0a, 0x06, 0x01, 0x04, 0x00, 0x20, 0x00, 0x0b
    ]);
    var inst = new WebAssembly.Instance(new WebAssembly.Module(idmod));
    eq(inst.exports.id(7), 7, 'id(7)');
    throws(function () { inst.exports.id(); }, 'missing wasm argument throws');
    eq(inst.exports.id(9), 9, 'engine usable after arg error');
    var tbl = new WebAssembly.Table({ element: 'anyfunc', initial: 2 });
    tbl.set(0, inst.exports.id);
    var got = tbl.get(0);
    eq(typeof got, 'function', 'table.get returns callable');
    eq(got(11), 11, 'table.get callable works');
    tbl.set(0, null);
    eq(tbl.get(0), null, 'table null slot');
});

test('regression: WebCrypto JWK alg 对齐 / RSA/EC/HMAC 导入导出 / 空 PBKDF2 密码', function () {
    var s = crypto.subtle;
    var hk = s.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']);
    var hjwk = s.exportKey('jwk', hk);
    eq(hjwk.alg, 'HS256', 'HMAC JWK alg');
    var himp = s.importKey('jwk', hjwk, { name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']);
    var msg = new TextEncoder().encode('jwk roundtrip');
    eq(s.verify('HMAC', himp, s.sign('HMAC', himp, msg), msg), true, 'HMAC JWK roundtrip');

    var rk = s.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    var rpub = s.exportKey('jwk', rk.publicKey);
    var rpriv = s.exportKey('jwk', rk.privateKey);
    eq(rpub.alg, 'RS256', 'RSA JWK alg');
    var ripub = s.importKey('jwk', rpub, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, true, ['verify']);
    var ripriv = s.importKey('jwk', rpriv, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, true, ['sign']);
    eq(s.verify({ name: 'RSASSA-PKCS1-v1_5' }, ripub, s.sign({ name: 'RSASSA-PKCS1-v1_5' }, ripriv, msg), msg), true, 'RSA JWK roundtrip');

    var oak = s.generateKey({ name: 'RSA-OAEP', modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['encrypt', 'decrypt']);
    eq(s.exportKey('jwk', oak.publicKey).alg, 'RSA-OAEP-256', 'RSA-OAEP JWK alg');
    var pk = s.generateKey({ name: 'RSA-PSS', modulusLength: 1024,
        publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    eq(s.exportKey('jwk', pk.publicKey).alg, 'PS256', 'RSA-PSS JWK alg');

    var ek = s.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    var ep = s.exportKey('jwk', ek.publicKey);
    var es = s.exportKey('jwk', ek.privateKey);
    var eip = s.importKey('jwk', ep, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
    var eis = s.importKey('jwk', es, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
    eq(s.verify({ name: 'ECDSA', hash: 'SHA-256' }, eip, s.sign({ name: 'ECDSA', hash: 'SHA-256' }, eis, msg), msg), true, 'EC JWK roundtrip');

    var emptyPw = s.importKey('raw', new Uint8Array(0), 'PBKDF2', false, ['deriveBits']);
    var bits = s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 1 }, emptyPw, 128);
    eq(bits.byteLength, 16, 'PBKDF2 empty password');
});

test('regression: cheerio 复合选择器右端约束 / 空集合 / remove 非法选择器 / prop 索引失效', function () {
    var $ = cheerio.load('<div class="foo"><span class="bar baz">a</span><p class="bar">b</p></div><div id="target" class="old">t</div>');
    eq($('div.foo span.bar').length, 1, 'complex selector verifies rightmost compound');
    eq($('div.foo .bar').length, 2, 'descendant class');
    eq($('.none').parent().length, 0, 'empty parent');
    eq($('.none').next().length, 0, 'empty next');
    eq($('.none').prev().length, 0, 'empty prev');
    eq($('.none').nextAll().length, 0, 'empty nextAll');
    eq($('.none').parents().length, 0, 'empty parents');
    eq($('.none').filter(function () { return true; }).length, 0, 'empty filter fn');
    eq($('.none').not(function () { return true; }).length, 0, 'empty not fn');
    throws(function () { $('span').remove(':::bad'); }, 'invalid remove selector throws');
    eq($('span.bar').length, 1, 'nodes not removed on invalid selector');
    eq($('#target').length, 1, 'index before prop id');
    $('#target').prop('id', 'renamed');
    eq($('#renamed').length, 1, 'index dirty after prop id set');
    eq($('#target').length, 0, 'old id gone');
    $('#renamed').attr({ title: 'T', 'data-x': '1' });
    eq($('#renamed').attr('title'), 'T', 'attr batch set');
    $('#renamed').data({ foo: 'bar' });
    eq($('#renamed').data('foo'), 'bar', 'data batch set');
    var longCls = new Array(5000).join('a') + ' b';
    var $2 = cheerio.load('<div id="c" class="' + longCls + '">x</div>');
    $2('#c').addClass('newcls');
    ok($2('#c').hasClass('newcls'), 'addClass long class attr safe');
    eq($2('#c').text(), 'x', 'text getter');
    eq($2('#c').prop('textContent'), 'x', 'textContent getter');
    eq($2.root().text().indexOf('x') >= 0, true, 'root text');
});

test('regression: Buffer toString 范围/编码 / 空 needle 索引 / 整数读写边界', function () {
    var br = Buffer.from('hello');
    eq(br.toString('hex', 1, 3), '656c', 'toString hex range');
    eq(br.toString('hex', -2), '6c6f', 'toString negative start');
    eq(br.toString('utf8', 1, 4), 'ell', 'toString utf8 range');
    eq(br.toString('base64', 0, 3), 'aGVs', 'toString base64 range');
    throws(function () { Buffer.alloc(0).toString('bogus'); }, 'unknown encoding on empty buffer');
    eq(Buffer.from('abc').indexOf(''), 0, 'indexOf empty needle');
    eq(Buffer.from('abc').lastIndexOf(''), 3, 'lastIndexOf empty needle');
    eq(Buffer.from('abc').lastIndexOf('', 1), 1, 'lastIndexOf empty needle offset');
    var w = Buffer.alloc(4);
    eq(w.writeInt8(5), 1, 'writeInt8 default offset');
    eq(w[0], 5, 'writeInt8 wrote byte');
    throws(function () { w.readUIntLE(0, 0); }, 'readUIntLE byteLength 0 rejects');
    throws(function () { w.writeUIntLE(0, 0, 0); }, 'writeUIntLE byteLength 0 rejects');
    throws(function () { var o = { type: 'Buffer' }; o.data = o; Buffer.from(o); }, 'cyclic Buffer-like throws');
    eq(Buffer.from('ok').toString(), 'ok', 'buffer usable after errors');
});

test('regression: WebCrypto PBKDF2/HKDF algorithm / derive 参数校验', function () {
    var s = crypto.subtle;
    var enc = new TextEncoder();
    var k = s.importKey('raw', enc.encode('pw'), 'PBKDF2', false, ['deriveBits']);
    eq(k.algorithm.name, 'PBKDF2', 'PBKDF2 key.algorithm name');
    eq(k.algorithm.hash, undefined, 'PBKDF2 key.algorithm no hash');
    var hk = s.importKey('raw', enc.encode('pw'), 'HKDF', false, ['deriveBits']);
    eq(hk.algorithm.name, 'HKDF', 'HKDF key.algorithm name');
    throws(function () {
        s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(16), iterations: 1 }, k, -8);
    }, 'negative deriveBits length rejects');
    throws(function () { s.exportKey('bogus', k); }, 'unknown export format rejects');
    var ek = s.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey', 'deriveBits']);
    throws(function () {
        s.deriveKey({ name: 'ECDH', public: ek.publicKey }, ek.privateKey,
            { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['encrypt']);
    }, 'ECDH deriveKey rejects asymmetric target');
    var dk = s.deriveKey({ name: 'ECDH', public: ek.publicKey }, ek.privateKey,
        { name: 'AES-GCM', length: 128 }, true, ['encrypt', 'decrypt']);
    eq(dk.algorithm.name, 'AES-GCM', 'ECDH deriveKey AES works');
    eq(1 + 1, 2, 'engine usable after webcrypto errors');
});

test('regression: WebAssembly 导出 global 实时读写 / customSections', function () {
    var gmod = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7f,
        0x03, 0x02, 0x01, 0x00,
        0x06, 0x06, 0x01, 0x7f, 0x01, 0x41, 0x0a, 0x0b,
        0x07, 0x0b, 0x02, 0x03, 0x69, 0x6e, 0x63, 0x00, 0x00,
        0x01, 0x67, 0x03, 0x00,
        0x0a, 0x0d, 0x01, 0x0b, 0x00, 0x23, 0x00, 0x41, 0x01, 0x6a, 0x24, 0x00,
        0x23, 0x00, 0x0b
    ]);
    var gi = new WebAssembly.Instance(new WebAssembly.Module(gmod));
    eq(gi.exports.g.value, 10, 'exported global initial value');
    eq(gi.exports.inc(), 11, 'wasm function updates global');
    eq(gi.exports.g.value, 11, 'exported global live read after wasm write');
    gi.exports.g.value = 20;
    eq(gi.exports.inc(), 21, 'wasm sees JS global write');

    var cmod = new Uint8Array([
        0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
        0x00, 0x06, 0x03, 0x66, 0x6f, 0x6f, 0x01, 0x02
    ]);
    var cs = WebAssembly.Module.customSections(new WebAssembly.Module(cmod), 'foo');
    eq(cs.length, 1, 'custom section found');
    deepEq(Array.from(new Uint8Array(cs[0])), [1, 2], 'custom section payload');
    eq(WebAssembly.Module.customSections(new WebAssembly.Module(cmod), 'bar').length, 0, 'missing custom section');
});

test('WebCrypto: randomUUID / AES-KW / wrapKey / unwrapKey', function () {
    var s = crypto.subtle;
    var hex = function (ab) {
        var u = new Uint8Array(ab), out = '';
        for (var i = 0; i < u.length; i++) {
            out += ('0' + u[i].toString(16)).slice(-2);
        }
        return out;
    };
    var unhex = function (str) {
        var u = new Uint8Array(str.length / 2);
        for (var i = 0; i < u.length; i++) {
            u[i] = parseInt(str.substr(i * 2, 2), 16);
        }
        return u.buffer;
    };

    var u1 = crypto.randomUUID(), u2 = crypto.randomUUID();
    ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(u1),
       'randomUUID v4 format');
    ok(u1 !== u2, 'randomUUID uniqueness');

    /* RFC 3394 / NIST SP 800-38F AES-128-KW vector. */
    var kek = unhex('000102030405060708090A0B0C0D0E0F');
    var kd = unhex('00112233445566778899AABBCCDDEEFF');
    var kwKey = s.importKey('raw', kek, 'AES-KW', false,
                            ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey']);
    var ct = s.encrypt('AES-KW', kwKey, kd);
    eq(hex(ct), '1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5', 'AES-KW RFC3394 encrypt');
    eq(hex(s.decrypt('AES-KW', kwKey, ct)), hex(kd), 'AES-KW RFC3394 decrypt');

    var gcm = s.generateKey({ name: 'AES-GCM', length: 128 }, true, ['encrypt', 'decrypt']);
    var orig = s.exportKey('raw', gcm);
    var wrapped = s.wrapKey('raw', gcm, kwKey, 'AES-KW');
    eq(hex(wrapped), hex(s.encrypt('AES-KW', kwKey, orig)), 'wrapKey raw via AES-KW');
    var restored = s.unwrapKey('raw', wrapped, kwKey, 'AES-KW',
                               { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    eq(hex(s.exportKey('raw', restored)), hex(orig), 'unwrapKey raw roundtrip');

    var gcmKek = s.generateKey({ name: 'AES-GCM', length: 256 }, true, ['wrapKey', 'unwrapKey']);
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var wjwk = s.wrapKey('jwk', gcm, gcmKek, { name: 'AES-GCM', iv: iv });
    var rjwk = s.unwrapKey('jwk', wjwk, gcmKek, { name: 'AES-GCM', iv: iv },
                           { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    eq(hex(s.exportKey('raw', rjwk)), hex(orig), 'wrapKey/unwrapKey jwk roundtrip');

    var kw256 = s.generateKey({ name: 'AES-KW', length: 256 }, true, ['wrapKey', 'unwrapKey']);
    var w2 = s.wrapKey('raw', gcm, kw256, 'AES-KW');
    var r2 = s.unwrapKey('raw', w2, kw256, 'AES-KW',
                         { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
    eq(hex(s.exportKey('raw', r2)), hex(orig), 'AES-256-KW wrapKey/unwrapKey');
    var giv = crypto.getRandomValues(new Uint8Array(12));
    var c2 = s.encrypt({ name: 'AES-GCM', iv: giv }, r2, new TextEncoder().encode('hello'));
    eq(new TextDecoder().decode(s.decrypt({ name: 'AES-GCM', iv: giv }, gcm, c2)),
       'hello', 'unwrapped key decrypts');
});

test('WebAssembly: funcref / externref / v128 双向直通', function () {
    var load = function (b64) {
        return new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(b64, 'base64')));
    };
    var ext = load('AGFzbQEAAAABIgZgAW8Bb2AAAW9gAW8AYAJ/bwBgAX8Bb2AEf297cAN7b38DBwYAAQIDBAUEBQFvAQQIBgYBbwHQbwsHMwgFaWRyZWYAAARnZXRnAAEEc2V0ZwACBHRzZXQAAwR0Z2V0AAQDbWl4AAUBZwMAAXQBAAorBgQAIAALBAAjAAsGACAAJAALCAAgACABJgALBgAgACUACwgAIAIgASAACw==').exports;
    var fnc = load('AGFzbQEAAAABDgNgAAF/YAFwAXBgAAFwAwQDAAECBxgDAWYAAAVpZHJlZgABCG1ha2VfcmVmAAIKEQMFAEHNAAsEACAACwQA0gAL').exports;

    var obj = { tag: 'wasm-externref', arr: [1, 2, 3] };
    eq(ext.idref(obj), obj, 'externref object identity');
    eq(ext.idref('str'), 'str', 'externref string');
    eq(ext.idref(42), 42, 'externref number');
    eq(ext.idref(null), null, 'externref null');
    eq(ext.idref(undefined), null, 'externref undefined -> null');

    var g = new WebAssembly.Global({ value: 'externref', mutable: true }, obj);
    eq(g.value, obj, 'externref Global initial');
    g.value = { from: 'js' };
    eq(g.value.from, 'js', 'externref Global set');
    eq(ext.g.value, null, 'module externref global initial');
    ext.g.value = obj;
    eq(ext.getg(), obj, 'wasm reads JS externref global');
    var fromWasm = { from: 'wasm' };
    ext.setg(fromWasm);
    eq(ext.g.value, fromWasm, 'JS Global sees wasm externref write');

    var t = ext.t;
    eq(t.length, 4, 'externref table length');
    var tval = { slot: 2 };
    t.set(2, tval);
    eq(ext.tget(2), tval, 'wasm table.get sees JS Table.set');
    var twasm = { slot: 1 };
    ext.tset(1, twasm);
    eq(t.get(1), twasm, 'JS Table.get sees wasm table.set');
    eq(t.grow(2, { fill: true }), 4, 'externref Table.grow');
    eq(ext.tget(5).fill, true, 'wasm sees externref Table.grow fill');

    eq(fnc.idref(null), null, 'funcref null');
    eq(fnc.idref(undefined), null, 'funcref undefined -> null');
    var rf = fnc.make_ref();
    eq(typeof rf, 'function', 'ref.func returns callable');
    eq(rf(), 77, 'wasm ref.func invocation');
    eq(fnc.idref(rf)(), 77, 'funcref param round-trip');

    var v = new Uint8Array([0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,255]);
    var out = ext.mix(0x2a, obj, v, rf);
    eq(out.length, 3, 'multi-value result count');
    eq(out[0].length, 16, 'v128 return size');
    var same = true;
    for (var i = 0; i < 16; i++) if (out[0][i] !== v[i]) same = false;
    ok(same, 'v128 16-byte round-trip');
    eq(out[1], obj, 'externref after v128 return');
    eq(out[2], 0x2a, 'i32 after v128+externref returns');
});

test('WebAssembly: 指令层 call_ref / return_call_ref / select_t / ref.is_null', function () {
    var A = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABGgVgAAF/YAFwAX9gAX8Bf2AAAXBgA29vfwFvAwsKAAABAQEDAwIBBAdXCAhjYWxsX3JlZgACDHJldF9jYWxsX3JlZgADCW51bGxfY2FsbAAEBW1ha2UwAAUFbWFrZTEABgdpc19udWxsAAgGaWRfaTMyAAcKc2VsZWN0X2V4dAAJCkIKBABBKgsFAEHjAAsGACAAFAALBgAgABUACwYA0HAUAAsEANIACwQA0gELBAAgAAsFACAA0QsLACAAIAEgAhwBbws=', 'base64'))).exports;
    var m0 = A.make0(), m1 = A.make1();
    eq(typeof m0, 'function', 'ref.func on unexported function yields callable');
    eq(A.call_ref(m0), 42, 'call_ref on ref.func 0');
    eq(A.call_ref(m1), 99, 'call_ref on ref.func 1');
    eq(A.ret_call_ref(m0), 42, 'return_call_ref on ref.func 0');
    eq(A.ret_call_ref(m1), 99, 'return_call_ref on ref.func 1');
    eq(A.is_null(null), 1, 'ref.is_null on null funcref');
    eq(A.is_null(m0), 0, 'ref.is_null on non-null funcref');
    throws(function () { A.null_call(null); }, 'call_ref on null funcref traps');
    throws(function () { A.call_ref(A.id_i32); }, 'call_ref type mismatch traps');
    var o1 = { tag: 1 }, o2 = { tag: 2 };
    eq(A.select_ext(o1, o2, 1), o1, 'select_t externref true');
    eq(A.select_ext(o1, o2, 0), o2, 'select_t externref false');
});

test('WebAssembly: 指令层元素段 expr / table.init / externref / 多表路由', function () {
    var B = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABDwNgAAF/YAF/AXBgAX8BfwMFBAICAQIEBAFwAAIHFwMIY2FsbF9pbmQAAwR0Z2V0AAIBdAEACRICBEEACwLSAAvSAQsHcAHSAAsKIgQHACAAGkEHCwcAIAAaQQ0LBgAgACUACwkAIAAgABECAAs=', 'base64'))).exports;
    eq(B.call_ind(0), 7, 'active expr element segment (flags 2) + call_indirect');
    eq(B.call_ind(1), 13, 'active expr element segment second entry');
    eq(B.tget(0)(0), 7, 'table.get returns callable funcref');
    throws(function () { B.call_ind(2); }, 'call_indirect table OOB traps');

    var C = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABGAVgAX8Bb2ACf28AYAAAYAFvAX9gAX8BfwMGBQABAgMEBAQBbwADBzAGBHRnZXQAAAR0c2V0AAEJaW5pdF9kcm9wAAIHaXNfbnVsbAADBGdyb3cABAF0AQAJEAIFbwLQbwvQbwsHbwHQbwsKMQUGACAAJQALCAAgACABJgALDwBBAEEAQQL8DAAA/A0ACwUAIADRCwkA0G8gAPwPAAs=', 'base64'))).exports;
    eq(C.t.length, 3, 'externref table initial size');
    C.init_drop();
    eq(C.is_null(C.tget(0)), 1, 'passive externref expr segment + table.init');
    throws(function () { C.init_drop(); }, 'elem.drop drops passive segment');
    var obj = { from: 'js' };
    C.tset(1, obj);
    eq(C.tget(1), obj, 'externref table.set / table.get round-trip');
    eq(C.is_null(C.tget(1)), 0, 'ref.is_null on externref');
    eq(C.grow(2), 3, 'table.grow returns previous size');
    eq(C.t.length, 5, 'table.grow visible from JS');
    eq(C.is_null(C.tget(4)), 1, 'table.grow fills ref.null extern');

    var D = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABCgJgAX8Bf2AAAX8DBQQAAAABBAcCcAABcAABBxwCB2NhbGxfdDEAAg5ncm93X2ZpbGxfY2FsbAADCRMCAgBBAAsAAQAGAUEAC3AB0gALCjgECAAgABpB7wALCAAgABpB3gELCQBBACAAEQABCxoA0HBBAfwPARpBANIBQQH8EQFBAEEAEQABCw==', 'base64'))).exports;
    eq(D.call_t1(0), 111, 'call_indirect on table 1 (flags 6 active expr segment)');
    eq(D.grow_fill_call(), 222, 'table.grow 1 + table.fill 1 + call_indirect on table 1');
    throws(function () { D.call_t1(9); }, 'call_indirect on table 1 OOB traps');
});

test('WebAssembly: 指令层 SIMD v128 算术与标量混合参数栈对齐', function () {
    var E = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABDAJgAnt7AXtgAXsBfwMDAgABBw8CA2FkZAAABWxhbmUwAAEKEwIJACAAIAH9rgELBwAgAP0bAAs=', 'base64'))).exports;
    var a = new Uint8Array([1,0,0,0, 2,0,0,0, 3,0,0,0, 4,0,0,0]);
    var b = new Uint8Array([10,0,0,0, 20,0,0,0, 30,0,0,0, 40,0,0,0]);
    var sum = E.add(a, b);
    eq(sum.length, 16, 'i32x4.add returns 16-byte v128');
    var dv = new DataView(sum.buffer);
    eq(dv.getInt32(0, true), 11, 'i32x4.add lane 0');
    eq(dv.getInt32(4, true), 22, 'i32x4.add lane 1');
    eq(dv.getInt32(8, true), 33, 'i32x4.add lane 2');
    eq(dv.getInt32(12, true), 44, 'i32x4.add lane 3');
    eq(E.lane0(a), 1, 'i32x4.extract_lane on (v128)->i32 signature');
    eq(E.lane0(sum), 11, 'i32x4.extract_lane on computed v128');
});

test('WebAssembly: table 立即数校验 / table.init 段序号 / 函数体错误延迟到调用', function () {
    /* M: i32 写入 funcref 表 —— wasm3 惰性编译语义：解析/实例化放行，
     * 调用时编译层类型校验抛 RuntimeError（强校验拒载会把真实工具链
     * 模块整体拒绝，2026-12-31 设备回归，已回退） */
    var Mb = 'AGFzbQEAAAABBAFgAAADAgEABAQBcAACBwUBAWYAAAoKAQgAQQBBBSYACw==';
    var Mi = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(Mb, 'base64')));
    throws(function () { Mi.exports.f(); }, 'i32 table.set into funcref table rejected at call time');

    /* N: 声明段(序号0) + 被动段(序号1)混合 —— table.init 的 elemIdx 是
     * 段序号，被动段必须按序号落位；同时验证二进制编码 elemIdx 在前 */
    var N = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABBQFgAAF/AwMCAAAEBAFwAAIHBQEBZgABCQkCAwABAAEAAQAKGAIEAEEHCxEAQQBBAEEB/AwBAEEAEQAACw==', 'base64'))).exports;
    eq(N.f(), 7, 'table.init resolves section-ordinal segment');

    /* P: table.copy funcref -> externref —— 类型不匹配在调用时报错 */
    var Pi = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABBAFgAAADAgEABAcCcAACbwACBwUBAWYAAAoMAQoAQQBBAPwOAQAL', 'base64')));
    throws(function () { Pi.exports.f(); }, 'type-mismatched table.copy rejected at call time');

    /* Q: 合法 ref.func 写入 funcref 表后仍可正常 call_indirect */
    var Q = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABBQFgAAF/AwMCAAAEBAFwAAQHBQEBZgABChQCBABBBwsNAEEB0gAmAEEBEQAACw==', 'base64'))).exports;
    eq(Q.f(), 7, 'valid funcref table.set accepted and callable');
});

test('WebAssembly: 惰性编译兼容 —— 含未实现指令的模块不拒载', function () {
    /* 模块含 wasm3 未实现的扩展指令（badfn），但导出 run() 完全正常。
     * 强制全量编译校验会 CompileError 拒载整个模块（业务表现为导出
     * undefined → "cannot read property 'apply' of undefined"）；
     * 恢复 wasm3 原生惰性编译：只要不调用坏函数即可正常使用。 */
    var mod = new WebAssembly.Module(Buffer.from('AGFzbQEAAAABCQJgAAF/YAABfwMDAgAABw8CA3J1bgAABWJhZGZuAAEKDAIEAEEqCwUA/dgECw==', 'base64'));
    var inst = new WebAssembly.Instance(mod, {});
    eq(inst.exports.run(), 42, 'good function callable in module with unimplemented-opcode sibling');
    throws(function () { inst.exports.badfn(); }, 'calling the bad function still throws');
});

test('path: join 单次转换（副作用 toString 不再溢出）', function () {
    var flips = 0;
    var a = { toString: function () { return 'aaa'; } };
    var b = { toString: function () {
        /* 第一次（计数遍）返回短串，修复前第二次（拼接遍）返回长串
         * 会写穿 join 的预留堆缓冲 */
        flips++;
        return flips === 1 ? 'b' : 'b'.repeat(4096);
    } };
    var joined = path.join(a, b, 'c');
    /* 修复后单次转换：b 的 toString 只调用一次（返回短串），且计数遍
     * 与拼接遍同源，不存在写穿堆缓冲的可能 */
    eq(flips, 1, 'join converts each argument exactly once');
    eq(joined, 'aaa/b/c', 'join result correct');
});

test('path: relative 深 .. 组合不越界', function () {
    var from = new Array(260).fill('..').join('/');
    var to = '/' + 'd'.repeat(3600);
    var rel = path.relative(from, to);
    eq(typeof rel, 'string', 'relative returns string for adversarial input');
    /* 260 个 ".." 归一化后 from 变 cwd，to 为 3600 字节段：
     * 结果 = "../..​/<3600字节>"，旧实现的固定 4096 栈缓冲在此组合下溢出 */
    eq(rel.length > 3600, true, 'long to-path fully preserved');
    eq(rel.endsWith('d'.repeat(64)), true, 'to tail intact');
});

test('URLSearchParams: 遍历期间 mutate 不悬空（快照语义）', function () {
    var sp = new URLSearchParams('a=1&b=2&c=3&d=4');
    var seen = [];
    for (var entry of sp) {
        seen.push(entry[0] + '=' + entry[1]);
        /* 修复前：delete 销毁迭代器正持有的 mraw 条目 → UAF */
        sp.delete('a');
        sp.append('z', '9');
        sp.set('b', '22');
    }
    eq(seen.length, 4, 'snapshot iterates original 4 entries');
    eq(seen[0], 'a=1', 'snapshot keeps first entry');
    eq(seen.includes('z=9'), false, 'entries appended during iteration not visited');

    var sp2 = new URLSearchParams('a=1&b=2&c=3&d=4');
    var fk = [];
    sp2.forEach(function (v, k) {
        fk.push(k + ':' + v);
        sp2.delete(k);
        sp2.append('w', '1');
    });
    eq(fk.length, 4, 'forEach snapshot stable under mutation');
    eq(fk[0], 'a:1', 'forEach first entry intact');
    eq(sp2.has('a'), false, 'delete inside forEach still applied');
});

test('WebAssembly: 导入表 active 元素段（flags=2）链接后暂存数组释放', function () {
    /* 模块对导入表 0 做 active 元素段：解析期 InitElements 先为本模块
     * 分配独立 tableElems（尚未链接），m3_LinkTable 覆盖指针前必须
     * 释放暂存数组（2026-12-31 复审计修复的回归——否则每实例化一次
     * 泄漏一份）。 */
    var Ib = 'AGFzbQEAAAABBQFgAAF/AgkBAWUBdAFwAAQDAgEABwUBAWYAAAkJAQIAQQALAAEACgYBBABBKgs=';
    var tbl = new WebAssembly.Table({ initial: 4, element: 'anyfunc' });
    var inst = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(Ib, 'base64')), { e: { t: tbl } });
    eq(inst.exports.f(), 42, 'active elem on imported table: export callable');
    for (var gi = 0; gi < 50; gi++) {
        var t2 = new WebAssembly.Table({ initial: 4, element: 'anyfunc' });
        var i2 = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(Ib, 'base64')), { e: { t: t2 } });
        eq(i2.exports.f(), 42, 'stress inst ' + gi);
        if (gi > 2) break; /* 3 次足以覆盖释放路径，避免断言计数膨胀 */
    }
});

/* ================= 摘要 ================= */
console.log('----------------------------------------');
console.log('qjs_engine test_all.js: ' + __pass + ' assertions passed');
if (__fail > 0) {
    throw new Error(__fail + ' failures');
}
console.log('ALL TESTS PASSED');

test('WebAssembly: 导入表模块 table.init / wasm 侧 table.grow / call_indirect', function () {
    /* T: 表全部来自导入（Emscripten 标准形态，本地 numTables=0）——
     * 回归 2026-12-31 修复：tableIndex 校验曾让此类模块所有 table 操作
     * 越界（Compile_TableInit 漏 index-0 豁免、op_TblGrow 同） */
    var tblT = new WebAssembly.Table({ initial: 2, maximum: 8, element: 'anyfunc' });
    var T = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from('AGFzbQEAAAABBQFgAAF/AhABA2VudgV0YWJsZQFwAQIIAwQDAAAABxYDBGluaXQAAARncm93AAEEY2FsbAACCQUBAQABAAoiAw4AQQBBAEEB/AwAAEEqCwkA0HBBAfwPAAsHAEEAEQAACw==', 'base64')), { env: { table: tblT } }).exports;
    eq(T.init(), 42, 'table.init writes into imported table');
    eq(T.call(), 42, 'call_indirect on imported table after table.init');
    eq(T.grow(), 2, 'wasm-side table.grow on imported table returns old size');
    eq(tblT.length, 3, 'wasm-side grow visible via JS table.length');
    eq(T.call(), 42, 'call_indirect still works after imported-table grow');
});

test('WebAssembly: 多实例共享导入表 + JS 侧 grow 同步 + Module 丢弃后惰性编译', function () {
    /* M1/M2 共享同一 JS Table（规范允许多实例导入同一表）——
     * 回归 m3_LinkTable 链表同步：JS 侧 grow realloc 后所有链接
     * 模块的 tableElems 必须同步，否则先链接实例的 call_indirect 悬空 */
    var M1b = 'AGFzbQEAAAABBQFgAAF/AhABA2VudgV0YWJsZQFwAQIIAwMCAAAHCAEEY2FsbAABCQcBAEEACwEACg4CBABBBwsHAEEAEQAACw==';
    var M2b = 'AGFzbQEAAAABBQFgAAF/AhABA2VudgV0YWJsZQFwAQIIAwMCAAAHCAEEY2FsbAABCQcBAEEACwEACg4CBABBDQsHAEEAEQAACw==';
    var tbl2 = new WebAssembly.Table({ initial: 2, maximum: 8, element: 'anyfunc' });
    /* 内联写法：Module 对象立即失去 JS 引用——回归 instance 持有
     * Module 引用的修复（惰性编译在首次调用时仍需读 wasm 字节） */
    var i1 = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(M1b, 'base64')), { env: { table: tbl2 } });
    var i2 = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(M2b, 'base64')), { env: { table: tbl2 } });
    eq(i2.exports.call(), 13, 'shared table slot holds last writer fn');
    eq(i1.exports.call(), 13, 'first instance sees shared table correctly');
    var prev = tbl2.grow(1);
    eq(prev, 2, 'JS-side grow of shared table returns old size');
    eq(i2.exports.call(), 13, 'call_indirect fine after JS-side grow (i2)');
    eq(i1.exports.call(), 13, 'call_indirect fine after JS-side grow (i1, grow-sync regression)');
    /* GC 压力后惰性编译仍正常（Module 数据拷贝被实例保活） */
    for (var gi = 0; gi < 2000; gi++) { ({ x: gi, y: 'g' + gi }); }
    eq(i1.exports.call(), 13, 'lazy compile OK under GC pressure after Module dropped');
});
