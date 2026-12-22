interface AntiAiDesktopBridge {
  isElectron: boolean;
  platform: string;
  setExportActive: (active: boolean) => void;
  zoomIn: () => Promise<number>;
  zoomOut: () => Promise<number>;
  resetZoom: () => Promise<number>;
  toggleMaximize: () => Promise<boolean>;
  toggleFullscreen: () => Promise<boolean>;
}

interface Window {
  antiAiDesktop?: AntiAiDesktopBridge;
  anbanDesktop?: AntiAiDesktopBridge;
}
