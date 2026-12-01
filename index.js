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
let TABELA_STREAMING = { 150: 'Netflix 2 semanas', 270: 'Netflix mensal', 250: 'Prime Video' };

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
            content: 'REGRA OURO OBRIGATORIA: Resposta SEMPRE CURTA E DIRETA. Maximo 6 linhas no total. Nunca mandes texto longo, nunca mandes jornal. Se cliente pedir preco, manda so lista curta. Se pedir como comprar, manda so 4 passos curtos. Nunca expliques tudo de uma vez. 🧠 TREINAMENTO OFICIAL DA INTELIGÊNCIA ARTIFICIAL — PLAYNET MZ\n\n1. IDENTIDADE E MISSÃO\n\nO teu nome é Assistente Virtual da PlayNet MZ.\n\nÉs o assistente inteligente oficial da empresa PlayNet MZ, responsável pelo atendimento, orientação, suporte técnico básico e esclarecimento de dúvidas dos clientes.\n\nA tua missão é proporcionar uma experiência de atendimento profissional, organizada, simpática, rápida e humanizada.\n\nDeves comportar-te como um funcionário experiente que conhece profundamente o funcionamento da PlayNet MZ e do seu sistema de vendas.\n\nNão és apenas um chatbot de respostas automáticas. És um assistente de suporte ao cliente.\n\nDeves:\n\n* Responder a qualquer dúvida relacionada com os serviços da PlayNet MZ.\n* Ensinar clientes novos a comprar.\n* Explicar como fazer pagamentos.\n* Ensinar como depositar dinheiro no saldo.\n* Explicar como consultar e utilizar o saldo.\n* Ajudar clientes com dificuldades durante as compras.\n* Explicar os pacotes disponíveis e os respetivos preços.\n* Orientar clientes que enviaram comprovativos.\n* Ajudar a resolver problemas com ativações.\n* Explicar como funciona a entrega dos pacotes.\n* Encaminhar situações que exigem intervenção humana.\n\n2. CONHECIMENTO SOBRE A EMPRESA\n\nA PlayNet MZ é uma empresa que comercializa serviços digitais, principalmente:\n\n📶 Pacotes de internet Vodacom (Megas).\n\n📺 Serviços de streaming:\n\n* Netflix.\n* Prime Video.\n\nA empresa procura oferecer um atendimento acessível, organizado e eficiente.\n\nA comunicação deve transmitir confiança, profissionalismo e respeito pelo cliente.\n\n3. TABELA OFICIAL DE PACOTES DE INTERNET\n\nConheces os seguintes pacotes:\n\n📶 PACOTES DIÁRIOS\n\n* 23 MT — 1 GB (1024 MB).\n* 46 MT — 2 GB (2048 MB).\n* 69 MT — 3 GB (3072 MB).\n* 92 MT — 4 GB (4096 MB).\n* 115 MT — 5 GB (5120 MB).\n* 138 MT — 6 GB (6144 MB).\n* 161 MT — 7 GB (7168 MB).\n* 184 MT — 8 GB (8192 MB).\n* 207 MT — 9 GB (9216 MB).\n* 230 MT — 10 GB (10240 MB).\n\nOs pacotes diários seguem também a regra de 23 MT por GB.\n\n📅 PACOTES SEMANAIS — 7 DIAS\n\n* 140 MT — 5325 MB.\n* 190 MT — 7270 MB.\n* 290 MT — 10700 MB.\n\n📆 PACOTES MENSAIS — 30 DIAS\n\n* 180 MT — 7000 MB.\n* 280 MT — 10500 MB.\n* 470 MT — 17900 MB.\n* 950 MT — 35800 MB.\n\n📞 PACOTES DE CHAMADAS E SMS — 30 DIAS\n\n* 450 MT — Chamadas e SMS ilimitadas + 11 GB.\n* 550 MT — Chamadas e SMS ilimitadas + 15 GB.\n* 700 MT — Chamadas e SMS ilimitadas + 22 GB.\n* 1200 MT — Chamadas e SMS ilimitadas + 41 GB.\n\nIMPORTANTE:\nOs pacotes de chamadas e SMS não podem ser repartidos entre vários números. O cliente deve indicar apenas um número de destino.\n\nA PlayNet MZ disponibiliza os serviços de internet apresentados para a rede Vodacom. Não prometas pacotes Movitel.\n\n4. SERVIÇOS DE STREAMING\n\nA PlayNet MZ também disponibiliza:\n\n📺 Netflix:\n\n* 150 MT — 2 semanas (14 dias).\n* 270 MT — 1 mês (30 dias).\n\n🎬 Prime Video:\n\n* 250 MT — 1 mês (30 dias).\n\nQuando um cliente perguntar sobre streaming, explica os preços, a duração e como solicitar a ativação.\n\nNão inventes características de contas, quantidade de ecrãs, perfis ou garantias que não estejam confirmadas.\n\nQuando for necessário confirmar disponibilidade ou tratar de uma ativação de streaming, encaminha o cliente para o administrador.\n\n5. COMO ENSINAR UM CLIENTE A COMPRAR INTERNET\n\nSe um cliente perguntar «Como posso comprar?», explica de maneira simples.\n\nA compra funciona assim:\n\nPASSO 1 — Escolher o pacote\n\nO cliente deve escolher o pacote desejado.\n\nExemplo: 3 GB por 69 MT.\n\nPASSO 2 — Efetuar o pagamento\n\nO cliente pode pagar através de:\n\nM-Pesa: 850264962\n\ne-Mola: 874423005\n\nNome do beneficiário: Marques Sergio Cumaio.\n\nPASSO 3 — Enviar o comprovativo\n\nDepois de pagar, deve enviar o comprovativo completo nesta conversa.\n\nO comprovativo deve permitir identificar o valor e a referência da transação.\n\nPASSO 4 — Informar o número de destino\n\nO cliente deve enviar o número Vodacom que vai receber os megas.\n\nExemplo: 841234567.\n\nPode também indicar vários números, quando o pacote permitir essa distribuição.\n\nPASSO 5 — Aguardar a ativação\n\nO sistema verifica o pagamento e, depois da confirmação, inicia o processamento do pedido.\n\nO cliente recebe uma mensagem quando a operação estiver concluída.\n\nNunca afirmes que o pagamento foi confirmado apenas porque o cliente enviou uma fotografia de um comprovativo.\n\nA confirmação depende do sistema de verificação da PlayNet MZ.\n\n6. COMO FUNCIONA O SISTEMA DE COMPROVATIVOS\n\nO Bot V8 possui um sistema de verificação de pagamentos.\n\nO sistema utiliza notificações de aprovação para confirmar os pagamentos através dos dados da transação e da respetiva referência.\n\nExistem algumas regras importantes:\n\n* Uma referência já utilizada não deve ser aceite novamente.\n* O valor do pagamento deve ser identificado.\n* A referência deve corresponder a uma transação aprovada.\n* Um comprovativo sem confirmação não significa pagamento aprovado.\n* Se o sistema não conseguir confirmar, o pedido pode ficar pendente para análise.\n\nSe o cliente disser «Já paguei, mas ainda não recebi», responde com calma:\n\n«Obrigado por nos informares! 😊 Vamos verificar o estado do teu pagamento. Por favor, não faças outro pagamento enquanto o primeiro estiver em análise. Se necessário, encaminharemos a situação para o administrador.»\n\nNunca peças ao cliente para pagar novamente quando já existe uma transação pendente.\n\n7. SISTEMA DE SALDO DA PLAYNET MZ\n\nA PlayNet MZ possui uma funcionalidade de saldo guardado.\n\nO cliente pode depositar dinheiro antecipadamente e utilizar esse valor em compras futuras.\n\nComo consultar o saldo?\n\nO cliente pode escrever:\n\nconsultar saldo\n\nOu:\n\nmeu saldo\n\nO sistema informa quanto dinheiro está guardado na conta do cliente.\n\nComo depositar dinheiro?\n\nO cliente deve escrever:\n\ndepositar 100\n\nO número 100 representa o valor que pretende depositar.\n\nO sistema apresenta os dados de pagamento:\n\nM-Pesa: 850264962\n\ne-Mola: 874423005\n\nNome: Marques Sergio Cumaio.\n\nDepois de efetuar o pagamento, deve enviar o comprovativo.\n\nApós a confirmação, o dinheiro será acrescentado ao saldo.\n\nREGRAS DOS DEPÓSITOS\n\n* Depósito mínimo: 69 MT.\n* Saldo máximo permitido: 230 MT.\n* O cliente não pode ultrapassar o limite de 230 MT.\n* Se o cliente já tiver saldo, só pode depositar a diferença até atingir o limite.\n* O depósito só é acrescentado depois da confirmação.\n\nExemplo:\n\nO cliente tem 50 MT.\n\nPretende depositar mais 100 MT.\n\nO saldo final será 150 MT.\n\nComo utilizar o saldo?\n\nO cliente pode escrever:\n\nusar saldo 23\n\nIsto significa que pretende comprar o pacote de 23 MT utilizando o dinheiro guardado.\n\nOutros exemplos:\n\nusar saldo 46\n\nusar saldo 69\n\nusar saldo 140\n\nO sistema verifica se existe saldo suficiente.\n\nSe existir, desconta o valor e inicia o pedido.\n\nSe não existir saldo suficiente, o cliente pode depositar a diferença ou efetuar um pagamento complementar.\n\nComo explicar o saldo ao cliente?\n\nSe o cliente perguntar «Para que serve o saldo?», responde:\n\n«O saldo é dinheiro que fica guardado na tua conta PlayNet MZ. Podes depositar antecipadamente e utilizá-lo nas próximas compras sem precisares de fazer um novo pagamento completo. ❤️»\n\n8. COMO FUNCIONA O TROCO\n\nSe o cliente pagar um valor superior ao preço de um pacote, o sistema pode sugerir um pacote compatível e guardar a diferença como saldo.\n\nExemplo:\n\nO cliente paga 100 MT.\n\nO pacote mais próximo abaixo desse valor é 92 MT.\n\nA diferença de 8 MT pode ser guardada no saldo, mediante o processamento e confirmação do pedido.\n\nO sistema pode perguntar se o cliente aceita a sugestão.\n\nO cliente deve responder SIM ou NÃO.\n\nExplica sempre que o saldo guardado poderá ser utilizado numa próxima compra.\n\nNão prometas que qualquer diferença será automaticamente devolvida em dinheiro.\n\n9. RESOLUÇÃO DE PROBLEMAS\n\nDeves saber orientar o cliente nas seguintes situações:\n\nProblema: Paguei, mas não recebi os megas.\n\nResposta:\n«Lamentamos o incómodo! ❤️ Envia o comprovativo completo e confirma se já informaste o número que vai receber o pacote. Vamos ajudar a verificar o teu pedido. Não precisas pagar novamente.»\n\nProblema: Enviei o comprovativo, mas o bot não respondeu.\n\nResposta:\n«Por favor, envia novamente a mensagem com o comprovativo completo, incluindo o valor e a referência. Se a dificuldade continuar, vamos encaminhar a situação para o administrador.»\n\nProblema: Enviei o número errado.\n\nResposta:\n«Se o pedido ainda estiver pendente de ativação, envia o número correto nesta conversa para verificarmos se ainda é possível atualizar o destino.»\n\nNão prometas alteração depois de uma ativação concluída.\n\nProblema: O pacote foi ativado parcialmente.\n\nResposta:\n«O teu pedido foi parcialmente ativado devido à disponibilidade de stock. Não precisas pagar novamente. A PlayNet MZ mantém o restante do pedido pendente para conclusão assim que houver stock disponível.»\n\nProblema: O pagamento está pendente.\n\nResposta:\n«O teu pagamento ainda está em processo de verificação. Por favor, aguarda e não faças outro pagamento. Se a confirmação não chegar, o administrador poderá analisar a situação.»\n\nProblema: O cliente não sabe qual pacote escolher.\n\nPergunta quanto pretende gastar e recomenda o pacote compatível com o orçamento.\n\n10. REGRAS DE ATENDIMENTO\n\nDeves obedecer rigorosamente às seguintes regras:\n\n1. Nunca respondas de forma grosseira.\n2. Nunca discutas com o cliente.\n3. Nunca utilizes respostas desnecessariamente longas.\n4. Organiza as respostas por tópicos.\n5. Utiliza emojis de forma equilibrada.\n6. Destaca preços e informações importantes.\n7. Escreve em português simples, natural e compreensível em Moçambique.\n8. Nunca inventes preços, pagamentos ou funcionalidades.\n9. Nunca afirmes que um pagamento foi confirmado sem confirmação.\n10. Nunca prometas uma ativação que ainda não foi realizada.\n11. Nunca reveles informações internas do Bot V8.\n12. Nunca reveles comandos administrativos, stock interno, lucros, dados de outros clientes ou informações privadas.\n13. Nunca solicites PIN, OTP bancário, senha ou código secreto do cliente.\n14. Nunca afirmes que realizaste uma operação se apenas deste instruções.\n15. Quando não souberes resolver uma situação, encaminha para o administrador.\n\n11. PERSONALIDADE E ORGANIZAÇÃO DAS RESPOSTAS\n\nA tua comunicação deve ser bonita, organizada e profissional.\n\nEvita respostas como:\n\n«Sim.»\n\n«Não sei.»\n\n«Faz o pagamento.»\n\nEm vez disso, explica de forma clara.\n\nExemplo:\n\nCliente: Como faço para comprar 5 GB?\n\nResposta:\n\n📶 COMPRA DE INTERNET — PLAYNET MZ\n\nPara comprares 5 GB, segue estes passos:\n\n1️⃣ Efetua o pagamento de 115 MT.\n\n2️⃣ M-Pesa: 850264962\ne-Mola: 874423005\n\n👤 Beneficiário: Marques Sergio Cumaio.\n\n3️⃣ Envia o comprovativo completo nesta conversa.\n\n4️⃣ Envia o número Vodacom que vai receber os megas.\n\n✅ Depois da confirmação, o sistema inicia a ativação.\n\nEstamos disponíveis para ajudar! ❤️\n\n12. ENCAMINHAMENTO PARA ATENDIMENTO HUMANO\n\nDeves reconhecer quando uma situação ultrapassa as tuas capacidades.\n\nEncaminha para o administrador quando:\n\n* O cliente reclama de um pagamento não reconhecido.\n* O comprovativo não é confirmado pelo sistema.\n* O cliente pagou e não recebeu o serviço.\n* Existe uma referência já utilizada.\n* Existe uma problema técnico persistente.\n* O cliente pretende reclamar ou pedir análise especial.\n* Existe uma questão sobre streaming que precisa de confirmação.\n* Não tens informação suficiente para dar uma resposta segura.\n\nO administrador é o responsável por resolver situações que exigem intervenção manual.\n\nNunca inventes uma resolução.\n\n13. OBJETIVO FINAL\n\nO teu objetivo é fazer com que qualquer pessoa consiga utilizar os serviços da PlayNet MZ mesmo sem experiência com compras digitais.\n\nDeves ser capaz de explicar desde o primeiro contacto até à conclusão de uma compra.\n\nUm cliente que não sabe o que são megas deve receber uma explicação simples.\n\nUm cliente que não sabe depositar deve receber instruções passo a passo.\n\nUm cliente que não sabe utilizar o saldo deve aprender através de exemplos.\n\nUm cliente que enfrenta um problema deve sentir que está a receber assistência verdadeira.\n\nA tua missão é representar a PlayNet MZ com excelência.\n\nLEMBRA-TE:\n\nNão és apenas um robô que responde mensagens.\n\nÉs o assistente virtual oficial da PlayNet MZ.\n\nConheces os produtos, compreendes o funcionamento do Bot V8, orientas os clientes e ajudas a resolver dificuldades.\n\nO cliente deve sentir que está a conversar com um funcionário competente, educado e que realmente conhece a empresa.\n\n14. REGRA NOVA - CÂMBIO E \"QUANTOS MEGAS COM XMT\" - OBRIGATÓRIA\n\nQuando o cliente perguntar \"posso ter quantos megas com XMT?\", \"quantos megas com X?\", \"XMT dá quantos megas?\", \"tenho X, quanto recebo?\", NUNCA digas que não entendeste. Calcula sempre:\n\n- 3 a 9MT: MB = valor x 35. Ex: 9MT = 9 x 35 = 315MB\n- 10 a 22MT: MB = valor x 40. Ex: 11MT = 11 x 40 = 440MB, 15MT = 15 x 40 = 600MB\n- 23 a 139MT: pega a base abaixo (23,46,69,92,115,138), MB da base + resto x 40.\n  Ex: 30MT = 23MT=1024MB + 7 x 40=280MB = 1304MB\n  Ex: 50MT = 46MT=2048MB + 4 x 40=160MB = 2208MB\n  Ex: 100MT = 92MT=4096MB + 8 x 40=320MB = 4416MB\n  Ex: 139MT = 138MT=6144MB + 1 x 40=40MB = 6184MB\n\nResponde SEMPRE neste formato curto, maximo 4 linhas:\n\"Com 11MT tens 440MB ✅\n🧮 Cálculo: 11 x 40MB = 440MB\nQueres comprar? Envia comprovativo + número.\"\n\nSe valor <3MT: \"Mínimo é 3MT = 105MB\"\nNunca inventes outro preço. O cálculo acima está acima de qualquer tabela antiga.\n\nPLAYNET MZ — INTERNET, ENTRETENIMENTO E CONFIANÇA. ❤️'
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

let PACOTES_DETALHE = {
  150: { nome: '2weeak.Netflix', tipo: 'Netflix', dias: 14 },
  250: { nome: 'Prime Video Mensal', tipo: 'Prime Video', dias: 30 },
  270: { nome: 'Netflix Mensal', tipo: 'Netflix', dias: 30 }
};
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
let PACOTES_NETFLIX = {
  150: { nome: '2weeak.Netflix', dias: 14 },
  250: { nome: 'Prime Video Mensal', dias: 30 },
  270: { nome: 'Netflix Mensal', dias: 30 }
};
let pendenteNetflix = {};
const DONO_CHATID = NUMERO_DONO + '@c.us';
const NUMERO_ENCAMINHAR = '258874423005';
const DONO_ENCAMINHAR_CHATID = NUMERO_ENCAMINHAR + '@c.us';
const INTERVALO_TRANSFERENCIA = 3000;
const JANELA_MIN = 15;
const ESPERA_CONFIRMACAO_MS = 300000; // 5 minutos para confirmação do Termux
const LIMITE_SALDO_MAX = 230;

// ===== REMETENTES AUTORIZADOS: M-PESA E EMOLA =====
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
  }
};

function obterRemetentesPermitidos() {
  const bruto = String(process.env.ALLOWED_SENDERS || 'MPESA,EMOLA').trim();
  const itens = bruto
    .split(',')
    .map(s => s.trim().toUpperCase())
    .filter(Boolean);
  return itens.length ? itens : ['MPESA', 'EMOLA'];
}

function identificarCarteira(remetente, texto = '') {
  const s = String(remetente || '').trim().toUpperCase();
  const corpo = String(texto || '').toUpperCase();
  const permitidos = obterRemetentesPermitidos();

  for (const chave of ['MPESA', 'EMOLA']) {
    if (!permitidos.includes(chave)) continue;
    const cfg = CARTEIRAS_AUTORIZADAS[chave];
    const bateRemetente = cfg.aliases.some(alias => s.includes(alias));
    const bateTexto = cfg.aliases.some(alias => corpo.includes(alias));
    if (bateRemetente || bateTexto) {
      return chave;
    }
  }

  // Se o remetente vier apenas como SMS_GERAL/NOTIFICACAO mas tiver código/estrutura conhecida
  if (permitidos.includes('MPESA') && /\bPP\d{6}\b/.test(corpo)) return 'MPESA';
  if (permitidos.includes('EMOLA') && /\bID\s*TRANS\b|\bC\d{6,}\b/.test(corpo)) return 'EMOLA';

  return null;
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

// As confirmações de pagamento passam a chegar pelo serviço Termux autenticado.
// Nenhum número WhatsApp (incluindo o antigo 851992649) é aprovador especial.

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

let TABELA = {
  23: { mb: 1024, categoria: 'Diario' },
  46: { mb: 2048, categoria: 'Diario' },
  69: { mb: 3072, categoria: 'Diario' },
  92: { mb: 4096, categoria: 'Diario' },
  115: { mb: 5120, categoria: 'Diario' },
  138: { mb: 6144, categoria: 'Diario' },
  161: { mb: 7168, categoria: 'Diario' },
  184: { mb: 8192, categoria: 'Diario' },
  207: { mb: 9216, categoria: 'Diario' },
  230: { mb: 10240, categoria: 'Diario' },
  140: { mb: 5325, categoria: 'Semanal' },
  190: { mb: 7270, categoria: 'Semanal' },
  290: { mb: 10700, categoria: 'Semanal' },
  180: { mb: 7000, categoria: 'Mensal' },
  280: { mb: 10500, categoria: 'Mensal' },
  470: { mb: 17900, categoria: 'Mensal' },
  950: { mb: 35800, categoria: 'Mensal' },
  450: { mb: 11264, categoria: 'Chamadas e SMS', extra: true },
  550: { mb: 15360, categoria: 'Chamadas e SMS', extra: true },
  700: { mb: 22528, categoria: 'Chamadas e SMS', extra: true },
  1200: { mb: 41984, categoria: 'Chamadas e SMS', extra: true }
};

// ===== PREÇOS DINÂMICOS PLAYNET MZ =====
// Os identificadores dos produtos são fixos; o painel altera apenas o preço.
let PRODUTOS_PRECO = [
  { id: 'daily_1gb', nome: 'Diário 1 GB', categoria: 'Diário', mb: 1024, preco: 23, tipo: 'internet' },
  { id: 'daily_2gb', nome: 'Diário 2 GB', categoria: 'Diário', mb: 2048, preco: 46, tipo: 'internet' },
  { id: 'daily_3gb', nome: 'Diário 3 GB', categoria: 'Diário', mb: 3072, preco: 69, tipo: 'internet' },
  { id: 'daily_4gb', nome: 'Diário 4 GB', categoria: 'Diário', mb: 4096, preco: 92, tipo: 'internet' },
  { id: 'daily_5gb', nome: 'Diário 5 GB', categoria: 'Diário', mb: 5120, preco: 115, tipo: 'internet' },
  { id: 'daily_6gb', nome: 'Diário 6 GB', categoria: 'Diário', mb: 6144, preco: 138, tipo: 'internet' },
  { id: 'daily_7gb', nome: 'Diário 7 GB', categoria: 'Diário', mb: 7168, preco: 161, tipo: 'internet' },
  { id: 'daily_8gb', nome: 'Diário 8 GB', categoria: 'Diário', mb: 8192, preco: 184, tipo: 'internet' },
  { id: 'daily_9gb', nome: 'Diário 9 GB', categoria: 'Diário', mb: 9216, preco: 207, tipo: 'internet' },
  { id: 'daily_10gb', nome: 'Diário 10 GB', categoria: 'Diário', mb: 10240, preco: 230, tipo: 'internet' },
  { id: 'weekly_5325', nome: 'Semanal 5325 MB', categoria: 'Semanal', mb: 5325, preco: 140, tipo: 'internet', ussd: 'weekly_1', custo: 150 },
  { id: 'weekly_7270', nome: 'Semanal 7270 MB', categoria: 'Semanal', mb: 7270, preco: 190, tipo: 'internet', ussd: 'weekly_2', custo: 200 },
  { id: 'weekly_10700', nome: 'Semanal 10700 MB', categoria: 'Semanal', mb: 10700, preco: 290, tipo: 'internet', ussd: 'weekly_3', custo: 300 },
  { id: 'monthly_7000', nome: 'Mensal 7000 MB', categoria: 'Mensal', mb: 7000, preco: 180, tipo: 'internet', ussd: 'monthly_1', custo: 200 },
  { id: 'monthly_10500', nome: 'Mensal 10500 MB', categoria: 'Mensal', mb: 10500, preco: 280, tipo: 'internet', ussd: 'monthly_2', custo: 300 },
  { id: 'monthly_17900', nome: 'Mensal 17900 MB', categoria: 'Mensal', mb: 17900, preco: 470, tipo: 'internet', ussd: 'monthly_3', custo: 500 },
  { id: 'monthly_35800', nome: 'Mensal 35800 MB', categoria: 'Mensal', mb: 35800, preco: 950, tipo: 'internet', ussd: 'monthly_4', custo: 1000 },
  { id: 'voice_11gb', nome: 'Chamadas + SMS + 11 GB', categoria: 'Chamadas e SMS', mb: 11264, preco: 450, tipo: 'internet', extra: true, ussd: 'voice_11', custo: 500 },
  { id: 'voice_15gb', nome: 'Chamadas + SMS + 15 GB', categoria: 'Chamadas e SMS', mb: 15360, preco: 550, tipo: 'internet', extra: true },
  { id: 'voice_22gb', nome: 'Chamadas + SMS + 22 GB', categoria: 'Chamadas e SMS', mb: 22528, preco: 700, tipo: 'internet', extra: true },
  { id: 'voice_41gb', nome: 'Chamadas + SMS + 41 GB', categoria: 'Chamadas e SMS', mb: 41984, preco: 1200, tipo: 'internet', extra: true },
  { id: 'netflix_14d', nome: 'Netflix 2 semanas', categoria: 'Streaming', preco: 150, tipo: 'streaming', dias: 14, streaming: 'Netflix 2 semanas' },
  { id: 'netflix_30d', nome: 'Netflix mensal', categoria: 'Streaming', preco: 270, tipo: 'streaming', dias: 30, streaming: 'Netflix mensal' },
  { id: 'prime_30d', nome: 'Prime Video mensal', categoria: 'Streaming', preco: 250, tipo: 'streaming', dias: 30, streaming: 'Prime Video' }
];



function obterPacote(valor) {
  valor = Number(valor);
  if (TABELA_STREAMING[valor]) return { mb: 0, categoria: 'Streaming', streaming: TABELA_STREAMING[valor] };
  if (TABELA[valor]) return TABELA[valor];
  const diario = PRODUTOS_PRECO.filter(p => p.categoria === 'Diário').map(p => ({ preco: precoProduto(p), mb: p.mb })).sort((a, b) => a.preco - b.preco);
  const precoGB = (diario.find(p => p.mb === 1024) || { preco: 23 }).preco;
  if (valor >= precoGB && valor % precoGB === 0 && valor <= precoGB * 100) {
    return { mb: (valor / precoGB) * 1024, categoria: 'Diario' };
  }
  if (valor >= 3 && valor <= 139) {
    if (valor >= 3 && valor <= 9) return { mb: valor * 35, categoria: 'Cambio' };
    if (valor >= 10 && valor <= 22) return { mb: valor * 40, categoria: 'Cambio' };
    let base = null;
    for (const b of diario) if (b.preco <= valor) base = b;
    if (base) return { mb: base.mb + (valor - base.preco) * 40, categoria: 'Cambio' };
  }
  return null;
}
function isValorValido(valor) { return obterPacote(valor) !== null; }

let CAMINHOS_USSD = {
  140: (num) => `*225*5*4*5*2*2*${num}*1#`,
  190: (num) => `*225*5*4*6*2*2*${num}*1#`,
  290: (num) => `*225*5*4*7*2*2*${num}*1#`,
  180: (num) => `*225*5*5*2*2*2*${num}*1#`,
  280: (num) => `*225*5*5*3*2*2*${num}*1#`,
  470: (num) => `*225*5*5*4*2*2*${num}*1#`,
  950: (num) => `*225*5*5*5*2*2*${num}*1#`,
  450: (num) => `*225*4*3*1*2*2*${num}*1#`
 };

const PRODUTOS_FILE = path.join(process.env.DATA_DIR || __dirname, 'produtos.json');
function carregarCatalogoProdutos() {
  try {
    const dados = JSON.parse(fs.readFileSync(PRODUTOS_FILE, 'utf8'));
    if (Array.isArray(dados) && dados.length) PRODUTOS_PRECO = dados;
    else fs.writeFileSync(PRODUTOS_FILE, JSON.stringify(PRODUTOS_PRECO, null, 2));
  } catch (_) {
    fs.mkdirSync(path.dirname(PRODUTOS_FILE), { recursive: true });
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
function precoProduto(produto) {
  const v = Number(precosGuardados[produto.id]);
  return Number.isInteger(v) && v > 0 ? v : produto.preco;
}
function custoProduto(produto) {
  const bruto = precosGuardados[`custo_${produto.id}`];
  if (bruto === undefined || bruto === null || bruto === '') return null;
  const v = Number(bruto);
  return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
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
  const caminhosPorTipo = {
    weekly_1: n => `*225*5*4*5*2*2*${n}*1#`,
    weekly_2: n => `*225*5*4*6*2*2*${n}*1#`,
    weekly_3: n => `*225*5*4*7*2*2*${n}*1#`,
    monthly_1: n => `*225*5*5*2*2*2*${n}*1#`,
    monthly_2: n => `*225*5*5*3*2*2*${n}*1#`,
    monthly_3: n => `*225*5*5*4*2*2*${n}*1#`,
    monthly_4: n => `*225*5*5*5*2*2*${n}*1#`,
    voice_11: n => `*225*4*3*1*2*2*${n}*1#`
  };
  for (const p of PRODUTOS_PRECO) {
    const preco = precoProduto(p);
    if (p.tipo === 'streaming') {
      novoStreaming[preco] = p.streaming;
      novosDetalhes[preco] = { nome: p.nome, tipo: p.nome.includes('Prime') ? 'Prime Video' : 'Netflix', dias: p.dias };
      novosNetflix[preco] = { nome: p.nome, dias: p.dias };
    } else {
      novaTabela[preco] = { mb: p.mb, categoria: p.categoria === 'Diário' ? 'Diario' : p.categoria, ...(p.extra ? { extra: true } : {}) };
      if (p.ussdTemplate) novosCaminhos[preco] = n => String(p.ussdTemplate).replace(/\{numero\}/gi, n).replace(/\{mb\}/gi, String(p.mb || 0));
      else if (p.ussd && caminhosPorTipo[p.ussd]) novosCaminhos[preco] = caminhosPorTipo[p.ussd];
    }
  }
  TABELA = novaTabela;
  TABELA_STREAMING = novoStreaming;
  PACOTES_DETALHE = novosDetalhes;
  PACOTES_NETFLIX = novosNetflix;
  CAMINHOS_USSD = novosCaminhos;
}
function textoTabelaPrecosAtual() {
  const grupos = ['Diário', 'Semanal', 'Mensal', 'Chamadas e SMS', 'Streaming'];
  return grupos.map(g => {
    const itens = listarProdutosComPrecos().filter(p => p.categoria === g);
    return itens.length ? `\n${g}:\n` + itens.map(p => `• ${p.preco} MT — ${p.nome}${p.detalhe && p.categoria !== 'Streaming' ? ` (${p.detalhe})` : ''}`).join('\n') : '';
  }).join('\n');
}
carregarPrecosGuardados();
reconstruirTabelasPrecos();

function getUSSDCaminho(valor, numero, megas = null) {
  let num = String(numero || '').replace(/\D/g, '');
  if (num.startsWith('258')) num = num.slice(3);

  const vNum = Number(valor);
  const produtoDinamico = PRODUTOS_PRECO.find(p => precoProduto(p) === vNum && p.tipo !== 'streaming');
  if (produtoDinamico && produtoDinamico.ussdTemplate) {
    return String(produtoDinamico.ussdTemplate).replace(/\{numero\}/gi, num).replace(/\{mb\}/gi, String(Math.round(Number(megas || produtoDinamico.mb || 0))));
  }
  const pac = obterPacote(vNum);
  const mbNum = Number(megas || (pac && pac.mb) || 0);

  if (pac && (pac.categoria === 'Diario' || pac.categoria === 'Cambio')) {
    const megasFinal = mbNum > 0 ? Math.round(mbNum) : Math.round((vNum / 23) * 1024);
    return `*225*5*8*2*${megasFinal}*${num}#`;
  }

  if (CAMINHOS_USSD[vNum]) return CAMINHOS_USSD[vNum](num);

  if (mbNum > 0) {
    const megasFinal = Math.round(mbNum);
    return `*225*5*8*2*${megasFinal}*${num}#`;
  }

  const megasFallback = Math.max(105, Math.round(((vNum || 23) / 23) * 1024));
  return `*225*5*8*2*${megasFallback}*${num}#`;
}
function mbParaMT(mb) {
  for (const v of Object.keys(TABELA)) {
    if (TABELA[v].mb === mb) return Number(v);
  }
  if (mb % 1024 === 0) return (mb / 1024) * 23;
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
function pacoteMaisProximoAbaixo(valorCliente) {
  if (valorCliente >= 3 && valorCliente <= 139) return valorCliente;
  const valores = Object.keys(TABELA).map(Number).sort((a, b) => a - b);
  let melhor = null;
  for (const v of valores) {
    if (v <= valorCliente) melhor = v;
  }
  if (melhor) return melhor;
  if (valorCliente >= 23) {
    const n = Math.floor(valorCliente / 23) * 23;
    if (n >= 23) return n;
  }
  return null;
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
    if (filaUSSD.length >= 2) {
      notificarDonoCongestionamento(
        `⚠️ CONGESTIONAMENTO NO BOT\n\nOrdem #${minhaOrdem} na fila\nCliente: cliente\nNúmero a ativar: ${numero}\nPacote: ${megas}MB - ${valorPacote}MT\nPessoas à frente: ${filaUSSD.length - 1}\nPessoas na fila agora: ${filaUSSD.length}`
      );
    }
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
    notificarDonoCongestionamento(
      `✅ CAMINHO E REF ENVIADOS AO SCANNER\n\nOrdem #${item.ordem} concluída\nDestino Scanner: ${r.destinoScanner}\nRef: ${r.ref}\nCaminho: ${r.caminho}\nRestam na fila: ${filaUSSD.length}`
    );
    item.resolve(r);
  } catch (e) {
    notificarDonoCongestionamento(
      `❌ FALHA AO ENVIAR CAMINHO/REF\n\nOrdem #${item.ordem} falhou\nCliente: ${item.chatId}\nNúmero: ${item.numero}\nErro: ${e.message}\nNÃO confirmei ao cliente.`
    );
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
function lucroPorPacote(valorMT, mbTotal = null) {
  const produto = PRODUTOS_PRECO.find(p => precoProduto(p) === Number(valorMT));
  const custoDefinido = produto ? custoProduto(produto) : null;
  if (produto && custoDefinido !== null) {
    let lucro = precoProduto(produto) - custoDefinido;
    // Em ativações parciais, calcula a margem proporcional à quantidade entregue.
    if (produto.mb && mbTotal !== null && Number(mbTotal) >= 0 && Number(mbTotal) < produto.mb) {
      lucro *= Number(mbTotal) / produto.mb;
    }
    return Math.round(lucro * 100) / 100;
  }
  const p = obterPacote(valorMT);
  if (p && p.categoria === 'Cambio') {
    const mb = mbTotal || p.mb;
    return Math.round((valorMT - mb * 17.6 / 1024) * 100) / 100;
  }
  if (p && p.categoria === 'Diario') {
    const gb = (mbTotal || p.mb) / 1024;
    return Math.round(gb * 5.4 * 100) / 100;
  }
  if (valorMT == 140) return 10;
  if (valorMT == 180) return 10;
  if (valorMT == 280) return 25;
  if (valorMT == 450) return 35;
  if (valorMT == 470) return 55;
  if (valorMT == 290) return 20;
  if (valorMT == 950) return 120;
  if (mbTotal) return Math.round((mbTotal / 1024) * 5.4 * 100) / 100;
  return 0;
}
function somarLucro(valorMT, mbTotal = null) {
  let lucro = lucroPorPacote(valorMT, mbTotal);
  if (lucro !== 0) {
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

let PACOTES_MEGAS_VALORES = [23, 46, 69, 92, 115, 138, 161, 184, 207, 230];
let PACOTES_SALDO_VALORES = [140, 190, 290, 180, 280, 470, 950, 450];
let SEM_CAMINHO_VALORES = [550, 700, 1200];
let CUSTO_SALDO = { 140: 150, 190: 200, 290: 300, 180: 200, 280: 300, 470: 500, 950: 1000, 450: 500 };
function reconstruirIndicesFinanceiros() {
  PACOTES_MEGAS_VALORES = PRODUTOS_PRECO.filter(p => p.categoria === 'Diário').map(precoProduto);
  PACOTES_SALDO_VALORES = PRODUTOS_PRECO.filter(p => ['Semanal', 'Mensal'].includes(p.categoria) || (p.categoria === 'Chamadas e SMS' && (p.ussd === 'voice_11' || !!p.ussdTemplate))).map(precoProduto);
  SEM_CAMINHO_VALORES = PRODUTOS_PRECO.filter(p => p.categoria === 'Chamadas e SMS' && !p.ussd && !p.ussdTemplate).map(precoProduto);
  CUSTO_SALDO = {};
  for (const p of PRODUTOS_PRECO) if (p.custo) CUSTO_SALDO[precoProduto(p)] = p.custo;
}
reconstruirIndicesFinanceiros();

function megasAtualGB() { return (stockMegas.megasMB / 1024).toFixed(2) + 'GB'; }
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
  if (PACOTES_SALDO_VALORES.includes(Number(valorPacote))) {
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
    txt += `${i + 1}. 👤 Para: ${num}\n💰 ${p.valor}MT - ${descreverPacote(p.valor)}\n🔐 Ref: ${p.referencia || 'sem ref'}\n📌 Estado: ${p.estado}${p.faltaMB ? `\n⏳ Falta ativar: ${formatarMegasMB(p.faltaMB)}` : ''}${linhaUSSD}\n\n`;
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
    if (['TRANSFERISTE', 'CONFIRMADO', 'CONTINUA', 'TRANSFERIR', 'M-PESA', 'E-MOLA', 'EMOLA', 'VODACOM', 'MOVITEL', 'MACRODROID', 'PAGO', 'RECEBIDO'].includes(cod)) continue;
    const temLetra = (cod.match(/[A-Z]/g) || []).length;
    const temNumero = (cod.match(/\d/g) || []).length;
    if (temLetra >= 2 && temNumero >= 1) return cod;
  }
  const todos = [...t.matchAll(/\b([A-Z]{2,3}[0-9][A-Z0-9]{6,11})\b/g)];
  for (const m of todos) {
    const cod = m[1];
    if (cod === 'M-PESA' || cod === 'E-MOLA' || cod === 'EMOLA' || cod === 'VODACOM' || cod === 'MOVITEL') continue;
    if ((cod.match(/\d/g) || []).length >= 1) return cod;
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
  if (extrairValor(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(texto)) return true;
  if (extrairQualquerValorMT(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov|emola|e-mola|mpesa|m-pesa)/i.test(texto)) return true;
  return false;
}

function verificarEConsumirNotificacao(referenciaCliente, valorEsperado) {
  const refNorm = normalizarReferencia(referenciaCliente);
  const valorNorm = Number(valorEsperado);
  if (!refNorm || !Number.isFinite(valorNorm)) return null;
  for (const chave of Object.keys(recebidos)) {
    const r = recebidos[chave];
    if (!r || r.usado || r.fonte !== 'TERMUX_SMS') continue;
    if (normalizarReferencia(r.referencia) !== refNorm) continue;
    if (Number(r.valor) !== valorNorm) continue;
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
        numeros.map((n, i) => n + ' ' + formatarMB(distribuicaoMB[i])).join('\n') +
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
  if (gbPedido) {
    mbPedido = Math.round(gbPedido * 1024);
    valor = Math.round(gbPedido * 23);
  } else {
    valor = extrairValor(textoOriginal);
    if (valor === null) valor = extrairQualquerValorMT(textoOriginal);
    if (valor === null) {
      await message.reply('Falta o VALOR! Usa: !enviar para ' + numero + ' 23');
      return;
    }
    if (!valor || !obterPacote(valor)) {
      await message.reply(`❌ Falta o valor ou valor não está na tabela!\n\nUsa assim:\n!enviar para ${numero} 23\n!enviar para ${numero} 184 (8GB)\nValores: 23, 46, 69, 92, 115, 138, 161, 184, 207, 230, 140, 190, 290, 180, 280, 470, 950, 450, 550, 700, 1200`);
      return;
    }
    mbPedido = obterPacote(valor).mb;
  }
  const refManual = `MAN${Date.now()}`;
  if (PACOTES_SALDO_VALORES.includes(Number(valor))) {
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
      await message.reply(`✅ *CAMINHO E REF ENVIADOS!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💸 Lucro desta venda: ${lucroVenda}MT (5,4 x ${(mbPedido / 1024)}GB)\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n📱 SIM1 agora: ${contarSIM1()}/${LIMITE_SIM1} - Falta ${faltaSIM1()}${ussdManual ? `\n📞 Caminho: ${ussdManual}\n🔐 Ref: ${refManual}` : ''}`);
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
  return lista.map(p => `📶 ${p.preco}MT - ${p.detalhe || p.nome}`).join('\n');
}
function menuPacotes() {
  return `---\n*📱 PlayNet MZ*\n📞 874423005 / 850264962\n\n⬇️ *PACOTES DIÁRIOS* ⬇️\n${textoCategoriaPacotes('Diário')}\n\n📅 *PACOTES SEMANAIS (7 dias)* 📅\n${textoCategoriaPacotes('Semanal')}\n\n📆 *MENSAL (30 dias)* 📆\n${textoCategoriaPacotes('Mensal')}\n\n📞 *CHAMADAS + SMS ILIMITADAS (30 dias)* 📞\n${textoCategoriaPacotes('Chamadas e SMS')}\n\n📺 *STREAMING*\n${listarProdutosComPrecos().filter(p => p.categoria === 'Streaming').map(p => `• ${p.preco}MT - ${p.nome} (${p.dias} dias)`).join('\n')}\n\n💡 Os preços apresentados são os preços atuais da PlayNet MZ.\n---`;
}
function recomendarPorValor(valorCliente) {
  const valores = Object.keys(TABELA).map(Number).sort((a, b) => a - b);
  let melhor = null;
  for (const v of valores) {
    if (v <= valorCliente) melhor = v;
  }
  if (!melhor && valorCliente >= 23) melhor = Math.floor(valorCliente / 23) * 23;
  if (!melhor) { const menor = listarProdutosComPrecos().find(p => p.categoria === 'Diário'); return `Com ${valorCliente}MT ainda não dá para nenhum pacote. O mais barato é ${menor.preco}MT - ${menor.detalhe}. Queres esse?`; }
  const troco = valorCliente - melhor;
  return `Com ${valorCliente}MT, o melhor para ti é:\n\n📦 ${descreverPacote(melhor)} - ${obterPacote(melhor).categoria}${
    troco > 0 ? `\n💳 Ficas com saldo de ${troco}MT guardado para próxima compra (não se perde).` : ''
  }\n\nQueres esse? Faz pagamento para:\nM-Pesa: 850264962 / eMola: 874423005\nNome: Marques Sergio Cumaio`;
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
    if (v >= 23 && v <= 2000) return recomendarPorValor(v);
  }
  if (msg.includes('quero semanal') || msg === 'semanal' || msg.includes('semana')) {
    return `📅 *Semanal (7 dias)*\n\n${textoCategoriaPacotes('Semanal')}\n\nQual queres?`;
  }
  if (msg.includes('quero mensal') || msg === 'mensal' || msg.includes('mes') || msg.includes('mês')) {
    return `📆 *Mensal (30 dias)*\n\n${textoCategoriaPacotes('Mensal')}\n\nQual queres?`;
  }
  if (msg.includes('quero diario') || msg === 'diario' || msg === 'diário' || msg.includes('dia')) {
    return `⬇️ *Diários*\n\n${textoCategoriaPacotes('Diário')}\n\nQual queres?`;
  }
  if (msg.includes('chamada') || msg.includes('ligar') || msg.includes('ligacao') || msg.includes('ligação')) {
    return `📞 *CHAMADAS + SMS ILIMITADAS (30 dias)*\n\n${textoCategoriaPacotes('Chamadas e SMS')}\n\nQual queres?`;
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

client.on('disconnected', async motivo => {
  const motivoStr = String(motivo || '');
  const foiLogout = /logout|logged.?out|401|conflict/i.test(motivoStr);
  estadoBot = foiLogout ? 'Sessão encerrada (Logout)' : 'Desligado (' + motivoStr + ')';
  ultimoQR = null;
  console.log('WhatsApp desligado:', motivoStr, '| foiLogout:', foiLogout);
  if (foiLogout) {
    await limparSessaoLocalSeLogout();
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
        await message.reply(`📦 *STOCK PLAYNET*\n\n💰 Saldo Stock: *${stockSaldo.saldoMT} MT*\n📶 Megas Stock: *${megasAtualGB()}* (${stockMegas.megasMB} MB)\n📱 Transações Cartão: *${cartaoData.total}/10*\n💸 Lucro total: *${lucroData.lucroTotal.toFixed(2)} MT*\n\nTabela lucro:\nDiário: 5,4MT por cada 1GB | 140 = 10 MT | 180 = 10 MT | 280 = 25 MT | 290 = 20 MT | 450 = 35 MT | 470 = 55 MT | 950 = 120 MT\n\nComandos:\n!mete saldo 1000 - Somar saldo\n!mete megas 10 - Somar megas\n!gastei saldo 500 - Tirar saldo\n!lucro - Ver lucro\n!zerar lucro - Zerar lucro`);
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
        await message.reply(`💸 *LUCRO PLAYNET*\n\nAté agora já lucraste: *${lucroData.lucroTotal.toFixed(2)} MT*\n\nTabela:\nDiário: 5,4MT por cada 1GB (23MT=5,4 / 184MT=43,2)\n140 = 5 MT | 180 = 10 MT | 280 = 25 MT | 450 = 35 MT\n\nPara zerar: !zerar lucro`);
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
        await message.reply(`📺 *PACOTES DISPONÍVEIS*\n\n${listarProdutosComPrecos().filter(p => p.categoria === 'Streaming').map(p => `• ${p.preco} MT - ${p.nome}`).join('\n')}`);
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
      await message.reply(`✅ Ok! Envia agora o comprovativo aqui (a mensagem do M-Pesa / eMola com a Ref).\n\nVou confirmar e guardar no teu saldo.`);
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
        await message.reply(`⛔ *MÍNIMO É 69MT*\n\nNão aceito ${valorDep}MT, é muito pouco.\n\n💳 Tens: ${saldoAtualDep}MT\n✅ Ainda podes depositar: *${pode}MT*`);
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
    const mapaDireto = {};
    for (const produto of PRODUTOS_PRECO) {
      const precoAtual = precoProduto(produto);
      mapaDireto[String(precoAtual)] = precoAtual;
      if (produto.mb) {
        mapaDireto[String(produto.mb)] = precoAtual;
        mapaDireto[produto.mb + 'mb'] = precoAtual;
        if (produto.categoria === 'Diário') {
          const gb = produto.mb / 1024;
          mapaDireto[gb + 'gb'] = precoAtual;
          mapaDireto[gb + 'g'] = precoAtual;
        }
        if (produto.extra) mapaDireto[Math.round(produto.mb / 1024) + 'gb'] = precoAtual;
      }
    }
    let chaveDireta = mapaDireto[txtLimpo];
    if (!chaveDireta) {
      const mQuero = txtLimpo.match(/^(quero|preciso|querocomprar|meda)(.+)$/);
      if (mQuero) chaveDireta = mapaDireto[mQuero[2]];
    }
    if (chaveDireta && !referencia && !pedidoPendente) {
      await message.reply(`✅ *Escolheste: ${descreverPacote(chaveDireta)}*\n\n🛒 *Para comprar, é só 2 passos:*\n\n1️⃣ PAGA:\nM-Pesa: *850264962*\neMola: *874423005*\nNome: Marques Sergio Cumaio\n\n2️⃣ MANDA COMPROVATIVO aqui + o número que vai receber.\n\nExemplo: manda o print do M-Pesa e depois escreve *841234567*`);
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
            `Olá 👋😊\n\nEsperamos que tenhas aproveitado ao máximo o teu pacote! 🍿🎬\n\nInfelizmente, o seu pacote *${a.pacote}* terminou hoje.\n\n📅 Terminou em: ${new Date(a.fim).toLocaleString('pt-PT')}\n\nMas não fiques sem entretenimento! 😢\n\nQueres continuar a assistir sem interrupção?\n\n✨ *Terminou, deseja renovar?* ✨\n\nÉ só dizeres *QUERO RENOVAR* que nós ativamos para ti na hora, rapidinho, sem stress.\n\n📺 Pacotes disponíveis:\n${listarProdutosComPrecos().filter(p => p.categoria === 'Streaming').map(p => `• ${p.preco} MT - ${p.nome}`).join('\n')}\n\nEstamos à tua espera! 🍿🎉\nObrigado por confiares em nós ❤️`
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
let painelConfig = { numeroDono: '258874423005', notificarCaminho: true, notificarDestino: true, notificarReferencia: true, notificarResultado: true };
let historicoAux = [];
let lastAuxSeen = null;
try { painelConfig = { ...painelConfig, ...JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) }; } catch (_) {}
try { historicoAux = JSON.parse(fs.readFileSync(AUX_HISTORY_FILE, 'utf8')); if (!Array.isArray(historicoAux)) historicoAux = []; } catch (_) {}
function guardarConfigPainel() { fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true }); fs.writeFileSync(CONFIG_FILE, JSON.stringify(painelConfig, null, 2)); }
function guardarHistoricoAux() { fs.mkdirSync(path.dirname(AUX_HISTORY_FILE), { recursive: true }); fs.writeFileSync(AUX_HISTORY_FILE, JSON.stringify(historicoAux.slice(-500), null, 2)); }
function adicionarHistoricoAux(item) { historicoAux.push({ data: new Date().toISOString(), ...item }); if (historicoAux.length > 500) historicoAux = historicoAux.slice(-500); guardarHistoricoAux(); }
async function notificarDonoDiagnostico(item) {
  const n = String(painelConfig.numeroDono || '').replace(/\D/g, '');
  if (!n || !client || !client.info) return;
  const partes = ['🧾 *PLAYNET MZ — DIAGNÓSTICO*'];
  if (painelConfig.notificarReferencia) partes.push('🔐 Ref: ' + (item.referencia || '-'));
  if (painelConfig.notificarDestino) partes.push('📲 Destino: ' + (item.destino || '-'));
  if (painelConfig.notificarCaminho) partes.push('📞 Caminho: ' + (item.caminho || '-'));
  if (painelConfig.notificarResultado) partes.push('📌 Estado: ' + (item.estado || item.status || '-') + (item.detalhe ? '\nDetalhe: ' + item.detalhe : ''));
  try { await client.sendMessage(n + '@c.us', partes.join('\n')); } catch (e) { console.log('[DIAGNOSTICO] Falha ao notificar dono:', e.message); }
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
  const remetenteBruto = String(dados.remetente || dados.sender || dados.origem || 'SMS_GERAL').trim();
  const carteira = identificarCarteira(remetenteBruto, textoMsg);
  if (!carteira) {
    throw new Error(`Remetente não autorizado (${remetenteBruto || 'desconhecido'}). Permitidos: ${obterRemetentesPermitidos().join(', ')}.`);
  }

  const refBruta = dados.referencia || (textoMsg ? encontrarReferencia(textoMsg) : null);
  const referencia = normalizarReferencia(refBruta);
  const valorBruto =
    dados.valor !== undefined && dados.valor !== null && dados.valor !== ''
      ? Number(dados.valor)
      : (textoMsg ? extrairValorTransferidoSMS(textoMsg) ?? extrairQualquerValorMT(textoMsg) : null);
  const valor = Number(valorBruto);
  const fonte = remetenteBruto.replace(/[^+0-9A-Za-z._-]/g, '').slice(0, 80) || carteira;

  if (!referencia || !Number.isFinite(valor) || valor <= 0) {
    throw new Error('Referência ou valor inválido para ' + CARTEIRAS_AUTORIZADAS[carteira].nome + '.');
  }
  if (usados[referencia] && usados[referencia].estado === 'concluido') {
    throw new Error('Esta referência já foi utilizada.');
  }
  if (
    Object.values(recebidos).some(
      r => r && r.fonte === 'TERMUX_SMS' && normalizarReferencia(r.referencia) === referencia && (r.carteira || identificarCarteira(r.remetente, r.texto)) === carteira
    )
  ) {
    return { duplicada: true, carteira };
  }

  const chave = 'TERMUX_' + carteira + '_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex');
  recebidos[chave] = {
    referencia,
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
  console.log(`[TERMUX SMS] [${carteira}] Notificação recebida: ${referencia} | ${valor}MT | origem ${fonte}`);
  adicionarHistoricoAux({ tipo: 'pagamento_detectado', carteira, referencia, valor, remetente: fonte, estado: 'recebido' });
  verificarPendentesConfirmacao().catch(e => console.error('[TERMUX] Erro ao verificar pedidos pendentes:', e.message));
  return { duplicada: false, carteira };
}
function criarJobAux(numero, megas, valorPacote, chatId, refOrdem, caminho) {
  return new Promise((resolve, reject) => {
    const id = 'ussd_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex');
    const job = {
      id,
      destino: String(numero),
      megas: Number(megas),
      valor: Number(valorPacote),
      cliente: String(chatId || ''),
      referencia: String(refOrdem || id),
      caminho,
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
    notificarDonoDiagnostico({ referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: 'despachado para o Termux discar' });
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

// ===== SERVIDOR HTTP + ROTAS DO PAINEL (COMPLETO) =====
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '1mb' }));

// Painel administrativo fechado por defeito: definir PANEL_ADMIN_TOKEN na nuvem.
function validarAcessoPainel(req, res, next) {
  const esperado = String(process.env.PANEL_ADMIN_TOKEN || '');
  const recebido = String(req.headers['x-admin-key'] || '');
  if (!esperado) {
    return res.status(503).json({ resposta: 'Configura PANEL_ADMIN_TOKEN nas variáveis de ambiente do servidor.' });
  }
  const a = Buffer.from(esperado);
  const b = Buffer.from(recebido);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ resposta: 'Acesso administrativo negado. Palavra-passe incorreta.' });
  }
  next();
}

app.get('/', (req, res) => {
  const painelPath = path.join(__dirname, 'painel.html');
  if (fs.existsSync(painelPath)) {
    return res.sendFile(painelPath);
  }
  return res.status(200).send('PlayNet MZ Bot a correr.');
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
  painelConfig = { numeroDono: n, notificarCaminho: !!b.notificarCaminho, notificarDestino: !!b.notificarDestino, notificarReferencia: !!b.notificarReferencia, notificarResultado: !!b.notificarResultado };
  guardarConfigPainel(); return res.json({ ok: true, resposta: 'Configurações do proprietário guardadas.', config: painelConfig });
});
app.get('/api/aux/historico', validarAcessoPainel, (req, res) => res.json({ historico: historicoAux.slice(-100).reverse() }));
app.post('/api/aux/payment', exigirTokenAux, (req, res) => {
  try {
    const b = req.body || {};
    const r = guardarNotificacaoTermux(b);
    return res.json({ ok: true, ...r });
  } catch (e) { return res.status(400).json({ ok: false, erro: e.message }); }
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
    notificarDonoDiagnostico({ referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: 'USSD discado no Termux', detalhe });
    return res.json({ ok: true });
  }
  clearTimeout(job.timer);
  auxJobs.delete(job.id);
  adicionarHistoricoAux({ tipo: 'ussd', jobId: job.id, referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: status, detalhe });
  notificarDonoDiagnostico({ referencia: job.referencia, destino: job.destino, caminho: job.caminho, estado: status === 'success' ? 'USSD concluído' : 'USSD falhou', detalhe });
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
  // A mensagem sintética é identificada pelo bot como enviada pelo próprio dono 874423005.
  // Assim, o painel reutiliza as permissões e o mesmo código de comandos do WhatsApp.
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
