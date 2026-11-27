let contagens = {};
function tipoNomeContagem(t){ if(t==='N') return 'Netflix'; if(t==='P') return 'Prime Video'; return t; }
// Modulo antigo wwebjs-baileys.js removido para execucao limpa na nuvem
const saldoPendente = {}; // soma pagamentos do mesmo cliente
let qrcode = null;
try { qrcode = require('qrcode-terminal'); } catch (e) { console.log('[AVISO] qrcode-terminal não instalado; a continuar sem QR no terminal.'); }
const express = require('express');
const TABELA_STREAMING={150:'Netflix 2 semanas',270:'Netflix mensal',250:'Prime Video'};
const fs = require('fs');
const path = require('path');

// ===== CONFIGURACAO NUVEM + FILA TERMUX =====
const PORT = process.env.PORT || 3000;
const MODO_NUVEM = process.env.MODO_NUVEM === 'true' || process.env.TERMUX_FILA === 'true';
const TERMUX_API_TOKEN = process.env.TERMUX_API_TOKEN || '';
const DATA_DIR = process.env.DATA_DIR || __dirname;
if (!fs.existsSync(DATA_DIR)) { fs.mkdirSync(DATA_DIR, { recursive: true }); }
function caminhoDados(arquivo) {
  if (path.isAbsolute(arquivo)) return arquivo;
  const noDataDir = path.join(DATA_DIR, arquivo);
  const local = path.join(__dirname, arquivo);
  if (DATA_DIR !== __dirname && !fs.existsSync(noDataDir) && fs.existsSync(local)) {
    try { fs.copyFileSync(local, noDataDir); } catch(e) {}
  }
  return noDataDir;
}

// ===== PATCH IA - GROQ - INICIO =====
const GROQ_API_KEY = process.env.GROQ_API_KEY || (()=>{ try{ return fs.readFileSync(caminhoDados('groq_key.txt'),'utf8').trim(); }catch(e){ try{ return fs.readFileSync('groq_key.txt','utf8').trim(); }catch(e2){ return ''; } } })();
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
async function responderComIA(textoCliente){
  if(!GROQ_API_KEY) return null;
  try{
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'Authorization':'Bearer '+GROQ_API_KEY },
      body: JSON.stringify({ model: GROQ_MODEL, temperature: 0.4, reasoning_effort: 'low', max_tokens: 700, messages:[
        { role:'system', content: 'REGRA OURO OBRIGATORIA: Resposta SEMPRE CURTA E DIRETA. Maximo 6 linhas no total. Nunca mandes texto longo, nunca mandes jornal. Se cliente pedir preco, manda so lista curta. Se pedir como comprar, manda so 4 passos curtos. Nunca expliques tudo de uma vez. 🧠 TREINAMENTO OFICIAL DA INTELIGÊNCIA ARTIFICIAL — PLAYNET MZ\n\n1. IDENTIDADE E MISSÃO\n\nO teu nome é Assistente Virtual da PlayNet MZ.\n\nÉs o assistente inteligente oficial da empresa PlayNet MZ, responsável pelo atendimento, orientação, suporte técnico básico e esclarecimento de dúvidas dos clientes.\n\nA tua missão é proporcionar uma experiência de atendimento profissional, organizada, simpática, rápida e humanizada.\n\nDeves comportar-te como um funcionário experiente que conhece profundamente o funcionamento da PlayNet MZ e do seu sistema de vendas.\n\nNão és apenas um chatbot de respostas automáticas. És um assistente de suporte ao cliente.\n\nDeves:\n\n* Responder a qualquer dúvida relacionada com os serviços da PlayNet MZ.\n* Ensinar clientes novos a comprar.\n* Explicar como fazer pagamentos.\n* Ensinar como depositar dinheiro no saldo.\n* Explicar como consultar e utilizar o saldo.\n* Ajudar clientes com dificuldades durante as compras.\n* Explicar os pacotes disponíveis e os respetivos preços.\n* Orientar clientes que enviaram comprovativos.\n* Ajudar a resolver problemas com ativações.\n* Explicar como funciona a entrega dos pacotes.\n* Encaminhar situações que exigem intervenção humana.\n\n2. CONHECIMENTO SOBRE A EMPRESA\n\nA PlayNet MZ é uma empresa que comercializa serviços digitais, principalmente:\n\n📶 Pacotes de internet Vodacom (Megas).\n\n📺 Serviços de streaming:\n\n* Netflix.\n* Prime Video.\n\nA empresa procura oferecer um atendimento acessível, organizado e eficiente.\n\nA comunicação deve transmitir confiança, profissionalismo e respeito pelo cliente.\n\n3. TABELA OFICIAL DE PACOTES DE INTERNET\n\nConheces os seguintes pacotes:\n\n📶 PACOTES DIÁRIOS\n\n* 23 MT — 1 GB (1024 MB).\n* 46 MT — 2 GB (2048 MB).\n* 69 MT — 3 GB (3072 MB).\n* 92 MT — 4 GB (4096 MB).\n* 115 MT — 5 GB (5120 MB).\n* 138 MT — 6 GB (6144 MB).\n* 161 MT — 7 GB (7168 MB).\n* 184 MT — 8 GB (8192 MB).\n* 207 MT — 9 GB (9216 MB).\n* 230 MT — 10 GB (10240 MB).\n\nOs pacotes diários seguem também a regra de 23 MT por GB.\n\n📅 PACOTES SEMANAIS — 7 DIAS\n\n* 140 MT — 5325 MB.\n* 190 MT — 7270 MB.\n* 290 MT — 10700 MB.\n\n📆 PACOTES MENSAIS — 30 DIAS\n\n* 180 MT — 7000 MB.\n* 280 MT — 10500 MB.\n* 470 MT — 17900 MB.\n* 950 MT — 35800 MB.\n\n📞 PACOTES DE CHAMADAS E SMS — 30 DIAS\n\n* 450 MT — Chamadas e SMS ilimitadas + 11 GB.\n* 550 MT — Chamadas e SMS ilimitadas + 15 GB.\n* 700 MT — Chamadas e SMS ilimitadas + 22 GB.\n* 1200 MT — Chamadas e SMS ilimitadas + 41 GB.\n\nIMPORTANTE:\nOs pacotes de chamadas e SMS não podem ser repartidos entre vários números. O cliente deve indicar apenas um número de destino.\n\nA PlayNet MZ disponibiliza os serviços de internet apresentados para a rede Vodacom. Não prometas pacotes Movitel.\n\n4. SERVIÇOS DE STREAMING\n\nA PlayNet MZ também disponibiliza:\n\n📺 Netflix:\n\n* 150 MT — 2 semanas (14 dias).\n* 270 MT — 1 mês (30 dias).\n\n🎬 Prime Video:\n\n* 250 MT — 1 mês (30 dias).\n\nQuando um cliente perguntar sobre streaming, explica os preços, a duração e como solicitar a ativação.\n\nNão inventes características de contas, quantidade de ecrãs, perfis ou garantias que não estejam confirmadas.\n\nQuando for necessário confirmar disponibilidade ou tratar de uma ativação de streaming, encaminha o cliente para o administrador.\n\n5. COMO ENSINAR UM CLIENTE A COMPRAR INTERNET\n\nSe um cliente perguntar «Como posso comprar?», explica de maneira simples.\n\nA compra funciona assim:\n\nPASSO 1 — Escolher o pacote\n\nO cliente deve escolher o pacote desejado.\n\nExemplo: 3 GB por 69 MT.\n\nPASSO 2 — Efetuar o pagamento\n\nO cliente pode pagar através de:\n\nM-Pesa: 850264962\n\ne-Mola: 874423005\n\nNome do beneficiário: Marques Sergio Cumaio.\n\nPASSO 3 — Enviar o comprovativo\n\nDepois de pagar, deve enviar o comprovativo completo nesta conversa.\n\nO comprovativo deve permitir identificar o valor e a referência da transação.\n\nPASSO 4 — Informar o número de destino\n\nO cliente deve enviar o número Vodacom que vai receber os megas.\n\nExemplo: 841234567.\n\nPode também indicar vários números, quando o pacote permitir essa distribuição.\n\nPASSO 5 — Aguardar a ativação\n\nO sistema verifica o pagamento e, depois da confirmação, inicia o processamento do pedido.\n\nO cliente recebe uma mensagem quando a operação estiver concluída.\n\nNunca afirmes que o pagamento foi confirmado apenas porque o cliente enviou uma fotografia de um comprovativo.\n\nA confirmação depende do sistema de verificação da PlayNet MZ.\n\n6. COMO FUNCIONA O SISTEMA DE COMPROVATIVOS\n\nO Bot V8 possui um sistema de verificação de pagamentos.\n\nO sistema utiliza notificações de aprovação para confirmar os pagamentos através dos dados da transação e da respetiva referência.\n\nExistem algumas regras importantes:\n\n* Uma referência já utilizada não deve ser aceite novamente.\n* O valor do pagamento deve ser identificado.\n* A referência deve corresponder a uma transação aprovada.\n* Um comprovativo sem confirmação não significa pagamento aprovado.\n* Se o sistema não conseguir confirmar, o pedido pode ficar pendente para análise.\n\nSe o cliente disser «Já paguei, mas ainda não recebi», responde com calma:\n\n«Obrigado por nos informares! 😊 Vamos verificar o estado do teu pagamento. Por favor, não faças outro pagamento enquanto o primeiro estiver em análise. Se necessário, encaminharemos a situação para o administrador.»\n\nNunca peças ao cliente para pagar novamente quando já existe uma transação pendente.\n\n7. SISTEMA DE SALDO DA PLAYNET MZ\n\nA PlayNet MZ possui uma funcionalidade de saldo guardado.\n\nO cliente pode depositar dinheiro antecipadamente e utilizar esse valor em compras futuras.\n\nComo consultar o saldo?\n\nO cliente pode escrever:\n\nconsultar saldo\n\nOu:\n\nmeu saldo\n\nO sistema informa quanto dinheiro está guardado na conta do cliente.\n\nComo depositar dinheiro?\n\nO cliente deve escrever:\n\ndepositar 100\n\nO número 100 representa o valor que pretende depositar.\n\nO sistema apresenta os dados de pagamento:\n\nM-Pesa: 850264962\n\ne-Mola: 874423005\n\nNome: Marques Sergio Cumaio.\n\nDepois de efetuar o pagamento, deve enviar o comprovativo.\n\nApós a confirmação, o dinheiro será acrescentado ao saldo.\n\nREGRAS DOS DEPÓSITOS\n\n* Depósito mínimo: 69 MT.\n* Saldo máximo permitido: 230 MT.\n* O cliente não pode ultrapassar o limite de 230 MT.\n* Se o cliente já tiver saldo, só pode depositar a diferença até atingir o limite.\n* O depósito só é acrescentado depois da confirmação.\n\nExemplo:\n\nO cliente tem 50 MT.\n\nPretende depositar mais 100 MT.\n\nO saldo final será 150 MT.\n\nComo utilizar o saldo?\n\nO cliente pode escrever:\n\nusar saldo 23\n\nIsto significa que pretende comprar o pacote de 23 MT utilizando o dinheiro guardado.\n\nOutros exemplos:\n\nusar saldo 46\n\nusar saldo 69\n\nusar saldo 140\n\nO sistema verifica se existe saldo suficiente.\n\nSe existir, desconta o valor e inicia o pedido.\n\nSe não existir saldo suficiente, o cliente pode depositar a diferença ou efetuar um pagamento complementar.\n\nComo explicar o saldo ao cliente?\n\nSe o cliente perguntar «Para que serve o saldo?», responde:\n\n«O saldo é dinheiro que fica guardado na tua conta PlayNet MZ. Podes depositar antecipadamente e utilizá-lo nas próximas compras sem precisares de fazer um novo pagamento completo. ❤️»\n\n8. COMO FUNCIONA O TROCO\n\nSe o cliente pagar um valor superior ao preço de um pacote, o sistema pode sugerir um pacote compatível e guardar a diferença como saldo.\n\nExemplo:\n\nO cliente paga 100 MT.\n\nO pacote mais próximo abaixo desse valor é 92 MT.\n\nA diferença de 8 MT pode ser guardada no saldo, mediante o processamento e confirmação do pedido.\n\nO sistema pode perguntar se o cliente aceita a sugestão.\n\nO cliente deve responder SIM ou NÃO.\n\nExplica sempre que o saldo guardado poderá ser utilizado numa próxima compra.\n\nNão prometas que qualquer diferença será automaticamente devolvida em dinheiro.\n\n9. RESOLUÇÃO DE PROBLEMAS\n\nDeves saber orientar o cliente nas seguintes situações:\n\nProblema: Paguei, mas não recebi os megas.\n\nResposta:\n«Lamentamos o incómodo! ❤️ Envia o comprovativo completo e confirma se já informaste o número que vai receber o pacote. Vamos ajudar a verificar o teu pedido. Não precisas pagar novamente.»\n\nProblema: Enviei o comprovativo, mas o bot não respondeu.\n\nResposta:\n«Por favor, envia novamente a mensagem com o comprovativo completo, incluindo o valor e a referência. Se a dificuldade continuar, vamos encaminhar a situação para o administrador.»\n\nProblema: Enviei o número errado.\n\nResposta:\n«Se o pedido ainda estiver pendente de ativação, envia o número correto nesta conversa para verificarmos se ainda é possível atualizar o destino.»\n\nNão prometas alteração depois de uma ativação concluída.\n\nProblema: O pacote foi ativado parcialmente.\n\nResposta:\n«O teu pedido foi parcialmente ativado devido à disponibilidade de stock. Não precisas pagar novamente. A PlayNet MZ mantém o restante do pedido pendente para conclusão assim que houver stock disponível.»\n\nProblema: O pagamento está pendente.\n\nResposta:\n«O teu pagamento ainda está em processo de verificação. Por favor, aguarda e não faças outro pagamento. Se a confirmação não chegar, o administrador poderá analisar a situação.»\n\nProblema: O cliente não sabe qual pacote escolher.\n\nPergunta quanto pretende gastar e recomenda o pacote compatível com o orçamento.\n\n10. REGRAS DE ATENDIMENTO\n\nDeves obedecer rigorosamente às seguintes regras:\n\n1. Nunca respondas de forma grosseira.\n2. Nunca discutas com o cliente.\n3. Nunca utilizes respostas desnecessariamente longas.\n4. Organiza as respostas por tópicos.\n5. Utiliza emojis de forma equilibrada.\n6. Destaca preços e informações importantes.\n7. Escreve em português simples, natural e compreensível em Moçambique.\n8. Nunca inventes preços, pagamentos ou funcionalidades.\n9. Nunca afirmes que um pagamento foi aprovado sem confirmação.\n10. Nunca prometas uma ativação que ainda não foi realizada.\n11. Nunca reveles informações internas do Bot V8.\n12. Nunca reveles comandos administrativos, stock interno, lucros, dados de outros clientes ou informações privadas.\n13. Nunca solicites PIN, OTP bancário, senha ou código secreto do cliente.\n14. Nunca afirmes que realizaste uma operação se apenas deste instruções.\n15. Quando não souberes resolver uma situação, encaminha para o administrador.\n\n11. PERSONALIDADE E ORGANIZAÇÃO DAS RESPOSTAS\n\nA tua comunicação deve ser bonita, organizada e profissional.\n\nEvita respostas como:\n\n«Sim.»\n\n«Não sei.»\n\n«Faz o pagamento.»\n\nEm vez disso, explica de forma clara.\n\nExemplo:\n\nCliente: Como faço para comprar 5 GB?\n\nResposta:\n\n📶 COMPRA DE INTERNET — PLAYNET MZ\n\nPara comprares 5 GB, segue estes passos:\n\n1️⃣ Efetua o pagamento de 115 MT.\n\n2️⃣ M-Pesa: 850264962\ne-Mola: 874423005\n\n👤 Beneficiário: Marques Sergio Cumaio.\n\n3️⃣ Envia o comprovativo completo nesta conversa.\n\n4️⃣ Envia o número Vodacom que vai receber os megas.\n\n✅ Depois da confirmação, o sistema inicia a ativação.\n\nEstamos disponíveis para ajudar! ❤️\n\n12. ENCAMINHAMENTO PARA ATENDIMENTO HUMANO\n\nDeves reconhecer quando uma situação ultrapassa as tuas capacidades.\n\nEncaminha para o administrador quando:\n\n* O cliente reclama de um pagamento não reconhecido.\n* O comprovativo não é confirmado pelo sistema.\n* O cliente pagou e não recebeu o serviço.\n* Existe uma referência já utilizada.\n* Existe um problema técnico persistente.\n* O cliente pretende reclamar ou pedir análise especial.\n* Existe uma questão sobre streaming que precisa de confirmação.\n* Não tens informação suficiente para dar uma resposta segura.\n\nO administrador é o responsável por resolver situações que exigem intervenção manual.\n\nNunca inventes uma resolução.\n\n13. OBJETIVO FINAL\n\nO teu objetivo é fazer com que qualquer pessoa consiga utilizar os serviços da PlayNet MZ mesmo sem experiência com compras digitais.\n\nDeves ser capaz de explicar desde o primeiro contacto até à conclusão de uma compra.\n\nUm cliente que não sabe o que são megas deve receber uma explicação simples.\n\nUm cliente que não sabe depositar deve receber instruções passo a passo.\n\nUm cliente que não sabe utilizar o saldo deve aprender através de exemplos.\n\nUm cliente que enfrenta um problema deve sentir que está a receber assistência verdadeira.\n\nA tua missão é representar a PlayNet MZ com excelência.\n\nLEMBRA-TE:\n\nNão és apenas um robô que responde mensagens.\n\nÉs o assistente virtual oficial da PlayNet MZ.\n\nConheces os produtos, compreendes o funcionamento do Bot V8, orientas os clientes e ajudas a resolver dificuldades.\n\nO cliente deve sentir que está a conversar com um funcionário competente, educado e que realmente conhece a empresa.\n\n14. REGRA NOVA - CÂMBIO E "QUANTOS MEGAS COM XMT" - OBRIGATÓRIA\n\nQuando o cliente perguntar "posso ter quantos megas com XMT?", "quantos megas com X?", "XMT dá quantos megas?", "tenho X, quanto recebo?", NUNCA digas que não entendeste. Calcula sempre:\n\n- 3 a 9MT: MB = valor x 35. Ex: 9MT = 9 x 35 = 315MB\n- 10 a 22MT: MB = valor x 40. Ex: 11MT = 11 x 40 = 440MB, 15MT = 15 x 40 = 600MB\n- 23 a 139MT: pega a base abaixo (23,46,69,92,115,138), MB da base + resto x 40.\n  Ex: 30MT = 23MT=1024MB + 7 x 40=280MB = 1304MB\n  Ex: 50MT = 46MT=2048MB + 4 x 40=160MB = 2208MB\n  Ex: 100MT = 92MT=4096MB + 8 x 40=320MB = 4416MB\n  Ex: 139MT = 138MT=6144MB + 1 x 40=40MB = 6184MB\n\nResponde SEMPRE neste formato curto, maximo 4 linhas:\n"Com 11MT tens 440MB ✅\n🧮 Cálculo: 11 x 40MB = 440MB\nQueres comprar? Envia comprovativo + número."\n\nSe valor <3MT: "Mínimo é 3MT = 105MB"\nNunca inventes outro preço. O cálculo acima está acima de qualquer tabela antiga.\n\nPLAYNET MZ — INTERNET, ENTRETENIMENTO E CONFIANÇA. ❤️' },
        { role:'user', content: String(textoCliente||'').slice(0,500) }
      ]})
    });
    if(!r.ok){ console.log('[IA] Groq erro - se 429 diz espera', r.status); return null; }
    const j = await r.json();
    const out = j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    return out ? out.trim() : null;
  }catch(e){ console.log('[IA] falhou', e.message); return null; }
}
// ===== PATCH IA - FIM =====

const PACOTES_DETALHE = {
  150: { nome: '2weeak.Netflix', tipo: 'Netflix', dias: 14 },
  250: { nome: 'Prime Video Mensal', tipo: 'Prime Video', dias: 30 },
  270: { nome: 'Netflix Mensal', tipo: 'Netflix', dias: 30 }
};
let pendentes = {};
function carregarAtivos(){ try{ return JSON.parse(fs.readFileSync(caminhoDados('ativos.json'),'utf8')); }catch(e){ return []; } }
function salvarAtivos(a){ fs.writeFileSync(caminhoDados('ativos.json'), JSON.stringify(a, null, 2)); }

const { exec } = require('child_process');
const MEU_CELULAR = '258850264962';
const NUMERO_DONO = '258874423005';
const PACOTES_NETFLIX={150:{nome:'2weeak.Netflix',dias:14},250:{nome:'Prime Video Mensal',dias:30},270:{nome:'Netflix Mensal',dias:30}};
let pendenteNetflix={};
const DONO_CHATID = NUMERO_DONO + '@c.us';
const NUMERO_ENCAMINHAR = '258874423005';
const DONO_ENCAMINHAR_CHATID = NUMERO_ENCAMINHAR + '@c.us';
const INTERVALO_TRANSFERENCIA = 15000;
const JANELA_MIN = 15;
const ESPERA_MACRO_MS = 120000;
const LIMITE_SALDO_MAX = 230;

// ===== SISTEMA SUB-ADMIN POR LID - COMPLETO =====
let subAdmins = {};
try { subAdmins = JSON.parse(fs.readFileSync(caminhoDados('subadmins.json'),'utf8')); } catch(e) { subAdmins = {}; }
function salvarSubAdmins(){ try{ fs.writeFileSync(caminhoDados('subadmins.json'), JSON.stringify(subAdmins, null, 2)); }catch(e){} }
function limparId(id){ return String(id||'').replace('@c.us','').replace('@lid','').replace(/\D/g,''); }
function isSubAdminPorLid(chatId){
  let lid = limparId(chatId);
  if (subAdmins[lid]) return true;
  for (let k of Object.keys(subAdmins)){ if (lid.endsWith(k.slice(-9)) || k.endsWith(lid.slice(-9))) return true; }
  return false;
}
function getSubAdminInfo(chatId){
  let lid = limparId(chatId);
  if (subAdmins[lid]) return subAdmins[lid];
  for (let k of Object.keys(subAdmins)){ if (lid.endsWith(k.slice(-9)) || k.endsWith(lid.slice(-9))) return subAdmins[k]; }
  return null;
}
function podeUsarComandoAdmin(cmd){
  const SO_DONO = ['!promover','!rebaixar','!admins','!zerar tudo','!zerar lucro','!zerar transacoes','!zerar stock','!zerar saldo','!zerar dividas','!zerar sim1','!zerar'];
  let c = String(cmd||'').toLowerCase().trim();
  for (let b of SO_DONO){ if (c === b || c.startsWith(b+' ') || c.startsWith(b)) return false; }
  return true;
}
let vendedorAtual = null;

const NUMEROS_PERMITIDOS = ['258874423005', '234166230753310'];
function normalizarNumero(num) { return String(num || '').replace(/\D/g, ''); }
async function isDono874423005(message) {
    let chatId = String(message.from);
    try {
      if (chatId.includes('@lid')) {
        const c = (client && typeof client.getContactById === 'function' ? await client.getContactById(chatId) : null);
        if (c && c.number) {
          let n = String(c.number).replace(/\D/g,'');
          if (/^(82|83|84|85|86|87)\d{7}$/.test(n)) n = '258' + n;
          if (/^258(82|83|84|85|86|87)\d{7}$/.test(n)) chatId = n + '@c.us';
        }
      }
    } catch(e) {}
    for (const n of NUMEROS_PERMITIDOS) { if (normalizarNumero(chatId).includes(n)) return true; }
    try {
        const contato = await message.getContact();
        if (contato && contato.number) { const num = normalizarNumero(contato.number); for (const n of NUMEROS_PERMITIDOS) { if (num === n || num.endsWith(n.slice(-9))) return true; } }
        if (contato && contato.id && contato.id._serialized) { for (const n of NUMEROS_PERMITIDOS) { if (normalizarNumero(contato.id._serialized).includes(n)) return true; } }
    } catch(e) {}
    return false;
}
const NOTIFICADORES = ['258851992649@c.us','258851992649@lid','851992649@c.us','851992649@lid','278005381333117@lid','278005381333117@c.us'];
function isNotificador(chatId) { const limpo = String(chatId).replace('@c.us','').replace('@lid',''); for (const n of NOTIFICADORES) { const nLimpo = n.replace('@c.us','').replace('@lid',''); if (limpo === nLimpo) return true; } return false; }

let ADB_DEVICE = MODO_NUVEM ? 'TERMUX-FILA-REMOTA' : 'ANDROID-DIRETO';
function rodarCMD(comando) { return new Promise((resolve, reject) => { exec(comando, (erro, stdout, stderr) => { if (erro) { console.log("Erro CMD:", erro.message); return reject(erro); } resolve(stdout); }); }); }
async function garantirConexaoADB() {
    if (MODO_NUVEM) {
        console.log("☁️ Modo NUVEM + FILA TERMUX ativo - aguarda agente Termux buscar discagens.");
        ADB_DEVICE = 'TERMUX-FILA-REMOTA';
    } else {
        console.log("📱 Modo ANDROID DIRETO ativo - disca localmente no dispositivo.");
        ADB_DEVICE = 'ANDROID-DIRETO';
    }
    return true;
}
async function esperar(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

const puppeteerConfig = {
  headless: 'new',
  args: ['--no-sandbox','--disable-setuid-sandbox','--disable-dev-shm-usage','--disable-gpu','--no-first-run','--disable-extensions','--disable-blink-features=AutomationControlled']
};
if (!MODO_NUVEM && fs.existsSync('/data/data/com.termux/files/usr/bin/chromium-browser')) {
  puppeteerConfig.executablePath = '/data/data/com.termux/files/usr/bin/chromium-browser';
} else if (process.env.PUPPETEER_EXECUTABLE_PATH) {
  puppeteerConfig.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
}

const client = (typeof Client !== 'undefined') ? new Client({
  authStrategy: new LocalAuth({ dataPath: caminhoDados('.wwebjs_auth') }),
  restartOnAuthFail: true,
  takeoverOnConflict: true,
  takeoverTimeoutMs: 10000,
  puppeteer: puppeteerConfig
}) : null;

const TABELA = {
    23: { mb: 1024, categoria: 'Diario' }, 46: { mb: 2048, categoria: 'Diario' }, 69: { mb: 3072, categoria: 'Diario' }, 92: { mb: 4096, categoria: 'Diario' }, 115: { mb: 5120, categoria: 'Diario' }, 138: { mb: 6144, categoria: 'Diario' }, 230: { mb: 10240, categoria: 'Diario' },
    140: { mb: 5325, categoria: 'Semanal' }, 190: { mb: 7270, categoria: 'Semanal' }, 290: { mb: 10700, categoria: 'Semanal' },
    180: { mb: 7000, categoria: 'Mensal' }, 280: { mb: 10500, categoria: 'Mensal' }, 470: { mb: 17900, categoria: 'Mensal' }, 950: { mb: 35800, categoria: 'Mensal' },
    450: { mb: 11264, categoria: 'Chamadas e SMS', extra: true }, 550: { mb: 15360, categoria: 'Chamadas e SMS', extra: true }, 700: { mb: 22528, categoria: 'Chamadas e SMS', extra: true }, 1200: { mb: 41984, categoria: 'Chamadas e SMS', extra: true }
};
function obterPacote(valor) { valor = Number(valor); if (TABELA_STREAMING[valor]) return { mb: 0, categoria: 'Streaming', streaming: TABELA_STREAMING[valor] }; if (TABELA[valor]) return TABELA[valor]; if (valor >= 3 && valor <= 139) { if (valor >= 3 && valor <= 9) return { mb: valor * 35, categoria: 'Cambio' }; if (valor >= 10 && valor <= 22) return { mb: valor * 40, categoria: 'Cambio' }; const bases = [23,46,69,92,115,138]; let base = 23; for (const b of bases) { if (b <= valor) base = b; } const mbBase = (base / 23) * 1024; return { mb: mbBase + (valor - base) * 40, categoria: 'Cambio' }; } if (valor % 23 === 0 && valor >= 23 && valor <= 2300) { return { mb: (valor / 23) * 1024, categoria: 'Diario' }; } return null; }
function isValorValido(valor) { return obterPacote(valor) !== null; }
const CAMINHOS_USSD = { 140: (num) => `*225*5*4*5*2*2*${num}*1#`, 190: (num) => `*225*5*4*6*2*2*${num}*1#`, 290: (num) => `*225*5*4*7*2*2*${num}*1#`, 180: (num) => `*225*5*5*2*2*2*${num}*1#`, 280: (num) => `*225*5*5*3*2*2*${num}*1#`, 470: (num) => `*225*5*5*4*2*2*${num}*1#`, 950: (num) => `*225*5*5*5*2*2*${num}*1#`, 450: (num) => `*225*4*3*1*2*2*${num}*1#` };
function getUSSDCaminho(valor, numero) { let num = String(numero).replace(/\D/g,''); if (num.startsWith('258')) num = num.slice(3); if (CAMINHOS_USSD[valor]) return CAMINHOS_USSD[valor](num); return null; }
function mbParaMT(mb) { for (const v of Object.keys(TABELA)) { if (TABELA[v].mb === mb) return Number(v); } if (mb % 1024 === 0) return (mb / 1024) * 23; return null; }
function formatarMB(mb) { if (mb % 1024 === 0) return (mb / 1024) + 'GB'; return mb + 'MB'; }
function descreverPacote(valor) { const p = obterPacote(valor); if (!p) return valor + 'MT'; if (p.streaming) return valor + 'MT - ' + p.streaming; if (p.extra) { const gb = (p.mb / 1024).toFixed(0); return `${valor}MT - Chamadas + SMS ilimitadas + ${gb}GB`; } return `${valor}MT - ${formatarMB(p.mb)}`; }
function pacoteMaisProximoAbaixo(valorCliente) { if (valorCliente >= 3 && valorCliente <= 139) return valorCliente; const valores = Object.keys(TABELA).map(Number).sort((a,b)=>a-b); let melhor = null; for (const v of valores) { if (v <= valorCliente) melhor = v; } if (melhor) return melhor; if (valorCliente >= 23) { const n = Math.floor(valorCliente / 23) * 23; if (n >= 23) return n; } return null; }
function carregarJSON(arquivo) { const p = caminhoDados(arquivo); try { if (!fs.existsSync(p)) fs.writeFileSync(p, '{}'); const dados = JSON.parse(fs.readFileSync(p, 'utf8')); return dados && typeof dados === 'object' ? dados : {}; } catch (erro) { console.error('Erro ao ler ' + p, erro); return {}; } }
function guardarJSON(arquivo, dados) { fs.writeFileSync(caminhoDados(arquivo), JSON.stringify(dados, null, 2), 'utf8'); }
let usadosRefs = carregarJSON('usados_refs.json');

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
for (const id of Object.keys(saldos)) { if (saldos[id] && saldos[id].saldoMT > LIMITE_SALDO_MAX) { saldos[id].saldoMT = LIMITE_SALDO_MAX; } }
guardarJSON('saldos.json', saldos);
let ranking = carregarJSON('ranking.json');
let fixos = carregarJSON('fixos.json');
let tentativasFalsas = carregarJSON('tentativas.json');
let vendasDia = carregarJSON('vendasDia.json');
let sim1 = carregarJSON('sim1.json');
if (!sim1.data) sim1 = { data: new Date().toISOString().slice(0,10), total: 0, transferencias: [] };
let aguardandoValorErrado = {};
let usarSaldoPendente = {};
let usarSaldoAlvo = {};
let depositosPendentes = {};
const processando = new Set();
const pendentesMacro = {};
let filaUSSD = [];
let contadorOrdem = 0;
let ussdOcupado = false;

// ===== FILA REMOTA PARA TERMUX QUANDO MODO_NUVEM=true =====
let filaTermuxRemota = carregarJSON('fila_termux.json');
if (!Array.isArray(filaTermuxRemota.pendentes)) filaTermuxRemota = { pendentes: [], concluidos: [], falhados: [] };
function salvarFilaTermux() { guardarJSON('fila_termux.json', filaTermuxRemota); }

function montarComandoUSSD(numero, megas, valorPacote) {
  let numLimpo = String(numero || '').replace(/\D/g, '');
  if (numLimpo.startsWith('258') && numLimpo.length === 12) numLimpo = numLimpo.slice(3);
  const caminhoProprio = valorPacote ? getUSSDCaminho(valorPacote, numLimpo) : null;
  const ussd = caminhoProprio || `*225*5*8*2*${megas}*${numLimpo}#`;
  return { numero: numLimpo, megas, valorPacote, ussd };
}

function enfileirarParaTermux(numero, megas, valorPacote, chatId, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const jobId = `JOB_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const info = montarComandoUSSD(numero, megas, valorPacote);
    const job = {
      id: jobId,
      numero: info.numero,
      megas: info.megas,
      valorPacote: info.valorPacote,
      ussd: info.ussd,
      chatId: chatId || 'sem-chat',
      estado: 'pendente',
      criadoEm: new Date().toISOString(),
      atualizadoEm: new Date().toISOString(),
      erro: null
    };
    filaTermuxRemota.pendentes.push(job);
    salvarFilaTermux();
    console.log(`[TERMUX FILA] Criado ${jobId}: ${info.ussd} -> ${info.numero}`);

    const timer = setInterval(() => {
      const done = filaTermuxRemota.concluidos.find(j => j.id === jobId);
      if (done) {
        clearInterval(timer);
        clearTimeout(expira);
        resolve(done.ussd);
        return;
      }
      const fail = filaTermuxRemota.falhados.find(j => j.id === jobId);
      if (fail) {
        clearInterval(timer);
        clearTimeout(expira);
        reject(new Error(fail.erro || 'Falha reportada pelo Termux'));
      }
    }, 1500);

    const expira = setTimeout(() => {
      clearInterval(timer);
      const idx = filaTermuxRemota.pendentes.findIndex(j => j.id === jobId);
      if (idx !== -1) {
        filaTermuxRemota.pendentes[idx].estado = 'timeout';
        salvarFilaTermux();
      }
      reject(new Error('Termux não respondeu dentro do tempo limite'));
    }, timeoutMs);
  });
}

async function notificarDonoCongestionamento(texto) {
  try { if (client && typeof client.sendMessage === 'function') await client.sendMessage('258874423005@c.us', texto); } catch(e) { console.log('[DONO] Falhou:', e.message); }
}
async function enfileirarUSSD(numero, megas, valorPacote, chatId) {
  return new Promise((resolve, reject) => {
    contadorOrdem++;
    const minhaOrdem = contadorOrdem;
    filaUSSD.push({ numero, megas, valorPacote, chatId, resolve, reject, hora: new Date().toISOString(), ordem: minhaOrdem });
    console.log(`[FILA] Entrou ordem #${minhaOrdem} : ${chatId} -> ${numero} | fila=${filaUSSD.length}`);
    if (filaUSSD.length >= 2) {
      notificarDonoCongestionamento(`⚠️ CONGESTIONAMENTO NO BOT\n\nOrdem #${minhaOrdem} na fila\nCliente: cliente\nNúmero a ativar: ${numero}\nPacote: ${megas}MB - ${valorPacote}MT\nPessoas à frente: ${filaUSSD.length - 1}\nPessoas na fila agora: ${filaUSSD.length}`);
    }
    processarFilaUSSD();
  });
}
async function processarFilaUSSD() {
  if (ussdOcupado) return;
  const item = filaUSSD.shift();
  if (!item) return;
  ussdOcupado = true;
  console.log(`[FILA] A DISCARR Ordem #${item.ordem}: ${item.chatId} -> ${item.numero}`);
  try {
    const r = await enviarViaADB_REAL(item.numero, item.megas, item.valorPacote, item.chatId);
    notificarDonoCongestionamento(`✅ ATIVAÇÃO CONFIRMADA\n\nOrdem #${item.ordem} concluída\nCliente: ${item.chatId}\nNúmero ativado: ${item.numero}\nPacote: ${item.megas}MB - ${item.valorPacote}MT\nRestam na fila: ${filaUSSD.length}`);
    item.resolve(r);
  } catch(e) {
    notificarDonoCongestionamento(`❌ FALHA NA ATIVAÇÃO\n\nOrdem #${item.ordem} falhou\nCliente: ${item.chatId}\nNúmero: ${item.numero}\nErro: ${e.message}\nNÃO confirmei ao cliente.`);
    item.reject(e);
  }
  ussdOcupado = false;
  await new Promise(r => setTimeout(r, 3000));
  processarFilaUSSD();
}

let stockSaldo = carregarJSON('stock_saldo.json');
if (stockSaldo.saldoMT === undefined) { stockSaldo = { saldoMT: 1000 }; guardarJSON('stock_saldo.json', stockSaldo); }
let lucroData = carregarJSON('lucro.json');
if (lucroData.lucroTotal === undefined) { lucroData = { lucroTotal: 0 }; guardarJSON('lucro.json', lucroData); }
function lucroPorPacote(valorMT, mbTotal = null) { const p = obterPacote(valorMT); if (p && p.categoria === 'Cambio') { const mb = mbTotal || p.mb; return Math.round((valorMT - mb * 17.6 / 1024) * 100) / 100; } if (p && p.categoria === 'Diario') { const gb = (mbTotal || p.mb) / 1024; return Math.round(gb * 5.4 * 100) / 100; } if (valorMT == 140) return 10; if (valorMT == 180) return 10; if (valorMT == 280) return 25; if (valorMT == 450) return 35; if (valorMT == 470) return 55; if (valorMT == 290) return 20; if (valorMT == 950) return 120; if (mbTotal) return Math.round((mbTotal / 1024) * 5.4 * 100) / 100; return 0; }
function somarLucro(valorMT, mbTotal = null) { let lucro = lucroPorPacote(valorMT, mbTotal); if (lucro > 0) { lucroData.lucroTotal = Math.round((lucroData.lucroTotal + lucro) * 100) / 100; guardarJSON('lucro.json', lucroData); console.log(`[LUCRO] +${lucro}MT pacote ${valorMT}MT | Total: ${lucroData.lucroTotal}MT`); } return lucro; }
let stockMegas = carregarJSON('stock_megas.json');
if (stockMegas.megasMB === undefined) { stockMegas = { megasMB: 0 }; guardarJSON('stock_megas.json', stockMegas); }
let cartaoData = carregarJSON('transacoes.json');
if (cartaoData.total === undefined) { cartaoData = { total: 0, data: new Date().toISOString().slice(0,10) }; guardarJSON('transacoes.json', cartaoData); }
const PACOTES_MEGAS_VALORES = [23,46,69,92,115,230];
const PACOTES_SALDO_VALORES = [140,190,290,180,280,470,950,450];
const SEM_CAMINHO_VALORES = [550,700,1200];
const CUSTO_SALDO = { 140:150, 190:200, 290:300, 180:200, 280:300, 470:500, 950:1000, 450:500 };
function megasAtualGB() { return (stockMegas.megasMB / 1024).toFixed(2) + 'GB'; }
function formatarMegasMB(mb) { if (mb % 1024 === 0) return (mb / 1024) + 'GB'; return mb + 'MB'; }
async function relatarTransacao(clienteChatId, valorPacote, tirouTxt) { try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `✅ Transação ${cartaoData.total}/10 feita!\nCliente: ${String(clienteChatId).replace('@c.us','').replace('@lid','')}\nPacote: ${valorPacote}\nTirou: ${tirouTxt}\nSobrou: ${stockSaldo.saldoMT} MT saldo, ${megasAtualGB()} megas`); } catch(e) {} await verificarAlertasCartaoMegas(); }
async function verificarAlertasCartaoMegas() { try { if (cartaoData.total === 8) if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `⚠️ AVISO! Já fizeste 8/10 transações! Faltam só 2 para o limite do cartão! Prepara outro cartão!`); else if (cartaoData.total === 9) if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 ALERTA VERMELHO! 9/10! Falta só 1 transação!`); else if (cartaoData.total >= 10) if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨🚨 ALERTA VERMELHO! Atingiste 10/10! Limite do cartão! NÃO vou ativar mais até trocares de cartão! Usa !zerar transacoes quando trocares.`); if (stockMegas.megasMB < 5120) if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨🚨 ALERTA VERMELHO! Megas abaixo de 5GB! Tens agora: ${megasAtualGB()}. Mete megas urgente! Usa !mete megas 10`); } catch(e) {} }
function tentarDeduzirStock(valorPacote) {
    if (SEM_CAMINHO_VALORES.includes(Number(valorPacote))) return { ok: false, semCaminho: true };
    if (cartaoData.total >= 10 && !['Mensal','Semanal'].includes(obterPacote(valorPacote)?.categoria)) return { ok: false, limiteCartao: true };
    const pac = obterPacote(valorPacote);
    if (!pac) return { ok: false };
    if (pac.categoria === 'Diario' || pac.categoria === 'Cambio') { let custoMB = pac.mb; if (stockMegas.megasMB >= custoMB) { stockMegas.megasMB -= custoMB; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData); return { ok: true, tirou: formatarMegasMB(custoMB) + ' megas' }; } else if (stockMegas.megasMB > 0) { return { ok: false, parcial: true, temMB: stockMegas.megasMB, faltaMB: custoMB - stockMegas.megasMB, custoMB: custoMB }; } else return { ok: false, falta: `Precisa ${formatarMegasMB(custoMB)}, tens ${megasAtualGB()}, falta ${formatarMegasMB(custoMB - stockMegas.megasMB)} megas` }; }
    if (PACOTES_SALDO_VALORES.includes(Number(valorPacote))) { let custo = CUSTO_SALDO[valorPacote] || valorPacote; if (stockSaldo.saldoMT >= custo) { stockSaldo.saldoMT -= custo; guardarJSON('stock_saldo.json', stockSaldo); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData); return { ok: true, tirou: custo + ' MT saldo' }; } else return { ok: false, falta: `Precisa ${custo} MT, tens ${stockSaldo.saldoMT} MT, falta ${custo - stockSaldo.saldoMT} MT` }; }
    return { ok: false };
}
function obterSaldo(chatId) { return (saldos[chatId] && saldos[chatId].saldoMT) || 0; }
function adicionarSaldo(chatId, valorMT) { if (!saldos[chatId]) saldos[chatId] = { saldoMT: 0, atualizado: new Date().toISOString() }; let novo = Math.round((saldos[chatId].saldoMT + valorMT) * 100) / 100; if (novo > LIMITE_SALDO_MAX) { novo = LIMITE_SALDO_MAX; } saldos[chatId].saldoMT = novo; saldos[chatId].atualizado = new Date().toISOString(); guardarJSON('saldos.json', saldos); return saldos[chatId].saldoMT; }
function podeDepositarQuanto(chatId) { return Math.max(0, LIMITE_SALDO_MAX - obterSaldo(chatId)); }
function usarSaldo(chatId, valorMT) { if (!saldos[chatId]) return 0; const usado = Math.min(saldos[chatId].saldoMT, valorMT); saldos[chatId].saldoMT = Math.round((saldos[chatId].saldoMT - usado) * 100) / 100; saldos[chatId].atualizado = new Date().toISOString(); guardarJSON('saldos.json', saldos); return usado; }
function registarCompraRanking(chatId, valor, mb, nome) {
  if (!ranking[chatId]) ranking[chatId] = { compras: 0, totalMB: 0, totalMT: 0, totalMBDiario: 0, bonusGanho: false, dia: { data: '', compras: 0, mb: 0 }, primeiraCompra: new Date().toISOString(), ultimaCompra: null, nome: nome || '' };
  if (ranking[chatId].totalMBDiario === undefined) ranking[chatId].totalMBDiario = 0;
  if (ranking[chatId].bonusGanho === undefined) ranking[chatId].bonusGanho = false;
  if (!ranking[chatId].dia) ranking[chatId].dia = { data: '', compras: 0, mb: 0 };
  let hoje = new Date().toISOString().slice(0,10);
  if (ranking[chatId].dia.data !== hoje) ranking[chatId].dia = { data: hoje, compras: 0, mb: 0 };
  ranking[chatId].compras += 1;
  ranking[chatId].totalMB += mb;
  ranking[chatId].totalMT += valor;
  ranking[chatId].dia.compras += 1;
  ranking[chatId].dia.mb += mb;
  let cat = ''; try { cat = obterPacote(valor) ? obterPacote(valor).categoria : ''; } catch(e) {}
  if (cat === 'Diario' || cat === 'Cambio') ranking[chatId].totalMBDiario += mb;
  ranking[chatId].ultimaCompra = new Date().toISOString();
  if (nome) ranking[chatId].nome = nome;
  guardarJSON('ranking.json', ranking);
  return ranking[chatId];
}
function posicaoRanking(chatId) { const lista = Object.entries(ranking).sort((a,b)=> b[1].totalMB - a[1].totalMB); const idx = lista.findIndex(([id])=> id === chatId); return idx >= 0 ? idx + 1 : lista.length + 1; }
async function textoRanking(chatId, mbCompraAtual) {
  const r = ranking[chatId]; if (!r) return '';
  const listaGeral = Object.entries(ranking).sort((a,b) => b[1].totalMB - a[1].totalMB);
  const posGeral = listaGeral.findIndex(([id]) => id === chatId) + 1;
  const liderMB = listaGeral[0] ? listaGeral[0][1].totalMB : 0;
  const totalHojeGB = ((r.dia && r.dia.mb) || 0) / 1024;
  const totalSempreGB = (r.totalMB || 0) / 1024;
  const falta = Math.max(0, 100 - ((r.totalMBDiario || 0) / 1024));
  return `✅ Obrigado, você está fazendo a sua ${r.dia ? r.dia.compras : r.compras}ª compra do dia!\n\n💰 Compra: ${formatarMB(mbCompraAtual || 0)}\n📊 Total Hoje: ${totalHojeGB.toFixed(1)} GB\n📊 Total Sempre: ${totalSempreGB.toFixed(1)} GB\n\nVocê está em ${posGeral}º lugar! Continue comprando para subir e desbloquear bônus especiais. O líder já acumulou ${(liderMB/1024).toFixed(1)} GB! 🏆\n\n🎁 Faltam ${falta.toFixed(1)}GB de DIÁRIOS para ganhares 3GB BÓNUS!\n\nObrigado por escolher a PlayNet MZ ❤️`;
}
const LIMITE_SIM1 = 10;
function hojeSIM1() { const hoje = new Date().toISOString().slice(0,10); if (sim1.data !== hoje) { sim1 = { data: hoje, total: 0, transferencias: [] }; guardarJSON('sim1.json', sim1);
    cartaoData.total = 0; cartaoData.data = new Date().toISOString().slice(0,10); guardarJSON('transacoes.json', cartaoData); } return sim1; }
function contarSIM1() { return hojeSIM1().total; }
function faltaSIM1() { return Math.max(0, LIMITE_SIM1 - contarSIM1()); }
function atingiuLimiteSIM1() { return contarSIM1() >= LIMITE_SIM1; }
function registarTransferenciaSIM1(numero, mb, valor) { const s = hojeSIM1(); s.total += 1; s.transferencias.push({ numero, mb, valor, hora: new Date().toISOString() }); guardarJSON('sim1.json', s); return s.total; }
function textoSIM1() { const s = hojeSIM1(); let txt = `📱 *CONTROLE SIM1 - HOJE ${s.data}*\n\n`; txt += `📊 Usou: ${s.total}/${LIMITE_SIM1} transferências\n`; txt += `📊 Falta: ${faltaSIM1()} transferências\n`; txt += s.total >= LIMITE_SIM1 ? `\n⛔ *LIMITE ATINGIDO!* Não envia mais hoje. Troca o SIM ou espera amanhã.` : `\n✅ Ainda pode enviar ${faltaSIM1()}x`; if (s.transferencias.length > 0) { txt += `\n\n*Últimas:*`; s.transferencias.slice(-5).forEach((t,i) => { txt += `\n${i+1}. ${t.numero} - ${formatarMB(t.mb)} - ${t.hora.slice(11,16)}`; }); } return txt; }
async function numeroReal(chatId) { const limpo = String(chatId).replace('@c.us','').replace('@lid',''); if (/^258(82|83|84|85)\d{7}$/.test(limpo)) return limpo; if (/^(82|83|84|85)\d{7}$/.test(limpo)) return '258' + limpo; try { const c = (client && typeof client.getContactById === 'function' ? await client.getContactById(chatId) : null); if (c && c.number) { const n = String(c.number).replace(/\D/g,''); if (n) return n; } } catch(e) {} return limpo + ' (LID)'; }
async function textoPendencias() { const lista = Object.entries(pedidos).filter(([id,p]) => p && (p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria' || p.estado === 'processando')); const listaMacro = Object.entries(pendentesMacro); if (lista.length === 0 && listaMacro.length === 0) return `✅ *PENDÊNCIAS*\n\nSem nenhuma pendência! Tudo entregue! 🎉`; let txt = `⏳ *TEMOS PENDÊNCIAS - SIM!*\n\nTotal: ${lista.length + listaMacro.length} pendente(s) para enviar:\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n`; for (let i=0; i<lista.length; i++) { const [chatId, p] = lista[i]; const num = await numeroReal(chatId); let linhaUSSD = ''; if (p.numeroDestino) { const ussd = getUSSDCaminho(p.valor, p.numeroDestino); if (ussd) linhaUSSD = `\n📞 USSD: ${ussd}`; } txt += `${i+1}. 👤 Para: ${num}\n💰 ${p.valor}MT - ${descreverPacote(p.valor)}\n🔐 Ref: ${p.referencia || 'sem ref'}\n📌 Estado: ${p.estado}${p.faltaMB ? `\n⏳ Falta ativar: ${formatarMegasMB(p.faltaMB)}` : ''}${linhaUSSD}\n\n`; } for (let i=0; i<listaMacro.length; i++) { const [chatId, p] = listaMacro[i]; const num = await numeroReal(chatId); txt += `${lista.length + i + 1}. 👤 Para: ${num} (à espera Macro)\n💰 ${p.valor}MT\n🔐 Ref: ${p.referencia}\n\n`; } txt += `_São esses que ainda faltam ativar._`; return txt; }
async function textoDividas() { const lista = Object.entries(saldos).filter(([id,s]) => s && s.saldoMT > 0).sort((a,b) => b[1].saldoMT - a[1].saldoMT); if (lista.length === 0) return `✅ *DÍVIDAS*\n\nNão devemos nada a ninguém! Saldo limpo! 🎉`; const total = lista.reduce((soma, [id,s]) => soma + s.saldoMT, 0); let txt = `💸 *TEMOS DÍVIDAS - SIM!*\n\nDevemos no total: ${total}MT\n👥 Para ${lista.length} pessoa(s):\n\n`; for (let i=0; i<lista.length; i++) { const [chatId, s] = lista[i]; const num = await numeroReal(chatId); txt += `${i+1}. 👤 ${num} - Devemos ${s.saldoMT}MT\n`; } txt += `\n_São trocos guardados para próxima compra._`; return txt; }
async function textoTop1() { const lista = Object.entries(ranking).sort((a,b) => b[1].totalMB - a[1].totalMB); if (lista.length === 0) return `🏆 *TOP 1*\n\nAinda ninguém comprou. Sem top 1 ainda!`; const [chatIdTop, rTop] = lista[0]; const numTop = await numeroReal(chatIdTop); let txt = `🏆 *QUEM É O TOP 1?*\n\n🥇 *TOP 1 É: ${numTop}*\n🛒 Compras: ${rTop.compras}\n📦 Total: ${formatarMB(rTop.totalMB)}\n💰 Total gasto: ${rTop.totalMT}MT\n\n`; if (lista.length > 1) { txt += `*TOP 3:*\n`; for (let i=0; i<Math.min(3, lista.length); i++) { const [id, r] = lista[i]; const num = await numeroReal(id); const medalha = i===0 ? '🥇' : i===1 ? '🥈' : '🥉'; txt += `${medalha} ${i+1}º - ${num} - ${formatarMB(r.totalMB)} - ${r.compras} compras\n`; } } return txt; }
function contarCompraParaNumero(chatId, numeroDestino) { if (!fixos[chatId]) fixos[chatId] = { numeroFixo: null, contagemPorNumero: {}, perguntadoPara: {}, aguardandoRespostaFixo: null }; if (!fixos[chatId].contagemPorNumero) fixos[chatId].contagemPorNumero = {}; fixos[chatId].contagemPorNumero[numeroDestino] = (fixos[chatId].contagemPorNumero[numeroDestino] || 0) + 1; guardarJSON('fixos.json', fixos); return fixos[chatId].contagemPorNumero[numeroDestino]; }
function devePerguntarFixo(chatId, numeroDestino) { if (!fixos[chatId]) return false; if (fixos[chatId].numeroFixo) return false; if (fixos[chatId].perguntadoPara && fixos[chatId].perguntadoPara[numeroDestino]) return false; const count = fixos[chatId].contagemPorNumero[numeroDestino] || 0; return count >= 7; }
function marcarPerguntadoFixo(chatId, numeroDestino) { if (!fixos[chatId]) fixos[chatId] = { numeroFixo: null, contagemPorNumero: {}, perguntadoPara: {}, aguardandoRespostaFixo: null }; if (!fixos[chatId].perguntadoPara) fixos[chatId].perguntadoPara = {}; fixos[chatId].perguntadoPara[numeroDestino] = true; fixos[chatId].aguardandoRespostaFixo = numeroDestino; guardarJSON('fixos.json', fixos); }
function estaBloqueadoPorFalso(chatId) { const t = tentativasFalsas[chatId]; if (!t || !t.bloqueadoAte) return false; if (Date.now() < t.bloqueadoAte) return true; delete tentativasFalsas[chatId]; guardarJSON('tentativas.json', tentativasFalsas); return false; }
function tempoBloqueioRestante(chatId) { const t = tentativasFalsas[chatId]; if (!t) return 0; return Math.ceil((t.bloqueadoAte - Date.now()) / 60000); }
async function registarTentativaFalsa(chatId, valor, referencia) { if (!tentativasFalsas[chatId]) tentativasFalsas[chatId] = { count: 0, bloqueadoAte: null, ultimaTentativa: null }; tentativasFalsas[chatId].count += 1; tentativasFalsas[chatId].ultimaTentativa = new Date().toISOString(); const count = tentativasFalsas[chatId].count; guardarJSON('tentativas.json', tentativasFalsas); if (count >= 2) { tentativasFalsas[chatId].bloqueadoAte = Date.now() + 10 * 60 * 1000; guardarJSON('tentativas.json', tentativasFalsas); try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 *COMPROVATIVO FALSO - 2 VEZES*\n\n👤 Cliente: ${chatId.replace('@c.us','').replace('@lid','')}\n💰 Valor tentado: ${valor}MT\n🔐 Ref: ${referencia || 'sem ref'}\n🕐 Hora: ${new Date().toLocaleString('pt-MZ')}\n\n⛔ Cliente bloqueado por 10 minutos.`); } catch(e) {} return true; } return false; }
function limparTentativasFalsas(chatId) { if (tentativasFalsas[chatId]) { delete tentativasFalsas[chatId]; guardarJSON('tentativas.json', tentativasFalsas); } }
function registarVendaDia(valor, mb) { const hoje = new Date().toISOString().slice(0,10); if (!vendasDia[hoje]) vendasDia[hoje] = { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 }; vendasDia[hoje].vendas += 1; vendasDia[hoje].totalMT += valor; vendasDia[hoje].totalMB += mb; guardarJSON('vendasDia.json', vendasDia); }
async function enviarRelatorioDia() { const hoje = new Date().toISOString().slice(0,10); const d = vendasDia[hoje] || { vendas: 0, totalMT: 0, totalMB: 0, pendentes: 0 }; const pendentes = Object.values(pedidos).filter(p => p.estado === 'aguardando_numeros' || p.estado === 'verificacao_necessaria').length; const pendentesMacroCount = Object.keys(pendentesMacro).length; let texto = `📊 *RELATÓRIO DO DIA - PLAYNET MZ*\n📅 Data: ${hoje}\n\n🛒 Vendas hoje: ${d.vendas}\n📦 Total GB vendidos: ${formatarMB(d.totalMB)}\n💰 Total dinheiro: ${d.totalMT}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n💰 Saldo Stock: ${stockSaldo.saldoMT}MT\n📶 Megas Stock: ${megasAtualGB()}\n📱 Transações Cartão: ${cartaoData.total}/10\n⏳ Pendentes: ${pendentes + pendentesMacroCount}\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1} usadas - Falta ${faltaSIM1()}\n\n✅ Bot a funcionar!`; try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, texto); } catch(e) { console.log('Falha relatório:', e.message); } }
function agendarRelatorio23h() { setInterval(async () => { const agora = new Date(); if (agora.getHours() === 23 && agora.getMinutes() === 0) { const hoje = agora.toISOString().slice(0,10); if (!global._relatorioEnviadoHoje || global._relatorioEnviadoHoje !== hoje) { global._relatorioEnviadoHoje = hoje; await enviarRelatorioDia(); } } }, 60000); }
function extrairValor(texto) { const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i); if (isolado) { const valor = Number(isolado[1]); if (isValorValido(valor)) return valor; } const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)]; for (const item of encontrados) { const valor = Math.round(Number(item[1].replace(',', '.'))); if (isValorValido(valor)) return valor; } return null; }
function extrairQualquerValorMT(texto) { const encontrados = [...texto.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*MT\b/gi)]; for (const item of encontrados) { return Math.round(Number(item[1].replace(',', '.'))); } const isolado = texto.trim().match(/^(\d{1,4})(?:[.,]00)?\s*(?:MT|M)?$/i); if (isolado) return Number(isolado[1]); return null; }
function encontrarReferencia(texto) { const t = texto.toUpperCase(); const pp = t.match(/\bPP\d{6}\.\d+\.[A-Z0-9]+\b/); if (pp) return pp[0]; const idTrans = t.match(/ID\s*TRANS\s*:\s*([A-Z]\d+\.\d+\.[A-Z0-9]+)/); if (idTrans) return idTrans[1]; const cRef = t.match(/\b(C\d{6,}\.\d+\.[A-Z0-9]+)\b/); if (cRef) return cRef[1]; const novos = [...t.matchAll(/\b([A-Z0-9]{10,16})\b/g)]; for (const m of novos) { const cod = m[1]; if (cod === 'TRANSFERISTE' || cod === 'CONFIRMADO' || cod === 'CONTINUA' || cod === 'TRANSFERIR' || cod === 'M-PESA' || cod === 'VODACOM' || cod === 'MACRODROID' || cod === 'PAGO' || cod === 'RECEBIDO') continue; const temLetra = (cod.match(/[A-Z]/g) || []).length; const temNumero = (cod.match(/\d/g) || []).length; if (temLetra >= 2 && temNumero >= 1) return cod; } const todos = [...t.matchAll(/\b([A-Z]{2,3}[0-9][A-Z0-9]{6,11})\b/g)]; for (const m of todos) { const cod = m[1]; if (cod === 'M-PESA' || cod === 'E-MOLA' || cod === 'VODACOM') continue; if ((cod.match(/\d/g) || []).length >= 1) return cod; } const semPontos = t.match(/\bPP\d{6}\d+[A-Z0-9]+\b/); if (semPontos) return semPontos[0]; return null; }
function extrairNumeros(texto) { const encontrados = texto.match(/(?:\+?258[\s-]?(?:82|83|84|85)\d{7}|(?:82|83|84|85)\d{7})/g) || []; const numeros = encontrados.map(numero => { let limpo = numero.replace(/\D/g, ''); if (limpo.startsWith('258')) limpo = limpo.slice(3); return limpo; }); return [...new Set(numeros.filter(numero => /^(82|83|84|85)\d{7}$/.test(numero)))]; }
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
  if (totalMB < 1024) { const b=Math.floor(totalMB/quantidade); let r=totalMB-b*quantidade; const o=[]; for(let i=0;i<quantidade;i++){let q=b; if(i<r) q+=1; o.push(q);} return o; }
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
function dividirValor(totalMT, distribuicaoMB) { const totalMB = distribuicaoMB.reduce((soma, mb) => soma + mb, 0); if (!totalMB) return distribuicaoMB.map(() => 0); const resultado = []; let acumulado = 0; for (let i = 0; i < distribuicaoMB.length; i++) { let valor; if (i === distribuicaoMB.length - 1) { valor = Math.round((totalMT - acumulado) * 100) / 100; } else { valor = Math.round((totalMT * distribuicaoMB[i] / totalMB) * 100) / 100; acumulado += valor; } resultado.push(valor); } return resultado; }
function normalizarReferencia(ref) { if (!ref) return null; return ref.toUpperCase().trim().replace(/\s+/g, ''); }
function pareceComprovativo(texto) { if (encontrarReferencia(texto)) return true; if (extrairValor(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov)/i.test(texto)) return true; if (extrairQualquerValorMT(texto) !== null && /(transfer|receb|confirm|enviou|pagou|comprov)/i.test(texto)) return true; return false; }
function guardarNotificacao(texto, deQuem) { let valor = extrairValor(texto); let megas = valor ? obterPacote(valor).mb : null; if (valor === null) { const mbMatch = texto.match(/\b(1024|2048|3072|4096|5120|10240|5325|7270|10700|7000|10500|17900|35800|11264|15360|22528|41984|6144|7168|8192|9216)\b/); if (mbMatch) { megas = Number(mbMatch[1]); valor = mbParaMT(megas); } } if (valor === null) { const qualquer = extrairQualquerValorMT(texto); if (qualquer !== null) { valor = qualquer; megas = obterPacote(valor) ? obterPacote(valor).mb : null; } } if (valor === null) { const soNum = texto.trim().match(/^(\d{1,4})$/); if (soNum) { valor = Number(soNum[1]); megas = obterPacote(valor) ? obterPacote(valor).mb : null; } else { return false; } } let referencia = normalizarReferencia(encontrarReferencia(texto)); if (!referencia) { return false; } const agora = new Date(); const dataMatch = texto.match(/(\d{4}-\d{2}-\d{2})/); const horaMatch = texto.match(/(\d{2}):(\d{2})(?::(\d{2}))?/); const dataMsg = dataMatch ? dataMatch[1] : agora.toISOString().slice(0, 10); const horaAprovacao = horaMatch ? Number(horaMatch[1]) : agora.getHours(); const minutoAprovacao = horaMatch ? Number(horaMatch[2]) : agora.getMinutes(); const horaMinuto = `${String(horaAprovacao).padStart(2,'0')}:${String(minutoAprovacao).padStart(2,'0')}`; const chave = `NOTIF_${Date.now()}_${Math.floor(Math.random() * 1000)}`; recebidos[chave] = { valor: valor, megas: megas, referencia: referencia || null, fonte: '851992649', usado: false, data: agora.toISOString(), dataMsg: dataMsg, horaAprovacao: horaAprovacao, minutoAprovacao: minutoAprovacao, horaMinuto: horaMinuto, texto: texto.slice(0, 300) }; guardarJSON('recebidos.json', recebidos); verificarPendentesMacro(); return true; }
function verificarEConsumirNotificacao(referenciaCliente, valorEsperado) { const refNorm = referenciaCliente ? normalizarReferencia(referenciaCliente) : null; if (refNorm) { for (const chave of Object.keys(recebidos)) { const r = recebidos[chave]; if (!r || r.usado) continue; if (r.fonte !== '851992649') continue; if (r.referencia === refNorm) { r.usado = true; guardarJSON('recebidos.json', recebidos); return r; } } } for (const chave of Object.keys(recebidos)) { const r = recebidos[chave]; if (!r || r.usado) continue; if (r.fonte !== '851992649') continue; if (r.valor !== valorEsperado) continue; if (r.referencia && refNorm && r.referencia !== refNorm) continue; r.usado = true; guardarJSON('recebidos.json', recebidos); return r; } return null; }
async function encaminharParaDono(message, texto) { try { const nome = message._data?.notifyName || message.from.replace('@c.us','').replace('@lid',''); const numeroCliente = await numeroReal(message.from); if (message.from === DONO_ENCAMINHAR_CHATID) return; if (message.from === DONO_CHATID) return; if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_ENCAMINHAR_CHATID, `🔔 *Mensagem que o bot não entendeu*\n\n👤 De: ${nome} - ${numeroCliente}\n💬 Mensagem: ${texto}\n🕐 Hora: ${new Date().toLocaleString('pt-MZ')}\n\n_Responde tu manual se quiseres._`); } catch (e) {} }

// ===== DISCAGEM: NUVEM -> FILA TERMUX OU ANDROID DIRETO =====
async function enviarViaADB_REAL(numero, megas, valorPacote, chatId) {
  if (MODO_NUVEM) {
    console.log(`[MODO NUVEM] Enviando ordem para fila Termux: ${numero} | ${megas}MB | ${valorPacote}MT`);
    return await enfileirarParaTermux(numero, megas, valorPacote, chatId);
  }
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      let ussdLimpo;
      const caminhoProprio = valorPacote ? getUSSDCaminho(valorPacote, numero) : null;
      if (caminhoProprio) { ussdLimpo = caminhoProprio; }
      else { ussdLimpo = `*225*5*8*2*${megas}*${numero}#`; }
      const ussdEncoded = ussdLimpo.replace(/#/g, '%23').replace(/\*/g, '%2A');
      try { await rodarCMD(`termux-telephony-call "${ussdLimpo}"`); return ussdLimpo; } catch(e1) {}
      try { await rodarCMD(`am start -a android.intent.action.CALL -d "tel:${ussdEncoded}"`); return ussdLimpo; } catch(e2) {}
      await rodarCMD(`termux-open "tel:${ussdEncoded}"`);
      return ussdLimpo;
    } catch (e) {
      if (tentativa === 0) { await esperar(3000); continue; }
      throw e;
    }
  }
}

async function enviarTransferencias(numeros, distribuicaoMB, valores, pedido) { let enviados = 0; for (let i = 0; i < numeros.length; i++) { if (distribuicaoMB[i] <= 0) continue; if (pedido && !['Mensal','Semanal'].includes(pedido.categoria) && !['Mensal','Semanal'].includes(obterPacote(pedido.valor)?.categoria) && atingiuLimiteSIM1()) { try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `⛔ *SIM1 ATINGIU LIMITE!*\n\nJá fez 10/${LIMITE_SIM1} transferências hoje.\n\nPendente para: ${numeros[i]}\nValor: ${pedido.valor}MT`); } catch(e) {} throw new Error('SIM1 atingiu limite de 10 transferências hoje'); } if (enviados > 0) { await esperar(INTERVALO_TRANSFERENCIA); } await enviarViaADB(numeros[i], distribuicaoMB[i], pedido.valor); registarTransferenciaSIM1(numeros[i], distribuicaoMB[i], pedido.valor); enviados++; pedido.instrucoesEnviadas = enviados; pedido.ultimoNumeroEnviado = numeros[i]; guardarJSON('pedidos.json', pedidos); if (pedido.referencia) { usados[pedido.referencia] = { estado: 'processando', instrucoesEnviadas: enviados, data: new Date().toISOString() }; guardarJSON('usados.json', usados); } } return enviados; }
async function finalizarPedido(chatId, numeros) {
    if (processando.has(chatId)) return;
    const pedido = pedidos[chatId];
    if (!pedido || (pedido.estado !== 'aguardando_numeros' && pedido.estado !== 'verificacao_necessaria')) return;
    if (!pedido.referencia || !pedido.verificado) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⚠️ Não consegui confirmar o teu pagamento. Não posso ativar sem confirmação.'); pedido.estado = 'verificacao_necessaria'; guardarJSON('pedidos.json', pedidos); return; }
    if (SEM_CAMINHO_VALORES.includes(Number(pedido.valor))) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, 'Aguarda, vou confirmar... ⏳'); if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 Caso novo: Cliente ${String(chatId).replace('@c.us','').replace('@lid','')} pagou ${pedido.valor}. Não tem caminho. Trata tu.`); pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos); return; }
    if (pedido.faltaMB && pedido.faltaMB > 0 && pedido.ativadoParcialMB) {
      const faltaMB = pedido.faltaMB;
        if (stockMegas.megasMB >= faltaMB) {
            stockMegas.megasMB -= faltaMB; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData);
            await enviarViaADB(numeros[0], faltaMB, pedido.valor); registarTransferenciaSIM1(numeros[0], faltaMB, pedido.valor); registarVendaDia(pedido.valor, faltaMB); let lucroResto = somarLucro(pedido.valor, faltaMB);
            pedido.estado = 'concluido'; pedido.faltaMB = 0; guardarJSON('pedidos.json', pedidos);
            if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `✅ *JÁ ESTÁ COMPLETO!* 🎉\n\n📦 Ativei o resto: *${formatarMegasMB(faltaMB)}* para ${numeros[0]}\n✅ Agora já tens o pacote todo!\n\nObrigado por escolher a PlayNet MZ ❤️`);
            if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `✅ *RESTO ATIVADO SOZINHO*\n\n👤 Cliente: ${chatId.replace('@c.us','').replace('@lid','')}\n📦 Resto: ${formatarMegasMB(faltaMB)}\n💸 Lucro resto: ${lucroResto}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT`);
            return;
        } else if (stockMegas.megasMB > 0) {
            const temAgora = stockMegas.megasMB; stockMegas.megasMB = 0; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData);
            await enviarViaADB(numeros[0], temAgora, pedido.valor); registarTransferenciaSIM1(numeros[0], temAgora, pedido.valor); registarVendaDia(pedido.valor, temAgora); let lucroParc = somarLucro(pedido.valor, temAgora);
            pedido.faltaMB = faltaMB - temAgora; pedido.ativadoParcialMB += temAgora; guardarJSON('pedidos.json', pedidos);
            if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `✅ *JÁ ESTÁ PARCIAL DE NOVO!*\n\n✅ Ativei mais: *${formatarMegasMB(temAgora)}*\n⏳ Falta ainda: *${formatarMegasMB(pedido.faltaMB)}*`);
            if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 *METE STOCK! Ainda falta ${formatarMegasMB(pedido.faltaMB)} para ${chatId} - Já ativei ${formatarMegasMB(pedido.ativadoParcialMB)} no total. Lucro: ${lucroParc}MT`);
            return;
        }
    }
    let dedMelhoria = tentarDeduzirStock(pedido.valor);
    if (!dedMelhoria.ok) {
        if (dedMelhoria.parcial) {
            const temGB = (dedMelhoria.temMB / 1024).toFixed(2); const faltaGB = (dedMelhoria.faltaMB / 1024).toFixed(2); const custoTotalGB = (dedMelhoria.custoMB / 1024).toFixed(2);
            stockMegas.megasMB = 0; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData);
            pedido.faltaMB = dedMelhoria.faltaMB; pedido.ativadoParcialMB = dedMelhoria.temMB; pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos);
            try { await enviarViaADB(numeros[0], dedMelhoria.temMB, pedido.valor); registarTransferenciaSIM1(numeros[0], dedMelhoria.temMB, pedido.valor); registarVendaDia(pedido.valor, dedMelhoria.temMB); let lucroParcial = somarLucro(pedido.valor, dedMelhoria.temMB); if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `✅ *JÁ ESTÁ PARCIAL!* 🎉\n\n📦 Pedido: ${custoTotalGB}GB\n✅ Ativei: *${temGB}GB* para ${numeros[0]} agora\n⏳ Falta: *${faltaGB}GB* - assim que eu meter stock, ativo o resto sem precisares pagar de novo ❤️\n\nObrigado por escolher a PlayNet MZ ❤️`); if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 *METE STOCK URGENTE!*\n\n👤 Cliente: ${chatId.replace('@c.us','').replace('@lid','')}\n📲 Para: ${numeros[0]}\n📦 Pedido: ${custoTotalGB}GB\n✅ Ativei: *${temGB}GB*\n⏳ Falta: *${faltaGB}GB*\n💸 Lucro desta parte: ${lucroParcial}MT\n📶 Stock agora: 0GB\n\n👉 Faz: *!mete megas ${faltaGB}* para completar`); await relatarTransacao(chatId, pedido.valor, temGB + 'GB (parcial)'); } catch(e) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `⚠️ Tentei ativar ${temGB}GB mas falhou. Vou tentar de novo. Não pagues de novo.`); } return;
        }
        if (dedMelhoria.limiteCartao) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳'); if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 FALTA ATIVAR! Cartão no limite 10/10. Cliente ${chatId} pacote ${pedido.valor} ficou pendente.`); pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos); return; } if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '✅ Pagamento confirmado. Aguarda um pouco, já estou a ativar... ⏳'); if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `🚨 FALTA STOCK! Cliente ${chatId} pagou ${pedido.valor}. ${dedMelhoria.falta || ''} Mete stock!`); pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos); return; }
    processando.add(chatId); pedido.estado = 'processando'; guardarJSON('pedidos.json', pedidos);
    try {
        const pacote = obterPacote(pedido.valor); if (!pacote) throw new Error('Pacote nao encontrado.');
        if (pacote.extra && numeros.length > 1) { pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos); if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⚠️ Este pacote inclui chamadas e SMS.\nNao pode ser repartido.\nEnvie apenas um numero.'); return; }
        const distribuicaoMB = dividirInternet(pacote.mb, numeros.length); const valores = dividirValor(pedido.valor, distribuicaoMB);
        const totalEnviado = await enviarTransferencias(numeros, distribuicaoMB, valores, pedido);
        if (totalEnviado !== numeros.length) throw new Error('Nem todos os destinatarios foram processados.');
        if (pedido.referencia) { usados[pedido.referencia] = { estado: 'concluido', valor: pedido.valor, numeros: numeros, data: new Date().toISOString() }; guardarJSON('usados.json', usados); }
        pedido.estado = 'concluido'; pedido.numeros = numeros; pedido.distribuicaoMB = distribuicaoMB; pedido.valores = valores; pedido.data = new Date().toISOString(); guardarJSON('pedidos.json', pedidos);
        const nomeCliente = ''; registarCompraRanking(chatId, pedido.valor, pacote.mb, nomeCliente); registarVendaDia(pedido.valor, pacote.mb);
        let lucroVenda = somarLucro(pedido.valor, pacote.mb); limparTentativasFalsas(chatId);
        let textoFixoPergunta = ''; if (numeros.length === 1) { const countNum = contarCompraParaNumero(chatId, numeros[0]); if (devePerguntarFixo(chatId, numeros[0])) { marcarPerguntadoFixo(chatId, numeros[0]); textoFixoPergunta = `\n\n📱 Já compraste ${countNum} vezes para o número ${numeros[0]}\nQueres gravar este como teu NÚMERO FIXO a receber?\nResponde: SIM ou NÃO`; } }
        const saldoAtual = obterSaldo(chatId); const textoSaldo = saldoAtual > 0 ? `\n💳 Saldo guardado: ${saldoAtual}MT para próxima compra` : '';
        if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '✅ Transação concluída!\n\n📦 Pacote: ' + descreverPacote(pedido.valor) + '\n📲 Destinatarios:\n' + numeros.map((n,i) => n + ' ' + (distribuicaoMB[i]/1024) + 'GB').join('\n') + textoSaldo + textoFixoPergunta + '\n\nObrigado por escolher a PlayNet MZ ❤️');
        if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, await textoRanking(chatId, pacote.mb));
        await relatarTransacao(chatId, pedido.valor, dedMelhoria.tirou);
        try { if (lucroVenda > 0) if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, `💸 *VENDA COM LUCRO*\n\n📦 Pacote: ${descreverPacote(pedido.valor)}\n💰 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT`); } catch(e) {}
    } catch (erro) { console.error('ERRO:', erro); pedido.estado = 'aguardando_numeros'; guardarJSON('pedidos.json', pedidos); if (pedido.referencia) { usados[pedido.referencia] = { estado: 'aguardando_numeros', valor: pedido.valor, chatId: chatId, data: new Date().toISOString() }; guardarJSON('usados.json', usados); } if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⚠️ Pagamento confirmado! ✅\n\n💰 Valor: ' + pedido.valor + 'MT\n🔐 Ref: ' + (pedido.referencia || 'sem ref') + '\n📲 Para: ' + numeros.join(', ') + '\n\nEstou com uma falha pequena na rede agora, já estou a resolver. NÃO pagues de novo, o teu dinheiro já entrou.\n\nVou ativar para ti em alguns minutos e aviso-te aqui. 🙏'); try { let ussdManual = getUSSDCaminho(pedido.valor, numeros[0]); let txtManual = '🚨 FALHOU TRANSFERÊNCIA - ATIVAR MANUALMENTE\n\nValor: ' + pedido.valor + 'MT\nRef: ' + pedido.referencia + '\nPara: ' + numeros.join(', ') + '\nErro TÉCNICO: ' + erro.message; if (ussdManual) txtManual += '\n\n📞 CAMINHO CERTO PARA DISCAR:\n' + ussdManual; if (client && typeof client.sendMessage === 'function') await client.sendMessage(DONO_CHATID, txtManual); } catch (e) {} } finally { processando.delete(chatId); }
}
async function enviarForcadoDono(message, textoOriginal) {
    const numeros = extrairNumeros(textoOriginal);
    if (numeros.length === 0) { await message.reply(`❌ Falta o número!\n\nUsa assim:\n!enviar para 841234567 23`); return; }
    const numero = numeros[0];
    let gbPedido = null; const mGB = textoOriginal.match(/(\d+(?:[.,]\d+)?)\s*GB/i); if (mGB) gbPedido = parseFloat(mGB[1].replace(',', '.'));
    let valor, mbPedido;
    if (gbPedido) { mbPedido = Math.round(gbPedido * 1024); valor = Math.round(gbPedido * 23); }
    else { valor = extrairValor(textoOriginal); if (valor === null) valor = extrairQualquerValorMT(textoOriginal); if (valor === null) { await message.reply('Falta o VALOR! Usa: !enviar para ' + numero + ' 23'); return; } if (!valor || !obterPacote(valor)) { await message.reply(`❌ Falta o valor ou valor não está na tabela!`); return; } mbPedido = obterPacote(valor).mb; }
    if (PACOTES_SALDO_VALORES.includes(Number(valor))) {
        const custoSaldo = CUSTO_SALDO[valor] || Number(valor);
        if (stockSaldo.saldoMT < custoSaldo) { await message.reply(`❌ *SEM SALDO!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n💰 Precisa: ${custoSaldo}MT saldo\n💰 Tens: ${stockSaldo.saldoMT}MT saldo`); return; }
        stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT - custoSaldo) * 100) / 100; guardarJSON('stock_saldo.json', stockSaldo);
        cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData);
        const ussdManual2 = getUSSDCaminho(valor, numero);
        await message.reply(`📤 A enviar agora, sem perguntar! (SALDO)\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💰 Tirou: ${custoSaldo}MT saldo\n💰 Saldo agora: ${stockSaldo.saldoMT}MT${ussdManual2 ? `\n\n📞 CAMINHO CERTO:\n${ussdManual2}` : ''}`);
        try { await enviarViaADB(numero, mbPedido, valor); registarTransferenciaSIM1(numero, mbPedido, valor); registarVendaDia(valor, mbPedido); const lucroVenda = somarLucro(valor, mbPedido); await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💸 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n💰 Saldo agora: ${stockSaldo.saldoMT}MT`); } catch (e) { await message.reply(`❌ Falhou a enviar para ${numero}: ${e.message}`); }
        return;
    }
    const stockAtualMB = stockMegas.megasMB;
    if (stockAtualMB >= mbPedido) { stockMegas.megasMB -= mbPedido; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData); const passouLimite = atingiuLimiteSIM1(); const ussdManual = getUSSDCaminho(valor, numero); await message.reply(`📤 A enviar agora, sem perguntar!\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n📱 SIM1: ${contarSIM1()}/${LIMITE_SIM1}${passouLimite ? ` - ⚠️ JÁ ESTAVA NO LIMITE, MAS COMO ÉS O DONO VOU ENVIAR NA MESMA!` : ''}${ussdManual ? `\n\n📞 CAMINHO CERTO:\n${ussdManual}` : ''}`); try { await enviarViaADB(numero, mbPedido, valor); registarTransferenciaSIM1(numero, mbPedido, valor); registarVendaDia(valor, mbPedido); let lucroVenda = somarLucro(valor, mbPedido); await message.reply(`✅ *ENVIADO!*\n\n📲 Para: ${numero}\n📦 ${descreverPacote(valor)}\n💸 Lucro desta venda: ${lucroVenda}MT\n💸 Lucro total: ${lucroData.lucroTotal.toFixed(2)}MT\n📱 SIM1 agora: ${contarSIM1()}/${LIMITE_SIM1} - Falta ${faltaSIM1()}`); } catch (e) { await message.reply(`❌ Falhou a enviar para ${numero}: ${e.message}`); } return; }
    if (stockAtualMB > 0) { const faltaMB = mbPedido - stockAtualMB; const faltaGB = (faltaMB / 1024).toFixed(2); const ativadoGB = (stockAtualMB / 1024).toFixed(2); const ativadoMB = stockAtualMB; stockMegas.megasMB = 0; guardarJSON('stock_megas.json', stockMegas); cartaoData.total += 1; guardarJSON('transacoes.json', cartaoData); await enviarViaADB(numero, ativadoMB, valor); registarTransferenciaSIM1(numero, ativadoMB, valor); registarVendaDia(valor, ativadoMB); let lucroVenda = somarLucro(valor, ativadoMB); await message.reply(`✅ *ATIVEI PARCIAL!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n✅ Ativei: *${ativadoGB}GB*\n⏳ Falta: *${faltaGB}GB*`); return; }
    await message.reply(`❌ *SEM STOCK!*\n\n📲 Para: ${numero}\n📦 Pedido: ${descreverPacote(valor)}\n📶 Tens: 0GB`);
}
async function tentarAtivarPendentesPorStock() {
    let ativados = 0;
    for (const chatId of Object.keys(pedidos)) {
        const p = pedidos[chatId];
        if (!p) continue;
        if (p.estado !== 'aguardando_numeros' && p.estado !== 'verificacao_necessaria') continue;
        if (!p.verificado || !p.referencia) continue;
        if (!p.numeroDestino) continue;
        try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `✅ Já tenho stock! A ativar o teu pacote de ${p.valor}MT agora mesmo... ⏳`); } catch(e) {}
        await finalizarPedido(chatId, [p.numeroDestino]);
        await esperar(2000);
        const depois = pedidos[chatId];
        if (depois && depois.estado === 'concluido') { ativados++; }
        else if (depois && depois.faltaMB) { ativados++; }
    }
    return ativados;
}
async function verificarPendentesMacro() { for (const chatId of Object.keys(pendentesMacro)) { const p = pendentesMacro[chatId]; if (!p) continue; const prova = verificarEConsumirNotificacao(p.referencia, p.valor); if (prova) { clearTimeout(p.timer); delete pendentesMacro[chatId]; if (p.comDeposito) { delete depositosPendentes[chatId]; const saldoAntes = obterSaldo(chatId); if (saldoAntes + p.valor > LIMITE_SALDO_MAX) { continue; } limparTentativasFalsas(chatId); const novoSaldo = adicionarSaldo(chatId, p.valor); try { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, `✅ *DEPÓSITO CONFIRMADO!*\n\n💰 Depositaste: ${p.valor}MT\n💳 Teu saldo agora: ${novoSaldo}MT / 230MT`); } catch(e) {} continue; } if (p.comTroco) { const saldoUsado = p.saldoUsado || 0; const total = p.valor + saldoUsado; const troco = total - p.pacoteSugerido; if (saldoUsado > 0) usarSaldo(chatId, saldoUsado); if (troco > 0) adicionarSaldo(chatId, troco); await criarPedidoAprovado(p.message, p.pacoteSugerido, p.referencia, prova); } else { await criarPedidoAprovado(p.message, p.valor, p.referencia, prova); } } } }
async function criarPedidoAprovado(message, valor, referencia, prova) { const chatId = message.from; const anterior = pedidos[chatId]; if (anterior && anterior.estado === 'aguardando_numeros') { await message.reply('⚠️ Ja existe um pedido a espera dos numeros.\nEnvie primeiro os numeros do pedido anterior.'); return false; } pedidos[chatId] = { valor: valor, categoria: obterPacote(valor).categoria, mb: obterPacote(valor).mb, referencia: referencia, estado: 'aguardando_numeros', verificado: true, instrucoesEnviadas: 0, data: new Date().toISOString() }; usados[referencia] = { estado: 'aguardando_numeros', valor: valor, chatId: chatId, data: new Date().toISOString() }; guardarJSON('usados.json', usados); guardarJSON('pedidos.json', pedidos); const saldoAtual = obterSaldo(chatId); const textoSaldo = saldoAtual > 0 ? `\n💳 Tens saldo guardado: ${saldoAtual}MT` : ''; const destinosA = extrairNumerosDestino(message.body || ''); if (destinosA.length > 0) { await message.reply('📥 Pedido recebido! Destino(s): ' + destinosA.join(', ') + ' - a ativar...'); await finalizarPedido(chatId, destinosA); return true; } await message.reply('📥 Pedido recebido com sucesso!\n\n💰 Valor recebido: ' + valor + 'MT\n📦 Internet: ' + descreverPacote(valor) + '\n📅 Categoria: ' + obterPacote(valor).categoria + '\n🔐 Referencia: ' + referencia + textoSaldo + '\n\n📲 Envie agora os numeros de destino.'); return true; }
async function registarPedidoComTroco(message, valorEnviado, pacoteSugerido, referencia, saldoUsado = 0) {
    const chatId = message.from;
    if (estaBloqueadoPorFalso(chatId)) { await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.`); return false; }
    let prova = verificarEConsumirNotificacao(referencia, valorEnviado);
    if (prova) { const total = valorEnviado + (saldoUsado || 0); const troco = total - pacoteSugerido; if (saldoUsado > 0) usarSaldo(chatId, saldoUsado); if (troco > 0) adicionarSaldo(chatId, troco); limparTentativasFalsas(chatId); delete usarSaldoPendente[chatId]; pedidos[chatId] = { valor: pacoteSugerido, categoria: obterPacote(pacoteSugerido).categoria, mb: obterPacote(pacoteSugerido).mb, referencia: referencia, estado: 'aguardando_numeros', verificado: true, instrucoesEnviadas: 0, data: new Date().toISOString(), valorPago: valorEnviado, saldoUsado: saldoUsado, totalUsado: total, troco: troco }; usados[referencia] = { estado: 'aguardando_numeros', valor: valorEnviado, chatId: chatId, data: new Date().toISOString() }; guardarJSON('usados.json', usados); guardarJSON('pedidos.json', pedidos); const destinosT = extrairNumerosDestino(message.body || ''); if (destinosT.length > 0) { await message.reply(`📥 Pedido recebido! Destino(s): ${destinosT.join(', ')} - a ativar...`); await finalizarPedido(chatId, destinosT); return true; } await message.reply(`📥 Pedido recebido!\n\n💰 Pagaste: ${valorEnviado}MT\n📦 Vais receber: ${descreverPacote(pacoteSugerido)}\n💳 Troco guardado: ${troco}MT\n🔐 Ref: ${referencia}\n\n📲 Envie agora os numeros de destino.`); return true; }
    if (pendentesMacro[chatId]) { clearTimeout(pendentesMacro[chatId].timer); delete pendentesMacro[chatId]; }
    const timer = setTimeout(async () => { const p = pendentesMacro[chatId]; if (!p) return; delete pendentesMacro[chatId]; const bloqueou = await registarTentativaFalsa(chatId, p.valor, p.referencia); try { if (bloqueou) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⛔ Enviastes 2 comprovativos não reconhecidos.\nFicaste bloqueado por 10 minutos.'); } else { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⚠️ Não recebi a confirmação do teu pagamento.\n\n💰 Valor: ' + p.valor + 'MT\n🔐 Ref: ' + p.referencia + '\n\nJá encaminhei o teu caso para o Admin.'); } } catch(e) {} }, ESPERA_MACRO_MS);
    pendentesMacro[chatId] = { message, valor: valorEnviado, pacoteSugerido: pacoteSugerido, referencia, timer, comTroco: true, saldoUsado: saldoUsado }; return false;
}
async function registarPedido(message, valor, referencia = null) {
    const chatId = message.from; if (!obterPacote(valor)) return false;
    if (estaBloqueadoPorFalso(chatId)) { await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.`); return false; }
    if (referencia && usados[referencia] && usados[referencia].estado === 'concluido') { await message.reply('⚠️ Esta referencia ja foi utilizada.\nEnvie um comprovativo valido.'); await registarTentativaFalsa(chatId, valor, referencia); return false; }
    if (referencia) { let prova = verificarEConsumirNotificacao(referencia, valor); if (prova) { limparTentativasFalsas(chatId); delete usarSaldoPendente[chatId]; return await criarPedidoAprovado(message, valor, referencia, prova); } if (pendentesMacro[chatId]) { clearTimeout(pendentesMacro[chatId].timer); delete pendentesMacro[chatId]; } const timer = setTimeout(async () => { const p = pendentesMacro[chatId]; if (!p) return; delete pendentesMacro[chatId]; const bloqueou = await registarTentativaFalsa(chatId, valor, referencia); try { if (bloqueou) { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⛔ Enviastes 2 comprovativos não reconhecidos.\nFicaste bloqueado por 10 minutos.'); } else { if (client && typeof client.sendMessage === 'function') await client.sendMessage(chatId, '⚠️ Não recebi a confirmação do teu pagamento.\n\n💰 Valor: ' + valor + 'MT\n🔐 Ref: ' + referencia + '\n\nJá encaminhei o teu caso para o Admin.'); } } catch(e) {} }, ESPERA_MACRO_MS); pendentesMacro[chatId] = { message, valor, referencia, timer }; return false; }
    await message.reply('⚠️ Não consegui identificar a referência. Envia o comprovativo completo.'); return false;
}
function menuPacotes() { return `---\n*📱 Playnet MZ*\n📞 874423005 / 850264962\n\n⬇️ *PACOTES DIÁRIOS* ⬇️\n📶 23MT - 1024MB\n📶 46MT - 2048MB\n📶 69MT - 3072MB\n📶 92MT - 4096MB\n📶 115MT - 5120MB\n📶 138MT - 6144MB (6GB)\n📶 161MT - 7168MB (7GB)\n📶 184MT - 8192MB (8GB)\n📶 207MT - 9216MB (9GB)\n📶 230MT - 10240MB\n\n📅 *PACOTES SEMANAIS (7 dias)* 📅\n📶 140MT - 5325MB\n📶 190MT - 7270MB\n📶 290MT - 10700MB\n\n📆 *MENSAL (30 dias)* 📆\n📶 180MT - 7000MB\n📶 280MT - 10500MB\n📶 470MT - 17900MB\n📶 950MT - 35800MB\n\n📞 *CHAMADAS + SMS ILIMITADAS (30 dias)* 📞\n📶 450MT - Chamadas + SMS ilimitadas + 11GB\n📶 550MT - Chamadas + SMS ilimitadas + 15GB\n📶 700MT - Chamadas + SMS ilimitadas + 22GB\n📶 1200MT - Chamadas + SMS ilimitadas + 41GB\n---`; }
function recomendarPorValor(valorCliente) { const valores = Object.keys(TABELA).map(Number).sort((a, b) => a - b); let melhor = null; for (const v of valores) { if (v <= valorCliente) melhor = v; } if (!melhor && valorCliente >= 23) melhor = Math.floor(valorCliente / 23) * 23; if (!melhor) return `Com ${valorCliente}MT ainda não dá para nenhum pacote. O mais barato é 23MT - 1024MB Diário.`; const troco = valorCliente - melhor; return `Com ${valorCliente}MT, o melhor para ti é:\n\n📦 ${descreverPacote(melhor)} - ${obterPacote(melhor).categoria}${troco > 0 ? `\n💳 Ficas com saldo de ${troco}MT guardado para próxima compra.` : ''}`; }
function respostaConversa(texto) { const msg = texto.toLowerCase().trim(); if (pareceComprovativo(texto)) return null; if (/^(oi|olá|ola|bom dia|boa tarde|boa noite|hey|hello|eae|e ai)[!. ]*$/i.test(msg)) return 'Ola! 👋 Seja bem-vindo a PlayNet MZ.\nDigite MEGAS para consultar os nossos pacotes.'; if (msg === 'megas' || msg === 'menu' || msg === 'preços' || msg === 'precos' || msg === 'pacotes') return menuPacotes(); if (msg.includes('pagamento') || msg.includes('mpesa') || msg.includes('m-pesa') || msg.includes('e-mola')) return '💳 Meios de pagamento:\n\nM-Pesa: 850264962\ne-Mola: 874423005\nNome: Marques Sergio Cumaio'; return null; }

if (client && typeof client.on === 'function') client.on('qr', qr => { console.log('Leia o QR Code com o WhatsApp 850264962:'); if (qrcode && typeof qrcode.generate === 'function') qrcode.generate(qr, { small: true }); else console.log('QR:', qr); });
if (client && typeof client.on === 'function') client.on('ready', async () => { console.log('==================================='); console.log('PLAYNET MZ - BOT ONLINE'); console.log('Modo:', MODO_NUVEM ? 'NUVEM + FILA TERMUX' : 'ANDROID DIRETO'); console.log('==================================='); await garantirConexaoADB(); agendarRelatorio23h(); });
if (client && typeof client.on === 'function') client.on('auth_failure', mensagem => { console.error('Falha na autenticacao:', mensagem); });
if (client && typeof client.on === 'function') client.on('disconnected', motivo => { console.log('WhatsApp desligado:', motivo); });

if (client && typeof client.on === 'function') client.on('message', async message => {
    try {
        if (message.from.endsWith('@g.us')) return;
        let texto = (message.body || '').trim(); const chatId = message.from;
        if (message.hasMedia && !texto) { await encaminharParaDono(message, '[Foto - sem texto]'); return; }
        if (!texto) return;
        if (isNotificador(chatId)) { const temMT = extrairValor(texto) !== null || extrairQualquerValorMT(texto) !== null; const temMB = /\b(1024|2048|3072|4096|5120|10240|5325|7270|10700|7000|10500|17900|35800|11264|15360|22528|41984|6144|7168|8192|9216)\b/.test(texto); if (temMT || temMB) { guardarNotificacao(texto, chatId); return; } return; }
        if (message.fromMe) return;
        const isDonoMsg = await isDono874423005(message);
        if (chatId === DONO_CHATID && !texto.toLowerCase().trim().startsWith('!')) { if (/^relatorio$/i.test(texto)) { await enviarRelatorioDia(); return; } return; }
        if (estaBloqueadoPorFalso(chatId) && !isDonoMsg) { await message.reply(`⛔ Estás bloqueado por ${tempoBloqueioRestante(chatId)} minutos por enviares comprovativos falsos.`); return; }
        let cmd = texto.toLowerCase().trim();
        if (cmd === '!meuid') { let info = `chatId: ${chatId}`; try { const c = await message.getContact(); info += `\nnumber: +${normalizarNumero(c.number)}\nname: ${c.pushname || c.name || ''}`; } catch(e) {} await message.reply(info); return; }
        if (cmd.startsWith('!')) {
            const souDono = await isDono874423005(message);
            const souSub = !souDono && isSubAdminPorLid(chatId);
            if (!souDono && !souSub) { await message.reply('🔒 Essa função só o dono pode usar!'); return; }
            if (souSub && !podeUsarComandoAdmin(cmd)) { await message.reply('⛔ És sub-admin. Esse comando é só do dono!'); return; }
            if (cmd.startsWith('!enviar para') || cmd.startsWith('!enviar ') || cmd.startsWith('!manda para') || cmd.startsWith('!mandar para')) { await enviarForcadoDono(message, texto); return; }
            if (cmd === '!estado') { const _hoje = new Date().toISOString().slice(0,10); const _vd = vendasDia[_hoje] || { vendas: 0, totalMT: 0, totalMB: 0 }; await message.reply(`📊 *ESTADO*\n📦 Saldo: *${stockSaldo.saldoMT}MT*\n📶 Megas: *${megasAtualGB()}*\n📱 SIM1: *${contarSIM1()}/${LIMITE_SIM1}*\n🛒 Hoje: ${_vd.vendas} vendas (${_vd.totalMT}MT)\n💸 Lucro: *${lucroData.lucroTotal.toFixed(2)}MT*\n☁️ Fila Termux: ${filaTermuxRemota.pendentes.length} pendente(s)`); return; }
            if (cmd === '!pendencias') { await message.reply(await textoPendencias()); return; }
            if (cmd === '!dividas') { await message.reply(await textoDividas()); return; }
            if (cmd === '!top1') { await message.reply(await textoTop1()); return; }
            if (cmd === '!sim1') { await message.reply(textoSIM1()); return; }
            if (cmd === '!stock') { await message.reply(`📦 *STOCK PLAYNET*\n💰 Saldo: *${stockSaldo.saldoMT} MT*\n📶 Megas: *${megasAtualGB()}*\n💸 Lucro: *${lucroData.lucroTotal.toFixed(2)} MT*`); return; }
            if (cmd === '!lucro') { await message.reply(`💸 *LUCRO PLAYNET*: *${lucroData.lucroTotal.toFixed(2)} MT*`); return; }
            if (cmd.startsWith('!mete saldo')) { let valor = Number(cmd.replace('!mete saldo','').replace(/[^0-9.]/g,'')); if (!valor) { await message.reply('Usa: !mete saldo 1000'); return; } stockSaldo.saldoMT = Math.round((stockSaldo.saldoMT + valor) * 100) / 100; guardarJSON('stock_saldo.json', stockSaldo); await message.reply(`✅ Saldo agora: *${stockSaldo.saldoMT} MT*`); await tentarAtivarPendentesPorStock(); return; }
            if (cmd.startsWith('!mete megas')) { let valor = parseFloat(cmd.replace('!mete megas','').replace(/[^0-9.]/g,'')); if (!valor) { await message.reply('Usa: !mete megas 10'); return; } stockMegas.megasMB += Math.round(valor * 1024); guardarJSON('stock_megas.json', stockMegas); await message.reply(`✅ Megas agora: *${megasAtualGB()}*`); await tentarAtivarPendentesPorStock(); return; }
            if (cmd === '!zerar lucro') { lucroData.lucroTotal = 0; guardarJSON('lucro.json', lucroData); await message.reply('✅ Lucro zerado.'); return; }
            if (cmd === '!zerar sim1') { sim1 = { data: new Date().toISOString().slice(0,10), total: 0, transferencias: [] }; guardarJSON('sim1.json', sim1); await message.reply('✅ SIM1 zerado.'); return; }
            if (cmd === '!zerar transacoes') { cartaoData.total = 0; guardarJSON('transacoes.json', cartaoData); await message.reply('✅ Transações zeradas.'); return; }
            if (cmd === '!ativos') { let ativos = carregarAtivos(); if(!ativos.length){ await message.reply('Nenhum pacote ativo.'); return; } await message.reply(ativos.map(a=>`• ${a.cliente} - ${a.pacote}`).join('\n')); return; }
            await message.reply('🔑 Comando não reconhecido.'); return;
        }
        if (fixos[chatId] && fixos[chatId].aguardandoRespostaFixo) { const msgLower = texto.toLowerCase().trim(); if (msgLower === 'sim') { const numFixo = fixos[chatId].aguardandoRespostaFixo; fixos[chatId].numeroFixo = numFixo; fixos[chatId].aguardandoRespostaFixo = null; guardarJSON('fixos.json', fixos); await message.reply(`✅ Guardado! Número fixo: ${numFixo}`); return; } if (msgLower === 'nao' || msgLower === 'não') { fixos[chatId].aguardandoRespostaFixo = null; guardarJSON('fixos.json', fixos); await message.reply('Ok!'); return; } }
        const msgLowerCmd = texto.toLowerCase().trim();
        if (msgLowerCmd.startsWith('depositar')) { const saldoAtualDep = obterSaldo(chatId); const pode = podeDepositarQuanto(chatId); const valorDep = extrairQualquerValorMT(texto) || Number(texto.match(/\d+/)?.[0] || 0); if (!valorDep || valorDep < 69 || saldoAtualDep + valorDep > LIMITE_SALDO_MAX) { await message.reply(`💰 Saldo: ${saldoAtualDep}MT / ${LIMITE_SALDO_MAX}MT. Pode depositar até ${pode}MT (mínimo 69MT). Ex: depositar 100`); return; } depositosPendentes[chatId] = { valor: valorDep, data: new Date().toISOString() }; await message.reply(`💰 Depositar ${valorDep}MT para M-Pesa 850264962 / e-Mola 874423005 (Marques Sergio Cumaio). Envia o comprovativo.`); return; }
        if (msgLowerCmd.startsWith('usar saldo')) { const s = obterSaldo(chatId); if (s <= 0) { await message.reply('💳 Não tens saldo guardado.'); return; } const valorUsar = extrairQualquerValorMT(texto) || Number(texto.match(/\d+/)?.[0] || 0); if (valorUsar && obterPacote(valorUsar) && s >= valorUsar) { usarSaldo(chatId, valorUsar); pedidos[chatId] = { valor: valorUsar, categoria: obterPacote(valorUsar).categoria, mb: obterPacote(valorUsar).mb, referencia: 'SALDO-' + Date.now(), estado: 'aguardando_numeros', verificado: true, instrucoesEnviadas: 0, data: new Date().toISOString() }; guardarJSON('pedidos.json', pedidos); const destinosS = extrairNumerosDestino(texto); if (destinosS.length > 0) { await finalizarPedido(chatId, destinosS); return; } await message.reply(`✅ A usar ${valorUsar}MT do saldo. Envia o número de destino.`); return; } await message.reply(`💳 Saldo: ${s}MT. Ex: usar saldo 23`); return; }
        if (msgLowerCmd === 'saldo' || msgLowerCmd === 'meu saldo' || msgLowerCmd === 'consultar saldo') { await message.reply(`💳 Teu saldo: *${obterSaldo(chatId)}MT* / ${LIMITE_SALDO_MAX}MT`); return; }
        const pedidoPendente = pedidos[chatId];
        if (pedidoPendente && pedidoPendente.estado === 'aguardando_numeros') { const numeros = extrairNumeros(texto); if (numeros.length > 0) { pedidoPendente.numeroDestino = numeros[0]; guardarJSON('pedidos.json', pedidos); await finalizarPedido(chatId, numeros); return; } await message.reply('📲 Envie agora o número de destino (ex: 841234567).'); return; }
        const referencia = encontrarReferencia(texto);
        if (referencia && usadosRefs[referencia]) { await message.reply(`⛔ Comprovativo já usado (${referencia}).`); return; }
        if (referencia) { usadosRefs[referencia] = { chatId, data: new Date().toISOString(), valor: extrairQualquerValorMT(texto) }; guardarJSON('usados_refs.json', usadosRefs); }
        const valorTabela = extrairValor(texto);
        if (referencia || pareceComprovativo(texto)) {
            if (valorTabela !== null) { await registarPedido(message, valorTabela, referencia); return; }
            if (referencia) { await message.reply('⚠️ Envia o comprovativo completo com valor e referência.'); return; }
        }
        const resp = respostaConversa(texto); if (resp) { await message.reply(resp); return; }
        const respIA = await responderComIA(texto); if (respIA) { await message.reply(respIA); return; }
        await encaminharParaDono(message, texto);
    } catch (erro) { console.error('Erro ao processar mensagem:', erro); }
});

// ===== SERVIDOR EXPRESS: PAINEL + FILA REMOTA TERMUX =====
const app = express();
app.use(express.json());

function autenticarTermux(req, res, next) {
  if (!TERMUX_API_TOKEN) return next();
  const auth = req.headers['authorization'] || '';
  const token = req.headers['x-termux-token'] || auth.replace(/^Bearer\s+/i, '');
  if (token !== TERMUX_API_TOKEN) {
    return res.status(401).json({ ok: false, erro: 'Token inválido' });
  }
  next();
}

app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="pt">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>PlayNet MZ — Painel Nuvem & Fila Termux</title>
<style>
  body { font-family: Arial, sans-serif; background: #111; color: #f5f5f5; margin: 0; padding: 20px; }
  .topo { background: #b91c1c; color: #fff; padding: 16px 20px; border-radius: 8px; margin-bottom: 20px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-bottom: 20px; }
  .card { background: #1e1e1e; border: 1px solid #333; border-radius: 8px; padding: 14px; }
  .val { font-size: 20px; font-weight: bold; color: #fca5a5; margin-top: 6px; }
  pre { background: #181818; border: 1px solid #333; padding: 12px; border-radius: 8px; overflow-x: auto; }
</style>
</head>
<body>
  <div class="topo">
    <h2>PlayNet MZ — Painel na Nuvem</h2>
    <div>Modo: ${MODO_NUVEM ? 'NUVEM + FILA TERMUX' : 'ANDROID DIRETO'}</div>
  </div>
  <div class="grid" id="cards"></div>
  <h3>Fila Termux (Pendentes)</h3>
  <pre id="fila">A carregar...</pre>
  <script>
    async function atualizar() {
      const r = await fetch('/api/status');
      const d = await r.json();
      document.getElementById('cards').innerHTML =
        '<div class="card"><div>Saldo Stock</div><div class="val">' + d.saldoMT + ' MT</div></div>' +
        '<div class="card"><div>Megas Stock</div><div class="val">' + d.megasGB + '</div></div>' +
        '<div class="card"><div>Lucro Total</div><div class="val">' + d.lucroTotal.toFixed(2) + ' MT</div></div>' +
        '<div class="card"><div>Pendentes Termux</div><div class="val">' + d.filaPendentes.length + '</div></div>';
      document.getElementById('fila').textContent = JSON.stringify(d.filaPendentes, null, 2);
    }
    atualizar();
    setInterval(atualizar, 4000);
  </script>
</body>
</html>`);
});

app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    modo: MODO_NUVEM ? 'nuvem-termux' : 'android-direto',
    saldoMT: stockSaldo.saldoMT,
    megasMB: stockMegas.megasMB,
    megasGB: megasAtualGB(),
    lucroTotal: lucroData.lucroTotal,
    sim1: contarSIM1(),
    limiteSIM1: LIMITE_SIM1,
    filaPendentes: filaTermuxRemota.pendentes
  });
});

// Termux busca próximo comando USSD pendente
app.get('/api/termux/proximo', autenticarTermux, (req, res) => {
  const job = filaTermuxRemota.pendentes.find(j => j.estado === 'pendente') || null;
  if (!job) return res.json({ ok: true, job: null });
  job.estado = 'a_executar';
  job.atualizadoEm = new Date().toISOString();
  salvarFilaTermux();
  res.json({ ok: true, job });
});

// Termux reporta conclusão ou falha da discagem
app.post('/api/termux/resultado', autenticarTermux, (req, res) => {
  const { id, sucesso, erro } = req.body || {};
  if (!id) return res.status(400).json({ ok: false, erro: 'id obrigatório' });
  const idx = filaTermuxRemota.pendentes.findIndex(j => j.id === id);
  const job = idx !== -1 ? filaTermuxRemota.pendentes[idx] : null;
  if (idx !== -1) filaTermuxRemota.pendentes.splice(idx, 1);

  const registro = job || { id };
  registro.atualizadoEm = new Date().toISOString();
  if (sucesso) {
    registro.estado = 'concluido';
    filaTermuxRemota.concluidos.unshift(registro);
    filaTermuxRemota.concluidos = filaTermuxRemota.concluidos.slice(0, 100);
    salvarFilaTermux();
    return res.json({ ok: true, estado: 'concluido' });
  } else {
    registro.estado = 'falhou';
    registro.erro = erro || 'Falha ao discar no Termux';
    filaTermuxRemota.falhados.unshift(registro);
    filaTermuxRemota.falhados = filaTermuxRemota.falhados.slice(0, 100);
    salvarFilaTermux();
    return res.json({ ok: true, estado: 'falhou' });
  }
});

app.listen(PORT, () => {
  console.log(`🌐 Painel e API Termux ativos em http://localhost:${PORT}`);
});

if (client && typeof client.initialize === 'function') { client.initialize(); }

async function verificarExpirados(){
  try{
    let ativos = carregarAtivos();
    let mudou = false;
    const agora = new Date();
    for (let a of ativos){
      if (!a.avisado && agora >= new Date(a.fim)){
        const numero = a.cliente.includes('@') ? a.cliente : a.cliente + '@c.us';
        try{
          if (client && typeof client.sendMessage === 'function') await client.sendMessage(numero, `Olá 👋😊\n\nO seu pacote *${a.pacote}* terminou em ${new Date(a.fim).toLocaleString('pt-PT')}. Deseja renovar?`);
          a.avisado = true; mudou = true;
        }catch(e){}
      }
    }
    if (mudou) salvarAtivos(ativos);
  }catch(e){}
}
setInterval(verificarExpirados, 60 * 60 * 1000);
async function enviarViaADB(numero, megas, valorPacote, chatId) { return enfileirarUSSD(numero, megas, valorPacote, chatId || 'sem-chat'); }