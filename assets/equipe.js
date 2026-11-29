/* Janela da equipe: abre pelo menu "Equipe" ou pelo botao "Saber mais". O botao voltar do navegador fecha a janela e fica no site. */
(function () {
  var modal = document.getElementById('equipeModal');
  var closeBtn = document.getElementById('eqClose');
  if (!modal) return;
  var scroller = modal.querySelector('.ed-scroll');
  var lastFocus = null;

  function abrir(origem) {
    if (!modal.hidden) return;
    lastFocus = origem || null;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    if (scroller) scroller.scrollTop = 0;
    if (closeBtn) closeBtn.focus();
    try { if (window.gtag) gtag('event', 'equipe_aberta'); } catch (e) {}
    try { if (!(history.state && history.state.eq)) history.pushState({ ed: 'eq', eq: 1 }, '', '#equipe'); } catch (e) {}
  }
  function fechar(daVolta) {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) {} }
    if (daVolta !== true) {
      try { if (history.state && history.state.eq) history.back(); } catch (e) {}
    }
  }

  // captura o clique antes do rolar-suave generico dos links com #
  document.addEventListener('click', function (e) {
    var gatilho = e.target.closest && e.target.closest('[data-abrir-equipe]');
    if (!gatilho) return;
    e.preventDefault();
    e.stopPropagation();
    var menu = document.getElementById('mobileMenu');
    var burger = document.getElementById('burgerBtn');
    if (menu) menu.classList.remove('open');
    if (burger) burger.setAttribute('aria-expanded', 'false');
    abrir(gatilho);
  }, true);

  if (closeBtn) closeBtn.addEventListener('click', function () { fechar(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) fechar(); });
  window.addEventListener('popstate', function () { if (!modal.hidden) fechar(true); });
})();
