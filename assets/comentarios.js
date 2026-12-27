/* Comentarios do site: formulario (vai para aprovacao) e lista dos aprovados no carrossel de depoimentos. */
(function () {
  var API = window.SOUL_API;
  var trilho = document.getElementById('testiTrilho');
  var box = document.getElementById('comentarFaca');
  if (!API || !trilho) return;
  API = API.replace(/\/$/, '');

  var SVG = '<svg class="testi-quote" width="28" height="22" viewBox="0 0 32 24" fill="none"><path d="M0 24V14.4C0 6.4 5.2 1.2 12.8 0L14.4 3.6C9.6 4.8 6.8 7.6 6.4 11.6H12.8V24H0ZM17.6 24V14.4C17.6 6.4 22.8 1.2 30.4 0L32 3.6C27.2 4.8 24.4 7.6 24 11.6H30.4V24H17.6Z" fill="currentColor"/></svg>';

  // aprovados entram no carrossel
  fetch(API + '/api/comentarios').then(function (r) { return r.json(); }).then(function (j) {
    (j.itens || []).forEach(function (c) {
      if (/^pergunta an/i.test(c.nome || '')) return; // perguntas anonimas nunca aparecem no site
      var card = document.createElement('div');
      card.className = 'testi-card';
      card.innerHTML = SVG;
      var p = document.createElement('p'); p.className = 'testi-text'; p.textContent = c.texto;
      var a = document.createElement('div'); a.className = 'testi-author'; a.textContent = c.nome;
      if (c.marca || c.cargo) {
        // comentario de marca patrocinadora: cargo, marca (empresa) e edicao
        var l1 = [c.cargo, c.marca].filter(Boolean).join(' · ') + (c.empresa && c.empresa !== c.marca ? ' (' + c.empresa + ')' : '');
        var s1 = document.createElement('span'); s1.className = 'testi-cargo'; s1.textContent = l1; a.appendChild(s1);
      }
      var s = document.createElement('span'); s.className = 'testi-cargo'; s.textContent = (c.marca || c.cargo) ? 'Patrocinador · ' + c.edicao : c.edicao; a.appendChild(s);
      if (c.instagram && /^[A-Za-z0-9._]{1,30}$/.test(c.instagram)) {
        var ig = document.createElement('a'); ig.className = 'testi-cargo'; ig.href = 'https://www.instagram.com/' + c.instagram + '/'; ig.target = '_blank'; ig.rel = 'noopener nofollow'; ig.textContent = '@' + c.instagram; a.appendChild(ig);
      }
      card.appendChild(p); card.appendChild(a);
      trilho.appendChild(card);
    });
  }).catch(function () {});

  if (!box) return;
  box.hidden = false;
  var btn = box.querySelector('.cm-abrir'), form = box.querySelector('form'), ok = box.querySelector('.cm-ok'), erro = box.querySelector('.cm-erro');
  btn.addEventListener('click', function () { form.hidden = !form.hidden; if (!form.hidden) form.querySelector('input[name=nome]').focus(); });
  var enviando = false;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (enviando) return;
    erro.textContent = '';
    var val = function (n) { return form[n] ? form[n].value : ''; };
    var d = { nome: val('nome'), instagram: val('instagram'), edicao: val('edicao'), texto: val('texto'), site: val('site'), cargo: val('cargo'), marca: val('marca'), empresa: val('empresa') };
    if (form.getAttribute('data-tipo') === 'marca') d.tipo = 'marca';
    enviando = true; form.querySelector('button[type=submit]').disabled = true;
    fetch(API + '/api/comentario', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
      .then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); })
      .then(function (x) {
        if (x.j && x.j.ok) { form.hidden = true; form.reset(); btn.hidden = true; ok.hidden = false; }
        else erro.textContent = (x.j && x.j.erro) || 'Não foi possível enviar agora. Tente de novo.';
      })
      .catch(function () { erro.textContent = 'Sem conexão. Tente de novo.'; })
      .then(function () { enviando = false; form.querySelector('button[type=submit]').disabled = false; });
  });
})();
