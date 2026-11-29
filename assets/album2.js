/* Album da 2a edicao (fotos do Gleysao Fotografo): celular no telefone e tablet no computador.
   As fotos sao previas com a marca d'agua do fotografo; clicar leva ao album completo dele. */
(function () {
  var D = window.FOTOS_2ED || [];
  var feed = document.getElementById('foneFeed2');
  var topo = document.getElementById('tabTopo2');
  var slides = document.getElementById('tabSlides2');
  if (!D.length || !feed) return;

  var ALBUM = 'https://banlek.com/album/2be0fa';
  var DIR = 'assets/fotos2/';
  function pad(n) { return ('00' + n).slice(-3); }
  function arq(n) { return DIR + 'e2-' + pad(n) + '.jpg?v=1'; }
  var VER = '<svg class="ig-ver" viewBox="0 0 24 24" aria-label="Conta verificada"><path fill="#0095f6" d="M12 1.6l2.5 1.7 3-.2 1.2 2.8 2.6 1.5-.5 3 1.2 2.7-1.9 2.4-.3 3-2.9.9-2 2.3L12 21.6l-2.7 1.1-2-2.3-2.9-.9-.3-3L2.2 14l1.2-2.7-.5-3 2.6-1.5 1.2-2.8 3 .2z"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M8 12.3l2.7 2.7 5.3-5.6"/></svg>';
  var AV = '<a class="ig-avatar" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener" aria-label="Instagram do Soul Experience"><span><img src="assets/logo-soul-white.png" alt="Soul Experience" width="52" height="34"></span></a>';

  /* ---------- celular: perfil + feed ---------- */
  var html = '<section class="ig-perfil"><div class="ig-linha">' + AV +
    '<ul class="ig-nums"><li><b>' + D.length + '</b><span>posts</span></li><li><b>378</b><span>seguidores</span></li><li><b>169</b><span>seguindo</span></li></ul></div>' +
    '<div class="ig-bio"><b>Soul Experience</b><span class="ig-cat">Evento</span><p>Evento de <a href="https://www.instagram.com/souvivasso/" target="_blank" rel="noopener">@souvivasso</a></p></div>' +
    '<a class="ig-seguir" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener">Seguir no Instagram</a></section>';
  D.forEach(function (f, i) {
    html += '<article class="post">' +
      '<div class="post-head"><span class="post-av"><img src="assets/logo-soul-white.png" alt="" width="24" height="16"></span>' +
      '<div><b>wellnessoulexp</b><span>' + f[1] + ' · foto de Gleysão Fotógrafo</span></div></div>' +
      '<a class="post-foto" href="' + ALBUM + '" target="_blank" rel="noopener" aria-label="Abrir o álbum completo no site do fotógrafo">' +
      '<img src="' + arq(f[0]) + '" width="' + f[2] + '" height="' + f[3] + '" loading="lazy" decoding="async" alt="Foto do Circuito das Estações"></a>' +
      '<div class="post-foot"><span>' + (i + 1) + ' de ' + D.length + '</span>' +
      '<a class="post-baixar" href="' + ALBUM + '" target="_blank" rel="noopener">Ver no álbum</a></div></article>';
  });
  feed.innerHTML = html;

  /* ---------- tablet: barra do perfil em cima e quadros de duas fotos verticais lado a lado ---------- */
  var contTab = document.getElementById('tabCont2');
  if (topo && slides) {
    topo.innerHTML = AV.replace('class="ig-avatar"', 'class="ig-avatar tab-av"') +
      '<div class="tab-info"><div class="tab-nome"><b>wellnessoulexp</b>' + VER + '</div>' +
      '<ul class="tab-stats"><li><b>' + D.length + '</b> posts</li><li><b>378</b> seguidores</li><li><b>169</b> seguindo</li></ul>' +
      '<p class="tab-bio"><b>Soul Experience</b> <span>Evento</span> · Evento de <a href="https://www.instagram.com/souvivasso/" target="_blank" rel="noopener">@souvivasso</a></p></div>' +
      '<a class="ig-seguir tab-seguir" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener">Seguir no Instagram</a>';

    var quadros = [], pend = null;
    D.forEach(function (f, i) {
      var it = { i: i, port: f[3] > f[2] * 0.95 };
      if (it.port) { if (pend) { quadros.push([pend, it]); pend = null; } else { pend = it; } }
      else { quadros.push([it]); }
    });
    if (pend) quadros.push([pend]);

    var rotulos = [], sl = '';
    quadros.forEach(function (q) {
      var cel = '', nums = [];
      q.forEach(function (it) {
        nums.push(it.i + 1);
        cel += '<a class="tab-foto" href="' + ALBUM + '" target="_blank" rel="noopener" aria-label="Abrir o álbum completo no site do fotógrafo">' +
          '<img src="' + arq(D[it.i][0]) + '" loading="lazy" alt="Foto do Circuito das Estações"></a>';
      });
      rotulos.push((nums.length > 1 ? 'Fotos ' + nums.join(' e ') : 'Foto ' + nums[0]) + ' de ' + D.length);
      sl += '<div class="tab-slide"><div class="tab-quadro">' + cel + '</div></div>';
    });
    slides.innerHTML = sl;

    function pos() { var h = slides.clientHeight || 1; return Math.max(0, Math.min(rotulos.length - 1, Math.round(slides.scrollTop / h))); }
    function atualiza() { if (contTab) contTab.textContent = rotulos[pos()]; }
    atualiza();
    var ticking = false;
    slides.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; atualiza(); }); }
    }, { passive: true });
    slides.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); slides.scrollBy({ top: slides.clientHeight, behavior: 'smooth' }); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); slides.scrollBy({ top: -slides.clientHeight, behavior: 'smooth' }); }
    });

    // arrastar com o mouse
    var down = false, moved = false, y0 = 0, s0 = 0;
    slides.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse') return;
      down = true; moved = false; y0 = e.clientY; s0 = slides.scrollTop;
      slides.classList.add('arrastando');
    });
    window.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dy = e.clientY - y0;
      if (Math.abs(dy) > 4) moved = true;
      slides.scrollTop = s0 - dy;
    });
    window.addEventListener('pointerup', function () {
      if (!down) return;
      down = false;
      slides.classList.remove('arrastando');
      var h = slides.clientHeight || 1;
      slides.scrollTo({ top: Math.round(slides.scrollTop / h) * h, behavior: 'smooth' });
    });
    slides.addEventListener('click', function (e) {
      if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
    }, true);
  }

  /* ---------- dica: some quando a pessoa comeca a rolar ---------- */
  function escondeDica() {
    document.querySelectorAll('#circuito-galeria .dica-tela').forEach(function (e) { e.classList.add('oculta'); });
    document.querySelectorAll('#circuito-galeria .pg-dica').forEach(function (e) { e.classList.add('feita'); });
  }
  [feed, slides].forEach(function (el) {
    if (!el) return;
    el.addEventListener('scroll', function () { if (el.scrollTop > 24) escondeDica(); }, { passive: true });
    el.addEventListener('wheel', escondeDica, { passive: true });
    el.addEventListener('touchmove', escondeDica, { passive: true });
  });
})();
