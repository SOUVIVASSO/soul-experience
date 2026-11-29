/* Album da 1a edicao: feed dentro de um celular + visualizador com download. As fotos ja vem com a marca d'agua do Soul. */
(function () {
  var D = window.FOTOS_1ED || [];
  var feed = document.getElementById('foneFeed');
  var total = document.getElementById('foneTotal');
  if (!feed || !D.length) return;
  if (total) total.textContent = D.length;

  var DIR = 'assets/fotos1/';
  function pad(n) { return ('00' + n).slice(-3); }
  function grande(n) { return DIR + 'e1-' + pad(n) + '.jpg?v=1'; }
  function pequena(n) { return DIR + 'e1-' + pad(n) + '-s.jpg?v=1'; }
  function nomeArquivo(n) { return 'soul-experience-1a-edicao-' + pad(n) + '.jpg'; }

  var ICON_DL = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 11l5 5 5-5M5 20h14"/></svg>';

  /* ---------- feed: primeiro os videos, depois as fotos ---------- */
  var VIDEOS = [
    { tipo: 'yt', id: 'dmipirNU0xA', poster: DIR + 'v1.jpg?v=2', titulo: 'Vídeo oficial', credito: '@vieira.maxwella' },
    { tipo: 'drive', id: '14tDMP0tuJdBWibtpMYqPvIPvJZvZoHlO', poster: DIR + 'v2.jpg', titulo: 'Vídeo', credito: '@zoomstudio.ag' }
  ];
  var ICON_PLAY = '<svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><path d="M5 3.5v13l11-6.5-11-6.5z"/></svg>';
  var PERFIL = '<section class="ig-perfil">' +
    '<div class="ig-linha"><a class="ig-avatar" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener" aria-label="Instagram do Soul Experience"><span><img src="assets/logo-soul-white.png" alt="Soul Experience" width="52" height="34"></span></a>' +
    '<ul class="ig-nums"><li><b>' + (D.length + 2) + '</b><span>posts</span></li><li><b>378</b><span>seguidores</span></li><li><b>169</b><span>seguindo</span></li></ul></div>' +
    '<div class="ig-bio"><b>Soul Experience</b><span class="ig-cat">Evento</span>' +
    '<p>Evento de <a href="https://www.instagram.com/souvivasso/" target="_blank" rel="noopener">@souvivasso</a></p></div>' +
    '<a class="ig-seguir" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener">Seguir no Instagram</a></section>';
  var html = PERFIL;
  VIDEOS.forEach(function (vd, k) {
    html += '<article class="post">' +
      '<div class="post-head"><span class="post-av"><img src="assets/logo-soul-white.png" alt="" width="24" height="16"></span>' +
      '<div><b>wellnessoulexp<span class="post-selo">vídeo</span></b><span>' + vd.titulo + ' · por ' + vd.credito + '</span></div></div>' +
      '<div class="post-video" data-k="' + k + '"><img src="' + vd.poster + '" loading="lazy" decoding="async" alt="Capa do vídeo da 1ª edição">' +
      '<button type="button" class="post-play" data-k="' + k + '" aria-label="Assistir vídeo ' + (k + 1) + '"><span>' + ICON_PLAY + '</span></button></div>' +
      '<div class="post-foot"><span>Vídeo ' + (k + 1) + ' de ' + VIDEOS.length + '</span></div></article>';
  });
  D.forEach(function (f, i) {
    var n = f[0], cat = f[1], w = f[2], h = f[3];
    html += '<article class="post">' +
      '<div class="post-head"><span class="post-av"><img src="assets/logo-soul-white.png" alt="" width="24" height="16"></span>' +
      '<div><b>wellnessoulexp</b><span>' + cat + '</span></div></div>' +
      '<button type="button" class="post-foto" data-i="' + i + '" aria-label="Ampliar foto ' + (i + 1) + ' de ' + D.length + '">' +
      '<img src="' + pequena(n) + '" width="' + w + '" height="' + h + '" loading="lazy" decoding="async" alt="Foto da 1ª edição: ' + cat + '"></button>' +
      '<div class="post-foot"><span>' + (i + 1) + ' de ' + D.length + '</span>' +
      '<a class="post-baixar" href="' + grande(n) + '" download="' + nomeArquivo(n) + '" aria-label="Baixar foto ' + (i + 1) + '">' + ICON_DL + '<span>Baixar</span></a></div>' +
      '</article>';
  });
  feed.innerHTML = html;

  /* ---------- visualizador ---------- */
  var v = document.createElement('div');
  v.className = 'fv'; v.id = 'fotoViewer'; v.hidden = true;
  v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true'); v.setAttribute('aria-label', 'Foto ampliada');
  v.innerHTML =
    '<div class="fv-topo"><span class="fv-cont" id="fvCont"></span>' +
    '<a class="fv-baixar btn btn-primary btn-sm" id="fvBaixar" href="#" download>' + ICON_DL + ' Baixar foto</a>' +
    '<button type="button" class="fv-fechar" id="fvFechar" aria-label="Fechar"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M1 1l14 14M15 1L1 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
    '<button type="button" class="fv-seta fv-ant" id="fvAnt" aria-label="Foto anterior"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>' +
    '<div class="fv-palco"><img id="fvImg" alt="" draggable="false"></div>' +
    '<button type="button" class="fv-seta fv-prox" id="fvProx" aria-label="Próxima foto"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></button>' +
    '<p class="fv-dica">No computador, clique com o botão direito na foto e escolha “Salvar imagem como”. No celular, segure o dedo sobre a foto.</p>';
  document.body.appendChild(v);

  var img = document.getElementById('fvImg');
  var cont = document.getElementById('fvCont');
  var baixar = document.getElementById('fvBaixar');
  var atual = 0, origem = null;

  function mostra(i) {
    atual = (i + D.length) % D.length;
    var n = D[atual][0];
    img.src = grande(n);
    img.alt = 'Foto da 1ª edição: ' + D[atual][1];
    cont.textContent = (atual + 1) + ' / ' + D.length + ' · ' + D[atual][1];
    baixar.href = grande(n);
    baixar.setAttribute('download', nomeArquivo(n));
    // pre-carrega a proxima
    var p = new Image(); p.src = grande(D[(atual + 1) % D.length][0]);
  }
  function abre(i, o) {
    origem = o || null;
    v.hidden = false;
    document.body.style.overflow = 'hidden';
    mostra(i);
    document.getElementById('fvFechar').focus();
  }
  function fecha() {
    v.hidden = true;
    document.body.style.overflow = '';
    img.removeAttribute('src');
    if (origem && origem.focus) { try { origem.focus({ preventScroll: true }); } catch (e) {} }
  }

  feed.addEventListener('click', function (e) {
    var pl = e.target.closest('.post-play');
    if (pl) {
      var vd = VIDEOS[+pl.getAttribute('data-k')];
      var box = pl.closest('.post-video');
      var src = vd.tipo === 'yt'
        ? 'https://www.youtube.com/embed/' + vd.id + '?autoplay=1&playsinline=1&rel=0'
        : 'https://drive.google.com/file/d/' + vd.id + '/preview';
      box.innerHTML = '<iframe src="' + src + '" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="Vídeo da 1ª edição"></iframe>';
      return;
    }
    var b = e.target.closest('.post-foto');
    if (b) abre(+b.getAttribute('data-i'), b);
  });
  document.getElementById('fvFechar').addEventListener('click', fecha);
  document.getElementById('fvAnt').addEventListener('click', function () { mostra(atual - 1); });
  document.getElementById('fvProx').addEventListener('click', function () { mostra(atual + 1); });
  v.addEventListener('click', function (e) { if (e.target === v || e.target.classList.contains('fv-palco')) fecha(); });
  document.addEventListener('keydown', function (e) {
    if (v.hidden) return;
    if (e.key === 'Escape') fecha();
    else if (e.key === 'ArrowLeft') mostra(atual - 1);
    else if (e.key === 'ArrowRight') mostra(atual + 1);
  });
  // deslizar no celular
  var x0 = null;
  v.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
  v.addEventListener('touchend', function (e) {
    if (x0 === null) return;
    var dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 60) mostra(atual + (dx < 0 ? 1 : -1));
  }, { passive: true });

  /* ---------- tablet (computador): barra do perfil em cima e feed vertical, um quadro por vez (arraste para baixo) ---------- */
  var topo = document.getElementById('tabTopo');
  var slides = document.getElementById('tabSlides');
  var VER = '<svg class="ig-ver" viewBox="0 0 24 24" aria-label="Conta verificada"><path fill="#0095f6" d="M12 1.6l2.5 1.7 3-.2 1.2 2.8 2.6 1.5-.5 3 1.2 2.7-1.9 2.4-.3 3-2.9.9-2 2.3L12 21.6l-2.7 1.1-2-2.3-2.9-.9-.3-3L2.2 14l1.2-2.7-.5-3 2.6-1.5 1.2-2.8 3 .2z"/><path fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M8 12.3l2.7 2.7 5.3-5.6"/></svg>';
  if (topo && slides) {
    var TOTAL = VIDEOS.length + D.length;
    topo.innerHTML =
      '<a class="ig-avatar tab-av" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener" aria-label="Instagram do Soul Experience"><span><img src="assets/logo-soul-white.png" alt="Soul Experience" width="52" height="34"></span></a>' +
      '<div class="tab-info"><div class="tab-nome"><b>wellnessoulexp</b>' + VER + '</div>' +
      '<ul class="tab-stats"><li><b>' + TOTAL + '</b> posts</li><li><b>378</b> seguidores</li><li><b>169</b> seguindo</li></ul>' +
      '<p class="tab-bio"><b>Soul Experience</b> <span>Evento</span> · Evento de <a href="https://www.instagram.com/souvivasso/" target="_blank" rel="noopener">@souvivasso</a></p></div>' +
      '<a class="ig-seguir tab-seguir" href="https://www.instagram.com/wellnessoulexp/" target="_blank" rel="noopener">Seguir no Instagram</a>';

    // monta os quadros: horizontal sozinha; verticais de duas em duas, lado a lado, no mesmo tamanho do quadro horizontal
    var itens = [];
    VIDEOS.forEach(function (vd, k) { itens.push({ v: true, k: k, port: true }); });
    D.forEach(function (f, i) { itens.push({ v: false, i: i, port: f[3] > f[2] }); });
    var quadros = [], pend = null;
    itens.forEach(function (it) {
      if (it.port) { if (pend) { quadros.push([pend, it]); pend = null; } else { pend = it; } }
      else { quadros.push([it]); }
    });
    if (pend) quadros.push([pend]);

    var rotulos = [];
    var sl = '';
    quadros.forEach(function (q) {
      var cel = '';
      var nums = [], eVideo = false;
      q.forEach(function (it) {
        if (it.v) {
          var vd = VIDEOS[it.k]; eVideo = true;
          cel += '<div class="tab-foto tab-video" data-k="' + it.k + '"><img src="' + vd.poster + '" loading="lazy" alt="Capa do vídeo da 1ª edição">' +
            '<button type="button" class="post-play" data-k="' + it.k + '" aria-label="Assistir vídeo ' + (it.k + 1) + '"><span>' + ICON_PLAY + '</span></button></div>';
        } else {
          nums.push(it.i + 1);
          cel += '<button type="button" class="tab-foto" data-i="' + it.i + '" aria-label="Ampliar foto ' + (it.i + 1) + ' de ' + D.length + '">' +
            '<img src="' + pequena(D[it.i][0]) + '" loading="lazy" alt="Foto da 1ª edição: ' + D[it.i][1] + '"></button>';
        }
      });
      rotulos.push(eVideo ? (q.length > 1 ? 'Vídeos 1 e 2' : 'Vídeo ' + (q[0].k + 1)) + ' de ' + VIDEOS.length
                          : (nums.length > 1 ? 'Fotos ' + nums.join(' e ') : 'Foto ' + nums[0]) + ' de ' + D.length);
      sl += '<div class="tab-slide"><div class="tab-quadro">' + cel + '</div></div>';
    });
    slides.innerHTML = sl;

    var contTab = document.getElementById('tabCont');
    function pos() { var h = slides.clientHeight || 1; return Math.max(0, Math.min(rotulos.length - 1, Math.round(slides.scrollTop / h))); }
    function atualizaCont() { contTab.textContent = rotulos[pos()]; }
    atualizaCont();
    var ticking = false;
    slides.addEventListener('scroll', function () {
      if (!ticking) { ticking = true; requestAnimationFrame(function () { ticking = false; atualizaCont(); }); }
    }, { passive: true });
    function vai(d) { slides.scrollBy({ top: d * slides.clientHeight, behavior: 'smooth' }); }
    slides.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); vai(1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); vai(-1); }
    });

    // arrastar com o mouse
    var down = false, moved = false, y0 = 0, s0 = 0;
    slides.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.target.closest('iframe,.post-play')) return;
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
      if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; return; }
      var pl = e.target.closest('.post-play');
      if (pl) {
        var vd = VIDEOS[+pl.getAttribute('data-k')];
        var box = pl.closest('.tab-foto');
        var src = vd.tipo === 'yt'
          ? 'https://www.youtube.com/embed/' + vd.id + '?autoplay=1&playsinline=1&rel=0'
          : 'https://drive.google.com/file/d/' + vd.id + '/preview';
        box.innerHTML = '<iframe src="' + src + '" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="Vídeo da 1ª edição"></iframe>';
        return;
      }
      var f = e.target.closest('.tab-foto[data-i]');
      if (f) abre(+f.getAttribute('data-i'), f);
    }, true);
  }

  /* ---------- dica "arraste para baixo": some assim que a pessoa mexe ---------- */
  function escondeDica() {
    document.querySelectorAll('#perola-galeria .dica-tela').forEach(function (e) { e.classList.add('oculta'); });
    document.querySelectorAll('#perola-galeria .pg-dica').forEach(function (e) { e.classList.add('feita'); });
  }
  [feed, document.getElementById('tabSlides')].forEach(function (el) {
    if (!el) return;
    el.addEventListener('scroll', function () { if (el.scrollTop > 24 || el.scrollLeft > 24) escondeDica(); }, { passive: true });
    el.addEventListener('wheel', escondeDica, { passive: true });
    el.addEventListener('touchmove', escondeDica, { passive: true });
  });
})();
