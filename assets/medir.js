/* Medicao de acessos propria (sem cookies, sem dados pessoais): visitas, secoes vistas, cliques e tempo no site. */
(function () {
  var API = window.SOUL_API;
  window.soulEv = function () {};
  if (!API) return;
  try {
    if (location.search.indexOf('semmedir') > -1) localStorage.setItem('soul_semmedir', '1');
    if (location.search.indexOf('commedir') > -1) localStorage.removeItem('soul_semmedir');
    if (localStorage.getItem('soul_semmedir')) return;
  } catch (e) {}
  if (navigator.doNotTrack === '1') return;

  var sid;
  try { sid = sessionStorage.getItem('soul_sid'); if (!sid) { sid = Math.random().toString(36).slice(2) + Date.now().toString(36); sessionStorage.setItem('soul_sid', sid); } }
  catch (e) { sid = Math.random().toString(36).slice(2); }
  var w = innerWidth;
  var disp = w < 700 ? 'celular' : w < 1100 ? 'tablet' : 'desktop';
  var ref = '';
  try { var u = new URL(document.referrer); if (u.host && u.host !== location.host) ref = u.host.replace(/^www\./, ''); } catch (e) {}
  try { var us = new URLSearchParams(location.search).get('utm_source'); if (us) ref = us; } catch (e) {}
  var caminho = location.pathname.replace(/\/index\.html$/, '/');

  var fila = [];
  function envia(fim) {
    if (!fila.length) return;
    var corpo = JSON.stringify({ sid: sid, d: disp, ref: ref, e: fila.splice(0, 20) });
    var url = API.replace(/\/$/, '') + '/api/e';
    try {
      if (fim && navigator.sendBeacon) { navigator.sendBeacon(url, new Blob([corpo], { type: 'text/plain' })); return; }
      fetch(url, { method: 'POST', body: corpo, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
    } catch (e) {}
  }
  function ev(t, r, d) { fila.push({ t: t, r: r || '', c: caminho, d: d || 0 }); }
  window.soulEv = function (t, r) { ev(t, r); envia(); };

  ev('pv');
  setTimeout(function () { envia(); }, 1500);

  // secoes vistas
  var NOMES = { heroSection: 'inicio', 'clube-delas': 'clube delas', idealizadoras: 'idealizadoras', programacao: 'programacao', local: 'local', maquete: 'maquete 3d', edicoes: 'edicoes', 'circuito-galeria': 'fotos 2a edicao', 'perola-galeria': 'fotos 1a edicao', midia: 'na midia', marcas: 'marcas', depoimentos: 'depoimentos', faq: 'duvidas', evento: 'evento', ingressos: 'ingressos', euvou: 'eu vou', contato: 'contato' };
  if ('IntersectionObserver' in window) {
    var vistas = {};
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (x) {
        if (x.isIntersecting && !vistas[x.target.id]) { vistas[x.target.id] = 1; ev('secao', NOMES[x.target.id] || x.target.id); }
      });
    }, { threshold: 0.35 });
    Object.keys(NOMES).forEach(function (id) { var el = document.getElementById(id); if (el) io.observe(el); });
  }

  // cliques que importam
  function rotulo(a) {
    var h = (a.getAttribute('href') || '').toLowerCase();
    var t = (a.textContent || '').toLowerCase();
    if (h.indexOf('sympla.com') > -1) return 'ingresso sympla';
    if (h.indexOf('wa.me') > -1 || h.indexOf('whatsapp') > -1) return location.pathname.indexOf('/patrocinio') > -1 ? 'whatsapp comercial' : 'whatsapp';
    if (h.indexOf('instagram.com') > -1) return 'instagram';
    if (h.indexOf('mailto:') === 0) return 'email';
    if (h.indexOf('maps') > -1) return 'como chegar';
    if (h.indexOf('allwell') > -1) return 'site allwell';
    if (h.indexOf('spotify') > -1) return 'spotify';
    if (h.indexOf('fotto') > -1) return 'fotos fotto';
    if (h === '#ingressos' || t.indexOf('lista de espera') > -1) return 'lista de espera';
    return '';
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (!a) return;
    var r = rotulo(a);
    if (r) { ev('clique', r); envia(); }
  }, true);

  // tempo no site (so conta com a aba visivel)
  var visivelDesde = document.hidden ? 0 : Date.now(), total = 0, enviado = false;
  function soma() { if (visivelDesde) { total += Date.now() - visivelDesde; visivelDesde = 0; } }
  function fecha() { soma(); if (total > 1000 && !enviado) { ev('tempo', '', total); enviado = true; } envia(true); }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { fecha(); } else { visivelDesde = Date.now(); enviado = false; total = 0; }
  });
  addEventListener('pagehide', fecha);
})();
