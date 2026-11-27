const express = require('express');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const QRCode = require('qrcode');

const app = express();
app.use(express.json());

// ===== DADOS E TABELAS (DO INDEX 8_3) =====
let contagens = {};
function tipoNomeContagem(t) {
  if (t === 'N') return 'Netflix';
  if (t === 'P') return 'Prime Video';
  return t;
}

const saldoPendente = {};
const TABELA_STREAMING = { 150: 'Netflix 2 semanas', 270: 'Netflix mensal', 250: 'Prime Video' };
const PACOTES_DETALHE = {
  150: { nome: '2weeak.Netflix', tipo: 'Netflix', dias: 14 },
  250: { nome: 'Prime Video Mensal', tipo: 'Prime Video', dias: 30 },
  270: { nome: 'Netflix Mensal', tipo: 'Netflix', dias: 30 }
};
const PACOTES_NETFLIX = {
  150: { nome: '2weeak.Netflix', dias: 14 },
  250: { nome: 'Prime Video Mensal', dias: 30 },
  270: { nome: 'Netflix Mensal', dias: 30 }
};

let pendentes = {};
let pendenteNetflix = {};
function carregarAtivos() {
  try { return JSON.parse(fs.readFileSync('ativos.json', 'utf8')); } catch (e) { return []; }
}
function salvarAtivos(a) {
  fs.writeFileSync('ativos.json', JSON.stringify(a, null, 2));
}

const MEU_CELULAR = '258850264962';
const NUMERO_DONO = '258874423005';
const DONO_CHATID = NUMERO_DONO + '@c.us';
const NUMERO_ENCAMINHAR = '258874423005';
const DONO_ENCAMINHAR_CHATID = NUMERO_ENCAMINHAR + '@c.us';
const INTERVALO_TRANSFERENCIA = 15000;
const JANELA_MIN = 15;
const ESPERA_MACRO_MS = 120000;
const LIMITE_SALDO_MAX = 230;
const LIMITE_SIM1 = 10;

// ===== PATCH IA - GROQ =====
const GROQ_API_KEY = process.env.GROQ_API_KEY || (() => {
  try { return fs.readFileSync('groq_key.txt', 'utf8').trim(); } catch (e) { return ''; }
})();
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

async function responderComIA(textoCliente) {
  if (!GROQ_API_KEY) return null;
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + GROQ_API_KEY },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: 0.4,
        reasoning_effort: 'low',
        max_tokens: 700,
        messages: [
          {
            role: 'system',
            content: 'REGRA OURO OBRIGATORIA: Resposta SEMPRE CURTA E DIRETA. Maximo 6 linhas no total. Nunca mandes texto longo, nunca mandes jornal. Se cliente pedir preco, manda so lista curta. Se pedir como comprar, manda so 4 passos curtos. Nunca expliques tudo de uma vez.\n\nAssistente Virtual da PlayNet MZ. M-Pesa: 850264962 | e-Mola: 874423005 | Beneficiario: Marques Sergio Cumaio. Pacotes diarios (23MT=1GB/1024MB, 23MT por GB), semanais (140MT=5325MB, 190MT=7270MB, 290MT=10700MB), mensais (180MT=7000MB, 280MT=10500MB, 470MT=17900MB, 950MT=35800MB), chamadas+SMS 30d (450MT, 550MT, 700MT, 1200MT), streaming (Netflix 150MT 2 sem / 270MT 1 mes; Prime Video 250MT 1 mes). Deposito min 69MT, max saldo 230MT.'
          },
          { role: 'user', content: String(textoCliente || '').slice(0, 500) }
        ]
      })
    });
    if (!r.ok) { console.log('[IA] Groq erro', r.status); return null; }
    const j = await r.json();
    const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    return out ? out.trim() : null;
  } catch (e) {
    console.log('[IA] falhou', e.message);
    return null;
  }
}

// ===== SUB-ADMINS & PERMISSÕES =====
let subAdmins = {};
try { subAdmins = JSON.parse(fs.readFileSync('subadmins.json', 'utf8')); } catch (e) { subAdmins = {}; }
function salvarSubAdmins() { try { fs.writeFileSync('subadmins.json', JSON.stringify(subAdmins, null, 2)); } catch (e) {} }
function limparId(id) { return String(id || '').replace('@c.us', '').replace('@lid', '').replace('@s.whatsapp.net', '').replace(/\D/g, ''); }
function isSubAdminPorLid(chatId) {
  const lid = limparId(chatId);
  if (subAdmins[lid]) return true;
  for (const k of Object.keys(subAdmins)) {
    if (lid.endsWith(k.slice(-9)) || k.endsWith(lid.slice(-9))) return true;
  }
  return false;
}
function podeUsarComandoAdmin(cmd) {
  const SO_DONO = ['!promover', '!rebaixar', '!admins', '!zerar tudo', '!zerar lucro', '!zerar transacoes', '!zerar stock', '!zerar saldo', '!zerar dividas', '!zerar sim1', '!zerar'];
  const c = String(cmd || '').toLowerCase().trim();
  for (const b of SO_DONO) {
    if (c === b || c.startsWith(b + ' ') || c.startsWith(b)) return false;
  }
  return true;
}

const NUMEROS_PERMITIDOS = ['258874423005', '234166230753310'];
function normalizarNumero(num) { return String(num || '').replace(/\D/g, ''); }
function isDonoChat(chatId) {
  const limpo = normalizarNumero(chatId);
  return NUMEROS_PERMITIDOS.some(n => limpo.includes(n) || limpo.endsWith(n.slice(-9)));
}
const NOTIFICADORES = ['258851992649@c.us', '258851992649@lid', '851992649@c.us', '851992649@lid', '278005381333117@lid', '278005381333117@c.us'];
function isNotificador(chatId) {
  const limpo = limparId(chatId);
  return NOTIFICADORES.some(n => limparId(n) === limpo);
}

// ===== TABELA DE PACOTES & ARQUIVOS =====
function rodarCMD(comando) {
  return new Promise((resolve, reject) => {
    exec(comando, (erro, stdout) => {
      if (erro) return reject(erro);
      resolve(stdout);
    });
  });
}
async function esperar(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

const TABELA = {
  23: { mb: 1024, categoria: 'Diario' }, 46: { mb: 2048, categoria: 'Diario' }, 69: { mb: 3072, categoria: 'Diario' },
  92: { mb: 4096, categoria: 'Diario' }, 115: { mb: 5120, categoria: 'Diario' }, 138: { mb: 6144, categoria: 'Diario' },
  230: { mb: 10240, categoria: 'Diario' },
  140: { mb: 5325, categoria: 'Semanal' }, 190: { mb: 7270, categoria: 'Semanal' }, 290: { mb: 10700, categoria: 'Semanal' },
  180: { mb: 7000, categoria: 'Mensal' }, 280: { mb: 10500, categoria: 'Mensal' }, 470: { mb: 17900, categoria: 'Mensal' },
  950: { mb: 35800, categoria: 'Mensal' },
  450: { mb: 11264, categoria: 'Chamadas e SMS', extra: true }, 550: { mb: 15360, categoria: 'Chamadas e SMS', extra: true },
  700: { mb: 22528, categoria: 'Chamadas e SMS', extra: true }, 1200: { mb: 41984, categoria: 'Chamadas e SMS', extra: true }
};

function obterPacote(valor) {
  valor = Number(valor);
  if (TABELA_STREAMING[valor]) return { mb: 0, categoria: 'Streaming', streaming: TABELA_STREAMING[valor] };
  if (TABELA[valor]) return TABELA[valor];
  if (valor >= 3 && valor <= 139) {
    if (valor >= 3 && valor <= 9) return { mb: valor * 35, categoria: 'Cambio' };
    if (valor >= 10 && valor <= 22) return { mb: valor * 40, categoria: 'Cambio' };
    const bases = [23, 46, 69, 92, 115, 138];
    let base = 23;
    for (const b of bases) { if (b <= valor) base = b; }
    const mbBase = (base / 23) * 1024;
    return { mb: mbBase + (valor - base) * 40, categoria: 'Cambio' };
  }
  if (valor % 23 === 0 && valor >= 23 && valor <= 2300) {
    return { mb: (valor / 23) * 1024, categoria: 'Diario' };
  }
  return null;
}
function isValorValido(valor) { return obterPacote(valor) !== null; }

const CAMINHOS_USSD = {
  140: (num) => `*225*5*4*5*2*2*${num}*1#`, 190: (num) => `*225*5*4*6*2*2*${num}*1#`,
  290: (num) => `*225*5*4*7*2*2*${num}*1#`, 180: (num) => `*225*5*5*2*2*2*${num}*1#`,
  280: (num) => `*225*5*5*3*2*2*${num}*1#`, 470: (num) => `*225*5*5*4*2*2*${num}*1#`,
  950: (num) => `*225*5*5*5*2*2*${num}*1#`, 450: (num) => `*225*4*3*1*2*2*${num}*1#`
};
function getUSSDCaminho(valor, numero) {
  let num = String(numero).replace(/\D/g, '');
  if (num.startsWith('258')) num = num.slice(3);
  return CAMINHOS_USSD[valor] ? CAMINHOS_USSD[valor](num) : null;
}
function formatarMB(mb) {
  if (mb % 1024 === 0) return (mb / 1024) + 'GB';
  return mb + 'MB';
}
function descreverPacote(valor) {
  const p = obterPacote(valor);
  if (!p) return valor + 'MT';
  if (p.streaming) return valor + 'MT - ' + p.streaming;
  if (p.extra) {
    const gb = (p.mb / 1024).toFixed(0);
    return `${valor}MT - Chamadas + SMS ilimitadas + ${gb}GB`;
  }
  return `${valor}MT - ${formatarMB(p.mb)}`;
}

function carregarJSON(arquivo) {
  try {
    if (!fs.existsSync(arquivo)) fs.writeFileSync(arquivo, '{}');
    const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return dados && typeof dados === 'object' ? dados : {};
  } catch (erro) {
    console.error('Erro ao ler ' + arquivo, erro);
    return {};
  }
}
function guardarJSON(arquivo, dados) {
  fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2), 'utf8');
}

let pedidos = carregarJSON('pedidos.json');
let usados = carregarJSON('usados.json');
let recebidos = carregarJSON('recebidos.json');
let saldos = carregarJSON('saldos.json');
let ranking = carregarJSON('ranking.json');
let fixos = carregarJSON('fixos.json');
let tentativasFalsas = carregarJSON('tentativas.json');
let vendasDia = carregarJSON('vendasDia.json');
let sim1 = carregarJSON('sim1.json');
if (!sim1.data) sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };
let stockSaldo = carregarJSON('stock_saldo.json');
if (stockSaldo.saldoMT === undefined) { stockSaldo = { saldoMT: 1000 }; guardarJSON('stock_saldo.json', stockSaldo); }
let lucroData = carregarJSON('lucro.json');
if (lucroData.lucroTotal === undefined) { lucroData = { lucroTotal: 0 }; guardarJSON('lucro.json', lucroData); }
let stockMegas = carregarJSON('stock_megas.json');
if (stockMegas.megasMB === undefined) { stockMegas = { megasMB: 0 }; guardarJSON('stock_megas.json', stockMegas); }
let cartaoData = carregarJSON('transacoes.json');
if (cartaoData.total === undefined) { cartaoData = { total: 0, data: new Date().toISOString().slice(0, 10) }; guardarJSON('transacoes.json', cartaoData); }

let aguardandoValorErrado = {};
let usarSaldoPendente = {};
let depositosPendentes = {};
const pendentesMacro = {};
const processando = new Set();

function megasAtualGB() { return (stockMegas.megasMB / 1024).toFixed(2) + 'GB'; }
function formatarMegasMB(mb) { return formatarMB(mb); }
function hojeSIM1() {
  const hoje = new Date().toISOString().slice(0, 10);
  if (sim1.data !== hoje) {
    sim1 = { data: hoje, total: 0, transferencias: [] };
    guardarJSON('sim1.json', sim1);
  }
  return sim1;
}
function contarSIM1() { return hojeSIM1().total; }
function faltaSIM1() { return Math.max(0, LIMITE_SIM1 - contarSIM1()); }
function textoSIM1() {
  const s = hojeSIM1();
  return `📱 *CONTROLE SIM1 - HOJE ${s.data}*\n\n📊 Usou: ${s.total}/${LIMITE_SIM1}\n📊 Falta: ${faltaSIM1()}`;
}

function menuPacotes() {
  return `---\n*📱 Playnet MZ*\n📞 874423005 / 850264962\n\n⬇️ *PACOTES DIÁRIOS* ⬇️\n📶 23MT - 1024MB\n📶 46MT - 2048MB\n📶 69MT - 3072MB\n📶 92MT - 4096MB\n📶 115MT - 5120MB\n📶 138MT - 6144MB (6GB)\n📶 161MT - 7168MB (7GB)\n📶 184MT - 8192MB (8GB)\n📶 207MT - 9216MB (9GB)\n📶 230MT - 10240MB\n\n📅 *PACOTES SEMANAIS (7 dias)* 📅\n📶 140MT - 5325MB\n📶 190MT - 7270MB\n📶 290MT - 10700MB\n\n📆 *MENSAL (30 dias)* 📆\n📶 180MT - 7000MB\n📶 280MT - 10500MB\n📶 470MT - 17900MB\n📶 950MT - 35800MB\n\n📞 *CHAMADAS + SMS ILIMITADAS (30 dias)* 📞\n📶 450MT - 11GB | 550MT - 15GB | 700MT - 22GB | 1200MT - 41GB\n---`;
}

// ===== LIGAÇÃO COM O TEU SOCK (BAILEYS) NA NUVEM =====
let sockRef = null;
let aLigar = false;
let sockConectado = false;
let jaLogado = false;
let logsPainel = [];
function log(msg) {
  console.log(msg);
  logsPainel.push(`[${new Date().toLocaleTimeString('pt-PT')}] ${msg}`);
  if (logsPainel.length > 100) logsPainel.shift();
}

async function enviarTexto(jid, text) {
  if (!sockRef) return;
  await sockRef.sendMessage(jid, { text });
}

// Mantém as rotas do painel que já tinhas na nuvem
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'painel.html')));
app.get('/painel.html', (req, res) => res.sendFile(path.join(__dirname, 'painel.html')));
app.get('/qr.png', (req, res) => {
  if (fs.existsSync('qr.png')) return res.sendFile(path.resolve('qr.png'));
  res.status(404).send('Sem QR');
});
app.get('/api/logs', (req, res) => res.json({ conectado: sockConectado, logs: logsPainel }));

// Cola aqui a tua função ligar() do Baileys e chama processarMensagemBaileys(sock, m) dentro de sock.ev.on('messages.upsert', ...)
async function processarMensagemBaileys(sock, m) {
  sockRef = sock;
  if (!m.messages || !m.messages[0]) return;
  const msg = m.messages[0];
  if (msg.key.fromMe) return;
  const chatId = msg.key.remoteJid || '';
  if (chatId.endsWith('@g.us')) return;

  const texto = (msg.message?.conversation || msg.message?.extendedTextMessage?.text || '').trim();
  if (!texto) return;

  const cmd = texto.toLowerCase().trim();
  const souDono = isDonoChat(chatId);
  const souSub = !souDono && isSubAdminPorLid(chatId);

  if (cmd.startsWith('!')) {
    if (!souDono && !souSub) {
      await enviarTexto(chatId, '🔒 Essa função só o dono pode usar!');
      return;
    }
    if (souSub && !podeUsarComandoAdmin(cmd)) {
      await enviarTexto(chatId, '⛔ És sub-admin. Esse comando é só do dono!');
      return;
    }
    if (cmd === '!stock') {
      await enviarTexto(chatId, `📦 *STOCK PLAYNET*\n\n💰 Saldo Stock: *${stockSaldo.saldoMT} MT*\n📶 Megas Stock: *${megasAtualGB()}* (${stockMegas.megasMB} MB)\n📱 Transações Cartão: *${cartaoData.total}/10*\n💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*`);
      return;
    }
    if (cmd === '!lucro') {
      await enviarTexto(chatId, `💸 *LUCRO PLAYNET*\n\nLucro total: *${lucroData.lucroTotal.toFixed(2)} MT*`);
      return;
    }
    if (cmd === '!sim1') {
      await enviarTexto(chatId, textoSIM1());
      return;
    }
    if (cmd === '!precos') {
      await enviarTexto(chatId, `📺 *PACOTES DISPONIVEIS*\n\n• 150 MT - 2weeak.Netflix\n• 250 MT - Prime Video Mensal\n• 270 MT - Netflix Mensal`);
      return;
    }
    await enviarTexto(chatId, '🔑 Comando recebido. Escreve !stock, !lucro, !sim1 ou !precos.');
    return;
  }

  if (/^(megas|menu|precos|preços|pacotes)$/i.test(cmd)) {
    await enviarTexto(chatId, menuPacotes());
    return;
  }

  const respIA = await responderComIA(texto);
  if (respIA) {
    await enviarTexto(chatId, respIA);
  }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log('🚀 PAINEL EM PORTA ' + PORT);
  // Se tiveres a função ligar() do teu sock Baileys, chama ligar() aqui
});
