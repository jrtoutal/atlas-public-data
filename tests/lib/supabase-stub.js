/* 測試用的假 Supabase：頁面載入 supabase-js 時，改拿到這一份。
 * 只在測試的瀏覽器裡執行，不會出現在正式站。
 *
 * 做法儘量照真的來（篩選、排序、分頁、single 的錯誤），
 * 這樣頁面在這裡會過、在正式站也會過。
 *
 * 測試端可以讀的東西：
 *   __DB      目前的假資料（每張表一個陣列）
 *   __LOG     所有寫入／函式／檔案動作：[表, 動作, 內容, 篩選條件]
 *   __READS   讀過哪些表
 *   __UNKNOWN 頁面用了、但這裡還沒做的方法（測試會要求這個是空的）
 */
(function () {
  'use strict';
  var SEED = window.__SEED || {};
  var OPT = window.__STUB || {};
  var clone = function (v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); };
  var isNull = function (v) { return v === null || v === undefined; };
  var same = function (a, b) { return isNull(a) || isNull(b) ? isNull(a) && isNull(b) : String(a) === String(b); };

  var DB = {};
  Object.keys(SEED).forEach(function (k) { DB[k] = clone(SEED[k]); });
  var LOG = [], READS = [], UNKNOWN = [], FILES = {};
  window.__DB = DB; window.__LOG = LOG; window.__READS = READS; window.__UNKNOWN = UNKNOWN; window.__FILES = FILES;

  var USER = { id: '00000000-0000-4000-8000-000000000001', email: 'tester@example.test' };
  var nextId = 9000;

  /* ---------- 登入 ---------- */
  var SKEY = '__stub_session';
  var saved = null; try { saved = sessionStorage.getItem(SKEY); } catch (_) {}
  var session = (saved === null ? OPT.session !== false : saved === '1') ? { user: USER, access_token: 'stub' } : null;
  var subs = [];
  var remember = function () { try { sessionStorage.setItem(SKEY, session ? '1' : '0'); } catch (_) {} };
  var auth = {
    getSession: function () { return Promise.resolve({ data: { session: session }, error: null }); },
    getUser: function () { return Promise.resolve({ data: { user: session ? session.user : null }, error: null }); },
    onAuthStateChange: function (cb) { subs.push(cb); setTimeout(function () { cb('INITIAL_SESSION', session); }, 0); return { data: { subscription: { unsubscribe: function () {} } } }; },
    signInWithPassword: function (c) {
      LOG.push(['auth', 'signIn', { email: c && c.email }, null]);
      if (OPT.loginFail) return Promise.resolve({ data: { session: null, user: null }, error: { message: 'Invalid login credentials' } });
      session = { user: USER, access_token: 'stub' }; remember();
      subs.forEach(function (cb) { cb('SIGNED_IN', session); });
      return Promise.resolve({ data: { session: session, user: USER }, error: null });
    },
    signOut: function () {
      LOG.push(['auth', 'signOut', null, null]);
      session = null; remember();
      subs.forEach(function (cb) { cb('SIGNED_OUT', null); });
      return Promise.resolve({ error: null });
    }
  };

  /* ---------- 查詢 ---------- */
  function cmp(a, b) {
    if (isNull(a) || isNull(b)) return isNull(a) ? (isNull(b) ? 0 : 1) : -1;   // 空值排最後（Postgres 的升冪預設）
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    var na = Number(a), nb = Number(b);
    if (a !== '' && b !== '' && !isNaN(na) && !isNaN(nb) && typeof a !== 'boolean') return na - nb;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  }
  function likeRe(pat, flags) { return new RegExp('^' + String(pat).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/[%*]/g, '.*').replace(/_/g, '.') + '$', flags); }
  function failFor(table, op) { var f = OPT.fail || {}; var m = f[table + ':' + op] || f[table]; return m ? { message: m } : null; }

  function builder(table) {
    var st = { op: 'select', payload: null, filters: [], eqs: {}, order: [], limit: null, range: null, single: false, maybe: false, head: false, count: false, returning: false, conflict: null };
    var api = {
      select: function (cols, o) { if (st.op === 'select') { if (o && o.head) st.head = true; if (o && o.count) st.count = true; } else st.returning = true; return P; },
      insert: function (rows) { st.op = 'insert'; st.payload = rows; return P; },
      update: function (patch) { st.op = 'update'; st.payload = patch; return P; },
      upsert: function (rows, o) { st.op = 'upsert'; st.payload = rows; st.conflict = o && o.onConflict; return P; },
      delete: function () { st.op = 'delete'; return P; },
      eq: function (k, v) { st.eqs[k] = v; st.filters.push(function (r) { return same(r[k], v) && !isNull(v); }); return P; },
      neq: function (k, v) { st.filters.push(function (r) { return !isNull(r[k]) && !same(r[k], v); }); return P; },
      gt: function (k, v) { st.filters.push(function (r) { return !isNull(r[k]) && cmp(r[k], v) > 0; }); return P; },
      gte: function (k, v) { st.filters.push(function (r) { return !isNull(r[k]) && cmp(r[k], v) >= 0; }); return P; },
      lt: function (k, v) { st.filters.push(function (r) { return !isNull(r[k]) && cmp(r[k], v) < 0; }); return P; },
      lte: function (k, v) { st.filters.push(function (r) { return !isNull(r[k]) && cmp(r[k], v) <= 0; }); return P; },
      in: function (k, arr) { var s = (arr || []).map(String); st.filters.push(function (r) { return !isNull(r[k]) && s.indexOf(String(r[k])) >= 0; }); return P; },
      is: function (k, v) { st.filters.push(function (r) { return v === null ? isNull(r[k]) : r[k] === v; }); return P; },
      not: function (k, op, v) {
        st.filters.push(function (r) {
          if (op === 'is') return v === null ? !isNull(r[k]) : r[k] !== v;
          if (op === 'eq') return !isNull(r[k]) && !same(r[k], v);
          if (op === 'in') { var s = (Array.isArray(v) ? v : String(v).replace(/^\(|\)$/g, '').split(',')).map(String); return !isNull(r[k]) && s.indexOf(String(r[k])) < 0; }
          return true;
        });
        return P;
      },
      like: function (k, pat) { var re = likeRe(pat, ''); st.filters.push(function (r) { return !isNull(r[k]) && re.test(String(r[k])); }); return P; },
      ilike: function (k, pat) { var re = likeRe(pat, 'i'); st.filters.push(function (r) { return !isNull(r[k]) && re.test(String(r[k])); }); return P; },
      contains: function (k, v) { st.filters.push(function (r) { return Array.isArray(r[k]) && (Array.isArray(v) ? v : [v]).every(function (x) { return r[k].indexOf(x) >= 0; }); }); return P; },
      or: function () { return P; },                      // 複合條件：假資料不篩，全部回傳
      order: function (k, o) { st.order.push([k, !(o && o.ascending === false), o && o.nullsFirst]); return P; },
      limit: function (n) { st.limit = n; return P; },
      range: function (a, b) { st.range = [a, b]; return P; },
      single: function () { st.single = true; return P; },
      maybeSingle: function () { st.maybe = true; return P; },
      abortSignal: function () { return P; },
      throwOnError: function () { return P; },
      then: function (res, rej) { return run().then(res, rej); },
      catch: function (rej) { return run().catch(rej); },
      finally: function (fn) { return run().finally(fn); }
    };
    var P = new Proxy(api, {
      get: function (t, k) {
        if (k in t || typeof k === 'symbol') return t[k];
        UNKNOWN.push(table + '.' + String(k));
        return function () { return P; };
      }
    });

    function match(r) { for (var i = 0; i < st.filters.length; i++) if (!st.filters[i](r)) return false; return true; }
    function finish(out, total) {
      if (st.single) return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
      if (st.maybe) return out.length > 1 ? { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple rows returned' } } : { data: out[0] || null, error: null };
      return { data: out, error: null, count: st.count ? total : null };
    }
    function withDefaults(r) { var d = (OPT.defaults || {})[table] || {}; var n = Object.assign({}, clone(d), clone(r)); if (isNull(n.id)) n.id = ++nextId; if (isNull(n.created_at)) n.created_at = new Date().toISOString(); return n; }
    function exec() {
      var rows = DB[table] = DB[table] || [];
      var bad = failFor(table, st.op); if (bad) return { data: null, error: bad };
      if (st.op === 'select') {
        READS.push(table);
        var out = rows.filter(match);
        st.order.slice().reverse().forEach(function (o) {
          out = out.map(function (r, i) { return [r, i]; }).sort(function (x, y) {
            var a = x[0][o[0]], b = y[0][o[0]], c;
            if (isNull(a) || isNull(b)) { var nf = o[2] === undefined ? !o[1] : o[2]; c = isNull(a) && isNull(b) ? 0 : (isNull(a) ? (nf ? -1 : 1) : (nf ? 1 : -1)); }
            else c = o[1] ? cmp(a, b) : cmp(b, a);
            return c || x[1] - y[1];
          }).map(function (x) { return x[0]; });
        });
        var total = out.length;
        if (st.range) out = out.slice(st.range[0], st.range[1] + 1);
        if (st.limit !== null) out = out.slice(0, st.limit);
        if (st.head) return { data: null, error: null, count: total };
        return finish(clone(out), total);
      }
      var done = [];
      if (st.op === 'insert') {
        (Array.isArray(st.payload) ? st.payload : [st.payload]).forEach(function (r) { var n = withDefaults(r); rows.push(n); done.push(n); });
      } else if (st.op === 'update') {
        rows.filter(match).forEach(function (r) { Object.assign(r, clone(st.payload)); done.push(r); });
      } else if (st.op === 'delete') {
        var keep = []; rows.forEach(function (r) { (match(r) ? done : keep).push(r); }); DB[table] = keep;
      } else if (st.op === 'upsert') {
        var keys = st.conflict ? String(st.conflict).split(',').map(function (s) { return s.trim(); }) : ['id'];
        (Array.isArray(st.payload) ? st.payload : [st.payload]).forEach(function (r) {
          var hit = keys.every(function (k) { return !isNull(r[k]); }) ? rows.find(function (x) { return keys.every(function (k) { return same(x[k], r[k]); }); }) : null;
          if (hit) { Object.assign(hit, clone(r)); done.push(hit); } else { var n = withDefaults(r); rows.push(n); done.push(n); }
        });
      }
      LOG.push([table, st.op, clone(st.payload), clone(st.eqs)]);
      if (!st.returning) return { data: null, error: null };      // 沒接 .select() 就不回資料，跟真的一樣
      return finish(clone(done), done.length);
    }
    var ran = null;
    function run() { if (!ran) ran = new Promise(function (ok) { setTimeout(function () { ok(exec()); }, OPT.delay || 0); }); return ran; }
    return P;
  }

  /* ---------- 資料庫函式 ---------- */
  function rpc(name, args) {
    LOG.push(['rpc', name, clone(args), null]);
    var bad = failFor('rpc', name); if (bad) return Promise.resolve({ data: null, error: bad });
    if (name === 'soft_delete' || name === 'soft_restore') {
      var ids = ((args && args.ids) || []).map(String), at = name === 'soft_delete' ? new Date().toISOString() : null;
      (DB[args && args.tbl] || []).forEach(function (r) { if (ids.indexOf(String(r.id)) >= 0) r.deleted_at = at; });
    }
    return Promise.resolve({ data: null, error: null });
  }

  /* ---------- 檔案 ---------- */
  function fakeImage() { var c = document.createElement('canvas'); c.width = 300; c.height = 160; var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 300, 160); x.fillStyle = '#c00'; x.fillRect(0, 0, 60, 40); return c.toDataURL('image/jpeg'); }
  function urlFor(bucket, path) { var b = FILES[bucket + '/' + path]; return b ? URL.createObjectURL(b) : fakeImage(); }
  function bucketApi(bucket) {
    return {
      upload: function (path, body) { LOG.push(['storage:' + bucket, 'upload', { path: path, size: body && body.size }, null]); var bad = failFor('storage', 'upload'); if (bad) return Promise.resolve({ data: null, error: bad }); FILES[bucket + '/' + path] = body; return Promise.resolve({ data: { path: path }, error: null }); },
      download: function (path) { var b = FILES[bucket + '/' + path]; if (b) return Promise.resolve({ data: b, error: null }); return fetch(fakeImage()).then(function (r) { return r.blob(); }).then(function (blob) { return { data: blob, error: null }; }); },
      remove: function (paths) { LOG.push(['storage:' + bucket, 'remove', { paths: clone(paths) }, null]); (paths || []).forEach(function (p) { delete FILES[bucket + '/' + p]; }); return Promise.resolve({ data: [], error: null }); },
      createSignedUrl: function (path) { return Promise.resolve({ data: { signedUrl: urlFor(bucket, path) }, error: null }); },
      createSignedUrls: function (paths) { return Promise.resolve({ data: (paths || []).map(function (p) { return { path: p, signedUrl: urlFor(bucket, p), error: null }; }), error: null }); },
      list: function () { return Promise.resolve({ data: [], error: null }); },
      getPublicUrl: function (path) { return { data: { publicUrl: 'https://stub.invalid/' + bucket + '/' + path } }; }
    };
  }

  window.supabase = {
    createClient: function () {
      return { auth: auth, from: builder, rpc: rpc, storage: { from: bucketApi } };
    }
  };
})();
