// Ultra-Lightweight Stealth CDP Direct WebSocket Sniffer for Electron
// - Uses Chrome DevTools Protocol (webContents.debugger) -> ZERO JS monkey-patching, ZERO Electron leaks
// - Desktop 1280x800 headless viewport so TikTok always mounts Desktop Live Room + Chat/Gift WebSocket
// - Preview 100% OFF: webRequest blocks FLV/HLS/MP4/M4S/pull-CDN streams + audio muted + <video> hidden
// - Captures WebSocket PushFrame (main frame + workers) AND /webcast/im/fetch HTTP fallback

const { EventEmitter } = require('events');
const { BrowserWindow, session } = require('electron');
const { decodePushFrame, decodeWebcastResponse } = require('./tiktok-protobuf');

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

// Injected via CDP Page.addScriptToEvaluateOnNewDocument inside pure sandboxed page (no Node/Electron APIs exposed)
const STEALTH_DOC_SCRIPT = `
(() => {
  try {
    Object.defineProperty(navigator, 'webdriver', { configurable: true, get: () => false });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    Object.defineProperty(document, 'webkitHidden', { configurable: true, get: () => false });
    Object.defineProperty(document, 'webkitVisibilityState', { configurable: true, get: () => 'visible' });
  } catch (_) {}

  // Hide video elements cleanly via CSS without breaking player JS APIs
  const injectStyle = () => {
    if (document.getElementById('__cs_no_video')) return;
    const style = document.createElement('style');
    style.id = '__cs_no_video';
    style.textContent = 'video, audio, [data-e2e="live-video-player"] { display: none !important; visibility: hidden !important; opacity: 0 !important; }';
    (document.head || document.documentElement).appendChild(style);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectStyle, { once: true });
  } else {
    injectStyle();
  }
})();
`;

class DirectTikTokSniffer extends EventEmitter {
  constructor() {
    super();
    this.win = null;
    this.username = null;
    this.connected = false;
    this.captchaMode = false;
    this.roomId = null;
    this.packetCount = 0;
    this.giftCatalog = new Map();
    this.seenMsgIds = new Set();
    this.seenOrder = [];
    this._wsUrls = new Map();
    this._httpRequests = new Map();
    this._sessionConfigured = false;
    this._forceClosing = false;
    this._watchTimer = null;
    this._connectStartedAt = 0;
    this._stallWarned = false;
  }

  _log(message) {
    this.emit('log', message);
  }

  _isDuplicateMsg(msgId) {
    if (!msgId || msgId === '0') return false;
    if (this.seenMsgIds.has(msgId)) return true;
    this.seenMsgIds.add(msgId);
    this.seenOrder.push(msgId);
    if (this.seenOrder.length > 3000) {
      const old = this.seenOrder.shift();
      this.seenMsgIds.delete(old);
    }
    return false;
  }

  _markConnected(reasonText) {
    if (!this.connected) {
      this.connected = true;
      this._stallWarned = true;
      this.emit('status', {
        connected: true,
        connecting: false,
        username: this.username,
        roomId: this.roomId,
        message: reasonText || `Direct WebSocket aktif @${this.username} (Preview OFF)`
      });
    }
  }

  _processDecodedEvents(events, sourceLabel) {
    if (!events || !events.length) return;

    this.packetCount += events.length;
    this._markConnected(`Terhubung ke @${this.username} via ${sourceLabel} (Preview OFF • Hemat CPU)`);

    for (const ev of events) {
      if (ev.msgId && this._isDuplicateMsg(ev.msgId)) continue;

      if (ev.type === 'gift') {
        const d = ev.data;
        const cat = this.giftCatalog.get(Number(d.giftId)) || null;
        const giftName = (d.giftDetails && d.giftDetails.name) || (cat && cat.name) || `Gift #${d.giftId}`;
        const rawType = d.giftDetails?.type ?? cat?.type;
        const giftType = rawType !== undefined && rawType !== null ? Number(rawType) : 1;
        const diamondCount = Number(d.giftDetails?.diamondCount ?? cat?.diamondCount ?? 0);
        const giftPictureUrl = (d.giftDetails && d.giftDetails.iconUrl) || (cat && cat.iconUrl) || '';

        this.emit('gift', {
          giftId: d.giftId,
          giftName,
          giftType,
          diamondCount,
          giftPictureUrl,
          repeatCount: d.repeatCount || 1,
          repeatEnd: Boolean(d.repeatEnd),
          groupId: d.groupId || '',
          userId: d.user?.userId || '',
          nickname: d.user?.nickname || d.user?.uniqueId || 'Viewer',
          uniqueId: d.user?.uniqueId || ''
        });
      } else if (ev.type === 'chat') {
        this.emit('chat', {
          nickname: ev.data.user?.nickname || ev.data.user?.uniqueId || 'Viewer',
          uniqueId: ev.data.user?.uniqueId || '',
          comment: ev.data.comment || ''
        });
      } else if (ev.type === 'member') {
        this.emit('member', {
          nickname: ev.data.user?.nickname || ev.data.user?.uniqueId || 'Viewer',
          uniqueId: ev.data.user?.uniqueId || ''
        });
        if (ev.data.memberCount > 0) {
          this.emit('roomUser', { viewerCount: Number(ev.data.memberCount) });
        }
      } else if (ev.type === 'roomUser') {
        this.emit('roomUser', {
          viewerCount: Number(ev.data.viewerCount || 0)
        });
      } else if (ev.type === 'like') {
        this.emit('like', {
          nickname: ev.data.user?.nickname || ev.data.user?.uniqueId || 'Viewer',
          likeCount: Number(ev.data.likeCount || 1),
          totalLikeCount: Number(ev.data.totalLikeCount || 0)
        });
      } else if (ev.type === 'control' && ev.data.action === 3) {
        this._log('Sinyal kontrol TikTok: Siaran LIVE berakhir.');
        this.emit('streamEnd');
      }
    }
  }

  _configureLightweightSession() {
    if (this._sessionConfigured) return;
    this._sessionConfigured = true;

    const snifferSession = session.fromPartition('persist:tiktok_sniffer');
    snifferSession.setUserAgent(DESKTOP_UA);

    // Strip Electron identifiers from Sec-CH-UA headers so TikTok sees genuine Chrome Desktop
    snifferSession.webRequest.onBeforeSendHeaders({ urls: ['*://*/*'] }, (details, callback) => {
      const headers = { ...(details.requestHeaders || {}) };
      for (const k of Object.keys(headers)) {
        const lk = k.toLowerCase();
        if (lk === 'user-agent' || lk === 'sec-ch-ua' || lk === 'sec-ch-ua-mobile' || lk === 'sec-ch-ua-platform') {
          delete headers[k];
        }
      }
      headers['User-Agent'] = DESKTOP_UA;
      headers['Sec-CH-UA'] = '"Chromium";v="128", "Not;A=Brand";v="24", "Google Chrome";v="128"';
      headers['Sec-CH-UA-Mobile'] = '?0';
      headers['Sec-CH-UA-Platform'] = '"Windows"';
      callback({ requestHeaders: headers });
    });

    // Block heavy video/audio stream payloads & telemetry while allowing all JS/API/WS/Captcha assets
    snifferSession.webRequest.onBeforeRequest({ urls: ['*://*/*'] }, (details, callback) => {
      const url = (details.url || '').toLowerCase();
      const rType = details.resourceType;

      // Never block WebSocket or main HTML document
      if (rType === 'websocket' || rType === 'mainFrame') {
        return callback({ cancel: false });
      }

      // Block heavy video/audio streams (FLV, HLS, DASH, MP4, M4S, WebM, ALL pull-* video CDNs)
      if (
        rType === 'media' ||
        /\.(flv|m3u8|mpd|mp4|m4s|m4a|webm|mp3|aac|ogg|wav)(\?|$)/i.test(url) ||
        (rType !== 'script' && /\.ts(\?|$)/i.test(url)) ||
        /pull-[a-z0-9.-]*tiktokcdn|pull-flv|pull-hls|\/live\/stream|\/stage\/stream|\/game\/stream/i.test(url)
      ) {
        return callback({ cancel: true });
      }

      // Block heavy analytics / telemetry endpoints
      if (/mon\.tiktokv\.com|mcs[a-z0-9.-]*\.tiktok|log\.tiktokv\.com|doubleclick|googlesyndication/i.test(url)) {
        return callback({ cancel: true });
      }

      // When hidden, block heavy non-captcha avatar/cover images & fonts to save RAM/bandwidth
      if (rType === 'font' || rType === 'image') {
        const isCaptchaOrAuth = /captcha|verify|secsdk|puzzle|challenge|qrcode|passport|login/i.test(url);
        const isWindowVisible = Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible());
        if (isCaptchaOrAuth || this.captchaMode || isWindowVisible) {
          return callback({ cancel: false });
        }
        return callback({ cancel: true });
      }

      callback({ cancel: false });
    });
  }

  async _attachCdp(win) {
    const dbg = win.webContents.debugger;
    const sendCmd = (method, params = {}, sid) =>
      sid ? dbg.sendCommand(method, params, sid) : dbg.sendCommand(method, params);

    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3');
      }
    } catch (err) {
      this._log(`CDP attach error: ${err.message}`);
      return;
    }

    dbg.on('message', (_event, method, params, sessionId) => {
      if (!this.win || this.win !== win || win.isDestroyed()) return;

      // Also attach to any Web Workers TikTok spawns
      if (method === 'Target.attachedToTarget' && params?.sessionId) {
        sendCmd('Network.enable', {}, params.sessionId).catch(() => {});
        return;
      }

      // 1. WebSocket created
      if (method === 'Network.webSocketCreated') {
        const url = String(params.url || '');
        this._wsUrls.set(params.requestId, url);
        if (!/^wss?:\/\/(127\.0\.0\.1|localhost)/i.test(url)) {
          this._log(`WebSocket terbuka: ${url.slice(0, 72)}...`);
          this._markConnected(`Direct WebSocket terhubung ke @${this.username} (Preview OFF • Hemat CPU)`);
        }
        return;
      }

      // 2. WebSocket binary frame received (CDP delivers binary frames as base64 when opcode === 2)
      if (method === 'Network.webSocketFrameReceived') {
        const resp = params.response;
        if (!resp || !resp.payloadData) return;
        if (resp.opcode === 2) {
          try {
            const buf = Buffer.from(resp.payloadData, 'base64');
            const events = decodePushFrame(buf);
            if (events.length > 0) {
              this._processDecodedEvents(events, 'Direct WS');
            }
          } catch (_) {}
        }
        return;
      }

      // 3. WebSocket closed
      if (method === 'Network.webSocketClosed') {
        const url = this._wsUrls.get(params.requestId) || '';
        this._wsUrls.delete(params.requestId);
        if (url && this.connected && this._wsUrls.size === 0) {
          this._log('WebSocket ditutup server, menunggu reconnect otomatis / IM polling...');
        }
        return;
      }

      // 4. Track HTTP responses for /webcast/im/fetch, /webcast/gift/list, /webcast/room/*
      if (method === 'Network.responseReceived') {
        const url = String(params.response?.url || '');
        const status = Number(params.response?.status || 0);
        if (status >= 200 && status < 300) {
          if (/\/webcast\/im\/fetch/i.test(url)) {
            this._httpRequests.set(params.requestId, { kind: 'im_fetch', sessionId });
          } else if (/\/webcast\/gift\/list/i.test(url)) {
            this._httpRequests.set(params.requestId, { kind: 'gift_list', sessionId });
          } else if (/\/webcast\/room\/(enter|info)/i.test(url)) {
            this._httpRequests.set(params.requestId, { kind: 'room_info', sessionId });
          } else if (/\/captcha\/get|secsdk.*captcha/i.test(url)) {
            this._log('TikTok memicu Captcha — membuka jendela verifikasi...');
            this._showForCaptcha();
          }
        }
        return;
      }

      // 5. Read tracked HTTP response bodies via CDP
      if (method === 'Network.loadingFinished') {
        const meta = this._httpRequests.get(params.requestId);
        if (!meta) return;
        this._httpRequests.delete(params.requestId);

        sendCmd('Network.getResponseBody', { requestId: params.requestId }, meta.sessionId)
          .then((res) => {
            if (!res || !res.body) return;
            if (meta.kind === 'im_fetch') {
              const buf = res.base64Encoded
                ? Buffer.from(res.body, 'base64')
                : Buffer.from(res.body, 'binary');
              const events = decodeWebcastResponse(buf);
              if (events.length > 0) {
                this._processDecodedEvents(events, 'Direct IM');
              }
            } else if (meta.kind === 'gift_list') {
              const text = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
              const json = JSON.parse(text);
              const gifts = json?.data?.gifts || json?.gifts || [];
              if (Array.isArray(gifts) && gifts.length > 0) {
                for (const g of gifts) {
                  const id = Number(g.id || 0);
                  if (id > 0) {
                    this.giftCatalog.set(id, {
                      id,
                      name: String(g.name || ''),
                      diamondCount: Number(g.diamond_count ?? g.diamondCount ?? 0),
                      type: g.type !== undefined ? Number(g.type) : null,
                      iconUrl: (g.image && g.image.url_list && g.image.url_list[0]) || ''
                    });
                  }
                }
                this._log(`Katalog gift dimuat (${this.giftCatalog.size} gift).`);
              }
            } else if (meta.kind === 'room_info') {
              const text = res.base64Encoded ? Buffer.from(res.body, 'base64').toString('utf8') : res.body;
              const json = JSON.parse(text);
              const d = json?.data || {};
              const rid = d.room_id || d.id_str || d.id || '';
              if (rid) {
                this.roomId = String(rid);
                this._log(`Room ditemukan: ID ${this.roomId} (status=${d.status ?? '?'})`);
              }
              if (Number(d.status) === 4) {
                const uname = this.username;
                this._log(`Room @${uname} berstatus selesai (offline).`);
                this.disconnect(true);
                this.emit('status', {
                  connected: false,
                  connecting: false,
                  username: null,
                  message: `Akun @${uname} sedang tidak LIVE atau siaran telah berakhir.`
                });
              }
            }
          })
          .catch(() => {});
      }
    });

    await sendCmd('Network.enable', { maxPostDataSize: 65536 }).catch(() => {});
    await sendCmd('Page.enable').catch(() => {});
    await sendCmd('Page.addScriptToEvaluateOnNewDocument', { source: STEALTH_DOC_SCRIPT }).catch(() => {});
    await sendCmd('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true
    }).catch(() => {});
  }

  _showForCaptcha() {
    this.captchaMode = true;
    if (this.win && !this.win.isDestroyed()) {
      this.win.show();
      this.win.focus();
      this.emit('captchaWindow', true);
    }
    this.emit('status', {
      connected: this.connected,
      connecting: !this.connected,
      username: this.username,
      message: 'TikTok meminta verifikasi Captcha — selesaikan puzzle di jendela yang muncul.'
    });
  }

  _startWatcher(win) {
    if (this._watchTimer) clearInterval(this._watchTimer);
    this._watchTimer = setInterval(async () => {
      if (!this.win || this.win !== win || win.isDestroyed()) {
        clearInterval(this._watchTimer);
        this._watchTimer = null;
        return;
      }

      try {
        const state = await win.webContents.executeJavaScript(`
          (() => {
            const media = document.querySelectorAll('video, audio');
            for (const el of media) {
              try { if (!el.paused) el.pause(); el.muted = true; } catch (_) {}
            }
            const isVis = (el) => {
              if (!el) return false;
              const cs = getComputedStyle(el);
              if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
              const r = el.getBoundingClientRect();
              return r.width > 20 && r.height > 20;
            };
            const capEls = document.querySelectorAll('#captcha-verify-image, .secsdk-captcha-wrapper, .captcha_verify_container, [id*="captcha"], iframe[src*="captcha"]');
            let hasCaptcha = false;
            for (const el of capEls) { if (isVis(el)) { hasCaptcha = true; break; } }
            const txt = (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 900);
            const hasOfflineText = /LIVE has ended|Siaran langsung telah berakhir|currently offline|sedang tidak LIVE/i.test(txt);
            const hasLoginWall = /Log in to TikTok|Masuk ke TikTok/i.test(txt) && !document.querySelector('[data-e2e="chat-message"]');
            return { hasCaptcha, hasOfflineText, hasLoginWall, url: location.href };
          })()
        `, true);

        if (!state) return;

        if (state.hasCaptcha && !this.captchaMode) {
          this._log('Captcha terdeteksi di halaman — menampilkan jendela verifikasi.');
          this._showForCaptcha();
        } else if (!state.hasCaptcha && this.captchaMode && this.connected) {
          this.captchaMode = false;
          if (!win.isDestroyed()) {
            win.hide();
            this.emit('captchaWindow', false);
          }
          this._log('Captcha selesai — jendela kembali disembunyikan.');
        }

        if (!this.connected && state.hasOfflineText) {
          const uname = this.username;
          this._log(`Halaman menampilkan @${uname} sedang offline.`);
          this.disconnect(true);
          this.emit('status', {
            connected: false,
            connecting: false,
            username: null,
            message: `Akun @${uname} sedang tidak LIVE atau siaran telah berakhir.`
          });
          return;
        }

        if (!this.connected && !this._stallWarned && Date.now() - this._connectStartedAt > 14000) {
          this._stallWarned = true;
          const hint = state.hasLoginWall
            ? 'TikTok menampilkan halaman Login/Verifikasi. Klik tombol "Buka Jendela TikTok" di atas untuk login/verifikasi sekali (cookie tersimpan).'
            : 'Belum menerima paket WebSocket setelah 14 detik. Klik "Buka Jendela TikTok" untuk cek apakah ada Captcha/Login atau pastikan akun sedang LIVE.';
          this._log(hint);
          this.emit('status', {
            connected: false,
            connecting: true,
            username: this.username,
            message: hint
          });
        }
      } catch (_) {}
    }, 2500);
  }

  async connect(rawUsername) {
    const username = String(rawUsername || '').trim().replace(/^@/, '');
    if (!username) return;

    this.disconnect(true);
    this._configureLightweightSession();

    this.username = username;
    this.connected = false;
    this.captchaMode = false;
    this.roomId = null;
    this.packetCount = 0;
    this.seenMsgIds.clear();
    this.seenOrder = [];
    this._wsUrls.clear();
    this._httpRequests.clear();
    this._connectStartedAt = Date.now();
    this._stallWarned = false;

    this._log(`Membuka Direct CDP ke @${username} (Viewport Desktop • Preview Video OFF)...`);
    this.emit('status', {
      connected: false,
      connecting: true,
      username,
      message: `Membuka Direct WebSocket ke @${username} (Preview OFF)...`
    });

    // Desktop 1280x800 hidden window so TikTok mounts full Desktop Live Chat & Gift panel!
    const win = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      title: `TikTok Direct Bridge (@${username}) — Preview Video OFF`,
      backgroundColor: '#070812',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:tiktok_sniffer',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        images: true
      }
    });
    this.win = win;

    win.webContents.setUserAgent(DESKTOP_UA);
    win.webContents.setAudioMuted(true);

    win.on('close', (e) => {
      if (this.win === win && !this._forceClosing) {
        e.preventDefault();
        this.captchaMode = false;
        win.hide();
        this.emit('captchaWindow', false);
      }
    });

    win.webContents.on('did-fail-load', (_e, code, desc, validatedURL) => {
      if (code === -3) return;
      const lowerUrl = String(validatedURL || '').toLowerCase();
      if (lowerUrl.includes(`/@${username.toLowerCase()}`)) {
        this._log(`Gagal memuat halaman (${code}: ${desc}).`);
        this.disconnect(true);
        this.emit('status', {
          connected: false,
          connecting: false,
          username: null,
          message: `Gagal memuat halaman @${username} (${desc}). Periksa koneksi internet.`
        });
      }
    });

    // Attach Chrome DevTools Protocol BEFORE loading URL so we catch the very first request & WS!
    await this._attachCdp(win);
    if (this.win !== win || win.isDestroyed()) return;

    this._startWatcher(win);

    const liveUrl = `https://www.tiktok.com/@${encodeURIComponent(username)}/live`;
    win.loadURL(liveUrl, { userAgent: DESKTOP_UA }).catch((err) => {
      if (this.win !== win) return;
      this._log(`loadURL error: ${err.message}`);
      this.disconnect(true);
      this.emit('status', {
        connected: false,
        connecting: false,
        username: null,
        message: `Gagal membuka @${username}: ${err.message}`
      });
    });
  }

  toggleWindowVisibility() {
    if (!this.win || this.win.isDestroyed()) return false;
    if (this.win.isVisible()) {
      this.captchaMode = false;
      this.win.hide();
      this._log('Jendela TikTok disembunyikan (kembali mode ringan).');
      return false;
    } else {
      this.captchaMode = true;
      this.win.show();
      this.win.focus();
      this._log('Jendela TikTok ditampilkan untuk cek Captcha/Login (video tetap diblokir).');
      if (!this.connected) {
        try { this.win.webContents.reload(); } catch (_) {}
      }
      return true;
    }
  }

  disconnect(silent = false) {
    if (this._watchTimer) {
      clearInterval(this._watchTimer);
      this._watchTimer = null;
    }
    this._forceClosing = true;
    if (this.win && !this.win.isDestroyed()) {
      try {
        if (this.win.webContents.debugger.isAttached()) {
          this.win.webContents.debugger.detach();
        }
      } catch (_) {}
      try { this.win.destroy(); } catch (_) {}
    }
    this.win = null;
    this._forceClosing = false;
    this._wsUrls.clear();
    this._httpRequests.clear();
    const wasActive = Boolean(this.username);
    this.username = null;
    this.connected = false;
    this.captchaMode = false;
    this.roomId = null;

    if (!silent && wasActive) {
      this.emit('status', {
        connected: false,
        connecting: false,
        username: null,
        message: 'Direct WebSocket diputus.'
      });
    }
  }
}

module.exports = { DirectTikTokSniffer };
