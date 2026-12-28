/* Experiencias interativas da pagina principal. */
(function () {
  var $ = function (i) { return document.getElementById(i); };
  var calmo = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var conta = function (r) { if (window.soulEv) window.soulEv('clique', r); };
  var brl = function (v) { return 'R$ ' + v.toFixed(2).replace('.', ','); };

  /* ===== a manha ===== */
  (function () {
    var palco = $('mnPalco'), lista = document.querySelector('.manha .timeline');
    if (!palco || !lista) return;
    var itens = [].slice.call(lista.querySelectorAll('.tl-item'));
    var fotos = [].slice.call(palco.querySelectorAll('.mn-foto'));
    var hora = palco.querySelector('.mn-hora'), tit = palco.querySelector('.mn-tit'), sol = palco.querySelector('.mn-sol'), ceu = palco.querySelector('.mn-ceu'), barra = palco.querySelector('.mn-barra');
    var min = itens.map(function (e) { var t = e.querySelector('.time').textContent.split(':'); return +t[0] * 60 + +t[1]; });
    // cor do veu: amanhecer vinho, rosa, dourado, dia claro
    var C = [[46, 6, 16, .74], [122, 26, 56, .58], [214, 104, 72, .42], [245, 190, 110, .24], [255, 240, 210, .04]];
    function cor(p) { var x = p * (C.length - 1), i = Math.min(C.length - 2, Math.floor(x)), f = x - i; var v = C[i].map(function (a, k) { return a + (C[i + 1][k] - a) * f; }); return 'rgba(' + v.slice(0, 3).map(Math.round).join(',') + ',' + v[3].toFixed(3) + ')'; }
    var atual = -1, pend = false;
    function topo() {
      var h = document.querySelector('header'), b = h ? h.getBoundingClientRect().bottom : 0;
      document.documentElement.style.setProperty('--mn-topo', Math.max(0, Math.min(b, 200)) / (parseFloat(document.body.style.zoom) || 1) + 'px');
    }
    function pinta() {
      pend = false;
      var r = palco.getBoundingClientRect();
      if (r.bottom < -400 || r.top > innerHeight + 200) return;
      var linha = innerWidth > 860 ? r.top + r.height * .5 : r.bottom + 70;
      var pos = itens.map(function (e) { return e.getBoundingClientRect().top; });
      var i = 0; while (i < itens.length - 1 && pos[i + 1] <= linha) i++;
      var f = i < itens.length - 1 ? Math.max(0, Math.min(1, (linha - pos[i]) / (pos[i + 1] - pos[i]))) : 0;
      var m = min[i]; // o relogio fica na hora da atividade e so corre perto da troca
      if (i < itens.length - 1) m = Math.min(min[i + 1] - 5, m + (min[i + 1] - min[i]) * Math.max(0, f - .45) / .55);
      m = Math.floor(m / 5) * 5;
      var p = (i + f) / (itens.length - 1);
      hora.textContent = ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2);
      sol.style.left = (10 + p * 76) + '%';
      sol.style.top = (62 - Math.sin(Math.min(1, p * 1.05) * Math.PI / 2) * 42) + '%';
      ceu.style.background = cor(p);
      barra.style.transform = 'scaleX(' + p.toFixed(3) + ')';
      if (i !== atual) {
        atual = i;
        itens.forEach(function (e, k) { e.classList.toggle('on', k === i); });
        fotos.forEach(function (e, k) {
          if ((k === i || k === i + 1) && e.dataset.src) { e.src = e.dataset.src; e.removeAttribute('data-src'); }
          e.classList.toggle('on', k === i);
        });
        tit.textContent = itens[i].querySelector('.title').textContent;
      }
    }
    function pede() { if (!pend) { pend = true; requestAnimationFrame(pinta); } }
    topo(); pinta();
    new MutationObserver(function () { topo(); pede(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-texto'] });
    addEventListener('scroll', pede, { passive: true });
    addEventListener('resize', function () { topo(); pede(); });
    addEventListener('load', function () { topo(); pede(); });
  })();

  /* ===== monte o seu grupo ===== */
  (function () {
    var box = $('monteGrupo');
    if (!box) return;
    var PRECO = [0, 119.9, 113.9, 107.9, 101.9, 95.9], OFF = [0, 0, 5, 10, 15, 20], n = 0, visto = 0, anim;
    var bts = [].slice.call(box.querySelectorAll('.mg-p'));
    var q = function (c) { return box.querySelector(c); };
    function preco(v) {
      cancelAnimationFrame(anim);
      if (calmo || !visto) { visto = v; q('.mg-valor').textContent = brl(v); return; }
      var de = visto, t0 = performance.now(); visto = v;
      (function passo(t) { var k = Math.min(1, Math.max(0, (t - t0) / 380)); q('.mg-valor').textContent = brl(de + (v - de) * (1 - Math.pow(1 - k, 3))); if (k < 1) anim = requestAnimationFrame(passo); })(t0);
    }
    function muda(x, clique) {
      n = x; box.dataset.n = n;
      bts.forEach(function (b, i) { b.classList.toggle('on', i < n); b.setAttribute('aria-pressed', i + 1 === n); });
      preco(PRECO[n]);
      q('.mg-off').hidden = n < 2; q('.mg-off').textContent = OFF[n] + '% off';
      q('.mg-qtd').textContent = n === 1 ? 'Total' : 'Total para ' + n + ' pessoas';
      q('.mg-total').textContent = brl(PRECO[n] * n);
      q('.mg-eco').textContent = brl((PRECO[1] - PRECO[n]) * n);
      q('.mg-l-eco').style.visibility = n < 2 ? 'hidden' : '';
      q('.mg-mais').textContent = n === 5 ? 'Grupo completo: vocês chegaram ao maior desconto.' : (n === 1 ? 'Chame 1 amiga e cada uma ganha 5% off.' : 'Com mais 1 amiga, o desconto sobe para ' + OFF[n + 1] + '%.');
      q('.mg-zap').lastChild.textContent = n === 1 ? 'Chamar uma amiga no WhatsApp' : 'Convidar no WhatsApp';
      var g = Math.max(n, 2);
      q('.mg-zap').href = 'https://wa.me/?text=' + encodeURIComponent('Bora juntas no Soul Experience × Clube Delas? 🍷\n\nÉ uma manhã com bate-papo, aula de WolfFit e ativações de marcas.\nSábado, 20 de fevereiro, das 6h às 9h30, na AllWell Studio, em Fortaleza.\n\nIndo em ' + g + ', cada uma paga ' + brl(PRECO[g]) + ' (' + OFF[g] + '% off), mais a taxa da Sympla.\n\nVeja aqui: https://soulexperience.vivasso.com.br/?utm_source=whatsapp&utm_medium=convite&utm_campaign=grupo');
      if (clique) conta('grupo de ' + n);
    }
    bts.forEach(function (b, i) { b.addEventListener('click', function () { muda(i + 1, true); }); });
    q('.mg-zap').addEventListener('click', function () { conta('convite grupo ' + n); });
    muda(3);
  })();

  /* ===== pergunta anonima: vai para o painel como comentario pendente e nunca aparece no site ===== */
  (function () {
    var f = $('paForm');
    if (!f || !window.SOUL_API) return;
    var er = f.querySelector('.pa-erro'), bt = f.querySelector('button');
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (bt.disabled) return;
      var t = f.texto.value.trim(); er.textContent = '';
      if (t.length < 10) { er.textContent = 'Escreva um pouco mais na sua pergunta.'; f.texto.focus(); return; }
      bt.disabled = true;
      fetch(window.SOUL_API.replace(/\/$/, '') + '/api/comentario', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: 'Pergunta anônima', instagram: '', edicao: 'Ainda não participei', texto: t, site: f.site.value }) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j && j.ok) { f.reset(); f.hidden = true; $('paOk').hidden = false; $('paOk').focus(); conta('pergunta anonima'); } else er.textContent = (j && j.erro) || 'Não foi possível enviar agora. Tente de novo.'; })
        .catch(function () { er.textContent = 'Sem conexão. Tente de novo.'; })
        .then(function () { bt.disabled = false; });
    });
  })();

  /* ===== eu vou: a arte e feita no proprio aparelho, nada e enviado ===== */
  (function () {
    var cv = $('evArte');
    if (!cv) return;
    var g = cv.getContext('2d'), W = 1080, H = 1920, nome = $('evNome'), arq = $('evFoto'), bt = $('evBaixar'), env = $('evEnviar'), blob = null, arquivo = null, espera, foto = null, logo = new Image(), clube = new Image(), iniciou = false;
    function cabe(txt, max, tam, peso) { do { g.font = peso + ' ' + tam + 'px Unbounded, sans-serif'; tam -= 4; } while (g.measureText(txt).width > max && tam > 30); }
    function desenha() {
      var d = g.createLinearGradient(0, 0, W * .5, H);
      d.addColorStop(0, '#2E0610'); d.addColorStop(.55, '#7A1230'); d.addColorStop(1, '#2E0610');
      g.globalAlpha = 1; g.fillStyle = d; g.fillRect(0, 0, W, H);
      function img(i, x, y, w) { if (i.complete && i.naturalWidth) { var h = w * i.naturalHeight / i.naturalWidth; g.drawImage(i, x, y, w, h); } }
      if (foto) {
        // a foto fica no meio; em cima, uma faixa vinho so para os logos
        var T = 460, A = 900, k = Math.max(W / foto.width, A / foto.height), w = foto.width * k, h = foto.height * k;
        g.save(); g.beginPath(); g.rect(0, T, W, A); g.clip(); g.drawImage(foto, (W - w) / 2, T + (A - h) * .35, w, h); g.restore();
        d = g.createLinearGradient(0, 0, 0, T + 170); d.addColorStop(0, '#2E0610'); d.addColorStop(T / (T + 170), '#4A0A1C'); d.addColorStop(1, 'rgba(74,10,28,0)');
        g.fillStyle = d; g.fillRect(0, 0, W, T + 170);
        d = g.createLinearGradient(0, 1020, 0, T + A); d.addColorStop(0, 'rgba(70,8,28,0)'); d.addColorStop(1, '#4E0A1F');
        g.fillStyle = d; g.fillRect(0, 1020, W, T + A - 1020 + 1);
        d = g.createLinearGradient(0, T + A, 0, H); d.addColorStop(0, '#4E0A1F'); d.addColorStop(1, '#2E0610'); g.fillStyle = d; g.fillRect(0, T + A, W, H - T - A);
        img(logo, 85, 200, 440); img(clube, 605, 225, 390);
        g.fillStyle = '#F7E3B5'; g.textAlign = 'center'; g.font = '600 46px "Plus Jakarta Sans", sans-serif'; g.fillText('×', 565, 355);
      } else {
        d = g.createRadialGradient(W / 2, 1120, 60, W / 2, 1120, 760); d.addColorStop(0, 'rgba(242,184,102,.62)'); d.addColorStop(.4, 'rgba(194,58,94,.4)'); d.addColorStop(1, 'rgba(194,58,94,0)');
        g.fillStyle = d; g.fillRect(0, 0, W, H);
        img(logo, 220, 210, 640); img(clube, 330, 660, 420);
      }
      g.textAlign = 'center';
      var n = nome.value.trim().replace(/\s+/g, ' ');
      var Y = foto ? { nome: 1285, vou: 1455, data: 1560, local: 1620, ig: 1718, site: 1772 } : { nome: 1165, vou: 1345, data: 1525, local: 1585, ig: 1688, site: 1745 };
      if (n) { g.fillStyle = '#fff'; cabe(n, 900, 74, 700); g.fillText(n, W / 2, Y.nome); }
      g.fillStyle = '#F7E3B5'; cabe('EU VOU!', 940, 180, 900); g.fillText('EU VOU!', W / 2, Y.vou);
      g.fillStyle = '#fff';
      if (!foto) { g.font = '700 44px Unbounded, sans-serif'; g.fillText('Soul Experience × Clube Delas', W / 2, 1445); }
      g.font = '600 42px "Plus Jakarta Sans", sans-serif'; g.fillText('Sábado, 20 de fevereiro · 6h às 9h30', W / 2, Y.data); g.fillText('AllWell Studio · Fortaleza', W / 2, Y.local);
      g.fillStyle = '#F7E3B5'; g.font = '800 46px "Plus Jakarta Sans", sans-serif'; g.fillText('@wellnessoulexp', W / 2, Y.ig);
      g.fillStyle = 'rgba(255,255,255,.75)'; g.font = '600 30px "Plus Jakarta Sans", sans-serif'; g.fillText('soulexperience.vivasso.com.br', W / 2, Y.site);
      prepara();
    }
    // o arquivo fica pronto antes do toque: o celular so abre o compartilhar direto no clique
    function prepara() {
      clearTimeout(espera); arquivo = null;
      espera = setTimeout(function () { cv.toBlob(function (b) { if (!b) return; blob = b; try { arquivo = new File([b], 'eu-vou-soul-experience.png', { type: 'image/png' }); } catch (e) {} }, 'image/png'); }, 200);
    }
    function inicia() {
      if (iniciou) return; iniciou = true;
      logo.onload = clube.onload = function () { desenha(); var i = document.querySelector('.ev-tela img'); if (i) i.src = cv.toDataURL('image/jpeg', .92); };
      logo.src = 'assets/logo-soul-novo.webp?v=5'; clube.src = 'assets/clube-delas-escuro.webp?v=5';
      desenha();
      if (document.fonts) Promise.all([document.fonts.load('900 60px Unbounded'), document.fonts.load('600 40px "Plus Jakarta Sans"')]).then(desenha, desenha);
    }
    if ('IntersectionObserver' in window) { var o = new IntersectionObserver(function (e) { if (e[0].isIntersecting) { o.disconnect(); inicia(); } }, { rootMargin: '500px' }); o.observe(cv); } else inicia();
    nome.addEventListener('input', desenha);
    arq.addEventListener('change', function () {
      var f = arq.files && arq.files[0]; if (!f) return;
      var u = URL.createObjectURL(f), i = new Image();
      i.onload = function () { foto = i; URL.revokeObjectURL(u); $('evFotoTxt').textContent = 'Trocar a foto'; $('evMsg').textContent = ''; desenha(); };
      i.onerror = function () { URL.revokeObjectURL(u); $('evMsg').textContent = 'Não consegui abrir essa foto. Tente uma em JPG ou PNG.'; };
      i.src = u;
    });
    function baixa() {
      var a = document.createElement('a'), u = URL.createObjectURL(blob); a.href = u; a.download = 'eu-vou-soul-experience.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000);
      $('evMsg').textContent = 'Arte salva. Agora é só postar nos stories e marcar @wellnessoulexp.';
    }
    bt.addEventListener('click', function () {
      inicia(); desenha();
      cv.toBlob(function (b) { if (!b) return; blob = b; conta('arte eu vou'); baixa(); }, 'image/png');
    });
    // o botao aparece sempre; onde o navegador nao deixa compartilhar imagem, a arte e salva e a pessoa e avisada
    env.addEventListener('click', function () {
      inicia();
      if (!arquivo) { $('evMsg').textContent = 'Preparando a arte. Toque de novo em um instante.'; prepara(); return; }
      conta('arte eu vou compartilhar');
      function semMenu() { baixa(); $('evMsg').textContent = 'Este navegador não abre o menu de compartilhar. A arte foi salva: poste nos stories e marque @wellnessoulexp.'; }
      var pode = false;
      try { pode = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [arquivo] })); } catch (e) {}
      if (!pode) { semMenu(); return; }
      navigator.share({ files: [arquivo] }).then(function () { $('evMsg').textContent = 'Não esqueça de marcar @wellnessoulexp.'; })
        .catch(function (e) { if (e && e.name !== 'AbortError') semMenu(); });
    });

    // navegador de dentro do Instagram/Facebook nao baixa nem compartilha arquivo:
    // a arte abre em tela cheia para a pessoa segurar e salvar, ou tirar um print
    if (/Instagram|FBAN|FBAV|FB_IAB/.test(navigator.userAgent) || /[?&]vista=instagram/.test(location.search)) {
      bt.hidden = true; env.textContent = 'Ver minha arte';
      $('evDica').textContent = 'Toque em Ver minha arte para salvar e postar nos stories.';
      var tela;
      // atalho para o navegador do celular, antes de a pessoa preencher (a foto nao passa de um para o outro)
      var ua = navigator.userAgent, ios = /iPhone|iPad|iPod/.test(ua), alvo = 'soulexperience.vivasso.com.br/?abrir=euvou';
      var fora = document.createElement('div'); fora.className = 'ev-fora';
      fora.innerHTML = '<p>Você está dentro do Instagram. Para compartilhar direto, abra no navegador antes de preencher.</p><a class="btn btn-primary">Abrir no navegador</a><p class="ev-fora-dica">Se nada acontecer, toque nos três pontinhos no alto da tela e escolha abrir no navegador.</p>';
      fora.querySelector('a').href = ios ? 'x-safari-https://' + alvo : 'intent://' + alvo + '#Intent;scheme=https;package=com.android.chrome;end';
      fora.querySelector('a').addEventListener('click', function () { conta('arte eu vou abrir navegador'); });
      var campo = nome.closest('label'); campo.parentNode.insertBefore(fora, campo);
      env.addEventListener('click', function (e) {
        e.stopImmediatePropagation(); inicia(); desenha(); conta('arte eu vou instagram');
        if (!tela) {
          tela = document.createElement('div'); tela.className = 'ev-tela'; tela.setAttribute('role', 'dialog'); tela.setAttribute('aria-modal', 'true'); tela.setAttribute('aria-label', 'Sua arte');
          tela.innerHTML = '<button type="button" class="ev-fechar">Fechar</button><img alt="Sua arte: Eu vou ao Soul Experience"><p><b>Toque e segure na arte para salvar.</b> Se não aparecer a opção, toque uma vez para esconder o texto e tire um print.</p>';
          tela.querySelector('.ev-fechar').addEventListener('click', function () { tela.remove(); document.documentElement.style.overflow = ''; env.focus(); });
          tela.querySelector('img').addEventListener('click', function () { tela.classList.toggle('limpa'); });
        }
        tela.classList.remove('limpa'); tela.querySelector('img').src = cv.toDataURL('image/jpeg', .92);
        document.documentElement.appendChild(tela); document.documentElement.style.overflow = 'hidden'; tela.querySelector('.ev-fechar').focus();
      }, true);
    }
  })();

  // quem chega pelo atalho cai direto na arte
  if (/[?&]abrir=euvou/.test(location.search)) addEventListener('load', function () { setTimeout(function () { var s = $('euvou'); if (s) s.scrollIntoView(); }, 300); });

  /* ===== clima das edicoes passadas ===== */
  function clima(sec, faz) {
    if (!sec) return;
    var cv = sec.querySelector('.cl-tela'); if (!cv || calmo) return;
    var g = cv.getContext('2d'), roda = false, vis = false, W, H;
    function mede() { var e = Math.min(devicePixelRatio || 1, 1.5); W = cv.clientWidth; H = cv.clientHeight; cv.width = W * e; cv.height = H * e; g.setTransform(e, 0, 0, e, 0, 0); }
    var P = faz(sec);
    function quadro(t) {
      if (!vis || document.hidden || !sec.classList.contains('open')) { roda = false; return; }
      g.clearRect(0, 0, W, H); P(g, W, H, t); requestAnimationFrame(quadro);
    }
    function liga() { if (vis && !roda && sec.classList.contains('open')) { roda = true; mede(); requestAnimationFrame(quadro); } }
    new IntersectionObserver(function (e) { vis = e[0].isIntersecting; liga(); }).observe(sec);
    new MutationObserver(liga).observe(sec, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', liga);
    addEventListener('resize', function () { if (roda) mede(); });
  }
  var R = Math.random;
  // 1a edicao: poeira dourada no por do sol, brasas e estrelas na fogueira
  var per = $('perola-galeria');
  clima(per, function (sec) {
    var a = []; for (var i = 0; i < 46; i++) a.push({ x: R(), y: R(), v: .4 + R(), r: .8 + R() * 2.2, f: R() * 6.3 });
    var est = []; for (i = 0; i < 50; i++) est.push([R(), R() * .6, .5 + R() * 1.1, R() * 6.3]);
    return function (g, W, H, t) {
      var noite = sec.classList.contains('noite'), s = t / 1000;
      if (noite) est.forEach(function (e) { g.globalAlpha = .25 + .45 * Math.abs(Math.sin(s * .7 + e[3])); g.fillStyle = '#fff'; g.beginPath(); g.arc(e[0] * W, e[1] * H, e[2], 0, 7); g.fill(); });
      a.forEach(function (p) {
        p.y -= p.v * (noite ? .0026 : .0005); if (p.y < -.03) { p.y = 1.03; p.x = R(); }
        var x = p.x * W + Math.sin(s * p.v + p.f) * 24, y = p.y * H;
        g.globalAlpha = noite ? Math.min(1, p.y * 1.3) * .9 : .45; g.fillStyle = noite ? (p.r > 1.8 ? '#FFB347' : '#FF6A2B') : '#FFE2A6';
        g.beginPath(); g.arc(x, y, noite ? p.r : p.r * 1.3, 0, 7); g.fill();
      });
      g.globalAlpha = 1;
    };
  });
  if (per) {
    var ops = [].slice.call(per.querySelectorAll('.cl-op button')), mexeu = false, tm;
    var troca = function (noite) { per.classList.toggle('noite', noite); ops.forEach(function (b, i) { b.setAttribute('aria-pressed', (i === 1) === noite); }); };
    ops.forEach(function (b, i) { b.addEventListener('click', function () { mexeu = true; troca(i === 1); }); });
    // ao abrir, o sol se poe sozinho uma vez
    new MutationObserver(function () { if (per.classList.contains('open') && !mexeu && !tm) tm = setTimeout(function () { if (!mexeu) troca(true); }, 5000); }).observe(per, { attributes: true, attributeFilter: ['class'] });
  }
  // 2a edicao: confete em movimento e as cinco estacoes acendendo no ritmo
  var cir = $('circuito-galeria');
  clima(cir, function (sec) {
    var K = ['#7a5cff', '#2fb4ff', '#ff5fb0', '#ff9a3d', '#19c39c'], a = [], li = sec.querySelectorAll('.cl-est li'), ult = -1;
    for (var i = 0; i < 38; i++) a.push({ x: R(), y: R(), v: .5 + R(), c: K[i % 5], l: 7 + R() * 11, f: R() * 6.3 });
    return function (g, W, H, t) {
      var s = t / 1000, b = Math.pow(Math.abs(Math.sin(s * 3.1)), 6), n = Math.floor(s / 1.01) % 5;
      if (n !== ult) { ult = n; li.forEach(function (e, k) { e.classList.toggle('on', k === n); }); }
      a.forEach(function (p) {
        p.y += p.v * .0016 * (1 + b); p.x += .0004 * p.v; if (p.y > 1.03) { p.y = -.03; p.x = R(); } if (p.x > 1.02) p.x = -.02;
        g.save(); g.globalAlpha = .5; g.translate(p.x * W, p.y * H); g.rotate(s * p.v + p.f); g.scale(1, Math.cos(s * 2 * p.v + p.f)); g.fillStyle = p.c; g.fillRect(-p.l / 2, -2.5, p.l, 5); g.restore();
      });
    };
  });
})();
