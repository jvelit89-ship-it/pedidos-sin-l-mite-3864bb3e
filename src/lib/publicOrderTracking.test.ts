import {describe,it,expect} from 'vitest';
import {trackingStatus,trackingWhatsAppMessage,trackingWhatsAppUrl} from './publicOrderTracking';
describe('public tracking',()=>{
 it('supports all statuses and safe fallback',()=>{for(const s of ['backorder','pending','preparation','ready','delivery','delivered','cancelled'])expect(trackingStatus(s)).toBe(s);for(const s of [null,undefined,'constructor','__proto__','future'])expect(trackingStatus(s)).toBe('unknown');});
 it('never says in transit for other statuses',()=>{for(const s of ['backorder','pending','preparation','ready','delivered','cancelled','future'])expect(trackingWhatsAppMessage('Cliente','FBC6EBE9',s,'https://pedidos.innsanma.com')).not.toContain('en camino');expect(trackingWhatsAppMessage('Cliente','FBC6EBE9','delivery','https://pedidos.innsanma.com')).toContain('en camino');});
 it('encodes Spanish text and tracking URL cleanly',()=>{const u=trackingWhatsAppUrl('José','FBC6EBE9','backorder','https://pedidos.innsanma.com');const msg=new URL(u).searchParams.get('text')!;expect(msg).toContain('¡Hola José!');expect(msg).toContain('a la espera de disponibilidad');expect(msg).toContain('/track/FBC6EBE9');expect(msg).not.toContain('\uFFFD');});
});
