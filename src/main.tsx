import { cbtCloudService } from './lib/firebaseClient';

cbtCloudService.init();

declare global {
  interface Window {
    __cbtCloud?: typeof cbtCloudService;
  }
}

window.__cbtCloud = cbtCloudService;
