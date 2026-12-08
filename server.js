const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const express = require('express');
const cors = require('cors');
const { WebSocket, WebSocketServer } = require('ws');

function resolveFfmpegPath() {
  try {
    let bin = require('ffmpeg-static');
    if (bin) {
      if (bin.includes('app.asar')) {
        const unpacked = bin.replace('app.asar', 'app.asar.unpacked');
        if (fs.existsSync(unpacked)) return unpacked;
      }
      if (fs.existsSync(bin)) return bin;
    }
  } catch (_) {}
  return 'ffmpeg';
}

const FFMPEG_BIN = resolveFfmpegPath();

function startBridgeServer(preferredPort = Number(process.env.PORT) || 3000, hooks = {}) {
  return new Promise((resolve, reject) => {
    const app = express();
    app.use(cors());
    app.use(express.static(path.join(__dirname, 'public')));

    const sniffer = hooks.sniffer || null;
    let activeExternalWs = null;
    let activeTarget = null;
    let isConnected = false;
    const streakTracker = new Map();
    let activeFfmpeg = null;
    let activeRtmpWs = null;

    app.get('/api/health', (_req, res) => {
      res.json({
        ok: true,
        service: 'CyberSnake 2D Live Studio (Direct WS Mode)',
        ffmpegPath: FFMPEG_BIN,
        ffmpegBundled: FFMPEG_BIN !== 'ffmpeg',
        uptime: Math.floor(process.uptime()),
        tiktokConnected: isConnected,
        tiktokUsername: activeTarget,
        rtmpActive: Boolean(activeFfmpeg)
      });
    });

    const server = http.createServer(app);
    const wssControl = new WebSocketServer({ noServer: true });
    const wssRtmp = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      const urlPath = (request.url || '').split('?')[0];
      if (urlPath === '/ws') {
        wssControl.handleUpgrade(request, socket, head, (ws) => {
          wssControl.emit('connection', ws, request);
        });
      } else if (urlPath === '/rtmp') {
        wssRtmp.handleUpgrade(request, socket, head, (ws) => {
          wssRtmp.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    });

    function broadcastControl(payload) {
      const msg = JSON.stringify(payload);
      for (const client of wssControl.clients) {
        if (client.readyState === 1) {
          client.send(msg);
        }
      }
    }

    const cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [k, v] of streakTracker.entries()) {
        if (now - v.ts > 60000) streakTracker.delete(k);
      }
    }, 60000);
    cleanupTimer.unref();

    function emitNormalizedGift(data) {
      const giftId = Number(data.giftId || data.giftDetails?.id || 0);
      const giftName = data.giftName || data.giftDetails?.giftName || data.extendedGiftInfo?.name || `Gift #${giftId}`;
      const user = data.nickname || data.user?.nickname || data.uniqueId || data.user?.uniqueId || 'Viewer';
      const uniqueId = data.uniqueId || data.user?.uniqueId || '';
      const userId = data.userId || data.user?.userId || user;
      const repeatCount = Math.max(1, Number(data.repeatCount || 1));
      const rawType = data.giftType ?? data.giftDetails?.giftType;
      const giftType = rawType !== undefined && rawType !== null ? Number(rawType) : 1;
      const isStreakable = giftType === 1 || repeatCount > 1 || Boolean(data.repeatEnd) || Boolean(data.groupId);

      let delta = repeatCount;
      if (isStreakable) {
        const streakKey = `${userId}_${giftId}_${data.groupId || 'g'}`;
        const prev = streakTracker.get(streakKey);
        // Reset previous count if a brand-new combo starts with a smaller repeatCount
        const prevCount = prev && repeatCount >= prev.count ? prev.count : 0;
        delta = Math.max(0, repeatCount - prevCount);
        if (data.repeatEnd) {
          streakTracker.delete(streakKey);
        } else {
          streakTracker.set(streakKey, { count: repeatCount, ts: Date.now() });
        }
        if (delta <= 0) return;
      }

      broadcastControl({
        type: 'tiktok_gift',
        giftId,
        giftName,
        user,
        uniqueId,
        giftPictureUrl: data.giftPictureUrl || '',
        diamondCount: Number(data.diamondCount ?? data.giftDetails?.diamondCount ?? 0),
        repeatCount,
        delta,
        repeatEnd: Boolean(data.repeatEnd)
      });
    }

    if (sniffer) {
      sniffer.on('status', (st) => {
        isConnected = Boolean(st.connected);
        activeTarget = st.username || null;
        broadcastControl({
          type: 'tiktok_status',
          connected: isConnected,
          connecting: Boolean(st.connecting),
          username: activeTarget,
          roomId: st.roomId || null,
          canToggleCaptcha: Boolean(sniffer.win && !sniffer.win.isDestroyed()),
          message: st.message || ''
        });
      });

      sniffer.on('captchaWindow', (visible) => {
        broadcastControl({ type: 'captcha_window_state', visible: Boolean(visible) });
      });

      sniffer.on('log', (message) => {
        broadcastControl({ type: 'tiktok_log', message: String(message || '') });
      });

      sniffer.on('gift', (d) => emitNormalizedGift(d));

      sniffer.on('chat', (d) => {
        broadcastControl({
          type: 'tiktok_chat',
          user: d.nickname || d.uniqueId || 'Viewer',
          uniqueId: d.uniqueId || '',
          comment: d.comment || ''
        });
      });

      sniffer.on('member', (d) => {
        broadcastControl({
          type: 'tiktok_member',
          user: d.nickname || d.uniqueId || 'Viewer'
        });
      });

      sniffer.on('roomUser', (d) => {
        broadcastControl({
          type: 'tiktok_viewers',
          viewerCount: Number(d.viewerCount || 0)
        });
      });

      sniffer.on('like', (d) => {
        broadcastControl({
          type: 'tiktok_like',
          user: d.nickname || 'Viewer',
          likeCount: Number(d.likeCount || 1),
          totalLikeCount: Number(d.totalLikeCount || 0)
        });
      });

      sniffer.on('streamEnd', () => {
        disconnectAll('Siaran TikTok telah berakhir.');
      });
    }

    function disconnectAll(reason = 'Terputus') {
      if (sniffer) {
        sniffer.disconnect(true);
      }
      if (activeExternalWs) {
        try { activeExternalWs.close(); } catch (_) {}
        activeExternalWs = null;
      }
      isConnected = false;
      activeTarget = null;
      streakTracker.clear();
      broadcastControl({
        type: 'tiktok_status',
        connected: false,
        connecting: false,
        username: null,
        message: reason
      });
    }

    function connectExternalWs(wsUrl) {
      broadcastControl({
        type: 'tiktok_status',
        connected: false,
        connecting: true,
        username: wsUrl,
        message: `Menghubungkan ke ${wsUrl}...`
      });

      const extWs = new WebSocket(wsUrl);
      activeExternalWs = extWs;
      activeTarget = wsUrl;

      extWs.on('open', () => {
        if (activeExternalWs !== extWs) return;
        isConnected = true;
        broadcastControl({
          type: 'tiktok_status',
          connected: true,
          connecting: false,
          username: wsUrl,
          message: `Terhubung ke WebSocket (${wsUrl})`
        });
      });

      extWs.on('message', (raw) => {
        if (activeExternalWs !== extWs) return;
        try {
          const parsed = JSON.parse(raw.toString());
          const ev = parsed.event || parsed.type;
          const d = parsed.data || parsed;
          if (ev === 'gift') {
            emitNormalizedGift(d);
          } else if (ev === 'chat') {
            broadcastControl({
              type: 'tiktok_chat',
              user: d.nickname || d.user?.nickname || d.uniqueId || 'Viewer',
              uniqueId: d.uniqueId || '',
              comment: d.comment || ''
            });
          } else if (ev === 'member') {
            broadcastControl({
              type: 'tiktok_member',
              user: d.nickname || d.user?.nickname || d.uniqueId || 'Viewer'
            });
          } else if (ev === 'roomUser') {
            broadcastControl({
              type: 'tiktok_viewers',
              viewerCount: Number(d.viewerCount || 0)
            });
          }
        } catch (_) {}
      });

      extWs.on('error', (err) => {
        if (activeExternalWs !== extWs) return;
        isConnected = false;
        activeExternalWs = null;
        activeTarget = null;
        broadcastControl({
          type: 'tiktok_status',
          connected: false,
          connecting: false,
          username: null,
          message: `Gagal terhubung ke ${wsUrl}: ${err.message}`
        });
      });

      extWs.on('close', () => {
        if (activeExternalWs === extWs) {
          activeExternalWs = null;
          isConnected = false;
          activeTarget = null;
          broadcastControl({
            type: 'tiktok_status',
            connected: false,
            connecting: false,
            username: null,
            message: 'Koneksi WebSocket eksternal terputus.'
          });
        }
      });
    }

    wssControl.on('connection', (ws) => {
      ws.send(JSON.stringify({
        type: 'tiktok_status',
        connected: isConnected,
        connecting: false,
        username: activeTarget,
        message: isConnected
          ? `Terhubung ke ${activeTarget} (Preview OFF)`
          : 'Siap — Direct WebSocket (Preview OFF • Hemat CPU)'
      }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'connect_tiktok') {
            const input = String(msg.username || '').trim();
            if (!input) {
              broadcastControl({ type: 'tiktok_error', message: 'Username TikTok wajib diisi.' });
              return;
            }
            disconnectAll('Menghubungkan ulang...');

            if (input.toLowerCase() === 'tikfinity' || /^wss?:\/\//i.test(input)) {
              const target = input.toLowerCase() === 'tikfinity' ? 'ws://localhost:21213/' : input;
              connectExternalWs(target);
              return;
            }

            if (sniffer) {
              sniffer.connect(input);
            } else {
              broadcastControl({
                type: 'tiktok_error',
                message: 'Direct WebSocket Sniffer hanya tersedia saat dijalankan dari aplikasi .exe (Electron).'
              });
            }
          } else if (msg.type === 'disconnect_tiktok') {
            disconnectAll('Diputus oleh host.');
          } else if (msg.type === 'toggle_captcha_window') {
            if (sniffer) {
              const visible = sniffer.toggleWindowVisibility();
              ws.send(JSON.stringify({
                type: 'captcha_window_state',
                visible
              }));
            }
          }
        } catch (_) {}
      });
    });

    // ======================================================
    // FFMPEG LIVE RTMP BRIDGE (Crash-Safe & Zombie-Free)
    // ======================================================
    function stopFfmpeg(reason = 'Dihentikan') {
      const proc = activeFfmpeg;
      activeFfmpeg = null;
      if (proc) {
        try {
          if (proc.stdin && !proc.stdin.destroyed) {
            proc.stdin.end();
          }
        } catch (_) {}
        try {
          proc.kill('SIGTERM');
        } catch (_) {}
        // Ensure ffmpeg.exe exits reliably on Windows
        const killTimer = setTimeout(() => {
          try {
            if (proc.exitCode === null && !proc.killed) {
              proc.kill('SIGKILL');
            }
          } catch (_) {}
        }, 1500);
        killTimer.unref();
      }
      if (activeRtmpWs && activeRtmpWs.readyState === 1) {
        activeRtmpWs.send(JSON.stringify({ type: 'rtmp_status', streaming: false, message: reason }));
      }
      activeRtmpWs = null;
    }

    wssRtmp.on('connection', (ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          if (activeFfmpeg && activeRtmpWs === ws && activeFfmpeg.stdin && activeFfmpeg.stdin.writable && !activeFfmpeg.stdin.destroyed) {
            try {
              const queuedBytes = activeFfmpeg.stdin.writableLength || 0;
              if (queuedBytes > 24 * 1024 * 1024) {
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({
                    type: 'rtmp_error',
                    message: 'Upload internet terlalu lambat untuk bitrate ini (buffer penuh >24MB). Turunkan bitrate ke 2500 kbps lalu mulai ulang.'
                  }));
                }
                stopFfmpeg('Dihentikan otomatis: upload internet tidak kuat menahan bitrate.');
                return;
              }
              activeFfmpeg.stdin.write(data);
            } catch (_) {}
          }
          return;
        }

        try {
          const msg = JSON.parse(data.toString());
          if (msg.type === 'start') {
            stopFfmpeg('Memulai sesi RTMP...');
            const baseUrl = String(msg.rtmpUrl || '').trim().replace(/\/+$/, '');
            const key = String(msg.streamKey || '').trim().replace(/^\/+/, '');
            if (!baseUrl || !key) {
              ws.send(JSON.stringify({ type: 'rtmp_error', message: 'RTMP Server URL dan Stream Key wajib diisi.' }));
              return;
            }
            const fullUrl = `${baseUrl}/${key}`;
            const fps = Number(msg.fps) === 60 ? 60 : 30;
            const bitrate = /^\d+k$/i.test(String(msg.bitrate || '')) ? String(msg.bitrate) : '3500k';
            const bufVal = `${parseInt(bitrate, 10) * 2}k`;

            const ffmpegArgs = [
              '-hide_banner',
              '-loglevel', 'warning',
              '-fflags', '+genpts+nobuffer',
              '-thread_queue_size', '512',
              '-analyzeduration', '2000000',
              '-probesize', '2000000',
              '-i', 'pipe:0',
              '-c:v', 'libx264',
              '-preset', 'ultrafast',
              '-tune', 'zerolatency',
              '-b:v', bitrate,
              '-maxrate', bitrate,
              '-bufsize', bufVal,
              '-pix_fmt', 'yuv420p',
              '-r', String(fps),
              '-fps_mode', 'cfr',
              '-g', String(fps * 2),
              '-keyint_min', String(fps * 2),
              '-sc_threshold', '0',
              '-c:a', 'aac',
              '-b:a', '128k',
              '-ar', '44100',
              '-ac', '2',
              '-flvflags', 'no_duration_filesize',
              '-f', 'flv',
              fullUrl
            ];

            const proc = spawn(FFMPEG_BIN, ffmpegArgs, {
              stdio: ['pipe', 'ignore', 'pipe'],
              windowsHide: true
            });
            activeFfmpeg = proc;
            activeRtmpWs = ws;

            // Critical: prevent unhandled EPIPE crash when FFmpeg closes stdin early
            if (proc.stdin) {
              proc.stdin.on('error', () => {});
            }

            ws.send(JSON.stringify({ type: 'rtmp_status', streaming: true, message: `Live RTMP aktif (${fps} FPS • ${bitrate})` }));

            proc.on('error', (err) => {
              const text = err.code === 'ENOENT'
                ? 'FFmpeg tidak ditemukan. Pastikan FFmpeg tersedia.'
                : `FFmpeg error: ${err.message}`;
              if (ws.readyState === 1) {
                ws.send(JSON.stringify({ type: 'rtmp_error', message: text }));
              }
              if (activeFfmpeg === proc) {
                stopFfmpeg('FFmpeg gagal dijalankan.');
              }
            });

            proc.stderr.on('data', (chunk) => {
              const safeLog = chunk.toString().split(key).join('***').trim();
              if (safeLog && ws.readyState === 1) {
                ws.send(JSON.stringify({ type: 'rtmp_log', message: safeLog }));
              }
            });

            proc.on('close', (code) => {
              if (activeFfmpeg === proc) {
                activeFfmpeg = null;
                if (ws.readyState === 1) {
                  ws.send(JSON.stringify({
                    type: 'rtmp_status',
                    streaming: false,
                    message: code === 0 ? 'RTMP selesai.' : `RTMP berhenti (kode ${code}).`
                  }));
                }
              }
            });
          } else if (msg.type === 'stop') {
            if (activeRtmpWs === ws) {
              stopFfmpeg('Siaran RTMP dihentikan.');
            }
          }
        } catch (_) {}
      });

      ws.on('close', () => {
        if (activeRtmpWs === ws) {
          stopFfmpeg('Koneksi RTMP terputus.');
        }
      });
    });

    function shutdown() {
      clearInterval(cleanupTimer);
      stopFfmpeg('Aplikasi ditutup');
      disconnectAll('Aplikasi ditutup');
      try { wssControl.close(); } catch (_) {}
      try { wssRtmp.close(); } catch (_) {}
      try { server.close(); } catch (_) {}
    }

    const listenOn = (portToTry) => {
      server.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && portToTry !== 0) {
          listenOn(0);
        } else {
          reject(err);
        }
      });
      server.listen(portToTry, '127.0.0.1', () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : portToTry;
        resolve({ server, port: actualPort, shutdown });
      });
    };

    listenOn(preferredPort);
  });
}

module.exports = { startBridgeServer };

if (require.main === module) {
  startBridgeServer(Number(process.env.PORT) || 3000)
    .then(({ port, shutdown }) => {
      console.log(`CyberSnake 2D Live Studio berjalan di http://127.0.0.1:${port}`);
      process.on('SIGINT', () => {
        shutdown();
        process.exit(0);
      });
    })
    .catch((err) => {
      console.error('Gagal memulai server:', err);
      process.exit(1);
    });
}
