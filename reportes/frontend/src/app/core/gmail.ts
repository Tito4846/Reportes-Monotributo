/** Donde se recuerda en esta PC el Gmail de «Nuevo reporte». */
export const CLAVE_GMAIL = 'rm-gmail';

/** Borradores de Gmail abiertos en la cuenta indicada (si no hay, la principal del navegador). */
export function urlBorradores(gmail?: string | null): string {
  const g = (localStorage.getItem(CLAVE_GMAIL) || gmail || '').trim();
  return g ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(g)}#drafts` : 'https://mail.google.com/mail/#drafts';
}
