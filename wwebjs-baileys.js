const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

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
  }

  async initialize() {
    const authDir = this.authStrategy.dataPath || path.join(process.cwd(), '.wwebjs_auth_default');
    fs.mkdirSync(authDir, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch (_) {}

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: state,
      printQRInTerminal: false,
      browser: ['PlayNet MZ', 'Chrome', '120.0.0']
    });

    this.sock = sock;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        this.emit('qr', qr);
      }

      if (connection === 'open') {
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
        this.emit('disconnected', loggedOut ? 'logged_out' : (lastDisconnect && lastDisconnect.error ? lastDisconnect.error.message : 'closed'));

        if (loggedOut) {
          this.emit('auth_failure', 'Sessão terminada no WhatsApp.');
          if (this.options.restartOnAuthFail) {
            setTimeout(() => this.initialize(), 3000);
          }
        } else {
          setTimeout(() => this.initialize(), 3000);
        }
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify' || !Array.isArray(messages)) return;

      for (const m of messages) {
        if (!m.message || !m.key || !m.key.remoteJid) continue;
        if (m.key.remoteJid === 'status@broadcast') continue;

        const from = m.key.remoteJid;
        const fromMe = Boolean(m.key.fromMe);
        const body =
          m.message.conversation ||
          (m.message.extendedTextMessage && m.message.extendedTextMessage.text) ||
          (m.message.imageMessage && m.message.imageMessage.caption) ||
          (m.message.videoMessage && m.message.videoMessage.caption) ||
          '';

        const hasMedia = Boolean(
          m.message.imageMessage ||
          m.message.videoMessage ||
          m.message.documentMessage ||
          m.message.audioMessage ||
          m.message.stickerMessage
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
            const rawNum = from.replace(/@.+$/, '').split(':')[0];
            return {
              id: { _serialized: from },
              number: rawNum,
              pushname: m.pushName || '',
              name: m.pushName || ''
            };
          },
          reply: async (text) => {
            return this.sendMessage(from, text, { quoted: m });
          }
        };

        this.emit('message', wrappedMessage);
      }
    });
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
    if (str.includes('@')) return str;
    const digits = str.replace(/\D/g, '');
    return `${digits}@s.whatsapp.net`;
  }
}

module.exports = { Client, LocalAuth };
