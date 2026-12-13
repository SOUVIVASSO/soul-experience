var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// src/index.js
var ORIGENS = [
  "https://soulexperience.vivasso.com.br",
  "http://localhost:8765"
];
var EDICOES = ["1\xAA edi\xE7\xE3o \xB7 P\xE9rola Tropical", "2\xAA edi\xE7\xE3o \xB7 Circuito das Esta\xE7\xF5es", "Ainda n\xE3o participei"];
var DIA = 864e5;
var enc = new TextEncoder();
function cors(req) {
  const o = req.headers.get("Origin") || "";
  const ok = ORIGENS.includes(o);
  return {
    "Access-Control-Allow-Origin": ok ? o : ORIGENS[0],
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin"
  };
}
__name(cors, "cors");
function json(req, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(req), ...extra }
  });
}
__name(json, "json");
async function sha(txt) {
  const b = await crypto.subtle.digest("SHA-256", enc.encode(txt));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
__name(sha, "sha");
async function hmac(chave, msg) {
  const k = await crypto.subtle.importKey("raw", enc.encode(chave), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, enc.encode(msg));
  return [...new Uint8Array(s)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
__name(hmac, "hmac");
function igual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
__name(igual, "igual");
function limpa(s, max) {
  return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
__name(limpa, "limpa");
function ipDe(req) {
  return req.headers.get("CF-Connecting-IP") || "0";
}
__name(ipDe, "ipDe");
async function limite(env, chave, max, janelaMs) {
  const agora = Date.now();
  await env.DB.prepare("DELETE FROM limites WHERE ts < ?").bind(agora - 2 * DIA).run();
  const r = await env.DB.prepare("SELECT COUNT(*) n FROM limites WHERE chave=? AND ts>?").bind(chave, agora - janelaMs).first();
  if (r && r.n >= max) return false;
  await env.DB.prepare("INSERT INTO limites (chave, ts) VALUES (?,?)").bind(chave, agora).run();
  return true;
}
__name(limite, "limite");
async function criaToken(env) {
  const exp = Date.now() + 12 * 3600 * 1e3;
  const sig = await hmac(env.ADMIN_PASSWORD + "|sessao", String(exp));
  return exp + "." + sig;
}
__name(criaToken, "criaToken");
async function tokenValido(req, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const c = req.headers.get("Cookie") || "";
  const m = c.match(/(?:^|;\s*)adm=([^;]+)/);
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const esperado = await hmac(env.ADMIN_PASSWORD + "|sessao", exp);
  return igual(esperado, sig);
}
__name(tokenValido, "tokenValido");
var src_default = {
  async fetch(req, env) {
    const url = new URL(req.url);
    const p = url.pathname;
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    try {
      if (p === "/api/comentarios" && req.method === "GET") {
        const r = await env.DB.prepare("SELECT nome, edicao, texto FROM comentarios WHERE status='aprovado' ORDER BY criado DESC LIMIT 60").all();
        return json(req, { itens: r.results || [] }, 200, { "Cache-Control": "public, max-age=60" });
      }
      if (p === "/api/comentario" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        if (b.site) return json(req, { ok: true });
        const nome = limpa(b.nome, 60);
        const edicao = limpa(b.edicao, 60);
        const texto = limpa(b.texto, 600);
        if (nome.length < 2) return json(req, { erro: "Digite seu nome." }, 400);
        if (!EDICOES.includes(edicao)) return json(req, { erro: "Escolha a edi\xE7\xE3o." }, 400);
        if (texto.length < 10) return json(req, { erro: "Escreva um pouco mais no coment\xE1rio." }, 400);
        const chave = "c:" + await sha(ipDe(req));
        if (!await limite(env, chave, 3, 36e5)) return json(req, { erro: "Muitos envios. Tente de novo mais tarde." }, 429);
        await env.DB.prepare("INSERT INTO comentarios (nome, edicao, texto, status, criado) VALUES (?,?,?, 'pendente', ?)").bind(nome, edicao, texto, Date.now()).run();
        return json(req, { ok: true });
      }
      if (p === "/api/e" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const itens = Array.isArray(b.e) ? b.e.slice(0, 20) : [];
        const sid = limpa(b.sid, 40);
        if (!sid || !itens.length) return json(req, { ok: true });
        const chave = "e:" + await sha(ipDe(req));
        if (!await limite(env, chave, 400, 36e5)) return json(req, { ok: true });
        const pais = req.cf && req.cf.country || "";
        const cidade = req.cf && req.cf.city || "";
        const disp = limpa(b.d, 10);
        const ref = limpa(b.ref, 80);
        const stmts = itens.map((e) => ({ tipo: limpa(e.t, 10), rotulo: limpa(e.r, 60), caminho: limpa(e.c, 80), dur: Math.min(Math.max(parseInt(e.d, 10) || 0, 0), 18e5) })).filter((e) => ["pv", "secao", "clique", "tempo"].includes(e.tipo)).map((e) => env.DB.prepare("INSERT INTO eventos (ts, sid, tipo, rotulo, caminho, ref, disp, pais, cidade, dur) VALUES (?,?,?,?,?,?,?,?,?,?)").bind(Date.now(), sid, e.tipo, e.rotulo, e.caminho, ref, disp, pais, cidade, e.dur));
        if (stmts.length) await env.DB.batch(stmts);
        return json(req, { ok: true });
      }
      if (p === "/admin" || p === "/admin/") {
        return new Response(PAINEL, { headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex", "Cache-Control": "no-store" } });
      }
      if (p === "/admin/login" && req.method === "POST") {
        if (!env.ADMIN_PASSWORD) return json(req, { erro: "Senha de admin n\xE3o configurada." }, 500);
        const chave = "l:" + await sha(ipDe(req));
        if (!await limite(env, chave, 8, 9e5)) return json(req, { erro: "Muitas tentativas. Espere alguns minutos." }, 429);
        const b = await req.json().catch(() => ({}));
        const a = await sha(String(b.senha || ""));
        const z = await sha(env.ADMIN_PASSWORD);
        if (!igual(a, z)) return json(req, { erro: "Senha incorreta." }, 401);
        const t = await criaToken(env);
        return json(req, { ok: true }, 200, { "Set-Cookie": `adm=${t}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200` });
      }
      if (p === "/admin/sair" && req.method === "POST") {
        return json(req, { ok: true }, 200, { "Set-Cookie": "adm=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" });
      }
      if (p.startsWith("/admin/api/")) {
        if (!await tokenValido(req, env)) return json(req, { erro: "N\xE3o autorizado." }, 401);
        if (p === "/admin/api/comentarios" && req.method === "GET") {
          const st = ["pendente", "aprovado", "rejeitado"].includes(url.searchParams.get("s")) ? url.searchParams.get("s") : "pendente";
          const r = await env.DB.prepare("SELECT id, nome, edicao, texto, status, criado FROM comentarios WHERE status=? ORDER BY criado DESC LIMIT 200").bind(st).all();
          const c = await env.DB.prepare("SELECT status, COUNT(*) n FROM comentarios GROUP BY status").all();
          return json(req, { itens: r.results || [], contagem: c.results || [] });
        }
        const m = p.match(/^\/admin\/api\/comentarios\/(\d+)$/);
        if (m && req.method === "POST") {
          const id = Number(m[1]);
          const b = await req.json().catch(() => ({}));
          if (b.acao === "aprovar") await env.DB.prepare("UPDATE comentarios SET status='aprovado' WHERE id=?").bind(id).run();
          else if (b.acao === "rejeitar") await env.DB.prepare("UPDATE comentarios SET status='rejeitado' WHERE id=?").bind(id).run();
          else if (b.acao === "pendente") await env.DB.prepare("UPDATE comentarios SET status='pendente' WHERE id=?").bind(id).run();
          else if (b.acao === "apagar") await env.DB.prepare("DELETE FROM comentarios WHERE id=?").bind(id).run();
          else if (b.acao === "editar") {
            const nome = limpa(b.nome, 60), texto = limpa(b.texto, 600);
            if (nome.length < 2 || texto.length < 3) return json(req, { erro: "Texto muito curto." }, 400);
            await env.DB.prepare("UPDATE comentarios SET nome=?, texto=? WHERE id=?").bind(nome, texto, id).run();
          } else return json(req, { erro: "A\xE7\xE3o inv\xE1lida." }, 400);
          return json(req, { ok: true });
        }
        if (p === "/admin/api/stats" && req.method === "GET") {
          const dias = [1, 7, 30, 90].includes(Number(url.searchParams.get("d"))) ? Number(url.searchParams.get("d")) : 7;
          const desde = Date.now() - dias * DIA;
          const q = /* @__PURE__ */ __name((sql, ...a) => env.DB.prepare(sql).bind(desde, ...a).all().then((r) => r.results || []), "q");
          const [tot, porDia, secoes, cliques, origens, disp, cidades, tempo, paginas] = await Promise.all([
            q("SELECT COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=?"),
            q("SELECT strftime('%Y-%m-%d', ts/1000, 'unixepoch', '-3 hours') dia, COUNT(*) pv, COUNT(DISTINCT sid) visitantes FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY dia ORDER BY dia"),
            q("SELECT rotulo, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='secao' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT rotulo, COUNT(*) n FROM eventos WHERE tipo='clique' AND ts>=? GROUP BY rotulo ORDER BY n DESC LIMIT 20"),
            q("SELECT CASE WHEN ref='' OR ref IS NULL THEN 'direto' ELSE ref END r, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY r ORDER BY n DESC LIMIT 12"),
            q("SELECT disp, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY disp ORDER BY n DESC"),
            q("SELECT TRIM(COALESCE(cidade,'') || ' ' || COALESCE(pais,'')) lugar, COUNT(DISTINCT sid) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY lugar ORDER BY n DESC LIMIT 12"),
            q("SELECT AVG(dur) media FROM eventos WHERE tipo='tempo' AND dur>3000 AND ts>=?"),
            q("SELECT caminho, COUNT(*) n FROM eventos WHERE tipo='pv' AND ts>=? GROUP BY caminho ORDER BY n DESC LIMIT 8")
          ]);
          const agora = await env.DB.prepare("SELECT COUNT(DISTINCT sid) n FROM eventos WHERE ts>=?").bind(Date.now() - 5 * 6e4).first();
          return json(req, { dias, total: tot[0] || {}, porDia, secoes, cliques, origens, disp, cidades, tempoMedioMs: tempo[0] && tempo[0].media || 0, paginas, agora: agora && agora.n || 0 });
        }
        return json(req, { erro: "N\xE3o encontrado." }, 404);
      }
      return new Response("Soul Experience", { status: 200 });
    } catch (e) {
      return json(req, { erro: "Erro interno." }, 500);
    }
  }
};
var PAINEL = `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Admin \xB7 Soul Experience</title>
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
</style></head><body>
<div id="login" class="card" hidden><h2>Admin \xB7 Soul Experience</h2><input id="senha" type="password" placeholder="Senha" autocomplete="current-password"><div id="erro"></div><button class="btn" id="entrar">Entrar</button></div>
<div id="app" hidden>
<header><h1>Admin \xB7 Soul Experience</h1><span id="agora" style="font-size:13px"></span><button id="sair">Sair</button></header>
<main>
<div class="tabs"><button data-t="com" class="on">Coment\xE1rios <span id="nPend"></span></button><button data-t="acc">Acessos</button></div>
<section id="t-com"></section><section id="t-acc" hidden></section>
</main></div>
<script>
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(u,o){const r=await fetch(u,Object.assign({credentials:'same-origin'},o||{}));if(r.status===401){mostraLogin();throw new Error('401');}return r.json();}
function mostraLogin(){$('#app').hidden=true;$('#login').hidden=false;}
$('#entrar').onclick=async()=>{const r=await fetch('/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({senha:$('#senha').value})});const j=await r.json();if(j.ok){location.reload();}else $('#erro').textContent=j.erro||'Erro';};
$('#senha').onkeydown=e=>{if(e.key==='Enter')$('#entrar').click();};
$('#sair').onclick=async()=>{await fetch('/admin/sair',{method:'POST'});location.reload();};
document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on',x===b));$('#t-com').hidden=b.dataset.t!=='com';$('#t-acc').hidden=b.dataset.t!=='acc';if(b.dataset.t==='acc')acessos();else comentarios();});
let filtro='pendente';
async function comentarios(){
  const j=await api('/admin/api/comentarios?s='+filtro);
  const c=Object.fromEntries((j.contagem||[]).map(x=>[x.status,x.n]));
  $('#nPend').textContent=c.pendente?'('+c.pendente+')':'';
  let h='<div class="tabs">'+['pendente','aprovado','rejeitado'].map(s=>'<button data-s="'+s+'" class="'+(s===filtro?'on':'')+'">'+({pendente:'Pendentes',aprovado:'Aprovados',rejeitado:'Rejeitados'}[s])+' ('+(c[s]||0)+')</button>').join('')+'</div>';
  if(!j.itens.length)h+='<div class="vazio">Nenhum coment\xE1rio aqui.</div>';
  j.itens.forEach(x=>{h+='<div class="card com" data-id="'+x.id+'"><small>'+esc(new Date(x.criado).toLocaleString('pt-BR'))+' \xB7 '+esc(x.edicao)+'</small><input class="n" value="'+esc(x.nome)+'"><textarea class="t" rows="3">'+esc(x.texto)+'</textarea><div class="acoes">'+
    (x.status!=='aprovado'?'<button class="btn" data-a="aprovar">Aprovar e publicar</button>':'<button class="btn sec" data-a="pendente">Tirar do ar</button>')+
    '<button class="btn sec" data-a="editar">Salvar edi\xE7\xE3o</button>'+(x.status!=='rejeitado'?'<button class="btn sec" data-a="rejeitar">Rejeitar</button>':'')+'<button class="btn ruim" data-a="apagar">Apagar</button></div></div>';});
  $('#t-com').innerHTML=h;
  $('#t-com').querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>{filtro=b.dataset.s;comentarios();});
  $('#t-com').querySelectorAll('.card .acoes button').forEach(b=>b.onclick=async()=>{
    const card=b.closest('.card');const a=b.dataset.a;
    if(a==='apagar'&&!confirm('Apagar de vez este coment\xE1rio?'))return;
    await api('/admin/api/comentarios/'+card.dataset.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao:a,nome:card.querySelector('.n').value,texto:card.querySelector('.t').value})});
    comentarios();});
}
let dias=7;
function tabela(rows,k,v,vazio){if(!rows.length)return '<div class="vazio">'+(vazio||'Sem dados ainda.')+'</div>';const m=Math.max(...rows.map(r=>r[v]))||1;return '<table>'+rows.map(r=>'<tr><td>'+esc(r[k]||'(vazio)')+'</td><td style="width:40%"><div class="bar" style="width:'+Math.round(r[v]/m*100)+'%"></div></td><td style="width:52px;text-align:right"><b>'+r[v]+'</b></td></tr>').join('')+'</table>';}
async function acessos(){
  const j=await api('/admin/api/stats?d='+dias);
  $('#agora').textContent=j.agora?j.agora+' no site agora':'';
  const seg=Math.round((j.tempoMedioMs||0)/1000);const tm=seg?Math.floor(seg/60)+'min '+(seg%60)+'s':'-';
  const dd=({1:'\xDAltimas 24 horas',7:'\xDAltimos 7 dias',30:'\xDAltimos 30 dias',90:'\xDAltimos 90 dias'});
  let h='<div style="margin-bottom:12px"><select id="selD">'+[1,7,30,90].map(d=>'<option value="'+d+'"'+(d===dias?' selected':'')+'>'+dd[d]+'</option>').join('')+'</select></div>';
  h+='<div class="grid"><div class="card kpi"><b>'+(j.total.visitantes||0)+'</b><span>visitantes</span></div><div class="card kpi"><b>'+(j.total.pv||0)+'</b><span>visualiza\xE7\xF5es de p\xE1gina</span></div><div class="card kpi"><b>'+tm+'</b><span>tempo m\xE9dio no site</span></div></div>';
  h+='<div class="card"><h2>Visitantes por dia</h2>'+tabela(j.porDia.map(x=>({d:x.dia.slice(8)+'/'+x.dia.slice(5,7),n:x.visitantes})),'d','n')+'</div>';
  h+='<div class="col2"><div class="card"><h2>Se\xE7\xF5es mais vistas (quantas pessoas chegaram at\xE9 l\xE1)</h2>'+tabela(j.secoes,'rotulo','n')+'</div><div class="card"><h2>Cliques</h2>'+tabela(j.cliques,'rotulo','n')+'</div><div class="card"><h2>De onde v\xEAm</h2>'+tabela(j.origens,'r','n')+'</div><div class="card"><h2>Aparelho</h2>'+tabela(j.disp,'disp','n')+'</div><div class="card"><h2>Cidades</h2>'+tabela(j.cidades,'lugar','n')+'</div><div class="card"><h2>P\xE1ginas</h2>'+tabela(j.paginas,'caminho','n')+'</div></div>';
  $('#t-acc').innerHTML=h;$('#selD').onchange=e=>{dias=Number(e.target.value);acessos();};
}
(async()=>{try{await api('/admin/api/comentarios?s=pendente');$('#app').hidden=false;comentarios();}catch(e){mostraLogin();}})();
<\/script></body></html>`;

// ../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-ensure-req-body-drained.ts
var drainBody = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } finally {
    try {
      if (request.body !== null && !request.bodyUsed) {
        const reader = request.body.getReader();
        while (!(await reader.read()).done) {
        }
      }
    } catch (e) {
      console.error("Failed to drain the unused request body.", e);
    }
  }
}, "drainBody");
var middleware_ensure_req_body_drained_default = drainBody;

// ../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/middleware-miniflare3-json-error.ts
function reduceError(e) {
  return {
    name: e?.name,
    message: e?.message ?? String(e),
    stack: e?.stack,
    cause: e?.cause === void 0 ? void 0 : reduceError(e.cause)
  };
}
__name(reduceError, "reduceError");
var jsonError = /* @__PURE__ */ __name(async (request, env, _ctx, middlewareCtx) => {
  try {
    return await middlewareCtx.next(request, env);
  } catch (e) {
    const error = reduceError(e);
    const body = JSON.stringify(error);
    const headers = {
      "Content-Type": "application/json",
      "MF-Experimental-Error-Stack": "true"
    };
    const encoded = encodeURIComponent(body);
    if (encoded.length <= 8192) {
      headers["MF-Experimental-Error-Stack-Payload"] = encoded;
    }
    return new Response(body, { status: 500, headers });
  }
}, "jsonError");
var middleware_miniflare3_json_error_default = jsonError;

// .wrangler/tmp/bundle-lG3QMH/middleware-insertion-facade.js
var __INTERNAL_WRANGLER_MIDDLEWARE__ = [
  middleware_ensure_req_body_drained_default,
  middleware_miniflare3_json_error_default
];
var middleware_insertion_facade_default = src_default;

// ../../../AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/templates/middleware/common.ts
var __facade_middleware__ = [];
function __facade_register__(...args) {
  __facade_middleware__.push(...args.flat());
}
__name(__facade_register__, "__facade_register__");
function __facade_invokeChain__(request, env, ctx, dispatch, middlewareChain) {
  const [head, ...tail] = middlewareChain;
  const middlewareCtx = {
    dispatch,
    next(newRequest, newEnv) {
      return __facade_invokeChain__(newRequest, newEnv, ctx, dispatch, tail);
    }
  };
  return head(request, env, ctx, middlewareCtx);
}
__name(__facade_invokeChain__, "__facade_invokeChain__");
function __facade_invoke__(request, env, ctx, dispatch, finalMiddleware) {
  return __facade_invokeChain__(request, env, ctx, dispatch, [
    ...__facade_middleware__,
    finalMiddleware
  ]);
}
__name(__facade_invoke__, "__facade_invoke__");

// .wrangler/tmp/bundle-lG3QMH/middleware-loader.entry.ts
var __Facade_ScheduledController__ = class ___Facade_ScheduledController__ {
  constructor(scheduledTime, cron, noRetry) {
    this.scheduledTime = scheduledTime;
    this.cron = cron;
    this.#noRetry = noRetry;
  }
  scheduledTime;
  cron;
  static {
    __name(this, "__Facade_ScheduledController__");
  }
  #noRetry;
  noRetry() {
    if (!(this instanceof ___Facade_ScheduledController__)) {
      throw new TypeError("Illegal invocation");
    }
    this.#noRetry();
  }
};
function wrapExportedHandler(worker) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return worker;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  const fetchDispatcher = /* @__PURE__ */ __name(function(request, env, ctx) {
    if (worker.fetch === void 0) {
      throw new Error("Handler does not export a fetch() function.");
    }
    return worker.fetch(request, env, ctx);
  }, "fetchDispatcher");
  return {
    ...worker,
    fetch(request, env, ctx) {
      const dispatcher = /* @__PURE__ */ __name(function(type, init) {
        if (type === "scheduled" && worker.scheduled !== void 0) {
          const controller = new __Facade_ScheduledController__(
            Date.now(),
            init.cron ?? "",
            () => {
            }
          );
          return worker.scheduled(controller, env, ctx);
        }
      }, "dispatcher");
      return __facade_invoke__(request, env, ctx, dispatcher, fetchDispatcher);
    }
  };
}
__name(wrapExportedHandler, "wrapExportedHandler");
function wrapWorkerEntrypoint(klass) {
  if (__INTERNAL_WRANGLER_MIDDLEWARE__ === void 0 || __INTERNAL_WRANGLER_MIDDLEWARE__.length === 0) {
    return klass;
  }
  for (const middleware of __INTERNAL_WRANGLER_MIDDLEWARE__) {
    __facade_register__(middleware);
  }
  return class extends klass {
    #fetchDispatcher = /* @__PURE__ */ __name((request, env, ctx) => {
      this.env = env;
      this.ctx = ctx;
      if (super.fetch === void 0) {
        throw new Error("Entrypoint class does not define a fetch() function.");
      }
      return super.fetch(request);
    }, "#fetchDispatcher");
    #dispatcher = /* @__PURE__ */ __name((type, init) => {
      if (type === "scheduled" && super.scheduled !== void 0) {
        const controller = new __Facade_ScheduledController__(
          Date.now(),
          init.cron ?? "",
          () => {
          }
        );
        return super.scheduled(controller);
      }
    }, "#dispatcher");
    fetch(request) {
      return __facade_invoke__(
        request,
        this.env,
        this.ctx,
        this.#dispatcher,
        this.#fetchDispatcher
      );
    }
  };
}
__name(wrapWorkerEntrypoint, "wrapWorkerEntrypoint");
var WRAPPED_ENTRY;
if (typeof middleware_insertion_facade_default === "object") {
  WRAPPED_ENTRY = wrapExportedHandler(middleware_insertion_facade_default);
} else if (typeof middleware_insertion_facade_default === "function") {
  WRAPPED_ENTRY = wrapWorkerEntrypoint(middleware_insertion_facade_default);
}
var middleware_loader_entry_default = WRAPPED_ENTRY;
export {
  __INTERNAL_WRANGLER_MIDDLEWARE__,
  middleware_loader_entry_default as default
};
//# sourceMappingURL=index.js.map
