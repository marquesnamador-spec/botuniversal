const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers
} = require('@whiskeysockets/baileys');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const pino = require('pino');

class LocalAuth {
  constructor(options = {}) {
    this.clientId = options.clientId || 'default';
    this.dataPath = options.dataPath || path.join(process.cwd(), `.wwebjs_auth_${this.clientId}`);
  }
}

class Client extends EventEmitter {
  constructor(options = {}) {
    super();
    this.options = options;
    this.authStrategy = options.authStrategy || new LocalAuth();
    this.sock = null;
    this.info = { wid: null };
    this._reconnectAttempts = 0;
    this._reconnecting = false;
  }

  async initialize() {
    if (this._reconnecting) return;
    this._reconnecting = true;

    try {
      const authDir = this.authStrategy.dataPath || path.join(process.cwd(), '.wwebjs_auth_default');
      fs.mkdirSync(authDir, { recursive: true });

      const { state, saveCreds } = await useMultiFileAuthState(authDir);
      let version;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch (_) {}

      const logger = pino({ level: 'silent' });
      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger,
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        markOnlineOnConnect: false,
        syncFullHistory: false
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this._reconnectAttempts = 0;
          this.emit('qr', qr);
        }

        if (connection === 'open') {
          this._reconnectAttempts = 0;
          if (sock.user && sock.user.id) {
            const cleanId = sock.user.id.split(':')[0];
            this.info.wid = { _serialized: `${cleanId}@c.us`, user: cleanId };
          }
          this.emit('ready');
        }

        if (connection === 'close') {
          const statusCode =
            lastDisconnect &&
            lastDisconnect.error &&
            lastDisconnect.error.output
              ? lastDisconnect.error.output.statusCode
              : null;

          const loggedOut = statusCode === DisconnectReason.loggedOut;
          this.emit(
            'disconnected',
            loggedOut
              ? 'logged_out'
              : (lastDisconnect && lastDisconnect.error ? lastDisconnect.error.message : 'closed')
          );

          if (loggedOut) {
            try {
              fs.rmSync(authDir, { recursive: true, force: true });
            } catch (_) {}
            this.emit('auth_failure', 'Sessão terminada no WhatsApp.');
          }

          this._reconnectAttempts += 1;
          const delayMs = Math.min(30000, 4000 * this._reconnectAttempts);
          this._reconnecting = false;
          setTimeout(() => this.initialize(), delayMs);
        }
      });

      sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (!Array.isArray(messages)) return;
        if (type && type !== 'notify' && type !== 'append') return;

        for (const m of messages) {
          try {
            if (!m || !m.message || !m.key) continue;

            let msgContent = m.message;
            if (msgContent.ephemeralMessage && msgContent.ephemeralMessage.message) {
              msgContent = msgContent.ephemeralMessage.message;
            }
            if (msgContent.viewOnceMessage && msgContent.viewOnceMessage.message) {
              msgContent = msgContent.viewOnceMessage.message;
            }
            if (msgContent.viewOnceMessageV2 && msgContent.viewOnceMessageV2.message) {
              msgContent = msgContent.viewOnceMessageV2.message;
            }

            const rawJid = m.key.remoteJid || m.key.remoteJidAlt || '';
            if (!rawJid || rawJid === 'status@broadcast' || rawJid.endsWith('@newsletter')) continue;

            const altJid = m.key.remoteJidAlt || m.key.participantAlt || '';
            let resolvedNumber = rawJid.replace(/@.+$/, '').split(':')[0];
            if (rawJid.endsWith('@lid')) {
              if (altJid && altJid.includes('@s.whatsapp.net')) {
                resolvedNumber = altJid.replace(/@.+$/, '').split(':')[0];
              } else if (sock.signalRepository && sock.signalRepository.lidMapping && typeof sock.signalRepository.lidMapping.getPNForLID === 'function') {
                try {
                  const pn = await sock.signalRepository.lidMapping.getPNForLID(rawJid);
                  if (pn) resolvedNumber = String(pn).replace(/@.+$/, '').split(':')[0];
                } catch (_) {}
              }
            }

            const from = rawJid;
            const fromMe = Boolean(m.key.fromMe);
            const body =
              msgContent.conversation ||
              (msgContent.extendedTextMessage && msgContent.extendedTextMessage.text) ||
              (msgContent.imageMessage && msgContent.imageMessage.caption) ||
              (msgContent.videoMessage && msgContent.videoMessage.caption) ||
              (msgContent.documentMessage && msgContent.documentMessage.caption) ||
              (msgContent.buttonsResponseMessage && msgContent.buttonsResponseMessage.selectedDisplayText) ||
              (msgContent.listResponseMessage && msgContent.listResponseMessage.title) ||
              '';

            const hasMedia = Boolean(
              msgContent.imageMessage ||
              msgContent.videoMessage ||
              msgContent.documentMessage ||
              msgContent.audioMessage ||
              msgContent.stickerMessage
            );

            const wrappedMessage = {
              id: m.key,
              from,
              to: from,
              body,
              fromMe,
              hasMedia,
              timestamp: m.messageTimestamp || Math.floor(Date.now() / 1000),
              _data: {
                notifyName: m.pushName || ''
              },
              getContact: async () => {
                return {
                  id: { _serialized: from },
                  number: resolvedNumber,
                  pushname: m.pushName || '',
                  name: m.pushName || ''
                };
              },
              reply: async (text) => {
                return this.sendMessage(from, text, { quoted: m });
              }
            };

            this.emit('message', wrappedMessage);
          } catch (msgErr) {
            console.error('[BAILEYS] Erro ao embrulhar mensagem:', msgErr.message);
          }
        }
      });
    } catch (err) {
      this._reconnectAttempts += 1;
      const delayMs = Math.min(30000, 5000 * this._reconnectAttempts);
      setTimeout(() => {
        this._reconnecting = false;
        this.initialize();
      }, delayMs);
      return;
    }

    this._reconnecting = false;
  }

  async sendMessage(chatId, content, extra = {}) {
    if (!this.sock) {
      throw new Error('Socket WhatsApp ainda não inicializado.');
    }
    const jid = this._normalizeJid(chatId);
    if (typeof content === 'string') {
      return this.sock.sendMessage(jid, { text: content }, extra.quoted ? { quoted: extra.quoted } : {});
    }
    return this.sock.sendMessage(jid, content, extra);
  }

  async getContactById(chatId) {
    const jid = this._normalizeJid(chatId);
    const num = jid.replace(/@.+$/, '').split(':')[0];
    if (this.sock && typeof this.sock.onWhatsApp === 'function' && /^\d+$/.test(num)) {
      try {
        const res = await this.sock.onWhatsApp(num);
        if (Array.isArray(res) && res[0] && res[0].exists) {
          return {
            id: { _serialized: res[0].lid || res[0].jid || jid },
            number: num
          };
        }
      } catch (_) {}
    }
    return {
      id: { _serialized: jid },
      number: num
    };
  }

  _normalizeJid(id) {
    const str = String(id || '').trim();
    if (!str) return '';
    if (str.endsWith('@s.whatsapp.net') || str.endsWith('@lid') || str.endsWith('@g.us')) return str;
    if (str.endsWith('@c.us')) return str.replace('@c.us', '@s.whatsapp.net');
    const digits = str.replace(/\D/g, '');
    return digits ? `${digits}@s.whatsapp.net` : str;
  }
}

module.exports = { Client, LocalAuth };
