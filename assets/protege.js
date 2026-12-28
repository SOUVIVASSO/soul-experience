/* Bloqueia salvar/copiar/arrastar logos e artes. Fotos e videos do evento (galerias e visualizador) seguem liberados. */
(function () {
  var LIVRE = '.sp-fotos, .fx-lb, .sp-video, .sp-fotos-wrap, .ev-tela';
  function ehLogo(el) {
    return el && el.tagName === 'IMG' && !(el.closest && el.closest(LIVRE));
  }
  document.addEventListener('contextmenu', function (e) { if (ehLogo(e.target)) e.preventDefault(); });
  document.addEventListener('dragstart', function (e) { if (e.target && e.target.tagName === 'IMG') e.preventDefault(); }, true);
})();
