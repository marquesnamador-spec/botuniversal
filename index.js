const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

let sock = null;
let sockConectado = false;
let aLigar = false;
let jaLogado = false;
let botPausado = false;

let produtos = [
  { id: 1, nome: 'T-shirt', venda: 500, preco: 500, custo: 300, stock: 10, emoji: '👕' },
  { id: 2, nome: 'Calça Jeans', venda: 1200, preco: 1200, custo: 700, stock: 5, emoji: '👖' },
  { id: 3, nome: 'Vestido', venda: 900, preco: 900, custo: 500, stock: 0, emoji: '👗' },
  { id: 4, nome: 'Saia Nova', venda: 750, preco: 750, custo: 420, stock: 8, emoji: '🧵' }
];
let pedidos = [];
let clientes = {};

function log(msg){ console.log(msg); }
function preco(p){ return Number(p.venda ?? p.preco ?? 0); }

async function ligar(){
  if(aLigar) return;
  if(sockConectado && sock){ log('Ja esta ligado, nao vou ligar de novo.'); return; }
  aLigar = true;
  try{
    const { state, saveCreds } = await useMultiFileAuthState('auth_info_baileys');
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({ version, auth: state, printQRInTerminal: true });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (update)=>{
      const { connection, lastDisconnect, qr } = update;
      if(qr){
        try{ await QRCode.toFile('qr.png', qr); console.log('QR GUARDADO'); }catch(e){ console.log('Erro QR:', e.message); }
      }
      if(connection === 'open'){
        aLigar = false; sockConectado = true;
        try{ if(fs.existsSync('qr.png')) fs.unlinkSync('qr.png'); }catch(e){}
        if(!jaLogado){ jaLogado = true; log('✅ Bot conectado como: ' + sock.user.id); }
      }
      if(connection === 'close'){
        sockConectado = false; jaLogado = false; aLigar = false;
        const code = lastDisconnect?.error?.output?.statusCode;
        if(code !== DisconnectReason.loggedOut && !botPausado){
          log('Conexao caiu, a tentar de novo em 3s...');
          setTimeout(()=>ligar(), 3000);
        } else { log('Bot desligado / sessao terminada.'); }
      }
    });
    sock.ev.on('messages.upsert', async ({ messages })=>{
      if(botPausado) return;
      const m = messages[0];
      if(!m.message || m.key.fromMe) return;
      const numero = m.key.remoteJid;
      const texto = (m.message.conversation || m.message.extendedTextMessage?.text || '').trim();
      if(!texto) return;
      if(texto.startsWith('!')){
        let r = comandoDono(texto);
        try{ await sock.sendMessage(numero, { text: r }); }catch(e){}
        return;
      }
      await responderCliente(numero, texto);
    });
  }catch(e){ console.log('Erro ligar:', e.message); aLigar = false; }
}

function comandoDono(texto){
  let parts = texto.trim().split(/\s+/);
  let cmd = parts[0].toLowerCase();
  if(cmd === '!lista') return '📦 CATALOGO:\n' + produtos.map(p=>`${p.id}. ${p.nome} - ${preco(p)} MT - ${p.stock} stock`).join('\n');
  if(cmd === '!lucro'){ let l = produtos.reduce((a,p)=>(preco(p)-Number(p.custo||0))*Number(p.stock||0)+a,0); return `💰 Lucro se vender tudo: ${l} MT`; }
  if(cmd === '!ajuda') return 'Comandos: !lista, !lucro, !stock <id> <qtd>, !preco <id> <valor>, !parar, !ligar';
  if(cmd === '!stock' && parts.length >= 3){ let p = produtos.find(x=>String(x.id)===parts[1]); if(!p) return 'Produto nao encontrado'; p.stock = Number(parts[2]); return `✅ Stock de ${p.nome} atualizado para ${p.stock}`; }
  if(cmd === '!preco' && parts.length >= 3){ let p = produtos.find(x=>String(x.id)===parts[1]); if(!p) return 'Produto nao encontrado'; p.venda = Number(parts[2]); p.preco = p.venda; return `✅ Preco de ${p.nome} atualizado para ${p.venda} MT`; }
  if(cmd === '!parar'){ botPausado = true; return '⏸️ Bot PAUSADO'; }
  if(cmd === '!ligar'){ botPausado = false; return '▶️ Bot LIGADO'; }
  return 'Comando desconhecido. Escreve !ajuda';
}

async function responderCliente(numero, texto){
  if(!clientes[numero]) clientes[numero] = { passo: 0 };
  let c = clientes[numero];
  let resposta = '';
  let t = texto.toLowerCase();
  if(t === 'oi' || t === 'ola' || t === 'menu' || c.passo === 0){
    c.passo = 1;
    resposta = '👋 Bem-vindo ao BotUniversal!\n\n📦 *CATALOGO:*\n' + produtos.map(p=>`${p.id}. ${p.nome} - ${preco(p)} MZN - ${p.stock} em stock`).join('\n') + '\n\nEscreve o numero do produto que queres.';
  } else if(c.passo === 1){
    let prod = produtos.find(p=>String(p.id) === texto.trim());
    if(!prod){ resposta = 'Escolhe um numero valido do catalogo. Ex: 1'; }
    else if(Number(prod.stock||0) <= 0){ resposta = `😔 ${prod.nome} esta esgotado. Escolhe outro.`; }
    else { c.produto = prod; c.passo = 2; resposta = `Escolheste *${prod.nome} - ${preco(prod)} MZN*\n\nQual e o teu nome?`; }
  } else if(c.passo === 2){
    c.nome = texto; c.passo = 3;
    resposta = `Obrigado ${c.nome}! ✅\n\nPedido: ${c.produto.nome} - ${preco(c.produto)} MZN\n\nConfirma? Escreve SIM para confirmar ou NAO para cancelar.`;
  } else if(c.passo === 3){
    if(t === 'sim' || t === 's'){
      pedidos.push({ id: pedidos.length+1, cliente: c.nome, numero, produto: c.produto.nome, preco: preco(c.produto), data: new Date().toLocaleString('pt-MZ') });
      c.produto.stock = Math.max(0, Number(c.produto.stock||0)-1);
      resposta = '🎉 Pedido confirmado! Vamos entrar em contacto. Obrigado!';
      c.passo = 0;
    } else { resposta = 'Pedido cancelado. Escreve OI para comecar de novo.'; c.passo = 0; }
  }
  try{ await sock.sendMessage(numero, { text: resposta }); }catch(e){ console.log('Erro enviar:', e.message); }
}

// --- API DO PAINEL ---
app.get('/api/status', (req,res)=> res.json({ conectado: sockConectado, pausado: botPausado, temQR: fs.existsSync('qr.png'), numero: sock?.user?.id || '' }));
app.get('/api/produtos', (req,res)=> res.json(produtos));
app.get('/api/pedidos', (req,res)=> res.json(pedidos));
app.get('/api/qr', (req,res)=>{ if(fs.existsSync('qr.png')) res.sendFile(path.join(__dirname,'qr.png')); else res.json({ temQR:false }); });

app.post('/api/falar', async (req,res)=>{
  const mensagem = req.body.mensagem || req.body.texto || req.body.comando || '';
  if(!mensagem) return res.json({ resposta: 'Escreve alguma coisa.' });
  let fakeNumero = 'painel@teste';
  if(!clientes[fakeNumero]) clientes[fakeNumero] = { passo: 0 };
  let c = clientes[fakeNumero];
  let t = String(mensagem).toLowerCase().trim();
  let resposta = '';
  if(t === 'oi' || t === 'ola' || t === 'menu' || t === 'falar' || c.passo === 0){
    c.passo = 1; resposta = '👋 Bem-vindo ao BotUniversal!\n\n📦 CATALOGO:\n' + produtos.map(p=>`${p.id}. ${p.nome} - ${preco(p)} MZN - ${p.stock} stock`).join('\n') + '\n\nEscreve o numero do produto que queres.';
  } else if(c.passo === 1){
    let prod = produtos.find(p=>String(p.id) === String(mensagem).trim());
    if(!prod) resposta = 'Escolhe um numero valido. Ex: 1';
    else { c.produto = prod; c.passo = 2; resposta = `Escolheste ${prod.nome} - ${preco(prod)} MZN\n\nQual e o teu nome?`; }
  } else if(c.passo === 2){
    c.nome = mensagem; c.passo = 3; resposta = `Obrigado ${c.nome}! Pedido: ${c.produto.nome} - ${preco(c.produto)} MZN\n\nConfirma? Escreve SIM ou NAO.`;
  } else if(c.passo === 3){
    if(t === 'sim' || t === 's'){ pedidos.push({ id: pedidos.length+1, cliente: c.nome, numero: 'Painel', produto: c.produto.nome, preco: preco(c.produto), data: new Date().toLocaleString('pt-MZ') }); c.produto.stock = Math.max(0, Number(c.produto.stock||0)-1); resposta = '🎉 Pedido confirmado!'; c.passo = 0; }
    else { resposta = 'Pedido cancelado. Escreve OI para comecar.'; c.passo = 0; }
  }
  res.json({ resposta, produtos });
});

app.post('/api/comando', (req,res)=>{
  const texto = req.body.texto || req.body.mensagem || req.body.comando || '';
  if(!texto) return res.json({ resposta: 'Escreve um comando. Ex: !lista' });
  let r = comandoDono(texto);
  res.json({ resposta: r, produtos, pausado: botPausado });
});

app.post('/api/retomar', (req,res)=>{ botPausado = false; if(sockConectado) return res.json({ ok: true, msg: 'Ja esta ligado' }); ligar(); res.json({ ok: true }); });
app.post('/api/ligar', (req,res)=>{ botPausado = false; if(sockConectado) return res.json({ ok: true, jaConectado: true }); ligar(); res.json({ ok: true }); });
app.get('/api/conectar', (req,res)=>{ botPausado = false; ligar(); res.json({ ok: true }); });
app.post('/api/pausar', (req,res)=>{ botPausado = true; res.json({ ok: true }); });
app.post('/api/parar', (req,res)=>{ botPausado = true; res.json({ ok: true }); });
app.post('/api/desligar', async (req,res)=>{
  botPausado = true; sockConectado=false; jaLogado=false;
  try{ if(sock) await sock.logout(); }catch(e){}
  try{ if(fs.existsSync('qr.png')) fs.unlinkSync('qr.png'); }catch(e){}
  try{ if(fs.existsSync('auth_info_baileys')) fs.rmSync('auth_info_baileys',{recursive:true,force:true}); }catch(e){}
  sock = null; aLigar = false;
  res.json({ ok: true });
});

app.post('/api/produtos', (req,res)=>{
  if(Array.isArray(req.body)){
    produtos = req.body.map((p,i)=>({ id: p.id||i+1, nome: p.nome, venda: Number(p.venda ?? p.preco ?? 0), preco: Number(p.venda ?? p.preco ?? 0), custo: Number(p.custo||0), stock: Number(p.stock ?? 0), emoji: p.emoji||'📦' }));
    return res.json({ ok: true, produtos });
  }
  const { nome, preco: pr, venda, custo, stock } = req.body;
  if(!nome) return res.json({ ok: false });
  let v = Number(venda ?? pr ?? 0);
  produtos.push({ id: produtos.length+1, nome, venda: v, preco: v, custo: Number(custo||0), stock: Number(stock||0), emoji: '📦' });
  res.json({ ok: true, produtos });
});

// --- CORRECAO RENDER ---
app.get('/', (req,res)=> res.sendFile(path.join(__dirname,'painel.html')));
app.get('/painel.html', (req,res)=> res.sendFile(path.join(__dirname,'painel.html')));

const PORT = process.env.PORT || 3000;
app.listen(PORT, ()=>{ console.log('🚀 PAINEL EM PORTA '+PORT); ligar(); });
