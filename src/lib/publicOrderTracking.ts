import type { OrderStatus } from '@/types';
export const TRACKING_MESSAGES: Record<OrderStatus, string> = {
 backorder: 'Tu pre-pedido ha sido registrado y está a la espera de disponibilidad de producto.',
 pending: 'Tu pedido ha sido registrado y está pendiente de atención.',
 preparation: 'Tu pedido está en preparación.',
 ready: 'Tu pedido está listo para el envío.',
 delivery: 'Tu pedido está en camino.',
 delivered: 'Tu pedido ha sido entregado.',
 cancelled: 'Tu pedido ha sido cancelado.',
};
export function trackingStatus(value: unknown): OrderStatus | 'unknown' {
 return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRACKING_MESSAGES,value) ? value as OrderStatus : 'unknown';
}
export function trackingWhatsAppMessage(name:string,code:string,status:unknown,origin:string) {
 const state=trackingStatus(status);
 const safeName=String(name||'').replace(/[\uD800-\uDFFF\uFFFD]/g,'').trim()||'cliente';
 return ['¡Hola '+safeName+'!',state==='unknown'?'Consulta el estado actualizado de tu pedido.':TRACKING_MESSAGES[state],'Puedes consultar el estado de tu pedido aquí:\n'+origin+'/track/'+encodeURIComponent(code),'Código de seguimiento: *'+code+'*','¡Gracias por tu compra!\nAgua Santa María'].join('\n\n');
}
export function trackingWhatsAppUrl(name:string,code:string,status:unknown,origin:string) {
 return 'https://wa.me/?text='+encodeURIComponent(trackingWhatsAppMessage(name,code,status,origin));
}
