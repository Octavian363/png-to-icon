const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');

// Dezactivăm accelerarea hardware GPU pentru a evita ecranele negre pe Windows
app.disableHardwareAcceleration();

// Prinde erorile globale din Electron și le afișează într-o casetă de alertă Windows
process.on('uncaughtException', (error) => {
  dialog.showErrorBox('Eroare critică la pornire', error.stack || error.message);
});

// Setează corect directorul de lucru când rulăm din .exe
if (app.isPackaged) {
  process.chdir(app.getAppPath());
}

// Pornim serverul Express într-un mod sigur și prindem erorile
try {
  require(path.join(__dirname, 'server.js')); 
} catch (err) {
  dialog.showErrorBox('Eroare Server Express', err.stack || err.message);
}

let win = null;

function createWindow () {
  win = new BrowserWindow({
    width: 1020,
    height: 760,
    resizable: true,
    autoHideMenuBar: true,
    backgroundColor: '#e0e0e0',
    icon: path.join(__dirname, 'public', 'favicon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  function loadLocalServer() {
    win.loadURL('http://localhost:3011').catch(err => {
      console.log("Serverul Express nu e gata încă. Reîncercăm...");
      if (win) {
        setTimeout(loadLocalServer, 500);
      }
    });
  }

  loadLocalServer();

  win.on('closed', () => {
    win = null;
  });
}

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});