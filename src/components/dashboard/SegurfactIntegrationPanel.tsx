import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { FileText, Loader2, RefreshCw, Settings2, ShieldCheck } from 'lucide-react';

const webhookUrl = 'https://pedidos-api.169-58-90-214.sslip.io/functions/v1/segurfact-integration';
async function call(action: string, extra: Record<string, unknown> = {}) {
  const { data, error } = await supabase.functions.invoke('segurfact-integration', { body: { action, ...extra } });
  if (error) {
    let message = 'No se pudo completar la operación.';
    try { const body = await error.context?.json(); if (typeof body?.error === 'string') message = body.error; } catch { /* no sensitive details */ }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export function SegurfactConnectionPanel() {
  const { user } = useAuth();
  const [status, setStatus] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [token, setToken] = useState('');
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const allowed = user?.role === 'admin' || user?.role === 'superadmin';
  const check = async () => {
    setBusy(true); setMessage('');
    try { setStatus(await call('connection')); }
    catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (allowed) void check(); }, [allowed]);
  if (!allowed) return null;
  const configure = async () => {
    setBusy(true); setMessage('');
    try {
      setStatus(await call('configure', { api_token: token, webhook_secret: secret }));
      setToken(''); setSecret(''); setOpen(false);
      toast.success('Conexión guardada. La emisión permanece desactivada.');
    } catch (e) { setMessage((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="mb-3 rounded-lg border bg-muted/30 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium text-sm"><ShieldCheck className="h-4 w-4 text-primary"/> Segurfact 9.5</div>
        <Badge variant={status?.connected ? 'default' : 'outline'}>{status?.connected ? 'API conectada' : status?.configured ? 'Revisar conexión' : 'Pendiente de configurar'}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">INNSANMA · Boleta B001 / Factura F001 · {status?.emission_enabled ? 'Emisión manual habilitada' : 'Emisión desactivada'} · Automática desactivada</p>
      {message && !open && <p className="text-xs text-destructive">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={check} disabled={busy}><RefreshCw className="w-3.5 h-3.5 mr-1"/>Probar conexión</Button>
        {user?.role === 'superadmin' && <Button variant="outline" size="sm" onClick={()=>{setMessage('');setOpen(true)}} disabled={busy}><Settings2 className="w-3.5 h-3.5 mr-1"/>Configurar</Button>}
      </div>
      <Dialog open={open} onOpenChange={v=>{if(!busy){setOpen(v);setToken('');setSecret('');setMessage('')}}}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Conexión Segurfact</DialogTitle><DialogDescription>Configure las credenciales del tenant innsanma.segurfact.com. Se guardan solo en el backend y no se muestran nuevamente.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div><Label>URL del webhook</Label><div className="flex gap-2"><Input readOnly value={webhookUrl}/><Button variant="outline" size="sm" onClick={()=>navigator.clipboard.writeText(webhookUrl).then(()=>toast.success('URL copiada')).catch(()=>toast.error('No se pudo copiar'))}>Copiar</Button></div></div>
            <p className="text-xs text-muted-foreground">En Segurfact cree un webhook para los cinco eventos de documentos (emitido, aceptado, observado, rechazado y anulado). Use su secreto y el token de un usuario autorizado de INNSANMA.</p>
            <div><Label htmlFor="segurfact-token">Token de API</Label><Input id="segurfact-token" type="password" autoComplete="new-password" value={token} onChange={e=>setToken(e.target.value)}/></div>
            <div><Label htmlFor="segurfact-secret">Secreto del webhook</Label><Input id="segurfact-secret" type="password" autoComplete="new-password" value={secret} onChange={e=>setSecret(e.target.value)}/></div>
            {message && <p className="text-sm text-destructive">{message}</p>}
            <Button className="w-full" onClick={configure} disabled={busy||!token.trim()||!secret.trim()}>{busy?<Loader2 className="h-4 w-4 animate-spin mr-2"/>:null}Validar y guardar</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

const states: Record<string,string> = {'01':'Registrado','03':'Enviado','05':'Aceptado SUNAT','07':'Observado SUNAT','09':'Rechazado SUNAT','11':'Anulado'};
export function SegurfactReceiptPanel({requestId,onLinked}: {requestId:string;onLinked?:()=>void}) {
  const {user}=useAuth();
  const [doc,setDoc]=useState<any>(null);
  const [preview,setPreview]=useState<any>(null);
  const [busy,setBusy]=useState(false);
  const [paid,setPaid]=useState(false);
  const [notIssued,setNotIssued]=useState(false);
  const [message,setMessage]=useState('');
  const allowed=user?.role==='admin'||user?.role==='superadmin';
  const run=async(action:string,extra:Record<string,unknown>={})=>{
    setBusy(true);setMessage('');
    try {
      const result=await call(action,{request_id:requestId,...extra});
      if(action==='preview')setPreview(result);
      else if(action==='status')setDoc(result.document||null);
      else {
        setPreview(null);
        const status=await call('status',{request_id:requestId});
        setDoc(status.document||null);
        onLinked?.();
      }
    } catch(e){setMessage((e as Error).message);}
    finally{setBusy(false);}
  };
  useEffect(()=>{setDoc(null);setPreview(null);setPaid(false);setNotIssued(false);if(allowed)void run('status')},[requestId,allowed]);
  if(!allowed)return null;
  return <div className="rounded-lg border p-3 space-y-3">
    <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2 text-sm font-semibold"><FileText className="w-4 h-4"/> Comprobante electrónico</div><Button size="sm" variant="ghost" onClick={()=>run('status')} disabled={busy}><RefreshCw className="w-4 h-4"/></Button></div>
    {doc ? <div className="space-y-2">
      <Badge variant="outline">{doc.status==='linked'?(states[doc.sunat_state]||'Estado pendiente'):'Emisión por conciliar'}</Badge>
      {doc.document_number&&<p className="font-medium text-sm">{doc.document_number}</p>}
      {doc.status==='linked' ? <div className="flex gap-2 flex-wrap">{[['PDF',doc.pdf_url],['XML',doc.xml_url],['CDR',doc.cdr_url]].map(([label,url])=>typeof url==='string'&&url.startsWith('https://innsanma.segurfact.com/downloads/document/')?<Button key={label} asChild size="sm" variant="outline"><a href={url} target="_blank" rel="noopener noreferrer">{label}</a></Button>:null)}</div> : <><p className="text-xs text-muted-foreground">No vuelva a emitir hasta comprobar el estado en Segurfact.</p><Button variant="outline" size="sm" onClick={()=>run('reconcile')} disabled={busy}>Conciliar en Segurfact</Button></>}
    </div> : <><Button size="sm" variant="outline" className="w-full" onClick={()=>run('preview')} disabled={busy}>{busy?<Loader2 className="w-4 h-4 mr-2 animate-spin"/>:null}Validar pedido para facturar</Button>
    {preview&&<div className="space-y-2 text-sm"><p className="font-medium">Serie {preview.series}</p><p>Base: S/ {Number(preview.totals?.total_valor||0).toFixed(2)} · IGV: S/ {Number(preview.totals?.total_igv||0).toFixed(2)}</p><p className="font-semibold">Total: S/ {Number(preview.totals?.total_venta||0).toFixed(2)}</p>
    {!preview.emission_enabled?<p className="text-xs text-muted-foreground">Emisión desactivada durante la puesta en marcha.</p>:<><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={paid} onChange={e=>setPaid(e.target.checked)}/>Confirmo pago al contado</label><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={notIssued} onChange={e=>setNotIssued(e.target.checked)}/>Confirmo que no existe otro comprobante</label><Button className="w-full" size="sm" disabled={busy||!paid||!notIssued} onClick={()=>run('emit',{confirmed_paid:true,confirmed_no_previous_receipt:true})}>Emitir comprobante</Button></>}
    </div>}</>}
    {message&&<p className="text-xs text-destructive">{message}</p>}
  </div>;
}
