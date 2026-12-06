// Fetch 标准一致性探针 —— 同时可在 Node(标准 undici) 与 QuickJS(webapi.js) 运行
// 每项返回规范值或 THROW:<ErrorName>；最后输出 JSON 供两环境对比。
function __probe() {
  var R = {};
  function t(name, fn) {
    try { R[name] = fn(); }
    catch (e) { R[name] = 'THROW:' + ((e && e.name) || 'Error'); }
  }
  function s(v) { return JSON.stringify(v); }

  // ============ Headers ============
  t('H_typeof', function(){ return typeof Headers; });
  t('H_basic', function(){
    var h = new Headers({'Content-Type':'application/json', 'X-A':'1'});
    return [h.get('content-type'), h.get('CONTENT-TYPE'), h.has('X-A'), h.has('x-a')];
  });
  t('H_append_merge', function(){
    var h = new Headers(); h.append('X-A','1'); h.append('x-a','2');
    return h.get('X-A');
  });
  t('H_set_overwrite', function(){
    var h = new Headers(); h.append('X-A','1'); h.set('X-A','9'); return h.get('x-a');
  });
  t('H_delete', function(){
    var h = new Headers({'X-A':'1'}); h.delete('x-a'); return h.has('X-A');
  });
  t('H_array_init', function(){
    var h = new Headers([['A','1'],['B','2']]); return [h.get('a'), h.get('b')];
  });
  t('H_headers_init', function(){
    var h = new Headers(new Headers({'A':'1'})); return h.get('a');
  });
  t('H_forEach_order', function(){
    var h = new Headers(); h.append('Z','1'); h.append('A','2'); h.append('M','3');
    var out=[]; h.forEach(function(v,k){ out.push(k+'='+v); }); return out;
  });
  t('H_iter_keys_type', function(){
    var it = new Headers({'A':'1'}).keys();
    return (typeof it === 'object' && typeof it.next === 'function') ? 'ITERATOR' : (Array.isArray(it) ? 'ARRAY' : typeof it);
  });
  t('H_iter_forof', function(){
    var h = new Headers({'A':'1','B':'2'}); var out=[];
    try { var it=h[Symbol.iterator](); var x; while(!(x=it.next()).done) out.push(x.value); return out; }
    catch(e){ return 'THROW:'+(e&&e.name); }
  });
  t('H_symbol_iterator', function(){ return typeof new Headers()[Symbol.iterator]; });
  t('H_invalid_name', function(){
    return (function(){ new Headers().append('bad name','x'); })() , 'NO_THROW';
  });
  t('H_invalid_name_throw', function(){
    var h=new Headers(); try { h.append('bad name','x'); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('H_invalid_value_throw', function(){
    var h=new Headers(); try { h.append('X-A','a\nb'); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('H_getSetCookie', function(){
    var h=new Headers(); h.append('set-cookie','a=1'); h.append('set-cookie','b=2');
    return typeof h.getSetCookie === 'function' ? h.getSetCookie() : 'NO_METHOD';
  });
  t('H_get_null', function(){ return new Headers().get('nope'); });

  // ============ Response ============
  t('R_typeof', function(){ return typeof Response; });
  t('R_basic', function(){
    var r=new Response('hi',{status:201,statusText:'Created',headers:{'X-A':'1'}});
    return [r.status,r.statusText,r.ok,r.url,r.type,r.redirected,r.bodyUsed,r.headers.get('x-a')];
  });
  t('R_ok', function(){
    return [new Response('',{status:199}).ok,new Response('',{status:200}).ok,new Response('',{status:299}).ok,new Response('',{status:300}).ok];
  });
  t('R_default_status', function(){ return new Response('x').status; });
  t('R_status_range', function(){
    try { new Response('',{status:100}); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('R_statusText_invalid', function(){
    try { new Response('',{statusText:'a\nb'}); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('R_null_body_204', function(){
    try { new Response('x',{status:204}); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('R_static_json', function(){
    var r=Response.json({a:1}); return [r.status,r.headers.get('content-type')];
  });
  t('R_static_text', function(){
    var r=Response.text('x'); return [r.status,r.headers.get('content-type')];
  });
  t('R_static_error', function(){
    var r=Response.error(); return [r.status,r.type,r.ok];
  });
  t('R_static_redirect', function(){
    var r=Response.redirect('http://x/',302); return [r.status,r.headers.get('location')];
  });
  t('R_redirect_invalid', function(){
    try { Response.redirect('http://x/',999); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });

  // ============ Request ============
  t('Q_typeof', function(){ return typeof Request; });
  t('Q_basic', function(){
    var q=new Request('http://x/',{method:'post',headers:{'X-A':'1'}});
    return [q.url,q.method,q.headers.get('x-a'),q.mode,q.credentials,q.cache,q.redirect,q.referrer,q.integrity,q.keepalive];
  });
  t('Q_method_normalize', function(){
    return [new Request('http://x/',{method:'get'}).method,new Request('http://x/',{method:'del'}).method,new Request('http://x/',{method:'patch'}).method];
  });
  t('Q_invalid_method', function(){
    try { new Request('http://x/',{method:'bad method'}); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('Q_get_body_throw', function(){
    try { new Request('http://x/',{method:'GET',body:'x'}); return 'NO_THROW'; } catch(e){ return 'THROW:'+e.name; }
  });
  t('Q_bodyUsed', function(){ return new Request('http://x/').bodyUsed; });
  t('Q_clone', function(){ var q=new Request('http://x/',{method:'POST',body:'x'}); return [q.clone().method,q.clone().bodyUsed]; });

  // ============ AbortController / AbortSignal ============
  t('A_typeof', function(){ return [typeof AbortController,typeof AbortSignal]; });
  t('A_abort', function(){
    var c=new AbortController(); var s=c.signal;
    var before=s.aborted; c.abort(); return [before,s.aborted,s.reason && s.reason.name];
  });
  t('A_abort_reason', function(){
    var c=new AbortController(); c.abort('why'); return c.signal.reason;
  });
  t('A_abort_twice', function(){
    var c=new AbortController(), first; c.abort('first'); first=c.signal.reason; c.abort('second');
    return [first,c.signal.reason];
  });
  t('A_throwIfAborted', function(){
    var c=new AbortController(); c.abort(new Error('stop'));
    try { c.signal.throwIfAborted(); return 'NO_THROW'; } catch(e){ return e.message; }
  });
  t('A_static_abort', function(){
    var s=AbortSignal.abort(); return [s.aborted,s.reason && s.reason.name];
  });
  t('A_static_abort_reason', function(){ return AbortSignal.abort('x').reason; });
  t('A_static_timeout', function(){
    var s=AbortSignal.timeout(1000); return [s.aborted, typeof s.reason];
  });
  t('A_signal_onabort', function(){
    var c=new AbortController(); var fired=false;
    c.signal.onabort=function(){fired=true;}; c.abort(); return fired;
  });
  t('A_event_props', function(){
    var c=new AbortController(); var got;
    c.signal.addEventListener('abort',function(e){got=[e.type,e.target===c.signal];}); c.abort(); return got;
  });
  t('A_listener_once', function(){
    var c=new AbortController(); var n=0;
    c.signal.addEventListener('abort',function(){n++;},{once:true}); c.abort(); c.abort(); return n;
  });

  // ============ DOMException ============
  t('D_typeof', function(){ return typeof DOMException; });
  t('D_basic', function(){ var e=new DOMException('msg','AbortError'); return [e.name,e.message,e instanceof Error]; });

  // ============ fetch 参数校验（不依赖网络）============
  t('F_typeof', function(){ return typeof fetch; });
  t('F_forbidden_method', function(){
    return 'ASYNC_SEPARATELY';
  });

  return R;
}

