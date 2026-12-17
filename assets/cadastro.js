/* Cadastros do site (lista de espera, newsletter, marcas) enviados ao painel proprio + eventos do Google Analytics.
   Sem Google Forms. Nao envia dados pessoais ao Analytics: so o nome do evento e parametros genericos. */
(function () {
  var API = (window.SOUL_API || '').replace(/\/$/, '');
  var EDICAO = 'clube-delas-2027-02';
  var w = innerWidth;
  var disp = w < 700 ? 'celular' : w < 1100 ? 'tablet' : 'desktop';
  var PATRO = location.pathname.indexOf('/patrocinio') > -1;
  function parte() { return PATRO ? 'comercial' : 'participante'; }
  function ga(nome, p) {
    if (window.__semmedir || !window.gtag || !window.__consent) return;
    p = p || {}; p.edition_id = EDICAO; p.dispositivo = disp;
    try { gtag('event', nome, p); } catch (e) {}
  }
  window.soulGa = function (n, p) { ga(n, p); };
  function ev(t, r) { try { if (window.soulEv) window.soulEv(t, r); } catch (e) {} }
  function utm() {
    var o = { s: '', m: '', c: '', t: '' };
    try {
      var q = new URLSearchParams(location.search);
      var n = { s: q.get('utm_source') || '', m: q.get('utm_medium') || '', c: q.get('utm_campaign') || '', t: q.get('utm_content') || '' };
      if (n.s || n.m || n.c) { sessionStorage.setItem('soul_utm', JSON.stringify(n)); o = n; }
      else { var x = sessionStorage.getItem('soul_utm'); if (x) o = JSON.parse(x); }
    } catch (e) {}
    return o;
  }
  function ref() {
    var r = '';
    try { var u = new URL(document.referrer); if (u.host && u.host !== location.host) r = u.host.replace(/^www\./, ''); } catch (e) {}
    return r;
  }
  var iniciou = {};
  window.soulCadastroInicio = function (tipo) {
    if (iniciou[tipo]) return; iniciou[tipo] = 1;
    if (tipo === 'espera') { ga('waitlist_start', { origem: 'formulario' }); ev('form', 'lista_inicio'); }
  };
  window.soulCadastro = function (tipo, campos, extra) {
    var corpo = { tipo: tipo, nome: campos.nome || '', email: campos.email || '', whats: campos.whats || '', site: campos.site || '', extra: extra || null, utm: utm(), ref: ref(), d: disp, c: location.pathname.replace(/index[.]html$/, '') };
    function falha(msg, campo) {
      ga('form_error', { campo: campo || 'envio', tipo: tipo });
      ev('form', tipo === 'espera' ? 'lista_erro' : tipo + '_erro');
      return { ok: false, erro: msg || 'Não foi possível enviar agora. Tente de novo em instantes.', campo: campo || '' };
    }
    return fetch(API + '/api/cadastro', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(corpo), keepalive: true })
      .then(function (r) { return r.json().then(function (j) { return { r: r, j: j }; }); })
      .then(function (x) {
        if (x.r.ok && x.j.ok) {
          if (tipo === 'espera') { ga('waitlist_submit', { origem: 'formulario' }); ga('generate_lead', { context: 'participante' }); ev('form', 'lista_envio'); }
          else if (tipo === 'newsletter') { ga('generate_lead', { context: 'newsletter' }); ev('form', 'news_envio'); }
          else if (tipo === 'marca') { ga('generate_lead', { context: 'marca', cota: (extra && extra.cota) || '' }); ev('form', 'proposta_envio'); }
          return x.j.precos ? { ok: true, precos: x.j.precos, pdf: x.j.pdf || '' } : { ok: true };
        }
        return falha(x.j && x.j.erro, x.j && x.j.campo);
      })
      .catch(function () { return falha(); });
  };
  // cliques que viram eventos do Analytics
  function posicao(a) {
    var s = a.closest && a.closest('section,header,footer,nav');
    if (!s) return 'outro';
    if (s.tagName === 'HEADER' || s.tagName === 'NAV') return 'topo';
    if (s.tagName === 'FOOTER') return 'rodape';
    return s.id || 'meio';
  }
  document.addEventListener('click', function (e) {
    var t = e.target; if (!t || !t.closest) return;
    var cota = t.closest('[data-cota]');
    if (cota) { ga('sponsor_proposal_click', { cota: cota.getAttribute('data-cota') || '' }); return; }
    var a = t.closest('a'); if (!a) return;
    var h = (a.getAttribute('href') || '').toLowerCase();
    if (!PATRO && h.indexOf('patrocinio') > -1) { ga('sponsor_page_click', { posicao: posicao(a) }); return; }
    if (h.indexOf('wa.me') > -1 || h.indexOf('whatsapp') > -1) ga('whatsapp_click', { context: parte(), posicao: posicao(a) });
    else if (h.indexOf('sympla.com') > -1) ga('ticket_click', { posicao: posicao(a) });
  }, true);
})();
