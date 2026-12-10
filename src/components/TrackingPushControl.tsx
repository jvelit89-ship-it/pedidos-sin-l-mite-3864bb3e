import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {Bell,BellOff} from 'lucide-react';
import {supabase} from '@/integrations/supabase/client';
const PUBLIC_KEY='BMxuNSj-Qx7E1eQtEQbqzBKXwhwl5V7QAzwKlMnNhblePObbSsyIo2OMYrMr2noZ-CJD1SqxoZ4SDkoFr9W0w-Q';
const call=async(code:string,action:string,subscription:unknown)=>{const {data,error}=await supabase.functions.invoke('get-order-tracking',{body:{tracking_code:code,action,subscription}});if(error||!data)throw Error('No se pudo actualizar las alertas.');return data;};
export function TrackingPushControl({code,terminal}:{code:string;terminal:boolean}){
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const supported=typeof window!=='undefined'&&'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window;
 useEffect(()=>{let live=true;setEnabled(false);setMessage('');if(supported)navigator.serviceWorker.getRegistration('/track/').then(async r=>{if(!r||r.scope!==location.origin+'/track/')return;const sub=await r.pushManager.getSubscription();if(!sub)return;const d=await call(code,'subscription_status',{endpoint:sub.endpoint});if(live)setEnabled(!!d.subscribed);}).catch(()=>{});return()=>{live=false;};},[code,supported]);
 const toggle=async()=>{setBusy(true);setMessage('');try{
 if(enabled){const r=await navigator.serviceWorker.getRegistration('/track/');const sub=await r?.pushManager.getSubscription();if(sub){const d=await call(code,'unsubscribe',{endpoint:sub.endpoint});if(!d.success)throw Error('No se pudo desactivar.');}setEnabled(false);setMessage('Alertas desactivadas para este pedido.');return;}
 if(await Notification.requestPermission()!=='granted')throw Error('Permite las notificaciones en tu navegador.');
 const r=await navigator.serviceWorker.register('/track-push-sw.js',{scope:'/track/'});
 if(!r.active)await new Promise<void>((resolve,reject)=>{const w=r.installing||r.waiting;if(!w){reject(Error('No se pudo iniciar las alertas.'));return;}const timer=setTimeout(()=>reject(Error('Intenta nuevamente.')),10000);const check=()=>{if(w.state==='activated'){clearTimeout(timer);resolve();}else if(w.state==='redundant'){clearTimeout(timer);reject(Error('No se pudo iniciar las alertas.'));}};w.addEventListener('statechange',check);check();});
 const bytes=Uint8Array.from(atob(PUBLIC_KEY.replace(/-/g,'+').replace(/_/g,'/')+'='),c=>c.charCodeAt(0));
 const sub=await r.pushManager.getSubscription()||await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
 const d=await call(code,'subscribe',sub.toJSON());if(!d.success)throw Error('No se pudo activar la alerta.');
 setEnabled(true);setMessage('Alertas activadas para este pedido.');
 }catch(e){setMessage(e instanceof Error?e.message:'No se pudieron activar las alertas.');}finally{setBusy(false);}};
 if(!supported)return <p className="text-xs text-muted-foreground text-center">Tu navegador no admite alertas push. Consulta el estado actualizado en esta página.</p>;
 if(terminal&&!enabled)return null;
 return <div className="rounded-lg border bg-card p-4 space-y-2"><p className="font-semibold text-sm">Avisos de tu pedido</p><p className="text-xs text-muted-foreground">Recibe notificaciones de cambios de estado, fecha o reparto, incluso con la pestaña cerrada si tu navegador lo admite.</p><Button variant={enabled?'outline':'default'} className="w-full" onClick={()=>void toggle()} disabled={busy}>{enabled?<BellOff className="w-4 h-4 mr-2"/>:<Bell className="w-4 h-4 mr-2"/>}{busy?'Procesando…':enabled?'Desactivar alertas':'Activar alertas'}</Button>{message&&<p role="status" className="text-xs">{message}</p>}</div>;
}
