import { jsPDF } from 'jspdf';
import { cbtCloudService } from './lib/firebaseClient';

cbtCloudService.init();

declare global {
  interface Window {
    __cbtCloud?: typeof cbtCloudService;
    __jsPDF?: typeof jsPDF;
  }
}

window.__cbtCloud = cbtCloudService;
window.__jsPDF = jsPDF;
