/* Faixa de fotos das edicoes (estilo site Vivasso): fotos lado a lado, setas e visualizador com download. */
(function () {
  function monta(el, lista, dir, pre, nome, rotulo) {
    if (!el || !lista || !lista.length) return;
    var pad = function (n) { return ('00' + n).slice(-3); };
    var grande = function (n) { return dir + pre + pad(n) + '.jpg'; };
    var peq = function (n) { return dir + pre + pad(n) + '-s.jpg'; };
    var html = '';
    lista.forEach(function (f, i) {
      html += '<button type="button" class="sp-foto" data-i="' + i + '" aria-label="Ampliar foto ' + (i + 1) + '"><img src="' + peq(f[0]) + '" alt="' + rotulo + ': ' + f[1] + '" loading="lazy" width="' + Math.round(300 * f[2] / f[3]) + '" height="300"></button>';
    });
    el.innerHTML = html;
    var wrap = el.parentNode;
    wrap.querySelector('.sp-ant').onclick = function () { el.scrollBy({ left: -el.clientWidth * 0.8, behavior: 'smooth' }); };
    wrap.querySelector('.sp-prox').onclick = function () { el.scrollBy({ left: el.clientWidth * 0.8, behavior: 'smooth' }); };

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
  monta(document.getElementById('faixa2'), window.FOTOS_2ED, 'assets/fotos2/', 'e2-', 'soul-experience-2a-edicao-', 'Foto do Circuito das Estações');
  monta(document.getElementById('faixa1'), window.FOTOS_1ED, 'assets/fotos1/', 'e1-', 'soul-experience-1a-edicao-', 'Foto da Pérola Tropical');
})();
