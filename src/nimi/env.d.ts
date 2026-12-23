/// <reference types="vite/client" />
/// <reference types="@nimiplatform/app-shell" />

declare module 'pngjs' {
  export class PNG {
    width: number;
    height: number;
    data: Buffer;
    constructor(options?: { width?: number; height?: number });
    static sync: {
      read(buffer: Buffer, options?: { checkCRC?: boolean }): PNG;
      write(png: PNG): Buffer;
    };
  }
}
