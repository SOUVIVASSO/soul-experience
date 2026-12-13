/* Soul Experience: comentarios com aprovacao + medicao de acessos + painel de admin.
   Cloudflare Worker + D1. Segredo: ADMIN_PASSWORD (wrangler secret put ADMIN_PASSWORD). */

const ORIGENS = [
  'https://soulexperience.vivasso.com.br',
  'http://localhost:8765',
];
const EDICOES = ['1ª edição · Pérola Tropical', '2ª edição · Circuito das Estações', 'Ainda não participei'];
const DIA = 86400000;

const enc = new TextEncoder();

function cors(req) {
  const o = req.headers.get('Origin') || '';
  const ok = ORIGENS.includes(o);
  return {
    'Access-Control-Allow-Origin': ok ? o : ORIGENS[0],
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}
function json(req, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(req), ...extra },
  });
}

async function sha(txt) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(txt));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
async function hmac(chave, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const s = await crypto.subtle.sign('HMAC', k, enc.encode(msg));
  return [...new Uint8Array(s)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function igual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function limpa(s, max) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}
function ipDe(req) { return req.headers.get('CF-Connecting-IP') || '0'; }

async function limite(env, chave, max, janelaMs) {
  const agora = Date.now();
  await env.DB.prepare('DELETE FROM limites WHERE ts < ?').bind(agora - 2 * DIA).run();
  const r = await env.DB.prepare('SELECT COUNT(*) n FROM limites WHERE chave=? AND ts>?').bind(chave, agora - janelaMs).first();
  if (r && r.n >= max) return false;
  await env.DB.prepare('INSERT INTO limites (chave, ts) VALUES (?,?)').bind(chave, agora).run();
  return true;
}

/* ---------- sessao do admin (cookie assinado) ---------- */
async function criaToken(env) {
  const exp = Date.now() + 12 * 3600 * 1000;
  const sig = await hmac(env.ADMIN_PASSWORD + '|sessao', String(exp));
  return exp + '.' + sig;
}
async function tokenValido(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const c = req.headers.get('Cookie') || '';
  const m = c.match(/(?:^|;\s*)adm=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const esperado = await hmac(env.ADMIN_PASSWORD + '|sessao', exp);
  return igual(esperado, sig);
}

/* ---------- Microsoft Clarity (Data Export API) ---------- */
async function buscaClarity(env) {
  if (!env.CLARITY_TOKEN) return { ok: false, erro: 'Token do Clarity não configurado.' };
  const r = await fetch('https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1', {
    headers: { Authorization: 'Bearer ' + env.CLARITY_TOKEN, 'Content-Type': 'application/json' },
  });
  if (!r.ok) return { ok: false, erro: 'Clarity respondeu ' + r.status + (r.status === 429 ? ' (limite diário de consultas)' : '') };
  const dados = await r.json();
  const dia = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  await env.DB.prepare('INSERT INTO clarity (dia, json, criado) VALUES (?,?,?) ON CONFLICT(dia) DO UPDATE SET json=excluded.json, criado=excluded.criado').bind(dia, JSON.stringify(dados), Date.now()).run();
  return { ok: true, dia };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(buscaClarity(env).catch(() => {}));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

    try {
      /* ======== publico ======== */
      if (p === '/api/comentarios' && req.method === 'GET') {
        const r = await env.DB.prepare("SELECT nome, edicao, texto FROM comentarios WHERE status='aprovado' ORDER BY criado DESC LIMIT 60").all();
        return json(req, { itens: r.results || [] }, 200, { 'Cache-Control': 'public, max-age=60' });
      }

      if (p === '/api/comentario' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        if (b.site) return json(req, { ok: true }); // isca anti-robo
        const nome = limpa(b.nome, 60);
        const edicao = limpa(b.edicao, 60);
        const texto = limpa(b.texto, 600);
        if (nome.length < 2) return json(req, { erro: 'Digite seu nome.' }, 400);
        if (!EDICOES.includes(edicao)) return json(req, { erro: 'Escolha a edição.' }, 400);
        if (texto.length < 10) return json(req, { erro: 'Escreva um pouco mais no comentário.' }, 400);
        const chave = 'c:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 3, 3600000))) return json(req, { erro: 'Muitos envios. Tente de novo mais tarde.' }, 429);
        await env.DB.prepare("INSERT INTO comentarios (nome, edicao, texto, status, criado) VALUES (?,?,?, 'pendente', ?)").bind(nome, edicao, texto, Date.now()).run();
        return json(req, { ok: true });
      }

      if (p === '/api/e' && req.method === 'POST') {
        const b = await req.json().catch(() => ({}));
        const itens = Array.isArray(b.e) ? b.e.slice(0, 20) : [];
        const sid = limpa(b.sid, 40);
        if (!sid || !itens.length) return json(req, { ok: true });
        const chave = 'e:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 400, 3600000))) return json(req, { ok: true });
        const pais = (req.cf && req.cf.country) || '';
        const cidade = (req.cf && req.cf.city) || '';
        const disp = limpa(b.d, 10);
        const ref = limpa(b.ref, 80);
        const stmts = itens
          .map((e) => ({ tipo: limpa(e.t, 10), rotulo: limpa(e.r, 60), caminho: limpa(e.c, 80), dur: Math.min(Math.max(parseInt(e.d, 10) || 0, 0), 1800000) }))
          .filter((e) => ['pv', 'secao', 'clique', 'tempo'].includes(e.tipo))
          .map((e) => env.DB.prepare('INSERT INTO eventos (ts, sid, tipo, rotulo, caminho, ref, disp, pais, cidade, dur) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(Date.now(), sid, e.tipo, e.rotulo, e.caminho, ref, disp, pais, cidade, e.dur));
        if (stmts.length) await env.DB.batch(stmts);
        return json(req, { ok: true });
      }

      /* ======== admin ======== */
      if (p === '/admin' || p === '/admin/') {
        return new Response(PAINEL, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' } });
      }

      if (p === '/admin/login' && req.method === 'POST') {
        if (!env.ADMIN_PASSWORD) return json(req, { erro: 'Senha de admin não configurada.' }, 500);
        const chave = 'l:' + (await sha(ipDe(req)));
        if (!(await limite(env, chave, 8, 900000))) return json(req, { erro: 'Muitas tentativas. Espere alguns minutos.' }, 429);
        const b = await req.json().catch(() => ({}));
        const a = await sha(String(b.senha || ''));
        const z = await sha(env.ADMIN_PASSWORD);
        if (!igual(a, z)) return json(req, { erro: 'Senha incorreta.' }, 401);
        const t = await criaToken(env);
        return json(req, { ok: true }, 200, { 'Set-Cookie': `adm=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200` });
      }
      if (p === '/admin/sair' && req.method === 'POST') {
        return json(req, { ok: true }, 200, { 'Set-Cookie': 'adm=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0' });
      }

      if (p.startsWith('/admin/api/')) {
        if (!(await tokenValido(req, env))) return json(req, { erro: 'Não autorizado.' }, 401);

        if (p === '/admin/api/comentarios' && req.method === 'GET') {
          const st = ['pendente', 'aprovado', 'rejeitado'].includes(url.searchParams.get('s')) ? url.searchParams.get('s') : 'pendente';
          const r = await env.DB.prepare('SELECT id, nome, edicao, texto, status, criado FROM comentarios WHERE status=? ORDER BY criado DESC LIMIT 200').bind(st).all();
          const c = await env.DB.prepare('SELECT status, COUNT(*) n FROM comentarios GROUP BY status').all();
          return json(req, { itens: r.results || [], contagem: c.results || [] });
        }

        const m = p.match(/^\/admin\/api\/comentarios\/(\d+)$/);
        if (m && req.method === 'POST') {
          const id = Number(m[1]);
          const b = await req.json().catch(() => ({}));
          if (b.acao === 'aprovar') await env.DB.prepare("UPDATE comentarios SET status='aprovado' WHERE id=?").bind(id).run();
          else if (b.acao === 'rejeitar') await env.DB.prepare("UPDATE comentarios SET status='rejeitado' WHERE id=?").bind(id).run();
          else if (b.acao === 'pendente') await env.DB.prepare("UPDATE comentarios SET status='pendente' WHERE id=?").bind(id).run();
          else if (b.acao === 'apagar') await env.DB.prepare('DELETE FROM comentarios WHERE id=?').bind(id).run();
          else if (b.acao === 'editar') {
            const nome = limpa(b.nome, 60), texto = limpa(b.texto, 600);
            if (nome.length < 2 || texto.length < 3) return json(req, { erro: 'Texto muito curto.' }, 400);
            await env.DB.prepare('UPDATE comentarios SET nome=?, texto=? WHERE id=?').bind(nome, texto, id).run();
          } else return json(req, { erro: 'Ação inválida.' }, 400);
          return json(req, { ok: true });
        }

        if (p === '/admin/api/clarity' && req.method === 'GET') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS clarity (dia TEXT PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await env.DB.prepare('SELECT dia, json, criado FROM clarity ORDER BY dia DESC LIMIT 30').all();
          return json(req, { configurado: !!env.CLARITY_TOKEN, itens: (r.results || []).map((x) => ({ dia: x.dia, criado: x.criado, dados: JSON.parse(x.json) })) });
        }
        if (p === '/admin/api/clarity/atualizar' && req.method === 'POST') {
          await env.DB.prepare('CREATE TABLE IF NOT EXISTS clarity (dia TEXT PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL)').run();
          const r = await buscaClarity(env);
          return json(req, r, r.ok ? 200 : 502);
        }

        if (p === '/admin/api/stats' && req.method === 'GET') {
          const dias = [1, 7, 30, 90].includes(Number(url.searchParams.get('d'))) ? Number(url.searchParams.get('d')) : 7;
          const desde = Date.now() - dias * DIA;
          const q = (sql, ...a) => env.DB.prepare(sql).bind(desde, ...a).all().then((r) => r.results || []);
          const [tot, porDia, secoes, cliques, origens, disp, cidades, tempo, paginas] = await Promise.all([
            q("SELECT COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=?"),
            q("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', '-3 hours') dia, COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY dia ORDER BY dia"),
            q("SELECT rotulo, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='secao' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT rotulo, COUNT(*) n FROM eventos WHERE tipo='clique' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT CASE WHEN ref='' OR ref IS NULL THEN 'direto' ELSE ref END r, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY r ORDER BY n DESC LIMIT 12"),
            q("SELECT disp, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY disp ORDER BY n DESC"),
            q("SELECT TRIM(COALESCE(cidade,'') || ' ' || COALESCE(pais,'')) lugar, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY lugar ORDER BY n DESC LIMIT 12"),
            q("SELECT AVG(dur) media FROM eventos WHERE tipo='tempo' AND dur>3000 AND ts>=?"),
            q("SELECT caminho, COUNT(*) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY caminho ORDER BY n DESC LIMIT 8"),
          ]);
          const agora = await env.DB.prepare("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE ts>=?").bind(Date.now() - 5 * 60000).first();
          return json(req, { dias, total: tot[0] || {}, porDia, secoes, cliques, origens, disp, cidades, tempoMedioMs: (tempo[0] && tempo[0].media) || 0, paginas, agora: (agora && agora.n) || 0 });
        }
        return json(req, { erro: 'Não encontrado.' }, 404);
      }

      return new Response('Soul Experience', { status: 200 });
    } catch (e) {
      return json(req, { erro: 'Erro interno.' }, 500);
    }
  },
};

/* ---------- painel de admin (pagina unica) ---------- */
const PAINEL = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Admin · Soul Experience</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#FBF3EC;color:#2A0C14;font:15px/1.5 system-ui,Segoe UI,Arial,sans-serif}
header{background:#3D0816;color:#fff;padding:14px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header h1{font-size:17px;margin:0;flex:1}
header button,.btn{border:0;border-radius:999px;padding:9px 16px;font:inherit;font-size:13px;font-weight:700;cursor:pointer;background:#7A1A38;color:#fff}
.btn.sec{background:#F1E1DC;color:#2A0C14}.btn.ruim{background:#a1262b}
main{max-width:1080px;margin:0 auto;padding:20px}
.tabs{display:flex;gap:8px;margin-bottom:18px;flex-wrap:wrap}
.tabs button{border:1px solid #d9c4bd;background:#fff;border-radius:999px;padding:9px 16px;font:inherit;font-size:14px;cursor:pointer}
.tabs button.on{background:#7A1A38;color:#fff;border-color:#7A1A38}
.card{background:#fff;border:1px solid #ecdcd5;border-radius:16px;padding:16px 18px;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px}
.kpi b{display:block;font-size:28px;color:#7A1A38}.kpi span{font-size:13px;color:#7A5A60}
h2{font-size:16px;margin:0 0 10px}
table{width:100%;border-collapse:collapse;font-size:14px}td,th{padding:6px 4px;border-bottom:1px solid #f1e6e0;text-align:left}
.bar{height:8px;background:#C23A5E;border-radius:4px;min-width:2px}
.col2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.com{border-left:4px solid #C23A5E}.com small{color:#7A5A60}.com textarea,.com input{width:100%;font:inherit;padding:8px;border:1px solid #d9c4bd;border-radius:8px;margin:4px 0}
.acoes{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
#login{max-width:340px;margin:12vh auto;text-align:center}#login input{width:100%;padding:12px;border:1px solid #d9c4bd;border-radius:10px;font:inherit;margin:10px 0}
#erro{color:#a1262b;min-height:20px;font-size:14px}.vazio{color:#7A5A60;padding:10px 0}
select{font:inherit;padding:8px;border-radius:8px;border:1px solid #d9c4bd}
#t-cla{font-family:"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;color:#323130;background:#faf9f8;margin:-4px -8px;padding:18px 16px 24px;border-radius:6px}
#t-cla .cl-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}
#t-cla .cl-top h1{font-size:20px;font-weight:600;margin:0;flex:1;color:#201f1e}
#t-cla .cl-btn{border:1px solid #8a8886;background:#fff;color:#323130;border-radius:2px;padding:6px 14px;font:inherit;font-size:14px;cursor:pointer;text-decoration:none;display:inline-block}
#t-cla .cl-btn.pri{background:#0078d4;border-color:#0078d4;color:#fff;font-weight:600}
#t-cla .cl-btn:hover{filter:brightness(.95)}
#t-cla .cl-sub{font-size:12.5px;color:#605e5c;margin:0 0 16px}
#t-cla h3{font-size:14px;font-weight:600;margin:20px 0 10px;color:#201f1e}
#t-cla .cl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
#t-cla .cl-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:12px}
#t-cla .cl-card{background:#fff;border:1px solid #e1dfdd;border-radius:4px;padding:14px 16px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
#t-cla .cl-card .l{font-size:13px;color:#605e5c;margin-bottom:6px}
#t-cla .cl-card .v{font-size:30px;font-weight:600;color:#201f1e;line-height:1.1}
#t-cla .cl-card .s{font-size:12px;color:#605e5c;margin-top:4px}
#t-cla .cl-ins .v{color:#0078d4}
#t-cla .cl-trilho{height:6px;background:#edebe9;border-radius:3px;margin-top:10px;overflow:hidden}
#t-cla .cl-trilho i{display:block;height:100%;background:#0078d4}
#t-cla .cl-card h4{font-size:14px;font-weight:600;margin:0 0 10px;color:#201f1e}
#t-cla .cl-row{display:grid;grid-template-columns:minmax(0,1fr) 38% 38px;gap:10px;align-items:center;padding:5px 0;font-size:13.5px;border-top:1px solid #f3f2f1}
#t-cla .cl-row:first-of-type{border-top:0}
#t-cla .cl-row span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#t-cla .cl-row .b{height:8px;background:#edebe9;border-radius:2px;overflow:hidden}
#t-cla .cl-row .b i{display:block;height:100%;background:#0078d4}
#t-cla .cl-row b{text-align:right;font-weight:600}
#t-cla .cl-vazio{padding:14px;background:#fff;border:1px solid #e1dfdd;border-radius:4px;color:#605e5c}

</style></head><body>
<div id="login" class="card" hidden><h2>Admin · Soul Experience</h2><input id="senha" type="password" placeholder="Senha" autocomplete="current-password"><div id="erro"></div><button class="btn" id="entrar">Entrar</button></div>
<div id="app" hidden>
<header><h1>Admin · Soul Experience</h1><span id="agora" style="font-size:13px"></span><button id="sair">Sair</button></header>
<main>
<div class="tabs"><button data-t="com" class="on">Comentários <span id="nPend"></span></button><button data-t="acc">Acessos</button><button data-t="cla">Clarity</button></div>
<section id="t-com"></section><section id="t-acc" hidden></section><section id="t-cla" hidden></section>
</main></div>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(u,o){const r=await fetch(u,Object.assign({credentials:'same-origin'},o||{}));if(r.status===401){mostraLogin();throw new Error('401');}return r.json();}
function mostraLogin(){$('#app').hidden=true;$('#login').hidden=false;}
$('#entrar').onclick=async()=>{const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({senha:$('#senha').value})});const j=await r.json();if(j.ok){location.reload();}else $('#erro').textContent=j.erro||'Erro';};
$('#senha').onkeydown=e=>{if(e.key==='Enter')$('#entrar').click();};
$('#sair').onclick=async()=>{await fetch('/admin/sair',{method:'POST'});location.reload();};
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));$('#t-com').hidden=b.dataset.t!=='com';$('#t-acc').hidden=b.dataset.t!=='acc';$('#t-cla').hidden=b.dataset.t!=='cla';if(b.dataset.t==='acc')acessos();else if(b.dataset.t==='cla')clarity();else comentarios();});
let filtro='pendente';
async function comentarios(){
  const j=await api('/admin/api/comentarios?s='+filtro);
  const c=Object.fromEntries((j.contagem||[]).map(x=>[x.status,x.n]));
  $('#nPend').textContent=c.pendente?'('+c.pendente+')':'';
  let h='<div class="tabs">'+['pendente','aprovado','rejeitado'].map(s=>'<button data-s="'+s+'" class="'+(s===filtro?'on':'')+'">'+({pendente:'Pendentes',aprovado:'Aprovados',rejeitado:'Rejeitados'}[s])+' ('+(c[s]||0)+')</button>').join('')+'</div>';
  if(!j.itens.length)h+='<div class="vazio">Nenhum comentário aqui.</div>';
  j.itens.forEach(x=>{h+='<div class="card com" data-id="'+x.id+'"><small>'+esc(new Date(x.criado).toLocaleString('pt-BR'))+' · '+esc(x.edicao)+'</small><input class="n" value="'+esc(x.nome)+'"><textarea class="t" rows="3">'+esc(x.texto)+'</textarea><div class="acoes">'+
    (x.status!=='aprovado'?'<button class="btn" data-a="aprovar">Aprovar e publicar</button>':'<button class="btn sec" data-a="pendente">Tirar do ar</button>')+
    '<button class="btn sec" data-a="editar">Salvar edição</button>'+(x.status!=='rejeitado'?'<button class="btn sec" data-a="rejeitar">Rejeitar</button>':'')+'<button class="btn ruim" data-a="apagar">Apagar</button></div></div>';});
  $('#t-com').innerHTML=h;
  $('#t-com').querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{filtro=b.dataset.s;comentarios();});
  $('#t-com').querySelectorAll('.card .acoes button').forEach(b=>b.onclick=async()=>{
    const card=b.closest('.card');const a=b.dataset.a;
    if(a==='apagar'&&!confirm('Apagar de vez este comentário?'))return;
    await api('/admin/api/comentarios/'+card.dataset.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:a,nome:card.querySelector('.n').value,texto:card.querySelector('.t').value})});
    comentarios();});
}
let dias=7;
function tabela(rows,k,v,vazio){if(!rows.length)return '<div class="vazio">'+(vazio||'Sem dados ainda.')+'</div>';const m=Math.max(...rows.map(r=>r[v]))||1;return '<table>'+rows.map(r=>'<tr><td>'+esc(r[k]||'(vazio)')+'</td><td style="width:40%"><div class="bar" style="width:'+Math.round(r[v]/m*100)+'%"></div></td><td style="width:52px;text-align:right"><b>'+r[v]+'</b></td></tr>').join('')+'</table>';}
async function acessos(){
  const j=await api('/admin/api/stats?d='+dias);
  $('#agora').textContent=j.agora?j.agora+' no site agora':'';
  const seg=Math.round((j.tempoMedioMs||0)/1000);const tm=seg?Math.floor(seg/60)+'min '+(seg%60)+'s':'-';
  const dd=({1:'Últimas 24 horas',7:'Últimos 7 dias',30:'Últimos 30 dias',90:'Últimos 90 dias'});
  let h='<div style="margin-bottom:12px"><select id="selD">'+[1,7,30,90].map(d=>'<option value="'+d+'"'+(d===dias?' selected':'')+'>'+dd[d]+'</option>').join('')+'</select></div>';
  h+='<div class="grid"><div class="card kpi"><b>'+(j.total.visitantes||0)+'</b><span>visitantes</span></div><div class="card kpi"><b>'+(j.total.pv||0)+'</b><span>visualizações de página</span></div><div class="card kpi"><b>'+tm+'</b><span>tempo médio no site</span></div></div>';
  h+='<div class="card"><h2>Visitantes por dia</h2>'+tabela(j.porDia.map(x=>({d:x.dia.slice(8)+'/'+x.dia.slice(5,7),n:x.visitantes})),'d','n')+'</div>';
  h+='<div class="col2"><div class="card"><h2>Seções mais vistas (quantas pessoas chegaram até lá)</h2>'+tabela(j.secoes,'rotulo','n')+'</div><div class="card"><h2>Cliques</h2>'+tabela(j.cliques,'rotulo','n')+'</div><div class="card"><h2>De onde vêm</h2>'+tabela(j.origens,'r','n')+'</div><div class="card"><h2>Aparelho</h2>'+tabela(j.disp,'disp','n')+'</div><div class="card"><h2>Cidades</h2>'+tabela(j.cidades,'lugar','n')+'</div><div class="card"><h2>Páginas</h2>'+tabela(j.paginas,'caminho','n')+'</div></div>';
  $('#t-acc').innerHTML=h;$('#selD').onchange=e=>{dias=Number(e.target.value);acessos();};
}

const NOMES_CLA={Traffic:'Visitas',EngagementTime:'Tempo no site',ScrollDepth:'Rolagem da página',DeadClickCount:'Cliques que não fazem nada',RageClickCount:'Cliques de raiva (vários seguidos)',QuickbackClick:'Voltou logo (saiu rápido)',ExcessiveScroll:'Rolagem excessiva',ScriptErrorCount:'Erros de script',ErrorClickCount:'Cliques que dão erro',PopularPages:'Páginas mais vistas',PageTitle:'Páginas (título)',Browser:'Navegador',Device:'Aparelho',OS:'Sistema',Country:'País',Source:'Origem',Medium:'Meio',Campaign:'Campanha',Channel:'Canal',ReferrerUrl:'Site de origem'};
const SEM_BOT=['Traffic','EngagementTime','ScrollDepth'];
function dur(s){s=Math.round(s||0);return s>=60?Math.floor(s/60)+'min '+(s%60)+'s':s+'s';}
function kpi(v,l,s){return '<div class="cl-card"><div class="l">'+esc(l)+'</div><div class="v">'+esc(v)+'</div>'+(s?'<div class="s">'+esc(s)+'</div>':'')+'</div>';}
function mapaCla(d){const m={};d.forEach(x=>{m[x.metricName]=(x.information||[])});return m;}
function resumoCla(d){
  const m=mapaCla(d),tr=(m.Traffic||[])[0]||{},en=(m.EngagementTime||[])[0]||{},sc=(m.ScrollDepth||[])[0]||{};
  const ses=Number(tr.totalSessionCount)||0;
  return '<div class="cl-grid">'+kpi(ses,'Sessões',(tr.totalBotSessionCount?tr.totalBotSessionCount+' de robôs':'sem robôs'))+kpi(tr.distinctUserCount||0,'Usuários únicos')+kpi(tr.pagesPerSessionPercentage?Number(tr.pagesPerSessionPercentage).toFixed(2).replace('.',','):'-','Páginas por sessão')+kpi(sc.averageScrollDepth?Number(sc.averageScrollDepth).toFixed(1).replace('.',',')+'%':'-','Profundidade de rolagem')+kpi(ses?dur(Number(en.totalTime)/ses):'-','Tempo médio por sessão')+kpi(ses?dur(Number(en.activeTime)/ses):'-','Tempo ativo por sessão')+'</div>';
}
function problemasCla(d){
  const m=mapaCla(d);const itens=['DeadClickCount','RageClickCount','ErrorClickCount','QuickbackClick','ExcessiveScroll','ScriptErrorCount'].filter(k=>m[k]);
  if(!itens.length)return '';
  return '<h3>Insights</h3><div class="cl-grid">'+itens.map(k=>{const i=(m[k]||[])[0]||{};const pct=Number(i.sessionsWithMetricPercentage)||0;const n=Math.round((Number(i.sessionsCount)||0)*pct/100);return '<div class="cl-card cl-ins"><div class="l">'+esc(NOMES_CLA[k]||k)+'</div><div class="v">'+pct.toFixed(1).replace('.',',')+'%</div><div class="s">'+n+' sessões</div><div class="cl-trilho"><i style="width:'+Math.min(100,Math.round(pct))+'%"></i></div></div>';}).join('')+'</div>';
}
function listaCla(d){
  const m=mapaCla(d);let h='';
  ['PopularPages','ReferrerUrl','Country','Device','Browser','OS','Source','Medium','Channel','Campaign','PageTitle'].forEach(k=>{
    const info=m[k];if(!info||!info.length)return;
    const rows=info.map(i=>({n:i.name||i.url||i.pageTitle||'(vazio)',v:Number(i.sessionsCount!=null?i.sessionsCount:i.visitsCount)||0})).sort((a,b)=>b.v-a.v).slice(0,10);
    const mx=Math.max(...rows.map(r=>r.v))||1;
    h+='<div class="cl-card"><h4>'+esc(NOMES_CLA[k]||k)+'</h4>'+rows.map(r=>'<div class="cl-row"><span class="n" title="'+esc(r.n)+'">'+esc(r.n)+'</span><div class="b"><i style="width:'+Math.round(r.v/mx*100)+'%"></i></div><b>'+r.v+'</b></div>').join('')+'</div>';
  });
  return h?'<h3>Detalhes</h3><div class="cl-grid2">'+h+'</div>':'';
}
async function clarity(){
  const j=await api('/admin/api/clarity');
  let h='<div class="cl-top"><h1>Painel do Clarity</h1><a class="cl-btn" href="https://clarity.microsoft.com" target="_blank" rel="noopener">Abrir o Clarity (gravações e mapas de calor)</a><button class="cl-btn pri" id="cAtu">Atualizar agora</button></div><p class="cl-sub"><span id="cMsg"></span></p>';
  if(!j.itens.length&&!j.configurado)h+='<div class="cl-vazio">O token do Clarity ainda não foi configurado no servidor.</div>';
  else if(!j.itens.length)h+='<div class="cl-vazio">Ainda não há dados do Clarity guardados. Clique em Atualizar agora. O servidor também busca sozinho todo dia de manhã.</div>';
  else{const u=j.itens[0];h=h.replace('<span id="cMsg"></span>','Dados de '+esc(u.dia.split('-').reverse().join('/'))+' (últimas 24 horas do Clarity) · '+j.itens.length+' dia(s) de histórico guardado. <span id="cMsg"></span>')+resumoCla(u.dados)+problemasCla(u.dados)+listaCla(u.dados);}
  $('#t-cla').innerHTML=h;
  $('#cAtu').onclick=async()=>{$('#cMsg').textContent='Buscando...';try{const r=await fetch('/admin/api/clarity/atualizar',{method:'POST',credentials:'same-origin'});const x=await r.json();if(x.ok)clarity();else $('#cMsg').textContent=x.erro||'Erro';}catch(e){$('#cMsg').textContent='Erro';}};
}
(async()=>{try{await api('/admin/api/comentarios?s=pendente');$('#app').hidden=false;comentarios();}catch(e){mostraLogin();}})();
</script></body></html>`;
