/* Faixa de fotos das edicoes (estilo site Vivasso): fotos lado a lado, setas e visualizador com download. */
(function () {
  var BASE = document.documentElement.getAttribute('data-base') || '';
  function monta(el, lista, dir, pre, nome, rotulo, video) {
    if (!el || !lista || !lista.length) return;
    var pad = function (n) { return ('00' + n).slice(-3); };
    var grande = function (n) { return dir + pre + pad(n) + '.jpg'; };
    var peq = function (n) { return dir + pre + pad(n) + '-s.jpg'; };
    var html = '';
    if (video && video.yt) html += '<div class="sp-video sp-yt' + (video.wide ? ' sp-yt-wide' : '') + '"><button type="button" class="sp-yt-play" aria-label="Assistir ao ' + video.label + '"><img src="' + video.poster + '" alt="' + video.label + '" width="' + (video.wide ? 1280 : 540) + '" height="' + (video.wide ? 720 : 960) + '" loading="lazy" decoding="async"><span class="sp-yt-ico" aria-hidden="true"></span></button></div>';
    else if (video) html += '<div class="sp-video"><video src="' + video.src + '" poster="' + video.poster + '" controls playsinline preload="none" aria-label="Vídeo oficial"></video></div>';
    lista.forEach(function (f, i) {
      html += '<button type="button" class="sp-foto" data-i="' + i + '" aria-label="Ampliar foto ' + (i + 1) + '"><img src="' + peq(f[0]) + '" alt="' + rotulo + ': ' + f[1] + '" loading="lazy" decoding="async" width="' + Math.round(300 * f[2] / f[3]) + '" height="300"></button>';
    });
    el.innerHTML = html;
    var wrap = el.parentNode;
    wrap.querySelector('.sp-ant').onclick = function () { el.scrollBy({ left: -el.clientWidth * 0.8, behavior: 'smooth' }); };
    wrap.querySelector('.sp-prox').onclick = function () { el.scrollBy({ left: el.clientWidth * 0.8, behavior: 'smooth' }); };

    // bolinhas: mostram que da para passar para o lado (5 marcas ao longo da faixa)
    var pts = document.createElement('div');
    pts.className = 'fx-pontos'; pts.setAttribute('aria-hidden', 'true');
    for (var q = 0; q < 5; q++) pts.appendChild(document.createElement('span'));
    var pill = document.createElement('i'); pill.className = 'fx-pill'; pts.appendChild(pill);
    wrap.parentNode.insertBefore(pts, wrap.nextSibling);
    var vid = el.querySelector('video');
    var yt = el.querySelector('.sp-yt');
    function ytReset() {}
    if (yt) {
      // video do YouTube abre ampliado (como as fotos)
      var m = document.createElement('div');
      m.className = 'fx-lb fx-ytm'; m.hidden = true;
      m.innerHTML = '<button type="button" class="fx-x" aria-label="Fechar">×</button><div class="fx-ytbox' + (video.wide ? ' wide' : '') + '"></div>';
      document.body.appendChild(m);
      var box = m.querySelector('.fx-ytbox');
      var fechaYt = function () { m.hidden = true; box.innerHTML = ''; document.body.style.overflow = ''; };
      yt.addEventListener('click', function (e) {
        if (!e.target.closest('.sp-yt-play')) return;
        if (video.src) box.innerHTML = '<video src="' + video.src + '" poster="' + video.poster + '" controls autoplay playsinline></video>';
        else box.innerHTML = '<iframe src="https://www.youtube.com/embed/' + video.yt + '?autoplay=1&playsinline=1&rel=0" title="' + video.label + '" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen frameborder="0"></iframe>';
        m.hidden = false; document.body.style.overflow = 'hidden';
      });
      m.querySelector('.fx-x').onclick = fechaYt;
      m.addEventListener('click', function (e) { if (e.target === m) fechaYt(); });
      document.addEventListener('keydown', function (e) { if (!m.hidden && e.key === 'Escape') fechaYt(); });
    }
    function atualiza() {
      var max = el.scrollWidth - el.clientWidth;
      pts.style.display = max > 8 ? '' : 'none';
      var p = max > 0 ? Math.max(0, Math.min(1, el.scrollLeft / max)) : 0;
      pill.style.transform = 'translateX(' + (p * (pts.offsetWidth - pill.offsetWidth)) + 'px)';
      if (vid && !vid.paused && el.scrollLeft > vid.parentNode.offsetWidth * 0.6) vid.pause();
      if (yt && el.scrollLeft > yt.offsetWidth * 0.6) ytReset();
    }
    el.addEventListener('scroll', atualiza, { passive: true });
    window.addEventListener('resize', atualiza); window.addEventListener('load', atualiza); atualiza();
    if (vid) {
      var painel = el.closest('section');
      if (painel && window.MutationObserver) new MutationObserver(function () { if (!painel.classList.contains('open')) vid.pause(); }).observe(painel, { attributes: true, attributeFilter: ['class'] });
    }

    var v = document.createElement('div');
    v.className = 'fx-lb'; v.hidden = true;
    v.innerHTML = '<button type="button" class="fx-x" aria-label="Fechar">×</button><button type="button" class="fx-n fx-a" aria-label="Anterior">‹</button><img alt=""><button type="button" class="fx-n fx-p" aria-label="Próxima">›</button><div class="fx-b"><span></span><a download>Baixar foto</a></div>';
    document.body.appendChild(v);
    var im = v.querySelector('img'), cont = v.querySelector('.fx-b span'), dl = v.querySelector('.fx-b a'), at = 0;
    function mostra(i) {
      at = (i + lista.length) % lista.length;
      var n = lista[at][0];
      im.src = grande(n); im.alt = rotulo + ': ' + lista[at][1];
      cont.textContent = (at + 1) + ' / ' + lista.length + ' · ' + lista[at][1];
      dl.href = grande(n); dl.setAttribute('download', nome + pad(n) + '.jpg');
    }
    function fecha() { v.hidden = true; document.body.style.overflow = ''; im.removeAttribute('src'); }
    el.addEventListener('click', function (e) {
      var b = e.target.closest('.sp-foto'); if (!b) return;
      v.hidden = false; document.body.style.overflow = 'hidden'; mostra(+b.getAttribute('data-i'));
    });
    v.querySelector('.fx-x').onclick = fecha;
    v.querySelector('.fx-a').onclick = function () { mostra(at - 1); };
    v.querySelector('.fx-p').onclick = function () { mostra(at + 1); };
    v.addEventListener('click', function (e) { if (e.target === v) fecha(); });
    document.addEventListener('keydown', function (e) {
      if (v.hidden) return;
      if (e.key === 'Escape') fecha();
      else if (e.key === 'ArrowLeft') mostra(at - 1);
      else if (e.key === 'ArrowRight') mostra(at + 1);
    });
    var x0 = null;
    v.addEventListener('touchstart', function (e) { x0 = e.touches[0].clientX; }, { passive: true });
    v.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 60) mostra(at + (dx < 0 ? 1 : -1));
    }, { passive: true });
  }
  monta(document.getElementById('faixa2'), window.FOTOS_2ED, BASE + 'assets/fotos2/', 'e2-', 'soul-experience-2a-edicao-', 'Foto do Circuito das Estações', { yt: 'local', src: BASE + 'assets/video/aftermovie-circuito.mp4?v=20261215', wide: true, label: 'vídeo oficial da 2ª edição', poster: BASE + 'assets/video/aftermovie-circuito.jpg?v=20261215' });
  monta(document.getElementById('faixa1'), window.FOTOS_1ED, BASE + 'assets/fotos1/', 'e1-', 'soul-experience-1a-edicao-', 'Foto da Pérola Tropical', { yt: 'dmipirNU0xA', label: 'vídeo da 1ª edição', poster: BASE + 'assets/video/short-1a-edicao.jpg?v=1' });
})();
