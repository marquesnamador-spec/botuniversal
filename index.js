const fs = require('fs');
const path = require('path');
const express = require('express');
const qrcode = require('qrcode');
const { Client, LocalAuth } = require('whatsapp-web.js');

const DONO_CHATID = process.env.DONO_CHATID || '258874423005@c.us';
const DONO_ENCAMINHAR_CHATID = process.env.DONO_ENCAMINHAR_CHATID || DONO_CHATID;
const NOTIFICADOR_NUMEROS = ['851992649', '258851992649'];
const LIMITE_SALDO_MAX = 230;
const INTERVALO_TRANSFERENCIA = 15000;
const ESPERA_MACRO_MS = 120000;
const MAX_LOGS = 300;

const logsBuffer = [];
const _logOrig = console.log.bind(console);
const _warnOrig = console.warn.bind(console);
const _errOrig = console.error.bind(console);

function registarLog(nivel, args) {
  const msg = args
    .map(a => {
      if (typeof a === 'string') return a;
      try {
        return JSON.stringify(a);
      } catch (e) {
        return String(a);
      }
    })
    .join(' ');
  const linha = `[${new Date().toISOString()}] [${nivel}] ${msg}`;
  logsBuffer.push(linha);
  if (logsBuffer.length > MAX_LOGS) {
    logsBuffer.shift();
  }
}

console.log = (...args) => {
  registarLog('INFO', args);
  _logOrig(...args);
};

console.warn = (...args) => {
  registarLog('WARN', args);
  _warnOrig(...args);
};

console.error = (...args) => {
  registarLog('ERROR', args);
  _errOrig(...args);
};

function carregarJSON(ficheiro, padrao = {}) {
  try {
    const caminho = path.join(__dirname, ficheiro);
    if (!fs.existsSync(caminho)) {
      fs.writeFileSync(caminho, JSON.stringify(padrao, null, 2));
      return JSON.parse(JSON.stringify(padrao));
    }
    const raw = fs.readFileSync(caminho, 'utf8');
    return raw.trim() ? JSON.parse(raw) : JSON.parse(JSON.stringify(padrao));
  } catch (e) {
    console.error(`Erro ao carregar ${ficheiro}:`, e.message);
    return JSON.parse(JSON.stringify(padrao));
  }
}

function guardarJSON(ficheiro, dados) {
  try {
    const caminho = path.join(__dirname, ficheiro);
    fs.writeFileSync(caminho, JSON.stringify(dados, null, 2));
  } catch (e) {
    console.error(`Erro ao guardar ${ficheiro}:`, e.message);
  }
}

const TABELA_PADRAO = [
  { id: 'diario_1gb', nome: '1GB Diário', tipo: 'Diario', preco: 23, custo: 17.6, mb: 1024, categoria: 'Diario', dias: 1 },
  { id: 'diario_2gb', nome: '2GB Diário', tipo: 'Diario', preco: 46, custo: 35.2, mb: 2048, categoria: 'Diario', dias: 1 },
  { id: 'diario_3gb', nome: '3GB Diário', tipo: 'Diario', preco: 69, custo: 52.8, mb: 3072, categoria: 'Diario', dias: 1 },
  { id: 'diario_4gb', nome: '4GB Diário', tipo: 'Diario', preco: 92, custo: 70.4, mb: 4096, categoria: 'Diario', dias: 1 },
  { id: 'diario_5gb', nome: '5GB Diário', tipo: 'Diario', preco: 115, custo: 88, mb: 5120, categoria: 'Diario', dias: 1 },
  { id: 'diario_6gb', nome: '6GB Diário', tipo: 'Diario', preco: 138, custo: 105.6, mb: 6144, categoria: 'Diario', dias: 1 },
  { id: 'diario_7gb', nome: '7GB Diário', tipo: 'Diario', preco: 161, custo: 123.2, mb: 7168, categoria: 'Diario', dias: 1 },
  { id: 'diario_8gb', nome: '8GB Diário', tipo: 'Diario', preco: 184, custo: 140.8, mb: 8192, categoria: 'Diario', dias: 1 },
  { id: 'diario_9gb', nome: '9GB Diário', tipo: 'Diario', preco: 207, custo: 158.4, mb: 9216, categoria: 'Diario', dias: 1 },
  { id: 'diario_10gb', nome: '10GB Diário', tipo: 'Diario', preco: 230, custo: 176, mb: 10240, categoria: 'Diario', dias: 1 },
  { id: 'semanal_5325', nome: '5325MB Semanal', tipo: 'Semanal', preco: 140, custo: 135, mb: 5325, categoria: 'Semanal', dias: 7 },
  { id: 'semanal_7270', nome: '7270MB Semanal', tipo: 'Semanal', preco: 190, custo: 183, mb: 7270, categoria: 'Semanal', dias: 7 },
  { id: 'semanal_10700', nome: '10700MB Semanal', tipo: 'Semanal', preco: 290, custo: 280, mb: 10700, categoria: 'Semanal', dias: 7 },
  { id: 'mensal_7000', nome: '7000MB Mensal', tipo: 'Mensal', preco: 180, custo: 175, mb: 7000, categoria: 'Mensal', dias: 30 },
  { id: 'mensal_10500', nome: '10500MB Mensal', tipo: 'Mensal', preco: 280, custo: 272, mb: 10500, categoria: 'Mensal', dias: 30 },
  { id: 'mensal_17900', nome: '17900MB Mensal', tipo: 'Mensal', preco: 470, custo: 458, mb: 17900, categoria: 'Mensal', dias: 30 },
  { id: 'mensal_35800', nome: '35800MB Mensal', tipo: 'Mensal', preco: 950, custo: 925, mb: 35800, categoria: 'Mensal', dias: 30 },
  { id: 'chamadas_450', nome: 'Chamadas+SMS+11GB', tipo: 'Chamadas e SMS', preco: 450, custo: 438, mb: 11264, categoria: 'Chamadas e SMS', dias: 30, extra: true },
  { id: 'chamadas_550', nome: 'Chamadas+SMS+15GB', tipo: 'Chamadas e SMS', preco: 550, custo: 535, mb: 15360, categoria: 'Chamadas e SMS', dias: 30, extra: true },
  { id: 'chamadas_700', nome: 'Chamadas+SMS+22GB', tipo: 'Chamadas e SMS', preco: 700, custo: 682, mb: 22528, categoria: 'Chamadas e SMS', dias: 30, extra: true },
  { id: 'chamadas_1200', nome: 'Chamadas+SMS+41GB', tipo: 'Chamadas e SMS', preco: 1200, custo: 1170, mb: 41984, categoria: 'Chamadas e SMS', dias: 30, extra: true },
  { id: 'stream_netflix_14', nome: 'Netflix 14 Dias', tipo: 'Streaming', preco: 150, custo: 120, mb: 0, categoria: 'Streaming', streaming: 'Netflix 14 Dias', dias: 14 },
  { id: 'stream_prime_30', nome: 'Prime Video 30 Dias', tipo: 'Streaming', preco: 250, custo: 200, mb: 0, categoria: 'Streaming', streaming: 'Prime Video Mensal', dias: 30 },
  { id: 'stream_netflix_30', nome: 'Netflix 30 Dias', tipo: 'Streaming', preco: 270, custo: 220, mb: 0, categoria: 'Streaming', streaming: 'Netflix Mensal', dias: 30 }
];

function normalizarItemTabela(item, base = {}) {
  const merged = { ...base, ...item };
  const preco = Number(merged.preco);
  const custo = Number(merged.custo !== undefined ? merged.custo : merged.preco);
  const mb = Number(merged.mb || 0);
  const dias = Number(merged.dias || 1);
  return {
    id: String(merged.id || `pacote_${preco}_${Date.now()}`),
    nome: String(merged.nome || `${preco}MT`),
    tipo: String(merged.tipo || merged.categoria || 'Diario'),
    preco: Number.isFinite(preco) && preco > 0 ? preco : 23,
    custo: Number.isFinite(custo) && custo >= 0 ? custo : 0,
    mb: Number.isFinite(mb) && mb >= 0 ? mb : 0,
    categoria: String(merged.categoria || merged.tipo || 'Diario'),
    dias: Number.isFinite(dias) && dias > 0 ? dias : 1,
    streaming: merged.streaming ? String(merged.streaming) : undefined,
    extra: Boolean(merged.extra)
  };
}

let tabelaPainel = carregarJSON('tabela_pacotes.json', TABELA_PADRAO);
if (!Array.isArray(tabelaPainel) || tabelaPainel.length === 0) {
  tabelaPainel = TABELA_PADRAO.map(p => ({ ...p }));
  guardarJSON('tabela_pacotes.json', tabelaPainel);
} else {
  tabelaPainel = tabelaPainel.map(p => normalizarItemTabela(p));
}

let TABELA = {};
let CUSTO_SALDO = {};
let PACOTES_NETFLIX = {};

function reconstruirTabelasDerivadas() {
  TABELA = {};
  CUSTO_SALDO = {};
  PACOTES_NETFLIX = {};

  for (const item of tabelaPainel) {
    if (item.tipo === 'Streaming') {
      PACOTES_NETFLIX[item.preco] = {
        nome: item.streaming || item.nome,
        dias: item.dias || 30,
        custo: item.custo
      };
      continue;
    }

    TABELA[item.preco] = {
      mb: item.mb,
      categoria: item.categoria || item.tipo,
      custo: item.custo,
      dias: item.dias || 1,
      extra: Boolean(item.extra)
    };

    if (['Semanal', 'Mensal', 'Chamadas e SMS'].includes(item.categoria || item.tipo)) {
      CUSTO_SALDO[item.preco] = item.custo;
    }
  }
}

reconstruirTabelasDerivadas();

function guardarTabelaPainel(novaLista) {
  tabelaPainel = novaLista.map(item => normalizarItemTabela(item));
  guardarJSON('tabela_pacotes.json', tabelaPainel);
  reconstruirTabelasDerivadas();
  return tabelaPainel;
}

function obterPrecoPacotePorId(id, fallback = null) {
  const found = tabelaPainel.find(p => p.id === id);
  return found ? found.preco : fallback;
}

let stockSaldo = carregarJSON('stock_saldo.json', { saldoMT: 0 });
if (stockSaldo.saldoMT === undefined) stockSaldo.saldoMT = 0;

let lucroData = carregarJSON('lucro.json', { lucroTotal: 0, ajustes: [] });
if (lucroData.lucroTotal === undefined) lucroData.lucroTotal = 0;

let vendasDia = carregarJSON('vendasDia.json', {});
let saldos = carregarJSON('saldos.json', {});
let ranking = carregarJSON('ranking.json', {});
let sim1 = carregarJSON('sim1.json', { data: new Date().toISOString().slice(0, 10), total: 0, transferencias: [] });
let pedidos = carregarJSON('pedidos.json', {});
let usados = carregarJSON('usados.json', {});
let usadosRefs = carregarJSON('usados_refs.json', {});
let fixos = carregarJSON('fixos.json', {});
let tentativasFalsas = carregarJSON('tentativas.json', {});
let subAdmins = carregarJSON('sub_admins.json', {});

function salvarSubAdmins() {
  guardarJSON('sub_admins.json', subAdmins);
}

function carregarAtivos() {
  const arr = carregarJSON('ativos_streaming.json', []);
  return Array.isArray(arr) ? arr : [];
}

function salvarAtivos(ativos) {
  guardarJSON('ativos_streaming.json', ativos);
}

let pendentesMacro = {};
let aguardandoValorErrado = {};
let depositosPendentes = {};
let usarSaldoPendente = {};
let usarSaldoAlvo = {};
let pendenteNetflix = {};
let contagens = {};
const processando = new Set();

let ultimoQR = null;
let estadoBot = 'A iniciar';
let botPausado = false;
let numeroScannerAtual = null;

function normalizarNumero(num) {
  if (!num) return '';
  let limpo = String(num).replace(/\D/g, '');
  if (/^(82|83|84|85|86|87)\d{7}$/.test(limpo)) {
    limpo = '258' + limpo;
  }
  return limpo;
}

function limparId(id) {
  return String(id || '').replace(/@c\.us$/i, '').replace(/@lid$/i, '').replace(/\D/g, '');
}

function isNotificador(chatId) {
  const limpo = limparId(chatId);
  return NOTIFICADOR_NUMEROS.some(n => limpo === n || limpo.endsWith(n));
}

async function isDono874423005(message) {
  const chatId = message.from || '';
  const limpo = limparId(chatId);
  const donoLimpo = limparId(DONO_CHATID);
  if (limpo && donoLimpo && (limpo === donoLimpo || limpo.endsWith(donoLimpo))) {
    return true;
  }
  try {
    const contact = await message.getContact();
    const num = normalizarNumero(contact && contact.number);
    if (num && (num === donoLimpo || num.endsWith(donoLimpo))) {
      return true;
    }
  } catch (e) {}
  return false;
}

function isSubAdminPorLid(chatId) {
  const lid = limparId(chatId);
  return Boolean(lid && subAdmins[lid]);
}

function podeUsarComandoAdmin(cmd) {
  const comandosPermitidosSub = [
    '!estado', '!pendencias', '!dividas', '!top1', '!sim1',
    '!stock', '!lucro', '!ativos', '!precos', '!ajuda', '!comandos', '!menu'
  ];
  return comandosPermitidosSub.some(prefix => cmd === prefix || cmd.startsWith(prefix + ' '));
}

function obterDestinoAuxiliarScanner() {
  if (process.env.SCANNER_CHATID) {
    const envId = String(process.env.SCANNER_CHATID).trim();
    return envId.includes('@') ? envId : `${normalizarNumero(envId)}@c.us`;
  }
  if (numeroScannerAtual) {
    return `${numeroScannerAtual}@c.us`;
  }
  return null;
}

function esperar(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function tipoNomeContagem(tipo) {
  if (String(tipo).toUpperCase() === 'P') return 'Prime Video';
  return 'Netflix';
}

function isValorValido(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n <= 0) return false;
  if (TABELA[n]) return true;
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (n >= base1GB && n % base1GB === 0 && n <= base1GB * 30) return true;
  return false;
}

function obterPacote(valor) {
  const n = Number(valor);
  if (TABELA[n]) return TABELA[n];
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (n >= base1GB && n % base1GB === 0 && n <= base1GB * 30) {
    const gb = n / base1GB;
    return {
      mb: gb * 1024,
      categoria: 'Diario',
      custo: Math.round(gb * 17.6 * 100) / 100,
      dias: 1,
      extra: false
    };
  }
  return null;
}

function mbParaMT(mb) {
  const n = Number(mb);
  for (const [precoStr, pac] of Object.entries(TABELA)) {
    if (Number(pac.mb) === n) return Number(precoStr);
  }
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (n > 0 && n % 1024 === 0) {
    return (n / 1024) * base1GB;
  }
  return null;
}

function formatarMB(mb) {
  const n = Number(mb || 0);
  if (n >= 1024 && n % 1024 === 0) {
    return (n / 1024) + 'GB';
  }
  if (n >= 1024) {
    return (n / 1024).toFixed(2) + 'GB';
  }
  return n + 'MB';
}

function descreverPacote(valor) {
  const n = Number(valor);
  const itemPainel = tabelaPainel.find(p => Number(p.preco) === n && p.tipo !== 'Streaming');
  if (itemPainel) {
    if (itemPainel.extra) {
      return `${n}MT - Chamadas + SMS ilimitadas + ${Math.round(itemPainel.mb / 1024)}GB`;
    }
    return `${n}MT - ${formatarMB(itemPainel.mb)} (${itemPainel.categoria || itemPainel.tipo})`;
  }
  const pac = obterPacote(n);
  if (!pac) return `${n}MT`;
  return `${n}MT - ${formatarMB(pac.mb)} (${pac.categoria})`;
}

function pacoteMaisProximoAbaixo(valorTotal) {
  const n = Number(valorTotal);
  const disponiveis = Object.keys(TABELA).map(Number).sort((a, b) => a - b);
  let escolhido = null;
  for (const v of disponiveis) {
    if (v <= n) escolhido = v;
  }
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (!escolhido && n >= base1GB) {
    escolhido = Math.floor(n / base1GB) * base1GB;
  }
  return escolhido;
}

function getUSSDCaminho(valorPacote, numeroDestino, megas) {
  const num = normalizarNumero(numeroDestino);
  const pac = obterPacote(valorPacote);
  const cat = pac ? pac.categoria : 'Diario';
  if (cat === 'Diario' || cat === 'Cambio') {
    const gb = Math.max(1, Math.round((megas || (pac && pac.mb) || 1024) / 1024));
    return `*111*1*2*${gb}*${num}#`;
  }
  if (cat === 'Semanal') {
    return `*111*2*${valorPacote}*${num}#`;
  }
  if (cat === 'Mensal') {
    return `*111*3*${valorPacote}*${num}#`;
  }
  if (cat === 'Chamadas e SMS') {
    return `*111*4*${valorPacote}*${num}#`;
  }
  return `*111*1*${valorPacote}*${num}#`;
}

const filaUSSD = [];
let ussdOcupado = false;

async function processarFilaUSSD() {
  if (ussdOcupado || filaUSSD.length === 0) return;
  ussdOcupado = true;
  const item = filaUSSD.shift();
  try {
    const res = await enviarViaADB_REAL(item.numero, item.megas, item.valorPacote, item.refOrdem);
    item.resolve(res);
  } catch (err) {
    item.reject(err);
  } finally {
    ussdOcupado = false;
    if (filaUSSD.length > 0) {
      setTimeout(() => processarFilaUSSD(), 500);
    }
  }
}

function enfileirarUSSD(numero, megas, valorPacote, chatId, refOrdem) {
  return new Promise((resolve, reject) => {
    filaUSSD.push({ numero, megas, valorPacote, chatId, refOrdem, resolve, reject });
    processarFilaUSSD();
  });
}

async function garantirConexaoADB() {
  return true;
}

async function responderComIA(texto) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;

  const resumoTabela = tabelaPainel
    .map(p => `- ${p.preco}MT: ${p.nome} (${p.tipo || p.categoria}, ${p.mb}MB, ${p.dias || 1} dias)`)
    .join('\n');

  try {
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
        temperature: 0.4,
        max_tokens: 260,
        messages: [
          {
            role: 'system',
            content: `És o assistente virtual da PlayNet MZ em Moçambique. Responde sempre em português natural, curto e útil. Pagamentos: M-Pesa 850264962 / e-Mola 874423005 (Marques Sergio Cumaio). Tabela atual:\n${resumoTabela}`
          },
          { role: 'user', content: texto }
        ]
      })
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    const conteudo = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    return conteudo ? conteudo.trim() : null;
  } catch (e) {
    return null;
  }
}

const client = new Client({
  authStrategy: new LocalAuth({ clientId: 'playnet-mz-bot' }),
  puppeteer: {
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-zygote'
    ]
  }
});

function lucroPorPacote(valorMT, mbTotal = null) {
  const n = Number(valorMT);
  const item = tabelaPainel.find(p => Number(p.preco) === n && p.tipo !== 'Streaming');
  if (item) {
    const lucroUnit = Math.max(0, Math.round((Number(item.preco) - Number(item.custo || 0)) * 100) / 100);
    if (mbTotal && item.mb > 0 && mbTotal < item.mb) {
      return Math.round(lucroUnit * (mbTotal / item.mb) * 100) / 100;
    }
    return lucroUnit;
  }
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (n >= base1GB && n % base1GB === 0) {
    const gb = n / base1GB;
    return Math.round(gb * 5.4 * 100) / 100;
  }
  if (mbTotal) return Math.round((mbTotal / 1024) * 5.4 * 100) / 100;
  return 0;
}

function somarLucro(valorMT, mbTotal = null) {
  let lucro = lucroPorPacote(valorMT, mbTotal);
  if (lucro > 0) {
    lucroData.lucroTotal = Math.round((lucroData.lucroTotal + lucro) * 100) / 100;
    guardarJSON('lucro.json', lucroData);
    console.log(`[LUCRO] +${lucro}MT pacote ${valorMT}MT | Total: ${lucroData.lucroTotal}MT`);
  }
  return lucro;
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

const SEM_CAMINHO_VALORES = [550, 700, 1200];

function megasAtualGB() {
  return (stockMegas.megasMB / 1024).toFixed(2) + 'GB';
}

function formatarMegasMB(mb) {
  if (mb % 1024 === 0) return (mb / 1024) + 'GB';
  return mb + 'MB';
}

async function relatarTransacao(clienteChatId, valorPacote, tirouTxt) {
  try {
    await client.sendMessage(
      DONO_CHATID,
      `✅ Transação ${cartaoData.total}/10 feita!\nCliente: ${String(clienteChatId).replace('@c.us', '').replace('@lid', '')}\nPacote: ${valorPacote}\nTirou: ${tirouTxt}\nSobrou: ${stockSaldo.saldoMT} MT saldo, ${megasAtualGB()} megas`
    );
  } catch (e) {}
  await verificarAlertasCartaoMegas();
}

async function verificarAlertasCartaoMegas() {
  try {
    if (cartaoData.total === 8) await client.sendMessage(DONO_CHATID, `⚠️ AVISO! Já fizeste 8/10 transações! Faltam só 2 para o limite do cartão! Prepara outro cartão!`);
    else if (cartaoData.total === 9) await client.sendMessage(DONO_CHATID, `🚨 ALERTA VERMELHO! 9/10! Falta só 1 transação!`);
    else if (cartaoData.total >= 10) await client.sendMessage(DONO_CHATID, `🚨🚨 ALERTA VERMELHO! Atingiste 10/10! Limite do cartão! NÃO vou ativar mais até trocares de cartão! Usa !zerar transacoes quando trocares.`);
    if (stockMegas.megasMB < 5120) await client.sendMessage(DONO_CHATID, `🚨🚨 ALERTA VERMELHO! Megas abaixo de 5GB! Tens agora: ${megasAtualGB()}. Mete megas urgente! Usa !mete megas 10`);
  } catch (e) {}
}

function tentarDeduzirStock(valorPacote) {
  if (SEM_CAMINHO_VALORES.includes(Number(valorPacote))) return { ok: false, semCaminho: true };
  if (cartaoData.total >= 10 && !['Mensal', 'Semanal'].includes(obterPacote(valorPacote)?.categoria)) return { ok: false, limiteCartao: true };
  const pac = obterPacote(valorPacote);
  if (!pac) return { ok: false };
  if (pac.categoria === 'Diario' || pac.categoria === 'Cambio') {
    let custoMB = pac.mb;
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
  if (['Semanal', 'Mensal', 'Chamadas e SMS'].includes(pac.categoria)) {
    let custo = CUSTO_SALDO[valorPacote] || valorPacote;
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

function obterSaldo(chatId) {
  return (saldos[chatId] && saldos[chatId].saldoMT) || 0;
}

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

function podeDepositarQuanto(chatId) {
  return Math.max(0, LIMITE_SALDO_MAX - obterSaldo(chatId));
}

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
  const listaMacro = Object.entries(pendentesMacro);
  if (lista.length === 0 && listaMacro.length === 0) {
    return `✅ *PENDÊNCIAS*\n\nSem nenhuma pendência! Tudo entregue! 🎉`;
  }
  let txt = `⏳ *TEMOS PENDÊNCIAS - SIM!*\n\nTotal: ${lista.length + listaMacro.length} pendente(s) para enviar:\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n`;
  for (let i = 0; i < lista.length; i++) {
    const [chatId, p] = lista[i];
    const num = await numeroReal(chatId);
    let linhaUSSD = '';
    if (p.numeroDestino) {
      const ussd = getUSSDCaminho(p.valor, p.numeroDestino, p.mb);
      if (ussd) linhaUSSD = `\n📞 Caminho: ${ussd}`;
    }
    txt += `${i + 1}. 👤 Para: ${num}\n💰 ${p.valor}MT - ${descreverPacote(p.valor)}\n🔐 Ref: ${p.referencia || 'sem ref'}\n📌 Estado: ${p.estado}${p.faltaMB ? `\n⏳ Falta ativar: ${formatarMegasMB(p.faltaMB)}` : ''}${linhaUSSD}\n\n`;
  }
  for (let i = 0; i < listaMacro.length; i++) {
    const [chatId, p] = listaMacro[i];
    const num = await numeroReal(chatId);
    txt += `${lista.length + i + 1}. 👤 Para: ${num} (à espera Macro)\n💰 ${p.valor}MT\n🔐 Ref: ${p.referencia}\n\n`;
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
    try {
      await client.sendMessage(
        DONO_CHATID,
        `🚨 *COMPROVATIVO FALSO - 2 VEZES*\n\n👤 Cliente: ${chatId.replace('@c.us', '').replace('@lid', '')}\n💰 Valor tentado: ${valor}MT\n🔐 Ref: ${referencia || 'sem ref'}\n🕐 Hora: ${new Date().toLocaleString('pt-MZ')}\n\n⛔ Cliente bloqueado por 10 minutos.`
      );
    } catch (e) {}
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
  const pendentesMacroCount = Object.keys(pendentesMacro).length;
  const texto = `📊 *RELATÓRIO DO DIA - PLAYNET MZ*\n📅 Data: ${hoje}\n\n🛒 Vendas hoje: ${d.vendas}\n📦 Total GB vendidos: ${formatarMB(d.totalMB)}\n💰 Total dinheiro: ${d.totalMT}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n💰 Saldo Stock: ${stockSaldo.saldoMT}MT\n📶 Megas Stock: ${megasAtualGB()}\n📱 Transações Cartão: ${cartaoData.total}/10\n⏳ Pendentes: ${pendentesCount + pendentesMacroCount}\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n✅ Bot a funcionar!`;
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

function extrairValor(texto) {
  const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) {
    const valor = Number(isolado[1]);
    if (isValorValido(valor)) return valor;
  }
  const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) {
    const valor = Math.round(Number(item[1].replace(',', '.')));
    if (isValorValido(valor)) return valor;
  }
  return null;
}

function extrairQualquerValorMT(texto) {
  const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)];
  for (const item of encontrados) {
    return Math.round(Number(item[1].replace(',', '.')));
  }
  const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i);
  if (isolado) return Number(isolado[1]);
  return null;
}

function encontrarReferencia(texto) {
  const t = texto.toUpperCase();
  const pp = t.match(/\bPP\d{6}\.\d+\.[A-Z0-9]+\b/);
  if (pp) return pp[0];
  const idTrans = t.match(/ID\s*TRANS\s*:\s*([A-Z]\d+\.\d+\.[A-Z0-9]+)/);
  if (idTrans) return idTrans[1];
  const cRef = t.match(/\b(C\d{6,}\.\d+\.[A-Z0-9]+)\b/);
  if (cRef) return cRef[1];
  const novos = [...t.matchAll(/\b([A-Z0-9]{10,16})\b/g)];
  for (const m of novos) {
    const cod = m[1];
    if (['TRANSFERISTE', 'CONFIRMADO', 'CONTINUA', 'TRANSFERIR', 'M-PESA', 'VODACOM', 'MACRODROID', 'PAGO', 'RECEBIDO'].includes(cod)) continue;
    const temLetra = (cod.match(/[A-Z]/g) || []).length;
    const temNumero = (cod.match(/\d/g) || []).length;
    if (temLetra >= 2 && temNumero >= 1) return cod;
  }
  const todos = [...t.matchAll(/\b([A-Z]{2,3}[0-9][A-Z0-9]{6,11})\b/g)];
  for (const m of todos) {
    const cod = m[1];
    if (cod === 'M-PESA' || cod === 'E-MOLA' || cod === 'VODACOM') continue;
    if ((cod.match(/\d/g) || []).length >= 1) return cod;
  }
  const semPontos = t.match(/\bPP\d{6}\d+[A-Z0-9]+\b/);
  if (semPontos) return semPontos[0];
  return null;
}

function extrairNumeros(texto) {
  const encontrados = texto.match(/(?:\+?258[\s-]?(?:82|83|84|85)\d{7}|(?:82|83|84|85)\d{7})/g) || [];
  const numeros = encontrados.map(numero => {
    let limpo = numero.replace(/\D/g, '');
    if (limpo.startsWith('258')) limpo = limpo.slice(3);
    return limpo;
  });
  return [...new Set(numeros.filter(numero => /^(82|83|84|85)\d{7}$/.test(numero)))];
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
  if (totalMB < 1024) {
    const b = Math.floor(totalMB / quantidade);
    let r = totalMB - b * quantidade;
    const o = [];
    for (let i = 0; i < quantidade; i++) {
      let q = b;
      if (i < r) q += 1;
      o.push(q);
    }
    return o;
  }
  const totalGB = Math.round(totalMB / 1024);
  const base = Math.floor(totalGB / quantidade);
  let resto = totalGB - (base * quantidade);
  const out = [];
  for (let i = 0; i < quantidade; i++) {
    let gb = base;
    if (i < resto) gb += 1;
    out.push(gb * 1024);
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
  return ref.toUpperCase().trim().replace(/\s+/g, '');
}

function pareceComprovativo(texto) {
  if (encontrarReferencia(texto)) return true;
  if (extrairValor(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov)/i.test(texto)) return true;
  if (extrairQualquerValorMT(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov)/i.test(texto)) return true;
  return false;
}

let recebidos = carregarJSON('recebidos.json', {});

function guardarNotificacao(texto, deQuem) {
  let valor = extrairValor(texto);
  let megas = valor && obterPacote(valor) ? obterPacote(valor).mb : null;
  if (valor === null) {
    const mbMatch = texto.match(/\b(1024|2048|3072|4096|5120|10240|5325|7270|10700|7000|10500|17900|35800|11264|15360|22528|41984|6144|7168|8192|9216)\b/);
    if (mbMatch) {
      megas = Number(mbMatch[1]);
      valor = mbParaMT(megas);
    }
  }
  if (valor === null) {
    const qualquer = extrairQualquerValorMT(texto);
    if (qualquer !== null) {
      valor = qualquer;
      megas = obterPacote(valor) ? obterPacote(valor).mb : null;
      console.log(`[851992649] Valor fora da tabela mas guardado na mesma: ${valor}MT`);
    }
  }
  if (valor === null) {
    const soNum = texto.trim().match(/^(\d{1,4})$/);
    if (soNum) {
      valor = Number(soNum[1]);
      megas = obterPacote(valor) ? obterPacote(valor).mb : null;
    } else {
      console.log('[851992649] Sem valor/megas, ignorado:', texto);
      return false;
    }
  }
  let referencia = normalizarReferencia(encontrarReferencia(texto));
  if (!referencia) {
    console.log('[851992649] SEM REF, NAO guardo no arquivo');
    return false;
  }
  const agora = new Date();
  const dataMatch = texto.match(/(\d{4}-\d{2}-\d{2})/);
  const horaMatch = texto.match(/(\d{2}):(\d{2})(?::(\d{2}))?/);
  const dataMsg = dataMatch ? dataMatch[1] : agora.toISOString().slice(0, 10);
  const horaAprovacao = horaMatch ? Number(horaMatch[1]) : agora.getHours();
  const minutoAprovacao = horaMatch ? Number(horaMatch[2]) : agora.getMinutes();
  const horaMinuto = `${String(horaAprovacao).padStart(2, '0')}:${String(minutoAprovacao).padStart(2, '0')}`;
  const chave = `NOTIF_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  recebidos[chave] = {
    valor,
    megas,
    referencia: referencia || null,
    fonte: '851992649',
    usado: false,
    data: agora.toISOString(),
    dataMsg,
    horaAprovacao,
    minutoAprovacao,
    horaMinuto,
    texto: texto.slice(0, 300)
  };
  guardarJSON('recebidos.json', recebidos);
  console.log(`[851992649] ✅ APROVAÇÃO guardada de ${deQuem}: ${megas ? megas + 'MB' : 'SEM MB'} = ${valor}MT | Data: ${dataMsg} | Hora: ${horaMinuto} | Ref: ${referencia || 'SEM REF'}`);
  verificarPendentesMacro();
  return true;
}

function verificarEConsumirNotificacao(referenciaCliente, valorEsperado) {
  const refNorm = referenciaCliente ? normalizarReferencia(referenciaCliente) : null;
  if (refNorm) {
    for (const chave of Object.keys(recebidos)) {
      const r = recebidos[chave];
      if (!r || r.usado) continue;
      if (r.fonte !== '851992649') continue;
      if (r.referencia === refNorm) {
        r.usado = true;
        guardarJSON('recebidos.json', recebidos);
        console.log(`[VERIFICADO] 851992649 aprovou por REF: ${refNorm} = ${r.valor}MT`);
        return r;
      }
    }
  }
  for (const chave of Object.keys(recebidos)) {
    const r = recebidos[chave];
    if (!r || r.usado) continue;
    if (r.fonte !== '851992649') continue;
    if (r.valor !== valorEsperado) continue;
    if (r.referencia && refNorm && r.referencia !== refNorm) continue;
    r.usado = true;
    guardarJSON('recebidos.json', recebidos);
    console.log(`[VERIFICADO] 851992649 aprovou por VALOR+MEGAS: ${r.megas}MB = ${valorEsperado}MT`);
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
  const destinoScanner = obterDestinoAuxiliarScanner();
  if (!destinoScanner) {
    throw new Error('Número do scanner ainda não disponível na sessão do bot');
  }

  const caminhoUSSD = getUSSDCaminho(valorPacote, numero, megas);
  const refLimpa = String(refOrdem || `REF${Date.now()}`)
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '')
    .slice(-32) || `REF${Date.now()}`;
  const numDestino = normalizarNumero(numero);
  const mensagemEnvio = `CAMINHO: ${caminhoUSSD}\nREF: ${refLimpa}\nDESTINO: ${numDestino}`;

  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      console.log(`[NUVEM -> SCANNER] Tentativa ${tentativa + 1} | Destino: ${destinoScanner} | Caminho: ${caminhoUSSD} | Ref: ${refLimpa}`);
      await client.sendMessage(destinoScanner, mensagemEnvio);
      console.log(`[NUVEM -> SCANNER] Caminho e ref enviados para ${destinoScanner}: ${caminhoUSSD} | ${refLimpa}`);
      return {
        ok: true,
        destinoScanner,
        caminho: caminhoUSSD,
        ref: refLimpa,
        mensagem: mensagemEnvio
      };
    } catch (e) {
      console.log(`[NUVEM -> SCANNER] Falhou tentativa ${tentativa + 1}: ${e.message}`);
      if (tentativa === 0) {
        console.log('[NUVEM -> SCANNER] A tentar de novo em 2s...');
        await esperar(2000);
        continue;
      }
      throw e;
    }
  }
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
      try {
        await client.sendMessage(
          DONO_CHATID,
          `⛔ *SIM1 ATINGIU LIMITE!*\n\nJá fez 10/${LIMITE_SIM1} transferências hoje.\n\nPendente para: ${numeros[i]}\nValor: ${pedido.valor}MT\nNão enviou. Troca o SIM ou espera amanhã ou usa !enviar para forçar.`
        );
      } catch (e) {}
      throw new Error('SIM1 atingiu limite de 10 transferências hoje');
    }
    if (enviados > 0) {
      console.log('Aguardando 15 segundos para o proximo numero...');
      await esperar(INTERVALO_TRANSFERENCIA);
    }
    console.log('A enviar ' + (enviados + 1) + ' de ' + numeros.length);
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
  if (!pedido.referencia || !pedido.verificado) {
    console.log(`[BLOQUEADO] Sem verificação! Chat: ${chatId}`);
    await client.sendMessage(chatId, '⚠️ Não consegui confirmar o teu pagamento. Não posso ativar sem confirmação.');
    pedido.estado = 'verificacao_necessaria';
    guardarJSON('pedidos.json', pedidos);
    return;
  }
  if (SEM_CAMINHO_VALORES.includes(Number(pedido.valor))) {
    await client.sendMessage(chatId, 'Aguarda, vou confirmar... ⏳');
    await client.sendMessage(DONO_CHATID, `🚨 Caso novo: Cliente ${String(chatId).replace('@c.us', '').replace('@lid', '')} pagou ${pedido.valor}. Não tem caminho. Trata tu.`);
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
      await client.sendMessage(DONO_CHATID, `✅ *RESTO ATIVADO SOZINHO*\n\n👤 Cliente: ${chatId.replace('@c.us', '').replace('@lid', '')}\n📦 Resto: ${formatarMegasMB(faltaMB)}\n💸 Lucro resto: ${lucroResto}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT`);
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
      await client.sendMessage(DONO_CHATID, `🚨 *METE STOCK! Ainda falta ${formatarMegasMB(pedido.faltaMB)} para ${chatId} - Já ativei ${formatarMegasMB(pedido.ativadoParcialMB)} no total. Lucro: ${lucroParc}MT`);
      return;
    }
  }
  let dedMelhoria = tentarDeduzirStock(pedido.valor);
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
        await client.sendMessage(DONO_CHATID, `🚨 *METE STOCK URGENTE!*\n\n👤 Cliente: ${chatId.replace('@c.us', '').replace('@lid', '')}\n📲 Para: ${numeros[0]}\n📦 Pedido: ${custoTotalGB}GB\n✅ Ativei: *${temGB}GB*\n⏳ Falta: *${faltaGB}GB*\n💸 Lucro desta parte: ${lucroParcial}MT\n📶 Stock agora: 0GB\n\n👉 Faz: *!mete megas ${faltaGB}* para completar`);
        await relatarTransacao(chatId, pedido.valor, temGB + 'GB (parcial)');
      } catch (e) {
        await client.sendMessage(chatId, `⚠️ Tentei ativar ${temGB}GB mas falhou. Vou tentar de novo. Não pagues de novo.`);
      }
      return;
    }
    if (dedMelhoria.limiteCartao) {
      await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳');
      await client.sendMessage(DONO_CHATID, `🚨 FALTA ATIVAR! Cartão no limite 10/10. Cliente ${chatId} pacote ${pedido.valor} ficou pendente.`);
      pedido.estado = 'aguardando_numeros';
      guardarJSON('pedidos.json', pedidos);
      return;
    }
    await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳');
    await client.sendMessage(DONO_CHATID, `🚨 FALTA STOCK! Cliente ${chatId} pagou ${pedido.valor}. ${dedMelhoria.falta || ''} Mete stock!`);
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
    const distribuicaoMB = dividirInternet(pacote.mb, numeros.length);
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
    registarCompraRanking(chatId, pedido.valor, pacote.mb, nomeCliente);
    registarVendaDia(pedido.valor, pacote.mb);
    let lucroVenda = somarLucro(pedido.valor, pacote.mb);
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
        descreverPacote(pedido.valor) +
        '\n📲 Destinatarios:\n' +
        numeros.map((n, i) => n + ' ' + (distribuicaoMB[i] / 1024) + 'GB').join('\n') +
        textoSaldo +
        textoFixoPergunta +
        '\n\nObrigado por escolher a PlayNet MZ ❤️'
    );
    await client.sendMessage(chatId, await textoRanking(chatId, pacote.mb));
    await relatarTransacao(chatId, pedido.valor, dedMelhoria.tirou);
    try {
      if (lucroVenda > 0) {
        await client.sendMessage(
          DONO_CHATID,
          `💸 *VENDA COM LUCRO*\n\n📦 Pacote: ${descreverPacote(pedido.valor)}\n💰 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT`
        );
      }
    } catch (e) {}
  } catch (erro) {
    console.error('ERRO:', erro);
    pedido.estado = 'aguardando_numeros';
    guardarJSON('pedidos.json', pedidos);
    if (pedido.referencia) {
      usados[pedido.referencia] = {
        estado: 'aguardando_numeros',
        valor: pedido.valor,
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
    try {
      let ussdManual = getUSSDCaminho(pedido.valor, numeros[0], pedido.mb);
      let txtManual =
        '🚨 FALHOU TRANSFERÊNCIA - ATIVAR MANUALMENTE\n\nValor: ' +
        pedido.valor +
        'MT\nRef: ' +
        pedido.referencia +
        '\nPara: ' +
        numeros.join(', ') +
        '\nErro TÉCNICO: ' +
        erro.message;
      if (ussdManual) txtManual += '\n\n📞 CAMINHO CERTO PARA DISCAR:\n' + ussdManual;
      await client.sendMessage(DONO_CHATID, txtManual);
    } catch (e) {}
  } finally {
    processando.delete(chatId);
  }
}

async function enviarForcadoDono(message, textoOriginal) {
  const numeros = extrairNumeros(textoOriginal);
  if (numeros.length === 0) {
    await message.reply(`❌ Falta o número!\n\nUsa assim:\n!enviar para 841234567 23\n!enviar para 841234567 46MT\n!enviar para 841234567 7GB\n!enviar para 841234567 184`);
    return;
  }
  const numero = numeros[0];
  let gbPedido = null;
  const mGB = textoOriginal.match(/(\d+(?:[.,]\d+)?)\s*GB/i);
  if (mGB) gbPedido = parseFloat(mGB[1].replace(',', '.'));
  let valor, mbPedido;
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (gbPedido) {
    mbPedido = Math.round(gbPedido * 1024);
    valor = Math.round(gbPedido * base1GB);
  } else {
    valor = extrairValor(textoOriginal);
    if (valor === null) valor = extrairQualquerValorMT(textoOriginal);
    if (valor === null) {
      await message.reply('Falta o VALOR! Usa: !enviar para ' + numero + ' ' + base1GB);
      return;
    }
    if (!valor || !obterPacote(valor)) {
      await message.reply(`❌ Falta o valor ou valor não está na tabela!\n\nUsa assim:\n!enviar para ${numero} ${base1GB}\n!enviar para ${numero} 184 (8GB)\nValores: ${Object.keys(TABELA).join(', ')}`);
      return;
    }
    mbPedido = obterPacote(valor).mb;
  }
  const refManual = `MAN${Date.now()}`;
  if (CUSTO_SALDO[Number(valor)] !== undefined) {
    const custoSaldo = CUSTO_SALDO[valor] || Number(valor);
    if (stockSaldo.saldoMT < custoSaldo) {
      await message.reply(`❌ *SEM SALDO!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n💰 Precisa: ${custoSaldo}MT saldo\n💰 Tens: ${stockSaldo.saldoMT}MT saldo\n\nMete saldo: !mete saldo ${custoSaldo - stockSaldo.saldoMT}`);
      return;
    }
    stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT - custoSaldo) * 100) / 100;
    guardarJSON('stock_saldo.json', stockSaldo);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    const ussdManual2 = getUSSDCaminho(valor, numero, mbPedido);
    await message.reply(`📤 A enviar caminho e ref para o scanner! (SALDO)\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💰 Tirou: ${custoSaldo}MT saldo\n💰 Saldo agora: ${stockSaldo.saldoMT}MT${ussdManual2 ? `\n\n📞 CAMINHO:\n${ussdManual2}` : ''}`);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(valor, mbPedido);
      const lucroVenda = somarLucro(valor, mbPedido);
      await message.reply(`✅ *CAMINHO E REF ENVIADOS!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💸 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n💰 Saldo agora: ${stockSaldo.saldoMT}MT${ussdManual2 ? `\n📞 Caminho: ${ussdManual2}\n🔐 Ref: ${refManual}` : ''}`);
    } catch (e) {
      await message.reply(`❌ Falhou ao enviar caminho e ref para ${numero}: ${e.message}${ussdManual2 ? `\n\n📞 Caminho:\n${ussdManual2}` : ''}`);
    }
    return;
  }
  const stockAtualMB = stockMegas.megasMB;
  if (stockAtualMB >= mbPedido) {
    stockMegas.megasMB -= mbPedido;
    guardarJSON('stock_megas.json', stockMegas);
    cartaoData.total += 1;
    guardarJSON('transacoes.json', cartaoData);
    const passouLimite = atingiuLimiteSIM1();
    const ussdManual = getUSSDCaminho(valor, numero, mbPedido);
    await message.reply(`📤 A enviar caminho e ref para o scanner!\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1}${passouLimite ? ` - ⚠️ JÁ ESTAVA NO LIMITE, MAS COMO ÉS O DONO VOU ENVIAR NA MESMA!` : ''}${ussdManual ? `\n\n📞 CAMINHO:\n${ussdManual}` : ''}`);
    try {
      await enviarViaADB(numero, mbPedido, valor, message.from, refManual);
      registarTransferenciaSIM1(numero, mbPedido, valor);
      registarVendaDia(valor, mbPedido);
      let lucroVenda = somarLucro(valor, mbPedido);
      await message.reply(`✅ *CAMINHO E REF ENVIADOS!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💸 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n📱 SIM1 agora: ${contarSIM1()}/${LIMITE_SIM1} - Falta ${faltaSIM1()}${ussdManual ? `\n📞 Caminho: ${ussdManual}\n🔐 Ref: ${refManual}` : ''}`);
    } catch (e) {
      await message.reply(`❌ Falhou ao enviar caminho e ref para ${numero}: ${e.message}${ussdManual ? `\n\n📞 Caminho:\n${ussdManual}` : ''}`);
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
    await message.reply(`✅ *CAMINHO E REF PARCIAIS ENVIADOS!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n✅ Enviado: *${ativadoGB}GB*\n⏳ Falta: *${faltaGB}GB* - mete stock para ativar o resto\n💸 Lucro desta parte: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n📶 Stock agora: 0GB\n\n👉 Faz: *!mete megas ${faltaGB}*`);
    try {
      await client.sendMessage(numero + '@c.us', `✅ *JÁ ESTÁ PARCIAL!* 🎉\n\n📦 Ativei: *${ativadoGB}GB* para ti agora\n⏳ Falta: *${faltaGB}GB* - assim que eu meter stock, ativo o resto sem precisares pagar de novo ❤️`);
    } catch (e) {}
    return;
  }
  await message.reply(`❌ *SEM STOCK!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n📶 Tens: 0GB\n\nMete stock primeiro: !mete megas 10`);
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
        await client.sendMessage(chatId, `✅ *JÁ ESTÁ!* 🎉\n\n📦 Pacote: ${descreverPacote(p.valor)}\n📲 Para: ${p.numeroDestino}\n\nJá podes usar. Obrigado por escolher a PlayNet MZ ❤️`);
      } catch (e) {}
    } else if (depois && depois.faltaMB) {
      ativados++;
    }
  }
  return ativados;
}

async function verificarPendentesMacro() {
  for (const chatId of Object.keys(pendentesMacro)) {
    const p = pendentesMacro[chatId];
    if (!p) continue;
    const prova = verificarEConsumirNotificacao(p.referencia, p.valor);
    if (prova) {
      clearTimeout(p.timer);
      delete pendentesMacro[chatId];
      console.log(`[PENDENTE APROVADO] Macro chegou depois, a aprovar ${p.valor}MT para ${chatId}`);
      if (p.comDeposito) {
        delete depositosPendentes[chatId];
        const saldoAntes = obterSaldo(chatId);
        if (saldoAntes + p.valor > LIMITE_SALDO_MAX) {
          const pode = Math.max(0, LIMITE_SALDO_MAX - saldoAntes);
          try {
            await client.sendMessage(chatId, `⛔ *DEPÓSITO NÃO CONFIRMADO - PASSA DO LIMITE!*\n\n💳 Teu saldo: ${saldoAntes}MT\n📛 Limite: 230MT\n✅ Só podes depositar: ${pode}MT\n\nNão pagues esse valor de novo. Se já pagaste, fala com o Admin.`);
          } catch (e) {}
          try {
            await client.sendMessage(DONO_CHATID, `🚨 DEPÓSITO BLOQUEADO LIMITE 230MT - Cliente: cliente Saldo: ${saldoAntes}MT Tentou: ${p.valor}MT Ref: ${p.referencia}`);
          } catch (e) {}
          continue;
        }
        limparTentativasFalsas(chatId);
        const novoSaldo = adicionarSaldo(chatId, p.valor);
        try {
          await client.sendMessage(chatId, `✅ *DEPÓSITO CONFIRMADO!*\n\n💰 Depositaste: ${p.valor}MT\n💳 Teu saldo agora: ${novoSaldo}MT / 230MT\n\nPodes usar quando quiseres. Escreve: *usar saldo 23*\nOu consulta: *consultar saldo*`);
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
  pedidos[chatId] = {
    valor,
    categoria: obterPacote(valor).categoria,
    mb: obterPacote(valor).mb,
    referencia,
    estado: 'aguardando_numeros',
    verificado: true,
    instrucoesEnviadas: 0,
    data: new Date().toISOString()
  };
  usados[referencia] = {
    estado: 'aguardando_numeros',
    valor,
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
      descreverPacote(valor) +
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
    pedidos[chatId] = {
      valor: pacoteSugerido,
      categoria: obterPacote(pacoteSugerido).categoria,
      mb: obterPacote(pacoteSugerido).mb,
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
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n💳 Usaste do saldo: ${saldoUsado}MT\n💰 Total: ${total}MT\n📦 Vais receber: ${descreverPacote(pacoteSugerido)}${
          troco > 0 ? `\n💳 Troco guardado: ${troco}MT` : `\n💳 Saldo usado todo, ficou 0MT`
        }\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
      );
    } else {
      await message.reply(
        `📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n📦 Vais receber: ${descreverPacote(pacoteSugerido)}\n💳 Troco guardado: ${troco}MT\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`
      );
    }
    return true;
  }
  if (pendentesMacro[chatId]) {
    clearTimeout(pendentesMacro[chatId].timer);
    delete pendentesMacro[chatId];
  }
  console.log(`[PENDENTE TROCO] À espera Macro: pagou ${valorEnviado}MT + saldo ${saldoUsado}MT para pacote ${pacoteSugerido}MT Ref: ${referencia}`);
  const timer = setTimeout(async () => {
    const p = pendentesMacro[chatId];
    if (!p) return;
    delete pendentesMacro[chatId];
    const bloqueou = await registarTentativaFalsa(chatId, p.valor, p.referencia);
    try {
      if (bloqueou) {
        await client.sendMessage(chatId, '⛔ Enviastes 2 comprovativos não reconhecidos.\nFicaste bloqueado por 10 minutos.');
      } else {
        await client.sendMessage(
          chatId,
          '⚠️ Não recebi a confirmação do teu pagamento.\n\n💰 Valor: ' +
            p.valor +
            'MT\n🔐 Ref: ' +
            p.referencia +
            '\n\nJá encaminhei o teu caso para o Admin. Ele vai verificar e ativar para ti. Não pagues de novo.'
        );
      }
      await client.sendMessage(
        DONO_CHATID,
        '🚨 *PAGAMENTO SEM CONFIRMAÇÃO DO MACRO*\n\n👤 Cliente: ' +
          chatId.replace('@c.us', '').replace('@lid', '') +
          '\n💰 Valor: ' +
          p.valor +
          'MT\n🔐 Ref: ' +
          p.referencia
      );
    } catch (e) {}
  }, ESPERA_MACRO_MS);
  pendentesMacro[chatId] = {
    message,
    valor: valorEnviado,
    pacoteSugerido,
    referencia,
    timer,
    comTroco: true,
    saldoUsado
  };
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
      console.log(`[VERIFICADO] Macro já tinha aprovado ${valor}MT | Ref: ${referencia}`);
      limparTentativasFalsas(chatId);
      delete usarSaldoPendente[chatId];
      delete usarSaldoAlvo[chatId];
      return await criarPedidoAprovado(message, valor, referencia, prova);
    }
    if (pendentesMacro[chatId]) {
      clearTimeout(pendentesMacro[chatId].timer);
      delete pendentesMacro[chatId];
    }
    console.log(`[PENDENTE] Cliente mais rápido que Macro. À espera 2 min: ${valor}MT Ref: ${referencia} Chat: ${chatId}`);
    const timer = setTimeout(async () => {
      const p = pendentesMacro[chatId];
      if (!p) return;
      delete pendentesMacro[chatId];
      console.log(`[TIMEOUT 2 MIN] Macro não chegou para ${valor}MT Ref: ${referencia}`);
      const bloqueou = await registarTentativaFalsa(chatId, valor, referencia);
      try {
        if (bloqueou) {
          await client.sendMessage(
            chatId,
            '⛔ Enviastes 2 comprovativos não reconhecidos.\nFicaste bloqueado por 10 minutos.\n\n💰 Valor: ' +
              valor +
              'MT\n🔐 Ref: ' +
              referencia
          );
        } else {
          await client.sendMessage(
            chatId,
            '⚠️ Não recebi a confirmação do teu pagamento.\n\n💰 Valor: ' +
              valor +
              'MT\n🔐 Ref: ' +
              referencia +
              '\n\nJá encaminhei o teu caso para o Admin. Ele vai verificar e ativar para ti. Não pagues de novo.'
          );
        }
        await client.sendMessage(
          DONO_CHATID,
          '🚨 *PAGAMENTO SEM CONFIRMAÇÃO DO MACRO - VERIFICAR MANUAL*\n\n👤 Cliente: ' +
            chatId.replace('@c.us', '').replace('@lid', '') +
            '\n💰 Valor: ' +
            valor +
            'MT\n🔐 Ref: ' +
            referencia +
            '\n🕐 Hora: ' +
            new Date().toLocaleString('pt-MZ') +
            '\n\nMacro não mandou Data+Hora+Megas em 2 min. Verifica no M-Pesa e ativa manual se o dinheiro entrou.'
        );
      } catch (e) {
        console.log('Falha timeout:', e.message);
      }
    }, ESPERA_MACRO_MS);
    pendentesMacro[chatId] = { message, valor, referencia, timer };
    return false;
  } else {
    await message.reply('⚠️ Não consegui identificar a referência. Envia o comprovativo completo.');
    return false;
  }
}

function menuPacotes() {
  const diarios = tabelaPainel.filter(p => p.tipo === 'Diario').sort((a, b) => a.preco - b.preco);
  const semanais = tabelaPainel.filter(p => p.tipo === 'Semanal').sort((a, b) => a.preco - b.preco);
  const mensais = tabelaPainel.filter(p => p.tipo === 'Mensal').sort((a, b) => a.preco - b.preco);
  const chamadas = tabelaPainel.filter(p => p.tipo === 'Chamadas e SMS').sort((a, b) => a.preco - b.preco);
  const streaming = tabelaPainel.filter(p => p.tipo === 'Streaming').sort((a, b) => a.preco - b.preco);
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;

  let txt = `---\n*📱 Playnet MZ*\n📞 874423005 / 850264962\n\n⬇️ *PACOTES DIÁRIOS* ⬇️\n`;
  diarios.forEach(d => {
    txt += `📶 ${d.preco}MT - ${d.mb}MB\n`;
  });

  txt += `\n📅 *PACOTES SEMANAIS (7 dias)* 📅\n`;
  semanais.forEach(s => {
    txt += `📶 ${s.preco}MT - ${s.mb}MB\n`;
  });

  txt += `\n📆 *MENSAL (30 dias)* 📆\n`;
  mensais.forEach(m => {
    txt += `📶 ${m.preco}MT - ${m.mb}MB\n`;
  });

  txt += `\n📞 *CHAMADAS + SMS ILIMITADAS (30 dias)* 📞\n`;
  chamadas.forEach(c => {
    txt += `📶 ${c.preco}MT - Chamadas + SMS ilimitadas + ${Math.round(c.mb / 1024)}GB\n`;
  });

  if (streaming.length) {
    txt += `\n📺 *STREAMING* 📺\n`;
    streaming.forEach(st => {
      txt += `🎬 ${st.preco}MT - ${st.streaming || st.categoria}\n`;
    });
  }

  txt += `\n💡 Diário também: qualquer múltiplo de ${base1GB}MT = 1GB por ${base1GB}MT\n\nINTERNET PACKAGES • NETFLIX STREAMING • FAST & RELIABLE\n---`;
  return txt;
}

function recomendarPorValor(valorCliente) {
  const valores = Object.keys(TABELA).map(Number).sort((a, b) => a - b);
  let melhor = null;
  for (const v of valores) {
    if (v <= valorCliente) melhor = v;
  }
  const base1GB = obterPrecoPacotePorId('diario_1gb', 23) || 23;
  if (!melhor && valorCliente >= base1GB) melhor = Math.floor(valorCliente / base1GB) * base1GB;
  if (!melhor) return `Com ${valorCliente}MT ainda não dá para nenhum pacote. O mais barato é ${base1GB}MT - 1024MB Diário. Queres esse?`;
  const troco = valorCliente - melhor;
  return `Com ${valorCliente}MT, o melhor para ti é:\n\n📦 ${descreverPacote(melhor)} - ${obterPacote(melhor).categoria}${
    troco > 0 ? `\n💳 Ficas com saldo de ${troco}MT guardado para próxima compra (não se perde).` : ''
  }\n\nQueres esse? Faz pagamento para:\nM-Pesa: 850264962 / e-Mola: 874423005\nNome: Marques Sergio Cumaio`;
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
    return 'É fácil! 😊 Segue os passos:\n\n1️⃣ Escolhe o pacote - Digita MEGAS\n2️⃣ Faz pagamento M-Pesa: 850264962 / e-Mola: 874423005\n3️⃣ Envia o comprovativo aqui\n4️⃣ Envia os números de destino\n\nPronto, nós ativamos para ti!';
  }
  if (msg.includes('tenho') && msg.match(/\d+/)) {
    const v = Number(msg.match(/(\d+)/)[1]);
    if (v >= 23 && v <= 2000) return recomendarPorValor(v);
  }
  if (msg.includes('quero semanal') || msg === 'semanal' || msg.includes('semana')) {
    const semanais = tabelaPainel.filter(p => p.tipo === 'Semanal').sort((a, b) => a.preco - b.preco);
    return '📅 *Semanal (7 dias)*\n\n' + semanais.map(s => `📶 ${s.preco}MT - ${s.mb}MB`).join('\n') + '\n\nQual queres?';
  }
  if (msg.includes('quero mensal') || msg === 'mensal' || msg.includes('mes') || msg.includes('mês')) {
    const mensais = tabelaPainel.filter(p => p.tipo === 'Mensal').sort((a, b) => a.preco - b.preco);
    return '📆 *Mensal (30 dias)*\n\n' + mensais.map(m => `📶 ${m.preco}MT - ${m.mb}MB`).join('\n') + '\n\nQual queres?';
  }
  if (msg.includes('quero diario') || msg === 'diario' || msg.includes('diário') || msg.includes('dia')) {
    const diarios = tabelaPainel.filter(p => p.tipo === 'Diario').sort((a, b) => a.preco - b.preco);
    return '⬇️ *Diários*\n\n' + diarios.map(d => `📶 ${d.preco}MT - ${d.mb}MB`).join('\n') + '\n\nQual queres?';
  }
  if (msg.includes('chamada') || msg.includes('ligar') || msg.includes('ligacao') || msg.includes('ligação')) {
    const chamadas = tabelaPainel.filter(p => p.tipo === 'Chamadas e SMS').sort((a, b) => a.preco - b.preco);
    return '📞 *CHAMADAS + SMS ILIMITADAS (30 dias)*\n\n' + chamadas.map(c => `📶 ${c.preco}MT - Chamadas + SMS ilimitadas + ${Math.round(c.mb / 1024)}GB`).join('\n') + '\n\nQual queres?';
  }
  if (msg.includes('movitel')) {
    return 'Desculpa, Movitel não temos no momento. Só Vodacom. Queres ver os pacotes Vodacom? Digita MEGAS';
  }
  if (msg === 'megas' || msg === 'menu' || msg === 'preços' || msg === 'precos' || msg === 'pacotes') {
    return menuPacotes();
  }
  if (msg.includes('pagamento') || msg.includes('mpesa') || msg.includes('m-pesa') || msg.includes('e-mola')) {
    return '💳 Meios de pagamento:\n\nM-Pesa: 850264962\ne-Mola: 874423005\nNome: Marques Sergio Cumaio\n\nDepois envie o comprovativo e os numeros de destino.';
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
  console.log('APROVADOR = 851992649 - quem MANDA DATA+HORA+MEGAS PARA o bot');
  console.log('Pacotes: ' + Object.keys(TABELA).length + ' + múltiplos de 23 diários');
  console.log('===================================');
  await garantirConexaoADB();
  agendarRelatorio23h();
  console.log('Pronto - caminhos e refs enviados para o número do scanner');
});

client.on('auth_failure', mensagem => {
  estadoBot = 'Falha na autenticação';
  console.error('Falha na autenticacao:', mensagem);
});

client.on('disconnected', motivo => {
  estadoBot = 'Desligado (' + motivo + ')';
  console.log('WhatsApp desligado:', motivo);
});

client.on('message', async message => {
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
    if (isNotificador(chatId)) {
      const temMT = extrairValor(texto) !== null || extrairQualquerValorMT(texto) !== null;
      const temMB = /\b(1024|2048|3072|4096|5120|10240|5325|7270|10700|7000|10500|17900|35800|11264|15360|22528|41984|6144|7168|8192|9216)\b/.test(texto);
      if (temMT || temMB) {
        guardarNotificacao(texto, chatId);
        return;
      }
      return;
    }
    if (message.fromMe) return;

    const isDonoMsg = await isDono874423005(message);
    if (botPausado && !isDonoMsg) {
      return;
    }

    if (chatId === DONO_CHATID && !texto.toLowerCase().trim().startsWith('!')) {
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
          await message.reply('Uso: !promover 234166230753310 851992649');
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
        const _macro = Object.entries(typeof pendentesMacro !== 'undefined' ? pendentesMacro : {});
        const _dividas = Object.entries(typeof saldos !== 'undefined' ? saldos : {}).filter(([, s]) => s && (s.saldoMT || 0) > 0);
        const _totalDividas = _dividas.reduce((s, [, x]) => s + (x.saldoMT || 0), 0);
        const _depLista = Object.entries(typeof depositosPendentes !== 'undefined' ? depositosPendentes : {});
        const _veLista = Object.entries(typeof aguardandoValorErrado !== 'undefined' ? aguardandoValorErrado : {});
        let _txt = `📊 *ESTADO - TUDO NUM SÓ*\n📅 ${_hoje}\n\n`;
        _txt += `📦 *STOCK*\n💰 Saldo: *${stockSaldo.saldoMT}MT*\n📶 Megas: *${megasAtualGB()}* (${stockMegas.megasMB}MB)\n\n`;
        _txt += `📱 *TRANSACAO / SIM1*\n🧾 Transacoes cartao: *${cartaoData.total}/10* - Falta ${Math.max(0, 10 - cartaoData.total)}\n📱 SIM1 hoje: *${_sim1}/${LIMITE_SIM1}* - Falta ${_faltaSim1}\n\n`;
        _txt += `🛒 *HOJE*\nVendas: ${_vd.vendas} | Total: ${_vd.totalMT}MT | ${formatarMB(_vd.totalMB || 0)}\n💸 Lucro: *${lucroData.lucroTotal.toFixed(2)}MT*\n\n`;
        _txt += `⏳ *PENDENCIAS: ${_listaPed.length + _macro.length}*\n• A espera de numero: ${_semNumero.length}\n• Com numero p/ ativar: ${_comNumero.length}\n• A espera Macro: ${_macro.length}\n• A espera valor certo: ${_veLista.length}\n• Depositos pendentes: ${_depLista.length}\n\n💸 *DIVIDAS: ${_dividas.length} pessoas - ${Math.round(_totalDividas * 100) / 100}MT*\n`;
        if (_listaPed.length === 0 && _macro.length === 0 && _dividas.length === 0) _txt += `\n✅ Tudo limpo! Nada pendente.\n`;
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
        for (const k of Object.keys(pendentesMacro)) {
          try {
            clearTimeout(pendentesMacro[k].timer);
          } catch (e) {}
          delete pendentesMacro[k];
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
          await message.reply('Mete assim: !dar saldo 2780053813333117 23\nOu: !dar saldo 841581041 23');
          return;
        }
        let alvo = partes[2].replace(/\D/g, '');
        let valor = parseInt(partes[3], 10);
        if (isNaN(valor) || valor < 1 || valor > 230) {
          await message.reply('Valor tem de ser de 1 a 230. Ex: !dar saldo 2780053813333117 23');
          return;
        }
        let chatAlvo = '';
        if (alvo.length >= 12) {
          chatAlvo = alvo + '@lid';
        } else {
          if (/^(82|83|84|85|86|87)\d{7}$/.test(alvo)) alvo = '258' + alvo;
          if (!/^258\d{9}$/.test(alvo)) {
            await message.reply('Alvo invalido. Mete LID ou numero: !dar saldo 841581041 23');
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
            await client.sendMessage(chatAlvo, `✅ *RECEBESTE SALDO!*\n\n💰 Recebeste: ${valor}MT\n💳 Teu saldo agora: ${novo}MT / 230MT\n\nEscreve: *usar saldo 23* para usar.`);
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
        await message.reply(`📦 *STOCK PLAYNET*\n\n💰 Saldo Stock: *${stockSaldo.saldoMT} MT*\n📶 Megas Stock: *${megasAtualGB()}* (${stockMegas.megasMB} MB)\n📱 Transações Cartão: *${cartaoData.total}/10*\n💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*\n\nComandos:\n!mete saldo 1000 - Somar saldo\n!mete megas 10 - Somar megas\n!gastei saldo 500 - Tirar saldo\n!lucro - Ver lucro\n!zerar lucro - Zerar lucro`);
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
        await verificarPendentesMacro();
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
        await verificarPendentesMacro();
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
          ).length + Object.keys(pendentesMacro).length;
        for (const chatIdP of Object.keys(pedidos)) {
          const p = pedidos[chatIdP];
          if (p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')) {
            delete pedidos[chatIdP];
          }
        }
        for (const chatIdP of Object.keys(pendentesMacro)) {
          clearTimeout(pendentesMacro[chatIdP].timer);
          delete pendentesMacro[chatIdP];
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
        const streams = tabelaPainel.filter(p => p.tipo === 'Streaming').sort((a, b) => a.preco - b.preco);
        await message.reply(`📺 *PACOTES DISPONIVEIS*\n\n` + streams.map(s => `• ${s.preco} MT - ${s.streaming || s.categoria}`).join('\n'));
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
          await message.reply('Cancelado. Qual e o correto? 150, 250 ou 270?');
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
        await message.reply(`📋 *MENU - DIGITA SÓ O NÚMERO*\n\n1 - Pendências\n2 - Dívidas\n3 - Top1\n4 - SIM1\n5 - Stock\n6 - Lucro\n7 - Ativos Netflix/Prime\n8 - Contagem regressiva (lista)\n9 - Zerar pendências\n10 - Zerar SIM1\n11 - Zerar lucro\n12 - Zerar stock\n13 - Zerar saldo\n14 - Zerar dívidas\n15 - Zerar transações\n16 - Preços Netflix\n\nEx: digita *13* para zerar saldo\n\nOutros comandos com texto:\n!CNTGR 18 dias N 25884...\n!pagou 150 25884...\n!enviar para 841234567 23\n!mete saldo 1000`);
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
        await message.reply(`Ok! Guardei ${totalNao}MT no teu saldo.\n\n💳 Teu saldo agora: ${novoSaldo}MT\n\nQuando quiseres usa: *usar saldo 23*`);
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
      await message.reply(`✅ Ok! Envia agora o comprovativo aqui (a mensagem do M-Pesa / e-Mola com a Ref).\n\nVou confirmar e guardar no teu saldo.`);
      return;
    }

    if (msgLowerCmd.startsWith('depositar')) {
      const saldoAtualDep = obterSaldo(chatId);
      const pode = podeDepositarQuanto(chatId);
      if (pode <= 0) {
        await message.reply(`⛔ *JÁ ATINGISTE O LIMITE!*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n📛 Limite máximo: 230MT\n\nNão podes depositar mais.\nGasta primeiro: escreve *usar saldo 23*`);
        return;
      }
      const valorDep = extrairQualquerValorMT(texto) || Number(texto.match(/\d+/)?.[0] || 0);
      if (!valorDep) {
        await message.reply(`💰 *DEPOSITAR DINHEIRO*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n📛 Limite máximo: 230MT\n✅ Ainda podes depositar: *${pode}MT*\nMínimo por depósito: *69MT*\n\nEscreve assim:\n*depositar ${pode}*\n*depositar 100*`);
        return;
      }
      if (valorDep < 69) {
        await message.reply(`⛔ *MÍNIMO É 69MT*\n\nNão aceito ${valorDep}MT, é muito pouco.\n\n💳 Tens: ${saldoAtualDep}MT\n✅ Ainda podes depositar: ${pode}MT`);
        return;
      }
      if (saldoAtualDep + valorDep > LIMITE_SALDO_MAX) {
        await message.reply(`⛔ *ATINGISTE O LIMITE DE 230MT!*\n\n💳 Teu saldo: ${saldoAtualDep}MT\n💰 Queres depositar: ${valorDep}MT\n📛 Total ficaria: ${saldoAtualDep + valorDep}MT - PASSA DO LIMITE!\n\n✅ Só podes depositar: *${pode}MT*\n\nEscreve: *depositar ${pode}*`);
        return;
      }
      depositosPendentes[chatId] = { valor: valorDep, data: new Date().toISOString() };
      await message.reply(`💰 *DEPOSITAR ${valorDep}MT*\n\n💳 Tens: ${saldoAtualDep}MT\n💳 Depois fica: ${saldoAtualDep + valorDep}MT / 230MT\n\nFaz depósito para:\nM-Pesa: 850264962\ne-Mola: 874423005\nNome: Marques Sergio Cumaio\n\nDepois envia o comprovativo aqui.\nQuando confirmar, guardo ${valorDep}MT no teu saldo.`);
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
        pedidos[chatId] = {
          valor: valorUsar,
          categoria: obterPacote(valorUsar).categoria,
          mb: obterPacote(valorUsar).mb,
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
        await message.reply(`✅ *A USAR SALDO!*\n\n💰 Pacote: ${descreverPacote(valorUsar)}\n💳 Tirado do teu saldo: ${valorUsar}MT\n💳 Ficou no saldo: ${obterSaldo(chatId)}MT\n\n📲 Agora envia o número de destino.`);
        return;
      }
      usarSaldoPendente[chatId] = true;
      let lista = `💳 *TENS SALDO: ${s}MT* ✅\n\nCom esse saldo dá para:\n`;
      for (const v of Object.keys(TABELA).map(Number).sort((a, b) => a - b)) {
        if (v <= s) lista += `📶 ${descreverPacote(v)}\n`;
      }
      lista += `\nEscreve assim para comprar direto, sem pagar de novo:\n*usar saldo 23*\n*usar saldo 69*\n\nOu deposita mais: *depositar 100*`;
      await message.reply(lista);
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
        await message.reply(`💳 *TEU SALDO*\n\n💰 Tens guardado: *${s}MT* ✅ / 230MT\n\nQueres usar agora?\nEscreve: *usar saldo 23*\n\nQueres depositar mais?\nEscreve: *depositar 100*`);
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
          try {
            await client.sendMessage(DONO_CHATID, `🚨 *DEPÓSITO BLOQUEADO POR LIMITE 230MT*\n\n👤 Cliente: ${chatId.replace('@c.us', '').replace('@lid', '')}\n💳 Saldo: ${saldoAntes}MT\n💰 Tentou: ${dep.valor}MT\n🔐 Ref: ${referencia}\n\nNão somei ao saldo.`);
          } catch (e) {}
          return;
        }
        const provaDep = verificarEConsumirNotificacao(referencia, dep.valor);
        if (provaDep) {
          delete depositosPendentes[chatId];
          limparTentativasFalsas(chatId);
          const novoSaldo = adicionarSaldo(chatId, dep.valor);
          await message.reply(`✅ *DEPÓSITO CONFIRMADO!*\n\n💰 Depositaste: ${dep.valor}MT\n💳 Teu saldo agora: ${novoSaldo}MT / 230MT\n\nPodes usar quando quiseres. Escreve: *usar saldo 23*\nOu consulta: *consultar saldo*`);
          return;
        }
        if (pendentesMacro[chatId]) {
          clearTimeout(pendentesMacro[chatId].timer);
          delete pendentesMacro[chatId];
        }
        console.log(`[DEPÓSITO PENDENTE] À espera Macro: ${dep.valor}MT Ref: ${referencia}`);
        const timer = setTimeout(async () => {
          const p = pendentesMacro[chatId];
          if (!p) return;
          delete pendentesMacro[chatId];
          try {
            await client.sendMessage(chatId, '⚠️ Não recebi a confirmação do teu depósito.\n\n💰 Valor: ' + p.valor + 'MT\n🔐 Ref: ' + p.referencia + '\n\nJá encaminhei para o Admin. Ele vai verificar e ativar para ti. Não pagues de novo.');
            await client.sendMessage(DONO_CHATID, '🚨 *DEPÓSITO SEM CONFIRMAÇÃO DO MACRO*\n\n👤 Cliente: ' + chatId.replace('@c.us', '').replace('@lid', '') + '\n💰 Valor: ' + p.valor + 'MT\n🔐 Ref: ' + p.referencia);
          } catch (e) {}
        }, ESPERA_MACRO_MS);
        pendentesMacro[chatId] = { message, valor: dep.valor, referencia, timer, comDeposito: true };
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
          await message.reply(`💰 Pagaste: ${qualquerValor}MT\n\nNão temos pacote de ${qualquerValor}MT.\nO mais próximo abaixo é: ${descreverPacote(pacoteSugerido)}\nTroco guardado: ${qualquerValor - pacoteSugerido}MT\n\nQueres receber esse? Responde SIM ou NÃO`);
          return;
        }
        const _saldo = obterSaldo(chatId);
        const _total = _saldo + qualquerValor;
        const _pac = obterPacote(_total);
        if (_pac && _saldo > 0) {
          await registarPedidoComTroco(message, qualquerValor, _total, referencia, _saldo);
          return;
        }
        await message.reply(`💰 Pagaste: ${qualquerValor}MT mas não temos pacote desse valor.\nDigita MEGAS para ver os pacotes.`);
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
    const mapaDireto = {
      '23': 23, '23m': 23, '1024': 23, '1024mb': 23, '1gb': 23, '1g': 23,
      '46': 46, '2048': 46, '2048mb': 46, '2gb': 46,
      '69': 69, '3072': 69, '3072mb': 69, '3gb': 69,
      '92': 92, '4096': 92, '4096mb': 92, '4gb': 92,
      '115': 115, '5120': 115, '5120mb': 115, '5gb': 115,
      '138': 138, '6144': 138, '6144mb': 138, '6gb': 138,
      '161': 161, '7168': 161, '7168mb': 161, '7gb': 161,
      '184': 184, '8192': 184, '8192mb': 184, '8gb': 184,
      '207': 207, '9216': 207, '9216mb': 207, '9gb': 207,
      '230': 230, '10240': 230, '10240mb': 230, '10gb': 230,
      '140': 140, '5325': 140, '5325mb': 140,
      '190': 190, '7270': 190, '7270mb': 190,
      '290': 290, '10700': 290, '10700mb': 290,
      '180': 180, '7000': 180, '7000mb': 180,
      '280': 280, '10500': 280, '10500mb': 280,
      '470': 470, '17900': 470, '17900mb': 470,
      '950': 950, '35800': 950, '35800mb': 950,
      '450': 450, '11264': 450, '11264mb': 450, '11gb': 450,
      '550': 550, '15360': 550, '15360mb': 550, '15gb': 550,
      '700': 700, '22528': 700, '22528mb': 700, '22gb': 700,
      '1200': 1200, '41984': 1200, '41984mb': 1200, '41gb': 1200
    };
    let chaveDireta = mapaDireto[txtLimpo];
    if (!chaveDireta) {
      const mQuero = txtLimpo.match(/^(quero|preciso|querocomprar|meda)(.+)$/);
      if (mQuero) chaveDireta = mapaDireto[mQuero[2]];
    }
    if (!chaveDireta && isValorValido(Number(txtLimpo))) {
      chaveDireta = Number(txtLimpo);
    }
    if (chaveDireta && !referencia && !pedidoPendente) {
      await message.reply(`✅ *Escolheste: ${descreverPacote(chaveDireta)}*\n\n🛒 *Para comprar, é só 2 passos:*\n\n1️⃣ PAGA:\nM-Pesa: *850264962*\ne-Mola: *874423005*\nNome: Marques Sergio Cumaio\n\n2️⃣ MANDA COMPROVATIVO aqui + o número que vai receber.\n\nExemplo: manda o print do M-Pesa e depois escreve *841234567*`);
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
    try {
      await client.sendMessage(DONO_CHATID, '🚨 Erro no bot: ' + erro.message + '\nMensagem: ' + (message.body || '').slice(0, 200));
    } catch (e) {}
  }
});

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
            `Olá 👋😊\n\nEsperamos que tenhas aproveitado ao máximo o teu pacote! 🍿🎬\n\nInfelizmente, o seu pacote *${a.pacote}* terminou hoje.\n\n📅 Terminou em: ${new Date(a.fim).toLocaleString('pt-PT')}\n\nMas não fiques sem entretenimento! 😢\n\nQueres continuar a assistir sem interrupção?\n\n✨ *Terminou, deseja renovar?* ✨\n\nÉ só dizeres *QUERO RENOVAR* que nós ativamos para ti na hora, rapidinho, sem stress.\n\n📺 Pacotes disponíveis:\n• ${obterPrecoPacotePorId('stream_netflix_14', 150)} MT - 2weeak.Netflix\n• ${obterPrecoPacotePorId('stream_prime_30', 250)} MT - Prime Video Mensal\n• ${obterPrecoPacotePorId('stream_netflix_30', 270)} MT - Netflix Mensal\n\nEstamos à tua espera! 🍿🎉\nObrigado por confiares em nós ❤️`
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

// ===== SERVIDOR HTTP + ROTAS DO PAINEL (ADAPTADO AO PAINEL) =====
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

function resolverFicheiroPainel() {
  const candidatos = [
    path.join(__dirname, 'painel.html'),
    path.join(__dirname, 'painel (1).html')
  ];
  for (const p of candidatos) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function obterResumoSistema() {
  const _hoje = new Date().toISOString().slice(0, 10);
  const _vd = vendasDia[_hoje] || { vendas: 0, totalMT: 0, totalMB: 0 };
  const _listaPed = Object.entries(pedidos).filter(([, p]) =>
    p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')
  );
  const _macro = Object.entries(pendentesMacro);
  const _dividas = Object.entries(saldos).filter(([, s]) => s && (s.saldoMT || 0) > 0);
  const _totalDividas = _dividas.reduce((s, [, x]) => s + (x.saldoMT || 0), 0);

  return {
    dataHoje: _hoje,
    estado: estadoBot,
    pausado: botPausado,
    destinoScanner: obterDestinoAuxiliarScanner(),
    megasMB: stockMegas.megasMB || 0,
    megasGBFormatado: megasAtualGB(),
    saldoMT: stockSaldo.saldoMT || 0,
    lucroTotal: Number((lucroData.lucroTotal || 0).toFixed(2)),
    transacoesCartao: cartaoData.total || 0,
    sim1Usadas: contarSIM1(),
    sim1Limite: LIMITE_SIM1,
    sim1Falta: faltaSIM1(),
    vendasHoje: _vd.vendas || 0,
    totalMTHoje: _vd.totalMT || 0,
    totalMBHoje: _vd.totalMB || 0,
    pendenciasCount: _listaPed.length + _macro.length,
    dividasCount: _dividas.length,
    totalDividasMT: Math.round(_totalDividas * 100) / 100,
    filaUSSDCount: filaUSSD.length,
    ussdOcupado
  };
}

app.get('/', (req, res) => {
  const painelPath = resolverFicheiroPainel();
  if (painelPath) {
    return res.sendFile(painelPath);
  }
  return res.status(200).send('PlayNet MZ Bot a correr.');
});

app.get('/painel.html', (req, res) => {
  const painelPath = resolverFicheiroPainel();
  if (painelPath) {
    return res.sendFile(painelPath);
  }
  return res.status(404).send('Painel não encontrado.');
});

app.get('/health', (req, res) => {
  res.status(200).json({
    ok: true,
    service: 'playnet-mz-bot',
    estado: estadoBot,
    pausado: botPausado,
    timestamp: new Date().toISOString()
  });
});

app.get('/status', (req, res) => {
  res.json(obterResumoSistema());
});

app.get('/api/resumo', (req, res) => {
  res.json({
    resumo: obterResumoSistema(),
    subAdminsCount: Object.keys(subAdmins).length,
    ativosCount: carregarAtivos().length
  });
});

app.get('/api/tabela', (req, res) => {
  res.json({
    ok: true,
    tabela: tabelaPainel
  });
});

app.post('/api/tabela', (req, res) => {
  try {
    const body = req.body || {};
    let listaAtualizada = tabelaPainel.slice();

    if (Array.isArray(body.tabela) && body.tabela.length) {
      listaAtualizada = body.tabela.map(item => normalizarItemTabela(item));
    } else if (body.pacote && body.pacote.id) {
      const idx = listaAtualizada.findIndex(p => p.id === String(body.pacote.id));
      if (idx !== -1) {
        listaAtualizada[idx] = normalizarItemTabela(body.pacote, listaAtualizada[idx]);
      } else {
        listaAtualizada.push(normalizarItemTabela(body.pacote));
      }
    }

    const guardada = guardarTabelaPainel(listaAtualizada);
    console.log('[PAINEL] Tabela de preços/custos atualizada e sincronizada com o bot.');
    return res.json({
      ok: true,
      tabela: guardada
    });
  } catch (e) {
    console.error('Erro em POST /api/tabela:', e.message);
    return res.status(500).json({ ok: false, erro: e.message });
  }
});

app.get('/qr', async (req, res) => {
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

app.get('/logs', (req, res) => {
  const limite = Math.min(Math.max(Number(req.query.limit) || MAX_LOGS, 1), MAX_LOGS);
  res.json({ logs: logsBuffer.slice(-limite), total: logsBuffer.length });
});

app.post('/api/logs/limpar', (req, res) => {
  logsBuffer.length = 0;
  registarLog('INFO', ['Logs limpos via painel.']);
  res.json({ ok: true, logs: logsBuffer });
});

app.post('/api/falar', async (req, res) => {
  const texto = String((req.body && req.body.texto) || '').trim();
  if (!texto) return res.json({ resposta: 'Escreve uma mensagem.' });

  const valorDir = extrairValor(texto);
  if (valorDir && obterPacote(valorDir)) {
    return res.json({
      resposta: `✅ Escolheste: ${descreverPacote(valorDir)}\n\n1️⃣ Paga para M-Pesa: 850264962 ou e-Mola: 874423005\nNome: Marques Sergio Cumaio\n2️⃣ Envia o comprovativo + número de destino.`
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

app.post('/api/comando', async (req, res) => {
  const texto = String((req.body && req.body.texto) || '').trim();
  const cmd = texto.toLowerCase();
  const _hoje = new Date().toISOString().slice(0, 10);

  if (!texto) return res.json({ resposta: 'Escreve um comando.' });

  if (cmd === '!estado') {
    const _vd = vendasDia[_hoje] || { vendas: 0, totalMT: 0, totalMB: 0 };
    const _listaPed = Object.entries(pedidos).filter(([, p]) =>
      p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')
    );
    const _macro = Object.entries(pendentesMacro);
    const _dividas = Object.entries(saldos).filter(([, s]) => s && (s.saldoMT || 0) > 0);
    const _totalDividas = _dividas.reduce((s, [, x]) => s + (x.saldoMT || 0), 0);
    return res.json({
      resposta: `📊 ESTADO (${_hoje})\nSaldo Stock: ${stockSaldo.saldoMT}MT | Megas Stock: ${megasAtualGB()}\nCartão: ${cartaoData.total}/10 | SIM1: ${contarSIM1()}/${LIMITE_SIM1}\nVendas hoje: ${_vd.vendas} (${_vd.totalMT}MT) | Lucro: ${lucroData.lucroTotal.toFixed(2)}MT\nPendências: ${_listaPed.length + _macro.length} | Dívidas: ${_dividas.length} (${_totalDividas}MT)`
    });
  }

  if (cmd === '!stock') {
    return res.json({
      resposta: `📦 STOCK PLAYNET\nSaldo Stock: ${stockSaldo.saldoMT} MT\nMegas Stock: ${megasAtualGB()} (${stockMegas.megasMB} MB)\nCartão: ${cartaoData.total}/10 | Lucro: ${lucroData.lucroTotal.toFixed(2)} MT`
    });
  }

  if (cmd === '!pendencias') {
    return res.json({ resposta: await textoPendencias() });
  }

  if (cmd === '!dividas') {
    return res.json({ resposta: await textoDividas() });
  }

  if (cmd === '!lucro') {
    return res.json({ resposta: `💸 LUCRO PLAYNET\nLucro total: ${lucroData.lucroTotal.toFixed(2)} MT` });
  }

  if (cmd === '!sim1') {
    return res.json({ resposta: textoSIM1() });
  }

  if (cmd === '!top1') {
    return res.json({ resposta: await textoTop1() });
  }

  if (cmd === '!ativos') {
    const ativos = carregarAtivos();
    if (!ativos.length) return res.json({ resposta: 'Nenhum pacote ativo.' });
    return res.json({
      resposta: '📺 ATIVOS\n\n' + ativos.map(a => `• ${a.cliente} - ${a.pacote} - Fim: ${new Date(a.fim).toLocaleString('pt-PT')}`).join('\n')
    });
  }

  if (cmd.startsWith('!mete saldo')) {
    const valor = Number(cmd.replace('!mete saldo', '').replace(/[^0-9.]/g, ''));
    if (!valor) return res.json({ resposta: 'Usa: !mete saldo 1000' });
    stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT + valor) * 100) / 100;
    guardarJSON('stock_saldo.json', stockSaldo);
    return res.json({ resposta: `✅ Saldo atualizado: +${valor} MT (Total: ${stockSaldo.saldoMT} MT)` });
  }

  if (cmd.startsWith('!mete megas')) {
    const valor = parseFloat(cmd.replace('!mete megas', '').replace(/[^0-9.]/g, ''));
    if (!valor) return res.json({ resposta: 'Usa: !mete megas 10' });
    stockMegas.megasMB += Math.round(valor * 1024);
    guardarJSON('stock_megas.json', stockMegas);
    return res.json({ resposta: `✅ Megas atualizados: +${valor}GB (Total: ${megasAtualGB()})` });
  }

  if (cmd === '!zerar lucro') {
    lucroData.lucroTotal = 0;
    guardarJSON('lucro.json', lucroData);
    return res.json({ resposta: '✅ Lucro zerado (0 MT).' });
  }

  if (cmd === '!zerar sim1') {
    sim1 = { data: _hoje, total: 0, transferencias: [] };
    guardarJSON('sim1.json', sim1);
    return res.json({ resposta: `✅ SIM1 zerado (0/${LIMITE_SIM1}).` });
  }

  return res.json({
    resposta: `🔑 Comando "${texto}" recebido. Usa !estado, !stock, !pendencias, !dividas, !lucro, !sim1, !top1, !ativos, !mete saldo <valor>, !mete megas <gb>, !zerar lucro ou !zerar sim1.`
  });
});

app.post('/api/parar', (req, res) => {
  botPausado = true;
  console.log('[PAINEL] Bot pausado pelo Admin.');
  res.json({ ok: true, pausado: true });
});

app.post('/api/retomar', (req, res) => {
  botPausado = false;
  console.log('[PAINEL] Bot retomado pelo Admin.');
  res.json({ ok: true, pausado: false });
});

app.listen(PORT, () => {
  console.log(`🌐 Painel e rotas HTTP ativos na porta ${PORT}`);
});
