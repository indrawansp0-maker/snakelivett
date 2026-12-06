// Persistent Storage (localStorage + IndexedDB for Host Video & BGM files)
const DB_NAME = 'CyberSnakeStudioDB';
const DB_VERSION = 1;

export const DEFAULT_TRIGGERS = [
  {
    id: 'trg_tiktok',
    match: 'TikTok, 5269',
    label: 'TikTok',
    icon: '🎵',
    action: 'bombs',
    amount: 5,
    color: '#ff3d71',
    showOnOverlay: true
  },
  {
    id: 'trg_rose',
    match: 'Rose, Mawar, 5655',
    label: 'Rose',
    icon: '🌹',
    action: 'apples',
    amount: 5,
    color: '#ff4d6d',
    showOnOverlay: true
  },
  {
    id: 'trg_mystery',
    match: 'Ice Cream Cone, Finger Heart, GG, 5827, 5487',
    label: 'Mystery',
    icon: '🍦',
    action: 'mystery',
    amount: 1,
    color: '#ffb703',
    showOnOverlay: true
  },
  {
    id: 'trg_doughnut',
    match: 'Doughnut, Donut, 5879',
    label: 'Doughnut',
    icon: '🍩',
    action: 'bombs',
    amount: 150,
    color: '#ff2e63',
    showOnOverlay: true
  },
  {
    id: 'trg_bouquet',
    match: 'Perfume, Hand Heart, Bouquet, Rosa, 5658',
    label: 'Bouquet',
    icon: '💐',
    action: 'apples',
    amount: 150,
    color: '#c77dff',
    showOnOverlay: true
  },
  {
    id: 'trg_galaxy',
    match: 'Galaxy, Corgi, Swan, 5660',
    label: 'Galaxy',
    icon: '🌌',
    action: 'apples',
    amount: 500,
    color: '#00f5d4',
    showOnOverlay: true
  }
];

export const DEFAULT_SETTINGS = {
  theme: 'violet',
  speedMs: 95,
  bombPenalty: 3,
  hostLabel: 'LIVE',
  hostFit: 'cover',
  hostMirror: false,
  hostZoom: 1,
  hostMuted: true,
  hostVideoUrl: '',
  bgmVolume: 0.45,
  sfxVolume: 0.55,
  bgmAutoDuck: true,
  bgmLoopMode: 'all',
  bridgeUrl: '',
  tiktokUsername: '',
  rtmpUrl: 'rtmp://push.tiktokv.com/live/',
  rtmpBitrate: '3500k',
  rtmpFps: 30,
  wins: 0,
  losses: 0
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem('cybersnake_settings_v1');
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem('cybersnake_settings_v1', JSON.stringify(settings));
  } catch (_) {}
}

export function loadTriggers() {
  try {
    const raw = localStorage.getItem('cybersnake_triggers_v1');
    if (!raw) return structuredClone(DEFAULT_TRIGGERS);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length ? parsed : structuredClone(DEFAULT_TRIGGERS);
  } catch {
    return structuredClone(DEFAULT_TRIGGERS);
  }
}

export function saveTriggers(triggers) {
  try {
    localStorage.setItem('cybersnake_triggers_v1', JSON.stringify(triggers));
  } catch (_) {}
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('media')) {
        db.createObjectStore('media', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('bgm')) {
        db.createObjectStore('bgm', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveHostVideoBlob(file) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('media', 'readwrite');
    tx.objectStore('media').put({ id: 'host_video', name: file.name, type: file.type, blob: file });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadHostVideoBlob() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('media', 'readonly');
    const req = tx.objectStore('media').get('host_video');
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function clearHostVideoBlob() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('media', 'readwrite');
    tx.objectStore('media').delete('host_video');
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}

export async function addBgmTrack(file) {
  const db = await openDB();
  const id = `bgm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bgm', 'readwrite');
    tx.objectStore('bgm').put({ id, name: file.name, type: file.type, blob: file });
    tx.oncomplete = () => resolve({ id, name: file.name, type: file.type, blob: file });
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAllBgmTracks() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bgm', 'readonly');
    const req = tx.objectStore('bgm').getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteBgmTrack(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('bgm', 'readwrite');
    tx.objectStore('bgm').delete(id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
