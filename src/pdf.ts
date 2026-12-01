import { supabase } from './cloud/supabase';
import { isNative } from './native';

/**
 * Print / Save PDF. In a browser: the normal print dialog (Save as PDF lives there). In the iPhone /
 * Android app the built-in browser can't print, so Spannr draws the page into an A4 PDF, stores it
 * privately and opens it in Safari / Chrome – where it can be printed, saved to Files or shared.
 */
export async function printOrPdf(el: HTMLElement | null, name: string, businessId: string): Promise<void> {
  if (!isNative) {
    const prev = document.title;
    document.title = name; // becomes the default PDF file name
    window.print();
    document.title = prev;
    return;
  }
  if (!el) return;
  if (!navigator.onLine) throw new Error('Making the PDF needs signal.');
  const step = <T,>(what: string, p: Promise<T>, secs = 40) => Promise.race([
    p.catch((e) => { throw new Error(`Couldn't make the PDF (${what}): ${(e as Error)?.message ?? e}`); }),
    new Promise<T>((_, bad) => setTimeout(() => bad(new Error(`Making the PDF took too long (${what}). Check your signal and try again.`)), secs * 1000)),
  ]);
  const [{ default: html2canvas }, { jsPDF }] = await step('loading', Promise.all([import('html2canvas-pro'), import('jspdf')]));
  const canvas = await step('drawing the page', html2canvas(el, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false, windowWidth: 820, imageTimeout: 8000 }));
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const margin = 10;
  const pageW = 210 - margin * 2;
  const pageH = 297 - margin * 2;
  const pxPerMm = canvas.width / pageW;
  const sliceH = Math.floor(pageH * pxPerMm);
  for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
    const h = Math.min(sliceH, canvas.height - y);
    const part = document.createElement('canvas');
    part.width = canvas.width; part.height = h;
    part.getContext('2d')!.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (page) pdf.addPage();
    pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', margin, margin, pageW, h / pxPerMm);
  }
  const blob = pdf.output('blob');
  const safe = name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'document';
  const path = `${businessId}/${crypto.randomUUID()}/${safe}.pdf`;
  const up = await step('uploading', supabase.storage.from('documents').upload(path, blob, { contentType: 'application/pdf' }), 60);
  if (up.error) throw new Error(`Couldn't make the PDF: ${up.error.message}`);
  const { data, error } = await step('making the link', supabase.storage.from('documents').createSignedUrl(path, 7 * 86400));
  if (error || !data) throw new Error(`Couldn't open the PDF: ${error?.message ?? 'no link'}`);
  await showPdf(data.signedUrl, new File([blob], `${safe}.pdf`, { type: 'application/pdf' }), name);
}

/**
 * Shows the finished PDF in the best way this copy of the app can:
 * 1. Apple's in-app browser (Print + Share buttons) – needs the Browser add-on (app rebuilt since 2 Dec);
 * 2. the phone's share sheet with the PDF attached (Print, Save to Files, Messages, Mail…);
 * 3. otherwise, the PDF inside Spannr with a link to copy.
 */
async function showPdf(url: string, file: File, name: string) {
  const { Capacitor } = await import('@capacitor/core');
  if (Capacitor.isPluginAvailable('Browser')) {
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url, presentationStyle: 'popover' });
    return;
  }
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return;
    }
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') return; // they closed the share sheet
  }
  showInApp(url, name);
}

function showInApp(url: string, name: string) {
  const wrap = document.createElement('div');
  wrap.className = 'pdf-overlay';
  wrap.innerHTML = `<div class="pdf-bar"><button class="btn" data-close>✕ Close</button><strong></strong><button class="btn primary" data-copy>Copy link</button></div><iframe title="PDF"></iframe>`;
  wrap.querySelector('strong')!.textContent = name;
  (wrap.querySelector('iframe') as HTMLIFrameElement).src = url;
  wrap.querySelector('[data-close]')!.addEventListener('click', () => wrap.remove());
  wrap.querySelector('[data-copy]')!.addEventListener('click', () => {
    void navigator.clipboard?.writeText(url).then(() => alert('Link copied – paste it into Safari, a text or an email.'));
  });
  document.body.appendChild(wrap);
}
