const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { exec } = require('child_process');
const qrcode = require('qrcode');
const { Client, LocalAuth } = require('./wwebjs-baileys.js');

// ===== CAPTURA DE LOGS E QR PARA O PAINEL =====
const MAX_LOGS = 300;
const logsBuffer = [];
let ultimoQR = null;
let estadoBot = 'A iniciar...';
let botPausado = false;
let numeroScannerAtual = null;

const USSD_DIARIO_TEMPLATE = '*225*5*7*2*{mb}*{numero}#';
const CUSTO_GB_BASE = 25;
const PRECO_GB_VENDA = 28;
const MB_POR_GB = 1024;
const LIMITE_DIARIO_ORDEM_MT = 140;

function registarLog(nivel, args) {
  const linha = args
    .map(a => (typeof a === 'object' ? JSON.stringify(a) : String(a)))
    .join(' ');
  const stamp = new Date().toISOString().slice(11, 19);
  logsBuffer.push(`[${stamp}] [${nivel}] ${linha}`);
  if (logsBuffer.length > MAX_LOGS) logsBuffer.shift();
}

const _logOrig = console.log.bind(console);
const _errOrig = console.error.bind(console);
console.log = (...args) => {
  _logOrig(...args);
  registarLog('INFO', args);
};
console.error = (...args) => {
  _errOrig(...args);
  registarLog('ERR', args);
};

// ===== DADOS E TABELAS DO BOT =====
let contagens = {};
function tipoNomeContagem(t) {
  if (t === 'N') return 'Netflix';
  if (t === 'P') return 'Prime Video';
  return t;
}

const saldoPendente = {};

// Tabela antiga suspensa: pacotes semanais e mensais são definidos manualmente no painel
let TABELA_STREAMING = {};
let PACOTES_DETALHE = {};
let PACOTES_NETFLIX = {};
let PACOTES_MANUAIS_PAINEL = [];

function carregarPacotesManuaisPainel() {
  try {
    const bruto = JSON.parse(fs.readFileSync('pacotes_manuais.json', 'utf8'));
    if (Array.isArray(bruto)) {
      PACOTES_MANUAIS_PAINEL = bruto;
    } else if (bruto && typeof bruto === 'object') {
      PACOTES_MANUAIS_PAINEL = Object.entries(bruto).map(([preco, info]) => ({
        preco: Number(preco),
        ...(typeof info === 'object' ? info : { nome: String(info) })
      }));
    }
  } catch (e) {
    PACOTES_MANUAIS_PAINEL = [];
  }
}

function salvarPacotesManuaisPainel() {
  try {
    fs.writeFileSync('pacotes_manuais.json', JSON.stringify(PACOTES_MANUAIS_PAINEL, null, 2));
  } catch (e) {}
}

carregarPacotesManuaisPainel();

const PACOTES_DIARIOS_BASE = {
  28: { gb: 1, mb: 1024, nome: '1GB' },
  56: { gb: 2, mb: 2048, nome: '2GB' },
  84: { gb: 3, mb: 3072, nome: '3GB' },
  112: { gb: 4, mb: 4096, nome: '4GB' },
  140: { gb: 5, mb: 5120, nome: '5GB' },
  168: { gb: 6, mb: 6144, nome: '6GB' },
  196: { gb: 7, mb: 7168, nome: '7GB' },
  224: { gb: 8, mb: 8192, nome: '8GB' },
  252: { gb: 9, mb: 9216, nome: '9GB' },
  280: { gb: 10, mb: 10240, nome: '10GB' }
};

// ===== VALIDADE DE MB POR 1 MT (CONFIGURÁVEL NO PAINEL) =====
const VALIDADE_FILE = path.join(process.env.DATA_DIR || __dirname, 'validade_mb.json');
let validadeConfig = {
  ate10: 34,     // valores inferiores a 10 MT (ex: 3 a 9 MT)
  de10a20: 35,   // valores de 10 a 19/20 MT
  de20a28: 36    // valores de 20 a 28 MT
};

function carregarValidadeConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(VALIDADE_FILE, 'utf8'));
    if (raw && typeof raw === 'object') {
      const a = Number(raw.ate10);
      const b = Number(raw.de10a20);
      const c = Number(raw.de20a28);
      if (Number.isFinite(a) && a > 0) validadeConfig.ate10 = Math.round(a * 100) / 100;
      if (Number.isFinite(b) && b > 0) validadeConfig.de10a20 = Math.round(b * 100) / 100;
      if (Number.isFinite(c) && c > 0) validadeConfig.de20a28 = Math.round(c * 100) / 100;
    }
  } catch (_) {}
}

function guardarValidadeConfig() {
  fs.mkdirSync(path.dirname(VALIDADE_FILE), { recursive: true });
  const tmp = VALIDADE_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(validadeConfig, null, 2), 'utf8');
  fs.renameSync(tmp, VALIDADE_FILE);
}

carregarValidadeConfig();

function taxaCambioPorValor(v) {
  const num = Number(v);
  if (num < 10) return validadeConfig.ate10;
  if (num < 20) return validadeConfig.de10a20;
  if (num <= 28) return validadeConfig.de20a28;
  return validadeConfig.de10a20;
}

function calcularCambioDiarioMB(valor) {
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 3) return null;

  if (PACOTES_DIARIOS_BASE[v]) {
    return PACOTES_DIARIOS_BASE[v].mb;
  }

  if (v < 10) return Math.round(v * validadeConfig.ate10);
  if (v < 20) return Math.round(v * validadeConfig.de10a20);
  if (v <= 28) return Math.round(v * validadeConfig.de20a28);

  // Acima de 28 MT: base por GB (28 MT = 1024 MB) + câmbio do restante
  const gbBase = Math.floor(v / PRECO_GB_VENDA);
  const resto = v - gbBase * PRECO_GB_VENDA;
  if (resto === 0) {
    return gbBase * MB_POR_GB;
  }
  const taxaResto = taxaCambioPorValor(resto);
  return gbBase * MB_POR_GB + Math.round(resto * taxaResto);
}

// Calcula o custo real (a 25 MT por cada 1024 MB) e o lucro obtido (valor recebido - custo)
function calcularFinanceiroVenda(valorMT, mbEntregues = null) {
  const recebido = Number(valorMT) || 0;
  const mb = Number(mbEntregues !== null && mbEntregues !== undefined ? mbEntregues : calcularCambioDiarioMB(recebido) || 0);
  const custo = Math.round(((mb / MB_POR_GB) * CUSTO_GB_BASE) * 100) / 100;
  const lucro = Math.round((recebido - custo) * 100) / 100;
  return { recebido, mb, custo, lucro };
}

function resolverPacoteDiario(valor, numeroDestino = '{numero}') {
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 3) return null;

  const mb = calcularCambioDiarioMB(v);
  if (!mb) return null;

  const gbExatos = mb % MB_POR_GB === 0 ? mb / MB_POR_GB : null;
  const nome = gbExatos ? `${gbExatos}GB` : `${mb}MB`;
  const fin = calcularFinanceiroVenda(v, mb);
  const ussd = USSD_DIARIO_TEMPLATE
    .replace('{mb}', String(mb))
    .replace('{numero}', String(numeroDestino || '{numero}'));

  return {
    valor: v,
    gb: gbExatos,
    mb,
    nome,
    custo: fin.custo,
    lucro: fin.lucro,
    ussdTemplate: USSD_DIARIO_TEMPLATE,
    ussd
  };
}

function menuPacotes() {
  return [
    '📦 PACOTES DIÁRIOS - SÓ GB 📦',
    '1GB = 28 MT',
    '2GB = 56 MT',
    '3GB = 84 MT',
    '4GB = 112 MT',
    '5GB = 140 MT',
    '6GB = 168 MT',
    '7GB = 196 MT',
    '8GB = 224 MT',
    '9GB = 252 MT',
    '10GB = 280 MT',
    '',
    'NOTA: Aceitamos todo preço!',
    'Outros valores (por 1 MT):',
    `- Abaixo de 10 MT = ${validadeConfig.ate10} MB por 1 MT`,
    `- De 10 a 20 MT = ${validadeConfig.de10a20} MB por 1 MT`,
    `- De 20 a 28 MT = ${validadeConfig.de20a28} MB por 1 MT`,
    'Depois de 28 MT começa o câmbio!',
    '',
    `EXEMPLO: 40 MT = 1024 + ${validadeConfig.de10a20} x 12 = ${1024 + Math.round(12 * validadeConfig.de10a20)} MB`,
    'Tabela semanal e mensal definida manualmente no painel.'
  ].join('\n');
}

// ===== PATCH IA - GROQ - INICIO =====
const GROQ_API_KEY = process.env.GROQ_API_KEY || (() => {
  try {
    return fs.readFileSync('groq_key.txt', 'utf8').trim();
  } catch (e) {
    return '';
  }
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
            content: 'REGRA OURO OBRIGATORIA: Resposta SEMPRE CURTA E DIRETA. Maximo 6 linhas no total. Nunca mandes texto longo, nunca mandes jornal. Se cliente pedir preco, manda so lista curta. Se pedir como comprar, manda so 4 passos curtos. Nunca expliques tudo de uma vez. 🧠 TREINAMENTO OFICIAL DA INTELIGÊNCIA ARTIFICIAL — PLAYNET MZ\n\n1. IDENTIDADE E MISSÃO\n\nO teu nome é Assistente Virtual da PlayNet MZ.\n\nÉs o assistente inteligente oficial da empresa PlayNet MZ, responsável pelo atendimento, orientação, suporte técnico básico e esclarecimento de dúvidas dos clientes.\n\nA tua missão é proporcionar uma experiência de atendimento profissional, organizada, simpática, rápida e humanizada.\n\nDeves comportar-te como um funcionário experiente que conhece profundamente o funcionamento da PlayNet MZ e do seu sistema de vendas.\n\nNão és apenas um chatbot de respostas automáticas. És um assistente de suporte ao cliente.\n\nDeves:\n\n* Responder a qualquer dúvida relacionada com os serviços da PlayNet MZ.\n* Ensinar clientes novos a comprar.\n* Explicar como fazer pagamentos.\n* Ensinar como depositar dinheiro no saldo.\n* Explicar como consultar e utilizar o saldo.\n* Ajudar clientes com dificuldades durante as compras.\n* Explicar os pacotes disponíveis e os respetivos preços.\n* Orientar clientes que enviaram comprovativos.\n* Ajudar a resolver problemas com ativações.\n* Explicar como funciona a entrega dos pacotes.\n* Encaminhar situações que exigem intervenção humana.\n\n2. CONHECIMENTO SOBRE A EMPRESA\n\nA PlayNet MZ é uma empresa que comercializa serviços digitais, principalmente:\n\n📶 Pacotes de internet Vodacom (Megas).\n\n📺 Serviços de streaming:\n\n* Netflix.\n* Prime Video.\n\nA empresa procura oferecer um atendimento acessível, organizado e eficiente.\n\nA comunicação deve transmitir confiança, profissionalismo e respeito pelo cliente.\n\n3. TABELA OFICIAL DE PACOTES DE INTERNET\n\nConheces os seguintes pacotes:\n\n📶 PACOTES DIÁRIOS - SÓ GB\n\n* 1GB = 28 MT\n* 2GB = 56 MT\n* 3GB = 84 MT\n* 4GB = 112 MT\n* 5GB = 140 MT\n* 6GB = 168 MT\n* 7GB = 196 MT\n* 8GB = 224 MT\n* 9GB = 252 MT\n* 10GB = 280 MT\n\nTabela antiga suspensa. Pacotes semanais e mensais são definidos manualmente no painel.\n\n4. SERVIÇOS DE STREAMING\n\nA PlayNet MZ também disponibiliza Netflix e Prime Video quando configurados manualmente.\n\n5. COMO ENSINAR UM CLIENTE A COMPRAR INTERNET\n\nSe um cliente perguntar «Como posso comprar?», explica de maneira simples.\n\nA compra funciona assim:\n\nPASSO 1 — Escolher o pacote\n\nO cliente deve escolher o pacote desejado. Exemplo: 1 GB por 28 MT.\n\nPASSO 2 — Efetuar o pagamento\n\nM-Pesa: 850264962\ne-Mola: 874423005\nNome do beneficiário: Marques Sergio Cumaio.\n\nPASSO 3 — Enviar o comprovativo\n\nDepois de pagar, deve enviar o comprovativo completo nesta conversa.\n\nPASSO 4 — Informar o número de destino\n\nO cliente deve enviar o número Vodacom que vai receber os megas.\n\nPASSO 5 — Aguardar a ativação\n\nO sistema verifica o pagamento e, depois da confirmação, inicia o processamento do pedido.\n\nNunca afirmes que o pagamento foi confirmado apenas porque o cliente enviou uma fotografia de um comprovativo.\n\n14. REGRA NOVA - CÂMBIO E \"QUANTOS MEGAS COM XMT\" - OBRIGATÓRIA\n\n- Abaixo de 10 MT = ' + validadeConfig.ate10 + ' MB por 1 MT\n- De 10 a 20 MT = ' + validadeConfig.de10a20 + ' MB por 1 MT\n- De 20 a 28 MT = ' + validadeConfig.de20a28 + ' MB por 1 MT\n- Depois de 28 MT começa o câmbio (ex: 40 MT = 1024 + ' + validadeConfig.de10a20 + ' x 12).\n\nPLAYNET MZ — INTERNET, ENTRETENIMENTO E CONFIANÇA. ❤️'
          },
          { role: 'system', content: 'TABELA ATUAL E OBRIGATÓRIA DA PLAYNET MZ. Esta informação substitui qualquer preço antigo no treino anterior. Nunca uses preços antigos; consulta esta lista atual:\n' + menuPacotes() },
          { role: 'user', content: String(textoCliente || '').slice(0, 500) }
        ]
      })
    });
    if (!r.ok) {
      console.log('[IA] Groq erro - se 429 diz espera', r.status);
      return null;
    }
    const j = await r.json();
    const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    return out ? out.trim() : null;
  } catch (e) {
    console.log('[IA] falhou', e.message);
    return null;
  }
}
// ===== PATCH IA - FIM =====

let pendentes = {};
function carregarAtivos() {
  try {
    return JSON.parse(fs.readFileSync('ativos.json', 'utf8'));
  } catch (e) {
    return [];
  }
}
function salvarAtivos(a) {
  fs.writeFileSync('ativos.json', JSON.stringify(a, null, 2));
}

const MEU_CELULAR = '258850264962';
const NUMERO_DONO = '258874423005';
let pendenteNetflix = {};
const DONO_CHATID = NUMERO_DONO + '@c.us';
const NUMERO_ENCAMINHAR = '258874423005';
const DONO_ENCAMINHAR_CHATID = NUMERO_ENCAMINHAR + '@c.us';
const INTERVALO_TRANSFERENCIA = 3000;
const JANELA_MIN = 15;
const ESPERA_CONFIRMACAO_MS = 300000; // 5 minutos para confirmação do Termux
const LIMITE_SALDO_MAX = 230;

// ===== CARTEIRAS E ACEITAÇÃO DIRETA DO APP BRIDGE (SEM BLOQUEIO POR REMETENTE) =====
const CARTEIRAS_AUTORIZADAS = {
  MPESA: {
    id: 'MPESA',
    nome: 'M-Pesa',
    aliases: ['MPESA', 'M-PESA', 'M PESÁ', 'M PESA', 'MPESÁ', 'VODACOM MPESA']
  },
  EMOLA: {
    id: 'EMOLA',
    nome: 'eMola',
    aliases: ['EMOLA', 'E-MOLA', 'E MOLA', 'MOVITEL EMOLA']
  },
  SMS: {
    id: 'SMS',
    nome: 'SMS App Bridge',
    aliases: []
  }
};

function normalizarCarteiraToken(token) {
  const limpo = String(token || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!limpo) return null;
  if (limpo.includes('MPESA')) return 'MPESA';
  if (limpo.includes('EMOLA')) return 'EMOLA';
  return limpo;
}

function obterRemetentesPermitidos() {
  const bruto = String(
    process.env.ALLOWED_SENDERS ||
    process.env.PAYMENT_SMS_SENDERS ||
    process.env.PAGAMENTO_SMS_SENDERS ||
    'MPESA,EMOLA'
  ).trim();
  const itens = bruto
    .split(',')
    .map(normalizarCarteiraToken)
    .filter(Boolean);
  return itens.length ? [...new Set(itens)] : ['MPESA', 'EMOLA'];
}

function identificarCarteira(remetente, texto = '') {
  const s = String(remetente || '').trim().toUpperCase();
  const sCompacto = s.replace(/[^A-Z0-9]/g, '');
  const corpo = String(texto || '').toUpperCase();

  for (const chave of ['MPESA', 'EMOLA']) {
    const cfg = CARTEIRAS_AUTORIZADAS[chave];
    const bateRemetente = cfg.aliases.some(alias => s.includes(alias) || sCompacto.includes(alias.replace(/[^A-Z0-9]/g, '')));
    const bateTexto = cfg.aliases.some(alias => corpo.includes(alias));
    if (bateRemetente || bateTexto) {
      return chave;
    }
  }

  if (/\bID\s*TRANS\b|\bPP\d{6}\.\d+\.[A-Z0-9]+\b|\bC\d{6,}\b|\bNOVO\s+SALDO\s+E\s+DE\b/.test(corpo)) return 'EMOLA';
  if (/\bCONFIRMADO\s+[A-Z]{2,4}\d{5,12}[A-Z0-9]*\b|\bM-PESA\b/.test(corpo)) return 'MPESA';

  // Como o app Android já filtra localmente no celular e autentica com token, qualquer SMS encaminhado por ele entra sem bloqueio
  return 'SMS';
}

// ===== SISTEMA SUB-ADMIN POR LID - COMPLETO =====
let subAdmins = {};
try {
  subAdmins = JSON.parse(fs.readFileSync('subadmins.json', 'utf8'));
} catch (e) {
  subAdmins = {};
}
function salvarSubAdmins() {
  try {
    fs.writeFileSync('subadmins.json', JSON.stringify(subAdmins, null, 2));
  } catch (e) {}
}
function limparId(id) {
  return String(id || '').replace('@c.us', '').replace('@lid', '').replace(/\D/g, '');
}
function isSubAdminPorLid(chatId) {
  let lid = limparId(chatId);
  if (subAdmins[lid]) return true;
  for (let k of Object.keys(subAdmins)) {
    if (lid.endsWith(k.slice(-9)) || k.endsWith(lid.slice(-9))) return true;
  }
  return false;
}
function getSubAdminInfo(chatId) {
  let lid = limparId(chatId);
  if (subAdmins[lid]) return subAdmins[lid];
  for (let k of Object.keys(subAdmins)) {
    if (lid.endsWith(k.slice(-9)) || k.endsWith(lid.slice(-9))) return subAdmins[k];
  }
  return null;
}
function podeUsarComandoAdmin(cmd) {
  const SO_DONO = [
    '!promover', '!rebaixar', '!admins',
    '!zerar tudo', '!zerar lucro', '!zerar transacoes',
    '!zerar stock', '!zerar saldo', '!zerar dividas', '!zerar sim1', '!zerar'
  ];
  let c = String(cmd || '').toLowerCase().trim();
  for (let b of SO_DONO) {
    if (c === b || c.startsWith(b + ' ') || c.startsWith(b)) return false;
  }
  return true;
}
let vendedorAtual = null;

const NUMEROS_PERMITIDOS = ['258874423005', '234166230753310'];
function normalizarNumero(num) {
  return String(num || '').replace(/\D/g, '');
}
function normalizarNumeroMocambique(num) {
  let n = normalizarNumero(num);
  if (/^(82|83|84|85|86|87)\d{7}$/.test(n)) n = '258' + n;
  return n;
}
function obterDestinoAuxiliarScanner() {
  const manual = normalizarNumeroMocambique(process.env.AUXILIAR_NUMERO || process.env.NUMERO_SCANNER || '');
  if (manual) return manual + '@c.us';
  const detectado = normalizarNumeroMocambique(numeroScannerAtual || '');
  if (detectado) return detectado + '@c.us';
  return null;
}

async function isDono874423005(message) {
  let chatId = String(message.from);
  try {
    if (chatId.includes('@lid')) {
      const c = await client.getContactById(chatId);
      if (c && c.number) {
        let n = String(c.number).replace(/\D/g, '');
        if (/^(82|83|84|85|86|87)\d{7}$/.test(n)) n = '258' + n;
        if (/^258(82|83|84|85|86|87)\d{7}$/.test(n)) chatId = n + '@c.us';
      }
    }
  } catch (e) {}
  for (const n of NUMEROS_PERMITIDOS) {
    if (normalizarNumero(chatId).includes(n)) return true;
  }
  try {
    const contato = await message.getContact();
    if (contato && contato.number) {
      const num = normalizarNumero(contato.number);
      for (const n of NUMEROS_PERMITIDOS) {
        if (num === n || num.endsWith(n.slice(-9))) return true;
      }
    }
    if (contato && contato.id && contato.id._serialized) {
      for (const n of NUMEROS_PERMITIDOS) {
        if (normalizarNumero(contato.id._serialized).includes(n)) return true;
      }
    }
  } catch (e) {}
  return false;
}

let ADB_DEVICE = 'NUVEM-SCANNER';
function getAdbCmd() { return ''; }
function rodarCMD(comando) {
  return new Promise((resolve, reject) => {
    exec(comando, (erro, stdout) => {
      if (erro) {
        console.log('Erro CMD:', erro.message);
        return reject(erro);
      }
      resolve(stdout);
    });
  });
}
function rodarADB(comando) { return rodarCMD(comando); }
async function garantirConexaoADB() {
  const destino = obterDestinoAuxiliarScanner();
  console.log('☁️ Modo NUVEM -> SCANNER ativo. Destino dos caminhos/ref:', destino || 'a aguardar sessão');
  ADB_DEVICE = 'NUVEM-SCANNER';
  return true;
}
async function esperar(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

const client = new Client({
  authStrategy: new LocalAuth(),
  restartOnAuthFail: true,
  takeoverOnConflict: true,
  takeoverTimeoutMs: 10000
});

// Tabela antiga suspensa; apenas pacotes definidos manualmente ou regra diária/câmbio ativa
let TABELA = {};

let PRODUTOS_PRECO = [];

function precoProduto(produto) {
  const v = Number(precosGuardados[produto.id]);
  return Number.isInteger(v) && v > 0 ? v : Number(produto.preco);
}
function custoProduto(produto) {
  const bruto = precosGuardados[`custo_${produto.id}`];
  if (bruto === undefined || bruto === null || bruto === '') return null;
  const v = Number(bruto);
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
}

function obterPacote(valor) {
  const v = Number(valor);
  if (!Number.isFinite(v) || v < 3) return null;
  if (TABELA_STREAMING[v]) return { mb: 0, categoria: 'Streaming', streaming: TABELA_STREAMING[v] };
  if (TABELA[v]) return TABELA[v];
  const diario = resolverPacoteDiario(v);
  if (diario) {
    return {
      mb: diario.mb,
      categoria: diario.gb ? 'Diario' : 'Cambio'
    };
  }
  return null;
}
function isValorValido(valor) { return obterPacote(valor) !== null; }

let CAMINHOS_USSD = {};

const PRODUTOS_FILE = path.join(process.env.DATA_DIR || __dirname, 'produtos.json');
function carregarCatalogoProdutos() {
  try {
    const dados = JSON.parse(fs.readFileSync(PRODUTOS_FILE, 'utf8'));
    if (Array.isArray(dados)) PRODUTOS_PRECO = dados;
    else {
      PRODUTOS_PRECO = [];
      fs.writeFileSync(PRODUTOS_FILE, JSON.stringify(PRODUTOS_PRECO, null, 2));
    }
  } catch (_) {
    fs.mkdirSync(path.dirname(PRODUTOS_FILE), { recursive: true });
    PRODUTOS_PRECO = [];
    fs.writeFileSync(PRODUTOS_FILE, JSON.stringify(PRODUTOS_PRECO, null, 2));
  }
}
function guardarCatalogoProdutos() {
  fs.mkdirSync(path.dirname(PRODUTOS_FILE), { recursive: true });
  const tmp = PRODUTOS_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(PRODUTOS_PRECO, null, 2), 'utf8');
  fs.renameSync(tmp, PRODUTOS_FILE);
}
carregarCatalogoProdutos();

const PRECOS_FILE = path.join(process.env.DATA_DIR || __dirname, 'precos.json');
let precosGuardados = {};
function carregarPrecosGuardados() {
  try {
    fs.mkdirSync(path.dirname(PRECOS_FILE), { recursive: true });
    const p = JSON.parse(fs.readFileSync(PRECOS_FILE, 'utf8'));
    precosGuardados = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  } catch (e) {
    precosGuardados = {};
  }
}

function listarProdutosComPrecos() {
  return PRODUTOS_PRECO.map(p => {
    const preco = precoProduto(p);
    const custo = custoProduto(p);
    return {
      id: p.id, nome: p.nome, categoria: p.categoria, preco, custo,
      lucroEstimado: custo === null ? null : Math.round((preco - custo) * 100) / 100,
      mb: p.mb || 0, dias: p.dias || 0, tipo: p.tipo || 'internet',
      ussdTemplate: p.ussdTemplate || '', extra: !!p.extra, streaming: p.streaming || '',
      detalhe: p.streaming || (p.mb ? (p.extra ? `Chamadas + SMS ilimitadas + ${(p.mb / 1024).toFixed(0)} GB` : `${p.mb} MB`) : '')
    };
  });
}

function reconstruirTabelasPrecos() {
  const novaTabela = {};
  const novoStreaming = {};
  const novosDetalhes = {};
  const novosNetflix = {};
  const novosCaminhos = {};
  for (const p of PRODUTOS_PRECO) {
    const preco = precoProduto(p);
    if (p.tipo === 'streaming') {
      novoStreaming[preco] = p.streaming || p.nome;
      novosDetalhes[preco] = { nome: p.nome, tipo: p.nome.includes('Prime') ? 'Prime Video' : 'Netflix', dias: p.dias };
      novosNetflix[preco] = { nome: p.nome, dias: p.dias };
    } else {
      novaTabela[preco] = { mb: p.mb, categoria: p.categoria === 'Diário' ? 'Diario' : p.categoria, ...(p.extra ? { extra: true } : {}) };
      if (p.ussdTemplate) {
        novosCaminhos[preco] = n => String(p.ussdTemplate).replace(/\{numero\}/gi, n).replace(/\{mb\}/gi, String(p.mb || 0));
      }
    }
  }
  TABELA = novaTabela;
  TABELA_STREAMING = novoStreaming;
  PACOTES_DETALHE = novosDetalhes;
  PACOTES_NETFLIX = novosNetflix;
  CAMINHOS_USSD = novosCaminhos;
}
carregarPrecosGuardados();
reconstruirTabelasPrecos();

function resolverMBParaUSSD(valor, megas = null) {
  if (megas !== null && megas !== undefined && Number(megas) > 0) {
    return Math.round(Number(megas));
  }
  const vNum = Number(valor);
  const pac = obterPacote(vNum);
  if (pac && Number(pac.mb) > 0) {
    return Math.round(Number(pac.mb));
  }
  const calculado = calcularCambioDiarioMB(vNum);
  if (calculado && calculado > 0) {
    return Math.round(calculado);
  }
  return null;
}

function getUSSDCaminho(valor, numero, megas = null) {
  let num = String(numero || '').replace(/\D/g, '');
  if (num.startsWith('258')) num = num.slice(3);

  const vNum = Number(valor);
  const mbResolvido = resolverMBParaUSSD(vNum, megas);
  const produtoDinamico = PRODUTOS_PRECO.find(p => precoProduto(p) === vNum && p.tipo !== 'streaming');
  if (produtoDinamico && produtoDinamico.ussdTemplate) {
    const mbTemplate = mbResolvido || Number(produtoDinamico.mb || 0);
    return String(produtoDinamico.ussdTemplate)
      .replace(/\{numero\}/gi, num)
      .replace(/\{mb\}/gi, String(Math.round(mbTemplate)));
  }
  if (CAMINHOS_USSD[vNum] && !mbResolvido) return CAMINHOS_USSD[vNum](num);

  if (mbResolvido && mbResolvido > 0) {
    return USSD_DIARIO_TEMPLATE
      .replace('{mb}', String(mbResolvido))
      .replace('{numero}', num);
  }
  return null;
}

function mbParaMT(mb) {
  for (const v of Object.keys(TABELA)) {
    if (TABELA[v].mb === mb) return Number(v);
  }
  if (mb % 1024 === 0) return (mb / 1024) * PRECO_GB_VENDA;
  return null;
}
function formatarMB(mb) {
  if (mb % 1024 === 0) return (mb / 1024) + 'GB';
  return mb + 'MB';
}
function descreverPacote(valor, mbCustom = null) {
  const p = obterPacote(valor);
  if (!p) return valor + 'MT';
  if (p.streaming) return valor + 'MT - ' + p.streaming;
  if (p.extra) {
    const gb = (p.mb / 1024).toFixed(0);
    return `${valor}MT - Chamadas + SMS ilimitadas + ${gb}GB`;
  }
  const mbEfetivo = mbCustom !== null && mbCustom !== undefined && Number(mbCustom) > 0 ? Number(mbCustom) : p.mb;
  return `${valor}MT - ${formatarMB(mbEfetivo)}`;
}
function pacoteMaisProximoAbaixo(valorCliente) {
  const v = Number(valorCliente);
  if (!Number.isFinite(v) || v < 3) return null;
  if (obterPacote(v)) return v;
  const valores = Object.keys(TABELA).map(Number).sort((a, b) => a - b);
  let melhor = null;
  for (const item of valores) {
    if (item <= v) melhor = item;
  }
  if (melhor) return melhor;
  return Math.floor(v);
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

let usadosRefs = {};
try {
  usadosRefs = JSON.parse(fs.readFileSync('usados_refs.json', 'utf8'));
} catch (e) {
  usadosRefs = {};
}

function distribuirMegas(totalGB, numeros) {
  totalGB = Math.floor(totalGB);
  const n = numeros.length;
  if (n === 0) return [];
  const base = Math.floor(totalGB / n);
  let resto = totalGB - (base * n);
  return numeros.map((num, i) => {
    let q = base;
    if (i < resto) q += 1;
    return { numero: num, gb: q };
  });
}

let pedidos = carregarJSON('pedidos.json');
let usados = carregarJSON('usados.json');
let recebidos = carregarJSON('recebidos.json');
let saldos = carregarJSON('saldos.json');
for (const id of Object.keys(saldos)) {
  if (saldos[id] && saldos[id].saldoMT > LIMITE_SALDO_MAX) {
    console.log(`[CORREÇÃO SALDO] ${id} tinha ${saldos[id].saldoMT}MT, cortado para ${LIMITE_SALDO_MAX}MT`);
    saldos[id].saldoMT = LIMITE_SALDO_MAX;
  }
}
guardarJSON('saldos.json', saldos);

let ranking = carregarJSON('ranking.json');
let fixos = carregarJSON('fixos.json');
let tentativasFalsas = carregarJSON('tentativas.json');
let vendasDia = carregarJSON('vendasDia.json');
let sim1 = carregarJSON('sim1.json');
if (!sim1.data) sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };

let aguardandoValorErrado = {};
let usarSaldoPendente = {};
let usarSaldoAlvo = {};
let depositosPendentes = {};
const processando = new Set();
const pendentesConfirmacao = {};
let filaUSSD = [];
let contadorOrdem = 0;
let ussdOcupado = false;

async function notificarDonoCongestionamento(texto) {
  try {
    await client.sendMessage('258874423005@c.us', texto);
  } catch (e) {
    console.log('[DONO] Falhou:', e.message);
  }
}
async function enfileirarUSSD(numero, megas, valorPacote, chatId, refOrdem) {
  return new Promise((resolve, reject) => {
    contadorOrdem++;
    const minhaOrdem = contadorOrdem;
    filaUSSD.push({
      numero,
      megas,
      valorPacote,
      chatId,
      refOrdem: refOrdem || null,
      resolve,
      reject,
      hora: new Date().toISOString(),
      ordem: minhaOrdem
    });
    console.log(`[FILA] Entrou ordem #${minhaOrdem} : ${chatId} -> ${numero} | fila=${filaUSSD.length}`);
    processarFilaUSSD();
  });
}
async function processarFilaUSSD() {
  if (ussdOcupado) return;
  const item = filaUSSD.shift();
  if (!item) return;
  ussdOcupado = true;
  console.log(`[FILA] A ENVIAR CAMINHO/REF #${item.ordem}: ${item.chatId} -> ${item.numero}`);
  try {
    const r = await enviarViaADB_REAL(item.numero, item.megas, item.valorPacote, item.refOrdem);
    item.resolve(r);
  } catch (e) {
    item.reject(e);
  }
  ussdOcupado = false;
  await new Promise(r => setTimeout(r, 800));
  processarFilaUSSD();
}

let stockSaldo = carregarJSON('stock_saldo.json');
if (stockSaldo.saldoMT === undefined) {
  stockSaldo = { saldoMT: 1000 };
  guardarJSON('stock_saldo.json', stockSaldo);
}
let lucroData = carregarJSON('lucro.json');
if (lucroData.lucroTotal === undefined) {
  lucroData = { lucroTotal: 0 };
  guardarJSON('lucro.json', lucroData);
}

// Lucro calculado sempre sobre: valor recebido - custo real (25 MT por cada 1024 MB)
function lucroPorPacote(valorMT, mbTotal = null) {
  const recebido = Number(valorMT);
  if (!Number.isFinite(recebido) || recebido <= 0) return 0;

  const produto = PRODUTOS_PRECO.find(p => precoProduto(p) === recebido);
  const custoDefinido = produto ? custoProduto(produto) : null;
  if (produto && custoDefinido !== null) {
    let custoEfetivo = custoDefinido;
    if (produto.mb && mbTotal !== null && Number(mbTotal) >= 0 && Number(mbTotal) < produto.mb) {
      custoEfetivo = custoDefinido * (Number(mbTotal) / produto.mb);
    }
    return Math.round((recebido - custoEfetivo) * 100) / 100;
  }

  const mb = Number(mbTotal !== null && mbTotal !== undefined ? mbTotal : (calcularCambioDiarioMB(recebido) || 0));
  const custoPor1024 = (mb / MB_POR_GB) * CUSTO_GB_BASE;
  return Math.round((recebido - custoPor1024) * 100) / 100;
}

function somarLucro(valorMT, mbTotal = null) {
  let lucro = lucroPorPacote(valorMT, mbTotal);
  if (lucro > 0) {
    lucroData.lucroTotal = Math.round((lucroData.lucroTotal + lucro) * 100) / 100;
    guardarJSON('lucro.json', lucroData);
    console.log(`[LUCRO] +${lucro}MT pacote ${valorMT}MT (${mbTotal || 'auto'}MB) | Total: ${lucroData.lucroTotal}MT`);
  }
  return lucro;
}

async function notificarVendaComLucro(valorMT, mbEntregues, lucroVenda, destino = '') {
  if (!lucroVenda || lucroVenda <= 0) return;
  const mbNum = Number(mbEntregues || calcularCambioDiarioMB(valorMT) || 0);
  const custo = Math.round(((mbNum / MB_POR_GB) * CUSTO_GB_BASE) * 100) / 100;
  const linhas = [
    '💸 *VENDA COM LUCRO*',
    `📦 Pacote: ${descreverPacote(valorMT, mbNum)}`,
    destino ? `📲 Destino: ${destino}` : null,
    `💰 Recebido: ${valorMT} MT | Custo (25 MT/GB): ${custo.toFixed(2)} MT`,
    `✅ Lucro desta venda: *${lucroVenda.toFixed(2)} MT*`,
    `💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*`
  ].filter(Boolean);
  try {
    await client.sendMessage(DONO_CHATID, linhas.join('\n'));
  } catch (e) {
    console.log('[LUCRO] Falha ao notificar dono:', e.message);
  }
}

let stockMegas = carregarJSON('stock_megas.json');
if (stockMegas.megasMB === undefined) {
  stockMegas = { megasMB: 0 };
  guardarJSON('stock_megas.json', stockMegas);
}
let cartaoData = carregarJSON('transacoes.json');
if (cartaoData.total === undefined) {
  cartaoData = { total: 0, data: new Date().toISOString().slice(0, 10) };
  guardarJSON('transacoes.json', cartaoData);
}

let PACOTES_MEGAS_VALORES = [28, 56, 84, 112, 140, 168, 196, 224, 252, 280];
let PACOTES_SALDO_VALORES = [];
let SEM_CAMINHO_VALORES = [];
let CUSTO_SALDO = {};
function reconstruirIndicesFinanceiros() {
  PACOTES_MEGAS_VALORES = PRODUTOS_PRECO.filter(p => p.categoria === 'Diário').map(precoProduto);
  if (!PACOTES_MEGAS_VALORES.length) {
    PACOTES_MEGAS_VALORES = [28, 56, 84, 112, 140, 168, 196, 224, 252, 280];
  }
  PACOTES_SALDO_VALORES = PRODUTOS_PRECO.filter(p => ['Semanal', 'Mensal'].includes(p.categoria) || (p.categoria === 'Chamadas e SMS' && !!p.ussdTemplate)).map(precoProduto);
  SEM_CAMINHO_VALORES = PRODUTOS_PRECO.filter(p => p.categoria === 'Chamadas e SMS' && !p.ussdTemplate).map(precoProduto);
  CUSTO_SALDO = {};
  for (const p of PRODUTOS_PRECO) if (custoProduto(p) !== null) CUSTO_SALDO[precoProduto(p)] = custoProduto(p);
}
reconstruirIndicesFinanceiros();

function megasAtualGB() { return (stockMegas.megasMB / 1024).toFixed(2) + 'GB'; }
function formatarMegasMB(mb) {
  if (mb % 1024 === 0) return (mb / 1024) + 'GB';
  return mb + 'MB';
}
// Relatórios múltiplos por discagem desativados: apenas a notificação de venda com lucro é enviada ao dono
async function relatarTransacao() {
  return;
}
async function verificarAlertasCartaoMegas() {
  return;
}
function tentarDeduzirStock(valorPacote, mbCustom = null) {
  if (SEM_CAMINHO_VALORES.includes(Number(valorPacote))) return { ok: false, semCaminho: true };
  if (cartaoData.total >= 10 && !['Mensal', 'Semanal'].includes(obterPacote(valorPacote)?.categoria)) return { ok: false, limiteCartao: true };
  const pac = obterPacote(valorPacote);
  if (!pac) return { ok: false };
  if (pac.categoria === 'Diario' || pac.categoria === 'Cambio') {
    let custoMB = mbCustom !== null && mbCustom !== undefined && Number(mbCustom) > 0 ? Math.round(Number(mbCustom)) : pac.mb;
    if (stockMegas.megasMB >= custoMB) {
      stockMegas.megasMB -= custoMB;
      guardarJSON('stock_megas.json', stockMegas);
      cartaoData.total += 1;
      guardarJSON('transacoes.json', cartaoData);
      return { ok: true, tirou: formatarMegasMB(custoMB) + ' megas' };
    } else if (stockMegas.megasMB > 0) {
      return { ok: false, parcial: true, temMB: stockMegas.megasMB, faltaMB: custoMB - stockMegas.megasMB, custoMB: custoMB };
    } else {
      return { ok: false, falta: `Precisa ${formatarMegasMB(custoMB)}, tens ${megasAtualGB()}, falta ${formatarMegasMB(custoMB - stockMegas.megasMB)} megas` };
    }
  }
  if (PACOTES_SALDO_VALORES.includes(Number(valorPacote))) {
    let custo = CUSTO_SALDO[valorPacote] !== undefined ? CUSTO_SALDO[valorPacote] : valorPacote;
    if (stockSaldo.saldoMT >= custo) {
      stockSaldo.saldoMT -= custo;
      guardarJSON('stock_saldo.json', stockSaldo);
      cartaoData.total += 1;
      guardarJSON('transacoes.json', cartaoData);
      return { ok: true, tirou: custo + ' MT saldo' };
    } else {
      return { ok: false, falta: `Precisa ${custo} MT, tens ${stockSaldo.saldoMT} MT, falta ${custo - stockSaldo.saldoMT} MT` };
    }
  }
  return { ok: false };
}
function obterSaldo(chatId) { return (saldos[chatId] && saldos[chatId].saldoMT) || 0; }
function adicionarSaldo(chatId, valorMT) {
  if (!saldos[chatId]) saldos[chatId] = { saldoMT: 0, atualizado: new Date().toISOString() };
  let novo = Math.round((saldos[chatId].saldoMT + valorMT) * 100) / 100;
  if (novo > LIMITE_SALDO_MAX) {
    console.log(`[SALDO BLOQUEADO] ${chatId} tentou ficar com ${novo}MT, cortado para ${LIMITE_SALDO_MAX}MT`);
    novo = LIMITE_SALDO_MAX;
  }
  saldos[chatId].saldoMT = novo;
  saldos[chatId].atualizado = new Date().toISOString();
  guardarJSON('saldos.json', saldos);
  return saldos[chatId].saldoMT;
}
function podeDepositarQuanto(chatId) { return Math.max(0, LIMITE_SALDO_MAX - obterSaldo(chatId)); }
function usarSaldo(chatId, valorMT) {
  if (!saldos[chatId]) return 0;
  const usado = Math.min(saldos[chatId].saldoMT, valorMT);
  saldos[chatId].saldoMT = Math.round((saldos[chatId].saldoMT - usado) * 100) / 100;
  saldos[chatId].atualizado = new Date().toISOString();
  guardarJSON('saldos.json', saldos);
  return usado;
}
function registarCompraRanking(chatId, valor, mb, nome) {
  if (!ranking[chatId]) {
    ranking[chatId] = {
      compras: 0, totalMB: 0, totalMT: 0, totalMBDiario: 0,
      bonusGanho: false, dia: { data: '', compras: 0, mb: 0 },
      primeiraCompra: new Date().toISOString(), ultimaCompra: null, nome: nome || ''
    };
  }
  if (ranking[chatId].totalMBDiario === undefined) ranking[chatId].totalMBDiario = 0;
  if (ranking[chatId].bonusGanho === undefined) ranking[chatId].bonusGanho = false;
  if (!ranking[chatId].dia) ranking[chatId].dia = { data: '', compras: 0, mb: 0 };
  let hoje = new Date().toISOString().slice(0, 10);
  if (ranking[chatId].dia.data !== hoje) ranking[chatId].dia = { data: hoje, compras: 0, mb: 0 };
  ranking[chatId].compras += 1;
  ranking[chatId].totalMB += mb;
  ranking[chatId].totalMT += valor;
  ranking[chatId].dia.compras += 1;
  ranking[chatId].dia.mb += mb;
  let cat = '';
  try { cat = obterPacote(valor) ? obterPacote(valor).categoria : ''; } catch (e) {}
  if (cat === 'Diario' || cat === 'Cambio') ranking[chatId].totalMBDiario += mb;
  ranking[chatId].ultimaCompra = new Date().toISOString();
  if (nome) ranking[chatId].nome = nome;
  guardarJSON('ranking.json', ranking);
  return ranking[chatId];
}
function posicaoRanking(chatId) {
  const lista = Object.entries(ranking).sort((a, b) => b[1].totalMB - a[1].totalMB);
  const idx = lista.findIndex(([id]) => id === chatId);
  return idx >= 0 ? idx + 1 : lista.length + 1;
}
async function textoRanking(chatId, mbCompraAtual) {
  const r = ranking[chatId];
  if (!r) return '';
  const listaGeral = Object.entries(ranking).sort((a, b) => b[1].totalMB - a[1].totalMB);
  const posGeral = listaGeral.findIndex(([id]) => id === chatId) + 1;
  const liderMB = listaGeral[0] ? listaGeral[0][1].totalMB : 0;
  const totalHojeGB = ((r.dia && r.dia.mb) || 0) / 1024;
  const totalSempreGB = (r.totalMB || 0) / 1024;
  const falta = Math.max(0, 100 - ((r.totalMBDiario || 0) / 1024));
  return `✅ Obrigado, você está fazendo a sua ${r.dia ? r.dia.compras : r.compras}ª compra do dia!\n\n💰 Compra: ${formatarMB(mbCompraAtual || 0)}\n📊 Total Hoje: ${totalHojeGB.toFixed(1)} GB\n📊 Total Sempre: ${totalSempreGB.toFixed(1)} GB\n\nVocê está em ${posGeral}º lugar! Continue comprando para subir e desbloquear bônus especiais. O líder já acumulou ${(liderMB / 1024).toFixed(1)} GB! 🏆\n\n🎁 Faltam ${falta.toFixed(1)}GB de DIÁRIOS para ganhares 3GB BÓNUS!\n\nObrigado por escolher a PlayNet MZ ❤️`;
}

const LIMITE_SIM1 = 10;
function hojeSIM1() {
  const hoje = new Date().toISOString().slice(0, 10);
  if (sim1.data !== hoje) {
    sim1 = { data: hoje, total: 0, transferencias: [] };
    guardarJSON('sim1.json', sim1);
    cartaoData.total = 0;
    cartaoData.data = new Date().toISOString().slice(0, 10);
    guardarJSON('transacoes.json', cartaoData);
  }
  return sim1;
}
function contarSIM1() { return hojeSIM1().total; }
function faltaSIM1() { return Math.max(0, LIMITE_SIM1 - contarSIM1()); }
function atingiuLimiteSIM1() { return contarSIM1() >= LIMITE_SIM1; }
function registarTransferenciaSIM1(numero, mb, valor) {
  const s = hojeSIM1();
  s.total += 1;
  s.transferencias.push({ numero, mb, valor, hora: new Date().toISOString() });
  guardarJSON('sim1.json', s);
  console.log(`[SIM1] ${s.total}/${LIMITE_SIM1} - ${mb}MB -> ${numero}`);
  return s.total;
}
function textoSIM1() {
  const s = hojeSIM1();
  let txt = `📱 *CONTROLE SIM1 - HOJE ${s.data}*\n\n`;
  txt += `📊 Usou: ${s.total}/${LIMITE_SIM1} transferências\n`;
  txt += `📊 Falta: ${faltaSIM1()} transferências\n`;
  txt += s.total >= LIMITE_SIM1
    ? `\n⛔ *LIMITE ATINGIDO!* Não envia mais hoje. Troca o SIM ou espera amanhã.`
    : `\n✅ Ainda pode enviar ${faltaSIM1()}x`;
  if (s.transferencias.length > 0) {
    txt += `\n\n*Últimas:*`;
    s.transferencias.slice(-5).forEach((t, i) => {
      txt += `\n${i + 1}. ${t.numero} - ${formatarMB(t.mb)} - ${t.hora.slice(11, 16)}`;
    });
  }
  return txt;
}
async function numeroReal(chatId) {
  const limpo = String(chatId).replace('@c.us', '').replace('@lid', '');
  if (/^258(82|83|84|85)\d{7}$/.test(limpo)) return limpo;
  if (/^(82|83|84|85)\d{7}$/.test(limpo)) return '258' + limpo;
  try {
    const c = await client.getContactById(chatId);
    if (c && c.number) {
      const n = String(c.number).replace(/\D/g, '');
      if (n) return n;
    }
  } catch (e) {}
  return limpo + ' (LID)';
}
async function textoPendencias() {
  const lista = Object.entries(pedidos).filter(([, p]) =>
    p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')
  );
  const listaConfirmacao = Object.entries(pendentesConfirmacao);
  if (lista.length === 0 && listaConfirmacao.length === 0) {
    return `✅ *PENDÊNCIAS*\n\nSem nenhuma pendência! Tudo entregue! 🎉`;
  }
  let txt = `⏳ *TEMOS PENDÊNCIAS - SIM!*\n\nTotal: ${lista.length + listaConfirmacao.length} pendente(s) para enviar:\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n`;
  for (let i = 0; i < lista.length; i++) {
    const [chatId, p] = lista[i];
    const num = await numeroReal(chatId);
    let linhaUSSD = '';
    if (p.numeroDestino) {
      const ussd = getUSSDCaminho(p.valor, p.numeroDestino, p.mb);
      if (ussd) linhaUSSD = `\n📞 Caminho: ${ussd}`;
    }
    txt += `${i + 1}. 👤 Para: ${num}\n💰 ${p.valor}MT - ${descreverPacote(p.valor, p.mb)}\n🔐 Ref: ${p.referencia || 'sem ref'}\n📌 Estado: ${p.estado}${p.faltaMB ? `\n⏳ Falta ativar: ${formatarMegasMB(p.faltaMB)}` : ''}${linhaUSSD}\n\n`;
  }
  for (let i = 0; i < listaConfirmacao.length; i++) {
    const [chatId, p] = listaConfirmacao[i];
    const num = await numeroReal(chatId);
    txt += `${lista.length + i + 1}. 👤 Para: ${num} (à espera de confirmação Termux)\n💰 ${p.valor}MT\n🔐 Ref: ${p.referencia}\n\n`;
  }
  txt += `_São esses que ainda faltam ativar._`;
  return txt;
}
async function textoDividas() {
  const lista = Object.entries(saldos).filter(([, s]) => s && s.saldoMT > 0).sort((a, b) => b[1].saldoMT - a[1].saldoMT);
  if (lista.length === 0) return `✅ *DÍVIDAS*\n\nNão devemos nada a ninguém! Saldo limpo! 🎉`;
  const total = lista.reduce((soma, [, s]) => soma + s.saldoMT, 0);
  let txt = `💸 *TEMOS DÍVIDAS - SIM!*\n\nDevemos no total: ${total}MT\n👥 Para ${lista.length} pessoa(s):\n\n`;
  for (let i = 0; i < lista.length; i++) {
    const [chatId, s] = lista[i];
    const num = await numeroReal(chatId);
    txt += `${i + 1}. 👤 ${num} - Devemos ${s.saldoMT}MT\n`;
  }
  txt += `\n_São trocos guardados para próxima compra._`;
  return txt;
}
async function textoTop1() {
  const lista = Object.entries(ranking).sort((a, b) => b[1].totalMB - a[1].totalMB);
  if (lista.length === 0) return `🏆 *TOP 1*\n\nAinda ninguém comprou. Sem top 1 ainda!`;
  const [chatIdTop, rTop] = lista[0];
  const numTop = await numeroReal(chatIdTop);
  let txt = `🏆 *QUEM É O TOP 1?*\n\n🥇 *TOP 1 É: ${numTop}*\n🛒 Compras: ${rTop.compras}\n📦 Total: ${formatarMB(rTop.totalMB)}\n💰 Total gasto: ${rTop.totalMT}MT\n\n`;
  if (lista.length > 1) {
    txt += `*TOP 3:*\n`;
    for (let i = 0; i < Math.min(3, lista.length); i++) {
      const [id, r] = lista[i];
      const num = await numeroReal(id);
      const medalha = i === 0 ? '🥇' : i === 1 ? '🥈' : '🥉';
      txt += `${medalha} ${i + 1}º - ${num} - ${formatarMB(r.totalMB)} - ${r.compras} compras\n`;
    }
  }
  return txt;
}
function contarCompraParaNumero(chatId, numeroDestino) {
  if (!fixos[chatId]) fixos[chatId] = { numeroFixo: null, contagemPorNumero: {}, perguntadoPara: {}, aguardandoRespostaFixo: null };
  if (!fixos[chatId].contagemPorNumero) fixos[chatId].contagemPorNumero = {};
  fixos[chatId].contagemPorNumero[numeroDestino] = (fixos[chatId].contagemPorNumero[numeroDestino] || 0) + 1;
  guardarJSON('fixos.json', fixos);
  return fixos[chatId].contagemPorNumero[numeroDestino];
}
function devePerguntarFixo(chatId, numeroDestino) {
  if (!fixos[chatId]) return false;
  if (fixos[chatId].numeroFixo) return false;
  if (fixos[chatId].perguntadoPara && fixos[chatId].perguntadoPara[numeroDestino]) return false;
  const count = fixos[chatId].contagemPorNumero[numeroDestino] || 0;
  return count >= 7;
}
function marcarPerguntadoFixo(chatId, numeroDestino) {
  if (!fixos[chatId]) fixos[chatId] = { numeroFixo: null, contagemPorNumero: {}, perguntadoPara: {}, aguardandoRespostaFixo: null };
  if (!fixos[chatId].perguntadoPara) fixos[chatId].perguntadoPara = {};
  fixos[chatId].perguntadoPara[numeroDestino] = true;
  fixos[chatId].aguardandoRespostaFixo = numeroDestino;
  guardarJSON('fixos.json', fixos);
}
function estaBloqueadoPorFalso(chatId) {
  const t = tentativasFalsas[chatId];
  if (!t || !t.bloqueadoAte) return false;
  if (Date.now() < t.bloqueadoAte) return true;
  delete tentativasFalsas[chatId];
  guardarJSON('tentativas.json', tentativasFalsas);
  return false;
}
function tempoBloqueioRestante(chatId) {
  const t = tentativasFalsas[chatId];
  if (!t) return 0;
  return Math.ceil((t.bloqueadoAte - Date.now()) / 60000);
}
async function registarTentativaFalsa(chatId, valor, referencia) {
  if (!tentativasFalsas[chatId]) tentativasFalsas[chatId] = { count: 0, bloqueadoAte: null, ultimaTentativa: null };
  tentativasFalsas[chatId].count += 1;
  tentativasFalsas[chatId].ultimaTentativa = new Date().toISOString();
  const count = tentativasFalsas[chatId].count;
  guardarJSON('tentativas.json', tentativasFalsas);
  if (count >= 2) {
    tentativasFalsas[chatId].bloqueadoAte = Date.now() + 10 * 60 * 1000;
    guardarJSON('tentativas.json', tentativasFalsas);
    return true;
  }
  return false;
}
function limparTentativasFalsas(chatId) {
  if (tentativasFalsas[chatId]) {
    delete tentativasFalsas[chatId];
    guardarJSON('tentativas.json', tentativasFalsas);
  }
}
function registarVendaDia(valor, mb) {
  const hoje = new Date().toISOString().slice(0, 10);
  if (!vendasDia[hoje]) vendasDia[hoje] = { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 };
  vendasDia[hoje].vendas += 1;
  vendasDia[hoje].totalMT += valor;
  vendasDia[hoje].totalMB += mb;
  guardarJSON('vendasDia.json', vendasDia);
}
async function enviarRelatorioDia() {
  const hoje = new Date().toISOString().slice(0, 10);
  const d = vendasDia[hoje] || { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 };
  const pendentesCount = Object.values(pedidos).filter(p => p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria').length;
  const pendentesConfirmacaoCount = Object.keys(pendentesConfirmacao).length;
  const texto = `📊 *RELATÓRIO DO DIA - PLAYNET MZ*\n📅 Data: ${hoje}\n\n🛒 Vendas hoje: ${d.vendas}\n📦 Total GB vendidos: ${formatarMB(d.totalMB)}\n💰 Total dinheiro: ${d.totalMT}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n💰 Saldo Stock: ${stockSaldo.saldoMT}MT\n📶 Megas Stock: ${megasAtualGB()}\n📱 Transações Cartão: ${cartaoData.total}/10\n⏳ Pendentes: ${pendentesCount + pendentesConfirmacaoCount}\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n✅ Bot a funcionar!`;
  try {
    await client.sendMessage(DONO_CHATID, texto);
  } catch (e) {
    console.log('Falha relatório:', e.message);
  }
}
function agendarRelatorio23h() {
  setInterval(async () => {
    const agora = new Date();
    if (agora.getHours() === 23 && agora.getMinutes() === 0) {
      const hoje = agora.toISOString().slice(0, 10);
      if (!global._relatorioEnviadoHoje || global._relatorioEnviadoHoje !== hoje) {
        global._relatorioEnviadoHoje = hoje;
        await enviarRelatorioDia();
      }
    }
  }, 60000);
}
function extrairValorTransferidoSMS(texto) {
  const t = String(texto || '');
  const mAcao = t.match(/(?:transferiste|recebeste|enviaste|pagaste|valor(?:\s+de)?)\s*(?:o\s+valor\s+de\s*)?(\d{1,5}(?:[.,]\d{1,2})?)\s*MT\b/i);
  if (mAcao) return Math.round(Number(mAcao[1].replace(',', '.')));

  const todos = [...t.matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of todos) {
    const antes = t.slice(Math.max(0, item.index - 25), item.index).toLowerCase();
    if (/(?:saldo|taxa|custo|disponivel|disponível)/.test(antes)) continue;
    return Math.round(Number(item[1].replace(',', '.')));
  }
  return null;
}
function extrairValor(texto) {
  const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) {
    const valor = Number(isolado[1]);
    if (isValorValido(valor)) return valor;
  }
  const valSms = extrairValorTransferidoSMS(texto);
  if (valSms !== null && isValorValido(valSms)) return valSms;

  const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) {
    const valor = Math.round(Number(item[1].replace(',', '.')));
    if (isValorValido(valor)) return valor;
  }
  return null;
}
function extrairQualquerValorMT(texto) {
  const valSms = extrairValorTransferidoSMS(texto);
  if (valSms !== null) return valSms;

  const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) {
    return Math.round(Number(item[1].replace(',', '.')));
  }
  const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) return Number(isolado[1]);
  return null;
}
function encontrarReferencia(texto) {
  const t = String(texto || '').toUpperCase();
  const idTrans = t.match(/ID\s*TRANS\s*[:#\-]?\s*([A-Z0-9]+(?:\.[A-Z0-9]+){1,4})(?=\s|\.|,|;|$)/);
  if (idTrans) return idTrans[1].replace(/\.+$/g, '');
  const pp = t.match(/\bPP\d{6}\.\d{4}\.[A-Z0-9]{3,12}\b/) || t.match(/\bPP\d{6}\.\d+\.[A-Z0-9]+\b/);
  if (pp) return pp[0].replace(/\.+$/g, '');
  const cRef = t.match(/\b(C\d{6,}\.\d+\.[A-Z0-9]+)\b/);
  if (cRef) return cRef[1].replace(/\.+$/g, '');
  const confirmado = t.match(/CONFIRMADO\s+([A-Z]{2,4}\d{5,12}[A-Z0-9]*)\b/);
  if (confirmado) return confirmado[1];
  const novos = [...t.matchAll(/\b([A-Z0-9]{9,16})\b/g)];
  for (const m of novos) {
    const cod = m[1];
    if (['TRANSFERISTE', 'CONFIRMADO', 'CONTINUA', 'TRANSFERIR', 'M-PESA', 'E-MOLA', 'EMOLA', 'VODACOM', 'MOVITEL', 'MACRODROID', 'PAGO', 'RECEBIDO', 'CONTEUDO', 'MARQUES'].includes(cod)) continue;
    const temLetra = (cod.match(/[A-Z]/g) || []).length;
    const temNumero = (cod.match(/\d/g) || []).length;
    if (temLetra >= 2 && temNumero >= 2) return cod;
  }
  const todos = [...t.matchAll(/\b([A-Z]{2,3}[0-9][A-Z0-9]{6,11})\b/g)];
  for (const m of todos) {
    const cod = m[1];
    if (cod === 'M-PESA' || cod === 'E-MOLA' || cod === 'EMOLA' || cod === 'VODACOM' || cod === 'MOVITEL') continue;
    if ((cod.match(/\d/g) || []).length >= 2) return cod;
  }
  const semPontos = t.match(/\bPP\d{6}\d+[A-Z0-9]+\b/);
  if (semPontos) return semPontos[0];
  return null;
}
function extrairNumeros(texto) {
  const encontrados = texto.match(/(?:\+?258[\s-]?(?:82|83|84|85|86|87)\d{7}|(?:82|83|84|85|86|87)\d{7})/g) || [];
  const numeros = encontrados.map(numero => {
    let limpo = numero.replace(/\D/g, '');
    if (limpo.startsWith('258')) limpo = limpo.slice(3);
    return limpo;
  });
  return [...new Set(numeros.filter(numero => /^(82|83|84|85|86|87)\d{7}$/.test(numero)))];
}
function extrairNumerosDestino(texto) {
  if (!texto) return [];
  const linhas = String(texto).split(/\n/);
  const out = [];
  for (const linhaRaw of linhas) {
    const linha = String(linhaRaw).trim();
    if (!linha) continue;
    const soNumeros = linha.replace(/[,;\s]+/g, ' ').trim();
    if (/[A-Za-z]/.test(soNumeros)) continue;
    const partes = soNumeros.split(' ');
    for (let p of partes) {
      p = String(p).replace(/\D/g, '');
      if (p.startsWith('258')) p = p.slice(3);
      if (/^(82|83|84|85|86|87)\d{7}$/.test(p) && out.indexOf(p) === -1) out.push(p);
    }
  }
  return out;
}
function dividirInternet(totalMB, quantidade) {
  if (quantidade <= 0) return [];
  const mbInt = Math.round(Number(totalMB) || 0);
  const base = Math.floor(mbInt / quantidade);
  let resto = mbInt - base * quantidade;
  const out = [];
  for (let i = 0; i < quantidade; i++) {
    let q = base;
    if (i < resto) q += 1;
    out.push(q);
  }
  return out;
}
function dividirValor(totalMT, distribuicaoMB) {
  const totalMB = distribuicaoMB.reduce((soma, mb) => soma + mb, 0);
  if (!totalMB) return distribuicaoMB.map(() => 0);
  const resultado = [];
  let acumulado = 0;
  for (let i = 0; i < distribuicaoMB.length; i++) {
    let valor;
    if (i === distribuicaoMB.length - 1) {
      valor = Math.round((totalMT - acumulado) * 100) / 100;
    } else {
      valor = Math.round((totalMT * distribuicaoMB[i] / totalMB) * 100) / 100;
      acumulado += valor;
    }
    resultado.push(valor);
  }
  return resultado;
}
function normalizarReferencia(ref) {
  if (!ref) return null;
  return String(ref).toUpperCase().trim().replace(/\s+/g, '').replace(/\.+$/g, '');
}

function extrairHoraCompletaEmola(texto, dataMsg = null) {
  const txt = String(texto || '');
  const m = txt.match(/\b([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)\b/);
  if (m) {
    const hh = m[1].padStart(2, '0');
    const mm = m[2];
    const ss = m[3];
    return `${hh}:${mm}:${ss}`;
  }
  if (dataMsg) {
    const d = new Date(Number(dataMsg) || dataMsg);
    if (!Number.isNaN(d.getTime())) {
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      return `${hh}:${mm}:${ss}`;
    }
  }
  return null;
}

function extrairRefCurtaEmola(refCompleta, texto = '') {
  const mTexto = String(texto || '').toUpperCase().match(/\bPP\d{6}\.\d{4}\.([A-Z0-9]{3,12})\b/) ||
                 String(texto || '').toUpperCase().match(/\bPP\d{4,8}\.\d+\.([A-Z0-9]+)\b/);
  if (mTexto && mTexto[1]) return normalizarReferencia(mTexto[1]);

  const refNorm = normalizarReferencia(refCompleta);
  if (refNorm) {
    const mRef = refNorm.match(/^PP\d{6}\.\d{4}\.([A-Z0-9]{3,12})$/);
    if (mRef && mRef[1]) return mRef[1];
    if (refNorm.includes('.')) {
      const partes = refNorm.split('.').filter(Boolean);
      const ultimo = partes[partes.length - 1];
      // Evita tratar HHMM (4 dígitos) como código curto quando há sufixo alfanumérico
      if (partes.length >= 3 && ultimo && !/^\d{4}$/.test(ultimo)) return ultimo;
    }
  }
  return refNorm || null;
}
function pareceComprovativo(texto) {
  if (encontrarReferencia(texto)) return true;
  if (extrairValor(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(texto)) return true;
  if (extrairQualquerValorMT(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(texto)) return true;
  return false;
}

function horaParaSegundos(hms) {
  const m = String(hms || '').trim().match(/^([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)$/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function verificarEConsumirNotificacao(referenciaCliente, valorEsperado, extraOpts = {}) {
  const refNorm = normalizarReferencia(referenciaCliente);
  const valorNorm = Number(valorEsperado);
  if (!Number.isFinite(valorNorm)) return null;
  const horaEsperada = extraOpts && extraOpts.hora ? extrairHoraCompletaEmola(extraOpts.hora) : null;
  const segEsperados = horaParaSegundos(horaEsperada);

  for (const chave of Object.keys(recebidos)) {
    const r = recebidos[chave];
    if (!r || r.usado || r.fonte !== 'TERMUX_SMS') continue;
    if (Number(r.valor) !== valorNorm) continue;

    const carteiraReg = String(r.carteira || identificarCarteira(r.remetente, r.texto) || '').toUpperCase();
    if (carteiraReg === 'EMOLA') {
      const horaReg = r.hora || extrairHoraCompletaEmola(r.texto, r.dataMsg || r.data);
      const segReg = horaParaSegundos(horaReg);
      const refReg = normalizarReferencia(r.referencia);
      const refCurtaReg = normalizarReferencia(r.refCurta || extrairRefCurtaEmola(refReg, r.texto));
      const refCurtaCli = normalizarReferencia(extraOpts.refCurta || extrairRefCurtaEmola(refNorm, ''));

      const bateRefExata = Boolean(refNorm && refReg && refReg === refNorm);
      const bateCurta = Boolean(
        (refCurtaReg && refCurtaCli && refCurtaReg === refCurtaCli) ||
        (refCurtaReg && refNorm && refNorm.endsWith('.' + refCurtaReg)) ||
        (refCurtaCli && refReg && refReg.endsWith('.' + refCurtaCli)) ||
        (refNorm && refReg && (refReg.startsWith(refNorm + '.') || refNorm.startsWith(refReg + '.')))
      );

      const bateHora = (segEsperados !== null && segReg !== null)
        ? Math.abs(segEsperados - segReg) <= 5
        : true;

      if (!refNorm) {
        if (!bateHora) continue;
      } else if (bateRefExata) {
        // referência completa bateu
      } else if (bateCurta) {
        if (!bateHora) continue;
      } else {
        continue;
      }

      r.usado = true;
      r.consumidoEm = new Date().toISOString();
      guardarJSON('recebidos.json', recebidos);
      console.log(`[PAGAMENTO CONFIRMADO] [EMOLA] Valor (${valorNorm}MT) + Hora (${horaReg || '-'}) + Ref (${refReg || refCurtaReg || refNorm})`);
      return r;
    }

    if (!refNorm || normalizarReferencia(r.referencia) !== refNorm) continue;
    r.usado = true;
    r.consumidoEm = new Date().toISOString();
    guardarJSON('recebidos.json', recebidos);
    console.log(`[PAGAMENTO CONFIRMADO] Referência + valor coincidem (${r.carteira || r.remetente || 'SMS'}): ${refNorm} = ${valorNorm}MT`);
    return r;
  }
  return null;
}

async function encaminharParaDono(message, texto) {
  try {
    const nome = message._data?.notifyName || message.from.replace('@c.us', '').replace('@lid', '');
    const numeroCliente = await numeroReal(message.from);
    if (message.from === DONO_ENCAMINHAR_CHATID) return;
    if (message.from === DONO_CHATID) return;
    await client.sendMessage(
      DONO_ENCAMINHAR_CHATID,
      `🔔 *Mensagem que o bot não entendeu*\n\n👤 De: ${nome} - ${numeroCliente}\n💬 Mensagem: ${texto}\n🕐 Hora: ${new Date().toLocaleString('pt-MZ')}\n\n_Responde tu manual se quiseres._`
    );
    console.log(`[ENCAMINHADO] ${numeroCliente} -> 874423005: ${texto}`);
  } catch (e) {
    console.log('Falha ao encaminhar:', e.message);
  }
}

async function enviarViaADB_REAL(numero, megas, valorPacote, refOrdem = null) {
  const caminhoUSSD = getUSSDCaminho(valorPacote, numero, megas);
  if (!caminhoUSSD || !String(caminhoUSSD).includes('#')) throw new Error('Não foi possível gerar um caminho USSD válido.');
  const refLimpa = String(refOrdem || `REF${Date.now()}`).toUpperCase().replace(/[^A-Z0-9._-]/g, '').slice(-32) || `REF${Date.now()}`;
  console.log(`[NUVEM -> TERMUX] A enviar job USSD: ${refLimpa} | ${numero} | ${caminhoUSSD}`);
  return criarJobAux(numero, megas, valorPacote, '', refLimpa, caminhoUSSD);
}

async function enviarTransferencias(numeros, distribuicaoMB, valores, pedido) {
  let enviados = 0;
  for (let i = 0; i < numeros.length; i++) {
    if (distribuicaoMB[i] <= 0) continue;
    if (
      pedido &&
      !['Mensal', 'Semanal'].includes(pedido.categoria) &&
      !['Mensal', 'Semanal'].includes(obterPacote(pedido.valor)?.categoria) &&
      atingiuLimiteSIM1()
    ) {
      console.log(`[SIM1] ⛔ LIMITE 10 ATINGIDO! Não enviou para ${numeros[i]}`);
      throw new Error('SIM1 atingiu limite de 10 transferências hoje');
    }
    if (enviados > 0) {
      console.log('Aguardando 3 segundos para o proximo numero...');
      await esperar(INTERVALO_TRANSFERENCIA);
    }
    console.log('A enviar ' + (enviados + 1) + ' de ' + numeros.length + ' (' + distribuicaoMB[i] + 'MB)');
    const refBase = pedido && pedido.referencia ? `${pedido.referencia}-${enviados + 1}` : null;
    await enviarViaADB(numeros[i], distribuicaoMB[i], pedido.valor, pedido.chatId || null, refBase);
    registarTransferenciaSIM1(numeros[i], distribuicaoMB[i], pedido.valor);
    enviados++;
    pedido.instrucoesEnviadas = enviados;
    pedido.ultimoNumeroEnviado = numeros[i];
    guardarJSON('pedidos.json', pedidos);
    if (pedido.referencia) {
      usados[pedido.referencia] = {
        estado: 'processando',
        instrucoesEnviadas: enviados,
        data: new Date().toISOString()
      };
      guardarJSON('usados.json', usados);
    }
    console.log('Envio ' + enviados + ' concluido.');
  }
  return enviados;
}

async function finalizarPedido(chatId, numeros) {
  if (processando.has(chatId)) return;
  const pedido = pedidos[chatId];
  if (!pedido || (pedido.estado !== 'aguardando_numeros' && pedido.estado !== 'verificacao_necessaria')) return;
  pedido.chatId = chatId;

  const mbPedidoReal = resolverMBParaUSSD(pedido.valor, pedido.mb);
  if (mbPedidoReal && mbPedidoReal > 0) {
    pedido.mb = mbPedidoReal;
  }

  if (!pedido.referencia || !pedido.verificado) {
    console.log(`[BLOQUEADO] Sem verificação! Chat: ${chatId}`);
    await client.sendMessage(chatId, '⚠️ Não consegui confirmar o teu pagamento. Não posso ativar sem confirmação.');
    pedido.estado = 'verificacao_necessaria';
    guardarJSON('pedidos.json', pedidos);
    return;
  }
  if (SEM_CAMINHO_VALORES.includes(Number(pedido.valor))) {
    await client.sendMessage(chatId, 'Aguarda, vou confirmar... ⏳');
    pedido.estado = 'aguardando_numeros';
    guardarJSON('pedidos.json', pedidos);
    return;
  }
  if (pedido.faltaMB && pedido.faltaMB > 0 && pedido.ativadoParcialMB) {
    const faltaMB = pedido.faltaMB;
    if (stockMegas.megasMB >= faltaMB) {
      stockMegas.megasMB -= faltaMB;
      guardarJSON('stock_megas.json', stockMegas);
      cartaoData.total += 1;
      guardarJSON('transacoes.json', cartaoData);
      await enviarViaADB(numeros[0], faltaMB, pedido.valor, chatId, `${pedido.referencia}-RESTO`);
      registarTransferenciaSIM1(numeros[0], faltaMB, pedido.valor);
      registarVendaDia(pedido.valor, faltaMB);
      let lucroResto = somarLucro(pedido.valor, faltaMB);
      pedido.estado = 'concluido';
      pedido.faltaMB = 0;
      guardarJSON('pedidos.json', pedidos);
      await client.sendMessage(chatId, `✅ *JÁ ESTÁ COMPLETO!* 🎉\n\n📦 Ativei o resto: *${formatarMegasMB(faltaMB)}* para ${numeros[0]}\n✅ Agora já tens o pacote todo!\n\nObrigado por escolher a PlayNet MZ ❤️`);
      await notificarVendaComLucro(pedido.valor, faltaMB, lucroResto, numeros[0]);
      return;
    } else if (stockMegas.megasMB > 0) {
      const temAgora = stockMegas.megasMB;
      stockMegas.megasMB = 0;
      guardarJSON('stock_megas.json', stockMegas);
      cartaoData.total += 1;
      guardarJSON('transacoes.json', cartaoData);
      await enviarViaADB(numeros[0], temAgora, pedido.valor, chatId, `${pedido.referencia}-PARC2`);
      registarTransferenciaSIM1(numeros[0], temAgora, pedido.valor);
      registarVendaDia(pedido.valor, temAgora);
      let lucroParc = somarLucro(pedido.valor, temAgora);
      pedido.faltaMB = faltaMB - temAgora;
      pedido.ativadoParcialMB += temAgora;
      guardarJSON('pedidos.json', pedidos);
      await client.sendMessage(chatId, `✅ *JÁ ESTÁ PARCIAL DE NOVO!*\n\n✅ Ativei mais: *${formatarMegasMB(temAgora)}*\n⏳ Falta ainda: *${formatarMegasMB(pedido.faltaMB)}*`);
      await notificarVendaComLucro(pedido.valor, temAgora, lucroParc, numeros[0]);
      return;
    }
  }
  let dedMelhoria = tentarDeduzirStock(pedido.valor, pedido.mb);
  if (!dedMelhoria.ok) {
    if (dedMelhoria.parcial) {
      const temGB = (dedMelhoria.temMB / 1024).toFixed(2);
      const faltaGB = (dedMelhoria.faltaMB / 1024).toFixed(2);
      const custoTotalGB = (dedMelhoria.custoMB / 1024).toFixed(2);
      stockMegas.megasMB = 0;
      guardarJSON('stock_megas.json', stockMegas);
      cartaoData.total += 1;
      guardarJSON('transacoes.json', cartaoData);
      pedido.faltaMB = dedMelhoria.faltaMB;
      pedido.ativadoParcialMB = dedMelhoria.temMB;
      pedido.estado = 'aguardando_numeros';
      guardarJSON('pedidos.json', pedidos);
      try {
        await enviarViaADB(numeros[0], dedMelhoria.temMB, pedido.valor, chatId, `${pedido.referencia}-PARC1`);
        registarTransferenciaSIM1(numeros[0], dedMelhoria.temMB, pedido.valor);
        registarVendaDia(pedido.valor, dedMelhoria.temMB);
        let lucroParcial = somarLucro(pedido.valor, dedMelhoria.temMB);
        await client.sendMessage(chatId, `✅ *JÁ ESTÁ PARCIAL!* 🎉\n\n📦 Pedido: ${custoTotalGB}GB\n✅ Ativei: *${temGB}GB* para ${numeros[0]} agora\n⏳ Falta: *${faltaGB}GB* - assim que eu meter stock, ativo o resto sem precisares pagar de novo ❤️\n\nObrigado por escolher a PlayNet MZ ❤️`);
        await notificarVendaComLucro(pedido.valor, dedMelhoria.temMB, lucroParcial, numeros[0]);
      } catch (e) {
        await client.sendMessage(chatId, `⚠️ Tentei ativar ${temGB}GB mas falhou. Vou tentar de novo. Não pagues de novo.`);
      }
      return;
    }
    if (dedMelhoria.limiteCartao) {
      await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳');
      pedido.estado = 'aguardando_numeros';
      guardarJSON('pedidos.json', pedidos);
      return;
    }
    await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳');
    pedido.estado = 'aguardando_numeros';
    guardarJSON('pedidos.json', pedidos);
    return;
  }

  processando.add(chatId);
  pedido.estado = 'processando';
  guardarJSON('pedidos.json', pedidos);
  try {
    const pacote = obterPacote(pedido.valor);
    if (!pacote) throw new Error('Pacote nao encontrado.');
    if (pacote.extra && numeros.length > 1) {
      pedido.estado = 'aguardando_numeros';
      guardarJSON('pedidos.json', pedidos);
      await client.sendMessage(chatId, '⚠️ Este pacote inclui chamadas e SMS.\nNao pode ser repartido.\nEnvie apenas um numero.');
      return;
    }
    const mbTotalPacote = pedido.mb || pacote.mb || calcularCambioDiarioMB(pedido.valor) || 0;
    pedido.mb = mbTotalPacote;
    const distribuicaoMB = dividirInternet(mbTotalPacote, numeros.length);
    const valores = dividirValor(pedido.valor, distribuicaoMB);
    console.log('==========================');
    console.log('PLAYNET MZ - PEDIDO');
    console.log('Valor:', pedido.valor);
    console.log('Referencia:', pedido.referencia);
    console.log('Numeros:', numeros);
    console.log('Distribuicao MB:', distribuicaoMB);
    console.log('==========================');
    const totalEnviado = await enviarTransferencias(numeros, distribuicaoMB, valores, pedido);
    if (totalEnviado !== numeros.length) throw new Error('Nem todos os destinatarios foram processados.');
    if (pedido.referencia) {
      usados[pedido.referencia] = {
        estado: 'concluido',
        valor: pedido.valor,
        mb: mbTotalPacote,
        numeros,
        data: new Date().toISOString()
      };
      guardarJSON('usados.json', usados);
    }
    pedido.estado = 'concluido';
    pedido.numeros = numeros;
    pedido.distribuicaoMB = distribuicaoMB;
    pedido.valores = valores;
    pedido.data = new Date().toISOString();
    guardarJSON('pedidos.json', pedidos);

    const nomeCliente = '';
    registarCompraRanking(chatId, pedido.valor, mbTotalPacote, nomeCliente);
    registarVendaDia(pedido.valor, mbTotalPacote);
    let lucroVenda = somarLucro(pedido.valor, mbTotalPacote);
    limparTentativasFalsas(chatId);

    let textoFixoPergunta = '';
    if (numeros.length === 1) {
      const countNum = contarCompraParaNumero(chatId, numeros[0]);
      if (devePerguntarFixo(chatId, numeros[0])) {
        marcarPerguntadoFixo(chatId, numeros[0]);
        textoFixoPergunta = `\n\n📱 Já compraste ${countNum} vezes para o número ${numeros[0]}\nQueres gravar este como teu NÚMERO FIXO a receber?\nResponde: SIM ou NÃO`;
      }
    }
    const saldoAtual = obterSaldo(chatId);
    const textoSaldo = saldoAtual > 0 ? `\n💳 Saldo guardado: ${saldoAtual}MT para próxima compra` : '';
    await client.sendMessage(
      chatId,
      '✅ Transação concluída!\n\n📦 Pacote: ' +
        descreverPacote(pedido.valor, mbTotalPacote) +
        '\n📲 Destinatarios:\n' +
        numeros.map((n, i) => n + ' ' + formatarMB(distribuicaoMB[i])).join('\n') +
        textoSaldo +
        textoFixoPergunta +
        '\n\nObrigado por escolher a PlayNet MZ ❤️'
    );
    await client.sendMessage(chatId, await textoRanking(chatId, mbTotalPacote));
    await notificarVendaComLucro(pedido.valor, mbTotalPacote, lucroVenda, numeros.join(', '));
  } catch (erro) {
    console.error('ERRO:', erro);
    pedido.estado = 'aguardando_numeros';
    guardarJSON('pedidos.json', pedidos);
    if (pedido.referencia) {
      usados[pedido.referencia] = {
        estado: 'aguardando_numeros',
        valor: pedido.valor,
        mb: mbPedidoReal || pedido.mb || 0,
        chatId,
        data: new Date().toISOString()
      };
      guardarJSON('usados.json', usados);
    }
    await client.sendMessage(
      chatId,
      '⚠️ Pagamento confirmado! ✅\n\n💰 Valor: ' +
        pedido.valor +
        'MT\n🔐 Ref: ' +
        (pedido.referencia || 'sem ref') +
        '\n📲 Para: ' +
        numeros.join(', ') +
        '\n\nEstou com uma falha pequena na rede agora, já estou a resolver. NÃO pagues de novo, o teu dinheiro já entrou.\n\nVou ativar para ti em alguns minutos e aviso-te aqui. 🙏'
    );
  } finally {
    processando.delete(chatId);
  }
}

async function enviarForcadoDono(message, textoOriginal) {
  const numeros = extrairNumeros(textoOriginal);
  if (numeros.length === 0) {
    await message.reply(`❌ Falta o número!\n\nUsa assim:\n!enviar para 841234567 28\n!enviar para 841234567 56MT\n!enviar para 841234567 7GB\n!enviar para 841234567 196`);
    return;
  }
  const numero = numeros[0];
  let gbPedido = null;
  const mGB = textoOriginal.match(/(\d+(?:[.,]\d+)?)\s*GB/i);
  if (mGB) gbPedido = parseFloat(mGB[1].replace(',', '.'));
  let valor, mbPedido;
  if (gbPedido) {
    mbPedido = Math.round(gbPedido * MB_POR_GB);
    valor = Math.round(gbPedido * PRECO_GB_VENDA);
  } else {
    valor = extrairValor(textoOriginal);
    if (valor === null) valor = extrairQualquerValorMT(textoOriginal);
    if (valor === null || !obterPacote(valor)) {
      await message.reply(`❌ Falta o valor ou valor inválido!\n\nUsa assim:\n!enviar para ${numero} 28\n!enviar para ${numero} 196 (7GB)\nTabela diária: 28, 56, 84, 112, 140, 168, 196, 224, 252, 280 (ou câmbio a partir de 3 MT).`);
      return;
    }
    mbPedido = resolverMBParaUSSD(valor);
  }
  const refManual = `MAN${Date.now()}`;
  if (PACOTES_SALDO_VALORES.includes(Number(valor))) {
    const custoSaldo = CUSTO_SALDO[valor] !== undefined ? CUSTO_SALDO[valor] : Number(valor);
    if (stockSaldo.saldoMT < custoSaldo) {
      await message.reply(`❌ *SEM SALDO!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor, mbPedido)}\n💰 Precisa: ${custoSaldo}MT saldo\n💰 Tens: ${stockSaldo.saldoMT}MT saldo\n\nMete saldo: !mete saldo ${custoSaldo - stockSaldo.saldoMT}`);
      return;
    }
    stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT - custoSaldo) * 100) / 100;
    guardarJSON('stock_saldo.json', stockSaldo);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    const ussdManual2 = getUSSDCaminho(valor, numero, mbPedido);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(valor, mbPedido);
      const lucroVenda = somarLucro(valor, mbPedido);
      await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor, mbPedido)}${ussdManual2 ? `\n📞 Caminho: ${ussdManual2}` : ''}`);
      await notificarVendaComLucro(valor, mbPedido, lucroVenda, numero);
    } catch (e) {
      await message.reply(`❌ Falhou ao enviar para ${numero}: ${e.message}`);
    }
    return;
  }
  const stockAtualMB = stockMegas.megasMB;
  if (stockAtualMB >= mbPedido) {
    stockMegas.megasMB -= mbPedido;
    guardarJSON('stock_megas.json', stockMegas);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    const ussdManual = getUSSDCaminho(valor, numero, mbPedido);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(valor, mbPedido);
      let lucroVenda = somarLucro(valor, mbPedido);
      await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor, mbPedido)}${ussdManual ? `\n📞 Caminho: ${ussdManual}` : ''}`);
      await notificarVendaComLucro(valor, mbPedido, lucroVenda, numero);
    } catch (e) {
      await message.reply(`❌ Falhou ao enviar para ${numero}: ${e.message}`);
    }
    return;
  }
  if (stockAtualMB > 0) {
    const faltaMB = mbPedido - stockAtualMB;
    const faltaGB = (faltaMB / 1024).toFixed(2);
    const ativadoGB = (stockAtualMB / 1024).toFixed(2);
    const ativadoMB = stockAtualMB;
    stockMegas.megasMB = 0;
    guardarJSON('stock_megas.json', stockMegas);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    await enviarViaADB(numero, ativadoMB, valor, message.from, `${refManual}-PARC`);
    registarTransferenciaSIM1(numero, ativadoMB, valor);
    registarVendaDia(valor, ativadoMB);
    let lucroVenda = somarLucro(valor, ativadoMB);
    await message.reply(`✅ *PARCIAL ENVIADO!*\n\n📲 Para: ${numero}\n✅ Enviado: *${ativadoGB}GB*\n⏳ Falta: *${faltaGB}GB*`);
    await notificarVendaComLucro(valor, ativadoMB, lucroVenda, numero);
    return;
  }
  await message.reply(`❌ *SEM STOCK!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor, mbPedido)}\n📶 Tens: 0GB\n\nMete stock primeiro: !mete megas 10`);
}

async function tentarAtivarPendentesPorStock() {
  let ativados = 0;
  for (const chatId of Object.keys(pedidos)) {
    const p = pedidos[chatId];
    if (!p) continue;
    if (p.estado !== 'aguardando_numeros' && p.estado !== 'verificacao_necessaria') continue;
    if (!p.verificado || !p.referencia) continue;
    if (!p.numeroDestino) continue;
    try {
      await client.sendMessage(chatId, `✅ Já tenho stock! A ativar o teu pacote de ${p.valor}MT agora mesmo... ⏳`);
    } catch (e) {}
    await finalizarPedido(chatId, [p.numeroDestino]);
    await esperar(2000);
    const depois = pedidos[chatId];
    if (depois && depois.estado === 'concluido') {
      ativados++;
      try {
        await client.sendMessage(chatId, `✅ *JÁ ESTÁ!* 🎉\n\n📦 Pacote: ${descreverPacote(p.valor, depois.mb)}\n📲 Para: ${p.numeroDestino}\n\nJá podes usar. Obrigado por escolher a PlayNet MZ ❤️`);
      } catch (e) {}
    } else if (depois && depois.faltaMB) {
      ativados++;
    }
  }
  return ativados;
}

async function verificarPendentesConfirmacao() {
  for (const chatId of Object.keys(pendentesConfirmacao)) {
    const p = pendentesConfirmacao[chatId];
    if (!p) continue;
    const prova = verificarEConsumirNotificacao(p.referencia, p.valor);
    if (prova) {
      clearTimeout(p.timer);
      delete pendentesConfirmacao[chatId];
      console.log(`[PENDENTE APROVADO] Termux confirmou depois, a aprovar ${p.valor}MT para ${chatId}`);
      if (p.comDeposito) {
        delete depositosPendentes[chatId];
        const saldoAntes = obterSaldo(chatId);
        if (saldoAntes + p.valor > LIMITE_SALDO_MAX) {
          const pode = Math.max(0, LIMITE_SALDO_MAX - saldoAntes);
          try {
            await client.sendMessage(chatId, `⛔ *DEPÓSITO NÃO CONFIRMADO - PASSA DO LIMITE!*\n\n💳 Teu saldo: ${saldoAntes}MT\n📛 Limite: 230MT\n✅ Só podes depositar: ${pode}MT\n\nNão pagues esse valor de novo. Se já pagaste, fala com o Admin.`);
          } catch (e) {}
          continue;
        }
        limparTentativasFalsas(chatId);
        const novoSaldo = adicionarSaldo(chatId, p.valor);
        try {
          await client.sendMessage(chatId, `✅ *DEPÓSITO CONFIRMADO!*\n\n💰 Depositaste: ${p.valor}MT\n💳 Teu saldo agora: ${novoSaldo}MT / 230MT\n\nPodes usar quando quiseres. Escreve: *usar saldo 28*\nOu consulta: *consultar saldo*`);
        } catch (e) {}
        continue;
      }
      if (p.comTroco) {
        const saldoUsado = p.saldoUsado || 0;
        const total = p.valor + saldoUsado;
        const troco = total - p.pacoteSugerido;
        if (saldoUsado > 0) usarSaldo(chatId, saldoUsado);
        if (troco > 0) adicionarSaldo(chatId, troco);
        await criarPedidoAprovado(p.message, p.pacoteSugerido, p.referencia, prova);
      } else {
        await criarPedidoAprovado(p.message, p.valor, p.referencia, prova);
      }
    }
  }
}

async function criarPedidoAprovado(message, valor, referencia) {
  const chatId = message.from;
  const anterior = pedidos[chatId];
  if (anterior && anterior.estado === 'aguardando_numeros') {
    await message.reply('⚠️ Ja existe um pedido a espera dos numeros.\nEnvie primeiro os numeros do pedido anterior.');
    return false;
  }
  const mbResolvido = resolverMBParaUSSD(valor);
  pedidos[chatId] = {
    valor,
    categoria: obterPacote(valor).categoria,
    mb: mbResolvido !== null ? mbResolvido : obterPacote(valor).mb,
    referencia,
    estado: 'aguardando_numeros',
    verificado: true,
    instrucoesEnviadas: 0,
    data: new Date().toISOString()
  };
  usados[referencia] = {
    estado: 'aguardando_numeros',
    valor,
    mb: pedidos[chatId].mb,
    chatId,
    data: new Date().toISOString()
  };
  guardarJSON('usados.json', usados);
  guardarJSON('pedidos.json', pedidos);
  const saldoAtual = obterSaldo(chatId);
  const textoSaldo = saldoAtual > 0 ? `\n💳 Tens saldo guardado: ${saldoAtual}MT` : '';
  const destinosA = extrairNumerosDestino(message.body || '');
  if (destinosA.length > 0) {
    await message.reply('📥 Pedido recebido! Destino(s): ' + destinosA.join(', ') + ' - a ativar...');
    await finalizarPedido(chatId, destinosA);
    return true;
  }
  await message.reply(
    '📥 Pedido recebido com sucesso!\n\n💰 Valor recebido: ' +
      valor +
      'MT\n📦 Internet: ' +
      descreverPacote(valor, pedidos[chatId].mb) +
      '\n📅 Categoria: ' +
      obterPacote(valor).categoria +
      '\n🔐 Referencia: ' +
      referencia +
      textoSaldo +
      '\n\n📲 Envie agora os numeros de destino.\nPode enviar varios numeros na mesma mensagem.'
  );
  return true;
}

async function registarPedidoComTroco(message, valorEnviado, pacoteSugerido, referencia, saldoUsado = 0) {
  const chatId = message.from;
  if (estaBloqueadoPorFalso(chatId)) {
    await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.`);
    return false;
  }
  let prova = verificarEConsumirNotificacao(referencia, valorEnviado);
  if (prova) {
    const total = valorEnviado + (saldoUsado || 0);
    const troco = total - pacoteSugerido;
    if (saldoUsado > 0) usarSaldo(chatId, saldoUsado);
    if (troco > 0) adicionarSaldo(chatId, troco);
    limparTentativasFalsas(chatId);
    delete usarSaldoPendente[chatId];
    delete usarSaldoAlvo[chatId];
    const mbPacote = resolverMBParaUSSD(pacoteSugerido);
    pedidos[chatId] = {
      valor: pacoteSugerido,
      categoria: obterPacote(pacoteSugerido).categoria,
      mb: mbPacote !== null ? mbPacote : obterPacote(pacoteSugerido).mb,
      referencia,
      estado: 'aguardando_numeros',
      verificado: true,
      instrucoesEnviadas: 0,
      data: new Date().toISOString(),
      valorPago: valorEnviado,
      saldoUsado,
      totalUsado: total,
      troco
    };
    usados[referencia] = {
      estado: 'aguardando_numeros',
      valor: valorEnviado,
      mb: pedidos[chatId].mb,
      chatId,
      data: new Date().toISOString()
    };
    guardarJSON('usados.json', usados);
    guardarJSON('pedidos.json', pedidos);
    const destinosT = extrairNumerosDestino(message.body || '');
    if (destinosT.length > 0) {
      await message.reply(`📥 Pedido recebido! Destino(s): ${destinosT.join(', ')} - a ativar...`);
      await finalizarPedido(chatId, destinosT);
      return true;
    }
    if (saldoUsado > 0) {
      await message.reply(
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n💳 Usaste do saldo: ${saldoUsado}MT\n💰 Total: ${total}MT\n📦 Vais receber: ${descreverPacote(pacoteSugerido, pedidos[chatId].mb)}${
          troco > 0 ? `\n💳 Troco guardado: ${troco}MT` : `\n💳 Saldo usado todo, ficou 0MT`
        }\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
      );
    } else {
      await message.reply(
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n📦 Vais receber: ${descreverPacote(pacoteSugerido, pedidos[chatId].mb)}\n💳 Troco guardado: ${troco}MT\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
      );
    }
    return true;
  }
  if (pendentesConfirmacao[chatId]) {
    clearTimeout(pendentesConfirmacao[chatId].timer);
    delete pendentesConfirmacao[chatId];
  }
  console.log(`[PENDENTE TROCO] À espera Termux: pagou ${valorEnviado}MT + saldo ${saldoUsado}MT para pacote ${pacoteSugerido}MT Ref: ${referencia}`);
  const timer = setTimeout(async () => {
    const p = pendentesConfirmacao[chatId];
    if (!p) return;
    delete pendentesConfirmacao[chatId];
    try { await client.sendMessage(chatId, '⚠️ Não recebemos a confirmação do pagamento dentro de 5 minutos. O pedido não foi aprovado. Se o valor já saiu da tua carteira, contacta o suporte com os dados da transação.'); } catch (e) {}
  }, ESPERA_CONFIRMACAO_MS);
  pendentesConfirmacao[chatId] = {
    message,
    valor: valorEnviado,
    pacoteSugerido,
    referencia,
    timer,
    comTroco: true,
    saldoUsado
  };
  await message.reply('⏳ Recebi o comprovativo. Estou a confirmar o pagamento; aguarda até 5 minutos.');
  return false;
}

async function registarPedido(message, valor, referencia = null) {
  const chatId = message.from;
  if (!obterPacote(valor)) return false;
  if (estaBloqueadoPorFalso(chatId)) {
    await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.\nTenta de novo depois.`);
    return false;
  }
  if (referencia && usados[referencia] && usados[referencia].estado === 'concluido') {
    await message.reply('⚠️ Esta referencia ja foi utilizada.\nEnvie um comprovativo valido.');
    await registarTentativaFalsa(chatId, valor, referencia);
    return false;
  }
  if (referencia) {
    let prova = verificarEConsumirNotificacao(referencia, valor);
    if (prova) {
      console.log(`[VERIFICADO] Termux já tinha confirmado ${valor}MT | Ref: ${referencia}`);
      limparTentativasFalsas(chatId);
      delete usarSaldoPendente[chatId];
      delete usarSaldoAlvo[chatId];
      return await criarPedidoAprovado(message, valor, referencia, prova);
    }
    if (pendentesConfirmacao[chatId]) {
      clearTimeout(pendentesConfirmacao[chatId].timer);
      delete pendentesConfirmacao[chatId];
    }
    console.log(`[PENDENTE] Cliente mais rápido que a confirmação SMS. À espera até 5 min: ${valor}MT Ref: ${referencia} Chat: ${chatId}`);
    const timer = setTimeout(async () => {
      const p = pendentesConfirmacao[chatId];
      if (!p) return;
      delete pendentesConfirmacao[chatId];
      console.log(`[TIMEOUT 5 MIN] Termux não confirmou para ${valor}MT Ref: ${referencia}`);
      try {
        await client.sendMessage(chatId, '⚠️ Não recebemos a confirmação do pagamento dentro de 5 minutos. O pedido não foi aprovado. Se o valor já saiu da tua carteira, contacta o suporte e envia os detalhes da transação.');
      } catch (e) { console.log('Falha ao avisar timeout:', e.message); }
    }, ESPERA_CONFIRMACAO_MS);
    pendentesConfirmacao[chatId] = { message, valor, referencia, timer };
    await message.reply('⏳ Recebi o comprovativo. Estou a confirmar o pagamento automaticamente; aguarda até 5 minutos e não faças outro pagamento.');
    return false;
  } else {
    await message.reply('⚠️ Não consegui identificar a referência. Envia o comprovativo completo.');
    return false;
  }
}

function textoCategoriaPacotes(categoria) {
  const lista = listarProdutosComPrecos().filter(p => p.categoria === categoria);
  if (!lista.length) return 'Definido manualmente no painel.';
  return lista.map(p => `📶 ${p.preco}MT - ${p.detalhe || p.nome}`).join('\n');
}

function recomendarPorValor(valorCliente) {
  const v = Number(valorCliente);
  const res = resolverPacoteDiario(v);
  if (!res) {
    return `Com ${v}MT ainda não dá para nenhum pacote. O mínimo é 3 MT.`;
  }
  return `Com ${v}MT recebes *${res.nome}* (${res.mb} MB).\n\nQueres esse? Faz pagamento para:\nM-Pesa: 850264962 / eMola: 874423005\nNome: Marques Sergio Cumaio`;
}

function respostaConversa(texto) {
  const msg = texto.toLowerCase().trim();
  if (pareceComprovativo(texto)) return null;
  if (/^(oi|olá|ola|bom dia|boa tarde|boa noite|hey|hello|eae|e ai)[!. ]*$/i.test(msg)) {
    return 'Ola! 👋 Seja bem-vindo a PlayNet MZ.\nDigite MEGAS para consultar os nossos pacotes.';
  }
  if (msg.includes('tudo bem') || msg.includes('como vai') || msg.includes('como estas') || msg.includes('como estás') || msg.includes('como ta') || msg.includes('td bem')) {
    return 'Estou bem, obrigado! 😊 E tu, como estás?\n\nQueres ver os pacotes? Digita MEGAS';
  }
  if (msg.includes('quem es') || msg.includes('quem é') || msg.includes('quem e')) {
    return 'Eu sou o assistente virtual da PlayNet MZ 🤖\nEstou aqui para ajudar com pacotes de internet.\nDigita MEGAS para ver os preços.';
  }
  if (msg.includes('estas ai') || msg.includes('estás ai') || msg.includes('alguem ai') || msg.includes('alguém ai')) {
    return 'Estou aqui sim! 👋\nComo posso ajudar? Digita MEGAS para ver pacotes.';
  }
  if (msg.includes('obrigado') || msg.includes('obrigada') || msg.includes('valeu')) {
    return 'De nada! ❤️ Estamos sempre aqui.\nPrecisando de megas, é só digitar MEGAS.';
  }
  if ((msg.includes('como fa') && msg.includes('ativar')) || msg.includes('como ativar') || msg.includes('como comprar') || msg.includes('como funciona')) {
    return 'É fácil! 😊 Segue os passos:\n\n1️⃣ Escolhe o pacote - Digita MEGAS\n2️⃣ Faz pagamento M-Pesa: 850264962 / eMola: 874423005\n3️⃣ Envia o comprovativo aqui\n4️⃣ Envia os números de destino\n\nPronto, nós ativamos para ti!';
  }
  if (msg.includes('tenho') && msg.match(/\d+/)) {
    const v = Number(msg.match(/(\d+)/)[1]);
    if (v >= 3 && v <= 5000) return recomendarPorValor(v);
  }
  if (msg.includes('quero semanal') || msg === 'semanal' || msg.includes('semana')) {
    return `📅 *Semanal (7 dias)*\n\n${textoCategoriaPacotes('Semanal')}`;
  }
  if (msg.includes('quero mensal') || msg === 'mensal' || msg.includes('mes') || msg.includes('mês')) {
    return `📆 *Mensal (30 dias)*\n\n${textoCategoriaPacotes('Mensal')}`;
  }
  if (msg.includes('quero diario') || msg === 'diario' || msg === 'diário' || msg.includes('dia')) {
    return menuPacotes();
  }
  if (msg.includes('movitel')) {
    return 'Desculpa, Movitel não temos no momento. Só Vodacom. Queres ver os pacotes Vodacom? Digita MEGAS';
  }
  if (msg === 'megas' || msg === 'menu' || msg === 'preços' || msg === 'precos' || msg === 'pacotes') {
    return menuPacotes();
  }
  if (msg.includes('pagamento') || msg.includes('mpesa') || msg.includes('m-pesa') || msg.includes('e-mola') || msg.includes('emola')) {
    return '💳 Meios de pagamento:\n\nM-Pesa: 850264962\neMola: 874423005\nNome: Marques Sergio Cumaio\n\nDepois envie o comprovativo e os numeros de destino.';
  }
  return null;
}

client.on('qr', qr => {
  ultimoQR = qr;
  estadoBot = 'A aguardar leitura do QR Code';
  console.log('Leia o QR Code com o WhatsApp que faz o scanner:');
  qrcode.toString(qr, { type: 'terminal', small: true }, (err, s) => {
    if (!err && s) _logOrig(s);
  });
});

client.on('ready', async () => {
  ultimoQR = null;
  estadoBot = 'Online';
  numeroScannerAtual = normalizarNumero(
    (client.info && (client.info.wid?.user || client.info.me?.user)) ||
    (client.sock && client.sock.user && client.sock.user.id) ||
    ''
  );
  const destinoScanner = obterDestinoAuxiliarScanner();
  console.log('===================================');
  console.log('PLAYNET MZ - BOT ONLINE - NUVEM -> SCANNER');
  console.log('SCANNER / DESTINO CAMINHO+REF =', destinoScanner || 'não detetado');
  console.log('DONO = 874423005');
  console.log('CONFIRMAÇÃO = serviço Termux autenticado (M-Pesa e eMola: SMS permitido + referência e valor)');
  console.log('TABELA ANTIGA SUSPENSA | DIÁRIOS 28MT/GB + CÂMBIO ATIVO');
  console.log('===================================');
  await garantirConexaoADB();
  agendarRelatorio23h();
  console.log('Pronto - caminhos e refs enviados para o número do scanner');
});

client.on('auth_failure', mensagem => {
  estadoBot = 'Falha na autenticação';
  console.error('Falha na autenticacao:', mensagem);
});

let reiniciandoWhatsApp = false;

async function limparSessaoLocalSeLogout() {
  const dirs = [
    path.join(__dirname, '.wwebjs_auth'),
    path.join(__dirname, '.wwebjs_auth_default'),
    path.join(process.cwd(), '.wwebjs_auth_default')
  ];
  for (const dir of [...new Set(dirs)]) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        console.log('[WHATSAPP] Pasta de sessão limpa:', dir);
      }
    } catch (e) {
      console.log('[WHATSAPP] Aviso ao limpar sessão:', e.message);
    }
  }
}

async function reiniciarWhatsApp(limparSessao = true) {
  if (reiniciandoWhatsApp) {
    return { ok: true, mensagem: 'Já existe uma reinicialização do WhatsApp em curso.' };
  }
  reiniciandoWhatsApp = true;
  ultimoQR = null;
  estadoBot = 'A reiniciar WhatsApp...';
  console.log('[WHATSAPP] Pedido de reativação recebido pelo painel. limparSessao =', limparSessao);

  try {
    if (typeof client.destroy === 'function') {
      await client.destroy().catch(() => {});
    } else if (client.sock && typeof client.sock.end === 'function') {
      try { client.sock.end(); } catch (_) {}
    }
  } catch (e) {
    console.log('[WHATSAPP] Erro ao encerrar cliente anterior:', e.message);
  }

  if (limparSessao) {
    await limparSessaoLocalSeLogout();
  }

  setTimeout(() => {
    try {
      estadoBot = 'A gerar novo QR Code...';
      client.initialize();
    } catch (e) {
      estadoBot = 'Erro ao iniciar WhatsApp';
      console.error('[WHATSAPP] Falha em client.initialize():', e.message);
    } finally {
      reiniciandoWhatsApp = false;
    }
  }, 1200);

  return { ok: true, mensagem: 'A reativar o WhatsApp e gerar novo QR Code...' };
}

let timerReconectarWA = null;
client.on('disconnected', async motivo => {
  const motivoStr = String(motivo || '');
  const foiLogout = /logout|logged.?out|401|conflict/i.test(motivoStr);
  const foiQrTimeout = /408|QR refs attempts ended/i.test(motivoStr);
  estadoBot = foiLogout ? 'Sessão encerrada (Logout)' : 'Desligado (' + motivoStr + ')';
  ultimoQR = null;
  console.log('WhatsApp desligado:', motivoStr, '| foiLogout:', foiLogout);
  if (foiLogout) {
    await limparSessaoLocalSeLogout();
    return;
  }
  if (foiQrTimeout && !timerReconectarWA) {
    timerReconectarWA = setTimeout(() => {
      timerReconectarWA = null;
      if (estadoBot !== 'Online' && !reiniciandoWhatsApp) {
        console.log('[WHATSAPP] A tentar nova sessão de QR após timeout 408...');
        try { client.initialize(); } catch (_) {}
      }
    }, 15000);
  }
});

async function processarMensagem(message) {
  try {
    if (message.from.endsWith('@g.us')) return;
    let texto = (message.body || '').trim();
    const chatId = message.from;
    console.log('Mensagem recebida:', texto, 'de', chatId, 'fromMe:', message.fromMe);
    if (message.hasMedia && !texto) {
      await encaminharParaDono(message, '[Foto - sem texto]');
      return;
    }
    if (!texto) return;
    if (message.fromMe) return;

    const isDonoMsg = await isDono874423005(message);
    if (botPausado && !isDonoMsg) {
      return;
    }

    if (chatId === DONO_CHATID && !texto.toLowerCase().trim().startsWith('!') && !message.isPanelAdmin) {
      if (/^relatorio$/i.test(texto)) {
        await enviarRelatorioDia();
        return;
      }
      return;
    }
    if (estaBloqueadoPorFalso(chatId) && !isDonoMsg) {
      await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.`);
      return;
    }

    let cmd = texto.toLowerCase().trim();
    if (cmd === '!meuid') {
      let info = `chatId: ${chatId}`;
      try {
        const c = await message.getContact();
        info += `\nnumber: +${normalizarNumero(c.number)}\nname: ${c.pushname || c.name || ''}`;
      } catch (e) {}
      await message.reply(info);
      return;
    }

    if (cmd.startsWith('!')) {
      const souDono = await isDono874423005(message);
      const souSub = !souDono && isSubAdminPorLid(chatId);
      if (!souDono && !souSub) {
        await message.reply('🔒 Essa função só o dono pode usar!');
        return;
      }
      if (souSub && !podeUsarComandoAdmin(cmd)) {
        await message.reply('⛔ És sub-admin. Esse comando é só do dono!');
        return;
      }

      if (cmd.startsWith('!promover')) {
        if (!souDono) {
          await message.reply('⛔ Só o dono pode promover!');
          return;
        }
        let partes = texto.split(/\s+/).filter(Boolean);
        let lid = partes[1] ? limparId(partes[1]) : '';
        let numero = partes[2] ? partes[2].replace(/\D/g, '') : '';
        if (!lid || lid.length < 10) {
          await message.reply('Uso: !promover ID_DO_SUBADMIN NUMERO_DO_SUBADMIN');
          return;
        }
        if (numero && /^(82|83|84|85|86|87)\d{7}$/.test(numero)) numero = '258' + numero;
        subAdmins[lid] = { lid, numero: numero || '', promovidoEm: new Date().toISOString(), por: '258874423005' };
        salvarSubAdmins();
        await message.reply(`✅ *PROMOVIDO A SUB-ADMIN!*\n\n🆔 LID: ${lid}\n📲 Numero: ${numero || 'sem numero'}\n\nPara rebaixar: !rebaixar ${lid}`);
        try {
          await client.sendMessage(lid + '@lid', `🎉 *FOSTE PROMOVIDO!*\n\n👑 Agora és SUB-ADMIN da PlayNet MZ.`);
        } catch (e) {}
        return;
      }

      if (cmd.startsWith('!rebaixar')) {
        if (!souDono) {
          await message.reply('⛔ Só o dono pode rebaixar!');
          return;
        }
        let lid = limparId(texto.replace(/!rebaixar/i, '').trim().split(/\s+/)[0] || '');
        if (subAdmins[lid]) {
          delete subAdmins[lid];
          salvarSubAdmins();
          await message.reply(`✅ Rebaixado! LID: ${lid} já não é sub-admin.`);
          try {
            await client.sendMessage(lid + '@lid', '⛔ Foste rebaixado.');
          } catch (e) {}
        } else {
          await message.reply('Esse LID não é sub-admin. Vê lista: !admins');
        }
        return;
      }

      if (cmd === '!admins') {
        if (!souDono && !souSub) {
          await message.reply('🔒 Só admin pode ver.');
          return;
        }
        let lista = Object.keys(subAdmins);
        if (!lista.length) {
          await message.reply('Nenhum sub-admin ainda.');
          return;
        }
        await message.reply('👑 *SUB-ADMINS:*\n\n' + lista.map((k, i) => `${i + 1}. LID: ${k} | Numero: ${subAdmins[k].numero || '-'}`).join('\n'));
        return;
      }

      if (cmd.startsWith('!enviar para') || cmd.startsWith('!enviar ') || cmd.startsWith('!manda para') || cmd.startsWith('!mandar para')) {
        const linhasEnviar = String(texto)
          .split(/\n/)
          .map(s => s.trim())
          .filter(s => s.toLowerCase().startsWith('!enviar') || s.toLowerCase().startsWith('!manda'));
        if (linhasEnviar.length > 1) {
          await message.reply(`📋 *LOTE RECEBIDO - ${linhasEnviar.length} ENVIOS*\n\nVou enviar de cima para baixo, sem saltar nenhum:\n` + linhasEnviar.map((l, i) => `${i + 1}. ${l}`).join('\n'));
          for (let k = 0; k < linhasEnviar.length; k++) {
            await enviarForcadoDono(message, linhasEnviar[k]);
            if (k < linhasEnviar.length - 1) await esperar(2000);
          }
          await message.reply(`✅ *LOTE CONCLUÍDO - ${linhasEnviar.length}/${linhasEnviar.length}*\n\nTodos de cima para baixo.`);
          return;
        }
        await enviarForcadoDono(message, texto);
        return;
      }

      const _MM = {
        '1': '!pendencias', '2': '!dividas', '3': '!top1', '4': '!sim1',
        '5': '!stock', '6': '!lucro', '7': '!ativos', '8': '!cntgr lista',
        '9': '!zerar', '10': '!zerar sim1', '11': '!zerar lucro', '12': '!zerar stock',
        '13': '!zerar saldo', '14': '!zerar dividas', '15': '!zerar transacoes', '16': '!precos'
      };
      if (/^!?\d+$/.test(texto.trim())) {
        let _n = texto.trim().replace('!', '');
        if (_MM[_n]) {
          texto = _MM[_n];
          cmd = texto.toLowerCase().startsWith('!zerar ') ? texto.toLowerCase() : texto.split(/\s+/)[0].toLowerCase();
        }
      }

      if (cmd.startsWith('!diga ')) {
        const match = texto.match(/^!diga\s+(\d+)\s+\[(.+)\]\s*$/s);
        if (!match) {
          await message.reply('Uso certo:\n!diga 130507295699196 [Ola, ja ativei...]');
          return;
        }
        const alvo = match[1].replace(/\D/g, '');
        const txt = match[2].trim();
        const tentativas = [alvo + '@lid', alvo + '@c.us'];
        if (alvo.startsWith('258') && alvo.length === 12) tentativas.push(alvo.slice(3) + '@lid', alvo.slice(3) + '@c.us');
        let ok = null;
        for (const dest of tentativas) {
          try {
            await client.sendMessage(dest, txt);
            ok = dest;
            break;
          } catch (e) {}
        }
        if (ok) await message.reply('Enviado para ' + alvo + ' via ' + ok + ':\n' + txt);
        else await message.reply('Nao consegui enviar para ' + alvo + '. Tenta !meuid no chat dele para ver o ID certo.');
        return;
      }

      if (cmd === '!estado') {
        const _hoje = new Date().toISOString().slice(0, 10);
        const _vd = (typeof vendasDia !== 'undefined' && vendasDia[_hoje]) || { vendas: 0, totalMT: 0, totalMB: 0 };
        const _sim1 = typeof contarSIM1 === 'function' ? contarSIM1() : 0;
        const _faltaSim1 = typeof faltaSIM1 === 'function' ? faltaSIM1() : 0;
        const _listaPed = Object.entries(typeof pedidos !== 'undefined' ? pedidos : {}).filter(([, p]) =>
          p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')
        );
        const _semNumero = _listaPed.filter(([, p]) => p.estado === 'aguardando_numeros' && !p.numeroDestino);
        const _comNumero = _listaPed.filter(([, p]) => p.numeroDestino);
        const _confirmacoes = Object.entries(typeof pendentesConfirmacao !== 'undefined' ? pendentesConfirmacao : {});
        const _dividas = Object.entries(typeof saldos !== 'undefined' ? saldos : {}).filter(([, s]) => s && (s.saldoMT || 0) > 0);
        const _totalDividas = _dividas.reduce((s, [, x]) => s + (x.saldoMT || 0), 0);
        const _depLista = Object.entries(typeof depositosPendentes !== 'undefined' ? depositosPendentes : {});
        const _veLista = Object.entries(typeof aguardandoValorErrado !== 'undefined' ? aguardandoValorErrado : {});
        let _txt = `📊 *ESTADO - TUDO NUM SÓ*\n📅 ${_hoje}\n\n`;
        _txt += `📦 *STOCK*\n💰 Saldo: *${stockSaldo.saldoMT}MT*\n📶 Megas: *${megasAtualGB()}* (${stockMegas.megasMB}MB)\n\n`;
        _txt += `📱 *TRANSACAO / SIM1*\n🧾 Transacoes cartao: *${cartaoData.total}/10* - Falta ${Math.max(0, 10 - cartaoData.total)}\n📱 SIM1 hoje: *${_sim1}/${LIMITE_SIM1}* - Falta ${_faltaSim1}\n\n`;
        _txt += `🛒 *HOJE*\nVendas: ${_vd.vendas} | Total: ${_vd.totalMT}MT | ${formatarMB(_vd.totalMB || 0)}\n💸 Lucro: *${lucroData.lucroTotal.toFixed(2)}MT*\n\n`;
        _txt += `⏳ *PENDENCIAS: ${_listaPed.length + _confirmacoes.length}*\n• A espera de numero: ${_semNumero.length}\n• Com numero p/ ativar: ${_comNumero.length}\n• A espera Termux: ${_confirmacoes.length}\n• A espera valor certo: ${_veLista.length}\n• Depositos pendentes: ${_depLista.length}\n\n💸 *DIVIDAS: ${_dividas.length} pessoas - ${Math.round(_totalDividas * 100) / 100}MT*\n`;
        if (_listaPed.length === 0 && _confirmacoes.length === 0 && _dividas.length === 0) _txt += `\n✅ Tudo limpo! Nada pendente.\n`;
        _txt += `\n_Para zerar tudo: !repor_`;
        await message.reply(_txt);
        return;
      }

      if (cmd === '!repor') {
        const _hoje = new Date().toISOString().slice(0, 10);
        const _nPed = Object.keys(typeof pedidos !== 'undefined' ? pedidos : {}).length;
        const _nDiv = Object.entries(typeof saldos !== 'undefined' ? saldos : {}).filter(([, s]) => s && (s.saldoMT || 0) > 0).length;
        for (const k of Object.keys(pedidos)) delete pedidos[k];
        guardarJSON('pedidos.json', pedidos);
        for (const k of Object.keys(pendentesConfirmacao)) {
          try {
            clearTimeout(pendentesConfirmacao[k].timer);
          } catch (e) {}
          delete pendentesConfirmacao[k];
        }
        for (const k of Object.keys(aguardandoValorErrado)) delete aguardandoValorErrado[k];
        for (const k of Object.keys(depositosPendentes)) delete depositosPendentes[k];
        if (typeof usarSaldoPendente !== 'undefined') for (const k of Object.keys(usarSaldoPendente)) delete usarSaldoPendente[k];
        saldos = {};
        guardarJSON('saldos.json', saldos);
        stockSaldo.saldoMT = 0;
        guardarJSON('stock_saldo.json', stockSaldo);
        stockMegas.megasMB = 0;
        guardarJSON('stock_megas.json', stockMegas);
        lucroData.lucroTotal = 0;
        if (lucroData.ajustes) lucroData.ajustes = [];
        guardarJSON('lucro.json', lucroData);
        vendasDia = {};
        vendasDia[_hoje] = { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 };
        guardarJSON('vendasDia.json', vendasDia);
        cartaoData = { total: 0, data: _hoje };
        guardarJSON('transacoes.json', cartaoData);
        sim1 = { data: _hoje, total: 0, transferencias: [] };
        guardarJSON('sim1.json', sim1);
        if (typeof tentativasFalsas !== 'undefined') {
          for (const k of Object.keys(tentativasFalsas)) delete tentativasFalsas[k];
          guardarJSON('tentativas.json', tentativasFalsas);
        }
        await message.reply(`✅ *REPOTO - TUDO NO ZERO!*\n\n🧹 Apaguei: ${_nPed} pedido(s) | ${_nDiv} divida(s)\n❌ Nao ativei ninguem.\n\n📊 Agora esta tudo a ZERO:\n📦 Stock: *0MT - 0GB*\n🧾 Transacoes: *0/10*\n📱 SIM1: *0/10*\n🛒 Vendas hoje: *0 - 0MT - 0GB*\n💸 Lucro total: *0MT*\n💸 Dividas: *0*\n⏳ Pendencias: *0*\n\n👉 Agora mete stock novo:\n!mete saldo 1000\n!mete megas 10`);
        return;
      }

      if (cmd === '!pendencias' || cmd === '!pendencia' || cmd.startsWith('!pendencias ')) {
        await message.reply(await textoPendencias());
        return;
      }

      if (texto.startsWith('!lid ')) {
        if (!(await isDono874423005(message))) {
          await message.reply('Só o dono pode usar.');
          return;
        }
        let num = texto.replace('!lid', '').trim().replace(/\D/g, '');
        if (/^(82|83|84|85|86|87)\d{7}$/.test(num)) num = '258' + num;
        if (!/^258\d{9}$/.test(num)) {
          await message.reply('Mete assim: !lid 850264962');
          return;
        }
        try {
          const _w = client.sock && client.sock.onWhatsApp ? await client.sock.onWhatsApp(num).catch(() => null) : null;
          const nid = _w && _w[0] && _w[0].lid ? { _serialized: _w[0].lid } : (await client.getContactById(num + '@c.us'))?.id;
          if (nid && nid._serialized) {
            await message.reply(`📱 Numero: ${num}\n🆔 LID: ${nid._serialized.replace('@lid', '').replace('@c.us', '')}\n\nCopia o LID para usar no !dar saldo`);
          } else {
            await message.reply('Nao achei LID para ' + num + ' - esse numero tem WhatsApp?');
          }
        } catch (e) {
          await message.reply('Erro a buscar LID: ' + e.message);
        }
        return;
      }

      if (texto.startsWith('!dar saldo ')) {
        if (!(await isDono874423005(message))) {
          await message.reply('Só o dono pode usar.');
          return;
        }
        const partes = texto.split(/\s+/);
        if (partes.length < 4) {
          await message.reply('Mete assim: !dar saldo 2780053813333117 28\nOu: !dar saldo 841581041 28');
          return;
        }
        let alvo = partes[2].replace(/\D/g, '');
        let valor = parseInt(partes[3], 10);
        if (isNaN(valor) || valor < 1 || valor > 230) {
          await message.reply('Valor tem de ser de 1 a 230. Ex: !dar saldo 2780053813333117 28');
          return;
        }
        let chatAlvo = '';
        if (alvo.length >= 12) {
          chatAlvo = alvo + '@lid';
        } else {
          if (/^(82|83|84|85|86|87)\d{7}$/.test(alvo)) alvo = '258' + alvo;
          if (!/^258\d{9}$/.test(alvo)) {
            await message.reply('Alvo invalido. Mete LID ou numero: !dar saldo 841581041 28');
            return;
          }
          chatAlvo = alvo + '@c.us';
        }
        try {
          const antes = typeof obterSaldo === 'function' ? obterSaldo(chatAlvo) : 0;
          if (antes + valor > 230) {
            await message.reply(`⛔ Nao da!\nSaldo dele: ${antes}MT\nTentaste dar: ${valor}MT\nLimite: 230MT\nSo podes dar: ${230 - antes}MT`);
            return;
          }
          const novo = typeof adicionarSaldo === 'function' ? adicionarSaldo(chatAlvo, valor) : antes + valor;
          await message.reply(`✅ *SALDO DADO!*\n\n👤 Para: ${alvo}\n💰 Deste: ${valor}MT\n💳 Saldo agora: ${novo}MT / 230MT`);
          try {
            await client.sendMessage(chatAlvo, `✅ *RECEBESTE SALDO!*\n\n💰 Recebeste: ${valor}MT\n💳 Teu saldo agora: ${novo}MT / 230MT\n\nEscreve: *usar saldo 28* para usar.`);
          } catch (e) {
            await message.reply('Saldo dado, mas nao consegui avisar o cliente (ele nunca falou com o bot).');
          }
        } catch (e) {
          await message.reply('Erro a dar saldo: ' + e.message);
        }
        return;
      }

      if (cmd === '!dividas' || cmd === '!divida' || cmd === '!dívidas' || cmd === '!dívida' || cmd.startsWith('!dividas ')) {
        await message.reply(await textoDividas());
        return;
      }

      if (cmd.startsWith('!addranking')) {
        let p = texto.split(/\s+/);
        let numero = '258' + String(p[1] || '').replace(/\D/g, '').replace(/^258/, '') + '@c.us';
        let compras = parseInt(p[2], 10) || 0;
        let gbDiario = parseFloat(p[3]) || 0;
        if (!ranking[numero]) {
          ranking[numero] = { compras: 0, totalMB: 0, totalMT: 0, totalMBDiario: 0, bonusGanho: false, dia: { data: '', compras: 0, mb: 0 } };
        }
        ranking[numero].compras = compras;
        ranking[numero].totalMBDiario = gbDiario * 1024;
        ranking[numero].totalMB = gbDiario * 1024;
        guardarJSON('ranking.json', ranking);
        await message.reply(`✅ Adicionado: ${p[1]} - ${compras} compras - ${gbDiario}GB diário`);
        return;
      }

      if (cmd === '!top1' || cmd === '!top' || cmd === '!top3' || cmd.startsWith('!top1 ')) {
        await message.reply(await textoTop1());
        return;
      }
      if (cmd === '!sim1' || cmd === '!sim' || cmd === '!controle sim1') {
        await message.reply(textoSIM1());
        return;
      }
      if (cmd === '!stock' || cmd === '!stock saldo' || cmd === '!saldo stock') {
        await message.reply(`📦 *STOCK PLAYNET*\n\n💰 Saldo Stock: *${stockSaldo.saldoMT} MT*\n📶 Megas Stock: *${megasAtualGB()}* (${stockMegas.megasMB} MB)\n📱 Transações Cartão: *${cartaoData.total}/10*\n💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*`);
        return;
      }

      if (cmd.startsWith('!no lucro') || cmd.startsWith('!lucro +') || cmd.startsWith('!lucro -')) {
        let _m = texto.match(/([+-])\s*(\d+(\.\d+)?)/);
        let _x = _m ? Number(_m[2]) : 0;
        let _sinal = '+1';
        if (cmd.startsWith('!no lucro')) _sinal = '-1';
        else if (_m) _sinal = _m[1] === '-' ? '-1' : '+1';
        if (!_x) {
          await message.reply('Usa assim:\n!no lucro 50 = tirar 50\n!lucro +50 = somar 50\n!lucro -50 = tirar 50');
          return;
        }
        const _hoje = new Date().toISOString().slice(0, 10);
        const _lucroAntes = lucroData.lucroTotal || 0;
        const _vendaAntes = (vendasDia[_hoje] && vendasDia[_hoje].totalMT) || 0;
        if (_sinal === '-1') {
          lucroData.lucroTotal = Math.max(0, Math.round((_lucroAntes - _x) * 100) / 100);
          if (!vendasDia[_hoje]) vendasDia[_hoje] = { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 };
          vendasDia[_hoje].totalMT = Math.max(0, Math.round((_vendaAntes - _x) * 100) / 100);
        } else {
          lucroData.lucroTotal = Math.round((_lucroAntes + _x) * 100) / 100;
          if (!vendasDia[_hoje]) vendasDia[_hoje] = { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 };
          vendasDia[_hoje].totalMT = Math.round((_vendaAntes + _x) * 100) / 100;
        }
        if (!lucroData.ajustes) lucroData.ajustes = [];
        lucroData.ajustes.push({ data: new Date().toISOString(), valor: _sinal === '-1' ? -_x : _x, motivo: cmd.startsWith('!no lucro') ? '!no lucro' : '!lucro +/-' });
        guardarJSON('lucro.json', lucroData);
        guardarJSON('vendasDia.json', vendasDia);
        await message.reply(`✅ *LUCRO CORRIGIDO!*\n\n${_sinal === '-1' ? '❌ Tiraste' : '➕ Somaste'}: ${_sinal === '-1' ? '-' : '+'}${_x}MT\n💸 Lucro antes: ${_lucroAntes.toFixed(2)}MT\n💸 Lucro agora: ${lucroData.lucroTotal.toFixed(2)}MT\n\n🛒 Vendas hoje antes: ${_vendaAntes}MT\n🛒 Vendas hoje agora: ${vendasDia[_hoje].totalMT}MT`);
        return;
      }

      if (cmd === '!lucro') {
        await message.reply(`💸 *LUCRO PLAYNET*\n\nAté agora já lucraste: *${lucroData.lucroTotal.toFixed(2)} MT*\n\nPara zerar: !zerar lucro`);
        return;
      }

      if (cmd.startsWith('!mete saldo')) {
        let valor = Number(cmd.replace('!mete saldo', '').replace(/[^0-9.]/g, ''));
        if (!valor) {
          await message.reply('Escreve assim: !mete saldo 1000');
          return;
        }
        stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT + valor) * 100) / 100;
        guardarJSON('stock_saldo.json', stockSaldo);
        await message.reply(`✅ *SALDO STOCK ATUALIZADO*\n\nAdicionaste: +${valor} MT\nAgora temos: *${stockSaldo.saldoMT} MT* de saldo\n\nA ativar pendentes agora...`);
        await verificarPendentesConfirmacao();
        let qtd = await tentarAtivarPendentesPorStock();
        if (qtd > 0) await message.reply(`✅ *${qtd} pendente(s) ATIVADO(S)!*\n\nJá avisei o cliente que *JÁ ESTÁ*.`);
        return;
      }

      if (cmd.startsWith('!mete megas')) {
        let valor = parseFloat(cmd.replace('!mete megas', '').replace(/[^0-9.]/g, ''));
        if (!valor) {
          await message.reply('Escreve assim: !mete megas 10');
          return;
        }
        stockMegas.megasMB += Math.round(valor * 1024);
        guardarJSON('stock_megas.json', stockMegas);
        await message.reply(`✅ *MEGAS ATUALIZADOS*\n\nAdicionaste: +${valor}GB\nAgora temos: *${megasAtualGB()}* megas\n\nA ativar pendentes agora...`);
        await verificarPendentesConfirmacao();
        let qtd = await tentarAtivarPendentesPorStock();
        if (qtd > 0) await message.reply(`✅ *${qtd} pendente(s) ATIVADO(S)!*\n\nJá avisei o cliente que *JÁ ESTÁ*.`);
        else await message.reply(`Sem pendentes com número para ativar.`);
        return;
      }

      if (cmd.startsWith('!gastei saldo') || cmd.startsWith('!tirar saldo')) {
        let valor = Number(cmd.replace('!gastei saldo', '').replace('!tirar saldo', '').replace(/[^0-9.]/g, ''));
        if (!valor) {
          await message.reply('Escreve assim: !gastei saldo 500');
          return;
        }
        stockSaldo.saldoMT = Math.max(0, Math.round((stockSaldo.saldoMT - valor) * 100) / 100);
        guardarJSON('stock_saldo.json', stockSaldo);
        await message.reply(`✅ *SALDO GASTO*\n\nGastaste: ${valor} MT\nAgora ficamos com: *${stockSaldo.saldoMT} MT*`);
        return;
      }

      if (cmd === '!zerar lucro') {
        lucroData.lucroTotal = 0;
        guardarJSON('lucro.json', lucroData);
        await message.reply(`✅ *LUCRO ZERADO!*\n\nLucro agora: *0 MT*`);
        return;
      }

      if (cmd === '!zerar stock') {
        stockSaldo.saldoMT = 0;
        stockMegas.megasMB = 0;
        guardarJSON('stock_saldo.json', stockSaldo);
        guardarJSON('stock_megas.json', stockMegas);
        await message.reply(`✅ *STOCK ZERADO!*\n\nSaldo: 0 MT\nMegas: 0GB`);
        return;
      }

      if (cmd === '!saldos' || cmd === '!saldos clientes') {
        const lista = Object.entries(typeof saldos !== 'undefined' ? saldos : {})
          .filter(([, v]) => Number(v && v.saldoMT !== undefined ? v.saldoMT : v) > 0)
          .sort((a, b) => Number(b[1] && b[1].saldoMT !== undefined ? b[1].saldoMT : b[1]) - Number(a[1] && a[1].saldoMT !== undefined ? a[1].saldoMT : a[1]));
        if (!lista.length) {
          await message.reply('✅ Ninguém tem saldo.');
          return;
        }
        const soma = lista.reduce((s, [, v]) => s + Number(v && v.saldoMT !== undefined ? v.saldoMT : v), 0);
        let msg = `💰 *SALDO DOS CLIENTES*\n\nTotal: ${lista.length} pessoas\nSoma: ${soma}MT\n\n`;
        lista.slice(0, 30).forEach(([k, v], i) => {
          const val = Number(v && v.saldoMT !== undefined ? v.saldoMT : v);
          msg += `${i + 1}. ${k.replace('@c.us', '')} - ${val}MT\n`;
        });
        msg += `\nPara zerar um: !zerar saldo 25884XXXXXX`;
        await message.reply(msg);
        return;
      }

      if (cmd === '!zerar saldo') {
        const partesZ = texto.trim().split(/\s+/);
        const numZ = (partesZ[2] || '').replace(/\D/g, '');
        if (numZ && numZ.length >= 9) {
          const chatZ = numZ + '@c.us';
          const antes = obterSaldo(chatZ);
          if (typeof saldos !== 'undefined') {
            saldos[chatZ] = { saldoMT: 0, atualizado: new Date().toISOString() };
            try {
              guardarJSON('saldos.json', saldos);
            } catch (e) {}
          } else {
            usarSaldo(chatZ, antes);
          }
          await message.reply(`✅ Saldo do cliente zerado!\n\n👤 ${numZ}\n💳 Antes: ${antes}MT\n💳 Agora: 0MT`);
          return;
        }
        stockSaldo.saldoMT = 0;
        guardarJSON('stock_saldo.json', stockSaldo);
        await message.reply(`✅ Saldo zerado. Megas continuam: ${megasAtualGB()}`);
        return;
      }

      if (cmd === '!zerar dividas') {
        saldos = {};
        guardarJSON('saldos.json', saldos);
        await message.reply(`✅ *DÍVIDAS ZERADAS!*\n\nNão devemos nada a ninguém!`);
        return;
      }

      if (cmd === '!zerar transacoes' || cmd === '!zerar cartao' || cmd === '!zerar cartão') {
        cartaoData.total = 0;
        guardarJSON('transacoes.json', cartaoData);
        await message.reply(`✅ *TRANSAÇÕES ZERADAS!*\n\nCartão novo, contador 0/10. Podes ativar de novo.`);
        return;
      }

      if (
        cmd === '!zerar' ||
        cmd === '!zerar pendencias' ||
        cmd === '!zerar pendencia' ||
        cmd === '!zerar pendências' ||
        cmd === '!limpar pendencias' ||
        cmd === '!limparpendencias' ||
        cmd === '!limpar pendencia' ||
        cmd === '!limpar' ||
        cmd === '!zerar pendencias '
      ) {
        const antes =
          Object.entries(pedidos).filter(([, p]) =>
            p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')
          ).length + Object.keys(pendentesConfirmacao).length;
        for (const chatIdP of Object.keys(pedidos)) {
          const p = pedidos[chatIdP];
          if (p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')) {
            delete pedidos[chatIdP];
          }
        }
        for (const chatIdP of Object.keys(pendentesConfirmacao)) {
          clearTimeout(pendentesConfirmacao[chatIdP].timer);
          delete pendentesConfirmacao[chatIdP];
        }
        for (const chatIdP of Object.keys(aguardandoValorErrado)) delete aguardandoValorErrado[chatIdP];
        guardarJSON('pedidos.json', pedidos);
        await message.reply(`✅ *PENDÊNCIAS ZERADAS!*\n\n🧹 Limpei ${antes} pendência(s).\n\n⏳ Agora: Sem nenhuma pendência! 🎉\n\nEscreve !pendencias para confirmar.`);
        return;
      }

      if (cmd === '!zerar sim1' || cmd === '!limpar sim1' || cmd === '!zerarsim1' || cmd === '!zerar sim') {
        sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };
        guardarJSON('sim1.json', sim1);
        await message.reply(`✅ SIM1 zerado! Agora: 0/${LIMITE_SIM1} - Falta ${LIMITE_SIM1}`);
        return;
      }

      if (cmd === '!precos' || cmd === '!pacotes netflix') {
        await message.reply(menuPacotes());
        return;
      }

      if (cmd.startsWith('!pagou')) {
        const partes = texto.trim().split(/\s+/);
        const valor = Number(partes[1]);
        const cliente = (partes[2] || '').replace(/[^0-9]/g, '');
        const pack = PACOTES_NETFLIX[valor];
        if (!pack || !cliente) {
          await message.reply('Uso: !pagou 150 25884...');
          return;
        }
        pendenteNetflix[chatId] = { valor, cliente };
        await message.reply(`Recebi ${valor} MT.\n\nEsse valor corresponde a ${pack.nome} ?\n\nResponde SIM ou NAO`);
        return;
      }

      if (cmd === '!sim' || texto.toLowerCase().trim() === 'sim') {
        if (pendenteNetflix[chatId]) {
          const { valor, cliente } = pendenteNetflix[chatId];
          const pack = PACOTES_NETFLIX[valor];
          const agora = new Date();
          const fim = new Date(agora.getTime() + pack.dias * 24 * 60 * 60 * 1000);
          let ativos = carregarAtivos();
          ativos.push({
            cliente,
            valor,
            pacote: pack.nome,
            inicio: agora.toISOString(),
            fim: fim.toISOString(),
            avisado: false
          });
          salvarAtivos(ativos);
          delete pendenteNetflix[chatId];
          await message.reply(`🎉🎊🍾 Parabens! Ativou ${pack.nome}\nCliente: ${cliente}\nFim: ${fim.toLocaleString('pt-PT')}`);
          return;
        }
      }

      if (texto.toLowerCase().trim() === 'nao' || texto.toLowerCase().trim() === 'não') {
        if (pendenteNetflix[chatId]) {
          delete pendenteNetflix[chatId];
          await message.reply('Cancelado. Consulta os preços atuais com !precos e indica o valor correto.');
          return;
        }
      }

      if (cmd === '!ativos') {
        let ativos = carregarAtivos();
        if (!ativos.length) {
          await message.reply('Nenhum pacote ativo.');
          return;
        }
        let txt = '📺 *ATIVOS*\n\n';
        ativos.forEach(a => {
          txt += `• ${a.cliente} - ${a.pacote} - Fim: ${new Date(a.fim).toLocaleString('pt-PT')}\n`;
        });
        await message.reply(txt);
        return;
      }

      if (typeof global.menuAtivo === 'undefined') global.menuAtivo = {};
      const menuAtivo = global.menuAtivo;
      const MENU_AJUDA = {
        '1': '!pendencias', '2': '!dividas', '3': '!top1', '4': '!sim1',
        '5': '!stock', '6': '!lucro', '7': '!ativos', '8': '!cntgr lista',
        '9': '!zerar', '10': '!zerar sim1', '11': '!zerar lucro', '12': '!zerar stock',
        '13': '!zerar saldo', '14': '!zerar dividas', '15': '!zerar transacoes', '16': '!precos'
      };

      if (/^!?\d+$/.test(texto.trim()) && (menuAtivo[chatId] || texto.trim().startsWith('!'))) {
        let n = texto.trim().replace('!', '');
        if (MENU_AJUDA[n]) {
          menuAtivo[chatId] = false;
          texto = MENU_AJUDA[n];
          cmd = MENU_AJUDA[n].split(/\s+/)[0].toLowerCase();
        } else {
          await message.reply('Número inválido. Escreve !ajuda para ver o menu de novo.');
          return;
        }
      }

      if (cmd === '!cntgr' || cmd.startsWith('!cntgr ')) {
        const partes = texto.trim().split(/\s+/);
        if (partes[1] && partes[1].toLowerCase() === 'lista') {
          let txt = '*⏳ CONTAGEM REGRESSIVA*\n\n';
          let tem = false;
          for (let num in contagens) {
            let c = contagens[num];
            let diff = c.fim - Date.now();
            let faltaTxt = diff < 3600000
              ? `faltam ${Math.max(0, Math.ceil(diff / 60000))} min`
              : `faltam ${Math.max(0, Math.ceil(diff / 86400000))} dias`;
            txt += `• ${num} - ${tipoNomeContagem(c.tipo)} - ${faltaTxt}\n`;
            tem = true;
          }
          if (!tem) txt += 'Nenhuma contagem ativa.';
          await message.reply(txt);
          return;
        }
        let dias = parseInt(partes[1], 10);
        let unidade = (partes[2] || 'D').toLowerCase();
        let ehMin = unidade.startsWith('min');
        let tipo, numero;
        if (/^[0-9]+$/.test(partes[3] || '')) {
          tipo = 'N';
          numero = (partes[3] || '').replace(/[^0-9]/g, '');
        } else {
          tipo = (partes[3] || '').toUpperCase();
          numero = (partes[4] || '').replace(/[^0-9]/g, '');
        }
        if (!dias || (tipo !== 'N' && tipo !== 'P') || !numero) {
          await message.reply('Usa assim:\n!CNTGR 18 D N 258842772135\n!CNTGR 39 D P 258842772135\n!CNTGR 1 min 234166230753310\n!CNTGR lista');
          return;
        }
        let fim = Date.now() + (ehMin ? dias * 60000 : dias * 86400000);
        let chatLid = numero + '@lid';
        contagens[numero] = { tipo, dias, fim };
        setTimeout(async () => {
          try {
            await client.sendMessage(
              chatLid,
              `🔔 AVISO DE RENOVAÇÃO\n\nOlá! 👋 A sua assinatura da ${tipoNomeContagem(tipo)} expirou 🍿🎬\n\nDeseja renovar por mais 30 dias?\n\nPor questões de organização, recomendamos garantir a sua renovação antecipadamente, para não perder o acesso aos seus filmes e séries que ainda não terminou. ❤️\n\n📌 Garanta a sua renovação hoje e continue assistindo sem interrupções! 🍿🔥`
            );
          } catch (e) {
            console.log('falha enviar CNTGR', e.message);
          }
          delete contagens[numero];
        }, Math.max(0, fim - Date.now()));
        await message.reply(`✅ Contagem criada!\n${numero} - ${tipoNomeContagem(tipo)}\nFaltam ${dias} ${ehMin ? 'min' : 'dias'}.`);
        return;
      }

      if (cmd === '!ajuda' || cmd === '!comandos' || cmd === '!menu') {
        menuAtivo[chatId] = true;
        await message.reply(`📋 *MENU - DIGITA SÓ O NÚMERO*\n\n1 - Pendências\n2 - Dívidas\n3 - Top1\n4 - SIM1\n5 - Stock\n6 - Lucro\n7 - Ativos Netflix/Prime\n8 - Contagem regressiva (lista)\n9 - Zerar pendências\n10 - Zerar SIM1\n11 - Zerar lucro\n12 - Zerar stock\n13 - Zerar saldo\n14 - Zerar dívidas\n15 - Zerar transações\n16 - Tabela atual\n\nOutros comandos com texto:\n!CNTGR 18 dias N 25884...\n!pagou 150 25884...\n!enviar para 841234567 28\n!mete saldo 1000`);
        return;
      }

      await message.reply('🔑 Comando não reconhecido. Escreve !ajuda para ver os comandos.');
      return;
    }

    if (fixos[chatId] && fixos[chatId].aguardandoRespostaFixo) {
      const msgLower = texto.toLowerCase().trim();
      if (msgLower === 'sim' || msgLower === 'yes' || msgLower === 's') {
        const numFixo = fixos[chatId].aguardandoRespostaFixo;
        fixos[chatId].numeroFixo = numFixo;
        fixos[chatId].aguardandoRespostaFixo = null;
        guardarJSON('fixos.json', fixos);
        await message.reply(`✅ Guardado! Teu NÚMERO FIXO a receber é: ${numFixo}\n\nDa próxima vez, já não precisas escrever o número. É só pagares e eu envio para ${numFixo}.`);
        return;
      }
      if (msgLower === 'não' || msgLower === 'nao' || msgLower === 'no' || msgLower === 'n') {
        fixos[chatId].aguardandoRespostaFixo = null;
        guardarJSON('fixos.json', fixos);
        await message.reply(`Ok, sem problema! Vou continuar a pedir o número em cada compra.`);
        return;
      }
    }

    if (aguardandoValorErrado[chatId]) {
      const msgLower = texto.toLowerCase().trim();
      if (msgLower === 'sim' || msgLower === 's' || msgLower === 'yes') {
        const p = aguardandoValorErrado[chatId];
        delete aguardandoValorErrado[chatId];
        await registarPedidoComTroco(p.message, p.valorEnviado, p.pacoteSugerido, p.referencia, p.saldoUsado || 0);
        return;
      }
      if (msgLower === 'não' || msgLower === 'nao' || msgLower === 'no' || msgLower === 'n') {
        const pNao = aguardandoValorErrado[chatId];
        const totalNao = (pNao.valorEnviado || 0) + (pNao.saldoUsado || 0);
        delete aguardandoValorErrado[chatId];
        delete usarSaldoPendente[chatId];
        delete usarSaldoAlvo[chatId];
        if (!pNao.verificado) {
          await message.reply(`⛔ Ainda não confirmei o teu pagamento no sistema. Não posso guardar saldo.`);
          return;
        }
        const novoSaldo = adicionarSaldo(chatId, totalNao);
        await message.reply(`Ok! Guardei ${totalNao}MT no teu saldo.\n\n💳 Teu saldo agora: ${novoSaldo}MT\n\nQuando quiseres usa: *usar saldo 28*`);
        return;
      }
      const refNova = encontrarReferencia(texto);
      const valNovo = extrairQualquerValorMT(texto);
      if ((refNova || pareceComprovativo(texto)) && valNovo !== null) {
        const pOld = aguardandoValorErrado[chatId];
        const totalAntigo = (pOld.valorEnviado || 0) + (pOld.saldoUsado || 0);
        const totalNovo = totalAntigo + valNovo;
        const pacNovo = pacoteMaisProximoAbaixo(totalNovo);
        if (!pacNovo) {
          await message.reply(`💰 Pagaste mais: ${valNovo}MT. Total: ${totalNovo}MT mas ainda não dá para pacote.`);
          return;
        }
        if (totalNovo === pacNovo) {
          delete aguardandoValorErrado[chatId];
          await registarPedidoComTroco(pOld.message, totalNovo, pacNovo, refNova || pOld.referencia, 0);
          return;
        }
        aguardandoValorErrado[chatId] = {
          message,
          valorEnviado: totalNovo,
          pacoteSugerido: pacNovo,
          referencia: refNova || pOld.referencia,
          saldoUsado: 0
        };
        await message.reply(`💰 Pagaste mais: ${valNovo}MT\n💰 Total agora: ${totalNovo}MT\n\nCom esse total dá para: ${descreverPacote(pacNovo)}\nTroco guardado: ${totalNovo - pacNovo}MT\n\nQueres receber esse? Responde SIM ou NÃO`);
        return;
      }
      const p = aguardandoValorErrado[chatId];
      await message.reply(`Ainda estás à espera de responder:\nQueres receber ${descreverPacote(p.pacoteSugerido)}? Responde SIM ou NÃO`);
      return;
    }

    const msgLowerCmd = texto.toLowerCase().trim();
    if (
      msgLowerCmd === 'depositei' ||
      msgLowerCmd === 'depositei já' ||
      msgLowerCmd === 'ja depositei' ||
      msgLowerCmd === 'já depositei' ||
      msgLowerCmd === 'depositei ja' ||
      msgLowerCmd === 'ja fiz deposito' ||
      msgLowerCmd === 'já fiz deposito'
    ) {
      await message.reply(`✅ Ok! Envia agora o comprovativo aqui (a mensagem do M-Pesa / eMola com a Ref).\n\nVou confirmar e guardar no teu saldo.`);
      return;
    }

    if (msgLowerCmd.startsWith('depositar')) {
      const saldoAtualDep = obterSaldo(chatId);
      const pode = podeDepositarQuanto(chatId);
      if (pode <= 0) {
        await message.reply(`⛔ *JÁ ATINGISTE O LIMITE!*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n📛 Limite máximo: 230MT\n\nNão podes depositar mais.\nGasta primeiro: escreve *usar saldo 28*`);
        return;
      }
      const valorDep = extrairQualquerValorMT(texto) || Number(texto.match(/\d+/)?.[0] || 0);
      if (!valorDep) {
        await message.reply(`💰 *DEPOSITAR DINHEIRO*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n📛 Limite máximo: 230MT\n✅ Ainda podes depositar: *${pode}MT*\nMínimo por depósito: *28MT*\n\nEscreve assim:\n*depositar ${pode}*\n*depositar 100*`);
        return;
      }
      if (valorDep < 28) {
        await message.reply(`⛔ *MÍNIMO É 28MT*\n\nNão aceito ${valorDep}MT, é muito pouco.\n\n💳 Tens: ${saldoAtualDep}MT\n✅ Ainda podes depositar: *${pode}MT*`);
        return;
      }
      if (saldoAtualDep + valorDep > LIMITE_SALDO_MAX) {
        await message.reply(`⛔ *ATINGISTE O LIMITE DE 230MT!*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n💰 Queres depositar: ${valorDep}MT\n📛 Total ficaria: ${saldoAtualDep + valorDep}MT - PASSA DO LIMITE!\n\n✅ Só podes depositar: *${pode}MT*\n\nEscreve: *depositar ${pode}*`);
        return;
      }
      depositosPendentes[chatId] = { valor: valorDep, data: new Date().toISOString() };
      await message.reply(`💰 *DEPOSITAR ${valorDep}MT*\n\n💳 Tens: ${saldoAtualDep}MT\n💳 Depois fica: ${saldoAtualDep + valorDep}MT / 230MT\n\nFaz depósito para:\nM-Pesa: 850264962\neMola: 874423005\nNome: Marques Sergio Cumaio\n\nDepois envia o comprovativo aqui.\nQuando confirmar, guardo ${valorDep}MT no teu saldo.`);
      return;
    }

    if (msgLowerCmd.startsWith('usar saldo') || msgLowerCmd === 'usar meu saldo' || msgLowerCmd === 'usar o saldo') {
      const s = obterSaldo(chatId);
      if (s <= 0) {
        await message.reply(`💳 Não tens saldo guardado.\n\nPrimeiro deposita: escreve depositar 100`);
        return;
      }
      const valorUsar = extrairQualquerValorMT(texto) || Number(texto.match(/\d+/)?.[0] || 0);
      if (valorUsar && obterPacote(valorUsar)) {
        if (s < valorUsar) {
          await message.reply(`💳 Tens saldo: ${s}MT\nFalta ${valorUsar - s}MT para pacote de ${valorUsar}MT.\nDeposita a diferença: depositar ${valorUsar - s}\nOu paga a diferença e envia comprovativo.`);
          usarSaldoPendente[chatId] = true;
          usarSaldoAlvo[chatId] = valorUsar;
          return;
        }
        usarSaldo(chatId, valorUsar);
        const mbUsar = resolverMBParaUSSD(valorUsar);
        pedidos[chatId] = {
          valor: valorUsar,
          categoria: obterPacote(valorUsar).categoria,
          mb: mbUsar !== null ? mbUsar : obterPacote(valorUsar).mb,
          referencia: 'SALDO-' + Date.now(),
          estado: 'aguardando_numeros',
          verificado: true,
          instrucoesEnviadas: 0,
          data: new Date().toISOString()
        };
        guardarJSON('pedidos.json', pedidos);
        const destinosS = extrairNumerosDestino(texto);
        if (destinosS.length > 0) {
          await message.reply(`✅ *A USAR SALDO!* Destino(s): ${destinosS.join(', ')} - a ativar...`);
          await finalizarPedido(chatId, destinosS);
          return;
        }
        await message.reply(`✅ *A USAR SALDO!*\n\n💰 Pacote: ${descreverPacote(valorUsar, pedidos[chatId].mb)}\n💳 Tirado do teu saldo: ${valorUsar}MT\n💳 Ficou no saldo: ${obterSaldo(chatId)}MT\n\n📲 Agora envia o número de destino.`);
        return;
      }
      usarSaldoPendente[chatId] = true;
      await message.reply(`💳 *TENS SALDO: ${s}MT* ✅\n\nEscreve assim para comprar direto, sem pagar de novo:\n*usar saldo 28*\n*usar saldo 56*\n\nOu deposita mais: *depositar 100*`);
      return;
    }

    if (
      msgLowerCmd === 'saldo' ||
      msgLowerCmd === 'consultar saldo' ||
      msgLowerCmd === 'consultar meu saldo' ||
      msgLowerCmd === 'ver saldo' ||
      msgLowerCmd === 'ver meu saldo' ||
      msgLowerCmd.includes('meu saldo') ||
      msgLowerCmd.includes('consultar saldo') ||
      msgLowerCmd.includes('quanto tenho') ||
      msgLowerCmd === 'meu deposito' ||
      msgLowerCmd === 'meu depósito' ||
      msgLowerCmd === 'depositos' ||
      msgLowerCmd === 'depósitos'
    ) {
      const s = obterSaldo(chatId);
      if (s > 0) {
        await message.reply(`💳 *TEU SALDO*\n\n💰 Tens guardado: *${s}MT* ✅ / 230MT\n\nQueres usar agora?\nEscreve: *usar saldo 28*\n\nQueres depositar mais?\nEscreve: *depositar 100*`);
      } else {
        await message.reply(`💳 *TEU SALDO*\n\nNão tens saldo guardado. 0MT\n\nQueres depositar?\nEscreve: *depositar 100*`);
      }
      return;
    }

    if (msgLowerCmd === 'ranking' || msgLowerCmd.includes('meu ranking')) {
      const r = ranking[chatId];
      if (!r) {
        await message.reply(`🏆 Ainda não tens compras.\nFaz a tua primeira compra e entras no ranking!`);
        return;
      }
      await message.reply(`🏆 *TEU RANKING:*\n🛒 Compras: ${r.compras}\n📦 Total: ${formatarMB(r.totalMB)}\n💰 Total gasto: ${r.totalMT}MT\n🏅 Posição: ${posicaoRanking(chatId)}º lugar!`);
      return;
    }

    if (/\bnetflix\b/i.test(texto)) {
      await encaminharParaDono(message, texto);
      return;
    }

    const pedidoPendente = pedidos[chatId];
    if (pedidoPendente && pedidoPendente.estado === 'aguardando_numeros' && pedidoPendente.numeroDestino) {
      const _novos = extrairNumeros(texto);
      if (_novos.length > 0 && _novos[0] !== pedidoPendente.numeroDestino) {
        pedidoPendente.numeroDestino = _novos[0];
        guardarJSON('pedidos.json', pedidos);
        await finalizarPedido(chatId, _novos);
        return;
      }
      await message.reply(`✅ Já tenho o teu número ${pedidoPendente.numeroDestino}. Estou a tratar da ativação, não precisas mandar de novo. ⏳`);
      return;
    }

    if (pedidoPendente && pedidoPendente.estado === 'aguardando_numeros') {
      if (fixos[chatId] && fixos[chatId].numeroFixo && !extrairNumeros(texto).length) {
        const numFixo = fixos[chatId].numeroFixo;
        await finalizarPedido(chatId, [numFixo]);
        return;
      }
      const numeros = extrairNumeros(texto);
      if (numeros.length > 0) {
        pedidoPendente.numeroDestino = numeros[0];
        guardarJSON('pedidos.json', pedidos);
        await finalizarPedido(chatId, numeros);
        return;
      }
      if (fixos[chatId] && fixos[chatId].numeroFixo) {
        await message.reply(`Queres enviar para o teu número fixo ${fixos[chatId].numeroFixo}?\nResponde SIM para enviar para ele, ou envia outro número.`);
        return;
      }
      await message.reply('📲 Envie agora os numeros de destino.\nEx: 841234567\nPode enviar varios numeros na mesma mensagem.');
      return;
    }

    const referencia = encontrarReferencia(texto);
    if (referencia && usadosRefs[referencia]) {
      await message.reply(`⛔ *COMPROVATIVO JÁ USADO!*\n\n🔐 Ref: ${referencia}\n\nEsse comprovativo já foi usado para entregar um pacote. Não podes usar 2 vezes.\n\nSe pagaste de novo, envia o comprovativo NOVO.`);
      return;
    }
    if (referencia) {
      usadosRefs[referencia] = { chatId, data: new Date().toISOString(), valor: extrairQualquerValorMT(texto) };
      try {
        fs.writeFileSync('usados_refs.json', JSON.stringify(usadosRefs, null, 2));
      } catch (e) {}
    }

    const valorTabela = extrairValor(texto);
    const qualquerValor = extrairQualquerValorMT(texto);

    if (referencia || pareceComprovativo(texto)) {
      if (depositosPendentes[chatId] && referencia) {
        const dep = depositosPendentes[chatId];
        const saldoAntes = obterSaldo(chatId);
        if (saldoAntes + dep.valor > LIMITE_SALDO_MAX) {
          const pode2 = Math.max(0, LIMITE_SALDO_MAX - saldoAntes);
          delete depositosPendentes[chatId];
          await message.reply(`⛔ *DEPÓSITO NÃO CONFIRMADO - PASSA DO LIMITE!*\n\n💳 Teu saldo: ${saldoAntes}MT\n💰 Tentaste depositar: ${dep.valor}MT\n📛 Limite máximo: 230MT\n\n✅ Só podes depositar: *${pode2}MT*\n\nNão pagues de novo esse valor. Deposita só ${pode2}MT.\nSe já pagaste, fala com o Admin, ele resolve.`);
          return;
        }
        const provaDep = verificarEConsumirNotificacao(referencia, dep.valor);
        if (provaDep) {
          delete depositosPendentes[chatId];
          limparTentativasFalsas(chatId);
          const novoSaldo = adicionarSaldo(chatId, dep.valor);
          await message.reply(`✅ *DEPÓSITO CONFIRMADO!*\n\n💰 Depositaste: ${dep.valor}MT\n💳 Teu saldo agora: ${novoSaldo}MT / 230MT\n\nPodes usar quando quiseres. Escreve: *usar saldo 28*\nOu consulta: *consultar saldo*`);
          return;
        }
        if (pendentesConfirmacao[chatId]) {
          clearTimeout(pendentesConfirmacao[chatId].timer);
          delete pendentesConfirmacao[chatId];
        }
        console.log(`[DEPÓSITO PENDENTE] À espera Termux: ${dep.valor}MT Ref: ${referencia}`);
        const timer = setTimeout(async () => {
          const p = pendentesConfirmacao[chatId];
          if (!p) return;
          delete pendentesConfirmacao[chatId];
          try {
            await client.sendMessage(chatId, '⚠️ Não recebemos a confirmação do teu depósito dentro de 5 minutos. O depósito não foi aprovado. Se o dinheiro já saiu da tua carteira, contacta o suporte com os dados da transação.');
          } catch (e) {}
        }, ESPERA_CONFIRMACAO_MS);
        pendentesConfirmacao[chatId] = { message, valor: dep.valor, referencia, timer, comDeposito: true };
        await message.reply(`⏳ Estou à espera da confirmação do teu depósito de ${dep.valor}MT...\nNão pagues de novo, já vou confirmar.`);
        return;
      }

      if (usarSaldoPendente[chatId] && qualquerValor !== null) {
        const saldoAtual = obterSaldo(chatId);
        const total = saldoAtual + qualquerValor;
        const pacoteSugerido = pacoteMaisProximoAbaixo(total);
        if (pacoteSugerido) {
          if (total === pacoteSugerido) {
            await registarPedidoComTroco(message, qualquerValor, pacoteSugerido, referencia, saldoAtual);
            return;
          } else {
            aguardandoValorErrado[chatId] = {
              message,
              valorEnviado: qualquerValor,
              pacoteSugerido,
              referencia,
              saldoUsado: saldoAtual
            };
            await message.reply(`💰 Pagaste: ${qualquerValor}MT\n💳 Saldo: ${saldoAtual}MT\n💰 Total: ${total}MT\n\nCom esse total dá para: ${descreverPacote(pacoteSugerido)}\nTroco guardado: ${total - pacoteSugerido}MT\n\nQueres receber esse? Responde SIM ou NÃO`);
            return;
          }
        }
      }

      if (valorTabela === null && qualquerValor !== null && referencia) {
        const pacoteSugerido = pacoteMaisProximoAbaixo(qualquerValor);
        if (pacoteSugerido) {
          if (qualquerValor === pacoteSugerido) {
            await registarPedido(message, qualquerValor, referencia);
            return;
          }
          aguardandoValorErrado[chatId] = {
            message,
            valorEnviado: qualquerValor,
            pacoteSugerido,
            referencia,
            saldoUsado: 0
          };
          await message.reply(`💰 Pagaste: ${qualquerValor}MT\n\nO mais próximo é: ${descreverPacote(pacoteSugerido)}\n\nQueres receber esse? Responde SIM ou NÃO`);
          return;
        }
        await message.reply(`💰 Pagaste: ${qualquerValor}MT mas o valor mínimo é 3 MT.\nDigita MEGAS para ver os pacotes.`);
        return;
      }

      if (valorTabela !== null) {
        await registarPedido(message, valorTabela, referencia);
        return;
      }
      if (referencia) {
        await message.reply('⚠️ Não consegui identificar o valor. Envia o comprovativo completo com valor e referência.');
        return;
      }
    }

    const txtLimpo = texto.toLowerCase().trim().replace(/\s+/g, '');
    const mapaDireto = {};
    for (const [precoStr, info] of Object.entries(PACOTES_DIARIOS_BASE)) {
      mapaDireto[precoStr] = Number(precoStr);
      mapaDireto[info.gb + 'gb'] = Number(precoStr);
      mapaDireto[info.gb + 'g'] = Number(precoStr);
      mapaDireto[info.mb + 'mb'] = Number(precoStr);
    }
    for (const produto of PRODUTOS_PRECO) {
      const precoAtual = precoProduto(produto);
      mapaDireto[String(precoAtual)] = precoAtual;
      if (produto.mb) {
        mapaDireto[String(produto.mb)] = precoAtual;
        mapaDireto[produto.mb + 'mb'] = precoAtual;
      }
    }
    let chaveDireta = mapaDireto[txtLimpo];
    if (!chaveDireta) {
      const mQuero = txtLimpo.match(/^(quero|preciso|querocomprar|meda)(.+)$/);
      if (mQuero) chaveDireta = mapaDireto[mQuero[2]];
    }
    if (chaveDireta && !referencia && !pedidoPendente) {
      await message.reply(`✅ *Escolheste: ${descreverPacote(chaveDireta)}*\n\n🛒 *Para comprar, é só 2 passos:*\n\n1️⃣ PAGA:\nM-Pesa: *850264962*\neMola: *874423005*\nNome: Marques Sergio Cumaio\n\n2️⃣ MANDA COMPROVATIVO aqui + o número que vai receber.`);
      return;
    }

    const resp = respostaConversa(texto);
    if (resp) {
      await message.reply(resp);
      return;
    }
    if (extrairNumeros(texto).length > 0 && !pedidoPendente && !/quantos|quanto|posso ter|megas|\bmb\b|com \d+\s*mt/i.test(texto)) {
      await message.reply('📲 Recebi o número, mas não tens pedido pendente.\n\nPrimeiro faz pagamento e envia o comprovativo, depois envia o número.\n\nDigita MEGAS para ver pacotes.');
      return;
    }

    const respIA = await responderComIA(texto);
    if (respIA) {
      await message.reply(respIA);
      return;
    }
    await encaminharParaDono(message, texto);
    return;
  } catch (erro) {
    console.error('Erro ao processar mensagem:', erro);
  }
}

client.on('message', processarMensagem);

client.initialize();

async function verificarExpirados() {
  try {
    let ativos = carregarAtivos();
    let mudou = false;
    const agora = new Date();
    for (let a of ativos) {
      if (!a.avisado && agora >= new Date(a.fim)) {
        const numero = a.cliente.includes('@') ? a.cliente : a.cliente + '@c.us';
        try {
          await client.sendMessage(
            numero,
            `Olá 👋😊\n\nEsperamos que tenhas aproveitado ao máximo o teu pacote! 🍿🎬\n\nInfelizmente, o seu pacote *${a.pacote}* terminou hoje.\n\n📅 Terminou em: ${new Date(a.fim).toLocaleString('pt-PT')}\n\nObrigado por confiares em nós ❤️`
          );
          a.avisado = true;
          mudou = true;
        } catch (e) {
          console.log('Erro avisar', a.cliente, e.message);
        }
      }
    }
    if (mudou) salvarAtivos(ativos);
  } catch (e) {
    console.log(e.message);
  }
}
setInterval(verificarExpirados, 60 * 60 * 1000);

async function enviarViaADB(numero, megas, valorPacote, chatId, refOrdem) {
  return enfileirarUSSD(numero, megas, valorPacote, chatId || 'sem-chat', refOrdem || null);
}

// ===== SERVIÇO AUXILIAR TERMUX + DIAGNÓSTICO DO PROPRIETÁRIO =====
const CONFIG_FILE = path.join(process.env.DATA_DIR || __dirname, 'painel_config.json');
const AUX_HISTORY_FILE = path.join(process.env.DATA_DIR || __dirname, 'operacoes_aux.json');
let painelConfig = { numeroDono: '258874423005', notificarCaminho: false, notificarDestino: false, notificarReferencia: false, notificarResultado: false };
let historicoAux = [];
let lastAuxSeen = null;
try { painelConfig = { ...painelConfig, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch (_) {}
try { historicoAux = JSON.parse(fs.readFileSync(AUX_HISTORY_FILE, 'utf8')); if (!Array.isArray(historicoAux)) historicoAux = []; } catch (_) {}
function guardarConfigPainel() { fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true }); fs.writeFileSync(CONFIG_FILE, JSON.stringify(painelConfig, null, 2)); }
function guardarHistoricoAux() { fs.mkdirSync(path.dirname(AUX_HISTORY_FILE), { recursive: true }); fs.writeFileSync(AUX_HISTORY_FILE, JSON.stringify(historicoAux.slice(-500), null, 2)); }
function adicionarHistoricoAux(item) { historicoAux.push({ data: new Date().toISOString(), ...item }); if (historicoAux.length > 500) historicoAux = historicoAux.slice(-500); guardarHistoricoAux(); }
async function notificarDonoDiagnostico() {
  return;
}
const auxJobs = new Map();
const auxQueue = [];
function tokenAuxValido(req) {
  const esperado = String(process.env.AUX_API_TOKEN || '');
  const recebido = String(req.headers['x-aux-token'] || req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!esperado || !recebido) return false;
  const a = Buffer.from(esperado), b = Buffer.from(recebido);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function exigirTokenAux(req, res, next) {
  if (!tokenAuxValido(req)) return res.status(401).json({ ok: false, erro: 'Token auxiliar inválido ou AUX_API_TOKEN não configurado.' });
  lastAuxSeen = new Date().toISOString();
  next();
}
function guardarNotificacaoTermux(dados) {
  const textoMsg = String(dados.mensagem || dados.texto || dados.body || dados.message || '');
  const remetenteBruto = String(dados.remetente || dados.sender || dados.origem || 'SMS_APP').trim();
  const operadoraPayload = String(dados.operadora || '').trim().toLowerCase();
  const carteira = operadoraPayload === 'emola'
    ? 'EMOLA'
    : (identificarCarteira(remetenteBruto, textoMsg) || 'SMS');

  const refDoTexto = textoMsg ? encontrarReferencia(textoMsg) : null;
  const refCandidata = normalizarReferencia(dados.referencia || refDoTexto || '');
  const refCurta = carteira === 'EMOLA'
    ? normalizarReferencia(dados.ref_curta || extrairRefCurtaEmola(refCandidata || refDoTexto, textoMsg))
    : null;
  const refCompletaValida = (refCandidata && /^PP\d{6}\.\d{4}\.[A-Z0-9]{3,12}$/.test(refCandidata))
    ? refCandidata
    : ((refCurta && /^PP\d{6}\.\d{4}$/.test(refCandidata))
        ? `${refCandidata}.${refCurta}`
        : (refDoTexto || refCandidata || null));
  const horaEmola = carteira === 'EMOLA'
    ? extrairHoraCompletaEmola(dados.hora || textoMsg, dados.data)
    : null;

  const referencia = normalizarReferencia(refCompletaValida || refCurta || null);
  const valorBruto =
    dados.valor !== undefined && dados.valor !== null && dados.valor !== ''
      ? Number(dados.valor)
      : (textoMsg ? extrairValorTransferidoSMS(textoMsg) ?? extrairQualquerValorMT(textoMsg) : null);
  const valor = Number(valorBruto);
  const fonte = remetenteBruto.replace(/[^+0-9A-Za-z._-]/g, '').slice(0, 80) || carteira;

  if (carteira === 'EMOLA') {
    if (!Number.isFinite(valor) || valor <= 0) {
      throw new Error('Valor inválido para eMola.');
    }
  } else if (!referencia || !Number.isFinite(valor) || valor <= 0) {
    throw new Error('Referência ou valor inválido para ' + CARTEIRAS_AUTORIZADAS[carteira].nome + '.');
  }

  const refLimpaFinal = normalizarReferencia(
    refCompletaValida || refDoTexto || dados.referencia || refCurta || (`EMOLA_${horaEmola || Date.now()}`)
  );
  const refChave = refLimpaFinal;
  if (referencia && usados[referencia] && usados[referencia].estado === 'concluido') {
    throw new Error('Esta referência já foi utilizada.');
  }
  if (
    Object.values(recebidos).some(
      r => r && r.fonte === 'TERMUX_SMS' &&
        (r.carteira || identificarCarteira(r.remetente, r.texto)) === carteira &&
        Number(r.valor) === Math.round(valor * 100) / 100 &&
        (
          (referencia && normalizarReferencia(r.referencia) === referencia) ||
          (carteira === 'EMOLA' && horaEmola && r.hora === horaEmola && (!refCurta || r.refCurta === refCurta))
        )
    )
  ) {
    return { duplicada: true, carteira };
  }

  const chave = 'TERMUX_' + carteira + '_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  recebidos[chave] = {
    referencia: refChave,
    refCurta: refCurta || null,
    hora: horaEmola || null,
    valor: Math.round(valor * 100) / 100,
    carteira,
    fonte: 'TERMUX_SMS',
    remetente: fonte,
    usado: false,
    data: new Date().toISOString(),
    dataMsg: dados.data || null,
    texto: textoMsg ? textoMsg.slice(0, 300) : `[notificação ${CARTEIRAS_AUTORIZADAS[carteira].nome} filtrada no Termux]`
  };
  guardarJSON('recebidos.json', recebidos);
  console.log(`[TERMUX SMS] [${carteira}] Notificação recebida: ref=${refChave} | curto=${refCurta || '-'} | hora=${horaEmola || '-'} | ${valor}MT | origem ${fonte}`);
  adicionarHistoricoAux({ tipo: 'pagamento_detectado', carteira, referencia: refChave, refCurta, hora: horaEmola, valor, remetente: fonte, estado: 'recebido' });
  verificarPendentesConfirmacao().catch(e => console.error('[TERMUX] Erro ao verificar pedidos pendentes:', e.message));
  return { duplicada: false, carteira };
}
function criarJobAux(numero, megas, valorPacote, chatId, refOrdem, caminho) {
  return new Promise((resolve, reject) => {
    const id = 'ussd_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const mbFinal = resolverMBParaUSSD(valorPacote, megas) || Number(megas) || 0;
    const caminhoFinal = caminho || getUSSDCaminho(valorPacote, numero, mbFinal);
    const job = {
      id,
      destino: String(numero),
      megas: mbFinal,
      valor: Number(valorPacote),
      cliente: String(chatId || ''),
      referencia: String(refOrdem || id),
      caminho: caminhoFinal,
      estado: 'na_fila',
      criadoEm: new Date().toISOString(),
      resolve,
      reject,
      timer: null
    };
    job.timer = setTimeout(() => {
      if (!auxJobs.has(id)) return;
      auxJobs.delete(id);
      adicionarHistoricoAux({ tipo: 'ussd', jobId: id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: 'expirado_limpeza', detalhe: 'Limpeza automática após 5 min.' });
    }, 300000);
    auxJobs.set(id, job);
    auxQueue.push(job);
    adicionarHistoricoAux({ tipo: 'ussd', jobId: id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: 'na_fila' });
    resolve({
      ok: true,
      queued: true,
      jobId: id,
      destinoScanner: 'TERMUX-USSD',
      caminho: job.caminho,
      destino: job.destino,
      ref: job.referencia
    });
  });
}

// ===== SERVIDOR HTTP + ROTAS DO PAINEL (SESSÃO GRAVADA + TABELA SÓ GB + VALIDADE MB) =====
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '1mb' }));

const SESSAO_COOKIE_NAME = 'playnet_painel_sessao';
const sessoesPainel = new Map();
const DURACAO_SESSAO_MS = 1000 * 60 * 60 * 24 * 30; // 30 dias

function lerCookies(req) {
  const header = String(req.headers.cookie || '');
  const out = {};
  for (const parte of header.split(';')) {
    const idx = parte.indexOf('=');
    if (idx > 0) {
      const k = parte.slice(0, idx).trim();
      const v = parte.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
  }
  return out;
}

function criarSessaoPainel(res) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessoesPainel.set(sid, { criadoEm: Date.now(), expiraEm: Date.now() + DURACAO_SESSAO_MS });
  const isHttps = String(reqProtocolHint() || '').includes('https');
  const attrs = [
    `${SESSAO_COOKIE_NAME}=${encodeURIComponent(sid)}`,
    'Path=/',
    `Max-Age=${Math.floor(DURACAO_SESSAO_MS / 1000)}`,
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isHttps) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
  return sid;
}

function reqProtocolHint() {
  return process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || 'https';
}

function sessaoPainelValida(req) {
  const cookies = lerCookies(req);
  const sid = cookies[SESSAO_COOKIE_NAME];
  if (!sid) return false;
  const s = sessoesPainel.get(sid);
  if (!s) return false;
  if (Date.now() > s.expiraEm) {
    sessoesPainel.delete(sid);
    return false;
  }
  s.expiraEm = Date.now() + DURACAO_SESSAO_MS;
  return true;
}

function validarAcessoPainel(req, res, next) {
  if (sessaoPainelValida(req)) {
    return next();
  }
  const esperado = String(process.env.PANEL_ADMIN_TOKEN || '');
  const recebido = String(req.headers['x-admin-key'] || '');
  if (!esperado) {
    return res.status(503).json({ resposta: 'Configura PANEL_ADMIN_TOKEN nas variáveis de ambiente do servidor.' });
  }
  const a = Buffer.from(esperado);
  const b = Buffer.from(recebido);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ resposta: 'Acesso administrativo negado. Palavra-passe/PIN incorreto.' });
  }
  criarSessaoPainel(res);
  next();
}

function htmlPainelControlo() {
  const tabelaSoGB = Object.entries(PACOTES_DIARIOS_BASE).map(([preco, info]) => {
    const p = Number(preco);
    const custo = Math.round(((info.mb / MB_POR_GB) * CUSTO_GB_BASE) * 100) / 100;
    const lucro = Math.round((p - custo) * 100) / 100;
    return { preco: p, gb: info.gb, mb: info.mb, nome: info.nome, custo, lucro };
  });

  return `<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>PLAYNET MZ — Painel de Controlo</title>
<style>
  :root {
    --bg: #12090b;
    --card: #1d0e12;
    --card-2: #271218;
    --border: #4a1923;
    --red: #d91e36;
    --red-bright: #ff2a46;
    --red-soft: rgba(217, 30, 54, 0.16);
    --text: #fff5f6;
    --muted: #c9a3aa;
    --ok: #2ecc71;
    --warn: #f39c12;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    background: radial-gradient(circle at top, #2b0d14 0%, var(--bg) 65%);
    color: var(--text);
    min-height: 100vh;
    padding: 18px;
  }
  .wrap { max-width: 1060px; margin: 0 auto; }
  header {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 12px; padding: 16px 20px; border-radius: 14px;
    background: linear-gradient(135deg, #3a0d18 0%, var(--card) 100%);
    border: 1px solid var(--border); margin-bottom: 18px;
  }
  .brand h1 { margin: 0; font-size: 20px; letter-spacing: 0.5px; color: #fff; }
  .brand p { margin: 4px 0 0; font-size: 12px; color: var(--muted); }
  .pill {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 7px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
    background: var(--red-soft); border: 1px solid var(--border); color: #ffd4da;
  }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-bottom: 18px; }
  .card {
    background: var(--card); border: 1px solid var(--border);
    border-radius: 14px; padding: 18px;
  }
  .card h2 { margin: 0 0 12px; font-size: 15px; color: #ff8c9b; display: flex; align-items: center; justify-content: space-between; }
  label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 5px; }
  input, select, textarea {
    width: 100%; padding: 10px 12px; border-radius: 9px;
    border: 1px solid var(--border); background: var(--card-2); color: var(--text);
    font-size: 14px; margin-bottom: 10px;
  }
  button {
    cursor: pointer; border: none; border-radius: 9px; padding: 10px 14px;
    font-weight: 600; font-size: 13px; background: var(--red); color: #fff;
    transition: background 0.15s ease;
  }
  button:hover { background: var(--red-bright); }
  button.sec { background: #3b1720; border: 1px solid var(--border); }
  button.sec:hover { background: #4f1e2a; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .stats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; }
  .stat {
    background: var(--card-2); border: 1px solid var(--border);
    border-radius: 10px; padding: 10px 12px;
  }
  .stat .k { font-size: 11px; color: var(--muted); }
  .stat .v { font-size: 16px; font-weight: 700; margin-top: 3px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 9px 10px; border-bottom: 1px solid var(--border); text-align: left; }
  th { color: #ff9aa7; font-size: 12px; background: var(--card-2); }
  .logs {
    background: #0b0507; border: 1px solid var(--border); border-radius: 10px;
    padding: 12px; height: 210px; overflow-y: auto; font-family: monospace;
    font-size: 12px; white-space: pre-wrap; color: #f6d5da;
  }
  .msg { font-size: 12px; margin-top: 8px; color: #ffb3be; min-height: 18px; }
  .hidden { display: none; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">
      <h1>PLAYNET MZ — PAINEL DE CONTROLO</h1>
      <p>Sessão gravada automaticamente • Custo base: 25 MT / 1024 MB • Venda: 28 MT / GB</p>
    </div>
    <div class="row">
      <span class="pill"><span class="dot" id="dotEstado"></span><span id="txtEstado">A verificar...</span></span>
      <button class="sec" id="btnSair" onclick="sairSessao()">Terminar sessão</button>
    </div>
  </header>

  <div class="card" id="boxLogin">
    <h2>Entrar no Painel (PIN / Token Admin)</h2>
    <p style="font-size:13px;color:var(--muted);margin-top:0;">Ao entrar com sucesso, a tua sessão fica gravada neste navegador sem precisar de pedir PIN toda hora.</p>
    <label for="pinInput">PIN / Token de Administrador</label>
    <input type="password" id="pinInput" placeholder="Introduz o PIN de acesso..." onkeydown="if(event.key==='Enter') fazerLogin()">
    <div class="row">
      <button onclick="fazerLogin()">Entrar e Gravar Sessão</button>
    </div>
    <div class="msg" id="loginMsg"></div>
  </div>

  <div id="painelApp" class="hidden">
    <div class="grid">
      <div class="card">
        <h2>Estado & Stock</h2>
        <div class="stats">
          <div class="stat"><div class="k">Megas Stock</div><div class="v" id="stMegas">-</div></div>
          <div class="stat"><div class="k">Saldo Stock</div><div class="v" id="stSaldo">-</div></div>
          <div class="stat"><div class="k">Lucro Total</div><div class="v" id="stLucro">-</div></div>
          <div class="stat"><div class="k">SIM1 Hoje</div><div class="v" id="stSim1">-</div></div>
        </div>
        <div class="row" style="margin-top:12px;">
          <button onclick="acaoBot('/api/retomar')">Retomar Bot</button>
          <button class="sec" onclick="acaoBot('/api/parar')">Pausar Bot</button>
          <button class="sec" onclick="reativarWhatsApp()">Novo QR / Reativar WA</button>
        </div>
        <div id="qrBox" style="margin-top:12px;"></div>
        <div class="msg" id="acaoMsg"></div>
      </div>

      <div class="card">
        <h2>Validade de MB por 1 MT</h2>
        <p style="font-size:12px;color:var(--muted);margin:0 0 10px;">Define quantos MB vale cada 1 MT nas faixas antes de 28 MT:</p>
        <label for="valAte10">Valores inferiores a 10 MT (MB por 1 MT)</label>
        <input type="number" step="0.01" id="valAte10" value="${validadeConfig.ate10}">
        <label for="val10a20">Valores de 10 a 20 MT (MB por 1 MT)</label>
        <input type="number" step="0.01" id="val10a20" value="${validadeConfig.de10a20}">
        <label for="val20a28">Valores de 20 a 28 MT (MB por 1 MT)</label>
        <input type="number" step="0.01" id="val20a28" value="${validadeConfig.de20a28}">
        <button onclick="guardarValidade()">Guardar Validade de MB</button>
        <div class="msg" id="validadeMsg"></div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <h2>Tabela de Pacotes Diários — Só GB (Custo 25 MT / 1024 MB)</h2>
      <table>
        <thead>
          <tr>
            <th>Pacote (Só GB)</th>
            <th>MB (1024 / GB)</th>
            <th>Preço Venda</th>
            <th>Custo (25 MT/GB)</th>
            <th>Lucro Estimado</th>
          </tr>
        </thead>
        <tbody>
          ${tabelaSoGB.map(item => `
            <tr>
              <td><strong>${item.nome}</strong></td>
              <td>${item.mb} MB</td>
              <td>${item.preco} MT</td>
              <td>${item.custo.toFixed(2)} MT</td>
              <td style="color:#69f0ae;font-weight:700;">+${item.lucro.toFixed(2)} MT</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <div class="card">
      <h2>Logs em Tempo Real</h2>
      <div class="logs" id="logsBox"></div>
    </div>
  </div>
</div>

<script>
let chaveAtual = '';

function headersAuth() {
  const h = { 'Content-Type': 'application/json' };
  if (chaveAtual) h['x-admin-key'] = chaveAtual;
  return h;
}

async function fazerLogin() {
  const pin = document.getElementById('pinInput').value.trim();
  const msg = document.getElementById('loginMsg');
  if (!pin) { msg.textContent = 'Escreve o PIN.'; return; }
  chaveAtual = pin;
  const r = await fetch('/status', { headers: headersAuth() });
  if (r.ok) {
    document.getElementById('pinInput').value = '';
    msg.textContent = '';
    mostrarPainel();
    atualizarTudo();
  } else {
    const j = await r.json().catch(() => ({}));
    chaveAtual = '';
    msg.textContent = j.resposta || 'PIN inválido.';
  }
}

async function sairSessao() {
  await fetch('/api/painel/logout', { method: 'POST', headers: headersAuth() }).catch(() => {});
  chaveAtual = '';
  document.getElementById('painelApp').classList.add('hidden');
  document.getElementById('boxLogin').classList.remove('hidden');
}

function mostrarPainel() {
  document.getElementById('boxLogin').classList.add('hidden');
  document.getElementById('painelApp').classList.remove('hidden');
}

async function atualizarTudo() {
  if (document.getElementById('painelApp').classList.contains('hidden')) return;
  const r = await fetch('/status', { headers: headersAuth() });
  if (!r.ok) return;
  const d = await r.json();
  document.getElementById('txtEstado').textContent = d.estado + (d.pausado ? ' (Pausado)' : '');
  document.getElementById('stMegas').textContent = ((d.megasMB || 0) / 1024).toFixed(2) + ' GB';
  document.getElementById('stSaldo').textContent = (d.saldoMT || 0) + ' MT';
  document.getElementById('stLucro').textContent = Number(d.lucroTotal || 0).toFixed(2) + ' MT';
  document.getElementById('stSim1').textContent = (d.sim1Usadas || 0) + '/' + (d.sim1Limite || 10);

  const rl = await fetch('/logs', { headers: headersAuth() });
  if (rl.ok) {
    const jl = await rl.json();
    const box = document.getElementById('logsBox');
    box.textContent = (jl.logs || []).join('\n');
    box.scrollTop = box.scrollHeight;
  }

  const rq = await fetch('/qr', { headers: headersAuth() });
  if (rq.ok) {
    const jq = await rq.json();
    const qb = document.getElementById('qrBox');
    qb.innerHTML = jq.qrDataUrl ? '<img src="' + jq.qrDataUrl + '" style="width:190px;border-radius:10px;background:#fff;padding:6px;">' : '';
  }
}

async function acaoBot(rota) {
  const r = await fetch(rota, { method: 'POST', headers: headersAuth() });
  const j = await r.json().catch(() => ({}));
  document.getElementById('acaoMsg').textContent = j.mensagem || (j.ok ? 'Feito!' : 'Erro');
  atualizarTudo();
}

async function reativarWhatsApp() {
  const r = await fetch('/api/whatsapp/reativar', {
    method: 'POST',
    headers: headersAuth(),
    body: JSON.stringify({ limparSessao: true })
  });
  const j = await r.json().catch(() => ({}));
  document.getElementById('acaoMsg').textContent = j.mensagem || 'A reiniciar WhatsApp...';
  setTimeout(atualizarTudo, 2000);
}

async function guardarValidade() {
  const payload = {
    ate10: Number(document.getElementById('valAte10').value),
    de10a20: Number(document.getElementById('val10a20').value),
    de20a28: Number(document.getElementById('val20a28').value)
  };
  const r = await fetch('/api/validade-mb', {
    method: 'PUT',
    headers: headersAuth(),
    body: JSON.stringify(payload)
  });
  const j = await r.json().catch(() => ({}));
  document.getElementById('validadeMsg').textContent = j.resposta || (j.ok ? 'Validade guardada!' : 'Erro ao guardar.');
  atualizarTudo();
}

(async () => {
  const r = await fetch('/status');
  if (r.ok) {
    mostrarPainel();
    atualizarTudo();
  }
  setInterval(atualizarTudo, 4000);
})();
</script>
</body>
</html>`;
}

app.get('/', (req, res) => {
  const painelPath = path.join(__dirname, 'painel.html');
  if (fs.existsSync(painelPath)) {
    return res.sendFile(painelPath);
  }
  return res.status(200).send(htmlPainelControlo());
});

app.get('/painel', (req, res) => {
  return res.status(200).send(htmlPainelControlo());
});

app.post('/api/painel/logout', (req, res) => {
  const cookies = lerCookies(req);
  const sid = cookies[SESSAO_COOKIE_NAME];
  if (sid) sessoesPainel.delete(sid);
  res.setHeader('Set-Cookie', `${SESSAO_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  return res.json({ ok: true, mensagem: 'Sessão encerrada.' });
});

app.get('/api/validade-mb', validarAcessoPainel, (req, res) => {
  return res.json({ ok: true, validade: validadeConfig });
});

app.put('/api/validade-mb', validarAcessoPainel, (req, res) => {
  const b = req.body || {};
  const ate10 = Number(b.ate10);
  const de10a20 = Number(b.de10a20);
  const de20a28 = Number(b.de20a28);
  if (!Number.isFinite(ate10) || ate10 <= 0 || ate10 > 1000 ||
      !Number.isFinite(de10a20) || de10a20 <= 0 || de10a20 > 1000 ||
      !Number.isFinite(de20a28) || de20a28 <= 0 || de20a28 > 1000) {
    return res.status(400).json({ resposta: 'Indica valores positivos válidos de MB por 1 MT para cada faixa.' });
  }
  validadeConfig = {
    ate10: Math.round(ate10 * 100) / 100,
    de10a20: Math.round(de10a20 * 100) / 100,
    de20a28: Math.round(de20a28 * 100) / 100
  };
  guardarValidadeConfig();
  return res.json({
    ok: true,
    resposta: `Validade de MB guardada: <10 MT = ${validadeConfig.ate10} MB/MT | 10-20 MT = ${validadeConfig.de10a20} MB/MT | 20-28 MT = ${validadeConfig.de20a28} MB/MT.`,
    validade: validadeConfig
  });
});

app.get('/status', validarAcessoPainel, (req, res) => {
  res.json({
    estado: estadoBot,
    pausado: botPausado,
    destinoScanner: obterDestinoAuxiliarScanner(),
    remetentesAutorizados: obterRemetentesPermitidos(),
    megasMB: stockMegas.megasMB || 0,
    saldoMT: stockSaldo.saldoMT || 0,
    lucroTotal: lucroData.lucroTotal || 0,
    custoGBBase: CUSTO_GB_BASE,
    precoGBVenda: PRECO_GB_VENDA,
    validadeMB: validadeConfig,
    tabelaSoGB: Object.entries(PACOTES_DIARIOS_BASE).map(([preco, info]) => ({
      preco: Number(preco),
      gb: info.gb,
      mb: info.mb,
      nome: info.nome
    })),
    transacoesCartao: cartaoData.total || 0,
    sim1Usadas: contarSIM1(),
    sim1Limite: LIMITE_SIM1,
    termuxFila: auxQueue.length,
    termuxAtivos: auxJobs.size,
    termuxUltimoContacto: lastAuxSeen,
    numeroDono: painelConfig.numeroDono
  });
});

app.get('/qr', validarAcessoPainel, async (req, res) => {
  if (!ultimoQR) {
    return res.json({
      qr: null,
      mensagem: estadoBot === 'Online'
        ? 'WhatsApp já está ligado e autenticado.'
        : 'Ainda sem QR Code gerado.'
    });
  }
  try {
    const qrDataUrl = await qrcode.toDataURL(ultimoQR);
    return res.json({ qrDataUrl, qr: ultimoQR });
  } catch (e) {
    return res.json({ qr: ultimoQR });
  }
});

app.get('/logs', validarAcessoPainel, (req, res) => {
  res.json({ logs: logsBuffer });
});

app.get('/api/precos', validarAcessoPainel, (req, res) => {
  res.json({ produtos: listarProdutosComPrecos() });
});

app.put('/api/precos', validarAcessoPainel, (req, res) => {
  const id = String((req.body && req.body.id) || '').trim();
  const produto = PRODUTOS_PRECO.find(p => p.id === id);
  if (!produto) return res.status(400).json({ resposta: 'Produto não reconhecido.' });

  const temPreco = Object.prototype.hasOwnProperty.call(req.body || {}, 'preco');
  const temCusto = Object.prototype.hasOwnProperty.call(req.body || {}, 'custo');
  const preco = temPreco ? Number(req.body.preco) : precoProduto(produto);
  const custo = temCusto && req.body.custo !== '' && req.body.custo !== null ? Number(req.body.custo) : null;
  if (temPreco && (!Number.isInteger(preco) || preco < 1 || preco > 100000)) {
    return res.status(400).json({ resposta: 'O preço deve ser um número inteiro entre 1 e 100000 MT.' });
  }
  if (temCusto && custo !== null && (!Number.isFinite(custo) || custo < 0 || custo > 100000)) {
    return res.status(400).json({ resposta: 'O custo deve ser um número entre 0 e 100000 MT.' });
  }
  if (temPreco) {
    const conflito = PRODUTOS_PRECO.find(p => p.id !== id && precoProduto(p) === preco);
    if (conflito) return res.status(409).json({ resposta: `Esse preço já está atribuído a: ${conflito.nome}. Escolhe outro valor para evitar confusão nas compras.` });
  }

  const anteriorPreco = precosGuardados[id];
  const chaveCusto = `custo_${id}`;
  const anteriorCusto = precosGuardados[chaveCusto];
  if (temPreco) precosGuardados[id] = preco;
  if (temCusto) {
    if (custo === null) delete precosGuardados[chaveCusto];
    else precosGuardados[chaveCusto] = Math.round(custo * 100) / 100;
  }
  try {
    fs.mkdirSync(path.dirname(PRECOS_FILE), { recursive: true });
    const temporario = PRECOS_FILE + '.tmp';
    fs.writeFileSync(temporario, JSON.stringify(precosGuardados, null, 2), 'utf8');
    fs.renameSync(temporario, PRECOS_FILE);
    reconstruirTabelasPrecos();
    reconstruirIndicesFinanceiros();
    const custoAtual = custoProduto(produto);
    const lucroAtual = custoAtual === null ? null : Math.round((precoProduto(produto) - custoAtual) * 100) / 100;
    console.log(`[PAINEL] Produto atualizado: ${produto.nome} | Venda: ${precoProduto(produto)}MT | Custo: ${custoAtual === null ? 'não definido' : custoAtual + 'MT'}`);
    return res.json({ ok: true, resposta: `Dados atualizados: ${produto.nome}. ${lucroAtual === null ? 'Define o custo para calcular o lucro.' : `Lucro por venda: ${lucroAtual.toFixed(2)} MT.`}`, produtos: listarProdutosComPrecos() });
  } catch (e) {
    if (anteriorPreco === undefined) delete precosGuardados[id]; else precosGuardados[id] = anteriorPreco;
    if (anteriorCusto === undefined) delete precosGuardados[chaveCusto]; else precosGuardados[chaveCusto] = anteriorCusto;
    reconstruirTabelasPrecos();
    reconstruirIndicesFinanceiros();
    console.error('Erro a guardar preços e custos:', e.message);
    return res.status(500).json({ resposta: 'Não foi possível guardar os dados do produto.' });
  }
});

app.post('/api/produtos', validarAcessoPainel, (req, res) => {
  const b = req.body || {};
  const nome = String(b.nome || '').trim().slice(0, 80);
  const categoria = String(b.categoria || '').trim();
  const tipo = String(b.tipo || 'internet').trim();
  const preco = Number(b.preco), custo = b.custo === '' || b.custo == null ? null : Number(b.custo);
  const mb = Number(b.mb || 0), dias = Number(b.dias || 0);
  const template = String(b.ussdTemplate || '').trim();
  if (!nome || !['Diário','Semanal','Mensal','Chamadas e SMS','Streaming'].includes(categoria) || !['internet','streaming'].includes(tipo) || (tipo === 'streaming' && categoria !== 'Streaming') || (tipo === 'internet' && categoria === 'Streaming') || !Number.isInteger(preco) || preco < 1 || preco > 100000) return res.status(400).json({ resposta: 'Preenche nome, categoria, tipo e preço corretamente.' });
  if (PRODUTOS_PRECO.some(p => precoProduto(p) === preco)) return res.status(409).json({ resposta: 'Já existe um produto com esse preço. Usa um preço diferente para o bot identificar o pacote.' });
  if (tipo === 'internet' && (!Number.isInteger(mb) || mb < 1 || !template || !template.includes('{numero}') || !template.includes('#') || !/^[*#0-9]+$/.test(template.replace(/\{numero\}|\{mb\}/gi, '')))) return res.status(400).json({ resposta: 'Para internet, indica MB e caminho USSD seguro, apenas com números, * e #, incluindo {numero}.' });
  if (tipo === 'streaming' && (!Number.isInteger(dias) || dias < 1)) return res.status(400).json({ resposta: 'Para streaming, indica a duração em dias.' });
  if (custo !== null && (!Number.isFinite(custo) || custo < 0 || custo > 100000)) return res.status(400).json({ resposta: 'Custo inválido.' });
  const id = 'custom_' + crypto.randomBytes(6).toString('hex');
  const novo = { id, nome, categoria, tipo, preco, ...(tipo === 'internet' ? { mb, ussdTemplate: template, extra: categoria === 'Chamadas e SMS' } : { dias, streaming: nome }) };
  PRODUTOS_PRECO.push(novo);
  if (custo !== null) precosGuardados['custo_' + id] = Math.round(custo * 100) / 100;
  try { guardarCatalogoProdutos(); fs.writeFileSync(PRECOS_FILE, JSON.stringify(precosGuardados, null, 2)); reconstruirTabelasPrecos(); reconstruirIndicesFinanceiros(); return res.json({ ok: true, resposta: 'Produto criado e integrado no catálogo do Bot V8.', produtos: listarProdutosComPrecos() }); }
  catch (e) { PRODUTOS_PRECO = PRODUTOS_PRECO.filter(p => p.id !== id); delete precosGuardados[id]; delete precosGuardados['custo_' + id]; return res.status(500).json({ resposta: 'Falha ao guardar o produto: ' + e.message }); }
});

app.delete('/api/produtos/:id', validarAcessoPainel, (req, res) => {
  const id = String(req.params.id || '');
  const idx = PRODUTOS_PRECO.findIndex(p => p.id === id);
  if (idx < 0) return res.status(404).json({ resposta: 'Produto não encontrado.' });
  const produto = PRODUTOS_PRECO[idx];
  if (Object.values(pedidos).some(p => p && Number(p.valor) === precoProduto(produto) && ['aguardando_numeros','verificacao_necessaria'].includes(p.estado))) return res.status(409).json({ resposta: 'Não podes eliminar este produto enquanto houver pedidos pendentes com esse preço.' });
  PRODUTOS_PRECO.splice(idx, 1); delete precosGuardados[id]; delete precosGuardados['custo_' + id];
  try { guardarCatalogoProdutos(); fs.writeFileSync(PRECOS_FILE, JSON.stringify(precosGuardados, null, 2)); reconstruirTabelasPrecos(); reconstruirIndicesFinanceiros(); return res.json({ ok: true, resposta: 'Produto eliminado do catálogo do bot.', produtos: listarProdutosComPrecos() }); }
  catch (e) { PRODUTOS_PRECO.splice(idx, 0, produto); return res.status(500).json({ resposta: 'Falha ao eliminar produto: ' + e.message }); }
});

app.get('/api/config', validarAcessoPainel, (req, res) => res.json({ config: painelConfig }));
app.put('/api/config', validarAcessoPainel, (req, res) => {
  const b = req.body || {}; const n = String(b.numeroDono || '').replace(/\D/g, '');
  if (!/^258(82|83|84|85|86|87)\d{7}$/.test(n)) return res.status(400).json({ resposta: 'Indica o número do proprietário no formato 258XXXXXXXXX.' });
  painelConfig = { numeroDono: n, notificarCaminho: false, notificarDestino: false, notificarReferencia: false, notificarResultado: false };
  guardarConfigPainel(); return res.json({ ok: true, resposta: 'Configurações do proprietário guardadas.', config: painelConfig });
});

app.get('/api/aux/historico', validarAcessoPainel, (req, res) => res.json({ historico: historicoAux.slice(-100).reverse() }));
app.post('/api/aux/payment', exigirTokenAux, (req, res) => {
  try {
    const b = req.body || {};
    const r = guardarNotificacaoTermux(b);
    return res.json({ ok: true, ...r });
  } catch (e) {
    console.error('[AUX PAYMENT REJEITADO]', e.message, JSON.stringify(req.body || {}));
    return res.status(400).json({ ok: false, erro: e.message });
  }
});
app.get('/api/aux/commands', exigirTokenAux, (req, res) => {
  const job = auxQueue.shift();
  if (!job) return res.json({ ok: true, command: null });
  job.estado = 'entregue_ao_termux';
  adicionarHistoricoAux({ tipo: 'ussd', jobId: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: job.estado });
  return res.json({ ok: true, command: { id: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, valor: job.valor, megas: job.megas } });
});
app.post('/api/aux/result', exigirTokenAux, (req, res) => {
  const b = req.body || {};
  const jobId = String(b.id || '');
  const job = auxJobs.get(jobId);
  const status = String(b.status || '');
  const detalhe = String(b.detalhe || '').slice(0, 300);
  if (!['started', 'success', 'failure'].includes(status)) {
    return res.status(400).json({ ok: false, erro: 'Status deve ser started, success ou failure.' });
  }
  if (!job) {
    adicionarHistoricoAux({ tipo: 'ussd', jobId, estado: status, detalhe });
    return res.json({ ok: true, jaEncerrado: true });
  }
  if (status === 'started') {
    job.estado = 'ussd_iniciado';
    adicionarHistoricoAux({ tipo: 'ussd', jobId: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: status, detalhe });
    return res.json({ ok: true });
  }
  clearTimeout(job.timer);
  auxJobs.delete(job.id);
  adicionarHistoricoAux({ tipo: 'ussd', jobId: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: status, detalhe });
  return res.json({ ok: true });
});

app.post('/api/falar', async (req, res) => {
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto) return res.json({ resposta: 'Escreve uma mensagem.' });

  const valorDir = extrairValor(texto);
  if (valorDir && obterPacote(valorDir)) {
    return res.json({
      resposta: `✅ Escolheste: ${descreverPacote(valorDir)}\n\n1️⃣ Paga para M-Pesa: 850264962 ou eMola: 874423005\nNome: Marques Sergio Cumaio\n2️⃣ Envia o comprovativo + número de destino.`
    });
  }

  const respLocal = respostaConversa(texto);
  if (respLocal) return res.json({ resposta: respLocal });

  const respIA = await responderComIA(texto);
  if (respIA) return res.json({ resposta: respIA });

  return res.json({
    resposta: 'Recebi a tua mensagem. Digita MEGAS para ver os pacotes ou pergunta como comprar.'
  });
});

app.post('/api/comando', validarAcessoPainel, async (req, res) => {
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto) return res.status(400).json({ resposta: 'Escreve um comando.' });

  const respostas = [];
  const mensagemPainel = {
    from: DONO_CHATID,
    body: texto,
    fromMe: false,
    hasMedia: false,
    isPanelAdmin: true,
    reply: async conteudo => { respostas.push(String(conteudo)); return true; },
    getContact: async () => ({ number: '258874423005', pushname: 'Administrador PlayNet MZ', name: 'Administrador PlayNet MZ' })
  };
  try {
    await processarMensagem(mensagemPainel);
    return res.json({ resposta: respostas.join('\n\n') || 'Comando processado. Verifica os logs para mais detalhes.' });
  } catch (e) {
    console.error('[PAINEL] Erro ao executar comando:', e);
    return res.status(500).json({ resposta: 'Erro ao executar comando: ' + e.message });
  }
});

app.post('/api/parar', validarAcessoPainel, (req, res) => {
  botPausado = true;
  console.log('[PAINEL] Bot pausado pelo Admin.');
  res.json({ ok: true, pausado: true });
});

app.post('/api/retomar', validarAcessoPainel, (req, res) => {
  botPausado = false;
  console.log('[PAINEL] Bot retomado pelo Admin.');
  res.json({ ok: true, pausado: false });
});

app.post('/api/whatsapp/reativar', validarAcessoPainel, async (req, res) => {
  try {
    const limparSessao = Boolean(req.body && req.body.limparSessao !== false);
    const resultado = await reiniciarWhatsApp(limparSessao);
    return res.json(resultado);
  } catch (e) {
    console.error('[PAINEL] Erro ao reativar WhatsApp:', e);
    return res.status(500).json({ ok: false, resposta: 'Erro ao reativar o WhatsApp: ' + e.message });
  }
});

app.listen(PORT, () => {
  console.log(`🌐 Painel e rotas HTTP ativos na porta ${PORT}`);
});
