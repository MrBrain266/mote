import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('mote', {
  call: (method: string, params: unknown = {}) => ipcRenderer.invoke('memory:call', method, params),
  dirty: (value: boolean) => ipcRenderer.invoke('memory:dirty', value),
  discard: () => ipcRenderer.invoke('memory:discard'),
  copy: (text: string) => ipcRenderer.invoke('memory:copy', text),
});
