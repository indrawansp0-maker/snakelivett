const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');
const cors = require('cors');
const { WebSocketServer } = require('ws');
const { WebcastPushConnection } = require('tiktok-live-connector');

const PORT = process.env.PORT || 3000;
const app = express();
app.use(cors());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'CyberSnake 2D Live Studio Bridge',
    uptime: Math.floor(process.uptime()),
    tiktokConnected: Boolean(activeTikTok && activeTikTokUsername),
    tiktokUsername: activeTikTokUsername || null,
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

// ======================================================
// TIKTOK LIVE CONNECTOR MANAGER
// ======================================================
let activeTikTok = null;
let activeTikTokUsername = null;
const streakTracker = new Map();

function broadcastControl(payload) {
  const msg = JSON.stringify(payload);
  for (const client of wssControl.clients) {
    if (client.readyState === 1) {
      client.send(msg);
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of streakTracker.entries()) {
    if (now - v.ts > 60000) streakTracker.delete(k);
  }
}, 60000);

async function disconnectTikTok(reason = 'Terputus') {
  if (activeTikTok) {
    try { activeTikTok.disconnect(); } catch (_) {}
    activeTikTok = null;
  }
  activeTikTokUsername = null;
  streakTracker.clear();
  broadcastControl({ type: 'tiktok_status', connected: false, connecting: false, username: null, message: reason });
}

async function connectTikTok(rawUsername, sessionId) {
  const username = String(rawUsername || '').trim().replace(/^@/, '');
  if (!username) {
    broadcastControl({ type: 'tiktok_error', message: 'Username TikTok wajib diisi.' });
    return;
  }

  await disconnectTikTok('Menghubungkan ulang...');
  broadcastControl({
    type: 'tiktok_status',
    connected: false,
    connecting: true,
    username,
    message: `Menghubungkan ke @${username}...`
  });

  const options = {
    processInitialData: false,
    enableExtendedGiftInfo: true,
    enableWebsocketUpgrade: true,
    requestPollingIntervalMs: 2000
  };
  if (sessionId && String(sessionId).trim()) {
    options.sessionId = String(sessionId).trim();
  }

  const conn = new WebcastPushConnection(username, options);
  activeTikTok = conn;
  activeTikTokUsername = username;

  conn.on('gift', (data) => {
    const giftId = data.giftId;
    const giftName = data.giftName || `Gift #${giftId}`;
    const user = data.nickname || data.uniqueId || 'Viewer';
    const userId = data.userId || user;
    const repeatCount = Number(data.repeatCount || 1);
    const isStreakable = data.giftType === 1;

    let delta = repeatCount;
    if (isStreakable) {
      const streakKey = `${userId}_${giftId}_${data.groupId || 'g'}`;
      const prev = streakTracker.get(streakKey);
      const prevCount = prev ? prev.count : 0;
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
      uniqueId: data.uniqueId || '',
      giftPictureUrl: data.giftPictureUrl || '',
      diamondCount: Number(data.diamondCount || 0),
      repeatCount,
      delta,
      repeatEnd: Boolean(data.repeatEnd)
    });
  });

  conn.on('chat', (data) => {
    broadcastControl({
      type: 'tiktok_chat',
      user: data.nickname || data.uniqueId || 'Viewer',
      uniqueId: data.uniqueId || '',
      comment: data.comment || ''
    });
  });

  conn.on('member', (data) => {
    broadcastControl({
      type: 'tiktok_member',
      user: data.nickname || data.uniqueId || 'Viewer'
    });
  });

  conn.on('roomUser', (data) => {
    broadcastControl({
      type: 'tiktok_viewers',
      viewerCount: Number(data.viewerCount || 0)
    });
  });

  conn.on('like', (data) => {
    broadcastControl({
      type: 'tiktok_like',
      user: data.nickname || data.uniqueId || 'Viewer',
      likeCount: Number(data.likeCount || 1),
      totalLikeCount: Number(data.totalLikeCount || 0)
    });
  });

  conn.on('streamEnd', () => {
    disconnectTikTok('Siaran TikTok telah berakhir.');
  });

  conn.on('disconnected', () => {
    if (activeTikTok === conn) {
      activeTikTok = null;
      activeTikTokUsername = null;
      broadcastControl({ type: 'tiktok_status', connected: false, connecting: false, username: null, message: 'Koneksi TikTok terputus.' });
    }
  });

  conn.on('error', (err) => {
    broadcastControl({ type: 'tiktok_error', message: err?.message || 'Error TikTok Live Connector' });
  });

  try {
    const state = await conn.connect();
    broadcastControl({
      type: 'tiktok_status',
      connected: true,
      connecting: false,
      username,
      roomId: state.roomId,
      message: `Terhubung ke @${username} (Room ${state.roomId})`
    });
  } catch (err) {
    activeTikTok = null;
    activeTikTokUsername = null;
    broadcastControl({
      type: 'tiktok_status',
      connected: false,
      connecting: false,
      username: null,
      message: `Gagal terhubung ke @${username}: ${err?.message || err}`
    });
  }
}

wssControl.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'tiktok_status',
    connected: Boolean(activeTikTok && activeTikTokUsername),
    connecting: false,
    username: activeTikTokUsername,
    message: activeTikTok ? `Terhubung ke @${activeTikTokUsername}` : 'Bridge siap'
  }));

  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'connect_tiktok') {
        await connectTikTok(msg.username, msg.sessionId);
      } else if (msg.type === 'disconnect_tiktok') {
        await disconnectTikTok('Diputus oleh host.');
      }
    } catch (_) {}
  });
});

// ======================================================
// FFMPEG LIVE RTMP BRIDGE
// ======================================================
let activeFfmpeg = null;
let activeRtmpWs = null;

function stopFfmpeg(reason = 'Dihentikan') {
  if (activeFfmpeg) {
    try {
      if (activeFfmpeg.stdin && !activeFfmpeg.stdin.destroyed) {
        activeFfmpeg.stdin.end();
      }
      activeFfmpeg.kill('SIGINT');
    } catch (_) {}
    activeFfmpeg = null;
  }
  if (activeRtmpWs && activeRtmpWs.readyState === 1) {
    activeRtmpWs.send(JSON.stringify({ type: 'rtmp_status', streaming: false, message: reason }));
  }
  activeRtmpWs = null;
}

wssRtmp.on('connection', (ws) => {
  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      if (activeFfmpeg && activeFfmpeg.stdin && activeFfmpeg.stdin.writable) {
        if (!activeFfmpeg.stdin.writableNeedDrain) {
          activeFfmpeg.stdin.write(data);
        }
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
          '-fflags', '+nobuffer',
          '-i', 'pipe:0',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-tune', 'zerolatency',
          '-b:v', bitrate,
          '-maxrate', bitrate,
          '-bufsize', bufVal,
          '-pix_fmt', 'yuv420p',
          '-r', String(fps),
          '-g', String(fps * 2),
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '44100',
          '-ac', '2',
          '-f', 'flv',
          fullUrl
        ];

        const proc = spawn('ffmpeg', ffmpegArgs, { stdio: ['pipe', 'ignore', 'pipe'] });
        activeFfmpeg = proc;
        activeRtmpWs = ws;

        ws.send(JSON.stringify({ type: 'rtmp_status', streaming: true, message: `Live RTMP aktif (${fps} FPS • ${bitrate})` }));

        proc.on('error', (err) => {
          const text = err.code === 'ENOENT'
            ? 'FFmpeg tidak ditemukan di PATH sistem. Install FFmpeg terlebih dahulu.'
            : `FFmpeg error: ${err.message}`;
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'rtmp_error', message: text }));
          }
          stopFfmpeg('FFmpeg gagal dijalankan.');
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
        stopFfmpeg('Siaran RTMP dihentikan.');
      }
    } catch (_) {}
  });

  ws.on('close', () => {
    if (activeRtmpWs === ws) {
      stopFfmpeg('Koneksi RTMP terputus.');
    }
  });
});

process.on('SIGINT', () => {
  stopFfmpeg('Server ditutup');
  disconnectTikTok('Server ditutup');
  process.exit(0);
});

server.listen(PORT, () => {
  console.log(`\n==================================================`);
  console.log(`  CyberSnake 2D Live Studio`);
  console.log(`  Studio UI   : http://localhost:${PORT}`);
  console.log(`  OBS Clean   : http://localhost:${PORT}/?clean=1`);
  console.log(`  TikTok WS   : ws://localhost:${PORT}/ws`);
  console.log(`  RTMP Pipe   : ws://localhost:${PORT}/rtmp`);
  console.log(`==================================================\n`);
});
