import {
  DEFAULT_TRIGGERS,
  loadSettings,
  saveSettings,
  loadTriggers,
  saveTriggers,
  saveHostVideoBlob,
  loadHostVideoBlob,
  clearHostVideoBlob,
  addBgmTrack,
  loadAllBgmTracks,
  deleteBgmTrack
} from './storage.js';
import { AudioEngine } from './audio-engine.js';
import { SnakeEngine } from './snake-engine.js';
import { BroadcastCompositor, THEMES } from './compositor.js';

const $ = (id) => document.getElementById(id);

const settings = loadSettings();
let triggers = loadTriggers();
let editingTriggerId = null;

const audio = new AudioEngine();
audio.setBgmVolume(settings.bgmVolume);
audio.setSfxVolume(settings.sfxVolume);
audio.autoDuck = settings.bgmAutoDuck;
audio.loopMode = settings.bgmLoopMode;

const engine = new SnakeEngine({
  onApple: () => audio.playSfx('apple'),
  onBomb: () => audio.playSfx('bomb'),
  onStatsChange: (w, l, outcome) => {
    settings.wins = w;
    settings.losses = l;
    saveSettings(settings);
    audio.playSfx(outcome === 'win' ? 'win' : 'lose');
  }
});
engine.wins = Number(settings.wins || 0);
engine.losses = Number(settings.losses || 0);
engine.baseSpeedMs = Number(settings.speedMs || 95);
engine.bombPenalty = Number(settings.bombPenalty || 3);

const canvas = $('broadcastCanvas');
const compositor = new BroadcastCompositor(canvas, engine);
compositor.themeKey = settings.theme;
compositor.hostLabel = settings.hostLabel;
compositor.hostFit = settings.hostFit;
compositor.hostMirror = settings.hostMirror;
compositor.hostZoom = settings.hostZoom;
compositor.setTriggers(triggers);

// Hidden looping <video> element feeding the Host Cam box on the canvas
const hostVideoEl = document.createElement('video');
hostVideoEl.loop = true;
hostVideoEl.playsInline = true;
hostVideoEl.crossOrigin = 'anonymous';
hostVideoEl.muted = settings.hostMuted !== false;
hostVideoEl.onerror = () => {
  if (hostVideoEl.getAttribute('src')) {
    $('hostVideoStatus').textContent = 'Gagal memuat video (URL tidak valid atau diblokir CORS). Gunakan upload file lokal.';
  }
};
compositor.hostVideo = hostVideoEl;
audio.attachHostVideo(hostVideoEl);
window.addEventListener('pointerdown', () => audio.ensureContext(), { once: true });

let hostBlobUrl = null;

function setHostVideoSource(src, labelText) {
  if (hostBlobUrl && hostBlobUrl !== src) {
    URL.revokeObjectURL(hostBlobUrl);
    hostBlobUrl = null;
  }
  if (!src) {
    hostVideoEl.pause();
    hostVideoEl.removeAttribute('src');
    hostVideoEl.load();
    $('hostVideoStatus').textContent = 'Belum ada video host terpasang.';
    return;
  }
  if (src.startsWith('blob:')) hostBlobUrl = src;
  hostVideoEl.src = src;
  hostVideoEl.muted = settings.hostMuted !== false;
  hostVideoEl.play().catch(() => {});
  $('hostVideoStatus').textContent = `Aktif: ${labelText}`;
}

// ======================================================
// CLEAN OBS MODE (?clean=1 or hotkey H)
// ======================================================
const urlParams = new URLSearchParams(window.location.search);
let isCleanMode = urlParams.get('clean') === '1';

function applyCleanMode() {
  document.body.classList.toggle('clean-mode', isCleanMode);
}
applyCleanMode();

$('btnCleanMode').addEventListener('click', () => {
  isCleanMode = !isCleanMode;
  applyCleanMode();
});

window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if (e.key === 'h' || e.key === 'H') {
    isCleanMode = !isCleanMode;
    applyCleanMode();
  }
});

// ======================================================
// TAB NAVIGATION
// ======================================================
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    const target = $(`tab-${btn.dataset.tab}`);
    if (target) target.classList.add('active');
  });
});

// ======================================================
// BRIDGE URL HELPER (Auto-local or custom WS for GitHub Pages)
// ======================================================
function getDefaultBridgeBase() {
  if (settings.bridgeUrl && settings.bridgeUrl.trim()) {
    return settings.bridgeUrl.trim().replace(/\/+$/, '');
  }
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}`;
  }
  return 'ws://localhost:3000';
}

// ======================================================
// TIKTOK LIVE CONNECTOR (WebSocket /ws)
// ======================================================
let controlWs = null;
let controlWsUrl = '';
let tiktokConnected = false;
let incomingEventCount = 0;

function appendTikTokLog(line) {
  const el = $('tiktokLog');
  if (!el || !line) return;
  const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
  el.textContent = `[${ts}] ${line}
${el.textContent}`.slice(0, 1200);
}

function bumpEventCount() {
  incomingEventCount += 1;
  const el = $('packetCountDisplay');
  if (el) el.textContent = String(incomingEventCount);
}

function setTikTokStatusUI(connected, message, connecting = false, canToggleCaptcha = null) {
  tiktokConnected = connected;
  compositor.tiktokConnected = connected;
  const badge = $('tiktokStatusBadge');
  badge.textContent = connected ? 'ONLINE' : connecting ? 'CONNECTING' : 'OFFLINE';
  badge.className = `pill ${connected ? 'pill-green' : connecting ? 'pill-amber' : 'pill-muted'}`;
  $('tiktokStatusText').textContent = message;
  $('btnConnectTikTok').disabled = connected || connecting;
  $('btnDisconnectTikTok').disabled = !connected && !connecting;
  const capBtn = $('btnToggleCaptchaWin');
  if (capBtn) {
    const allowed = canToggleCaptcha !== null ? Boolean(canToggleCaptcha) : (connected || connecting);
    capBtn.disabled = !allowed;
    if (!allowed) {
      capBtn.textContent = '🧩 Cek Captcha / Login TikTok (Preview Tetap OFF)';
    }
  }
}

function matchCustomTrigger(giftName, giftId) {
  const normName = String(giftName || '').trim().toLowerCase();
  const normId = String(giftId || '').trim();
  for (const trg of triggers) {
    const tokens = String(trg.match || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (tokens.some((tok) => tok === normName || (normId && tok === normId))) {
      return trg;
    }
  }
  return null;
}

function handleIncomingGift(evt) {
  const delta = Math.max(1, Number(evt.delta || 1));
  const matched = matchCustomTrigger(evt.giftName, evt.giftId);

  if (matched) {
    engine.applyGiftAction(matched, delta);
    compositor.flashTrigger(matched.id);
    audio.playSfx('gift');
    const detail = `${compositor.getActionShortText(matched)}${delta > 1 ? ` x${delta}` : ''}`;
    compositor.showComboBanner(evt.user, evt.giftName, matched.icon || '🎁', detail, matched.color || '#00f5d4');
    compositor.pushChat(evt.user, `kirim ${evt.giftName} x${delta} → ${detail}`, {
      color: matched.color || '#ffd166',
      isGift: true
    });
  } else {
    compositor.pushChat(evt.user, `kirim ${evt.giftName} x${delta}`, {
      color: '#ffd166',
      isGift: true
    });
  }
}

function ensureControlWs(onOpenCallback) {
  const url = `${getDefaultBridgeBase()}/ws`;
  const sameUrl = controlWsUrl === url;
  if (sameUrl && controlWs && controlWs.readyState === WebSocket.OPEN) {
    if (onOpenCallback) onOpenCallback();
    return;
  }
  if (sameUrl && controlWs && controlWs.readyState === WebSocket.CONNECTING) {
    if (onOpenCallback) {
      controlWs.addEventListener('open', onOpenCallback, { once: true });
    }
    return;
  }
  if (controlWs) {
    try { controlWs.close(); } catch (_) {}
    controlWs = null;
  }

  let ws;
  try {
    ws = new WebSocket(url);
    controlWs = ws;
    controlWsUrl = url;
  } catch (err) {
    setTikTokStatusUI(false, `URL Bridge tidak valid: ${err.message}`);
    return;
  }

  ws.onopen = () => {
    if (controlWs !== ws) return;
    $('bridgeIndicator').textContent = 'Bridge Terhubung';
    $('bridgeIndicator').className = 'pill pill-green';
    if (onOpenCallback) onOpenCallback();
  };

  ws.onmessage = (e) => {
    if (controlWs !== ws) return;
    try {
      const msg = JSON.parse(e.data);
      if (msg.type === 'tiktok_status') {
        setTikTokStatusUI(
          Boolean(msg.connected),
          msg.message || '',
          Boolean(msg.connecting),
          msg.canToggleCaptcha !== undefined ? Boolean(msg.canToggleCaptcha) : null
        );
      } else if (msg.type === 'captcha_window_state') {
        const capBtn = $('btnToggleCaptchaWin');
        if (capBtn) {
          capBtn.textContent = msg.visible
            ? '🙈 Sembunyikan Jendela Captcha (Kembali Hemat CPU)'
            : '🧩 Cek Captcha / Login TikTok (Preview Tetap OFF)';
        }
      } else if (msg.type === 'tiktok_log') {
        appendTikTokLog(msg.message);
      } else if (msg.type === 'tiktok_error') {
        $('tiktokStatusText').textContent = msg.message || 'Error Direct WebSocket';
        appendTikTokLog(`ERROR: ${msg.message || 'Error'}`);
      } else if (msg.type === 'tiktok_gift') {
        bumpEventCount();
        appendTikTokLog(`🎁 ${msg.user}: ${msg.giftName} x${msg.delta || 1}`);
        handleIncomingGift(msg);
      } else if (msg.type === 'tiktok_chat') {
        bumpEventCount();
        compositor.pushChat(msg.user, msg.comment, { color: '#38bdf8' });
      } else if (msg.type === 'tiktok_member') {
        bumpEventCount();
        compositor.pushChat(msg.user, 'bergabung ke LIVE', { color: '#a78bfa' });
      } else if (msg.type === 'tiktok_viewers') {
        bumpEventCount();
        compositor.viewerCount = Number(msg.viewerCount || 0);
        $('viewerCountDisplay').textContent = String(compositor.viewerCount);
      }
    } catch (_) {}
  };

  ws.onerror = () => {
    if (controlWs !== ws) return;
    $('bridgeIndicator').textContent = 'Bridge Offline';
    $('bridgeIndicator').className = 'pill pill-muted';
    setTikTokStatusUI(false, 'Bridge internal belum terhubung. Pastikan aplikasi berjalan normal.');
  };

  ws.onclose = () => {
    if (controlWs !== ws) return;
    $('bridgeIndicator').textContent = 'Bridge Offline';
    $('bridgeIndicator').className = 'pill pill-muted';
    if (tiktokConnected) {
      setTikTokStatusUI(false, 'Koneksi ke bridge internal terputus.');
    }
  };
}

$('btnConnectTikTok').addEventListener('click', () => {
  audio.ensureContext();
  const username = $('inputTikTokUser').value.trim();
  if (!username) {
    setTikTokStatusUI(false, 'Masukkan username TikTok terlebih dahulu.');
    return;
  }
  settings.tiktokUsername = username;
  settings.bridgeUrl = $('inputBridgeUrl').value.trim();
  saveSettings(settings);

  incomingEventCount = 0;
  $('packetCountDisplay').textContent = '0';
  appendTikTokLog(`Menghubungkan ke ${username}...`);
  setTikTokStatusUI(false, 'Membuka Direct WebSocket (Preview OFF)...', true, true);
  ensureControlWs(() => {
    controlWs.send(JSON.stringify({ type: 'connect_tiktok', username }));
  });
});

$('btnToggleCaptchaWin').addEventListener('click', () => {
  if (controlWs && controlWs.readyState === WebSocket.OPEN) {
    controlWs.send(JSON.stringify({ type: 'toggle_captcha_window' }));
  }
});

$('btnDisconnectTikTok').addEventListener('click', () => {
  if (controlWs && controlWs.readyState === WebSocket.OPEN) {
    controlWs.send(JSON.stringify({ type: 'disconnect_tiktok' }));
  }
  setTikTokStatusUI(false, 'Diputus.');
});

// ======================================================
// LIVE RTMP STREAMING (Canvas + Web Audio -> MediaRecorder -> FFmpeg WS)
// ======================================================
let rtmpWs = null;
let mediaRecorder = null;
let activeCaptureStream = null;
let rtmpStreaming = false;
let rtmpStartTs = 0;
let rtmpTimerInt = null;

function appendRtmpLog(line) {
  const el = $('rtmpLog');
  if (!line) return;
  const ts = new Date().toLocaleTimeString('id-ID', { hour12: false });
  el.textContent = `[${ts}] ${line}\n${el.textContent}`.slice(0, 1400);
}

function setRtmpUI(active, message, connecting = false) {
  rtmpStreaming = active;
  const badge = $('rtmpStatusBadge');
  badge.textContent = active ? 'LIVE ON AIR' : connecting ? 'CONNECTING' : 'STANDBY';
  badge.className = `pill ${active ? 'pill-red' : connecting ? 'pill-amber' : 'pill-muted'}`;
  $('rtmpStatusText').textContent = message;
  $('btnStartRtmp').disabled = active || connecting;
  $('btnStopRtmp').disabled = !active && !connecting;

  if (active) {
    rtmpStartTs = Date.now();
    if (rtmpTimerInt) clearInterval(rtmpTimerInt);
    rtmpTimerInt = setInterval(() => {
      const sec = Math.floor((Date.now() - rtmpStartTs) / 1000);
      const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
      const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      $('rtmpTimer').textContent = `${hh}:${mm}:${ss}`;
    }, 1000);
  } else {
    if (rtmpTimerInt) clearInterval(rtmpTimerInt);
    $('rtmpTimer').textContent = '00:00:00';
  }
}

function stopRtmpStream(reason = 'Siaran RTMP dihentikan.') {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch (_) {}
  }
  mediaRecorder = null;

  if (activeCaptureStream) {
    try {
      activeCaptureStream.getVideoTracks().forEach((t) => t.stop());
    } catch (_) {}
    activeCaptureStream = null;
  }

  const wsToClose = rtmpWs;
  rtmpWs = null;
  if (wsToClose) {
    if (wsToClose.readyState === WebSocket.OPEN) {
      try { wsToClose.send(JSON.stringify({ type: 'stop' })); } catch (_) {}
    }
    try { wsToClose.close(); } catch (_) {}
  }
  setRtmpUI(false, reason);
}

$('btnStartRtmp').addEventListener('click', () => {
  audio.ensureContext();
  const rtmpUrl = $('inputRtmpUrl').value.trim();
  const streamKey = $('inputStreamKey').value.trim();
  const bitrate = $('selectRtmpBitrate').value;
  const fps = Number($('selectRtmpFps').value) === 60 ? 60 : 30;

  if (!rtmpUrl || !streamKey) {
    setRtmpUI(false, 'Isi RTMP Server URL dan Stream Key terlebih dahulu.');
    return;
  }

  settings.rtmpUrl = rtmpUrl;
  settings.rtmpBitrate = bitrate;
  settings.rtmpFps = fps;
  settings.bridgeUrl = $('inputBridgeUrl').value.trim();
  saveSettings(settings);

  const wsUrl = `${getDefaultBridgeBase()}/rtmp`;
  setRtmpUI(false, 'Menghubungkan ke FFmpeg RTMP Bridge...', true);
  appendRtmpLog(`Menghubungkan ke ${wsUrl}`);

  let ws;
  try {
    ws = new WebSocket(wsUrl);
    rtmpWs = ws;
  } catch (err) {
    setRtmpUI(false, `Gagal membuka RTMP WebSocket: ${err.message}`);
    return;
  }

  ws.onopen = () => {
    if (rtmpWs !== ws) return;
    ws.send(JSON.stringify({ type: 'start', rtmpUrl, streamKey, bitrate, fps }));

    // Combine 9:16 canvas video stream + Web Audio BGM/SFX/Host mixed stream
    const videoStream = canvas.captureStream(fps);
    activeCaptureStream = videoStream;
    const audioTracks = audio.getStreamAudioTracks();
    const combinedStream = new MediaStream([
      ...videoStream.getVideoTracks(),
      ...audioTracks
    ]);

    const mimeCandidates = [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=h264,opus',
      'video/webm'
    ];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
    const bps = parseInt(bitrate, 10) * 1000;

    try {
      mediaRecorder = new MediaRecorder(combinedStream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: bps,
        audioBitsPerSecond: 128000
      });
    } catch (err) {
      appendRtmpLog(`MediaRecorder error: ${err.message}`);
      stopRtmpStream('Browser tidak mendukung MediaRecorder.');
      return;
    }

    mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0 && rtmpWs === ws && ws.readyState === WebSocket.OPEN) {
        ws.send(ev.data);
      }
    };

    mediaRecorder.start(250);
    appendRtmpLog(`Encoder aktif (${mimeType || 'default'} • ${fps}fps • ${bitrate})`);
  };

  ws.onmessage = (ev) => {
    if (rtmpWs !== ws) return;
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === 'rtmp_status') {
        setRtmpUI(Boolean(msg.streaming), msg.message || '');
        appendRtmpLog(msg.message);
        if (!msg.streaming) {
          stopRtmpStream(msg.message || 'RTMP berhenti.');
        }
      } else if (msg.type === 'rtmp_error') {
        appendRtmpLog(`ERROR: ${msg.message}`);
        stopRtmpStream(msg.message);
      } else if (msg.type === 'rtmp_log') {
        appendRtmpLog(msg.message);
      }
    } catch (_) {}
  };

  ws.onerror = () => {
    if (rtmpWs !== ws) return;
    appendRtmpLog('Bridge RTMP tidak terjangkau.');
    stopRtmpStream('Bridge RTMP offline.');
  };

  ws.onclose = () => {
    if (rtmpWs !== ws) return;
    if (rtmpStreaming) {
      stopRtmpStream('Koneksi RTMP ditutup.');
    }
  };
});

$('btnStopRtmp').addEventListener('click', () => {
  stopRtmpStream('Siaran RTMP dihentikan oleh host.');
});

$('btnToggleKeyVis').addEventListener('click', () => {
  const inp = $('inputStreamKey');
  inp.type = inp.type === 'password' ? 'text' : 'password';
});

// ======================================================
// CUSTOM VIDEO HOST
// ======================================================
$('inputHostVideoFile').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  setHostVideoSource(url, file.name);
  try {
    await saveHostVideoBlob(file);
  } catch (_) {}
  e.target.value = '';
});

$('btnApplyHostUrl').addEventListener('click', async () => {
  const url = $('inputHostVideoUrl').value.trim();
  settings.hostVideoUrl = url;
  saveSettings(settings);
  if (url) {
    await clearHostVideoBlob().catch(() => {});
    setHostVideoSource(url, 'Video URL');
  }
});

$('btnClearHostVideo').addEventListener('click', async () => {
  settings.hostVideoUrl = '';
  $('inputHostVideoUrl').value = '';
  saveSettings(settings);
  await clearHostVideoBlob().catch(() => {});
  setHostVideoSource('', '');
});

$('inputHostLabel').addEventListener('input', (e) => {
  settings.hostLabel = e.target.value;
  compositor.hostLabel = e.target.value;
  saveSettings(settings);
});

$('selectHostFit').addEventListener('change', (e) => {
  settings.hostFit = e.target.value;
  compositor.hostFit = e.target.value;
  saveSettings(settings);
});

$('checkHostMirror').addEventListener('change', (e) => {
  settings.hostMirror = e.target.checked;
  compositor.hostMirror = e.target.checked;
  saveSettings(settings);
});

$('checkHostMuted').addEventListener('change', (e) => {
  settings.hostMuted = e.target.checked;
  hostVideoEl.muted = e.target.checked;
  saveSettings(settings);
});

$('rangeHostZoom').addEventListener('input', (e) => {
  const z = Number(e.target.value);
  settings.hostZoom = z;
  compositor.hostZoom = z;
  $('valHostZoom').textContent = `${z.toFixed(2)}x`;
  saveSettings(settings);
});

// ======================================================
// BGM PLAYLIST & AUDIO MIXER
// ======================================================
function renderBgmPlaylist() {
  const list = $('bgmPlaylist');
  list.innerHTML = '';
  if (!audio.tracks.length) {
    list.innerHTML = '<div class="empty-hint">Belum ada lagu BGM. Upload MP3/WAV/OGG di atas.</div>';
    $('bgmNowPlaying').textContent = 'Tidak ada track';
    $('btnBgmPlay').textContent = '▶ Play';
    return;
  }
  const activeTrack = audio.tracks[audio.currentIndex];
  $('bgmNowPlaying').textContent = activeTrack ? activeTrack.name : audio.tracks[0].name;
  $('btnBgmPlay').textContent = audio.isPlaying ? '⏸ Pause' : '▶ Play';

  audio.tracks.forEach((tr, idx) => {
    const row = document.createElement('div');
    row.className = `list-row ${idx === audio.currentIndex ? 'active-track' : ''}`;
    row.innerHTML = `
      <button class="track-select" title="Putar track ini">${idx === audio.currentIndex && audio.isPlaying ? '🔊' : '🎵'} <span>${escapeHtml(tr.name)}</span></button>
      <button class="icon-del" title="Hapus track">✕</button>
    `;
    row.querySelector('.track-select').addEventListener('click', () => {
      audio.loadTrack(idx, true);
      renderBgmPlaylist();
    });
    row.querySelector('.icon-del').addEventListener('click', async () => {
      await deleteBgmTrack(tr.id).catch(() => {});
      audio.removeTrackItem(tr.id);
      renderBgmPlaylist();
    });
    list.appendChild(row);
  });
}

audio.onTrackChange = () => renderBgmPlaylist();

$('inputBgmFiles').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  for (const file of files) {
    try {
      const rec = await addBgmTrack(file);
      audio.addTrackItem(rec);
    } catch (_) {}
  }
  e.target.value = '';
  renderBgmPlaylist();
});

$('btnBgmPlay').addEventListener('click', () => {
  audio.togglePlay();
  renderBgmPlaylist();
});
$('btnBgmPrev').addEventListener('click', () => {
  audio.prevTrack(true);
  renderBgmPlaylist();
});
$('btnBgmNext').addEventListener('click', () => {
  audio.nextTrack(true);
  renderBgmPlaylist();
});

$('selectBgmLoop').addEventListener('change', (e) => {
  settings.bgmLoopMode = e.target.value;
  audio.loopMode = e.target.value;
  saveSettings(settings);
});

$('rangeBgmVol').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  settings.bgmVolume = v;
  audio.setBgmVolume(v);
  $('valBgmVol').textContent = `${Math.round(v * 100)}%`;
  saveSettings(settings);
});

$('rangeSfxVol').addEventListener('input', (e) => {
  audio.ensureContext();
  const v = Number(e.target.value);
  settings.sfxVolume = v;
  audio.setSfxVolume(v);
  $('valSfxVol').textContent = `${Math.round(v * 100)}%`;
  saveSettings(settings);
});

$('checkAutoDuck').addEventListener('change', (e) => {
  settings.bgmAutoDuck = e.target.checked;
  audio.autoDuck = e.target.checked;
  saveSettings(settings);
});

// ======================================================
// CUSTOM TRIGGER GIFT CRUD EDITOR
// ======================================================
function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderTriggerList() {
  const container = $('triggerList');
  container.innerHTML = '';
  compositor.setTriggers(triggers);

  triggers.forEach((trg) => {
    const row = document.createElement('div');
    row.className = 'trigger-item';
    const iconPreview = /^https?:\/\//i.test(trg.icon || '')
      ? `<img src="${escapeHtml(trg.icon)}" alt="" class="trg-img" />`
      : `<span class="trg-emoji">${escapeHtml(trg.icon || '🎁')}</span>`;
    row.innerHTML = `
      <div class="trg-left">
        ${iconPreview}
        <div>
          <div class="trg-title">${escapeHtml(trg.label)} <span class="trg-badge" style="color:${escapeHtml(trg.color)}">${escapeHtml(compositor.getActionShortText(trg))}</span></div>
          <div class="trg-sub">Match: ${escapeHtml(trg.match)}</div>
        </div>
      </div>
      <div class="trg-actions">
        <button class="btn-mini btn-edit">Edit</button>
        <button class="btn-mini btn-danger btn-del">✕</button>
      </div>
    `;
    row.querySelector('.btn-edit').addEventListener('click', () => loadTriggerIntoForm(trg));
    row.querySelector('.btn-del').addEventListener('click', () => {
      triggers = triggers.filter((t) => t.id !== trg.id);
      saveTriggers(triggers);
      renderTriggerList();
    });
    container.appendChild(row);
  });
}

function loadTriggerIntoForm(trg) {
  editingTriggerId = trg.id;
  $('trgMatch').value = trg.match || '';
  $('trgLabel').value = trg.label || '';
  $('trgIcon').value = trg.icon || '🎁';
  $('trgAction').value = trg.action || 'bombs';
  $('trgAmount').value = trg.amount || 5;
  $('trgColor').value = trg.color || '#00f5d4';
  $('trgShowOverlay').checked = trg.showOnOverlay !== false;
  $('btnSaveTrigger').textContent = 'Simpan Perubahan';
  $('btnCancelTriggerEdit').style.display = 'inline-flex';
}

function resetTriggerForm() {
  editingTriggerId = null;
  $('trgMatch').value = '';
  $('trgLabel').value = '';
  $('trgIcon').value = '🎁';
  $('trgAction').value = 'bombs';
  $('trgAmount').value = 5;
  $('trgColor').value = '#00f5d4';
  $('trgShowOverlay').checked = true;
  $('btnSaveTrigger').textContent = '+ Tambah Trigger';
  $('btnCancelTriggerEdit').style.display = 'none';
}

$('btnSaveTrigger').addEventListener('click', () => {
  const match = $('trgMatch').value.trim();
  const label = $('trgLabel').value.trim() || match.split(',')[0]?.trim() || 'Gift';
  if (!match) return;

  const entry = {
    id: editingTriggerId || `trg_${Date.now()}`,
    match,
    label,
    icon: $('trgIcon').value.trim() || '🎁',
    action: $('trgAction').value,
    amount: Math.max(1, Number($('trgAmount').value) || 1),
    color: $('trgColor').value || '#00f5d4',
    showOnOverlay: $('trgShowOverlay').checked
  };

  if (editingTriggerId) {
    triggers = triggers.map((t) => (t.id === editingTriggerId ? entry : t));
  } else {
    triggers.push(entry);
  }
  saveTriggers(triggers);
  renderTriggerList();
  resetTriggerForm();
});

$('btnCancelTriggerEdit').addEventListener('click', resetTriggerForm);

$('btnResetTriggers').addEventListener('click', () => {
  triggers = structuredClone(DEFAULT_TRIGGERS);
  saveTriggers(triggers);
  renderTriggerList();
  resetTriggerForm();
});

$('btnExportTriggers').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(triggers, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'cybersnake-gift-triggers.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

$('inputImportTriggers').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (Array.isArray(parsed) && parsed.length) {
      triggers = parsed;
      saveTriggers(triggers);
      renderTriggerList();
    }
  } catch (_) {}
  e.target.value = '';
});

// ======================================================
// ARENA & THEME SETTINGS
// ======================================================
const themeSelect = $('selectTheme');
Object.entries(THEMES).forEach(([k, v]) => {
  const opt = document.createElement('option');
  opt.value = k;
  opt.textContent = v.name;
  themeSelect.appendChild(opt);
});
themeSelect.value = settings.theme;
themeSelect.addEventListener('change', (e) => {
  settings.theme = e.target.value;
  compositor.themeKey = e.target.value;
  saveSettings(settings);
});

$('rangeSpeed').addEventListener('input', (e) => {
  const ms = Number(e.target.value);
  settings.speedMs = ms;
  engine.baseSpeedMs = ms;
  $('valSpeed').textContent = `${ms}ms`;
  saveSettings(settings);
});

$('rangeBombPenalty').addEventListener('input', (e) => {
  const pen = Number(e.target.value);
  settings.bombPenalty = pen;
  engine.bombPenalty = pen;
  $('valBombPenalty').textContent = `-${pen} segmen`;
  saveSettings(settings);
});

$('btnResetStats').addEventListener('click', () => {
  engine.wins = 0;
  engine.losses = 0;
  settings.wins = 0;
  settings.losses = 0;
  saveSettings(settings);
});

$('btnCopyObsUrl').addEventListener('click', async () => {
  const cleanUrl = `${location.origin}${location.pathname}?clean=1`;
  try {
    await navigator.clipboard.writeText(cleanUrl);
    $('btnCopyObsUrl').textContent = '✓ URL OBS Disalin!';
    setTimeout(() => { $('btnCopyObsUrl').textContent = '📋 Salin URL OBS (?clean=1)'; }, 1800);
  } catch (_) {}
});

// ======================================================
// HYDRATE INITIAL FORM VALUES & INDEXEDDB MEDIA
// ======================================================
function hydrateUI() {
  $('inputBridgeUrl').value = settings.bridgeUrl || '';
  $('inputTikTokUser').value = settings.tiktokUsername || '';
  $('inputRtmpUrl').value = settings.rtmpUrl || 'rtmp://push.tiktokv.com/live/';
  $('selectRtmpBitrate').value = settings.rtmpBitrate || '3500k';
  $('selectRtmpFps').value = String(settings.rtmpFps || 30);

  $('inputHostLabel').value = settings.hostLabel || 'LIVE';
  $('selectHostFit').value = settings.hostFit || 'cover';
  $('checkHostMirror').checked = Boolean(settings.hostMirror);
  $('checkHostMuted').checked = settings.hostMuted !== false;
  $('rangeHostZoom').value = settings.hostZoom || 1;
  $('valHostZoom').textContent = `${Number(settings.hostZoom || 1).toFixed(2)}x`;
  $('inputHostVideoUrl').value = settings.hostVideoUrl || '';

  $('selectBgmLoop').value = settings.bgmLoopMode || 'all';
  $('rangeBgmVol').value = settings.bgmVolume;
  $('valBgmVol').textContent = `${Math.round(settings.bgmVolume * 100)}%`;
  $('rangeSfxVol').value = settings.sfxVolume;
  $('valSfxVol').textContent = `${Math.round(settings.sfxVolume * 100)}%`;
  $('checkAutoDuck').checked = settings.bgmAutoDuck !== false;

  $('rangeSpeed').value = settings.speedMs;
  $('valSpeed').textContent = `${settings.speedMs}ms`;
  $('rangeBombPenalty').value = settings.bombPenalty;
  $('valBombPenalty').textContent = `-${settings.bombPenalty} segmen`;

  renderTriggerList();
}

async function hydrateStoredMedia() {
  try {
    const vidRec = await loadHostVideoBlob();
    if (vidRec && vidRec.blob) {
      setHostVideoSource(URL.createObjectURL(vidRec.blob), vidRec.name || 'Saved Video');
    } else if (settings.hostVideoUrl) {
      setHostVideoSource(settings.hostVideoUrl, 'Video URL');
    }
  } catch (_) {}

  try {
    const tracks = await loadAllBgmTracks();
    audio.setTracks(tracks);
    renderBgmPlaylist();
  } catch (_) {}
}

hydrateUI();
hydrateStoredMedia();

// Auto-connect to local WS bridge if running on localhost
if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
  ensureControlWs();
  setInterval(() => {
    if (!controlWs || controlWs.readyState === WebSocket.CLOSED) {
      ensureControlWs();
    }
  }, 4000);
}

// ======================================================
// MAIN 60FPS ANIMATION LOOP
// ======================================================
let lastTs = performance.now();
function loop(now) {
  const dt = Math.min(50, Math.max(1, now - lastTs));
  lastTs = now;

  engine.update(dt);
  compositor.render(now, dt);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
