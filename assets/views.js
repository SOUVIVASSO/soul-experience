/* Visoes dentro do site (2a edicao e equipe): ficam na mesma pagina, com a barra do topo, os botoes flutuantes e o rodape.
   A pagina inicial some enquanto a visao esta aberta; o botao voltar do navegador (ou "Voltar ao inicio") traz tudo de volta. */
(function () {
  var VIEWS = {
    ed2: { el: document.getElementById('ed2Modal'), hash: '#2a-edicao', evento: 'edicao_aberta' },
    eq: { el: document.getElementById('equipeModal'), hash: '#equipe', evento: 'equipe_aberta' }
  };
  var atual = null, salvo = 0, origemFoco = null;
  var body = document.body;

  function rolar(y) { window.scrollTo({ top: y, behavior: 'instant' }); }
  function fecharMenu() {
    var m = document.getElementById('mobileMenu'), b = document.getElementById('burgerBtn');
    if (m) m.classList.remove('open');
    if (b) b.setAttribute('aria-expanded', 'false');
  }

  function abrir(chave, origem) {
    var v = VIEWS[chave];
    if (!v || !v.el) return;
    if (atual === chave) { rolar(0); return; }
    if (atual) { VIEWS[atual].el.hidden = true; } else { salvo = window.scrollY; }
    atual = chave;
    origemFoco = origem || null;
    v.el.hidden = false;
    body.classList.add('view-aberta');
    rolar(0);
    try { if (window.gtag) gtag('event', v.evento); } catch (e) {}
    try { history.pushState({ view: chave }, '', v.hash); } catch (e) {}
  }

  function fechar(opc) {
    if (!atual) return;
    opc = opc || {};
    VIEWS[atual].el.hidden = true;
    atual = null;
    body.classList.remove('view-aberta');
    if (!opc.dePopstate) { try { if (history.state && history.state.view) history.back(); } catch (e) {} }
    var destino = opc.destino;
    if (destino) {
      setTimeout(function () {
        if (destino === '#top') { rolar(0); return; }
        var alvo = document.querySelector(destino);
        if (alvo) alvo.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    } else {
      rolar(salvo);
      if (origemFoco && origemFoco.focus) { try { origemFoco.focus({ preventScroll: true }); } catch (e) {} }
    }
  }

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t.closest) return;
    var gatilho = t.closest('[data-abrir-view],[data-abrir-equipe]');
    if (gatilho) {
      e.preventDefault(); e.stopPropagation();
      fecharMenu();
      abrir(gatilho.getAttribute('data-abrir-view') || 'eq', gatilho);
      return;
    }
    if (!atual) return;
    if (t.closest('[data-fechar-view]')) { e.preventDefault(); fechar(); return; }
    var ir = t.closest('[data-ir]');
    if (ir) { e.preventDefault(); fechar({ destino: ir.getAttribute('data-ir') }); return; }
    var a = t.closest('a[href^="#"]');
    if (a) {
      var h = a.getAttribute('href');
      if (h === '#top' || h.length > 1) { e.preventDefault(); e.stopPropagation(); fecharMenu(); fechar({ destino: h }); }
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && atual) { fechar(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-abrir-view][role="button"]')) {
      e.preventDefault();
      abrir(e.target.getAttribute('data-abrir-view'), e.target);
    }
  });
  window.addEventListener('popstate', function () { if (atual) fechar({ dePopstate: true }); });
})();
