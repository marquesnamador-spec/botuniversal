Aqui tens os dois códigos completos prontos para substituir no teu repositório na nuvem: o **`index.js`** (com a lógica do Bot V8 unificada + Baileys + rotas do painel) e o **`painel.html`** (ajustado para ligar às rotas reais do servidor na nuvem, ler logs/QR e não tentar abrir ficheiros locais do Windows como `ABRIR PAINEL.bat`).

---

### 1. Código para substituir no `index.js` (na nuvem)

```javascript
const express = require('express');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const app = express();
app.use(express.json());

// ===== ESTADO GLOBAL DO SERVIDOR & PAINEL =====
let sock = null;
let sockConectado = false;
let botPausado = false;
let ultimoQR = null;
let numeroConectado = null;
let aLigar = false;
let logsPainel = [];

function logPainel(msg) {
  const linha = `[${new Date().toLocaleTimeString('pt-PT')}] ${msg}`;
  console.log(linha);
  logsPainel.push(linha);
  if (logsPainel.length > 200) logsPainel.shift();
}

function carregarJSON(arquivo, padrao = {}) {
  try {
    if (!fs.existsSync(arquivo)) {
      fs.writeFileSync(arquivo, JSON.stringify(padrao, null, 2), 'utf8');
      return JSON.parse(JSON.stringify(padrao));
    }
    const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
    return dados && typeof dados === 'object' ? dados : JSON.parse(JSON.stringify(padrao));
  } catch (e) {
    logPainel(`Erro ao ler ${arquivo}: ${e.message}`);
    return JSON.parse(JSON.stringify(padrao));
  }
}

function guardarJSON(arquivo, dados) {
  try {
    fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2), 'utf8');
  } catch (e) {
    logPainel(`Erro ao guardar ${arquivo}: ${e.message}`);
  }
}

// ===== DADOS E TABELAS (BASE DO INDEX 8) =====
let contagens = carregarJSON('contagens.json', {});
function tipoNomeContagem(t) {
  if (t === 'N') return 'Netflix';
  if (t === 'P') return 'Prime Video';
  return t;
}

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
let pendenteNetflix = {};

function carregarAtivos() {
  try {
    return JSON.parse(fs.readFileSync('ativos.json', 'utf8'));
  } catch (e) {
    return [];
  }
}
function salvarAtivos(a) {
  fs.writeFileSync('ativos.json', JSON.stringify(a, null, 2), 'utf8');
}

const MEU_CELULAR = '258850264962';
const NUMERO_DONO = '258874423005';
const DONO_CHATID = NUMERO_DONO + '@s.whatsapp.net';
const LIMITE_SALDO_MAX = 230;
const LIMITE_SIM1 = 10;

// ===== IA GROQ (DO INDEX 8) =====
const GROQ_API_KEY = process.env.GROQ_API_KEY || (() => {
  try { return fs.readFileSync('groq_key.txt', 'utf8').trim(); } catch (e) { return ''; }
})();
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

async function responderComIA(textoCliente) {
  if (!GROQ_API_KEY) return null;
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + GROQ_API_KEY
      },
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
    if (!r.ok) {
      logPainel(`[IA] Groq erro ${r.status}`);
      return null;
    }
    const j = await r.json();
    const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    return out ? out.trim() : null;
  } catch (e) {
    logPainel(`[IA] falhou: ${e.message}`);
    return null;
  }
}

// ===== SUB-ADMINS & PERMISSÕES =====
let subAdmins = carregarJSON('subadmins.json', {});
function salvarSubAdmins() { guardarJSON('subadmins.json', subAdmins); }
function limparId(id) {
  return String(id || '').replace(/@c\.us|@lid|@s\.whatsapp\.net/g, '').replace(/\D/g, '');
}
function isSubAdminPorLid(chatId) {
  const lid = limparId(chatId);
  if (!lid) return false;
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
const NOTIFICADORES = ['258851992649@c.us', '258851992649@lid', '258851992649@s.whatsapp.net', '851992649', '278005381333117'];
function isNotificador(chatId) {
  const limpo = limparId(chatId);
  return NOTIFICADORES.some(n => limparId(n) === limpo);
}

// ===== TABELA DE PACOTES & FUNÇÕES DE NEGÓCIO =====
const TABELA = {
  23: { mb: 1024, categoria: 'Diario' }, 46: { mb: 2048, categoria: 'Diario' }, 69: { mb: 3072, categoria: 'Diario' },
  92: { mb: 4096, categoria: 'Diario' }, 115: { mb: 5120, categoria: 'Diario' }, 138: { mb: 6144, categoria: 'Diario' },
  161: { mb: 7168, categoria: 'Diario' }, 184: { mb: 8192, categoria: 'Diario' }, 207: { mb: 9216, categoria: 'Diario' },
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

let pedidos = carregarJSON('pedidos.json', {});
let usados = carregarJSON('usados.json', {});
let usadosRefs = carregarJSON('usados_refs.json', {});
let recebidos = carregarJSON('recebidos.json', {});
let saldos = carregarJSON('saldos.json', {});
for (const id of Object.keys(saldos)) {
  if (saldos[id] && saldos[id].saldoMT > LIMITE_SALDO_MAX) saldos[id].saldoMT = LIMITE_SALDO_MAX;
}
guardarJSON('saldos.json', saldos);

let ranking = carregarJSON('ranking.json', {});
let fixos = carregarJSON('fixos.json', {});
let tentativasFalsas = carregarJSON('tentativas.json', {});
let vendasDia = carregarJSON('vendasDia.json', {});
let sim1 = carregarJSON('sim1.json', { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] });
if (!sim1.data) sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };

let stockSaldo = carregarJSON('stock_saldo.json', { saldoMT: 1000 });
if (stockSaldo.saldoMT === undefined) stockSaldo = { saldoMT: 1000 };

let lucroData = carregarJSON('lucro.json', { lucroTotal: 0 });
if (lucroData.lucroTotal === undefined) lucroData = { lucroTotal: 0 };

let stockMegas = carregarJSON('stock_megas.json', { megasMB: 0 });
if (stockMegas.megasMB === undefined) stockMegas = { megasMB: 0 };

let cartaoData = carregarJSON('transacoes.json', { total: 0, data: new Date().toISOString().slice(0, 10) });
if (cartaoData.total === undefined) cartaoData = { total: 0, data: new Date().toISOString().slice(0, 10) };

function megasAtualGB() { return (stockMegas.megasMB / 1024).toFixed(2) + 'GB'; }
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

function obterSaldo(chatId) {
  const s = saldos[chatId];
  if (!s) return 0;
  return typeof s === 'number' ? s : (s.saldoMT || 0);
}
function adicionarSaldo(chatId, valorMT) {
  const atual = obterSaldo(chatId);
  const novo = Math.min(LIMITE_SALDO_MAX, Math.round((atual + valorMT) * 100) / 100);
  saldos[chatId] = { saldoMT: novo, atualizado: new Date().toISOString() };
  guardarJSON('saldos.json', saldos);
  return novo;
}

function menuPacotes() {
  return `---\n*📱 Playnet MZ*\n📞 874423005 / 850264962\n\n⬇️ *PACOTES DIÁRIOS* ⬇️\n📶 23MT - 1024MB\n📶 46MT - 2048MB\n📶 69MT - 3072MB\n📶 92MT - 4096MB\n📶 115MT - 5120MB\n📶 138MT - 6144MB (6GB)\n📶 161MT - 7168MB (7GB)\n📶 184MT - 8192MB (8GB)\n📶 207MT - 9216MB (9GB)\n📶 230MT - 10240MB\n\n📅 *PACOTES SEMANAIS (7 dias)* 📅\n📶 140MT - 5325MB\n📶 190MT - 7270MB\n📶 290MT - 10700MB\n\n📆 *MENSAL (30 dias)* 📆\n📶 180MT - 7000MB\n📶 280MT - 10500MB\n📶 470MT - 17900MB\n📶 950MT - 35800MB\n\n📞 *CHAMADAS + SMS ILIMITADAS (30 dias)* 📞\n📶 450MT - 11GB | 550MT - 15GB | 700MT - 22GB | 1200MT - 41GB\n---`;
}

async function enviarTexto(jid, text) {
  if (!sock || !sockConectado) {
    logPainel(`⚠️ Tentou enviar para ${jid} mas WhatsApp não está conectado.`);
    return false;
  }
  const destino = jid.includes('@') ? jid : `${jid}@s.whatsapp.net`;
  await sock.sendMessage(destino, { text });
  return true;
}

// ===== MOTOR DE RESPOSTA (USADO NO WHATSAPP E NO PAINEL) =====
async function executarLogicaBot(textoBruto, chatId, opcoes = {}) {
  const isSimulacaoPainel = Boolean(opcoes.simulacaoPainel);
  const forcarDono = Boolean(opcoes.forcarDono);
  const texto = String(textoBruto || '').trim();
  if (!texto) return '';

  if (botPausado && !forcarDono && !isDonoChat(chatId)) {
    return '';
  }

  const cmd = texto.toLowerCase().trim();
  const souDono = forcarDono || isDonoChat(chatId);
  const souSub = !souDono && isSubAdminPorLid(chatId);

  if (cmd.startsWith('!')) {
    if (!souDono && !souSub && !isSimulacaoPainel) {
      return '🔒 Essa função só o dono pode usar!';
    }
    if (souSub && !podeUsarComandoAdmin(cmd)) {
      return '⛔ És sub-admin. Esse comando é só do dono!';
    }

    if (cmd === '!stock' || cmd === '!stock saldo' || cmd === '!saldo stock') {
      return `📦 *STOCK PLAYNET*\n\n💰 Saldo Stock: *${stockSaldo.saldoMT} MT*\n📶 Megas Stock: *${megasAtualGB()}* (${stockMegas.megasMB} MB)\n📱 Transações Cartão: *${cartaoData.total}/10*\n💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*`;
    }
    if (cmd === '!lucro') {
      return `💸 *LUCRO PLAYNET*\n\nAté agora já lucraste: *${lucroData.lucroTotal.toFixed(2)} MT*`;
    }
    if (cmd === '!sim1' || cmd === '!sim') {
      return textoSIM1();
    }
    if (cmd === '!precos' || cmd === '!pacotes netflix') {
      return `📺 *PACOTES DISPONIVEIS*\n\n• 150 MT - 2weeak.Netflix\n• 250 MT - Prime Video Mensal\n• 270 MT - Netflix Mensal`;
    }
    if (cmd === '!ativos') {
      const ativos = carregarAtivos();
      if (!ativos.length) return 'Nenhum pacote ativo.';
      return '📺 *ATIVOS*\n\n' + ativos.map(a => `• ${a.cliente} - ${a.pacote} - Fim: ${new Date(a.fim).toLocaleString('pt-PT')}`).join('\n');
    }
    if (cmd.startsWith('!mete saldo')) {
      const valor = Number(cmd.replace('!mete saldo', '').replace(/[^0-9.]/g, ''));
      if (!valor) return 'Escreve assim: !mete saldo 1000';
      stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT + valor) * 100) / 100;
      guardarJSON('stock_saldo.json', stockSaldo);
      return `✅ *SALDO STOCK ATUALIZADO*\n\nAdicionaste: +${valor} MT\nSaldo atual: *${stockSaldo.saldoMT} MT*`;
    }
    if (cmd.startsWith('!mete megas')) {
      const valor = parseFloat(cmd.replace('!mete megas', '').replace(/[^0-9.]/g, ''));
      if (!valor) return 'Escreve assim: !mete megas 10';
      stockMegas.megasMB += Math.round(valor * 1024);
      guardarJSON('stock_megas.json', stockMegas);
      return `✅ *MEGAS ATUALIZADOS*\n\nAdicionaste: +${valor}GB\nMegas stock atual: *${megasAtualGB()}*`;
    }
    if (cmd === '!zerar lucro') {
      lucroData.lucroTotal = 0;
      guardarJSON('lucro.json', lucroData);
      return '✅ *LUCRO ZERADO!* Lucro agora: *0 MT*';
    }
    if (cmd === '!zerar stock') {
      stockSaldo.saldoMT = 0;
      stockMegas.megasMB = 0;
      guardarJSON('stock_saldo.json', stockSaldo);
      guardarJSON('stock_megas.json', stockMegas);
      return '✅ *STOCK ZERADO!* Saldo: 0 MT | Megas: 0GB';
    }
    if (cmd === '!zerar sim1') {
      sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };
      guardarJSON('sim1.json', sim1);
      return `✅ SIM1 zerado! Agora: 0/${LIMITE_SIM1}`;
    }
    if (cmd === '!zerar dividas') {
      saldos = {};
      guardarJSON('saldos.json', saldos);
      return '✅ *DÍVIDAS ZERADAS!*';
    }
    if (cmd === '!zerar transacoes') {
      cartaoData.total = 0;
      guardarJSON('transacoes.json', cartaoData);
      return '✅ *TRANSAÇÕES ZERADAS!* Contador 0/10.';
    }
    if (cmd === '!ajuda' || cmd === '!comandos' || cmd === '!menu') {
      return `📋 *COMANDOS RÁPIDOS*\n\n• !stock\n• !lucro\n• !sim1\n• !ativos\n• !precos\n• !mete saldo 1000\n• !mete megas 10\n• !zerar lucro / !zerar stock / !zerar sim1 / !zerar dividas / !zerar transacoes`;
    }
    return '🔑 Comando não reconhecido. Escreve !ajuda para ver os comandos.';
  }

  if (/^(megas|menu|precos|preços|pacotes)$/i.test(cmd)) {
    return menuPacotes();
  }
  if (/^(oi|olá|ola|bom dia|boa tarde|boa noite|hey|hello)[!. ]*$/i.test(cmd)) {
    return 'Olá! 👋 Seja bem-vindo à PlayNet MZ.\nDigite *MEGAS* para consultar os nossos pacotes.';
  }
  if (cmd === 'saldo' || cmd.includes('meu saldo') || cmd.includes('consultar saldo')) {
    const s = obterSaldo(chatId);
    return s > 0
      ? `💳 *TEU SALDO*\n\n💰 Tens guardado: *${s}MT* / ${LIMITE_SALDO_MAX}MT\nEscreve *usar saldo 23* para usar ou *depositar 100* para depositar.`
      : `💳 *TEU SALDO*\n\nNão tens saldo guardado (0MT).\nEscreve *depositar 100* para depositar.`;
  }

  const respIA = await responderComIA(texto);
  if (respIA) return respIA;
  return 'Olá! 👋 Escreve *MEGAS* para ver os pacotes ou envia o comprovativo e o número de destino.';
}

// ===== CONEXÃO BAILEYS NA NUVEM =====
async function ligarBaileys() {
  if (aLigar) return;
  aLigar = true;
  try {
    const authDir = path.join(__dirname, 'auth_baileys');
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    const { version } = await fetchLatestBaileysVersion();

    sock = makeWASocket({
      version,
      auth: state,
      printQRInTerminal: false,
      browser: ['BotUniversal', 'Chrome', '1.0.0']
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;
      if (qr) {
        ultimoQR = qr;
        sockConectado = false;
        try {
          await QRCode.toFile('qr.png', qr);
          logPainel('📱 Novo QR Code gerado em qr.png');
        } catch (e) {
          logPainel(`Erro ao gerar qr.png: ${e.message}`);
        }
      }
      if (connection === 'open') {
        sockConectado = true;
        aLigar = false;
        ultimoQR = null;
        numeroConectado = sock.user?.id || MEU_CELULAR;
        if (fs.existsSync('qr.png')) {
          try { fs.unlinkSync('qr.png'); } catch (e) {}
        }
        logPainel(`✅ WhatsApp conectado (${numeroConectado})`);
      }
      if (connection === 'close') {
        sockConectado = false;
        aLigar = false;
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        logPainel(`⚠️ Conexão fechada (código: ${statusCode || 'desconhecido'})`);
        if (loggedOut) {
          fs.rmSync(authDir, { recursive: true, force: true });
          logPainel('🚪 Sessão terminada (loggedOut). Gera novo QR no painel.');
        } else {
          setTimeout(() => ligarBaileys(), 4000);
        }
      }
    });

    sock.ev.on('messages.upsert', async (m) => {
      try {
        if (!m.messages || !m.messages[0]) return;
        const msg = m.messages[0];
        if (msg.key.fromMe) return;
        const chatId = msg.key.remoteJid || '';
        if (!chatId || chatId.endsWith('@g.us') || chatId === 'status@broadcast') return;

        const texto = (
          msg.message?.conversation ||
          msg.message?.extendedTextMessage?.text ||
          msg.message?.imageMessage?.caption ||
          ''
        ).trim();

        if (!texto) return;
        logPainel(`📩 ${limparId(chatId)}: ${texto.slice(0, 80)}`);

        const resposta = await executarLogicaBot(texto, chatId, { simulacaoPainel: false });
        if (resposta) {
          await enviarTexto(chatId, resposta);
        }
      } catch (e) {
        logPainel(`❌ Erro ao processar mensagem: ${e.message}`);
      }
    });
  } catch (e) {
    aLigar = false;
    logPainel(`❌ Falha ao iniciar Baileys: ${e.message}`);
  }
}

// ===== ROTAS DO PAINEL NA NUVEM =====
app.get('/', (req, res) => {
  const arq = fs.existsSync(path.join(__dirname, 'painel.html')) ? 'painel.html' : 'painel (1).html';
  res.sendFile(path.join(__dirname, arq));
});
app.get('/painel.html', (req, res) => {
  const arq = fs.existsSync(path.join(__dirname, 'painel.html')) ? 'painel.html' : 'painel (1).html';
  res.sendFile(path.join(__dirname, arq));
});
app.get('/qr.png', (req, res) => {
  if (fs.existsSync('qr.png')) return res.sendFile(path.resolve('qr.png'));
  res.status(404).send('Sem QR');
});

app.get('/api/status', (req, res) => {
  res.json({
    conectado: sockConectado,
    pausado: botPausado,
    temQR: Boolean(ultimoQR) || fs.existsSync('qr.png'),
    numero: numeroConectado || MEU_CELULAR,
    logs: logsPainel.slice(-40)
  });
});

let produtosPainel = carregarJSON('produtos_painel.json', []);
app.get('/api/produtos', (req, res) => res.json(produtosPainel));
app.post('/api/produtos', (req, res) => {
  if (Array.isArray(req.body)) {
    produtosPainel = req.body;
    guardarJSON('produtos_painel.json', produtosPainel);
  }
  res.json({ ok: true, produtos: produtosPainel });
});

app.post('/api/falar', async (req, res) => {
  const texto = String(req.body?.texto || req.body?.mensagem || '').trim();
  const resposta = await executarLogicaBot(texto, 'painel-cliente@s.whatsapp.net', { simulacaoPainel: true, forcarDono: false });
  res.json({ resposta });
});

app.post('/api/comando', async (req, res) => {
  const texto = String(req.body?.comando || req.body?.texto || req.body?.mensagem || '').trim();
  if (/^!parar$/i.test(texto)) {
    botPausado = true;
    return res.json({ resposta: '⏸️ Bot PAUSADO no painel.', pausado: true });
  }
  if (/^!ligar$/i.test(texto)) {
    botPausado = false;
    return res.json({ resposta: '▶️ Bot LIGADO no painel.', pausado: false });
  }
  const resposta = await executarLogicaBot(texto, DONO_CHATID, { simulacaoPainel: true, forcarDono: true });
  res.json({ resposta, pausado: botPausado });
});

app.post('/api/parar', (req, res) => {
  botPausado = true;
  logPainel('⏸️ Bot pausado via painel');
  res.json({ ok: true, pausado: true });
});
app.post('/api/retomar', (req, res) => {
  botPausado = false;
  logPainel('▶️ Bot retomado via painel');
  res.json({ ok: true, pausado: false });
});
app.post('/api/ligar', async (req, res) => {
  botPausado = false;
  if (sockConectado) return res.json({ ok: true, jaConectado: true });
  ligarBaileys();
  res.json({ ok: true, jaConectado: false });
});
app.post('/api/conectar', async (req, res) => {
  botPausado = false;
  if (sockConectado) return res.json({ ok: true, jaConectado: true });
  ligarBaileys();
  res.json({ ok: true, jaConectado: false });
});
app.post('/api/desligar', async (req, res) => {
  try {
    if (sock) await sock.logout().catch(() => {});
  } catch (e) {}
  sockConectado = false;
  ultimoQR = null;
  fs.rmSync(path.join(__dirname, 'auth_baileys'), { recursive: true, force: true });
  if (fs.existsSync('qr.png')) {
    try { fs.unlinkSync('qr.png'); } catch (e) {}
  }
  logPainel('🚪 Desconectado e sessão limpa via painel');
  res.json({ ok: true });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  logPainel(`🚀 Servidor e Painel ativos na porta ${PORT}`);
  ligarBaileys();
});
```[cite: 20, 21, 22]

---

### 2. Código para substituir no `painel.html` (na nuvem)

```html
<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BotUniversal • Painel PRO</title>
<style>
*{box-sizing:border-box} body{background:#0B0F14;color:#fff;font-family:Arial;margin:0;display:flex;min-height:100vh;padding-bottom:70px}
input,select{outline:none} button{cursor:pointer;border:0}
aside{width:240px;background:#111827;padding:20px;display:none;flex-direction:column;min-height:100vh;position:sticky;top:0}
@media(min-width:768px){ aside{display:flex} }
.logo{width:36px;height:36px;background:#22c55e;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:bold;color:#000}
.menu-btn{width:100%;text-align:left;border-radius:8px;padding:10px 12px;background:transparent;color:#d1d5db;margin:2px 0}
.menu-btn.active{background:#22c55e;color:#000;font-weight:800}
main{flex:1;padding:16px;max-width:1100px;margin:0 auto;width:100%}
.card{background:#111827;border-radius:16px;padding:16px;margin-top:12px}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:20px}
@media(min-width:1024px){ .grid2{grid-template-columns:1fr 1fr 1fr 1fr} .grid3{display:grid;grid-template-columns:2fr 1fr;gap:12px} }
.kpi{font-size:24px;font-weight:bold;display:block}
.mut{color:#9ca3af;font-size:12px}
.pill{padding:8px 16px;border-radius:999px;font-weight:bold;font-size:13px}
.verde{background:#22c55e;color:#000} .branco{background:#fff;color:#000} .amarelo{background:#facc15;color:#000} .azul{background:#3b82f6;color:#fff} .cinza{background:rgba(255,255,255,.1);color:#fff} .vermelho-bg{background:rgba(239,68,68,.2);color:#f87171}
.page{display:none} .page.active{display:block}
table{width:100%;font-size:14px;border-collapse:collapse} th{color:#9ca3af;text-align:left;padding:8px 4px} td{padding:12px 4px;border-top:1px solid rgba(255,255,255,.1)}
.badge{padding:4px 8px;border-radius:999px;font-size:11px;font-weight:bold} .b-verde{background:rgba(34,197,94,.2);color:#4ade80} .b-amarelo{background:rgba(250,204,21,.2);color:#facc15} .b-vermelho{background:rgba(239,68,68,.2);color:#f87171}
input,select{width:100%;background:#000;color:#fff;border:0;border-radius:12px;padding:12px;margin-top:8px}
.flex{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between}
.modal{display:none;position:fixed;inset:0;background:rgba(0,0,0,.7);align-items:center;justify-content:center;padding:16px;z-index:50}
.modal.open{display:flex}
.popup{background:#111827;width:100%;max-width:420px;border-radius:16px;padding:20px}
.popup2{background:#1F2937;width:100%;max-width:380px;border-radius:24px;padding:20px;text-align:center}
.popup3{background:#fff;color:#000;width:100%;max-width:380px;border-radius:16px;padding:20px;text-align:center}
nav{position:fixed;bottom:0;left:0;right:0;background:#111827;display:flex;justify-content:space-around;padding:8px;z-index:40}
@media(min-width:768px){ nav{display:none} }
.nav-btn{background:transparent;color:#9ca3af;font-size:12px}
.nav-btn.ativo{color:#22c55e}
#toasts{position:fixed;bottom:80px;right:16px;z-index:80} .toast{background:#22c55e;color:#000;padding:12px 16px;border-radius:12px;font-weight:bold;margin:5px}
.cmdBox{background:#000;border-radius:12px;padding:12px;height:220px;overflow-y:auto;font-size:13px;white-space:pre-wrap}
.cmdMsg{margin:6px 0;padding:8px 10px;border-radius:10px} .eu{background:#22c55e;color:#000;text-align:right} .bot{background:rgba(255,255,255,.1)}
.chip{padding:6px 10px;border-radius:999px;background:rgba(255,255,255,.1);font-size:12px;font-weight:bold;color:#fff;border:0}
.tabBtn{padding:8px 14px;border-radius:999px;font-weight:bold} .tabOn{background:#22c55e;color:#000} .tabOff{background:rgba(255,255,255,.1);color:#fff}
</style>
</head>
<body>
<aside>
<div style="display:flex;gap:8px;align-items:center"><div class="logo">B</div><div><b>BotUniversal</b><div class="mut">Painel PRO - Nuvem</div></div></div>
<p class="mut" style="margin-top:32px">MENU</p>
<button data-tab="dash" onclick="go('dash')" class="menu-btn active">📊 Dashboard</button>
<button data-tab="prod" onclick="go('prod')" class="menu-btn">📦 Catálogo</button>
<button data-tab="bot" onclick="go('bot')" class="menu-btn">🤖 Falar com Bot</button>
<button data-tab="chat" onclick="go('chat')" class="menu-btn">💬 Logs & Atividade</button>
<button data-tab="fin" onclick="go('fin')" class="menu-btn">💰 Financeiro</button>
<div style="margin-top:auto;background:#1F2937;border-radius:12px;padding:12px">
<p class="mut">LOJA ATUAL</p><b id="lojaNomeSide">PlayNet MZ</b><p style="color:#4ade80;font-size:12px">● NUVEM • Admin: Marques</p>
<button onclick="abrirTrocarLoja()" class="pill branco" style="width:100%;margin-top:8px">🔄 Trocar Loja</button>
</div>
</aside>
<main>
<div id="page-dash" class="page active">
<div class="flex"><div><h1 id="saudacao" style="font-size:24px;margin:0">Olá, Marques 👋</h1><p class="mut">Painel ligado ao servidor na nuvem.</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><button onclick="openModal('qr')" id="btnWhats" class="pill verde">📱 WhatsApp: Conectar</button><button onclick="pararBot()" id="btnParar" class="pill amarelo">⏸️ Parar Bot</button><button onclick="retomarBot()" id="btnRetomar" class="pill verde" style="display:none">▶️ Ligar Bot</button><button onclick="openAdd()" class="pill branco">+ Novo Produto</button></div></div>
<div class="grid2">
<div class="card"><p class="mut">LUCRO POTENCIAL EM STOCK</p><b class="kpi" id="kpiLucro">0 MT</b></div>
<div class="card"><p class="mut">TOTAL EM STOCK</p><b class="kpi" id="kpiStock">0</b></div>
<div class="card"><p class="mut">PRODUTOS</p><b class="kpi" id="kpiProd">0</b></div>
<div class="card"><p class="mut">VALOR EM STOCK (VENDA)</p><b class="kpi" id="kpiValor">0 MT</b></div>
</div>
<div class="grid3">
<div class="card"><b>🤖 Falar com Bot - Direto no Painel</b><p class="mut">Testa respostas de cliente ou comandos de dono (!stock, !lucro, !sim1).</p>
<div style="display:flex;gap:8px;margin:10px 0"><button id="tabCliente" onclick="setModo('cliente')" class="tabBtn tabOn">🙋 Sou Cliente</button><button id="tabDono" onclick="setModo('dono')" class="tabBtn tabOff">👑 Sou Dono</button></div>
<div id="cmdChatDash" class="cmdBox">Bot: Olá 👋 Escreve OI ou MEGAS como cliente, ou muda para Sou Dono.</div>
<div style="display:flex;gap:8px;margin-top:8px"><input id="cmdInputDash" placeholder="Escreve OI ou MEGAS..." onkeydown="if(event.key==='Enter') enviarComando('Dash')"><button onclick="enviarComando('Dash')" class="pill verde">Enviar ➤</button></div>
<div id="chipsCliente" style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="chip" onclick="atalho('OI')">OI</button><button class="chip" onclick="atalho('MEGAS')">MEGAS</button><button class="chip" onclick="atalho('SALDO')">SALDO</button></div>
<div id="chipsDono" style="display:none;gap:6px;margin-top:8px;flex-wrap:wrap"><button class="chip" onclick="atalho('!stock')">!stock</button><button class="chip" onclick="atalho('!lucro')">!lucro</button><button class="chip" onclick="atalho('!sim1')">!sim1</button><button class="chip" onclick="atalho('!ajuda')">!ajuda</button><button class="chip" onclick="atalho('!parar')">⏸️ !parar</button><button class="chip" onclick="atalho('!ligar')">▶️ !ligar</button></div>
</div>
<div class="card"><b>Status WhatsApp</b><div style="background:#000;border-radius:12px;padding:16px;text-align:center;margin-top:12px"><p style="font-size:40px;margin:0">📱</p><p><b id="waNumero">+258 850264962</b></p><p class="mut" id="waStatus">A verificar estado...</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button onclick="openModal('qr')" class="pill branco" style="flex:1">Ver QR / Ligar</button><button onclick="pedirDesconectar()" class="pill vermelho-bg" style="flex:1">Desconectar</button></div><div style="display:flex;gap:8px;margin-top:8px"><button onclick="pararBot()" class="pill amarelo" style="flex:1">⏸️ Parar</button><button onclick="retomarBot()" class="pill verde" style="flex:1">▶️ Ligar</button></div><p class="mut" style="margin-top:8px">Ligado ao servidor na nuvem.</p></div></div>
</div>
<div class="card"><b>⚡ Ações Rápidas</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button onclick="go('prod')" class="pill amarelo">📦 Ir para Catálogo →</button><button onclick="go('bot')" class="pill verde">🤖 Falar com Bot →</button><button onclick="go('fin')" class="pill branco">💰 Ver Financeiro →</button></div></div>
</div>
<div id="page-prod" class="page">
<div class="flex"><div><h1 style="font-size:24px">📦 Catálogo</h1><p class="mut">Guarda produtos e stock no servidor.</p></div><button onclick="openAdd()" class="pill branco">+ Novo Produto</button></div>
<div class="card"><div class="flex"><b>Produtos • Stock • Lucro</b><div style="display:flex;gap:8px"><select id="filtro" onchange="render()" style="width:auto"><option value="todos">Todos</option><option value="baixo">Stock Baixo</option><option value="esgotado">Esgotado</option></select><input id="busca" oninput="render()" placeholder="Pesquisar..." style="width:160px"></div></div>
<div style="overflow-x:auto"><table><thead><tr><th>Produto</th><th>Venda</th><th>Custo</th><th>Lucro / Margem</th><th>Stock</th><th>Ações</th></tr></thead><tbody id="tbody"></tbody></table></div>
<p id="vazio" class="mut" style="text-align:center;display:none">Sem produtos. Clica em + Novo Produto.</p></div>
</div>
<div id="page-bot" class="page">
<h1 style="font-size:24px">🤖 Falar com Bot - Admin</h1><p class="mut">Testa comandos e respostas diretamente com o servidor.</p>
<div class="card"><div style="display:flex;gap:8px;margin-bottom:10px"><button id="tabCliente2" onclick="setModo('cliente')" class="tabBtn tabOn">🙋 Sou Cliente</button><button id="tabDono2" onclick="setModo('dono')" class="tabBtn tabOff">👑 Sou Dono</button></div><div id="cmdChatBot" class="cmdBox" style="height:320px">Bot: Olá 👋 Escreve OI ou MEGAS</div>
<div style="display:flex;gap:8px;margin-top:8px"><input id="cmdInputBot" placeholder="Escreve OI ou !stock..." onkeydown="if(event.key==='Enter') enviarComando('Bot')"><button onclick="enviarComando('Bot')" class="pill verde">Enviar ➤</button></div></div>
</div>
<div id="page-chat" class="page">
<h1 style="font-size:24px">💬 Logs do Servidor</h1><p class="mut">Atividade recente do bot na nuvem.</p>
<div id="chats" class="card"><div id="listaLogs" class="cmdBox" style="height:340px">A carregar logs...</div></div>
</div>
<div id="page-fin" class="page">
<h1 style="font-size:24px">💰 Financeiro</h1><p class="mut">Resumo do catálogo em stock.</p>
<div class="grid2"><div class="card"><p class="mut">LUCRO SE VENDER TUDO</p><b class="kpi" style="color:#4ade80" id="finLucro">0 MT</b></div><div class="card"><p class="mut">MARGEM MÉDIA</p><b class="kpi" id="finMargem">0%</b></div></div>
<div class="card"><b>Detalhe por Produto</b><div id="finLista" style="margin-top:12px"></div><button onclick="toast('Relatório financeiro atualizado')" class="pill verde" style="margin-top:12px">⬇ Gerar Relatório</button></div>
</div>
</main>
<nav>
<button onclick="go('dash')" data-tab="dash" class="nav-btn ativo">📊<br>Dashboard</button>
<button onclick="go('prod')" data-tab="prod" class="nav-btn">📦<br>Catálogo</button>
<button onclick="go('bot')" data-tab="bot" class="nav-btn">🤖<br>Bot</button>
<button onclick="go('fin')" data-tab="fin" class="nav-btn">💰<br>Financeiro</button>
</nav>
<div id="modal-add" class="modal"><div class="popup"><h2 id="modalTitle">+ Novo Produto</h2><input id="f-nome" placeholder="Nome: Pacote 1GB"><div style="display:flex;gap:8px"><input id="f-venda" type="number" placeholder="Venda MT"><input id="f-custo" type="number" placeholder="Custo MT"></div><input id="f-stock" type="number" placeholder="Stock"><p class="mut">Lucro calculado: <span id="prevLucro" style="color:#4ade80;font-weight:bold">0 MT</span></p><div style="display:flex;gap:8px"><button onclick="closeModal('add')" class="pill cinza" style="flex:1">Cancelar</button><button onclick="salvarProduto()" class="pill verde" style="flex:1">OK • Guardar ✅</button></div></div></div>
<div id="modal-acao" class="modal"><div class="popup2"><div id="acaoIcon" style="font-size:36px">📦</div><h2 id="acaoTitle">Mete Stock</h2><p class="mut" id="acaoSub"></p><input id="acaoVal" type="text" placeholder="Escreve aqui..." style="text-align:center;font-size:18px;font-weight:bold"><div style="display:flex;gap:8px;margin-top:12px"><button onclick="closeModal('acao')" class="pill cinza" style="flex:1">Cancelar</button><button onclick="confirmAcao()" class="pill verde" style="flex:1">OK ✅</button></div></div></div>
<div id="modal-confirm" class="modal"><div class="popup2"><div style="font-size:28px">⚠️</div><h2 id="confirmTitle">Tens certeza?</h2><p class="mut" id="confirmMsg"></p><div style="display:flex;gap:8px;margin-top:16px"><button onclick="closeModal('confirm')" class="pill cinza" style="flex:1">Cancelar</button><button onclick="execConfirm()" class="pill" style="flex:1;background:#ef4444;color:#fff">OK • Sim</button></div></div></div>
<div id="modal-qr" class="modal"><div class="popup3"><h2>Conectar WhatsApp</h2><p class="mut">WhatsApp &gt; Aparelhos ligados &gt; Escaneia o QR</p><img id="fotoQR" src="qr.png" style="width:220px;height:220px;object-fit:contain"><p class="mut" id="qrTexto">A carregar QR...</p><button onclick="ligarBot()" class="pill verde" style="width:100%;margin-top:8px">📱 Conectar / Ligar Bot</button><button onclick="pararBot()" class="pill amarelo" style="width:100%;margin-top:8px">⏸️ Parar Bot - Pausa sem Logout</button><button onclick="retomarBot()" class="pill verde" style="width:100%;margin-top:8px">▶️ Ligar Bot - Volta sem QR</button><button onclick="gerarQRNovo()" class="pill branco" style="width:100%;margin-top:8px;border:1px solid #000">🔄 Gerar QR Novo</button><button onclick="desligarBot()" class="pill" style="width:100%;margin-top:8px;background:#ef4444;color:#fff">🚪 Desconectar / Logout</button><button onclick="confirmQR()" class="pill" style="width:100%;margin-top:8px;background:#000;color:#fff">OK • Já Escaneei ✅</button><button onclick="closeModal('qr')" style="background:none;margin-top:8px">Cancelar</button></div></div>
<div id="toasts"></div>
<script>
var produtos = [];
try{ produtos = JSON.parse(localStorage.getItem('bot_produtos') || '[]'); }catch(e){ produtos = []; }
function num(v){ var n = Number(v); return isNaN(n) ? 0 : n; }
function norm(p,i){ return { id: p.id || i+1, nome: p.nome || 'Produto', venda: num(p.venda ?? p.preco), preco: num(p.venda ?? p.preco), custo: num(p.custo), stock: num(p.stock ?? 0), emoji: p.emoji || '📦' }; }
produtos = produtos.map(norm);
var editIndex = -1, acaoIndex = -1, acaoTipo = 0, confirmarFn = null;
var estadoBot = 'desconectado';
var modoAtual = 'cliente';
var API = '';
function save(){ try{ localStorage.setItem('bot_produtos', JSON.stringify(produtos)); }catch(e){} fetch(API + '/api/produtos',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(produtos)}).catch(function(){}); }
function toast(msg){ var d=document.createElement('div'); d.className='toast'; d.innerText='✅ '+msg; document.getElementById('toasts').appendChild(d); setTimeout(function(){ d.remove(); },3000); }
function go(tab){ var ps=document.querySelectorAll('.page'); for(var i=0;i<ps.length;i++) ps[i].classList.remove('active'); document.getElementById('page-'+tab).classList.add('active'); var mb=document.querySelectorAll('.menu-btn'); for(var j=0;j<mb.length;j++){ mb[j].classList.toggle('active', mb[j].getAttribute('data-tab')===tab); } var nb=document.querySelectorAll('.nav-btn'); for(var k=0;k<nb.length;k++){ nb[k].classList.toggle('ativo', nb[k].getAttribute('data-tab')===tab); } window.scrollTo(0,0); if(tab==='fin') renderFin(); if(tab==='chat') atualizarStatus(); }
function openModal(id){ document.getElementById('modal-'+id).classList.add('open'); if(id==='qr') mostrarFotoQR(); }
function closeModal(id){ document.getElementById('modal-'+id).classList.remove('open'); }
function pedirConfirm(titulo,msg,fn){ document.getElementById('confirmTitle').innerText=titulo; document.getElementById('confirmMsg').innerText=msg; confirmarFn=fn; openModal('confirm'); }
function execConfirm(){ closeModal('confirm'); if(confirmarFn) confirmarFn(); confirmarFn=null; }
function pedirDesconectar(){ pedirConfirm('Desconectar WhatsApp?','O bot vai parar e limpar a sessão.', function(){ desligarBot(); }); }
function atualizarUIBot(){
  var btnWhats = document.getElementById('btnWhats');
  var wa = document.getElementById('waStatus');
  var bp = document.getElementById('btnParar');
  var br = document.getElementById('btnRetomar');
  if(estadoBot==='pausado'){ btnWhats.innerText='📱 WhatsApp: Pausado ⏸️'; wa.innerText='PAUSADO ⏸️ - Clica Ligar para voltar'; if(bp) bp.style.display='none'; if(br) br.style.display='inline-block'; }
  else if(estadoBot==='conectado'){ btnWhats.innerText='📱 WhatsApp: Conectado ✅'; wa.innerText='Conectado • A responder clientes'; if(bp) bp.style.display='inline-block'; if(br) br.style.display='none'; }
  else if(estadoBot==='qr'){ btnWhats.innerText='📱 WhatsApp: A aguardar QR 🟡'; wa.innerText='QR disponível - clica Ver QR / Ligar'; }
  else { btnWhats.innerText='📱 WhatsApp: Desconectado 🔴'; wa.innerText='Desconectado - clica Ver QR / Ligar'; if(bp) bp.style.display='inline-block'; if(br) br.style.display='none'; }
}
function setModo(m){ modoAtual=m; var c1=document.getElementById('tabCliente'), d1=document.getElementById('tabDono'), c2=document.getElementById('tabCliente2'), d2=document.getElementById('tabDono2'); if(m==='cliente'){ c1.className='tabBtn tabOn'; d1.className='tabBtn tabOff'; c2.className='tabBtn tabOn'; d2.className='tabBtn tabOff'; document.getElementById('chipsCliente').style.display='flex'; document.getElementById('chipsDono').style.display='none'; document.getElementById('cmdInputDash').placeholder='Escreve OI ou MEGAS...'; document.getElementById('cmdInputBot').placeholder='Escreve OI ou MEGAS...'; } else { c1.className='tabBtn tabOff'; d1.className='tabBtn tabOn'; c2.className='tabBtn tabOff'; d2.className='tabBtn tabOn'; document.getElementById('chipsCliente').style.display='none'; document.getElementById('chipsDono').style.display='flex'; document.getElementById('cmdInputDash').placeholder='Escreve !stock, !lucro, !sim1...'; document.getElementById('cmdInputBot').placeholder='Escreve !stock, !lucro, !sim1...'; } }
function render(){
  var busca=(document.getElementById('busca').value||'').toLowerCase();
  var filtro=document.getElementById('filtro').value;
  var tb=document.getElementById('tbody'); tb.innerHTML='';
  var filtrados=[];
  for(var a=0;a<produtos.length;a++){ var pp=produtos[a]; if((pp.nome||'').toLowerCase().indexOf(busca)===-1) continue; if(filtro==='baixo' && !(pp.stock>0 && pp.stock<5)) continue; if(filtro==='esgotado' && pp.stock!==0) continue; filtrados.push(pp); }
  document.getElementById('vazio').style.display = filtrados.length ? 'none' : 'block';
  for(var b=0;b<filtrados.length;b++){ var p=filtrados[b]; var idx=produtos.indexOf(p); var lucro=num(p.venda)-num(p.custo); var margem=num(p.venda)?Math.round(lucro/num(p.venda)*100):0; var badge = num(p.stock)===0 ? '<span class="badge b-vermelho">ESGOTADO</span>' : num(p.stock)<5 ? '<span class="badge b-amarelo">'+num(p.stock)+' • BAIXO</span>' : '<span class="badge b-verde">'+num(p.stock)+' em stock</span>'; tb.innerHTML += '<tr><td><span style="font-size:20px">'+p.emoji+'</span> <b>'+p.nome+'</b></td><td>'+num(p.venda)+' MT</td><td>'+num(p.custo)+' MT</td><td><b style="color:#4ade80">'+lucro+' MT</b> <span class="mut">'+margem+'%</span></td><td>'+badge+'</td><td><button onclick="openAcao('+idx+',0)" class="pill amarelo" style="font-size:12px;padding:6px 10px">📦 Mete Stock</button> <button onclick="openAcao('+idx+',1)" class="pill azul" style="font-size:12px;padding:6px 10px">Mudar Preço</button> <button onclick="verLucro('+idx+')" class="pill branco" style="font-size:12px;padding:6px 10px">💰 Lucro</button> <button onclick="editar('+idx+')" class="pill cinza" style="font-size:12px;padding:6px 10px">✏️</button> <button onclick="pedirApagar('+idx+')" class="pill vermelho-bg" style="font-size:12px;padding:6px 10px">🗑️</button></td></tr>'; }
  var lt=0, ts=0, vt=0; for(var s=0;s<produtos.length;s++){ lt += (num(produtos[s].venda)-num(produtos[s].custo))*num(produtos[s].stock); ts += num(produtos[s].stock); vt += num(produtos[s].venda)*num(produtos[s].stock); }
  document.getElementById('kpiLucro').innerText = lt.toLocaleString() + ' MT';
  document.getElementById('kpiStock').innerText = ts;
  document.getElementById('kpiProd').innerText = produtos.length;
  document.getElementById('kpiValor').innerText = vt.toLocaleString() + ' MT';
}
function renderFin(){ var lt=0; for(var i=0;i<produtos.length;i++) lt += (num(produtos[i].venda)-num(produtos[i].custo))*num(produtos[i].stock); var sm=0; for(var j=0;j<produtos.length;j++){ if(num(produtos[j].venda)) sm += (num(produtos[j].venda)-num(produtos[j].custo))/num(produtos[j].venda)*100; } var med = produtos.length ? Math.round(sm/produtos.length) : 0; document.getElementById('finLucro').innerText = lt.toLocaleString() + ' MT'; document.getElementById('finMargem').innerText = med + '%'; var h=''; for(var k=0;k<produtos.length;k++){ h += '<div style="display:flex;justify-content:space-between;background:#000;border-radius:12px;padding:12px;margin:6px 0;font-size:14px"><span>'+produtos[k].emoji+' '+produtos[k].nome+' • '+num(produtos[k].stock)+' pcs</span><b style="color:#4ade80">'+(((num(produtos[k].venda)-num(produtos[k].custo))*num(produtos[k].stock)).toLocaleString())+' MT lucro</b></div>'; } document.getElementById('finLista').innerHTML = h; }
function openAdd(){ editIndex=-1; document.getElementById('modalTitle').innerText='+ Novo Produto'; document.getElementById('f-nome').value=''; document.getElementById('f-venda').value=''; document.getElementById('f-custo').value=''; document.getElementById('f-stock').value=''; document.getElementById('prevLucro').innerText='0 MT'; openModal('add'); }
function confirmQR(){ closeModal('qr'); atualizarStatus(); toast('A verificar conexão...'); }
function abrirTrocarLoja(){ acaoTipo=2; document.getElementById('acaoIcon').innerText='🏪'; document.getElementById('acaoTitle').innerText='Trocar Loja'; document.getElementById('acaoSub').innerText='Escreve o nome da nova loja'; document.getElementById('acaoVal').value=''; document.getElementById('acaoVal').type='text'; openModal('acao'); }
function openAcao(i,tipo){ acaoIndex=parseInt(i); acaoTipo=tipo; var p=produtos[acaoIndex]; document.getElementById('acaoIcon').innerText = tipo===0 ? '📦' : '💲'; document.getElementById('acaoTitle').innerText = tipo===0 ? 'Mete Stock' : 'Mudar Preço'; document.getElementById('acaoSub').innerText = p.nome + ' • Atual: ' + (tipo===0 ? p.stock + ' em stock' : p.venda + ' MT'); document.getElementById('acaoVal').value=''; document.getElementById('acaoVal').type='number'; openModal('acao'); }
function confirmAcao(){
  var val=document.getElementById('acaoVal').value.trim();
  if(acaoTipo===2){ if(!val){ toast('Escreve o nome'); return; } document.getElementById('lojaNomeSide').innerText=val; document.getElementById('saudacao').innerText='Olá, Dono da '+val+' 👋'; closeModal('acao'); toast('Loja trocada para '+val); return; }
  var v=parseInt(val); if(isNaN(v)){ toast('Escreve um número'); return; }
  if(acaoTipo===0) produtos[acaoIndex].stock=v; else { produtos[acaoIndex].venda=v; produtos[acaoIndex].preco=v; }
  save(); render(); closeModal('acao'); toast('Guardado! ✅');
}
function verLucro(i){ i=parseInt(i); var p=produtos[i]; pedirConfirm('💰 Lucro: '+p.nome,'Venda '+num(p.venda)+' MT - Custo '+num(p.custo)+' MT = '+(num(p.venda)-num(p.custo))+' MT por peça. Se venderes '+num(p.stock)+' peças, lucras '+((num(p.venda)-num(p.custo))*num(p.stock))+' MT.', function(){ toast('Lucro confirmado'); }); }
function editar(i){ i=parseInt(i); editIndex=i; var p=produtos[i]; document.getElementById('modalTitle').innerText='✏️ Editar Produto'; document.getElementById('f-nome').value=p.nome; document.getElementById('f-venda').value=p.venda; document.getElementById('f-custo').value=p.custo; document.getElementById('f-stock').value=p.stock; openModal('add'); }
function pedirApagar(i){ i=parseInt(i); var nome=produtos[i].nome; pedirConfirm('Apagar '+nome+'?','Se clicares OK, este produto será removido.', function(){ produtos.splice(i,1); save(); render(); toast('Produto apagado'); }); }
function salvarProduto(){ var n=document.getElementById('f-nome').value.trim(); var v=parseInt(document.getElementById('f-venda').value); var c=parseInt(document.getElementById('f-custo').value)||0; var s=parseInt(document.getElementById('f-stock').value)||0; if(!n||isNaN(v)){ toast('Preenche nome e preço'); return; } if(editIndex>=0){ produtos[editIndex]={id:produtos[editIndex].id,nome:n,venda:v,preco:v,custo:c,stock:s,emoji:produtos[editIndex].emoji}; toast('Produto atualizado'); } else { produtos.push({id:Date.now(),nome:n,venda:v,preco:v,custo:c,stock:s,emoji:'📦'}); toast('Produto adicionado'); } save(); render(); closeModal('add'); }
function updLucro(){ var v=parseInt(document.getElementById('f-venda').value)||0; var c=parseInt(document.getElementById('f-custo').value)||0; document.getElementById('prevLucro').innerText=(v-c)+' MT'; }
document.getElementById('f-venda').addEventListener('input', updLucro);
document.getElementById('f-custo').addEventListener('input', updLucro);
function addMsg(boxId, quem, texto){ var box=document.getElementById(boxId); if(!box) return; var d=document.createElement('div'); d.className='cmdMsg '+(quem==='eu'?'eu':'bot'); d.innerText = (quem==='eu' ? 'Tu: ' : 'Bot: ') + texto; box.appendChild(d); box.scrollTop = box.scrollHeight; }
function enviarComando(qual){
  var input = document.getElementById('cmdInput'+qual);
  var texto = input.value.trim(); if(!texto) return;
  var boxId = 'cmdChat'+qual;
  addMsg(boxId,'eu',texto); input.value='';
  var url = modoAtual==='dono' ? API + '/api/comando' : API + '/api/falar';
  fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({texto:texto, mensagem:texto, comando:texto})}).then(function(r){ return r.json(); }).then(function(d){
    addMsg(boxId,'bot', d.resposta || d.reply || 'Sem resposta');
    if(d.produtos){ produtos = d.produtos.map(norm); try{ localStorage.setItem('bot_produtos', JSON.stringify(produtos)); }catch(e){} render(); }
    if(d.pausado){ estadoBot='pausado'; atualizarUIBot(); }
    else if(d.resposta && d.resposta.indexOf('LIGADO')!==-1){ estadoBot='conectado'; atualizarUIBot(); }
  }).catch(function(){ addMsg(boxId,'bot','❌ Sem ligação ao servidor na nuvem.'); });
}
function atalho(txt){ if(document.getElementById('page-bot').classList.contains('active')){ document.getElementById('cmdInputBot').value=txt; enviarComando('Bot'); } else { document.getElementById('cmdInputDash').value=txt; enviarComando('Dash'); } }
function pararBot(){
  fetch(API + '/api/parar',{method:'POST'}).then(function(r){ return r.json(); }).then(function(d){ estadoBot='pausado'; atualizarUIBot(); toast('Bot PAUSADO ⏸️'); }).catch(function(){});
}
function retomarBot(){
  fetch(API + '/api/retomar',{method:'POST'}).then(function(r){ return r.json(); }).then(function(d){ estadoBot='conectado'; atualizarUIBot(); toast('Bot LIGADO ✅'); }).catch(function(){});
}
function ligarBot(){
  fetch(API + '/api/ligar',{method:'POST'}).then(function(r){ return r.json(); }).then(function(d){
    if(d && d.jaConectado){ estadoBot='conectado'; atualizarUIBot(); toast('Já estava conectado ✅'); }
    else { toast('A ligar WhatsApp na nuvem...'); setTimeout(mostrarFotoQR,2500); setTimeout(mostrarFotoQR,6000); }
  }).catch(function(){});
}
function gerarQRNovo(){
  if(!confirm('Gerar QR novo? Vai desconectar a sessão atual.')) return;
  fetch(API + '/api/desligar',{method:'POST'}).then(function(){ return fetch(API + '/api/conectar'); }).then(function(){ setTimeout(mostrarFotoQR,2500); setTimeout(mostrarFotoQR,6000); toast('QR novo a gerar...'); }).catch(function(){});
}
function desligarBot(){
  fetch(API + '/api/desligar',{method:'POST'}).catch(function(){});
  estadoBot='desconectado'; atualizarUIBot();
  var img=document.getElementById('fotoQR'); if(img) img.style.display='none';
  toast('Desconectado ✅');
}
function mostrarFotoQR(){ var img=document.getElementById('fotoQR'); var txt=document.getElementById('qrTexto'); img.src='qr.png?t='+Date.now(); img.style.display='block'; img.onload=function(){ txt.innerText='Escaneia o QR Code com o WhatsApp ✅'; }; img.onerror=function(){ txt.innerText='Ainda não há QR. Clica Conectar / Ligar Bot.'; }; }
function atualizarStatus(){
  fetch(API + '/api/status').then(function(r){ return r.json(); }).then(function(d){
    if(d.pausado) estadoBot='pausado';
    else if(d.conectado) estadoBot='conectado';
    else if(d.temQR) estadoBot='qr';
    else estadoBot='desconectado';
    if(d.numero) document.getElementById('waNumero').innerText = String(d.numero).split(':')[0];
    var boxLogs = document.getElementById('listaLogs');
    if(boxLogs && Array.isArray(d.logs)) boxLogs.innerText = d.logs.join('\n') || 'Sem logs ainda.';
    atualizarUIBot();
  }).catch(function(){});
  fetch(API + '/api/produtos').then(function(r){ return r.json(); }).then(function(d){
    if(Array.isArray(d) && d.length){
      var novo = JSON.stringify(d.map(norm));
      var atual = JSON.stringify(produtos);
      if(atual !== novo){ produtos = d.map(norm); try{ localStorage.setItem('bot_produtos', JSON.stringify(produtos)); }catch(e){} render(); }
    }
  }).catch(function(){});
}
setInterval(atualizarStatus, 5000);
atualizarStatus();
atualizarUIBot();
render();
</script>
</body>
</html>
```[cite: 22]

### Passos finais para subir na nuvem
* Substitui o `index.js` e o `painel.html` no teu repositório do GitHub e faz `push` para o branch `main`[cite: 20, 22].
* Garante que o `package.json` tem `@whiskeysockets/baileys`, `express` e `qrcode`, e define `GROQ_API_KEY` nas variáveis de ambiente do servidor na nuvem.
* Abre o link do painel na nuvem e clica em **Ver QR / Ligar** → **Conectar / Ligar Bot** para escanear o QR Code[cite: 22].

```
