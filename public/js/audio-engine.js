// Web Audio API Mixer: BGM Playlist + Procedural SFX + RTMP Audio Destination
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.dest = null;
    this.bgmGain = null;
    this.sfxGain = null;
    this.bgmElement = new Audio();
    this.bgmElement.crossOrigin = 'anonymous';
    this.bgmElement.preload = 'auto';
    this.bgmSourceNode = null;
    this.hostVideoEl = null;
    this.hostSourceNode = null;

    this.tracks = [];
    this.currentIndex = -1;
    this.isPlaying = false;
    this.bgmVolume = 0.45;
    this.sfxVolume = 0.55;
    this.autoDuck = true;
    this.loopMode = 'all'; // 'all' | 'one'
    this.duckTimer = null;
    this.onTrackChange = null;

    this.bgmElement.addEventListener('ended', () => {
      if (!this.tracks.length) return;
      if (this.loopMode === 'one') {
        this.bgmElement.currentTime = 0;
        this.bgmElement.play().catch(() => {});
      } else {
        this.nextTrack(true);
      }
    });
  }

  attachHostVideo(videoEl) {
    this.hostVideoEl = videoEl;
    if (this.ctx && !this.hostSourceNode && videoEl) {
      try {
        this.hostSourceNode = this.ctx.createMediaElementSource(videoEl);
        this.hostSourceNode.connect(this.ctx.destination);
        this.hostSourceNode.connect(this.dest);
      } catch (_) {}
    }
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.dest = this.ctx.createMediaStreamDestination();

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmVolume;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVolume;

      // Route to both speakers & RTMP stream destination
      this.bgmGain.connect(this.ctx.destination);
      this.bgmGain.connect(this.dest);

      this.sfxGain.connect(this.ctx.destination);
      this.sfxGain.connect(this.dest);

      this.bgmSourceNode = this.ctx.createMediaElementSource(this.bgmElement);
      this.bgmSourceNode.connect(this.bgmGain);
      if (this.hostVideoEl && !this.hostSourceNode) {
        try {
          this.hostSourceNode = this.ctx.createMediaElementSource(this.hostVideoEl);
          this.hostSourceNode.connect(this.ctx.destination);
          this.hostSourceNode.connect(this.dest);
        } catch (_) {}
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  getStreamAudioTracks() {
    this.ensureContext();
    // Create a silent keepalive oscillator at gain 0 so FFmpeg always receives valid audio packets even when paused
    if (!this._keepalive) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      g.gain.value = 0.00001;
      osc.connect(g);
      g.connect(this.dest);
      osc.start();
      this._keepalive = osc;
    }
    return this.dest.stream.getAudioTracks();
  }

  setTracks(tracks) {
    // Revoke old URLs
    for (const t of this.tracks) {
      if (t.url) URL.revokeObjectURL(t.url);
    }
    this.tracks = tracks.map((t) => ({
      id: t.id,
      name: t.name,
      url: URL.createObjectURL(t.blob)
    }));
    if (this.tracks.length > 0 && this.currentIndex < 0) {
      this.loadTrack(0, false);
    } else if (this.tracks.length === 0) {
      this.currentIndex = -1;
      this.bgmElement.pause();
      this.bgmElement.removeAttribute('src');
      this.isPlaying = false;
    }
  }

  addTrackItem(record) {
    const item = {
      id: record.id,
      name: record.name,
      url: URL.createObjectURL(record.blob)
    };
    this.tracks.push(item);
    if (this.currentIndex === -1) {
      this.loadTrack(0, false);
    }
    return item;
  }

  removeTrackItem(id) {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx === -1) return;
    URL.revokeObjectURL(this.tracks[idx].url);
    this.tracks.splice(idx, 1);
    if (this.tracks.length === 0) {
      this.currentIndex = -1;
      this.bgmElement.pause();
      this.bgmElement.removeAttribute('src');
      this.isPlaying = false;
    } else if (idx === this.currentIndex) {
      const nextIdx = idx % this.tracks.length;
      this.loadTrack(nextIdx, this.isPlaying);
    } else if (idx < this.currentIndex) {
      this.currentIndex -= 1;
    }
    if (this.onTrackChange) this.onTrackChange(this.currentIndex);
  }

  loadTrack(index, autoplay = false) {
    if (index < 0 || index >= this.tracks.length) return;
    this.currentIndex = index;
    this.bgmElement.src = this.tracks[index].url;
    this.bgmElement.load();
    if (autoplay) {
      this.play();
    }
    if (this.onTrackChange) this.onTrackChange(this.currentIndex);
  }

  play() {
    if (!this.tracks.length) return;
    this.ensureContext();
    if (this.currentIndex < 0) this.loadTrack(0, false);
    this.bgmElement.play().then(() => {
      this.isPlaying = true;
      if (this.onTrackChange) this.onTrackChange(this.currentIndex);
    }).catch(() => {});
  }

  pause() {
    this.bgmElement.pause();
    this.isPlaying = false;
    if (this.onTrackChange) this.onTrackChange(this.currentIndex);
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  nextTrack(autoplay = this.isPlaying) {
    if (!this.tracks.length) return;
    const next = (this.currentIndex + 1) % this.tracks.length;
    this.loadTrack(next, autoplay);
  }

  prevTrack(autoplay = this.isPlaying) {
    if (!this.tracks.length) return;
    const prev = (this.currentIndex - 1 + this.tracks.length) % this.tracks.length;
    this.loadTrack(prev, autoplay);
  }

  setBgmVolume(vol) {
    this.bgmVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (this.bgmGain && this.ctx) {
      this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.05);
    }
  }

  setSfxVolume(vol) {
    this.sfxVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.05);
    }
  }

  duckBgm(durationMs = 1500) {
    if (!this.autoDuck || !this.bgmGain || !this.ctx || !this.isPlaying) return;
    const now = this.ctx.currentTime;
    this.bgmGain.gain.cancelScheduledValues(now);
    this.bgmGain.gain.setTargetAtTime(this.bgmVolume * 0.3, now, 0.06);
    if (this.duckTimer) clearTimeout(this.duckTimer);
    this.duckTimer = setTimeout(() => {
      if (this.bgmGain && this.ctx) {
        this.bgmGain.gain.setTargetAtTime(this.bgmVolume, this.ctx.currentTime, 0.25);
      }
    }, durationMs);
  }

  playSfx(type) {
    if (this.sfxVolume <= 0.01) return;
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;

    if (type === 'apple') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(980, now + 0.09);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (type === 'bomb') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.24);
      gain.gain.setValueAtTime(0.35, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.27);
    } else if (type === 'gift') {
      this.duckBgm(1600);
      const notes = [587.33, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.065;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.24, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.22);
      });
    } else if (type === 'win') {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.08;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.26, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    } else if (type === 'lose') {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(280, now);
      osc.frequency.linearRampToValueAtTime(95, now + 0.35);
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  }
}
