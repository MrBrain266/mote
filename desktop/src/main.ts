import { app, BrowserWindow, dialog, ipcMain, session, clipboard } from 'electron';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rpc } from './rpc';

let window: BrowserWindow;
let dirty = false;
const pageURL = pathToFileURL(path.join(__dirname, 'index.html')).href;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { window?.restore(); window?.focus(); });
  app.whenReady().then(() => {
    window = new BrowserWindow({
      width: 1220, height: 820, minWidth: 900, minHeight: 640,
      title: 'Mote', backgroundColor: '#f8f7f4', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), nodeIntegration: false,
        contextIsolation: true, sandbox: true },
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    window.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
    window.webContents.on('will-navigate', event => event.preventDefault());

    const allowed = (event: Electron.IpcMainInvokeEvent) => {
      if (event.sender !== window.webContents || event.senderFrame?.url !== pageURL) throw new Error('Untrusted caller');
    };
    const discard = async () => (await dialog.showMessageBox(window, {
      type: 'question', message: 'Discard unsaved changes?',
      detail: 'Your saved memory will stay unchanged.', buttons: ['Keep editing', 'Discard'],
      defaultId: 0, cancelId: 0,
    })).response === 1;
    ipcMain.handle('memory:call', async (event, method: string, params: unknown) => {
      allowed(event); return rpc(method, params);
    });
    ipcMain.handle('memory:dirty', (event, value: boolean) => { allowed(event); dirty = value === true; });
    ipcMain.handle('memory:discard', async event => { allowed(event); return discard(); });
    ipcMain.handle('memory:copy', (event, text: string) => {
      allowed(event);
      if (typeof text !== 'string' || text.length > 100000) throw new Error('Invalid text');
      clipboard.writeText(text);
    });
    let closing = false;
    window.on('close', event => {
      if (!dirty) return;
      event.preventDefault();
      if (closing) return;
      closing = true;
      void discard().then(ok => { closing = false; if (ok) { dirty = false; window.close(); } });
    });
    void window.loadURL(pageURL);
  });
  app.on('window-all-closed', () => app.quit());
}
