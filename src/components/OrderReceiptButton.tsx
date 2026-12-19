import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { FileText, Loader2, RefreshCw, Settings2, Search } from 'lucide-react';

const BASE='https://innsanma.segurfact.com';
const WEBHOOK='https://pedidos-api.169-58-90-214.sslip.io/functions/v1/segurfact-integration';
const states:Record<string,string>={'01':'Registrado','03':'Enviado','05':'Aceptado SUNAT','07':'Observado SUNAT','09':'Rechazado SUNAT','11':'Anulado'};
type Order={id:string;status:string;customer_name:string;delivery_address:string|null;total:number;document_number?:string|null;document_type?:string|null;vendedor_id?:string|null};
async function call(action:string,extra:Record<string,unknown>={}){
  const {data,error}=await supabase.functions.invoke('segurfact-integration',{body:{action,...extra}});
  if(error){
    let msg='No se pudo completar la operación.';
    try{const body=await error.context?.json();if(typeof body?.error==='string')msg=body.error;}catch{/* ignore */}
    throw Error(msg);
  }
  if(data?.error)throw Error(data.error);
  return data;
}

export function OrderReceiptButton({order}:{order:Order}){
  const {user}=useAuth();
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [searching,setSearching]=useState(false);
  const [data,setData]=useState<any>(null);
  const [type,setType]=useState<'boleta'|'factura'>('boleta');
  const [verifiedRuc,setVerifiedRuc]=useState('');
  const [number,setNumber]=useState('');
  const [name,setName]=useState('');
  const [address,setAddress]=useState('');
  const [paid,setPaid]=useState(false);
  const [unique,setUnique]=useState(false);
  const [format,setFormat]=useState<'a4'|'ticket'>('a4');
  const [message,setMessage]=useState('');
  const [settings,setSettings]=useState(false);
  const [token,setToken]=useState('');
  const [secret,setSecret]=useState('');
  const [enable,setEnable]=useState(false);
  const seller=user?.role==='vendedor';
  const allowed=user?.role==='admin'||user?.role==='superadmin'||(seller&&(order.vendedor_id===undefined||order.vendedor_id===user?.vendedorId));
  const canConfigure=user?.role==='superadmin'||(user?.role==='admin'&&user?.email?.toLowerCase()==='jvelit89@gmail.com')||data?.can_configure===true;
  const load=async(fill=false)=>{
    const result=await call('order_status',{order_id:order.id});
    setData(result);
    if(fill){
      const r=result.request;
      const value=r?.document_number||order.document_number||'';
      setType(r?.receipt_type||(seller?'factura':String(value).length===11?'factura':'boleta'));
      setVerifiedRuc(r?.receipt_type==='factura'?String(r.document_number||''):'');
      setNumber(seller&&!r&&String(value).length!==11?'':value);setName(r?.customer_name||(seller?'':order.customer_name)||'');
      setAddress(r ? (r.customer_address ?? '') : (seller?'':order.delivery_address ?? ''));
    }
    return result;
  };
  // Fetch fiscal data only when the administrator explicitly opens the receipt dialog.
  if(!allowed)return null;
  const show=async()=>{
    setOpen(true);setData(null);setSettings(false);setPaid(false);setUnique(false);setMessage('');setBusy(true);
    try{await load(true);}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const lookupDocument=async()=>{
    if(searching||busy||data?.request||data?.document||(seller&&order.status!=='delivered')||number.length!==(type==='factura'?11:8))return;
    setSearching(true);setMessage('');
    try{
      const result=await call('lookup_document',{order_id:order.id,document_type:type==='factura'?'ruc':'dni',document_number:number});
      const d=result?.document;
      if(!d?.name)throw Error('No se encontraron datos.');
      setName(d.name);
      if(d.address)setAddress(d.address);
      if(type==='factura'&&d.address)setVerifiedRuc(number);
      setPaid(false);setUnique(false);
      toast.success('Documento encontrado');
    }catch(e){setMessage((e as Error).message);}
    finally{setSearching(false);}
  };
  const request=async()=>{
    setBusy(true);setMessage('');
    try{
      const result=await call('request_order',{order_id:order.id,receipt_type:type,document_number:number,customer_name:name,customer_address:address,confirmed_paid:paid,confirmed_no_previous_receipt:unique});
      await load();
      toast.success(result.pending?'Solicitud guardada. Emisión pendiente de conexión.':'Comprobante solicitado a Segurfact');
    }catch(e){setMessage((e as Error).message);await load().catch(()=>{});}finally{setBusy(false);}
  };
  const refresh=async()=>{
    setBusy(true);setMessage('');
    try{
      if(data?.document?.request_id&&data.document.status!=='linked')await call('reconcile',{request_id:data.document.request_id});
      await load();
    }catch(e){setMessage((e as Error).message);await load().catch(()=>{});}finally{setBusy(false);}
  };
  const configure=async()=>{
    setBusy(true);setMessage('');
    try{
      await call('configure',{api_token:token,webhook_secret:secret,enable_manual:enable});
      setToken('');setSecret('');setSettings(false);await load();toast.success('Conexión guardada. Solo emisión manual.');
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  };
  const doc=data?.document;
  const existing=data?.request;
  const external=typeof doc?.external_id==='string'&&/^[0-9a-f-]{36}$/i.test(doc.external_id)?doc.external_id:null;
  const canDownload=external&&doc.status==='linked';
  const alreadyManual=!doc&&existing&&(existing.status!=='pending'||existing.invoice_file_url);
  const locked=!!existing;
  return <>
    <Button variant="outline" className="w-full gap-2" onClick={show}>
      <FileText className="w-4 h-4"/>{doc?.document_number?'Ver comprobante '+doc.document_number:existing?'Ver solicitud de comprobante':seller?'Generar / descargar factura':'Solicitar boleta o factura'}
    </Button>
    <Dialog open={open} onOpenChange={v=>{if(!busy&&!searching){setOpen(v);setToken('');setSecret('');}}}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{settings?'Configurar conexión':seller?'Factura del pedido':'Boleta o factura del pedido'}</DialogTitle><DialogDescription>Emisión exclusivamente manual mediante Segurfact · Total S/ {Number(order.total).toFixed(2)}</DialogDescription></DialogHeader>
        {settings?<div className="space-y-3">
          <p className="text-xs text-muted-foreground">Configuración única del administrador principal. Use el token API de un usuario autorizado de INNSANMA. El webhook es opcional para la emisión manual.</p>
          <div><Label htmlFor="s-token">Token API</Label><Input id="s-token" type="password" autoComplete="new-password" value={token} onChange={e=>setToken(e.target.value)}/></div>
          <div><Label>URL webhook (opcional)</Label><Input readOnly value={WEBHOOK}/></div>
          <div><Label htmlFor="s-secret">Secreto webhook (opcional)</Label><Input id="s-secret" type="password" autoComplete="new-password" value={secret} onChange={e=>setSecret(e.target.value)}/></div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={enable} onChange={e=>setEnable(e.target.checked)}/>Habilitar emisión manual tras validar la conexión</label>
          <div className="flex gap-2"><Button variant="outline" onClick={()=>{setSettings(false);setToken('');setSecret('');}} disabled={busy}>Volver</Button><Button onClick={configure} disabled={busy||!token.trim()}>Validar y guardar</Button></div>
        </div>:<>
          {canConfigure&&<Button size="sm" variant="outline" className="w-full gap-2" disabled={busy||searching} onClick={()=>{setEnable(false);setSettings(true);setMessage('')}}><Settings2 className="w-4 h-4"/>Configurar conexión con Segurfact</Button>}
          {doc?<div className="space-y-3">
            <Badge variant="outline">{doc.status==='linked'?(states[doc.sunat_state]||'Registrado'):'Emisión por conciliar'}</Badge>
            {doc.document_number&&<p className="text-lg font-semibold">{doc.document_number}</p>}
            {canDownload?<><Label>Formato PDF</Label><div className="flex gap-2"><Button size="sm" variant={format==='a4'?'default':'outline'} onClick={()=>setFormat('a4')}>A4</Button><Button size="sm" variant={format==='ticket'?'default':'outline'} onClick={()=>setFormat('ticket')}>80 mm</Button></div>
            <div className="flex gap-2 flex-wrap"><Button asChild variant="outline"><a href={BASE+'/downloads/document/pdf/'+external+'/'+format} target="_blank" rel="noopener noreferrer">PDF {format==='a4'?'A4':'80 mm'}</a></Button><Button asChild variant="outline"><a href={BASE+'/downloads/document/xml/'+external} target="_blank" rel="noopener noreferrer">XML</a></Button></div></>:<p className="text-sm text-muted-foreground">No vuelva a solicitar una emisión hasta verificarla en Segurfact.</p>}
            <Button variant="ghost" size="sm" onClick={refresh} disabled={busy}><RefreshCw className="w-4 h-4 mr-2"/>Actualizar estado</Button>
          </div>:alreadyManual?<div className="space-y-2"><Badge variant="outline">Comprobante registrado anteriormente</Badge><p className="text-sm">No se generará otro comprobante para este pedido.</p>{existing.invoice_file_url&&(!seller||String(existing.invoice_file_url).startsWith(BASE+'/downloads/document/'))&&<Button variant="outline" asChild><a href={existing.invoice_file_url} target="_blank" rel="noopener noreferrer">Ver archivo registrado</a></Button>}</div>:<>
            {!data&&busy&&<p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin"/>Cargando datos del comprobante…</p>}
            {data&&!data.configured&&<p className="text-xs text-muted-foreground">Conexión pendiente. La solicitud quedará registrada sin emitir.</p>}
            {data?.multiple_requests?<p className="text-sm text-destructive">Existen varias solicitudes. Revise antes de emitir.</p>:<div className="space-y-3">
              <Label>Tipo de comprobante</Label><div className="flex gap-2">{(seller?([type] as const):(['boleta','factura'] as const)).map(t=><Button key={t} size="sm" variant={type===t?'default':'outline'} disabled={seller||busy||searching||locked} onClick={()=>{setType(t);setNumber('');setVerifiedRuc('');setName('');setAddress('');setPaid(false);setUnique(false);setMessage('')}}>{t==='boleta'?'Boleta':'Factura'}</Button>)}</div>
              <div><Label htmlFor="s-number">{type==='factura'?'RUC':'DNI'}</Label><div className="flex gap-2"><Input id="s-number" inputMode="numeric" maxLength={type==='factura'?11:8} value={number} disabled={locked||busy||searching} onChange={e=>{setNumber(e.target.value.replace(/\D/g,''));setVerifiedRuc('');if(seller){setName('');setAddress('');}setMessage('');setPaid(false);setUnique(false);}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void lookupDocument();}}}/><Button type="button" variant="outline" className="shrink-0 gap-1" disabled={!data||locked||busy||searching||number.length!==(type==='factura'?11:8)||(seller&&order.status!=='delivered')} onClick={lookupDocument}>{searching?<Loader2 className="w-4 h-4 animate-spin"/>:<Search className="w-4 h-4"/>}Buscar</Button></div></div>
              <div><Label htmlFor="s-name">Nombre o razón social</Label><Input id="s-name" value={name} disabled={seller||locked||busy||searching} onChange={e=>{setName(e.target.value);setVerifiedRuc('');}}/></div>
              <div><Label htmlFor="s-address">Dirección fiscal{type==='factura'?' (obligatoria)':''}</Label><Input id="s-address" value={address} disabled={seller||locked||busy||searching} onChange={e=>{setAddress(e.target.value);setVerifiedRuc('');}}/></div>
              {seller&&type!=='factura'?<p className="text-sm text-muted-foreground">Ya existe una solicitud de boleta; solo administración puede revisarla.</p>:order.status!=='delivered'?<p className="text-sm text-muted-foreground">La emisión está disponible cuando el pedido esté entregado.</p>:<>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={paid} onChange={e=>setPaid(e.target.checked)}/>Confirmo pago al contado</label>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={unique} onChange={e=>setUnique(e.target.checked)}/>Confirmo que no existe otro comprobante</label>
                <Button className="w-full" onClick={request} disabled={busy||searching||!data||!paid||!unique||(seller&&(verifiedRuc!==number||type!=='factura'))||number.length!==(type==='factura'?11:8)||!name.trim()||(type==='factura'&&!address.trim())}>{busy&&<Loader2 className="w-4 h-4 mr-2 animate-spin"/>}{data?.emission_enabled?(seller?'Generar factura':'Solicitar '+type):'Guardar solicitud'}</Button>
              </>}
            </div>}
          </>}
        </>}
        {message&&<p className="text-sm text-destructive">{message}</p>}
      </DialogContent>
    </Dialog>
  </>;
}
