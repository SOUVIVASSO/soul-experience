/* Gravacao de sessoes propria (estilo Clarity): grava uma parte das visitas, com campos de texto mascarados.
   Roda para quem aceitou os cookies, respeita "semmedir"/Do Not Track e para depois de 5 minutos. */
(function () {
  function iniciarGravacao() {
  var API = window.SOUL_API;
  if (!API) return;
  try {
    if (localStorage.getItem('soul_semmedir')) return;
    if (location.search.indexOf('semmedir') > -1) return;
  } catch (e) {}
  if (navigator.doNotTrack === '1') return;
  if (!('CompressionStream' in window) || !window.fetch) return;
  var cx = navigator.connection;
  if (cx && (cx.saveData || /2g/.test(cx.effectiveType || ''))) return;

  var PCT = 1, MAX_MS = 300000;
  var sorteio;
  try {
    sorteio = sessionStorage.getItem('soul_rec');
    if (sorteio === null) { sorteio = Math.random() < PCT ? '1' : '0'; sessionStorage.setItem('soul_rec', sorteio); }
  } catch (e) { sorteio = Math.random() < PCT ? '1' : '0'; }
  if (location.search.indexOf('gravar') > -1) sorteio = '1'; // para testes
  if (sorteio !== '1') return;

  var sid = '';
  try { sid = sessionStorage.getItem('soul_sid') || ''; } catch (e) {}
  var gid = Math.random().toString(36).slice(2) + Date.now().toString(36);
  var w = innerWidth;
  var disp = w < 700 ? 'celular' : w < 1100 ? 'tablet' : 'desktop';
  var ref = '';
  try { var u = new URL(document.referrer); if (u.host && u.host !== location.host) ref = u.host.replace(/^www\./, ''); } catch (e) {}
  try { var us = new URLSearchParams(location.search).get('utm_source'); if (us) ref = us; } catch (e) {}
  var caminho = location.pathname.replace(/\/index\.html$/, '/');
  var inicio = Date.now(), seq = 0, buf = [], parou = false, enviando = Promise.resolve();
  var cliques = [], rage = 0, mortos = 0, maxScroll = 0;

  function carrega(src, cb) {
    var s = document.createElement('script');
    s.src = src; s.async = true; s.onload = cb; document.head.appendChild(s);
  }
  var base = (document.currentScript && document.currentScript.src) ? document.currentScript.src.replace(/gravar\.js.*$/, '') : 'assets/';

  // sinais de dificuldade (estilo Clarity): cliques de raiva e cliques que nao fazem nada
  document.addEventListener('click', function (e) {
    var t = Date.now(), x = e.clientX, y = e.clientY;
    cliques = cliques.filter(function (c) { return t - c.t < 800; });
    cliques.push({ t: t, x: x, y: y });
    var perto = cliques.filter(function (c) { return Math.abs(c.x - x) < 40 && Math.abs(c.y - y) < 40; });
    if (perto.length === 3) rage++;
    var el = e.target;
    var util = el.closest && el.closest('a,button,input,select,textarea,label,summary,[role=button],[onclick],[tabindex],.faq-q,video,audio');
    if (!util && el.tagName !== 'HTML' && el.tagName !== 'BODY') mortos++;
  }, true);
  addEventListener('scroll', function () {
    var h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) { var p = Math.round(((scrollY || pageYOffset) / h) * 100); if (p > maxScroll) maxScroll = Math.min(p, 100); }
  }, { passive: true });

  function gz(txt) {
    var cs = new CompressionStream('gzip');
    var wr = cs.writable.getWriter(); wr.write(new TextEncoder().encode(txt)); wr.close();
    return new Response(cs.readable).blob();
  }
  function envia(fim) {
    if (!buf.length) return enviando;
    var lote = buf; buf = [];
    var n = seq++;
    var q = '?g=' + gid + '&s=' + encodeURIComponent(sid) + '&q=' + n + '&d=' + disp + '&c=' + encodeURIComponent(caminho) + '&r=' + encodeURIComponent(ref) +
      '&du=' + (Date.now() - inicio) + '&rc=' + rage + '&dc=' + mortos + '&sc=' + maxScroll + '&w=' + w + '&h=' + innerHeight;
    enviando = enviando.then(function () {
      return gz(JSON.stringify(lote)).then(function (b) {
        if (b.size > 900000) return;
        return fetch(API.replace(/\/$/, '') + '/api/g' + q, { method: 'POST', body: new Blob([b], { type: 'text/plain' }), keepalive: b.size < 60000 }).catch(function () {});
      });
    }).catch(function () {});
    return enviando;
  }
  function para() { if (parou) return; parou = true; if (stop) stop(); envia(true); }

  var stop = null;
  function inicia() {
    var rec = window.rrwebRecord; if (rec && rec.record) rec = rec.record; else if (rec && rec.default) rec = rec.default;
    if (typeof rec !== 'function') return;
    stop = rec({
      emit: function (ev) { if (!parou) buf.push(ev); },
      maskAllInputs: true,
      maskTextSelector: '.rr-mask',
      blockClass: 'rr-block',
      sampling: { mousemove: 80, scroll: 120, input: 'last' },
      slimDOMOptions: { script: true, comment: true, headFavicon: true, headMetaSocial: true, headMetaRobots: true, headMetaHttpEquiv: true, headMetaVerification: true },
      inlineStylesheet: true
    });
    setInterval(function () {
      if (Date.now() - inicio > MAX_MS) { para(); return; }
      if (!document.hidden) envia();
    }, 6000);
    document.addEventListener('visibilitychange', function () { if (document.hidden) envia(true); });
    addEventListener('pagehide', function () { envia(true); });
  }
  function arranca() { carrega(base + 'rr/record.min.js?v=1', inicia); }
  if (document.readyState === 'complete') setTimeout(arranca, 4000);
  else addEventListener('load', function () { setTimeout(arranca, 4000); });
  }
  // so grava depois do "Concordo" do aviso de cookies
  if (window.__onConsent) window.__onConsent(iniciarGravacao);
})();
