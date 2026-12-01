
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestWaWebVersion,
  Browsers
} = require('@whiskeysockets/baileys');

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const pino = require('pino');

const VERSAO_CONFIRMADA = [2, 3000, 1056670190];
const TEMPO_ESPERA_429 = 5 * 60 * 1000;

class LocalAuth {
  constructor(options = {}) {
    this.clientId = options.clientId || 'default';
    this.dataPath =
      options.dataPath ||
      path.join(process.cwd(), `.wwebjs_auth_${this.clientId}`);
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
    this._reconnectTimer = null;
    this._destroyed = false;
  }

  _getAuthDir() {
    return (
      (this.authStrategy && this.authStrategy.dataPath) ||
      path.join(process.cwd(), '.wwebjs_auth_default')
    );
  }

  async _getWaVersion() {
    try {
      const live = await fetchLatestWaWebVersion({
        signal: AbortSignal.timeout(20000)
      });

      if (
        live &&
        live.isLatest === true &&
        Array.isArray(live.version) &&
        live.version.length === 3 &&
        live.version.every(n => Number.isInteger(n) && n > 0)
      ) {
        console.log(
          '[BAILEYS] Versão atual do WhatsApp:',
          live.version.join('.')
        );

        return live.version;
      }

      const detalhe = live && live.error
        ? (live.error.message || String(live.error))
        : 'A versão atual não foi confirmada';

      if (/429|too many requests/i.test(detalhe)) {
        console.warn(
          '[BAILEYS] Limite de consultas. Usando versão confirmada:',
          VERSAO_CONFIRMADA.join('.')
        );

        return VERSAO_CONFIRMADA;
      }

      throw new Error(detalhe);

    } catch (err) {
      if (/429|too many requests/i.test(err.message || '')) {
        console.warn(
          '[BAILEYS] Consulta bloqueada (429). Usando versão confirmada:',
          VERSAO_CONFIRMADA.join('.')
        );

        return VERSAO_CONFIRMADA;
      }

      console.error(
        '[BAILEYS] Erro ao consultar versão WhatsApp:',
        err.message
      );

      throw err;
    }
  }

  async destroy() {
    this._destroyed = true;
    this._reconnecting = false;

    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }

    this.info.wid = null;

    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners();
      } catch (_) {}

      try {
        if (typeof this.sock.ws?.close === 'function') {
          this.sock.ws.close();
        }
      } catch (_) {}

      try {
        if (typeof this.sock.end === 'function') {
          this.sock.end(new Error('Client destroyed'));
        }
      } catch (_) {}

      this.sock = null;
    }
  }

  async initialize() {
    this._destroyed = false;

    if (this._reconnecting) return;

    this._reconnecting = true;

    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }

    try {
      const authDir = this._getAuthDir();

      fs.mkdirSync(authDir, { recursive: true });

      const { state, saveCreds } =
        await useMultiFileAuthState(authDir);

      const version = await this._getWaVersion();

      console.log(
        '[BAILEYS] A iniciar socket WA versão:',
        version.join('.')
      );

      const logger = pino({ level: 'silent' });

      const sock = makeWASocket({
        version,
        auth: state,
        logger,
        printQRInTerminal: false,
        browser: Browsers.ubuntu('Chrome'),
        connectTimeoutMs: 60000,
        defaultQueryTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        markOnlineOnConnect: false,
        syncFullHistory: false
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        if (this._destroyed) return;

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          this._reconnectAttempts = 0;

          console.log(
            '[BAILEYS] Novo QR Code gerado com sucesso.'
          );

          this.emit('qr', qr);
        }

        if (connection === 'open') {
          this._reconnectAttempts = 0;

          if (sock.user && sock.user.id) {
            const cleanId = sock.user.id.split(':')[0];

            this.info.wid = {
              _serialized: `${cleanId}@c.us`,
              user: cleanId
            };
          }

          console.log(
            '[BAILEYS] WhatsApp conectado:',
            this.info.wid
          );

          this.emit('ready');
        }

        if (connection === 'close') {
          const errObj = lastDisconnect && lastDisconnect.error;

          const statusCode =
            errObj &&
            errObj.output &&
            errObj.output.statusCode
              ? errObj.output.statusCode
              : (errObj && errObj.data &&
                  errObj.data.statusCode) || null;

          const errMsg =
            errObj && errObj.message
              ? errObj.message
              : 'closed';

          console.error(
            `[BAILEYS] Conexão fechada | status=${statusCode} | motivo=${errMsg}`
          );

          const loggedOut =
            statusCode === DisconnectReason.loggedOut ||
            statusCode === 401;

          this.emit(
            'disconnected',
            loggedOut
              ? 'logged_out'
              : `${errMsg}${statusCode ? ` (${statusCode})` : ''}`
          );

          if (loggedOut) {
            try {
              fs.rmSync(authDir, {
                recursive: true,
                force: true
              });
            } catch (_) {}

            this._reconnectAttempts = 0;

            this.emit(
              'auth_failure',
              'Sessão terminada no WhatsApp.'
            );
          } else {
            this._reconnectAttempts += 1;
          }

          if (!this._destroyed) {
            const delayMs = Math.min(
              30000,
              5000 * Math.max(1, this._reconnectAttempts)
            );

            this._reconnecting = false;

            this._reconnectTimer = setTimeout(
              () => this.initialize(),
              delayMs
            );
          }
        }
      });

      sock.ev.on(
        'messages.upsert',
        async ({ messages, type }) => {
          if (!Array.isArray(messages)) return;

          if (type && type !== 'notify' && type !== 'append') {
            return;
          }

          for (const m of messages) {
            try {
              if (!m || !m.message || !m.key) continue;

              let msgContent = m.message;

              if (
                msgContent.ephemeralMessage &&
                msgContent.ephemeralMessage.message
              ) {
                msgContent =
                  msgContent.ephemeralMessage.message;
              }

              if (
                msgContent.viewOnceMessage &&
                msgContent.viewOnceMessage.message
              ) {
                msgContent =
                  msgContent.viewOnceMessage.message;
              }

              if (
                msgContent.viewOnceMessageV2 &&
                msgContent.viewOnceMessageV2.message
              ) {
                msgContent =
                  msgContent.viewOnceMessageV2.message;
              }

              const rawJid =
                m.key.remoteJid ||
                m.key.remoteJidAlt ||
                '';

              if (
                !rawJid ||
                rawJid === 'status@broadcast' ||
                rawJid.endsWith('@newsletter')
              ) {
                continue;
              }

              const altJid =
                m.key.remoteJidAlt ||
                m.key.participantAlt ||
                '';

              let resolvedNumber =
                rawJid.replace(/@.+$/, '').split(':')[0];

              if (rawJid.endsWith('@lid')) {
                if (
                  altJid &&
                  altJid.includes('@s.whatsapp.net')
                ) {
                  resolvedNumber =
                    altJid.replace(/@.+$/, '').split(':')[0];

                } else if (
                  sock.signalRepository &&
                  sock.signalRepository.lidMapping &&
                  typeof sock.signalRepository.lidMapping
                    .getPNForLID === 'function'
                ) {
                  try {
                    const pn =
                      await sock.signalRepository
                        .lidMapping.getPNForLID(rawJid);

                    if (pn) {
                      resolvedNumber = String(pn)
                        .replace(/@.+$/, '')
                        .split(':')[0];
                    }
                  } catch (_) {}
                }
              }

              const from = rawJid;
              const fromMe = Boolean(m.key.fromMe);

              const body =
                msgContent.conversation ||
                (msgContent.extendedTextMessage &&
                  msgContent.extendedTextMessage.text) ||
                (msgContent.imageMessage &&
                  msgContent.imageMessage.caption) ||
                (msgContent.videoMessage &&
                  msgContent.videoMessage.caption) ||
                (msgContent.documentMessage &&
                  msgContent.documentMessage.caption) ||
                (msgContent.buttonsResponseMessage &&
                  msgContent.buttonsResponseMessage.selectedDisplayText) ||
                (msgContent.listResponseMessage &&
                  msgContent.listResponseMessage.title) ||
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
                timestamp:
                  m.messageTimestamp ||
                  Math.floor(Date.now() / 1000),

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
                  return this.sendMessage(
                    from,
                    text,
                    { quoted: m }
                  );
                }
              };

              this.emit('message', wrappedMessage);

            } catch (msgErr) {
              console.error(
                '[BAILEYS] Erro ao embrulhar mensagem:',
                msgErr.message
              );
            }
          }
        }
      );

    } catch (err) {
      console.error(
        '[BAILEYS] Erro fatal no initialize:',
        err.message
      );

      this._reconnectAttempts += 1;

      const limiteAtingido =
        err.statusCode === 429 ||
        /429|too many requests/i.test(err.message || '');

      const delayMs = limiteAtingido
        ? TEMPO_ESPERA_429
        : Math.min(
            30000,
            5000 * this._reconnectAttempts
          );

      this._reconnecting = false;

      console.log(
        `[BAILEYS] Nova tentativa em ${Math.round(delayMs / 1000)} segundos`
      );

      if (!this._destroyed) {
        this._reconnectTimer = setTimeout(
          () => this.initialize(),
          delayMs
        );
      }

      return;
    }

    this._reconnecting = false;
  }

  async sendMessage(chatId, content, extra = {}) {
    if (!this.sock) {
      throw new Error(
        'Socket WhatsApp ainda não inicializado.'
      );
    }

    const jid = this._normalizeJid(chatId);

    if (typeof content === 'string') {
      return this.sock.sendMessage(
        jid,
        { text: content },
        extra.quoted ? { quoted: extra.quoted } : {}
      );
    }

    return this.sock.sendMessage(jid, content, extra);
  }

  async getContactById(chatId) {
    const jid = this._normalizeJid(chatId);

    const num = jid
      .replace(/@.+$/, '')
      .split(':')[0];

    if (
      this.sock &&
      typeof this.sock.onWhatsApp === 'function' &&
      /^\d+$/.test(num)
    ) {
      try {
        const res = await this.sock.onWhatsApp(num);

        if (
          Array.isArray(res) &&
          res[0] &&
          res[0].exists
        ) {
          return {
            id: {
              _serialized:
                res[0].lid || res[0].jid || jid
            },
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

    if (
      str.endsWith('@s.whatsapp.net') ||
      str.endsWith('@lid') ||
      str.endsWith('@g.us')
    ) {
      return str;
    }

    if (str.endsWith('@c.us')) {
      return str.replace(
        '@c.us',
        '@s.whatsapp.net'
      );
    }

    const digits = str.replace(/\D/g, '');

    return digits
      ? `${digits}@s.whatsapp.net`
      : str;
  }
}

module.exports = {
  Client,
  LocalAuth
};
