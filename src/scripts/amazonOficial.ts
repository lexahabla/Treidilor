/** Un iPad se identifica como un Mac: sólo su pantalla táctil lo delata. El servidor decide con ello (Licencia §2(d), `lib/dispositivo.ts`). */
export const parametroTactil = (): string => (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent) ? '&tactil=1' : '');
