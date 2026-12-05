const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const qrcode = require('qrcode');
const { Client, LocalAuth } = require('./wwebjs-baileys.js');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const PORT = process.env.PORT || 3000;
const MAX_SESSOES = 20;

const CUSTO_GB_BASE = 25;
const PRECO_DIARIO_PADRAO = 28;
const MB_POR_GB = 1024;
const INTERVALO_TRANSFERENCIA = 3000;
const LIMITE_SIM1 = 10;
const USSD_DIARIO_TEMPLATE = '*225*5*7*2*{mb}*{numero}#';
const NUMERO_DONO = '258874423005';
const DONO_CHATID = NUMERO_DONO + '@c.us';
const NUMEROS_PERMITIDOS = ['258874423005', '234166230753310'];

// ===== LOGS GLOBAIS =====
const MAX_LOGS = 400;
const logsBuffer = [];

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

// ===== ARQUIVOS E PERSISTÊNCIA =====
function resolverCaminho(arquivo) {
  return path.isAbsolute(arquivo) ? arquivo : path.join(DATA_DIR, arquivo);
}

function carregarJSON(arquivo, fallback = {}) {
  try {
    const full = resolverCaminho(arquivo);
    if (!fs.existsSync(full)) {
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, JSON.stringify(fallback, null, 2), 'utf8');
    }
    const dados = JSON.parse(fs.readFileSync(full, 'utf8'));
    return dados ?? fallback;
  } catch (e) {
    console.error('Erro ao ler JSON:', arquivo, e.message);
    return fallback;
  }
}

function guardarJSON(arquivo, dados) {
  const full = resolverCaminho(arquivo);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = full + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(dados, null, 2), 'utf8');
  fs.renameSync(tmp, full);
}

function normalizarNumero(num) {
  return String(num || '').replace(/\D/g, '');
}

function normalizarNumeroMocambique(num) {
  let n = normalizarNumero(num);
  if (/^(82|83|84|85|86|87)\d{7}$/.test(n)) n = '258' + n;
  return n;
}

function normalizarIdConta(idRaw) {
  const s = String(idRaw || '').trim();
  if (!s) return 'SLOT-01';
  if (/^PLAY-/i.test(s)) return s.toUpperCase();
  if (/^SLOT-\d+$/i.test(s)) return s.toUpperCase();
  return normalizarNumeroMocambique(s) || s;
}

// ===== EXTRAÇÃO DE NÚMEROS (BASEADA NO INDEX 67) =====
function extrairNumeros(texto) {
  const encontrados = String(texto || '').match(/(?:\+?258[\s-]?(?:82|83|84|85|86|87)\d{7}|(?:82|83|84|85|86|87)\d{7})/g) || [];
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

function formatarMB(mb) {
  const n = Number(mb || 0);
  if (n > 0 && n % MB_POR_GB === 0) return (n / MB_POR_GB) + 'GB';
  return n + 'MB';
}

// ===== ARMAZENAMENTO POR EMPRESA (ALUGUER MULTI-EMPRESA ISOLADO) =====
let empresasStore = carregarJSON('empresas.json', {});
if (!empresasStore || typeof empresasStore !== 'object' || Array.isArray(empresasStore)) {
  empresasStore = {};
}

function pacotesDiariosPadrao(precoUnitario = PRECO_DIARIO_PADRAO) {
  const unit = Number(precoUnitario) > 0 ? Number(precoUnitario) : PRECO_DIARIO_PADRAO;
  const lista = [];
  for (let gb = 1; gb <= 10; gb++) {
    lista.push({
      id: `diario_${gb}gb`,
      nome: `Diário ${gb}GB`,
      categoria: 'Diário',
      tipo: 'internet',
      preco: gb * unit,
      mb: gb * MB_POR_GB,
      dias: 1,
      ussdFixo: true,
      ussdTemplate: USSD_DIARIO_TEMPLATE
    });
  }
  return lista;
}

function criarEstadoEmpresa(id, nomeEmpresa = null) {
  const rotulo = nomeEmpresa || (id === 'DEFAULT' ? 'Playnet MZ' : `Empresa ${id}`);
  return {
    id,
    slotId: null,
    nomeLojista: 'Lojista',
    nomeEmpresa: rotulo,
    beneficiario: '',
    mpesa: '',
    emola: '',
    senha: '',
    mensagemBoasVindas: '',
    numeroWhatsApp: /^\d{9,15}$/.test(id) ? id : '',
    contactosTexto: /^\d{9,15}$/.test(id) ? id : '874423005 / 850264962',
    pagamentoInfo: 'M-Pesa: 850264962 / e-Mola: 874423005',
    precoDiarioUnitario: PRECO_DIARIO_PADRAO,
    custoGbBase: CUSTO_GB_BASE,
    tabelaRaw: '',
    produtos: pacotesDiariosPadrao(PRECO_DIARIO_PADRAO),
    ussdCaminhos: {
      diario: USSD_DIARIO_TEMPLATE,
      semanal: '',
      mensal: '',
      chamadas: '',
      porPreco: {}
    },
    caminhosUssd: {},
    testeExpiraEm: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
    // Subdivididos por empresa: clientes, ranking, pedidos, usados, recebidos e vendasDia
    clientes: {},
    ranking: {},
    pedidos: {},
    usados: {},
    usadosRefs: {},
    recebidos: {},
    vendasDia: {},
    stockMegasMB: 0,
    saldoMT: 0,
    lucroTotal: 0,
    sim1: { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] },
    historicoAux: [],
    auxQueue: [],
    auxJobs: {},
    auxToken: 'aux_' + crypto.randomBytes(16).toString('hex'),
    lastAuxSeen: null
  };
}

function obterEmpresaPorId(idRaw, criarSeNaoExistir = true) {
  const id = normalizarIdConta(idRaw);
  if (id === '_ativa') return null;
  if (!empresasStore[id] || typeof empresasStore[id] !== 'object') {
    if (!criarSeNaoExistir) return null;
    empresasStore[id] = criarEstadoEmpresa(id);
    guardarJSON('empresas.json', empresasStore);
  }
  const emp = empresasStore[id];
  if (!emp.id) emp.id = id;
  if (!emp.nomeLojista) emp.nomeLojista = 'Lojista';
  if (!emp.nomeEmpresa) emp.nomeEmpresa = id === 'DEFAULT' ? 'Playnet MZ' : `Empresa ${id}`;
  if (emp.beneficiario === undefined) emp.beneficiario = '';
  if (emp.mpesa === undefined) emp.mpesa = '';
  if (emp.emola === undefined) emp.emola = '';
  if (emp.mensagemBoasVindas === undefined) emp.mensagemBoasVindas = '';
  if (!emp.contactosTexto) emp.contactosTexto = emp.numeroWhatsApp || '874423005 / 850264962';
  if (!emp.pagamentoInfo) emp.pagamentoInfo = 'M-Pesa: 850264962 / e-Mola: 874423005';
  if (!Number.isFinite(Number(emp.precoDiarioUnitario)) || Number(emp.precoDiarioUnitario) <= 0) {
    emp.precoDiarioUnitario = PRECO_DIARIO_PADRAO;
  }
  if (!Number.isFinite(Number(emp.custoGbBase)) || Number(emp.custoGbBase) < 0) {
    emp.custoGbBase = CUSTO_GB_BASE;
  }
  if (!Array.isArray(emp.produtos) || emp.produtos.length === 0) {
    emp.produtos = pacotesDiariosPadrao(emp.precoDiarioUnitario);
  }
  if (!emp.ussdCaminhos || typeof emp.ussdCaminhos !== 'object') {
    emp.ussdCaminhos = { diario: USSD_DIARIO_TEMPLATE, semanal: '', mensal: '', chamadas: '', porPreco: {} };
  }
  if (!emp.ussdCaminhos.diario) emp.ussdCaminhos.diario = USSD_DIARIO_TEMPLATE;
  if (!emp.ussdCaminhos.porPreco || typeof emp.ussdCaminhos.porPreco !== 'object') {
    emp.ussdCaminhos.porPreco = {};
  }
  if (!emp.caminhosUssd || typeof emp.caminhosUssd !== 'object') {
    emp.caminhosUssd = {};
  }
  if (!emp.testeExpiraEm) {
    emp.testeExpiraEm = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  }
  if (!emp.clientes || typeof emp.clientes !== 'object') emp.clientes = {};
  if (!emp.ranking || typeof emp.ranking !== 'object') emp.ranking = {};
  if (!emp.pedidos || typeof emp.pedidos !== 'object') emp.pedidos = {};
  if (!emp.usados || typeof emp.usados !== 'object') emp.usados = {};
  if (!emp.usadosRefs || typeof emp.usadosRefs !== 'object') emp.usadosRefs = {};
  if (!emp.recebidos || typeof emp.recebidos !== 'object') emp.recebidos = {};
  if (!emp.vendasDia || typeof emp.vendasDia !== 'object') emp.vendasDia = {};
  if (!Number.isFinite(Number(emp.stockMegasMB))) emp.stockMegasMB = 0;
  if (!Number.isFinite(Number(emp.saldoMT))) emp.saldoMT = 0;
  if (!Number.isFinite(Number(emp.lucroTotal))) emp.lucroTotal = 0;
  if (!emp.sim1 || typeof emp.sim1 !== 'object') {
    emp.sim1 = { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] };
  }
  if (!Array.isArray(emp.historicoAux)) emp.historicoAux = [];
  if (!Array.isArray(emp.auxQueue)) emp.auxQueue = [];
  if (!emp.auxJobs || typeof emp.auxJobs !== 'object') emp.auxJobs = {};
  if (!emp.auxToken) {
    emp.auxToken = 'aux_' + crypto.randomBytes(16).toString('hex');
    guardarJSON('empresas.json', empresasStore);
  }
  return emp;
}

function persistirEmpresas() {
  guardarJSON('empresas.json', empresasStore);
}

// ===== CONHECIMENTO DE CLIENTES E RANKING SUBDIVIDIDO POR EMPRESA =====
function conhecerClienteEmp(emp, chatId, message = null) {
  const chave = String(chatId || '').trim();
  if (!chave) return null;
  if (!emp.clientes[chave]) {
    emp.clientes[chave] = {
      chatId: chave,
      nome: '',
      telefone: '',
      primeiroContacto: new Date().toISOString(),
      ultimoContacto: new Date().toISOString(),
      totalMensagens: 0,
      ultimosNumerosDestino: []
    };
  }
  const c = emp.clientes[chave];
  c.ultimoContacto = new Date().toISOString();
  c.totalMensagens = Number(c.totalMensagens || 0) + 1;
  const pushname = message?._data?.notifyName || message?._data?.pushName || '';
  if (pushname && !c.nome) c.nome = String(pushname).trim().slice(0, 80);
  const telDigitos = chave.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (/^(?:258)?(?:82|83|84|85|86|87)\d{7}$/.test(telDigitos) && !c.telefone) {
    c.telefone = normalizarNumeroMocambique(telDigitos);
  }
  return c;
}

function registarCompraRankingEmp(emp, chatId, valor, mb, nome = '') {
  conhecerClienteEmp(emp, chatId, null);
  if (!emp.ranking[chatId]) {
    emp.ranking[chatId] = {
      compras: 0,
      totalMB: 0,
      totalMT: 0,
      dia: { data: '', compras: 0, mb: 0 },
      primeiraCompra: new Date().toISOString(),
      ultimaCompra: null,
      nome: nome || emp.clientes[chatId]?.nome || ''
    };
  }
  const r = emp.ranking[chatId];
  if (!r.dia || typeof r.dia !== 'object') r.dia = { data: '', compras: 0, mb: 0 };
  const hoje = new Date().toISOString().slice(0, 10);
  if (r.dia.data !== hoje) r.dia = { data: hoje, compras: 0, mb: 0 };
  r.compras = Number(r.compras || 0) + 1;
  r.totalMB = Number(r.totalMB || 0) + Number(mb || 0);
  r.totalMT = Number(r.totalMT || 0) + Number(valor || 0);
  r.dia.compras += 1;
  r.dia.mb += Number(mb || 0);
  r.ultimaCompra = new Date().toISOString();
  if (nome) r.nome = nome;
  else if (!r.nome && emp.clientes[chatId]?.nome) r.nome = emp.clientes[chatId].nome;
  persistirEmpresas();
  return r;
}

function posicaoRankingEmp(emp, chatId) {
  const lista = Object.entries(emp.ranking || {}).sort((a, b) => Number(b[1].totalMB || 0) - Number(a[1].totalMB || 0));
  const idx = lista.findIndex(([id]) => id === chatId);
  return idx >= 0 ? idx + 1 : lista.length + 1;
}

function rotuloClienteEmp(emp, chatId) {
  const c = emp.clientes?.[chatId];
  const r = emp.ranking?.[chatId];
  const nome = (r && r.nome) || (c && c.nome) || '';
  const tel = (c && c.telefone) || chatId.split('@')[0].split(':')[0];
  return nome ? `${nome} (${tel})` : tel;
}

function textoRankingEmp(emp, chatId, mbCompraAtual = 0) {
  const r = emp.ranking?.[chatId];
  if (!r) return '';
  const listaGeral = Object.entries(emp.ranking || {}).sort((a, b) => Number(b[1].totalMB || 0) - Number(a[1].totalMB || 0));
  const posGeral = listaGeral.findIndex(([id]) => id === chatId) + 1;
  const lider = listaGeral[0];
  const liderMB = lider ? Number(lider[1].totalMB || 0) : 0;
  const totalHojeGB = ((r.dia && r.dia.mb) || 0) / MB_POR_GB;
  const totalSempreGB = Number(r.totalMB || 0) / MB_POR_GB;
  return `🏆 *RANKING — ${emp.nomeEmpresa}*\n\n✅ Compra atual: *${formatarMB(mbCompraAtual || 0)}*\n📊 Total Hoje: *${totalHojeGB.toFixed(1)} GB*\n📊 Total Acumulado: *${totalSempreGB.toFixed(1)} GB*\n🏅 Tua posição: *${posGeral}º lugar* (${r.compras} compra(s))\n👑 Líder da loja: *${(liderMB / MB_POR_GB).toFixed(1)} GB*\n\nObrigado por escolher a ${emp.nomeEmpresa} ❤️`;
}

function textoTopRankingEmp(emp) {
  const lista = Object.entries(emp.ranking || {})
    .filter(([, r]) => r && Number(r.totalMB || 0) > 0)
    .sort((a, b) => Number(b[1].totalMB || 0) - Number(a[1].totalMB || 0));
  if (!lista.length) {
    return `🏆 *RANKING — ${emp.nomeEmpresa}*\n\nAinda não há compras registadas nesta empresa.`;
  }
  const medalhas = ['🥇', '🥈', '🥉'];
  const linhas = lista.slice(0, 10).map(([id, r], i) => {
    const pos = medalhas[i] || `${i + 1}º`;
    return `${pos} *${rotuloClienteEmp(emp, id)}* — ${formatarMB(r.totalMB)} (${r.compras} compra(s) / ${r.totalMT} MT)`;
  });
  return `🏆 *TOP CLIENTES — ${emp.nomeEmpresa}*\nTotal de clientes conhecidos: ${Object.keys(emp.clientes || {}).length}\n\n${linhas.join('\n')}`;
}

// ===== POOL DE SESSÕES WHATSAPP (MULTI-EMPRESA) =====
const sessoesWA = new Map();
const processando = new Set();

function chaveIsolada(empresaId, chatId) {
  return `${empresaId}::${chatId}`;
}

function listarSlots() {
  const slots = [];
  for (let i = 1; i <= MAX_SESSOES; i++) {
    slots.push(`SLOT-${String(i).padStart(2, '0')}`);
  }
  return slots;
}

function encontrarSessaoPorEmpresa(empresaId) {
  const idNorm = normalizarIdConta(empresaId);
  for (const s of sessoesWA.values()) {
    if (normalizarIdConta(s.empresaId) === idNorm) return s;
  }
  const emp = obterEmpresaPorId(idNorm, false);
  if (emp && emp.slotId && sessoesWA.has(emp.slotId)) {
    return sessoesWA.get(emp.slotId);
  }
  return null;
}

function formatarTelefoneParaPareamento(numRaw) {
  let d = normalizarNumeroMocambique(numRaw);
  if (!d) return '';
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length < 9 || d.length > 15) return '';
  return d;
}

function criarSessaoSlot(slotId, empresaId = null) {
  const existente = sessoesWA.get(slotId);
  if (existente) return existente;
  const idInicial = normalizarIdConta(empresaId || slotId);
  const emp = obterEmpresaPorId(idInicial, true);
  if (emp) emp.slotId = slotId;
  const sessao = {
    slotId,
    client: null,
    empresaId: idInicial,
    qr: null,
    codigoPareamento: null,
    telefonePareamento: null,
    codigoGeradoEm: null,
    erroPareamento: null,
    estado: 'A aguardar início...',
    pausado: false,
    numeroWhatsApp: /^\d{9,15}$/.test(idInicial) ? idInicial : null,
    reiniciando: false,
    timerReconectar: null
  };
  sessoesWA.set(slotId, sessao);
  return sessao;
}

function obterOuAlocarSlotParaSessao(empresaIdSolicitada = null) {
  if (empresaIdSolicitada) {
    const existente = encontrarSessaoPorEmpresa(empresaIdSolicitada);
    if (existente) return existente;
  }

  for (const slotId of listarSlots()) {
    const s = sessoesWA.get(slotId);
    if (!s) {
      return criarSessaoSlot(slotId, empresaIdSolicitada || slotId);
    }
    const livre = !s.qr && !s.codigoPareamento && !s.numeroWhatsApp && !/online|conectado|qr|código|codigo/i.test(String(s.estado || ''));
    if (livre) {
      if (empresaIdSolicitada) {
        s.empresaId = normalizarIdConta(empresaIdSolicitada);
        const emp = obterEmpresaPorId(s.empresaId, true);
        if (emp) emp.slotId = s.slotId;
      }
      return s;
    }
  }

  for (const slotId of listarSlots()) {
    const s = sessoesWA.get(slotId);
    if (s && s.estado !== 'Online') {
      return s;
    }
  }

  return sessoesWA.get('SLOT-20') || criarSessaoSlot('SLOT-20', empresaIdSolicitada || 'SLOT-20');
}

function garantirSlotDisponivelParaQR() {
  const comQr = [...sessoesWA.values()].find(s => Boolean(s.qr));
  if (comQr) return comQr;

  const livre = listarSlots().find(slotId => {
    const s = sessoesWA.get(slotId);
    return !s || (!s.qr && !s.codigoPareamento && !s.numeroWhatsApp && s.estado !== 'Online');
  });
  if (livre) {
    const s = sessoesWA.get(livre) || criarSessaoSlot(livre, livre);
    iniciarClienteSessao(s, false).catch(() => {});
    return s;
  }

  if (sessoesWA.size < MAX_SESSOES) {
    const proxSlot = listarSlots().find(slotId => !sessoesWA.has(slotId));
    if (proxSlot) {
      const s = criarSessaoSlot(proxSlot, proxSlot);
      iniciarClienteSessao(s, false).catch(() => {});
      return s;
    }
  }

  return [...sessoesWA.values()][0] || null;
}

function limparSessaoLocal(slotId) {
  const dirs = [
    path.join(__dirname, `.wwebjs_auth_${slotId}`),
    path.join(DATA_DIR, `.wwebjs_auth_${slotId}`)
  ];
  for (const dir of [...new Set(dirs)]) {
    try {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    } catch (e) {
      console.error(`[${slotId}] Erro ao limpar sessão:`, e.message);
    }
  }
}

async function iniciarClienteSessao(sessao, limparAntes = false, opts = {}) {
  if (sessao.reiniciando) return;
  sessao.reiniciando = true;
  sessao.qr = null;
  if (!opts.aguardarCodigo) {
    sessao.codigoPareamento = null;
  }
  sessao.erroPareamento = null;
  sessao.estado = opts.aguardarCodigo
    ? `A preparar código para +${opts.telefone || sessao.telefonePareamento || ''}...`
    : 'A gerar QR Code...';

  try {
    if (sessao.client) {
      if (typeof sessao.client.destroy === 'function') {
        await sessao.client.destroy().catch(() => {});
      } else if (sessao.client.sock && typeof sessao.client.sock.end === 'function') {
        try { sessao.client.sock.end(); } catch (_) {}
      }
    }
  } catch (_) {}

  if (limparAntes) {
    limparSessaoLocal(sessao.slotId);
    sessao.numeroWhatsApp = null;
    sessao.codigoPareamento = null;
  }

  const clientOpts = {
    authStrategy: new LocalAuth({ clientId: sessao.slotId }),
    restartOnAuthFail: true,
    takeoverOnConflict: true,
    takeoverTimeoutMs: 10000
  };
  if (opts.telefone) {
    clientOpts.pairWithPhoneNumber = opts.telefone;
    clientOpts.phoneNumber = opts.telefone;
  }

  const waClient = new Client(clientOpts);

  waClient.on('qr', qr => {
    sessao.qr = qr;
    sessao.estado = sessao.codigoPareamento
      ? `A aguardar código (${sessao.codigoPareamento}) ou QR`
      : 'A aguardar leitura do QR Code';
    console.log(`[${sessao.slotId}] QR Code pronto para leitura (painel: ${sessao.empresaId}).`);
    qrcode.toString(qr, { type: 'terminal', small: true }, (err, s) => {
      if (!err && s) _logOrig(s);
    });
    setTimeout(() => garantirSlotDisponivelParaQR(), 400);
  });

  waClient.on('code', code => {
    const limpo = String(code || '').trim().toUpperCase();
    if (limpo) {
      sessao.codigoPareamento = limpo;
      sessao.codigoGeradoEm = new Date().toISOString();
      sessao.estado = `A aguardar código no telemóvel (+${sessao.telefonePareamento || ''})`;
      console.log(`[${sessao.slotId}] Código recebido: ${limpo}`);
    }
  });

  waClient.on('ready', () => {
    sessao.qr = null;
    sessao.codigoPareamento = null;
    sessao.telefonePareamento = null;
    sessao.erroPareamento = null;
    sessao.estado = 'Online';
    const detetado = normalizarNumero(
      (waClient.info && (waClient.info.wid?.user || waClient.info.me?.user)) ||
      (waClient.sock && waClient.sock.user && waClient.sock.user.id) ||
      ''
    );

    const idAnterior = sessao.empresaId;
    const novoId = detetado || normalizarIdConta(idAnterior);
    sessao.numeroWhatsApp = detetado || sessao.numeroWhatsApp;
    sessao.empresaId = novoId;

    const emp = obterEmpresaPorId(novoId, true);
    if (idAnterior && idAnterior !== novoId && empresasStore[idAnterior] && !empresasStore[idAnterior].numeroWhatsApp) {
      const rascunho = empresasStore[idAnterior];
      if (rascunho.tabelaRaw && !emp.tabelaRaw) emp.tabelaRaw = rascunho.tabelaRaw;
      if (rascunho.nomeLojista && rascunho.nomeLojista !== 'Lojista' && emp.nomeLojista === 'Lojista') {
        emp.nomeLojista = rascunho.nomeLojista;
      }
      if (rascunho.nomeEmpresa && !/^Empresa |^SLOT-|^DEFAULT$/i.test(rascunho.nomeEmpresa)) {
        emp.nomeEmpresa = rascunho.nomeEmpresa;
      }
      if (rascunho.beneficiario && !emp.beneficiario) emp.beneficiario = rascunho.beneficiario;
      if (rascunho.mpesa && !emp.mpesa) emp.mpesa = rascunho.mpesa;
      if (rascunho.emola && !emp.emola) emp.emola = rascunho.emola;
      if (rascunho.caminhosUssd && Object.keys(rascunho.caminhosUssd).length > 0) {
        emp.caminhosUssd = { ...rascunho.caminhosUssd, ...emp.caminhosUssd };
      }
    }

    emp.slotId = sessao.slotId;
    if (detetado) {
      emp.numeroWhatsApp = detetado;
      if (!emp.nomeEmpresa || emp.nomeEmpresa.startsWith('Empresa ') || emp.nomeEmpresa.startsWith('SLOT-')) {
        emp.nomeEmpresa = `Loja ${detetado}`;
      }
    }
    persistirEmpresas();
    console.log(`[${sessao.slotId}] Online no WhatsApp ${detetado || novoId} -> Painel: ${emp.id} (${emp.nomeEmpresa})`);

    setTimeout(() => garantirSlotDisponivelParaQR(), 500);
  });

  waClient.on('auth_failure', msg => {
    sessao.estado = 'Falha na autenticação';
    sessao.erroPareamento = String(msg || 'Falha na autenticação');
    console.error(`[${sessao.slotId}] Falha na autenticação:`, msg);
  });

  waClient.on('disconnected', async motivo => {
    const motivoStr = String(motivo || '');
    const foiLogout = /logout|logged.?out|401|conflict/i.test(motivoStr);
    const foiQrTimeout = /408|QR refs attempts ended/i.test(motivoStr);
    sessao.estado = foiLogout ? 'Sessão encerrada (pronto para novo QR / código)' : 'Desligado (' + motivoStr + ')';
    sessao.qr = null;
    if (foiLogout) sessao.codigoPareamento = null;

    if (foiLogout) {
      limparSessaoLocal(sessao.slotId);
      sessao.numeroWhatsApp = null;
      return;
    }

    if (foiQrTimeout && !sessao.timerReconectar && !sessao.codigoPareamento) {
      sessao.timerReconectar = setTimeout(() => {
        sessao.timerReconectar = null;
        if (sessao.estado !== 'Online' && !sessao.reiniciando) {
          iniciarClienteSessao(sessao, false).catch(() => {});
        }
      }, 8000);
    }
  });

  waClient.on('message', message => {
    processarMensagemSessao(sessao, message).catch(e => {
      console.error(`[${sessao.slotId}] Erro ao processar mensagem:`, e.message);
    });
  });

  sessao.client = waClient;
  sessao.reiniciando = false;
  waClient.initialize();
}

async function solicitarCodigoPareamentoSessao(sessao, telefoneRaw) {
  const phone = formatarTelefoneParaPareamento(telefoneRaw || sessao.numeroWhatsApp || sessao.empresaId);
  if (!phone) {
    throw new Error('Introduz um número de WhatsApp válido com código do país (ex: 258841234567).');
  }

  sessao.telefonePareamento = phone;
  sessao.codigoPareamento = null;
  sessao.codigoGeradoEm = null;
  sessao.erroPareamento = null;
  sessao.estado = `A gerar código para +${phone}...`;

  if (!sessao.client || sessao.estado === 'A aguardar início...') {
    await iniciarClienteSessao(sessao, false, { aguardarCodigo: true, telefone: phone });
  }

  let waClient = sessao.client;
  for (let tent = 0; tent < 20; tent++) {
    if (waClient && (typeof waClient.requestPairingCode === 'function' || waClient.sock)) break;
    await new Promise(r => setTimeout(r, 350));
    waClient = sessao.client;
  }

  let code = null;
  if (waClient && typeof waClient.requestPairingCode === 'function') {
    code = await waClient.requestPairingCode(phone);
  } else if (waClient && waClient.sock && typeof waClient.sock.requestPairingCode === 'function') {
    code = await waClient.sock.requestPairingCode(phone);
  } else {
    throw new Error('Cliente WhatsApp ainda a iniciar. Tenta novamente em 2 segundos.');
  }

  const codigoLimpo = String(code || '').trim().toUpperCase();
  if (!codigoLimpo) {
    throw new Error('O WhatsApp não devolveu o código de pareamento.');
  }

  sessao.codigoPareamento = codigoLimpo;
  sessao.codigoGeradoEm = new Date().toISOString();
  sessao.erroPareamento = null;
  sessao.estado = `A aguardar código no telemóvel (+${phone})`;
  console.log(`[${sessao.slotId}] Código de pareamento para +${phone}: ${codigoLimpo}`);
  return {
    codigo: codigoLimpo,
    telefone: phone,
    geradoEm: sessao.codigoGeradoEm
  };
}

// ===== TABELAS, PACOTES E USSD DA EMPRESA (TABELA PRÓPRIA DO LOJISTA) =====
function construirTabelaAgrupada(emp) {
  const semanais = [];
  const mensais = [];
  const chamadasSms = [];
  for (const p of emp.produtos || []) {
    if (p.categoria === 'Diário') continue;
    const item = {
      preco: Number(p.preco || 0),
      mb: Number(p.mb || 0),
      descricao: p.descricao || p.nome || ''
    };
    if (/seman/i.test(p.categoria)) semanais.push(item);
    else if (/mens/i.test(p.categoria)) mensais.push(item);
    else chamadasSms.push(item);
  }
  return { semanais, mensais, chamadasSms };
}

function montarPayloadPainelCliente(emp) {
  const sessao = encontrarSessaoPorEmpresa(emp.id);
  const totalVendas = Object.values(emp.vendasDia || {}).reduce((acc, d) => acc + Number(d.vendas || 0), 0);
  const expiraMs = emp.testeExpiraEm ? new Date(emp.testeExpiraEm).getTime() : (Date.now() + 3 * 24 * 60 * 60 * 1000);
  const restanteMs = Math.max(0, expiraMs - Date.now());
  const expirado = restanteMs <= 0;
  const horasRestantes = restanteMs / (1000 * 60 * 60);
  const dias = Math.floor(horasRestantes / 24);
  const horas = Math.floor(horasRestantes % 24);
  const mins = Math.floor((restanteMs / (1000 * 60)) % 60);
  const contagem = dias > 0 ? `${dias}d ${horas}h ${mins}m` : `${horas}h ${mins}m`;

  let alerta = 'NORMAL';
  if (expirado) alerta = 'EXPIRADO';
  else if (horasRestantes <= 1) alerta = 'URGENTE_1H';
  else if (horasRestantes <= 6) alerta = 'VERMELHO_6H';
  else if (horasRestantes <= 24) alerta = 'AMARELO_24H';

  const estadoConta = expirado ? 'SUSPENSO' : 'TESTE';
  const painelObj = {
    id: emp.id,
    slotId: sessao ? sessao.slotId : (emp.slotId || null),
    nome: emp.nomeLojista || 'Lojista',
    nomeLoja: emp.nomeEmpresa || emp.id,
    telefone: emp.numeroWhatsApp || '',
    beneficiario: emp.beneficiario || '',
    mpesa: emp.mpesa || '',
    emola: emp.emola || '',
    mensagemBoasVindas: emp.mensagemBoasVindas || '',
    pagamentoInfo: emp.pagamentoInfo || '',
    lucroTotal: Number(emp.lucroTotal || 0),
    vendas: totalVendas,
    totalClientes: Object.keys(emp.clientes || {}).length,
    estado: estadoConta,
    estadoBot: sessao ? sessao.estado : 'A aguardar leitura do QR Code',
    codigoPareamento: sessao ? sessao.codigoPareamento : null,
    whatsappConectado: Boolean(sessao && sessao.estado === 'Online'),
    expirado,
    alerta,
    contagem,
    restanteMs,
    auxToken: emp.auxToken || '',
    auxOnline: Boolean(emp.lastAuxSeen && (Date.now() - new Date(emp.lastAuxSeen).getTime()) < 30000),
    auxUltimoContacto: emp.lastAuxSeen || null,
    precoDiarioUnitario: Number(emp.precoDiarioUnitario || PRECO_DIARIO_PADRAO),
    tabelaRaw: emp.tabelaRaw || '',
    tabela: construirTabelaAgrupada(emp),
    caminhosUssd: emp.caminhosUssd || {}
  };

  return {
    ok: true,
    encontrada: true,
    id: emp.id,
    cliente: painelObj,
    painel: painelObj,
    ...painelObj
  };
}

function aplicarConfigTabelaEmp(emp, textoBruto) {
  const limpo = String(textoBruto || '').replace(/^!config\.tabela\s*/i, '').trim();
  if (!limpo) {
    throw new Error('Conteúdo da tabela vazio após !config.tabela.');
  }

  emp.tabelaRaw = limpo;
  const linhas = limpo.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

  for (const l of linhas.slice(0, 4)) {
    const mNome = l.match(/\*([^*]+)\*/);
    if (mNome && !/pacotes|diários|semanais|mensal|chamadas|pagamento/i.test(mNome[1])) {
      emp.nomeEmpresa = mNome[1].replace(/^📱\s*/, '').trim().slice(0, 60);
      break;
    }
  }

  const contactosMatch = limpo.match(/(?:📞\s*)?((?:82|83|84|85|86|87)\d{7}(?:\s*\/\s*(?:82|83|84|85|86|87)\d{7})*)/);
  if (contactosMatch) {
    emp.contactosTexto = contactosMatch[1].trim();
  }

  let unitDiario = Number(emp.precoDiarioUnitario || PRECO_DIARIO_PADRAO);
  const mMultiplo = limpo.match(/m[uú]ltiplo\s+de\s+(\d+)\s*MT/i);
  if (mMultiplo && Number(mMultiplo[1]) > 0) {
    unitDiario = Number(mMultiplo[1]);
  }

  let categoriaAtual = 'Diário';
  const produtosExtra = [];
  const diariosParseados = [];
  let encontrouDiarioNaTabela = false;

  for (const linha of linhas) {
    if (/pacotes\s*di[aá]rios|di[aá]rio/i.test(linha) && !/\d+\s*MT/i.test(linha)) {
      categoriaAtual = 'Diário';
      continue;
    }
    if (/pacotes\s*semanais|semanal|7\s*dias/i.test(linha) && !/\d+\s*MT/i.test(linha)) {
      categoriaAtual = 'Semanal';
      continue;
    }
    if (/mensal|30\s*dias/i.test(linha) && !/chamadas/i.test(linha) && !/\d+\s*MT/i.test(linha)) {
      categoriaAtual = 'Mensal';
      continue;
    }
    if (/chamadas\s*\+\s*sms|chamadas/i.test(linha) && !/\d+\s*MT/i.test(linha)) {
      categoriaAtual = 'Chamadas+SMS';
      continue;
    }
    if (/^💡|^---$|^INTERNET PACKAGES/i.test(linha)) continue;

    const mLinha = linha.match(/(\d{1,5})\s*MT\s*[-–—]\s*(.+)$/i);
    if (!mLinha) continue;

    const preco = Number(mLinha[1]);
    const desc = mLinha[2].trim();

    let mb = 0;
    const mMb = desc.match(/(\d{2,6})\s*MB/i);
    const mGb = desc.match(/(\d{1,3}(?:[.,]\d+)?)\s*GB/i);
    if (mMb) {
      mb = Number(mMb[1]);
    } else if (mGb) {
      mb = Math.round(Number(mGb[1].replace(',', '.')) * MB_POR_GB);
    }

    if (categoriaAtual === 'Diário') {
      encontrouDiarioNaTabela = true;
      if (!mMultiplo && (mb === MB_POR_GB || /1024\s*MB/i.test(desc))) {
        unitDiario = preco;
      }
      diariosParseados.push({
        id: `diario_${preco}`,
        nome: `Diário ${preco}MT (${mb || MB_POR_GB}MB)`,
        categoria: 'Diário',
        tipo: 'internet',
        preco,
        mb: mb || MB_POR_GB,
        dias: 1,
        ussdFixo: true,
        ussdTemplate: USSD_DIARIO_TEMPLATE
      });
    } else {
      const dias = categoriaAtual === 'Semanal' ? 7 : 30;
      produtosExtra.push({
        id: `tab_${categoriaAtual.toLowerCase().replace(/[^a-z0-9]/g, '')}_${preco}_${produtosExtra.length + 1}`,
        nome: `${categoriaAtual} ${preco}MT (${desc})`,
        categoria: categoriaAtual,
        tipo: 'internet',
        preco,
        mb,
        dias,
        descricao: desc,
        ussdFixo: false
      });
    }
  }

  emp.precoDiarioUnitario = unitDiario;
  const baseDiarios = encontrouDiarioNaTabela && diariosParseados.length > 0
    ? diariosParseados
    : pacotesDiariosPadrao(unitDiario);

  emp.produtos = [...baseDiarios, ...produtosExtra];
  persistirEmpresas();
  return {
    nomeEmpresa: emp.nomeEmpresa,
    precoDiarioUnitario: emp.precoDiarioUnitario,
    totalDiarios: baseDiarios.length,
    totalOutros: produtosExtra.length
  };
}

function obterPacoteEmp(emp, valor) {
  const v = Number(valor);
  if (!Number.isFinite(v) || v <= 0) return null;

  const exato = (emp.produtos || []).find(p => Number(p.preco) === v);
  if (exato) {
    return {
      ...exato,
      categoria: exato.categoria || 'Diário',
      mb: Number(exato.mb || 0)
    };
  }

  const unit = Number(emp.precoDiarioUnitario || PRECO_DIARIO_PADRAO);
  if (unit > 0 && v % unit === 0) {
    const mult = v / unit;
    return {
      id: `diario_mult_${v}`,
      nome: `Diário ${mult}GB`,
      categoria: 'Diário',
      tipo: 'internet',
      preco: v,
      mb: mult * MB_POR_GB,
      dias: 1,
      ussdFixo: true,
      ussdTemplate: USSD_DIARIO_TEMPLATE
    };
  }

  return null;
}

function descreverPacoteEmp(emp, valor, mbCustom = null) {
  const p = obterPacoteEmp(emp, valor);
  if (!p) return valor + 'MT';
  const mbEfetivo = mbCustom !== null && mbCustom !== undefined && Number(mbCustom) > 0 ? Number(mbCustom) : p.mb;
  if (p.descricao) return `${valor}MT - ${p.descricao}`;
  return `${valor}MT - ${formatarMB(mbEfetivo)} (${p.categoria})`;
}

function menuPacotesEmp(emp) {
  if (emp.tabelaRaw && emp.tabelaRaw.trim()) {
    return emp.tabelaRaw.trim();
  }
  const unit = Number(emp.precoDiarioUnitario || PRECO_DIARIO_PADRAO);
  const linhas = [
    `*📱 ${emp.nomeEmpresa}*`,
    `📞 ${emp.contactosTexto}`,
    '',
    '⬇️ *PACOTES DIÁRIOS* ⬇️'
  ];
  for (let gb = 1; gb <= 10; gb++) {
    linhas.push(`📶 ${gb * unit}MT - ${gb * MB_POR_GB}MB`);
  }
  for (const p of emp.produtos || []) {
    if (p.categoria !== 'Diário') {
      linhas.push(`📶 ${p.preco}MT - ${p.descricao || formatarMB(p.mb)} [${p.categoria}]`);
    }
  }
  linhas.push('', `💳 ${emp.pagamentoInfo}`);
  return linhas.join('\n');
}

function getUSSDCaminhoEmp(emp, valor, numero, megas = null) {
  let num = String(numero || '').replace(/\D/g, '');
  if (num.startsWith('258')) num = num.slice(3);
  const vNum = Number(valor);
  const pac = obterPacoteEmp(emp, vNum);
  const mb = megas && Number(megas) > 0 ? Math.round(Number(megas)) : (pac ? Number(pac.mb || 0) : 0);

  if (!pac || pac.categoria === 'Diário' || pac.ussdFixo) {
    const tplDiario = emp.ussdCaminhos?.diario || USSD_DIARIO_TEMPLATE;
    if (mb > 0) {
      return String(tplDiario)
        .replace(/\{mb\}/gi, String(mb))
        .replace(/\{numero\}/gi, num);
    }
  }

  const mapPainel = emp.caminhosUssd || {};
  const porPreco = emp.ussdCaminhos?.porPreco || {};
  let templateEscolhido =
    porPreco[String(vNum)] ||
    mapPainel[`semanais:${vNum}`] ||
    mapPainel[`mensais:${vNum}`] ||
    mapPainel[`chamadasSms:${vNum}`] ||
    '';

  if (!templateEscolhido && pac) {
    const cat = String(pac.categoria || '').toLowerCase();
    if (cat.includes('seman')) templateEscolhido = emp.ussdCaminhos?.semanal || '';
    else if (cat.includes('mens')) templateEscolhido = emp.ussdCaminhos?.mensal || '';
    else if (cat.includes('chamad') || cat.includes('sms')) templateEscolhido = emp.ussdCaminhos?.chamadas || '';
  }

  if (!templateEscolhido) return null;

  return String(templateEscolhido)
    .replace(/\{numero\}/gi, num)
    .replace(/\{mb\}/gi, String(mb))
    .replace(/\{valor\}/gi, String(vNum));
}

// ===== IA GROQ (OPCIONAL) =====
const GROQ_API_KEY = process.env.GROQ_API_KEY || (() => {
  try {
    return fs.readFileSync(path.join(__dirname, 'groq_key.txt'), 'utf8').trim();
  } catch (_) {
    return '';
  }
})();
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';

async function responderComIA(emp, textoCliente) {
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
        temperature: 0.3,
        max_tokens: 350,
        messages: [
          {
            role: 'system',
            content: `Responde sempre curto, simpático e direto em português. Ajuda clientes da empresa "${emp.nomeEmpresa}" com os pacotes da tabela abaixo e pagamentos (${emp.pagamentoInfo}).`
          },
          { role: 'system', content: menuPacotesEmp(emp) },
          { role: 'user', content: String(textoCliente || '').slice(0, 400) }
        ]
      })
    });
    if (!r.ok) return null;
    const j = await r.json();
    const out = j?.choices?.[0]?.message?.content;
    return out ? out.trim() : null;
  } catch (_) {
    return null;
  }
}

// ===== PARSING DE COMPROVATIVOS =====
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

function extrairValorEmp(emp, texto) {
  const isolado = String(texto || '').trim().match(/^(\d{1,5})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) {
    const valor = Number(isolado[1]);
    if (obterPacoteEmp(emp, valor)) return valor;
  }
  const valSms = extrairValorTransferidoSMS(texto);
  if (valSms !== null && obterPacoteEmp(emp, valSms)) return valSms;

  const encontrados = [...String(texto || '').matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) {
    const valor = Math.round(Number(item[1].replace(',', '.')));
    if (obterPacoteEmp(emp, valor)) return valor;
  }
  return null;
}

function extrairQualquerValorMT(texto) {
  const valSms = extrairValorTransferidoSMS(texto);
  if (valSms !== null) return valSms;
  const encontrados = [...String(texto || '').matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) return Math.round(Number(item[1].replace(',', '.')));
  const isolado = String(texto || '').trim().match(/^(\d{1,5})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) return Number(isolado[1]);
  return null;
}

function normalizarReferencia(ref) {
  if (!ref) return null;
  return String(ref).toUpperCase().trim().replace(/\s+/g, '').replace(/\.+$/g, '');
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
    if (['TRANSFERISTE', 'CONFIRMADO', 'CONTINUA', 'TRANSFERIR', 'M-PESA', 'E-MOLA', 'EMOLA', 'VODACOM', 'MOVITEL', 'MARQUES'].includes(cod)) continue;
    const temLetra = (cod.match(/[A-Z]/g) || []).length;
    const temNumero = (cod.match(/\d/g) || []).length;
    if (temLetra >= 2 && temNumero >= 2) return cod;
  }
  return null;
}

function pareceComprovativo(texto) {
  if (encontrarReferencia(texto)) return true;
  if (extrairQualquerValorMT(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(String(texto || ''))) {
    return true;
  }
  return false;
}

// ===== BLOCO COMPLETO BASEADO NO INDEX (67).JS (ISOLADO POR EMPRESA) =====
function registarCompraRanking(emp, chatId, valor, mb, nome) {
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
  try { cat = obterPacote(emp, valor) ? obterPacote(emp, valor).categoria : ''; } catch (e) {}
  if (cat === 'Diario' || cat === 'Cambio') ranking[chatId].totalMBDiario += mb;
  ranking[chatId].ultimaCompra = new Date().toISOString();
  if (nome) ranking[chatId].nome = nome;
  guardarJSON('ranking.json', ranking);
  return ranking[chatId];
}
function posicaoRanking(emp, chatId) {
  const lista = Object.entries(ranking).sort((a, b) => b[1].totalMB - a[1].totalMB);
  const idx = lista.findIndex(([id]) => id === chatId);
  return idx >= 0 ? idx + 1 : lista.length + 1;
}
async function textoRanking(emp, chatId, mbCompraAtual) {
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
      const ussd = getUSSDCaminho(emp, p.valor, p.numeroDestino, p.mb);
      if (ussd) linhaUSSD = `\n📞 Caminho: ${ussd}`;
    }
    txt += `${i + 1}. 👤 Para: ${num}\n💰 ${p.valor}MT - ${descreverPacote(emp, p.valor, p.mb)}\n🔐 Ref: ${p.referencia || 'sem ref'}\n📌 Estado: ${p.estado}${p.faltaMB ? `\n⏳ Falta ativar: ${formatarMegasMB(p.faltaMB)}` : ''}${linhaUSSD}\n\n`;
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
async function textoTop1(emp, ) {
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
function registarVendaDia(emp, valor, mb) {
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
function extrairValor(emp, texto) {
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
  if (extrairValor(emp, texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(texto)) return true;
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
  const caminhoUSSD = getUSSDCaminho(emp, valorPacote, numero, megas);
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
      !['Mensal', 'Semanal'].includes(obterPacote(emp, pedido.valor)?.categoria) &&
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

async function finalizarPedido(emp, chatId, numeros) {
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
      registarVendaDia(emp, pedido.valor, faltaMB);
      let lucroResto = somarLucro(emp, pedido.valor, faltaMB);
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
      registarVendaDia(emp, pedido.valor, temAgora);
      let lucroParc = somarLucro(emp, pedido.valor, temAgora);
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
        registarVendaDia(emp, pedido.valor, dedMelhoria.temMB);
        let lucroParcial = somarLucro(emp, pedido.valor, dedMelhoria.temMB);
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
    const pacote = obterPacote(emp, pedido.valor);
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
    registarCompraRanking(emp, chatId, pedido.valor, mbTotalPacote, nomeCliente);
    registarVendaDia(emp, pedido.valor, mbTotalPacote);
    let lucroVenda = somarLucro(emp, pedido.valor, mbTotalPacote);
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
        descreverPacote(emp, pedido.valor, mbTotalPacote) +
        '\n📲 Destinatarios:\n' +
        numeros.map((n, i) => n + ' ' + formatarMB(distribuicaoMB[i])).join('\n') +
        textoSaldo +
        textoFixoPergunta +
        '\n\nObrigado por escolher a PlayNet MZ ❤️'
    );
    await client.sendMessage(chatId, await textoRanking(emp, chatId, mbTotalPacote));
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
    valor = extrairValor(emp, textoOriginal);
    if (valor === null) valor = extrairQualquerValorMT(textoOriginal);
    if (valor === null || !obterPacote(emp, valor)) {
      await message.reply(`❌ Falta o valor ou valor inválido!\n\nUsa assim:\n!enviar para ${numero} 28\n!enviar para ${numero} 196 (7GB)\nTabela diária: 28, 56, 84, 112, 140, 168, 196, 224, 252, 280 (ou câmbio a partir de 3 MT).`);
      return;
    }
    mbPedido = resolverMBParaUSSD(valor);
  }
  const refManual = `MAN${Date.now()}`;
  if (PACOTES_SALDO_VALORES.includes(Number(valor))) {
    const custoSaldo = CUSTO_SALDO[valor] !== undefined ? CUSTO_SALDO[valor] : Number(valor);
    if (stockSaldo.saldoMT < custoSaldo) {
      await message.reply(`❌ *SEM SALDO!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(emp, valor, mbPedido)}\n💰 Precisa: ${custoSaldo}MT saldo\n💰 Tens: ${stockSaldo.saldoMT}MT saldo\n\nMete saldo: !mete saldo ${custoSaldo - stockSaldo.saldoMT}`);
      return;
    }
    stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT - custoSaldo) * 100) / 100;
    guardarJSON('stock_saldo.json', stockSaldo);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    const ussdManual2 = getUSSDCaminho(emp, valor, numero, mbPedido);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(emp, valor, mbPedido);
      const lucroVenda = somarLucro(emp, valor, mbPedido);
      await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(emp, valor, mbPedido)}${ussdManual2 ? `\n📞 Caminho: ${ussdManual2}` : ''}`);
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
    const ussdManual = getUSSDCaminho(emp, valor, numero, mbPedido);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(emp, valor, mbPedido);
      let lucroVenda = somarLucro(emp, valor, mbPedido);
      await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(emp, valor, mbPedido)}${ussdManual ? `\n📞 Caminho: ${ussdManual}` : ''}`);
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
    registarVendaDia(emp, valor, ativadoMB);
    let lucroVenda = somarLucro(emp, valor, ativadoMB);
    await message.reply(`✅ *PARCIAL ENVIADO!*\n\n📲 Para: ${numero}\n✅ Enviado: *${ativadoGB}GB*\n⏳ Falta: *${faltaGB}GB*`);
    await notificarVendaComLucro(valor, ativadoMB, lucroVenda, numero);
    return;
  }
  await message.reply(`❌ *SEM STOCK!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(emp, valor, mbPedido)}\n📶 Tens: 0GB\n\nMete stock primeiro: !mete megas 10`);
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
    await finalizarPedido(emp, chatId, [p.numeroDestino]);
    await esperar(2000);
    const depois = pedidos[chatId];
    if (depois && depois.estado === 'concluido') {
      ativados++;
      try {
        await client.sendMessage(chatId, `✅ *JÁ ESTÁ!* 🎉\n\n📦 Pacote: ${descreverPacote(emp, p.valor, depois.mb)}\n📲 Para: ${p.numeroDestino}\n\nJá podes usar. Obrigado por escolher a PlayNet MZ ❤️`);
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
    categoria: obterPacote(emp, valor).categoria,
    mb: mbResolvido !== null ? mbResolvido : obterPacote(emp, valor).mb,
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
    await finalizarPedido(emp, chatId, destinosA);
    return true;
  }
  await message.reply(
    '📥 Pedido recebido com sucesso!\n\n💰 Valor recebido: ' +
      valor +
      'MT\n📦 Internet: ' +
      descreverPacote(emp, valor, pedidos[chatId].mb) +
      '\n📅 Categoria: ' +
      obterPacote(emp, valor).categoria +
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
      categoria: obterPacote(emp, pacoteSugerido).categoria,
      mb: mbPacote !== null ? mbPacote : obterPacote(emp, pacoteSugerido).mb,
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
      await finalizarPedido(emp, chatId, destinosT);
      return true;
    }
    if (saldoUsado > 0) {
      await message.reply(
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n💳 Usaste do saldo: ${saldoUsado}MT\n💰 Total: ${total}MT\n📦 Vais receber: ${descreverPacote(emp, pacoteSugerido, pedidos[chatId].mb)}${
          troco > 0 ? `\n💳 Troco guardado: ${troco}MT` : `\n💳 Saldo usado todo, ficou 0MT`
        }\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
      );
    } else {
      await message.reply(
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n📦 Vais receber: ${descreverPacote(emp, pacoteSugerido, pedidos[chatId].mb)}\n💳 Troco guardado: ${troco}MT\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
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

async function registarPedido(emp, message, valor, referencia = null) {
  const chatId = message.from;
  if (!obterPacote(emp, valor)) return false;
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

function respostaConversa(emp, texto) {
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
    return menuPacotes(emp);
  }
  if (msg.includes('movitel')) {
    return 'Desculpa, Movitel não temos no momento. Só Vodacom. Queres ver os pacotes Vodacom? Digita MEGAS';
  }
  if (msg === 'megas' || msg === 'menu' || msg === 'preços' || msg === 'precos' || msg === 'pacotes') {
    return menuPacotes(emp);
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
        await message.reply(menuPacotes(emp));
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
        await message.reply(`💰 Pagaste mais: ${valNovo}MT\n💰 Total agora: ${totalNovo}MT\n\nCom esse total dá para: ${descreverPacote(emp, pacNovo)}\nTroco guardado: ${totalNovo - pacNovo}MT\n\nQueres receber esse? Responde SIM ou NÃO`);
        return;
      }
      const p = aguardandoValorErrado[chatId];
      await message.reply(`Ainda estás à espera de responder:\nQueres receber ${descreverPacote(emp, p.pacoteSugerido)}? Responde SIM ou NÃO`);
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
      if (valorUsar && obterPacote(emp, valorUsar)) {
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
          categoria: obterPacote(emp, valorUsar).categoria,
          mb: mbUsar !== null ? mbUsar : obterPacote(emp, valorUsar).mb,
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
          await finalizarPedido(emp, chatId, destinosS);
          return;
        }
        await message.reply(`✅ *A USAR SALDO!*\n\n💰 Pacote: ${descreverPacote(emp, valorUsar, pedidos[chatId].mb)}\n💳 Tirado do teu saldo: ${valorUsar}MT\n💳 Ficou no saldo: ${obterSaldo(chatId)}MT\n\n📲 Agora envia o número de destino.`);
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
      await message.reply(`🏆 *TEU RANKING:*\n🛒 Compras: ${r.compras}\n📦 Total: ${formatarMB(r.totalMB)}\n💰 Total gasto: ${r.totalMT}MT\n🏅 Posição: ${posicaoRanking(emp, chatId)}º lugar!`);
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
        await finalizarPedido(emp, chatId, _novos);
        return;
      }
      await message.reply(`✅ Já tenho o teu número ${pedidoPendente.numeroDestino}. Estou a tratar da ativação, não precisas mandar de novo. ⏳`);
      return;
    }

    if (pedidoPendente && pedidoPendente.estado === 'aguardando_numeros') {
      if (fixos[chatId] && fixos[chatId].numeroFixo && !extrairNumeros(texto).length) {
        const numFixo = fixos[chatId].numeroFixo;
        await finalizarPedido(emp, chatId, [numFixo]);
        return;
      }
      const numeros = extrairNumeros(texto);
      if (numeros.length > 0) {
        pedidoPendente.numeroDestino = numeros[0];
        guardarJSON('pedidos.json', pedidos);
        await finalizarPedido(emp, chatId, numeros);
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

    const valorTabela = extrairValor(emp, texto);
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
            await message.reply(`💰 Pagaste: ${qualquerValor}MT\n💳 Saldo: ${saldoAtual}MT\n💰 Total: ${total}MT\n\nCom esse total dá para: ${descreverPacote(emp, pacoteSugerido)}\nTroco guardado: ${total - pacoteSugerido}MT\n\nQueres receber esse? Responde SIM ou NÃO`);
            return;
          }
        }
      }

      if (valorTabela === null && qualquerValor !== null && referencia) {
        const pacoteSugerido = pacoteMaisProximoAbaixo(qualquerValor);
        if (pacoteSugerido) {
          if (qualquerValor === pacoteSugerido) {
            await registarPedido(emp, message, qualquerValor, referencia);
            return;
          }
          aguardandoValorErrado[chatId] = {
            message,
            valorEnviado: qualquerValor,
            pacoteSugerido,
            referencia,
            saldoUsado: 0
          };
          await message.reply(`💰 Pagaste: ${qualquerValor}MT\n\nO mais próximo é: ${descreverPacote(emp, pacoteSugerido)}\n\nQueres receber esse? Responde SIM ou NÃO`);
          return;
        }
        await message.reply(`💰 Pagaste: ${qualquerValor}MT mas o valor mínimo é 3 MT.\nDigita MEGAS para ver os pacotes.`);
        return;
      }

      if (valorTabela !== null) {
        await registarPedido(emp, message, valorTabela, referencia);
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
      await message.reply(`✅ *Escolheste: ${descreverPacote(emp, chaveDireta)}*\n\n🛒 *Para comprar, é só 2 passos:*\n\n1️⃣ PAGA:\nM-Pesa: *850264962*\neMola: *874423005*\nNome: Marques Sergio Cumaio\n\n2️⃣ MANDA COMPROVATIVO aqui + o número que vai receber.`);
      return;
    }

    const resp = respostaConversa(emp, texto);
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
    const caminhoFinal = caminho || getUSSDCaminho(emp, valorPacote, numero, mbFinal);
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



// ===== SERVIDOR HTTP + PAINEL =====
const app = express();
app.use(express.json({ limit: '1mb' }));

const SESSAO_COOKIE_NAME = 'playnet_painel_sessao';
const sessoesPainel = new Map();
const DURACAO_SESSAO_MS = 1000 * 60 * 60 * 24 * 30;

function lerCookies(req) {
  const header = String(req.headers.cookie || '');
  const out = {};
  for (const parte of header.split(';')) {
    const idx = parte.indexOf('=');
    if (idx > 0) {
      out[parte.slice(0, idx).trim()] = decodeURIComponent(parte.slice(idx + 1).trim());
    }
  }
  return out;
}

function criarSessaoPainel(res) {
  const sid = crypto.randomBytes(32).toString('hex');
  sessoesPainel.set(sid, { expiraEm: Date.now() + DURACAO_SESSAO_MS });
  const attrs = [
    `${SESSAO_COOKIE_NAME}=${encodeURIComponent(sid)}`,
    'Path=/',
    `Max-Age=${Math.floor(DURACAO_SESSAO_MS / 1000)}`,
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (String(process.env.RENDER_EXTERNAL_URL || '').startsWith('https')) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function sessaoPainelValida(req) {
  const sid = lerCookies(req)[SESSAO_COOKIE_NAME];
  if (!sid) return false;
  const s = sessoesPainel.get(sid);
  if (!s || Date.now() > s.expiraEm) {
    sessoesPainel.delete(sid);
    return false;
  }
  s.expiraEm = Date.now() + DURACAO_SESSAO_MS;
  return true;
}

function validarAcessoPainel(req, res, next) {
  if (sessaoPainelValida(req)) return next();
  const esperado = String(process.env.PANEL_ADMIN_TOKEN || '');
  const recebido = String(req.headers['x-admin-key'] || '');
  if (!esperado) {
    return res.status(503).json({ resposta: 'Configura PANEL_ADMIN_TOKEN nas variáveis de ambiente.' });
  }
  const a = Buffer.from(esperado);
  const b = Buffer.from(recebido);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ resposta: 'Acesso negado. Token inválido.' });
  }
  criarSessaoPainel(res);
  next();
}

function compararTokenSeguro(esperado, recebido) {
  const a = Buffer.from(String(esperado || ''));
  const b = Buffer.from(String(recebido || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

function resolverEmpresaDoTokenAux(req) {
  const recebido = String(req.headers['x-aux-token'] || req.headers.authorization || '')
    .replace(/^Bearer\s+/i, '').trim();
  if (!recebido) return null;

  let mapa = {};
  try {
    mapa = JSON.parse(process.env.AUX_DEVICE_TOKENS || '{}');
    if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) mapa = {};
  } catch (e) {
    console.error('AUX_DEVICE_TOKENS inválido: deve conter um objeto JSON.');
    return null;
  }

  let empresaId = null;
  for (const [tokenConfigurado, idConfigurado] of Object.entries(mapa)) {
    if (compararTokenSeguro(tokenConfigurado, recebido)) {
      empresaId = String(idConfigurado || '').trim();
      break;
    }
  }

  if (!empresaId && compararTokenSeguro(process.env.AUX_API_TOKEN, recebido)) {
    empresaId = String(process.env.AUX_DEFAULT_EMPRESA_ID || '').trim();
  }
  if (empresaId) {
    return obterEmpresaPorId(empresaId, false) || null;
  }

  for (const [idEmp, dadosEmp] of Object.entries(empresasStore)) {
    if (idEmp === '_ativa' || !dadosEmp || typeof dadosEmp !== 'object') continue;
    if (dadosEmp.auxToken && compararTokenSeguro(dadosEmp.auxToken, recebido)) {
      return obterEmpresaPorId(idEmp, false) || null;
    }
  }
  return null;
}

function exigirTokenAux(req, res, next) {
  const emp = resolverEmpresaDoTokenAux(req);
  if (!emp) {
    return res.status(401).json({
      ok: false,
      erro: 'Token auxiliar inválido ou sem empresa associada.'
    });
  }
  req.empresaAux = emp;
  next();
}

app.get('/', (req, res) => {
  const painelLocal = path.join(__dirname, 'painel.html');
  if (fs.existsSync(painelLocal)) return res.sendFile(painelLocal);
  return res.status(200).send('<h1>Playnet MZ Aluguer Multi-Empresa Online</h1>');
});

app.get('/alugar', (req, res) => {
  const painelLocal = path.join(__dirname, 'painel.html');
  if (fs.existsSync(painelLocal)) return res.sendFile(painelLocal);
  return res.status(404).send('painel.html não encontrado.');
});

app.post('/api/painel/:id/regenerar-token', (req, res) => {
  const emp = obterEmpresaPorId(String(req.params.id || '').trim(), false);
  if (!emp) return res.status(404).json({ ok: false, erro: 'Conta não encontrada.' });
  const senhaReq = String(req.body?.senha || '');
  if (emp.senha && senhaReq !== emp.senha) {
    return res.status(401).json({ ok: false, erro: 'Senha incorreta.' });
  }
  emp.auxToken = 'aux_' + crypto.randomBytes(16).toString('hex');
  persistirEmpresas();
  return res.json(montarPayloadPainelCliente(emp));
});

app.get('/api/painel/:id/historico', (req, res) => {
  const emp = obterEmpresaPorId(String(req.params.id || '').trim(), false);
  if (!emp) return res.status(404).json({ ok: false, erro: 'Conta não encontrada.' });
  return res.json({
    ok: true,
    historico: (emp.historicoAux || []).slice(-50).reverse(),
    recebidos: Object.values(emp.recebidos || {}).slice(-30).reverse(),
    clientes: Object.values(emp.clientes || {}).slice(-50).reverse(),
    ranking: Object.entries(emp.ranking || {})
      .sort((a, b) => Number(b[1].totalMB || 0) - Number(a[1].totalMB || 0))
      .slice(0, 20)
      .map(([chatId, r]) => ({ chatId, cliente: rotuloClienteEmp(emp, chatId), ...r }))
  });
});

app.post('/api/painel/login', (req, res) => {
  const esperado = String(process.env.PANEL_ADMIN_TOKEN || '');
  const recebido = String(req.body?.token || req.headers['x-admin-key'] || '');
  if (!esperado) {
    return res.status(503).json({ ok: false, erro: 'Configura PANEL_ADMIN_TOKEN nas variáveis de ambiente.' });
  }
  const a = Buffer.from(esperado);
  const b = Buffer.from(recebido);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ ok: false, erro: 'Token inválido.' });
  }
  criarSessaoPainel(res);
  return res.json({ ok: true });
});

app.post('/api/painel/logout', (req, res) => {
  const sid = lerCookies(req)[SESSAO_COOKIE_NAME];
  if (sid) sessoesPainel.delete(sid);
  res.setHeader('Set-Cookie', `${SESSAO_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`);
  return res.json({ ok: true });
});

function atualizarDadosPagamentoEmp(emp, b) {
  if (b.nome !== undefined && String(b.nome).trim()) {
    emp.nomeLojista = String(b.nome).trim().slice(0, 60);
  }
  if (b.nomeLojista !== undefined && String(b.nomeLojista).trim()) {
    emp.nomeLojista = String(b.nomeLojista).trim().slice(0, 60);
  }
  const lojaVal = b.nomeLoja || b.nome_loja;
  if (lojaVal !== undefined && String(lojaVal).trim()) {
    emp.nomeEmpresa = String(lojaVal).trim().slice(0, 60);
  }
  if (b.beneficiario !== undefined) {
    emp.beneficiario = String(b.beneficiario).trim().slice(0, 80);
  }
  if (b.mpesa !== undefined) {
    emp.mpesa = String(b.mpesa).trim().slice(0, 40);
  }
  if (b.emola !== undefined) {
    emp.emola = String(b.emola).trim().slice(0, 40);
  }
  if (b.senha !== undefined && String(b.senha)) {
    emp.senha = String(b.senha);
  }
  if (b.mensagemBoasVindas !== undefined) {
    emp.mensagemBoasVindas = String(b.mensagemBoasVindas).trim().slice(0, 300);
  }
  const telNorm = normalizarNumeroMocambique(b.telefone || b.whatsapp || '');
  if (telNorm) {
    emp.numeroWhatsApp = telNorm;
    emp.contactosTexto = telNorm;
  }
  if (emp.mpesa || emp.emola || emp.beneficiario) {
    const partes = [];
    if (emp.mpesa) partes.push('M-Pesa: ' + emp.mpesa);
    if (emp.emola) partes.push('e-Mola: ' + emp.emola);
    if (emp.beneficiario) partes.push('(' + emp.beneficiario + ')');
    emp.pagamentoInfo = partes.join(' / ');
  }
}

app.post('/api/criar-conta', (req, res) => {
  const b = req.body || {};
  const telNorm = normalizarNumeroMocambique(b.telefone || b.whatsapp || '');
  const idSolicitado = b.id || b.empresaId;
  const idConta = idSolicitado ? normalizarIdConta(idSolicitado) : (telNorm || ('PLAY-' + Math.floor(1000 + Math.random() * 9000)));
  const emp = obterEmpresaPorId(idConta, true);
  atualizarDadosPagamentoEmp(emp, b);
  if (!emp.testeExpiraEm) {
    emp.testeExpiraEm = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  }
  persistirEmpresas();
  const sessao = obterOuAlocarSlotParaSessao(emp.id);
  if (!sessao.qr && sessao.estado !== 'Online') {
    iniciarClienteSessao(sessao, false).catch(() => {});
  }
  return res.json(montarPayloadPainelCliente(emp));
});

app.get('/api/painel/:id', (req, res) => {
  const idRaw = String(req.params.id || '').trim();
  const emp = obterEmpresaPorId(idRaw, false);
  if (!emp) {
    return res.status(404).json({ ok: false, encontrada: false, erro: 'Conta não encontrada.', resposta: 'Conta não encontrada.' });
  }
  const senhaReq = String(req.query?.senha || req.headers['x-conta-senha'] || '');
  if (emp.senha && senhaReq && senhaReq !== emp.senha) {
    return res.status(401).json({ ok: false, erro: 'Senha da conta incorreta.' });
  }
  return res.json(montarPayloadPainelCliente(emp));
});

app.put('/api/painel/:id', (req, res) => {
  const idRaw = String(req.params.id || '').trim();
  const emp = obterEmpresaPorId(idRaw, false);
  if (!emp) {
    return res.status(404).json({ ok: false, erro: 'Conta não encontrada.' });
  }
  const b = req.body || {};
  atualizarDadosPagamentoEmp(emp, b);

  if (b.tabelaTexto !== undefined && String(b.tabelaTexto).trim()) {
    try {
      aplicarConfigTabelaEmp(emp, String(b.tabelaTexto));
    } catch (e) {
      return res.status(400).json({ ok: false, erro: e.message });
    }
  }

  if (b.caminhosUssd && typeof b.caminhosUssd === 'object') {
    emp.caminhosUssd = { ...(emp.caminhosUssd || {}), ...b.caminhosUssd };
    for (const [chave, tpl] of Object.entries(emp.caminhosUssd)) {
      const mPreco = String(chave).match(/:(\d+)$/);
      if (mPreco && String(tpl || '').trim()) {
        emp.ussdCaminhos.porPreco[mPreco[1]] = String(tpl).trim();
      }
    }
  }

  persistirEmpresas();
  return res.json(montarPayloadPainelCliente(emp));
});

app.get('/api/tempo-restante/:id', (req, res) => {
  const idRaw = String(req.params.id || '').trim();
  const emp = obterEmpresaPorId(idRaw, false);
  if (!emp) {
    return res.status(404).json({ ok: false, encontrada: false, resposta: 'Conta não encontrada.' });
  }
  return res.json(montarPayloadPainelCliente(emp));
});

app.get('/qr', async (req, res) => {
  const idSolicitado = req.query?.id ? normalizarIdConta(req.query.id) : null;
  let sessao = idSolicitado ? encontrarSessaoPorEmpresa(idSolicitado) : null;

  if (!sessao && idSolicitado) {
    sessao = obterOuAlocarSlotParaSessao(idSolicitado);
    if (!sessao.qr && sessao.estado !== 'Online') {
      iniciarClienteSessao(sessao, false).catch(() => {});
    }
  } else if (!sessao) {
    sessao = garantirSlotDisponivelParaQR();
  }

  const emp = sessao ? obterEmpresaPorId(sessao.empresaId, true) : null;
  const sessoesAtivas = [...sessoesWA.values()].filter(s => s.estado === 'Online').length;

  if (!sessao || !sessao.qr) {
    return res.json({
      ok: true,
      qr: null,
      qrDataUrl: null,
      slotId: sessao ? sessao.slotId : null,
      empresaId: emp ? emp.id : null,
      estado: sessao ? sessao.estado : 'A preparar QR...',
      codigoPareamento: sessao ? sessao.codigoPareamento : null,
      telefonePareamento: sessao ? sessao.telefonePareamento : null,
      sessoesOnline: sessoesAtivas,
      maxSessoes: MAX_SESSOES,
      mensagem: sessao && sessao.estado === 'Online'
        ? `Slot ${sessao.slotId} conectado em ${emp.nomeEmpresa} (${sessao.numeroWhatsApp || emp.id}).`
        : `A preparar QR Code no slot ${sessao ? sessao.slotId : 'livre'} (${sessoesAtivas}/${MAX_SESSOES} WhatsApps online).`
    });
  }

  try {
    const qrDataUrl = await qrcode.toDataURL(sessao.qr);
    return res.json({
      ok: true,
      qrDataUrl,
      qr: sessao.qr,
      slotId: sessao.slotId,
      empresaId: emp ? emp.id : sessao.empresaId,
      estado: sessao.estado,
      codigoPareamento: sessao.codigoPareamento || null,
      telefonePareamento: sessao.telefonePareamento || null,
      sessoesOnline: sessoesAtivas,
      maxSessoes: MAX_SESSOES
    });
  } catch (_) {
    return res.json({
      ok: true,
      qr: sessao.qr,
      slotId: sessao.slotId,
      empresaId: emp ? emp.id : sessao.empresaId,
      estado: sessao.estado,
      codigoPareamento: sessao.codigoPareamento || null,
      telefonePareamento: sessao.telefonePareamento || null,
      sessoesOnline: sessoesAtivas,
      maxSessoes: MAX_SESSOES
    });
  }
});

app.post('/api/whatsapp/codigo-pareamento', async (req, res) => {
  try {
    const b = req.body || {};
    const telefone = b.telefone || b.phone || b.numero || '';
    const phoneNorm = formatarTelefoneParaPareamento(telefone);
    if (!phoneNorm) {
      return res.status(400).json({
        ok: false,
        erro: 'Introduz um número válido com indicativo do país (ex: 258841234567).'
      });
    }

    const empresaAlvo = b.empresaId ? normalizarIdConta(b.empresaId) : phoneNorm;
    const emp = obterEmpresaPorId(empresaAlvo, true);
    if (!emp.numeroWhatsApp) emp.numeroWhatsApp = phoneNorm;
    persistirEmpresas();

    const sessao = obterOuAlocarSlotParaSessao(empresaAlvo);
    if (b.limparSessao) {
      await iniciarClienteSessao(sessao, true, { aguardarCodigo: true, telefone: phoneNorm });
    } else if (!sessao.client) {
      await iniciarClienteSessao(sessao, false, { aguardarCodigo: true, telefone: phoneNorm });
    }

    const infoCodigo = await solicitarCodigoPareamentoSessao(sessao, phoneNorm);
    return res.json({
      ok: true,
      codigo: infoCodigo.codigo,
      telefone: infoCodigo.telefone,
      slotId: sessao.slotId,
      empresaId: emp.id,
      estado: sessao.estado,
      mensagem: `Código ${infoCodigo.codigo} gerado para +${infoCodigo.telefone}.`
    });
  } catch (e) {
    return res.status(400).json({
      ok: false,
      erro: e.message || 'Não foi possível gerar o código de pareamento.'
    });
  }
});

app.post('/api/whatsapp/novo-qr', async (req, res) => {
  try {
    const b = req.body || {};
    const empresaAlvo = b.empresaId ? normalizarIdConta(b.empresaId) : null;
    const sessao = obterOuAlocarSlotParaSessao(empresaAlvo);
    await iniciarClienteSessao(sessao, b.limparSessao !== false);
    const emp = obterEmpresaPorId(sessao.empresaId, true);
    return res.json({
      ok: true,
      slotId: sessao.slotId,
      empresaId: emp.id,
      mensagem: `Novo QR solicitado para ${emp.id} (${sessao.slotId}).`
    });
  } catch (e) {
    return res.status(500).json({ ok: false, erro: 'Erro ao gerar novo QR: ' + e.message });
  }
});

app.post('/api/whatsapp/reativar', validarAcessoPainel, async (req, res) => {
  try {
    const b = req.body || {};
    const empresaAlvo = b.proximoEmpresaId || b.empresaId || null;
    const sessao = obterOuAlocarSlotParaSessao(empresaAlvo);
    await iniciarClienteSessao(sessao, b.limparSessao !== false);
    return res.json({
      ok: true,
      slotId: sessao.slotId,
      empresaId: sessao.empresaId,
      mensagem: `Sessão ${sessao.slotId} a gerar novo QR Code...`
    });
  } catch (e) {
    return res.status(500).json({ ok: false, resposta: 'Erro ao gerar novo QR: ' + e.message });
  }
});

function resolverEmpresaDaRequisicao(req) {
  if (req.empresaAux) return req.empresaAux;
  const idExplicit = req.query?.empresaId || req.body?.empresaId || req.headers['x-empresa-id'];
  if (idExplicit) {
    return obterEmpresaPorId(idExplicit, true);
  }
  const primeiraOnline = [...sessoesWA.values()].find(s => s.estado === 'Online');
  if (primeiraOnline) return obterEmpresaPorId(primeiraOnline.empresaId, true);
  const keys = Object.keys(empresasStore).filter(k => k !== '_ativa');
  return obterEmpresaPorId(keys[0] || 'SLOT-01', true);
}

app.get('/status', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const sessaoEmp = encontrarSessaoPorEmpresa(emp.id);
  const sessoesResumo = [...sessoesWA.values()].map(s => {
    const e = obterEmpresaPorId(s.empresaId, true);
    return {
      slotId: s.slotId,
      empresaId: e.id,
      nomeEmpresa: e.nomeEmpresa,
      numeroWhatsApp: s.numeroWhatsApp || e.numeroWhatsApp || '',
      estado: s.estado,
      temQR: Boolean(s.qr),
      codigoPareamento: s.codigoPareamento || null
    };
  });

  const empresasResumo = Object.keys(empresasStore)
    .filter(k => k !== '_ativa')
    .map(k => ({
      id: k,
      nomeEmpresa: empresasStore[k]?.nomeEmpresa || k,
      numeroWhatsApp: empresasStore[k]?.numeroWhatsApp || '',
      totalClientes: Object.keys(empresasStore[k]?.clientes || {}).length
    }));

  res.json({
    estado: sessaoEmp ? sessaoEmp.estado : (sessoesResumo.some(s => s.estado === 'Online') ? 'Online' : 'A aguardar leitura do QR Code'),
    sessoesOnline: sessoesResumo.filter(s => s.estado === 'Online').length,
    maxSessoes: MAX_SESSOES,
    sessoes: sessoesResumo,
    empresas: empresasResumo,
    empresaAtiva: {
      id: emp.id,
      nomeEmpresa: emp.nomeEmpresa,
      numeroWhatsApp: emp.numeroWhatsApp || '',
      contactosTexto: emp.contactosTexto,
      pagamentoInfo: emp.pagamentoInfo,
      precoDiarioUnitario: emp.precoDiarioUnitario,
      custoGbBase: emp.custoGbBase,
      totalClientes: Object.keys(emp.clientes || {}).length
    },
    megasMB: emp.stockMegasMB || 0,
    saldoMT: emp.saldoMT || 0,
    lucroTotal: emp.lucroTotal || 0,
    sim1Usadas: contarSIM1Emp(emp),
    sim1Limite: LIMITE_SIM1,
    transacoesCartao: contarSIM1Emp(emp),
    termuxFila: emp.auxQueue.length,
    termuxAtivos: Object.keys(emp.auxJobs).length,
    termuxUltimoContacto: emp.lastAuxSeen || null,
    numeroDono: NUMERO_DONO
  });
});

app.post('/api/empresa', validarAcessoPainel, (req, res) => {
  const b = req.body || {};
  const emp = obterEmpresaPorId(b.id || b.empresaId || 'SLOT-01', true);
  if (b.nomeEmpresa !== undefined && String(b.nomeEmpresa).trim()) {
    emp.nomeEmpresa = String(b.nomeEmpresa).trim().slice(0, 60);
  }
  if (b.contactosTexto !== undefined && String(b.contactosTexto).trim()) {
    emp.contactosTexto = String(b.contactosTexto).trim().slice(0, 100);
  }
  if (b.pagamentoInfo !== undefined && String(b.pagamentoInfo).trim()) {
    emp.pagamentoInfo = String(b.pagamentoInfo).trim().slice(0, 160);
  }
  if (b.precoDiarioUnitario !== undefined && Number(b.precoDiarioUnitario) > 0) {
    const novoUnit = Number(b.precoDiarioUnitario);
    emp.precoDiarioUnitario = novoUnit;
    const outros = (emp.produtos || []).filter(p => p.categoria !== 'Diário');
    emp.produtos = [...pacotesDiariosPadrao(novoUnit), ...outros];
  }
  if (b.custoGbBase !== undefined && Number(b.custoGbBase) >= 0) {
    emp.custoGbBase = Number(b.custoGbBase);
  }
  persistirEmpresas();
  res.json({ ok: true, empresa: emp, produtos: emp.produtos, ussdCaminhos: emp.ussdCaminhos });
});

app.post('/api/tabela', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  try {
    const info = aplicarConfigTabelaEmp(emp, req.body?.tabela || '');
    res.json({ ok: true, info, produtos: emp.produtos, tabelaRaw: emp.tabelaRaw });
  } catch (e) {
    res.status(400).json({ ok: false, resposta: e.message });
  }
});

app.get('/api/ussd', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  res.json({ ussdCaminhos: emp.ussdCaminhos, produtos: emp.produtos });
});

app.post('/api/ussd', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const b = req.body || {};
  emp.ussdCaminhos = {
    diario: USSD_DIARIO_TEMPLATE,
    semanal: String(b.semanal || emp.ussdCaminhos.semanal || '').trim(),
    mensal: String(b.mensal || emp.ussdCaminhos.mensal || '').trim(),
    chamadas: String(b.chamadas || emp.ussdCaminhos.chamadas || '').trim(),
    porPreco: b.porPreco && typeof b.porPreco === 'object' ? b.porPreco : (emp.ussdCaminhos.porPreco || {})
  };
  persistirEmpresas();
  res.json({ ok: true, ussdCaminhos: emp.ussdCaminhos });
});

app.get('/logs', validarAcessoPainel, (req, res) => {
  res.json({ logs: logsBuffer });
});

app.get('/api/precos', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  res.json({
    produtos: emp.produtos,
    tabelaRaw: emp.tabelaRaw,
    ussdCaminhos: emp.ussdCaminhos,
    precoDiarioUnitario: emp.precoDiarioUnitario
  });
});

app.put('/api/precos', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const id = String(req.body?.id || '').trim();
  const prod = (emp.produtos || []).find(p => p.id === id);
  if (!prod) return res.status(400).json({ resposta: 'Pacote não encontrado.' });

  if (req.body?.preco !== undefined && Number(req.body.preco) > 0) {
    prod.preco = Number(req.body.preco);
  }
  if (req.body?.mb !== undefined && Number(req.body.mb) >= 0) {
    prod.mb = Number(req.body.mb);
  }
  if (!prod.ussdFixo && req.body?.ussdCaminho !== undefined) {
    emp.ussdCaminhos.porPreco[String(prod.preco)] = String(req.body.ussdCaminho || '').trim();
  }
  persistirEmpresas();
  return res.json({ ok: true, resposta: 'Pacote atualizado.', produtos: emp.produtos, ussdCaminhos: emp.ussdCaminhos });
});

app.post('/api/produtos', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const b = req.body || {};
  const categoria = String(b.categoria || 'Mensal').trim();
  const ehDiario = categoria.toLowerCase().includes('diar');
  const preco = Number(b.preco);
  const mb = Number(b.mb || 0);
  const nome = String(b.nome || `${categoria} ${preco}MT`).trim().slice(0, 80);

  if (!nome || !Number.isInteger(preco) || preco < 1) {
    return res.status(400).json({ resposta: 'Preenche nome e preço válido.' });
  }

  const novo = {
    id: 'prod_' + crypto.randomBytes(5).toString('hex'),
    nome,
    categoria: ehDiario ? 'Diário' : categoria,
    tipo: 'internet',
    preco,
    mb,
    dias: ehDiario ? 1 : (categoria.toLowerCase().includes('seman') ? 7 : 30),
    ussdFixo: ehDiario,
    ussdTemplate: ehDiario ? USSD_DIARIO_TEMPLATE : undefined
  };

  if (!ehDiario && b.ussdCaminho) {
    emp.ussdCaminhos.porPreco[String(preco)] = String(b.ussdCaminho).trim();
  }

  emp.produtos.push(novo);
  persistirEmpresas();
  return res.json({ ok: true, resposta: 'Pacote criado.', produtos: emp.produtos, ussdCaminhos: emp.ussdCaminhos });
});

app.delete('/api/produtos/:id', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const id = String(req.params.id || '');
  const idx = (emp.produtos || []).findIndex(p => p.id === id);
  if (idx < 0) return res.status(404).json({ resposta: 'Pacote não encontrado.' });
  emp.produtos.splice(idx, 1);
  persistirEmpresas();
  return res.json({ ok: true, resposta: 'Pacote removido.', produtos: emp.produtos });
});

app.get('/api/aux/historico', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  res.json({ historico: emp.historicoAux.slice(-100).reverse() });
});

app.post('/api/aux/payment', exigirTokenAux, (req, res) => {
  try {
    const b = req.body || {};
    const emp = req.empresaAux;
    emp.lastAuxSeen = new Date().toISOString();
    const textoMsg = String(b.mensagem || b.texto || b.body || b.message || '');
    const refBruta = normalizarReferencia(b.referencia || (textoMsg ? encontrarReferencia(textoMsg) : ''));
    const valor = Number(b.valor || (textoMsg ? extrairQualquerValorMT(textoMsg) : 0));
    if (refBruta && Number.isFinite(valor) && valor > 0) {
      const jaExiste = Object.values(emp.recebidos || {}).some(p =>
        p && normalizarReferencia(p.referencia) === refBruta &&
        Math.round(Number(p.valor) * 100) === Math.round(valor * 100)
      );
      if (!jaExiste) {
        const chave = 'SMS_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
        emp.recebidos[chave] = {
          referencia: refBruta,
          valor,
          remetente: String(b.remetente || '').slice(0, 80),
          operadora: String(b.operadora || 'desconhecida').slice(0, 30),
          dataSms: String(b.data || '').slice(0, 50),
          horaSms: String(b.hora || '').slice(0, 20),
          mensagem: textoMsg.slice(0, 1000),
          fonte: 'SMS_OFICIAL_AUXILIAR',
          usado: false,
          recebidoEm: new Date().toISOString()
        };
        adicionarHistoricoAuxEmp(emp, { tipo: 'pagamento_detectado', referencia: refBruta, valor, operadora: emp.recebidos[chave].operadora, estado: 'recebido_nao_utilizado' });
      }
    }
    persistirEmpresas();
    return res.json({ ok: true, empresaId: emp.id });
  } catch (e) {
    return res.status(400).json({ ok: false, erro: e.message });
  }
});

app.get('/api/aux/commands', exigirTokenAux, (req, res) => {
  const emp = req.empresaAux;
  emp.lastAuxSeen = new Date().toISOString();
  const job = emp.auxQueue.shift();
  if (!job) return res.json({ ok: true, command: null });
  job.estado = 'entregue_ao_termux';
  if (emp.auxJobs[job.id]) emp.auxJobs[job.id].estado = job.estado;
  adicionarHistoricoAuxEmp(emp, { tipo: 'ussd', jobId: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: job.estado });
  return res.json({
    ok: true,
    command: { id: job.id, empresaId: emp.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, valor: job.valor, megas: job.megas }
  });
});

app.post('/api/aux/result', exigirTokenAux, (req, res) => {
  const b = req.body || {};
  const jobId = String(b.id || '');
  const status = String(b.status || '');
  const detalhe = String(b.detalhe || '').slice(0, 300);
  if (!['started', 'success', 'failure'].includes(status)) {
    return res.status(400).json({ ok: false, erro: 'Status inválido.' });
  }
  const emp = req.empresaAux;
  emp.lastAuxSeen = new Date().toISOString();
  if (emp.auxJobs[jobId] && status !== 'started') {
    delete emp.auxJobs[jobId];
  }
  adicionarHistoricoAuxEmp(emp, { tipo: 'ussd', jobId, estado: status, detalhe });
  return res.json({ ok: true });
});

app.post('/api/falar', async (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const texto = String(req.body?.texto || '').trim();
  if (!texto) return res.json({ resposta: 'Escreve uma mensagem.' });
  const respLocal = respostaConversaEmp(emp, texto);
  if (respLocal) return res.json({ resposta: respLocal });
  const respIA = await responderComIA(emp, texto);
  return res.json({ resposta: respIA || 'Escreve *MEGAS* para ver os pacotes disponíveis.' });
});

app.post('/api/comando', validarAcessoPainel, async (req, res) => {
  const texto = String(req.body?.texto || '').trim();
  if (!texto) return res.status(400).json({ resposta: 'Escreve um comando.' });
  const emp = resolverEmpresaDaRequisicao(req);
  const sessao = encontrarSessaoPorEmpresa(emp.id) || { slotId: emp.slotId || 'SLOT-01', empresaId: emp.id, client: null, pausado: false };
  const respostas = [];
  await processarMensagemSessao(sessao, {
    from: DONO_CHATID,
    body: texto.startsWith('!') ? texto : '!' + texto,
    fromMe: false,
    hasMedia: false,
    isPanelAdmin: true,
    reply: async conteudo => {
      respostas.push(String(conteudo));
      return true;
    }
  });
  return res.json({ resposta: respostas.join('\n\n') || 'Comando executado.' });
});

app.post('/api/parar', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const sessao = encontrarSessaoPorEmpresa(emp.id);
  if (sessao) sessao.pausado = true;
  res.json({ ok: true, pausado: true, empresaId: emp.id });
});

app.post('/api/retomar', validarAcessoPainel, (req, res) => {
  const emp = resolverEmpresaDaRequisicao(req);
  const sessao = encontrarSessaoPorEmpresa(emp.id);
  if (sessao) sessao.pausado = false;
  res.json({ ok: true, pausado: false, empresaId: emp.id });
});

(function bootMultiSessao() {
  const existentes = Object.keys(empresasStore).filter(k => k !== '_ativa');
  const sessoesParaIniciar = [];

  for (const id of existentes) {
    if (sessoesParaIniciar.length >= MAX_SESSOES) break;
    const emp = obterEmpresaPorId(id, true);
    const temAuth = fs.existsSync(path.join(__dirname, `.wwebjs_auth_${emp.slotId || id}`)) ||
                    fs.existsSync(path.join(DATA_DIR, `.wwebjs_auth_${emp.slotId || id}`));
    if (temAuth || /^SLOT-\d{2}$/.test(id) || /^\d{9,15}$/.test(id)) {
      const slot = emp.slotId && /^SLOT-\d{2}$/.test(emp.slotId)
        ? emp.slotId
        : `SLOT-${String(sessoesParaIniciar.length + 1).padStart(2, '0')}`;
      if (!sessoesWA.has(slot)) {
        const s = criarSessaoSlot(slot, emp.id);
        sessoesParaIniciar.push(s);
      }
    }
  }

  if (sessoesParaIniciar.length === 0) {
    const s1 = criarSessaoSlot('SLOT-01', 'SLOT-01');
    sessoesParaIniciar.push(s1);
  }

  for (const s of sessoesParaIniciar) {
    iniciarClienteSessao(s, false).catch(() => {});
  }
  setTimeout(() => garantirSlotDisponivelParaQR(), 1200);
})();

app.listen(PORT, () => {
  console.log(`🌐 Servidor Aluguer Multi-Empresa (até ${MAX_SESSOES} WhatsApps) ativo na porta ${PORT}`);
});
