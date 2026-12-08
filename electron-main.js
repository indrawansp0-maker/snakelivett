const path = require('path');
const { app, BrowserWindow, Menu, powerSaveBlocker, dialog } = require('electron');
const { startBridgeServer } = require('./server');
const { DirectTikTokSniffer } = require('./tiktok-sniffer');

// Keep 60fps canvas & RTMP smooth even when minimized
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let mainWindow = null;
let bridgeInstance = null;
let sniffer = null;
let powerBlockerId = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createStudioWindow() {
  Menu.setApplicationMenu(null);

  sniffer = new DirectTikTokSniffer();

  try {
    bridgeInstance = await startBridgeServer(3000, { sniffer });
  } catch (err) {
    dialog.showErrorBox('CyberSnake 2D Live Studio', `Gagal memulai internal bridge server:\n${err.message}`);
    app.quit();
    return;
  }

  powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');

  mainWindow = new BrowserWindow({
    width: 1220,
    height: 840,
    minWidth: 960,
    minHeight: 680,
    title: 'CyberSnake 2D Live Studio',
    backgroundColor: '#070812',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i') {
      mainWindow.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  await mainWindow.loadURL(`http://127.0.0.1:${bridgeInstance.port}/`);

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (sniffer) sniffer.disconnect(true);
  });
}

if (gotLock) {
  app.whenReady().then(createStudioWindow);
}

app.on('before-quit', () => {
  if (powerBlockerId !== null && powerSaveBlocker.isStarted(powerBlockerId)) {
    powerSaveBlocker.stop(powerBlockerId);
  }
  if (sniffer) {
    sniffer.disconnect(true);
    sniffer = null;
  }
  if (bridgeInstance) {
    bridgeInstance.shutdown();
    bridgeInstance = null;
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
