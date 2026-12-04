import {useCallback,useEffect,useRef,useState} from 'react';
import {Card,CardHeader,CardTitle,CardContent} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {useAuth} from '@/contexts/AuthContext';
import {useSettings} from '@/contexts/SettingsContext';
import {supabase} from '@/integrations/supabase/client';
import {FileText,History,RefreshCw,ExternalLink,ChevronLeft,ChevronRight,Loader2} from 'lucide-react';

type Emission={order_id:string;request_id:string;document_number:string;document_type_id:string;sunat_state:string|null;created_at:string;sunat_event_at:string|null;pdf_url:string|null;xml_url:string|null;cdr_url:string|null;customer_name?:string;total?:number|null;tracking_code?:string|null};
const pageSize=20;
const db=supabase as any;
const date=(s:string)=>new Date(s).toLocaleString('es-PE',{timeZone:'America/Lima',dateStyle:'short',timeStyle:'short'});
function safeUrl(value:string|null){try{const u=new URL(value||'');return u.protocol==='https:'&&u.hostname==='innsanma.segurfact.com'&&!u.username&&!u.password?u.href:null;}catch{return null;}}
export function InvoiceRequestsPanel(){
 const {user}=useAuth();const {formatCurrency}=useSettings();
 const company=user?.companyId;
 const [recent,setRecent]=useState<Emission[]>([]),[rows,setRows]=useState<Emission[]>([]),[total,setTotal]=useState(0),[page,setPage]=useState(0),[open,setOpen]=useState(false),[loading,setLoading]=useState(true),[historyLoading,setHistoryLoading]=useState(false),[error,setError]=useState(''),[historyError,setHistoryError]=useState('');
 const seq=useRef(0),histSeq=useRef(0);
 const fetchPage=useCallback(async(offset:number,size:number)=>{
  if(!company)throw Error('No se identificó la empresa.');
  const {data,error,count}=await db.from('segurfact_emissions').select('order_id,request_id,document_number,document_type_id,sunat_state,created_at,sunat_event_at,pdf_url,xml_url,cdr_url',{count:'exact'}).eq('company_id',company).eq('status','linked').not('document_number','is',null).not('document_id','is',null).order('created_at',{ascending:false}).order('order_id',{ascending:false}).range(offset,offset+size-1);
  if(error)throw error;
  const docs=(data||[]) as Emission[];
  if(!docs.length)return {docs,count:count||0};
  const [requests,orders]=await Promise.all([
   supabase.from('invoice_requests').select('id,customer_name').eq('company_id',company).in('id',docs.map(d=>d.request_id)),
   supabase.from('orders').select('id,total,tracking_code').eq('company_id',company).in('id',docs.map(d=>d.order_id))
  ]);
  if(requests.error||orders.error)throw requests.error||orders.error;
  const rm=new Map((requests.data||[]).map(r=>[r.id,r])),om=new Map((orders.data||[]).map(o=>[o.id,o]));
  return {count:count||0,docs:docs.map(d=>({...d,customer_name:rm.get(d.request_id)?.customer_name,total:om.get(d.order_id)?.total,tracking_code:om.get(d.order_id)?.tracking_code}))};
 },[company]);
 const refresh=useCallback(async()=>{const n=++seq.current;setLoading(true);setError('');try{const r=await fetchPage(0,5);if(n===seq.current){setRecent(r.docs);setTotal(r.count);}}catch(e){if(n===seq.current){setRecent([]);setTotal(0);setError('No se pudieron consultar los comprobantes. Intenta actualizar.');}}finally{if(n===seq.current)setLoading(false);}},[fetchPage]);
 useEffect(()=>{setRecent([]);setRows([]);setTotal(0);void refresh();const t=window.setInterval(()=>void refresh(),60000);return()=>{seq.current++;histSeq.current++;clearInterval(t);};},[refresh]);
 useEffect(()=>{if(!open)return;const n=++histSeq.current;setHistoryLoading(true);setHistoryError('');setRows([]);fetchPage(page*pageSize,pageSize).then(r=>{if(n===histSeq.current){setRows(r.docs);setTotal(r.count);}}).catch(()=>{if(n===histSeq.current)setHistoryError('No se pudo cargar el historial.');}).finally(()=>{if(n===histSeq.current)setHistoryLoading(false);});return()=>{histSeq.current++;};},[open,page,fetchPage]);
 function documents(items:Emission[]){
  return <div className="space-y-2">{items.map(d=><div key={d.order_id} className="rounded-lg border p-3 flex flex-wrap items-center justify-between gap-3">
   <div className="flex-1 min-w-[150px]"><div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-sm">{d.document_number}</span><Badge variant="secondary">{d.document_type_id==='01'?'Factura':'Boleta'}</Badge></div><p className="text-sm truncate mt-1">{d.customer_name||'Cliente no disponible'}</p><p className="text-xs text-muted-foreground">{date(d.created_at)}{d.tracking_code?' · Pedido '+d.tracking_code:''}</p>{d.sunat_state&&<p className="text-xs text-muted-foreground">Estado SUNAT: {d.sunat_state}</p>}</div>
   <div className="text-right"><p className="font-semibold">{d.total==null?'—':formatCurrency(Number(d.total))}</p><p className="text-xs text-muted-foreground">Total del pedido</p><div className="flex gap-1 flex-wrap justify-end mt-1">{([['PDF',d.pdf_url],['XML',d.xml_url],['CDR',d.cdr_url]] as const).map(([label,url])=>{const safe=safeUrl(url);return safe?<Button key={label} variant="outline" size="sm" asChild><a href={safe} target="_blank" rel="noopener noreferrer">{label}<ExternalLink className="ml-1 w-3 h-3"/></a></Button>:null;})}</div></div>
  </div>)}</div>;
 }
 return <><Card><CardHeader className="pb-3"><div className="flex flex-wrap items-center justify-between gap-2"><CardTitle className="text-base flex items-center gap-2"><FileText className="w-4 h-4"/> Últimos comprobantes emitidos</CardTitle><div className="flex gap-2 items-center"><Badge variant="secondary">{total} registrados</Badge><Button size="icon" variant="ghost" onClick={()=>void refresh()} disabled={loading} aria-label="Actualizar comprobantes"><RefreshCw className={'w-4 h-4 '+(loading?'animate-spin':'')}/></Button><Button size="sm" variant="outline" onClick={()=>{setPage(0);setOpen(true);}}><History className="w-4 h-4 mr-1"/> Historial</Button></div></div><p className="text-xs text-muted-foreground">Facturas y boletas vinculadas a pedidos de INSANMA mediante Segurfact.</p></CardHeader><CardContent>{loading&&!recent.length?<div className="flex justify-center p-4"><Loader2 className="animate-spin w-5 h-5"/></div>:error?<p role="alert" className="text-sm text-destructive">{error}</p>:recent.length?documents(recent):<p className="text-sm text-muted-foreground text-center py-4">No hay comprobantes emitidos registrados.</p>}</CardContent></Card>
 <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Historial de comprobantes emitidos</DialogTitle><DialogDescription>Documentos registrados en INSANMA, ordenados del más reciente al más antiguo.</DialogDescription></DialogHeader>{historyLoading?<div className="flex justify-center p-5"><Loader2 className="animate-spin w-5 h-5"/></div>:historyError?<p role="alert" className="text-destructive text-sm">{historyError}</p>:rows.length?documents(rows):<p className="text-sm text-muted-foreground">No hay documentos en esta página.</p>}<div className="flex items-center justify-between gap-2"><Button variant="outline" size="sm" disabled={page===0||historyLoading} onClick={()=>setPage(p=>p-1)}><ChevronLeft className="w-4 h-4"/>Anterior</Button><span className="text-xs text-muted-foreground">{page+1} / {Math.max(1,Math.ceil(total/pageSize))}</span><Button variant="outline" size="sm" disabled={(page+1)*pageSize>=total||historyLoading} onClick={()=>setPage(p=>p+1)}>Siguiente<ChevronRight className="w-4 h-4"/></Button></div></DialogContent></Dialog></>;
}
