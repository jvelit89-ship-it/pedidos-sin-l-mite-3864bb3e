import {Fragment,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {Navigate} from 'react-router-dom';
import {Users,Wallet,Clock,CheckCircle2,Plus,RefreshCw,Download,UserRound,Calculator,History,ShieldCheck,Search,Trash2,ChevronDown,ChevronRight} from 'lucide-react';
import {useAuth} from '@/contexts/AuthContext';
import {supabase} from '@/integrations/supabase/client';
import {Card,CardContent,CardHeader,CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Badge} from '@/components/ui/badge';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Textarea} from '@/components/ui/textarea';
import {toast} from 'sonner';

type Person={id:string;payroll_parent_id:string|null;source_type:string|null;source_id:string|null;name:string;document:string|null;phone:string|null;email:string|null;address:string|null;emergency_contact:string|null;position:string|null;department:string|null;contract_type:string|null;hired_on:string|null;ended_on:string|null;scheme:string;base_monthly:number|null;frequency:string;bank:string|null;account_reference:string|null;notes:string|null;active:boolean};
type Adjustment={label:string;amount:number};
type CommissionPart={role:string;amount:number};
type Liquidation={id:string;commission_breakdown:CommissionPart[];person_id:string;period:string;period_end:string;scheme:string;base:number;commission:number;commission_source:string;extras:Adjustment[];deductions:Adjustment[];extras_total:number;deductions_total:number;status:string;notes:string|null;approved_at:string|null};
type PaymentRequest={p_id:string;p_liquidation:string;p_salary:number;p_commission:number;p_date:string;p_method:string;p_reference:string|null;p_notes:string|null};
type Payment={id:string;liquidation_id:string;salary_amount:number;commission_amount:number;paid_on:string;method:string;reference:string|null;notes:string|null;voided_at:string|null;void_reason:string|null;created_at:string};
type Legacy={vendedor_id:string;period_start:string;period_end:string;total_amount:number;status:string;paid_at:string|null};
const db=supabase as any;
const schemes:Record<string,string>={unconfigured:'Sin configurar',base:'Sueldo fijo',base_commission:'Sueldo + comisiones',commission:'Solo comisiones',base_extras:'Sueldo + extras',base_commission_extras:'Sueldo + comisiones + extras'};
const frequencies:Record<string,string>={weekly:'Semanal',biweekly:'Quincenal',monthly:'Mensual',other:'Otra'};
const methods:Record<string,string>={cash:'Efectivo',transfer:'Transferencia',yape:'Yape',plin:'Plin',other:'Otro'};
const today=()=>new Date(Date.now()-5*3600000).toISOString().slice(0,10);
const money=(n:number)=>Number(n||0).toLocaleString('es-PE',{style:'currency',currency:'PEN'});
const cents=(n:number)=>Math.round(n*100)/100;
const fmtDate=(d:string|null)=>d?d.slice(0,10).split('-').reverse().join('/'):'—';
const hasCommission=(s:string)=>s.includes('commission');
const net=(l:Liquidation)=>cents(Number(l.base)+Number(l.commission)+Number(l.extras_total)-Number(l.deductions_total));
const grossSalary=(l:Liquidation)=>cents(Math.max(0,Number(l.base)+Number(l.extras_total)-Number(l.deductions_total)));
const grossCommission=(l:Liquidation)=>cents(Math.max(0,Number(l.commission)-Math.max(0,Number(l.deductions_total)-Number(l.base)-Number(l.extras_total))));
const blank=()=>({name:'',document:'',phone:'',email:'',address:'',emergency_contact:'',position:'',department:'',contract_type:'',hired_on:'',ended_on:'',scheme:'unconfigured',base_monthly:'',frequency:'biweekly',bank:'',account_reference:'',notes:'',active:true});
type Form=ReturnType<typeof blank>;
async function rpc(name:string,args:Record<string,unknown>={}){
 const {data,error}=await db.rpc(name,args);
 if(error)throw Error(error.message);
 return data;
}
async function allRows(table:string,company:string,configure?:(q:any)=>any){
 const rows:any[]=[];let cursor:string|undefined;
 while(true){
  let q=db.from(table).select('*').eq('company_id',company).order('id').limit(500);
  if(configure)q=configure(q);if(cursor)q=q.gt('id',cursor);
  const {data,error}=await q;if(error)throw Error(error.message);if(!data?.length)break;
  rows.push(...data);cursor=data[data.length-1].id;
 }
 return rows;
}
function Metric({label,value,note,icon:Icon}:{label:string;value:string|number;note:string;icon:any}){
 return <Card className={label.startsWith('Total pagado')?'min-w-0 bg-primary/5 border-primary/20':'min-w-0 bg-card'}><CardContent className="p-3 sm:p-4 space-y-2"><div className="flex items-start justify-between gap-2"><span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-muted-foreground leading-relaxed">{label}</span><div className="bg-primary/10 text-primary rounded-lg p-2 shrink-0"><Icon className="h-4 w-4"/></div></div><p className="text-lg sm:text-xl 2xl:text-2xl font-bold text-primary tabular-nums break-words">{value}</p><p className="text-xs text-muted-foreground">{note}</p></CardContent></Card>;
}
function Fields({label,children}:{label:string;children:React.ReactNode}){return <div className="space-y-1"><Label>{label}</Label>{children}</div>}
function Adjustments({label,items,setItems}:{label:string;items:Adjustment[];setItems:(v:Adjustment[])=>void}){
 return <div className="space-y-2"><div className="flex justify-between items-center"><Label>{label}</Label><Button variant="outline" size="sm" onClick={()=>setItems([...items,{label:'',amount:0}])}><Plus className="h-3 w-3 mr-1"/> Concepto</Button></div>{items.map((x,i)=><div className="flex gap-2" key={i}><Input className="flex-1" placeholder="Motivo" value={x.label} onChange={e=>setItems(items.map((v,j)=>i===j?{...v,label:e.target.value}:v))}/><Input className="w-28" aria-label="Importe" type="number" min="0" step=".01" value={x.amount} onChange={e=>setItems(items.map((v,j)=>i===j?{...v,amount:Number(e.target.value)}:v))}/><Button variant="ghost" size="icon" aria-label="Eliminar concepto" onClick={()=>setItems(items.filter((_,j)=>i!==j))}><Trash2 className="h-4 w-4"/></Button></div>)}</div>;
}
export default function StaffPayrollPage(){
 const {user}=useAuth();
 const allowed=user?.role==='admin'||user?.role==='superadmin';
 const company=user?.companyId;
 const [month,setMonth]=useState(today().slice(0,7));
 const [half,setHalf]=useState<'month'|'first'|'second'>(()=>Number(today().slice(8))<=15?'first':'second');
 const [people,setPeople]=useState<Person[]>([]);
 const [liquidations,setLiquidations]=useState<Liquidation[]>([]);
 const [payments,setPayments]=useState<Payment[]>([]);
 const [legacy,setLegacy]=useState<Legacy[]>([]);
 const [error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState(false);
 const [search,setSearch]=useState('');
 const [filter,setFilter]=useState('active');
 const [archiveTarget,setArchiveTarget]=useState<Person|null>(null);
 const [view,setView]=useState<'payroll'|'people'>('payroll');
 const [expanded,setExpanded]=useState<Set<string>>(new Set());
 const [selected,setSelected]=useState<Person|null>(null);
 const [editOpen,setEditOpen]=useState(false);
 const [editId,setEditId]=useState<string|null>(null);
 const [form,setForm]=useState<Form>(blank);
 const [liqOpen,setLiqOpen]=useState(false);
 const [draftBase,setDraftBase]=useState('0');
 const [draftCommission,setDraftCommission]=useState('0');
 const [preview,setPreview]=useState<number|null>(null);
 const [parts,setParts]=useState<CommissionPart[]>([]);
 const [pulling,setPulling]=useState(false);
 const previewRequest=useRef(0);
 const [earned,setEarned]=useState<{key:string;values:Record<string,CommissionPart[]>;errors:Record<string,string>;loading:boolean}>({key:'',values:{},errors:{},loading:false});
 const [linkTarget,setLinkTarget]=useState<Person|null>(null);
 const [linkId,setLinkId]=useState('');
 const [previewError,setPreviewError]=useState('');
 const [extras,setExtras]=useState<Adjustment[]>([]);
 const [deductions,setDeductions]=useState<Adjustment[]>([]);
 const [liqNotes,setLiqNotes]=useState('');
 const [payOpen,setPayOpen]=useState(false);
 const [salaryPay,setSalaryPay]=useState('0');
 const [commissionPay,setCommissionPay]=useState('0');
 const [paidOn,setPaidOn]=useState(today());
 const [method,setMethod]=useState('transfer');
 const [reference,setReference]=useState('');
 const [payNotes,setPayNotes]=useState('');
 const [paymentId,setPaymentId]=useState('');
 const [pendingPayment,setPendingPayment]=useState<PaymentRequest|null>(null);
 const [paymentWarning,setPaymentWarning]=useState('');
 const paymentLock=useRef(false);
 const [historyOpen,setHistoryOpen]=useState(false);
 const [voidTarget,setVoidTarget]=useState<Payment|null>(null);
 const [voidReason,setVoidReason]=useState('');
 const request=useRef(0);
 const period=month+(half==='second'?'-16':'-01');
 const nextMonth=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),1)).toISOString().slice(0,10);
 const periodEnd=half==='first'?month+'-16':nextMonth;
 const periodLabel=half==='month'?'Mes completo':half==='first'?'Primera quincena (1–15)':'Segunda quincena (16–fin de mes)';
 const dueDate=new Date(Date.parse(periodEnd)-86400000).toISOString().slice(0,10);
 const validMonth=/^\d{4}-\d{2}$/.test(month)&&month<=today().slice(0,7);
 const load=useCallback(async()=>{
  if(!allowed||!company)return;
  const gen=++request.current;setLoading(true);setError('');
  try{
   await rpc('staff_sync_people');
   const [p,l,ps,old]=await Promise.all([allRows('staff_people',company),allRows('staff_liquidations',company),allRows('staff_payments',company),allRows('commission_payments',company)]);
   if(gen!==request.current)return;
   setPeople(p.sort((a,b)=>a.name.localeCompare(b.name,'es')));
   setLiquidations(l);setPayments(ps);setLegacy(old.filter(x=>x.status==='paid'||x.paid_at));
  }catch(e){if(gen===request.current){setError((e as Error).message);setPeople([]);setLiquidations([]);setPayments([]);setLegacy([]);}}
  finally{if(gen===request.current)setLoading(false);}
 },[allowed,company]);
 useEffect(()=>{void load();return()=>{request.current+=1;};},[load]);
 const earnedKey=period+'|'+periodEnd;
 useEffect(()=>{
  if(!allowed||!company||loading||error||view!=='payroll')return;
  let active=true;
  const targets=people.filter(p=>!p.payroll_parent_id&&p.source_type&&hasCommission(p.scheme)&&(p.active||liquidations.some(l=>l.person_id===p.id&&l.period===period&&l.period_end===periodEnd)));
  setEarned({key:earnedKey,values:{},errors:{},loading:true});
  (async()=>{
   const values:Record<string,CommissionPart[]>={},errors:Record<string,string>={};
   for(let i=0;i<targets.length;i+=3){
    if(!active)return;
    await Promise.all(targets.slice(i,i+3).map(async p=>{try{const result=await rpc('staff_commission_breakdown',{p_person:p.id,p_period:period,p_end:periodEnd});if(!Array.isArray(result)||result.some(x=>!Number.isFinite(Number(x.amount))))throw Error('Respuesta de comisiones inválida');values[p.id]=result;}catch(e){errors[p.id]=(e as Error).message;}}));
    if(active)setEarned({key:earnedKey,values:{...values},errors:{...errors},loading:i+3<targets.length});
   }
   if(active)setEarned({key:earnedKey,values,errors,loading:false});
  })();
  return()=>{active=false;};
 },[allowed,company,loading,error,view,people,liquidations,period,periodEnd,earnedKey]);
 const earnedFor=(p:Person)=>earned.key===earnedKey?earned.values[p.id]:undefined;
 const earnedTotal=(p:Person)=>{const a=earnedFor(p);return a?cents(a.reduce((n,x)=>n+Number(x.amount),0)):null;};
 const current=useMemo(()=>liquidations.filter(l=>l.period===period&&l.period_end===periodEnd),[liquidations,period,periodEnd]);
 const legacyFor=(p:Person,l:Liquidation)=>{
  const sellerIds=people.filter(x=>(x.id===p.id||x.payroll_parent_id===p.id)&&x.source_type==='vendedor').map(x=>x.source_id);
  if(!sellerIds.length)return {amount:0,conflict:false};
  const end=l.period_end;
  const rows=legacy.filter(x=>sellerIds.includes(x.vendedor_id)&&x.period_start<end&&x.period_end>=l.period);
  return {amount:cents(rows.filter(x=>x.period_start>=l.period&&x.period_end<end).reduce((n,x)=>n+Number(x.total_amount),0)),conflict:rows.some(x=>x.period_start<l.period||x.period_end>=end)};
 };
 const balances=(p:Person,l:Liquidation)=>{
  const list=payments.filter(x=>x.liquidation_id===l.id&&!x.voided_at),old=legacyFor(p,l);
  const paidSalary=cents(list.reduce((n,x)=>n+Number(x.salary_amount),0)),paidCommission=cents(list.reduce((n,x)=>n+Number(x.commission_amount),0));
  const salary=cents(Math.max(0,grossSalary(l)-paidSalary)),commission=cents(Math.max(0,grossCommission(l)-paidCommission-old.amount));
  return {salary,commission,paid:cents(paidSalary+paidCommission+old.amount),due:cents(salary+commission),legacy:old.amount,conflict:old.conflict||paidSalary>grossSalary(l)||paidCommission+old.amount>grossCommission(l)};
 };
 const rows=people.filter(p=>!p.payroll_parent_id).map(p=>{const l=current.find(x=>x.person_id===p.id);return {p,l,b:l?balances(p,l):null};});
 const periodRows=rows.filter(({p,l})=>!!l||(half==='month'?p.frequency!=='biweekly':p.frequency==='biweekly'));
 // Read-only monthly consolidation, independent of the selected operational pay period.
 const monthlySummary=useMemo(()=>{
  const start=month+'-01',middle=month+'-16',end=nextMonth;
  const roots=people.filter(p=>!p.payroll_parent_id);
  const byPerson=new Map(roots.map(p=>[p.id,{id:p.id,name:p.name,active:p.active,first:0,second:0,other:0,paid:0,cash:0,due:0,approved:0,conflicts:0,liquidations:0,unapproved:0,firstApproved:false,secondApproved:false,monthlyApproved:false}]));
  const personRoot=new Map(people.map(p=>[p.id,p.payroll_parent_id||p.id]));
  const sellerRoot=new Map(people.filter(p=>p.source_type==='vendedor'&&p.source_id).map(p=>[p.source_id!,p.payroll_parent_id||p.id]));
  const liqMap=new Map(liquidations.map(l=>[l.id,l]));
  const bucket=(a:string,b:string)=>a>=start&&b<=middle?'first':a>=middle&&b<=end?'second':'other';
  const payAmount=(p:Payment)=>Number(p.salary_amount)+Number(p.commission_amount);
  let cash=0,unassigned=0,unknownCash=0,crossMonth=0;
  for(const p of payments){
   if(p.voided_at)continue;
   const l=liqMap.get(p.liquidation_id),r=l?byPerson.get(personRoot.get(l.person_id)||l.person_id):undefined;
   const amount=payAmount(p);
   if(p.paid_on>=start&&p.paid_on<end){cash+=amount;if(r)r.cash+=amount;else unassigned+=amount;}
   if(l&&l.period>=start&&l.period_end<=end&&r){r[bucket(l.period,l.period_end)]+=amount;}
  }
  for(const p of legacy){
   const amount=Number(p.total_amount),r=byPerson.get(sellerRoot.get(p.vendedor_id)||'');
   if(p.paid_at){const stamp=Date.parse(p.paid_at);if(Number.isFinite(stamp)){const day=new Date(stamp-5*3600000).toISOString().slice(0,10);if(day>=start&&day<end){cash+=amount;if(r)r.cash+=amount;else unassigned+=amount;}}}
   else if(p.period_start<end&&p.period_end>=start){unknownCash+=amount;}
   if(p.period_start>=start&&p.period_end<end&&r){const exclusive=new Date(Date.parse(p.period_end+'T00:00:00Z')+86400000).toISOString().slice(0,10);r[bucket(p.period_start,exclusive)]+=amount;}
   else if(p.period_start<end&&p.period_end>=start){crossMonth+=amount;}
  }
  for(const l of liquidations){
   if(l.period<start||l.period_end>end)continue;
   const person=people.find(p=>p.id===l.person_id),r=person?byPerson.get(personRoot.get(person.id)||person.id):undefined;
   if(!person||!r)continue;
   r.liquidations++;
   if(l.status!=='approved'){r.unapproved++;continue;}
   const b=balances(person,l);r.approved+=net(l);
   if(b.conflict){r.conflicts++;continue;}
   r.due+=b.due;
   const k=bucket(l.period,l.period_end);if(k==='first')r.firstApproved=true;else if(k==='second')r.secondApproved=true;else r.monthlyApproved=true;
  }
  const records=Array.from(byPerson.values()).map(r=>({...r,first:cents(r.first),second:cents(r.second),other:cents(r.other),paid:cents(r.first+r.second+r.other),due:cents(r.due),cash:cents(r.cash)})).filter(r=>r.active||r.paid!==0||r.cash!==0||r.liquidations>0);
  const sum=(k:'first'|'second'|'other'|'paid'|'due'|'conflicts')=>cents(records.reduce((n,r)=>n+r[k],0));
  const paidCount=records.filter(r=>(r.monthlyApproved||r.firstApproved&&r.secondApproved)&&r.due===0&&!r.conflicts&&!r.unapproved).length;
  return {records,first:sum('first'),second:sum('second'),other:sum('other'),paid:sum('paid'),due:sum('due'),conflicts:sum('conflicts'),cash:cents(cash),unassigned:cents(unassigned),unknownCash:cents(unknownCash),crossMonth:cents(crossMonth),paidCount,pendingCount:records.filter(r=>r.due>0).length};
 },[people,liquidations,payments,legacy,month,nextMonth]);
 const monthlyById=new Map(monthlySummary.records.map(r=>[r.id,r]));
 const showOther=monthlySummary.other!==0||monthlySummary.records.some(r=>r.other!==0);
 const consolidatedRows=rows.filter(({p,l,b})=>{
  const m=monthlyById.get(p.id);
  const match=[p.name,p.document,p.position,p.department,p.source_type].join(' ').toLowerCase().includes(search.toLowerCase());
  return match&&(filter==='all'||filter==='active'&&p.active||filter==='inactive'&&!p.active||filter==='unconfigured'&&p.active&&p.scheme==='unconfigured'||filter==='pending'&&(half==='month'?(m?.due||0)>0:l?.status==='approved'&&!!b&&b.due>0)||filter==='paid'&&(half==='month'?!!m&&(m.monthlyApproved||m.firstApproved&&m.secondApproved)&&m.due===0&&!m.conflicts&&!m.unapproved:l?.status==='approved'&&!!b&&b.due===0&&!b.conflict));
 });
 const visibleTotals=consolidatedRows.reduce((t,{p})=>{const r=monthlyById.get(p.id);if(r){t.first+=r.first;t.second+=r.second;t.other+=r.other;t.paid+=r.paid;t.due+=r.due;t.conflicts+=r.conflicts;}return t;},{first:0,second:0,other:0,paid:0,due:0,conflicts:0});
 function toggleExpanded(id:string){setExpanded(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else next.add(id);return next;});}
 const selectedPerson=selected?people.find(p=>p.id===selected.id)||selected:null;
 const selectedLiq=selectedPerson?current.find(l=>l.person_id===selectedPerson.id):undefined;
 const selectedBalance=selectedPerson&&selectedLiq?balances(selectedPerson,selectedLiq):null;
 const filtered=(view==='people'?rows:periodRows).filter(({p,l,b})=>{
  const match=[p.name,p.document,p.position,p.department,p.source_type].join(' ').toLowerCase().includes(search.toLowerCase());
  return match&&(filter==='all'||filter==='active'&&p.active||filter==='inactive'&&!p.active||filter==='unconfigured'&&p.active&&p.scheme==='unconfigured'||filter==='pending'&&l?.status==='approved'&&b&&b.due>0||filter==='paid'&&l?.status==='approved'&&b&&b.due===0&&!b.conflict);
 });
 async function changeActive(){
  if(!archiveTarget||busy)return;
  setBusy(true);
  try{
   await rpc('staff_set_active',{p_id:archiveTarget.id,p_active:!archiveTarget.active});
   toast.success(archiveTarget.active?'Personal retirado de la planilla activa':'Personal reincorporado a la planilla');
   setArchiveTarget(null);await load();
  }catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 function edit(p?:Person){
  setEditId(p?.id||null);const f=blank();
  if(p){for(const k of Object.keys(f) as (keyof Form)[]){if(k==='active')f.active=p.active;else if(k==='base_monthly')f.base_monthly=p.base_monthly==null?'':String(Number(p.base_monthly)/(p.frequency==='biweekly'?2:1));else (f as any)[k]=(p as any)[k]??'';}}
  setForm(f);setEditOpen(true);
 }
 async function savePerson(){
  if(!form.name.trim())return toast.error('Indica el nombre');
  if(form.scheme!=='unconfigured'&&form.scheme!=='commission'&&(form.base_monthly===''||Number(form.base_monthly)<0))return toast.error('Indica el sueldo base');
  setBusy(true);try{const data:any={...form,base_monthly:form.scheme==='commission'?0:form.base_monthly===''?null:cents(Number(form.base_monthly)*(form.frequency==='biweekly'?2:1)),hired_on:form.hired_on||null,ended_on:form.ended_on||null};await rpc('staff_save_person',{p_id:editId,p_data:data});setEditOpen(false);await load();toast.success('Ficha de personal guardada');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 async function openLiquidation(p:Person,l?:Liquidation){
  if(p.scheme!=='commission'&&p.base_monthly==null){edit(p);toast.info('Configura el sueldo fijo pactado antes de liquidar');return;}
  if(!p.active&&!l){toast.error('Reincorpora al trabajador antes de crear una nueva liquidación');return;}
  if(p.scheme==='unconfigured'){edit(p);toast.info('Configura primero la modalidad de remuneración');return;}
  setSelected(p);setDraftBase(String(l?.base??cents(Number(p.base_monthly??0)/(half==='month'?1:2))));setDraftCommission(String(l?.commission??0));setExtras(l?.extras||[]);setDeductions(l?.deductions||[]);setLiqNotes(l?.notes||'');previewRequest.current++;setPreview(null);setParts([]);setPreviewError('');setPulling(false);setLiqOpen(true);
  if(hasCommission(p.scheme)&&p.source_type){
   await pullCommissions(p);
  }
 }
 async function pullCommissions(p:Person){
  const n=++previewRequest.current;setPulling(true);setPreview(null);setParts([]);setPreviewError('');
  try{const rows:CommissionPart[]=await rpc('staff_commission_breakdown',{p_person:p.id,p_period:period,p_end:periodEnd});if(!Array.isArray(rows)||rows.some(x=>!Number.isFinite(Number(x.amount))))throw Error('Respuesta de comisiones inválida');if(n!==previewRequest.current)return;setParts(rows);setPreview(cents(rows.reduce((sum,x)=>sum+Number(x.amount),0)));setEarned(prev=>prev.key!==earnedKey?prev:{...prev,values:{...prev.values,[p.id]:rows},errors:Object.fromEntries(Object.entries(prev.errors).filter(([id])=>id!==p.id))});}catch(e){if(n===previewRequest.current)setPreviewError((e as Error).message);}finally{if(n===previewRequest.current)setPulling(false);}
 }
 async function linkProfile(){
  if(!linkTarget||!linkId||busy)return;setBusy(true);
  try{await rpc('staff_link_profile',{p_person:linkTarget.id,p_profile:linkId});setLinkTarget(null);setLinkId('');await load();toast.success('Perfiles vinculados en una sola ficha');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 async function saveLiquidation(approve:boolean){
  if(!selectedPerson||pulling||previewError||draftTotal==null)return;
  setBusy(true);try{await rpc('staff_save_period_liquidation',{p_person:selectedPerson.id,p_period:period,p_end:periodEnd,p_base:selectedPerson.scheme==='commission'?0:Number(draftBase),p_manual_commission:Number(draftCommission),p_extras:extras,p_deductions:deductions,p_notes:liqNotes||null,p_approve:approve});setLiqOpen(false);await load();toast.success(approve?'Liquidación aprobada':'Borrador guardado');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 function openPayment(p:Person,l:Liquidation){
  const b=balances(p,l);if(b.conflict)return toast.error('Primero concilia las comisiones ya pagadas');
  setSelected(p);setSalaryPay(String(b.salary));setCommissionPay(String(b.commission));setPaidOn(today());setMethod('transfer');setReference('');setPayNotes('');setPaymentId(crypto.randomUUID());setPendingPayment(null);setPaymentWarning('');setPayOpen(true);
 }
 async function findRecordedPayment(args:PaymentRequest):Promise<Payment|null>{
  // A lost HTTP response does not imply that the database transaction failed.
  const {data,error}=await db.from('staff_payments').select('id,liquidation_id,salary_amount,commission_amount,paid_on,method,reference,notes,voided_at,void_reason,created_at').eq('company_id',company).eq('id',args.p_id).maybeSingle();
  if(error)throw Error(error.message);
  if(!data)return null;
  if(data.voided_at||data.liquidation_id!==args.p_liquidation||Number(data.salary_amount)!==args.p_salary||Number(data.commission_amount)!==args.p_commission||data.paid_on!==args.p_date||data.method!==args.p_method||(data.reference??null)!==args.p_reference||(data.notes??null)!==args.p_notes)throw Error('El identificador corresponde a un registro distinto o anulado. Revisa el historial.');
  return data as Payment;
 }
 async function finishPayment(record?:Payment){
  if(record)setPayments(prev=>[...prev.filter(p=>p.id!==record.id),record]);
  setPendingPayment(null);setPaymentWarning('');setPayOpen(false);
  toast.success('Pago registrado y confirmado. No se realizó transferencia bancaria.');
  await load();
 }
 async function savePayment(){
  if(paymentLock.current||!company||!selectedLiq||!paymentId)return;
  const args:PaymentRequest=pendingPayment||{p_id:paymentId,p_liquidation:selectedLiq.id,p_salary:Number(salaryPay),p_commission:Number(commissionPay),p_date:paidOn,p_method:method,p_reference:reference||null,p_notes:payNotes||null};
  if(!Number.isFinite(args.p_salary)||!Number.isFinite(args.p_commission)||args.p_salary<0||args.p_commission<0||args.p_salary+args.p_commission<=0)return toast.error('Indica importes válidos mayores a cero');
  paymentLock.current=true;setBusy(true);setPaymentWarning('');
  try{
   if(pendingPayment){
    // Never re-submit with a new id. First check whether the original committed.
    try{const found=await findRecordedPayment(args);if(found){await finishPayment(found);return;}}
    catch{setPaymentWarning('No se pudo consultar el pago. No vuelvas a transferir dinero. Verifica nuevamente cuando se restablezca la conexión.');return;}
   }
   let failure='No se recibió confirmación del servidor';let definite=false;
   try{
    const {data,error,status}=await db.rpc('staff_record_payment',args);
    if(!error&&data){const record=Array.isArray(data)?data[0]:data;if(record?.id===args.p_id){await finishPayment(record);return;}}
    if(error){failure=error.message||failure;definite=Number(status)>=400&&Number(status)<500&&![408,429].includes(Number(status));}
   }catch(e){failure=(e as Error).message||failure;}
   try{
    const found=await findRecordedPayment(args);
    if(found){await finishPayment(found);return;}
    if(definite&&!pendingPayment){setPendingPayment(null);toast.error(failure);return;}
   }catch{/* Keep the exact request and id until confirmation is available. */}
   setPendingPayment(args);
   setPaymentWarning('No se recibió la confirmación del pago. Puede haberse guardado correctamente. Usa Verificar / reintentar: se conservará el mismo identificador para evitar duplicados. No realices otra transferencia.');
  }finally{paymentLock.current=false;setBusy(false);}
 }
 async function voidPayment(){
  if(!voidTarget)return;
  setBusy(true);try{await rpc('staff_void_payment',{p_id:voidTarget.id,p_reason:voidReason});setVoidTarget(null);setVoidReason('');await load();toast.success('Registro de pago anulado; no se devolvió dinero');}catch(e){toast.error((e as Error).message);}finally{setBusy(false);}
 }
 async function exportReport(){
  try{
   const ExcelJS=await import('exceljs');const wb=new ExcelJS.Workbook();
   const sh=wb.addWorksheet('Liquidaciones');sh.addRow(['Período',month,periodLabel]);sh.addRow(['Personal','Cargo','Modalidad','Estado','Base S/','Comisión S/','Extras S/','Descuentos S/','Neto S/','Pagado S/','Pendiente S/']);
   filtered.forEach(({p,l,b})=>sh.addRow([p.name,p.position,schemes[p.scheme],l?(b?.conflict?'Conciliar':l.status==='approved'?'Aprobada':'Borrador'):'Sin liquidar',l?Number(l.base):null,l?Number(l.commission):null,l?Number(l.extras_total):null,l?Number(l.deductions_total):null,l?net(l):null,b&&!b.conflict?b.paid:null,l?.status==='approved'&&!b?.conflict?b?.due:null]));
   const pay=wb.addWorksheet('Pagos del mes');pay.addRow(['Fecha','Personal','Período liquidado','Base / extras S/','Comisión S/','Método','Referencia','Estado']);
   payments.filter(p=>p.paid_on.slice(0,7)===month).sort((a,b)=>a.paid_on.localeCompare(b.paid_on)).forEach(p=>{const l=liquidations.find(l=>l.id===p.liquidation_id);pay.addRow([p.paid_on,people.find(x=>x.id===l?.person_id)?.name,l?.period,Number(p.salary_amount),Number(p.commission_amount),methods[p.method],p.reference,p.voided_at?'Anulado':'Registrado']);});
   const summary=wb.addWorksheet('Resumen mensual');summary.addRow(['Personal','Estado','1ª quincena pagada','2ª quincena pagada','Otros períodos del mes','Total percibido del mes','Desembolso por fecha de pago','Pendiente aprobado','Observación']);
   monthlySummary.records.forEach(r=>summary.addRow([r.name,r.active?'Activo':'Retirado',r.first,r.second,r.other,r.paid,r.cash,r.conflicts?null:r.due,r.conflicts?'Conciliar':r.unapproved?'Borradores pendientes':r.liquidations===0?'Sin liquidación':'']));
   summary.addRow(['TOTAL','',monthlySummary.first,monthlySummary.second,monthlySummary.other,monthlySummary.paid,monthlySummary.cash,monthlySummary.due,monthlySummary.conflicts?'Pendiente parcial: conflictos excluidos':'']);
   wb.eachSheet(sheet=>{sheet.getRow(sheet.name==='Liquidaciones'?2:1).font={bold:true};sheet.columns.forEach(c=>c.width=22);});const b=await wb.xlsx.writeBuffer();const u=URL.createObjectURL(new Blob([b],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const a=document.createElement('a');a.href=u;a.download='personal-pagos-'+month+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
  }catch{toast.error('No se pudo exportar el reporte');}
 }
 const draftCo=selectedPerson&&hasCommission(selectedPerson.scheme)?(selectedPerson.source_type?preview:Number(draftCommission)):0;
 const draftTotal=draftCo==null?null:cents(Number(selectedPerson?.scheme==='commission'?0:draftBase)+draftCo+extras.reduce((n,x)=>n+x.amount,0)-deductions.reduce((n,x)=>n+x.amount,0));
 if(!allowed)return <Navigate to="/dashboard" replace/>;
 return <div className="p-4 md:p-6 space-y-5">
  <div className="flex flex-wrap gap-3 justify-between items-center"><div><p className="text-xs font-semibold text-primary uppercase tracking-wider">Administración · Recursos humanos</p><h1 className="text-2xl font-bold tracking-tight flex gap-2 items-center"><Users className="h-6 w-6 text-primary"/> Personal y pagos</h1><p className="text-sm text-muted-foreground">Fichas de personal, remuneraciones, liquidaciones y pagos registrados.</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={()=>void load()} disabled={loading||busy}><RefreshCw className={'h-4 w-4 mr-2 '+(loading?'animate-spin':'')}/> Actualizar</Button><Button onClick={()=>edit()} disabled={busy}><Plus className="h-4 w-4 mr-2"/> Nuevo personal</Button></div></div>
  {!company&&<p className="text-sm text-destructive">Selecciona una empresa activa.</p>}{error&&<p className="text-sm text-destructive">No se pudo verificar la información: {error}</p>}
  {view==='payroll'&&<Card className="overflow-hidden"><CardHeader className="bg-primary/5 border-b border-primary/20 p-4 sm:p-5"><div className="flex items-center gap-3"><div className="bg-primary/10 rounded-lg p-2.5 text-primary"><Wallet className="h-5 w-5"/></div><CardTitle className="text-base sm:text-lg">Resumen mensual de remuneraciones</CardTitle></div><p className="text-xs text-muted-foreground">{new Date(month+'-01T12:00:00Z').toLocaleDateString('es-PE',{month:'long',year:'numeric',timeZone:'America/Lima'})} · Incluye todo el personal con movimientos, incluso retirados. Independiente de la quincena seleccionada.</p></CardHeader><CardContent className="p-4 sm:p-5 space-y-3">
   <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-3">
    <Metric label="Total pagado del mes liquidado" value={loading||error?'—':money(monthlySummary.paid)} note="Ambas quincenas, sin importar fecha de pago" icon={Wallet}/>
    <Metric label="1ª quincena pagada" value={loading||error?'—':money(monthlySummary.first)} note="Período del 1 al 15" icon={CheckCircle2}/>
    <Metric label="2ª quincena pagada" value={loading||error?'—':money(monthlySummary.second)} note="Período del 16 al cierre" icon={CheckCircle2}/>
    <Metric label="Pendiente mensual aprobado" value={loading||error?'—':money(monthlySummary.due)} note={monthlySummary.conflicts?'Excluye casos por conciliar':'No incluye períodos sin liquidar'} icon={Clock}/>
    <Metric label="Personal activo" value={loading||error?'—':people.filter(p=>p.active&&!p.payroll_parent_id).length} note="Trabajadores en planilla activa" icon={Users}/>
   </div>
   {!loading&&!error&&<><p className="text-xs text-muted-foreground">{monthlySummary.paidCount} con liquidación mensual completa pagada · {monthlySummary.pendingCount} con saldo aprobado pendiente. {monthlySummary.other>0?'Otros períodos del mes: '+money(monthlySummary.other)+'. ':''}Los pagos anulados no se suman.</p>
   {(monthlySummary.conflicts>0||monthlySummary.crossMonth!==0||monthlySummary.unknownCash!==0||monthlySummary.unassigned!==0)&&<p className="text-xs text-amber-700 dark:text-amber-400">Revisión: {monthlySummary.conflicts} liquidaciones con conflicto; {money(monthlySummary.crossMonth)} de comisiones antiguas sin asignación inequívoca al mes; {money(monthlySummary.unknownCash)} sin fecha de pago verificable; {money(monthlySummary.unassigned)} de desembolsos sin ficha vinculada. No se atribuyen importes ambiguos a una quincena.</p>}
   </>}
  </CardContent></Card>}
  <Card className="overflow-hidden"><CardHeader className="bg-muted/30 border-b p-4"><CardTitle className="text-base flex items-center gap-2"><Search className="w-5 h-5 text-primary"/> Consulta y filtros de planilla</CardTitle><p className="text-xs text-muted-foreground">Selecciona el mes, la quincena y el personal.</p></CardHeader><CardContent className="p-4 space-y-3"><div className="flex flex-wrap gap-2"><Button variant={view==='payroll'?'default':'outline'} onClick={()=>setView('payroll')}><Wallet className="h-4 w-4 mr-2"/> Liquidaciones y pagos</Button><Button variant={view==='people'?'default':'outline'} onClick={()=>setView('people')}><UserRound className="h-4 w-4 mr-2"/> Fichas de personal</Button></div><div className="flex flex-wrap gap-3 items-end"><div><Label>Mes</Label><Input type="month" value={month} max={today().slice(0,7)} onChange={e=>{if(e.target.value&&e.target.value<=today().slice(0,7))setMonth(e.target.value)}}/></div><div><Label>Período de liquidación</Label><select className="h-10 rounded-md border bg-background px-3 text-sm" value={half} onChange={e=>setHalf(e.target.value as 'month'|'first'|'second')}><option value="first">1ª quincena (1–15)</option><option value="second">2ª quincena (16–fin)</option><option value="month">Mes completo</option></select></div><div className="flex-1 min-w-[180px]"><Label>Buscar personal</Label><div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><Input className="pl-9" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nombre, DNI o cargo"/></div></div><div><Label>Estado</Label><select className="h-10 rounded-md border bg-background px-3 text-sm w-full" value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Personal activo</option><option value="inactive">Retirados de planilla</option><option value="all">Todos (incluye retirados)</option><option value="unconfigured">Sin configurar</option><option value="pending">Saldo pendiente</option><option value="paid">Pagados</option></select></div><Button variant="outline" disabled={loading||!!error||!validMonth} onClick={exportReport}><Download className="h-4 w-4 mr-2"/> Excel</Button></div><div className="flex flex-wrap gap-2 items-center"><Button size="sm" variant={filter==='active'?'default':'outline'} onClick={()=>setFilter('active')}>Personal activo ({people.filter(p=>p.active).length})</Button><Button size="sm" variant={filter==='inactive'?'default':'outline'} onClick={()=>setFilter('inactive')}>Retirados ({people.filter(p=>!p.active&&!p.payroll_parent_id).length})</Button></div><p className="text-xs text-muted-foreground">Los retirados no aparecen en la planilla activa. Sus pagos y obligaciones históricas se conservan en los totales del período.</p><p className="text-xs text-muted-foreground">Soles · Pago previsto: {fmtDate(dueDate)}. Primera quincena: día 15; segunda: último día del mes. El mes completo queda disponible para consultar liquidaciones mensuales anteriores.</p></CardContent></Card>
  {view==='payroll'&&!loading&&!error&&<Card className="overflow-hidden">
    <CardHeader className="bg-muted/30 border-b p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><CardTitle className="text-base sm:text-lg flex items-center gap-2"><Calculator className="w-5 h-5 text-primary"/> Resumen consolidado de personal y pagos</CardTitle><p className="text-xs text-muted-foreground mt-1">Importes pagados por quincena y comisiones generadas en el período seleccionado, incluso antes de liquidar. Las comisiones acumuladas no son pagos.</p></div><Button size="sm" variant="outline" onClick={()=>setExpanded(expanded.size?new Set():new Set(consolidatedRows.map(r=>r.p.id)))}>{expanded.size?'Contraer detalles':'Expandir detalles'}</Button></div></CardHeader>
    <CardContent className="p-0 overflow-x-auto">
     <table className="w-full min-w-[940px] text-sm">
      <thead className="bg-primary/5 text-xs text-muted-foreground text-left"><tr>
       <th className="p-3 w-[22%]">Personal / modalidad</th><th className="p-3 text-right whitespace-nowrap">1ª quincena</th><th className="p-3 text-right whitespace-nowrap">2ª quincena</th>{showOther&&<th className="p-3 text-right">Otros</th>}<th className="p-3 text-right whitespace-nowrap">Total mensual</th><th className="p-3 text-right">Pendiente mes</th><th className="p-3 text-right">Comisión generada <span className="font-normal block">{half==='first'?'1ª quincena':half==='second'?'2ª quincena':'Mes completo'}</span></th><th className="p-3">Estado del período</th><th className="p-3">Acciones · {half==='first'?'1ª quincena':half==='second'?'2ª quincena':'mes completo'}</th>
      </tr></thead>
      <tbody>{consolidatedRows.map(({p,l,b})=>{
       const m=monthlyById.get(p.id),open=expanded.has(p.id),generated=earnedTotal(p);
       const canLiquidate=!!l||(p.active&&(half==='month'?p.frequency!=='biweekly':p.frequency==='biweekly'));
       const state=b?.conflict?'Conciliar':l?(l.status==='draft'?'Borrador':b?.due===0?'Pagado':b?.paid?'Parcial':'Pendiente'):p.scheme==='unconfigured'?'Sin configurar':canLiquidate?'Sin liquidar':'No aplica';
       const details=[{label:'Primera quincena · 1–15',start:month+'-01',end:month+'-16',kind:'first'},{label:'Segunda quincena · 16–fin',start:month+'-16',end:nextMonth,kind:'second'}];
       const historical=liquidations.find(x=>x.person_id===p.id&&x.period===month+'-01'&&x.period_end===nextMonth);
       if(historical||p.frequency!=='biweekly')details.push({label:'Mes completo',start:month+'-01',end:nextMonth,kind:'month'});
       return <Fragment key={p.id}>
        <tr className="border-t hover:bg-primary/5 transition-colors">
         <td className="p-3"><div className="flex gap-2 items-start"><Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-expanded={open} aria-label={(open?'Contraer ':'Expandir ')+p.name} onClick={()=>toggleExpanded(p.id)}>{open?<ChevronDown className="h-4 w-4"/>:<ChevronRight className="h-4 w-4"/>}</Button><div><button className="font-semibold text-primary text-left hover:underline" onClick={()=>edit(p)}>{p.name}</button><p className="text-xs text-muted-foreground">{p.position||'Cargo sin definir'}{!p.active?' · Retirado':''}</p><p className="text-xs text-muted-foreground">{schemes[p.scheme]||p.scheme}</p></div></div></td>
         <td className="p-3 text-right tabular-nums whitespace-nowrap">{money(m?.first||0)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{money(m?.second||0)}</td>{showOther&&<td className="p-3 text-right tabular-nums">{m?.other?money(m.other):'—'}</td>}<td className="p-3 text-right font-semibold tabular-nums whitespace-nowrap">{money(m?.paid||0)}</td><td className="p-3 text-right tabular-nums whitespace-nowrap">{m?.conflicts?'Conciliar':money(m?.due||0)}</td>
         <td className="p-3 text-right tabular-nums whitespace-nowrap">{hasCommission(p.scheme)&&p.source_type?<>{generated!==null?<><strong className="text-primary">{money(generated)}</strong>{earnedFor(p)?.map(x=><p key={x.role} className="text-xs text-muted-foreground">{x.role==='vendedor'?'Ventas':x.role==='repartidor'?'Reparto':'Producción'}: {money(x.amount)}</p>)}{l&&cents(generated-Number(l.commission))!==0&&<p className="text-xs text-amber-700 dark:text-amber-400">Liquidado: {money(l.commission)}</p>}</>:<span className="text-xs text-muted-foreground">{earned.key===earnedKey&&earned.errors[p.id]?'Error al consultar':earned.loading||earned.key!==earnedKey?'Consultando…':'—'}</span>}</>:l&&hasCommission(p.scheme)?money(l.commission):'—'}</td>
         <td className="p-3"><Badge variant={state==='Conciliar'?'destructive':'outline'}>{state}</Badge></td>
         <td className="p-3"><div className="flex flex-wrap items-center gap-1">
          {canLiquidate&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void openLiquidation(p,l)}><Calculator className="h-3.5 w-3.5 mr-1"/>{l?'Editar':'Liquidar'}</Button>}
          {l?.status==='approved'&&b&&b.due>0&&!b.conflict&&<Button size="sm" disabled={busy} onClick={()=>openPayment(p,l)}>Registrar pago</Button>}
          <Button size="sm" variant="ghost" title="Historial" aria-label={'Historial de '+p.name} onClick={()=>{setSelected(p);setHistoryOpen(true);}}><History className="h-4 w-4"/></Button>
          <Button size="sm" variant="outline" disabled={busy} className={p.active?'text-destructive hover:text-destructive':''} onClick={()=>setArchiveTarget(p)}>{p.active?<><Trash2 className="h-3.5 w-3.5 mr-1"/>Retirar</>:<>Reincorporar</>}</Button>
         </div></td>
        </tr>
        {open&&<tr className="border-t bg-primary/5"><td colSpan={showOther?9:8} className="p-4"><div className="grid gap-3 md:grid-cols-2">
         {details.map(d=>{const item=liquidations.find(x=>x.person_id===p.id&&x.period===d.start&&x.period_end===d.end),balance=item?balances(p,item):null;const isCurrent=d.kind===half;const applicable=!!item||(d.kind==='month'?p.frequency!=='biweekly':p.frequency==='biweekly');return <div key={d.kind} className={'rounded-lg border bg-background p-4 space-y-2 '+(isCurrent?'ring-1 ring-primary/40':'')}><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">{d.label}</strong><Badge variant={balance?.conflict?'destructive':'outline'}>{balance?.conflict?'Conciliar':item?(item.status==='draft'?'Borrador':balance?.due===0?'Pagado':balance?.paid?'Parcial':'Pendiente'):applicable?'Sin liquidar':'No aplica'}</Badge></div>
          {item&&balance?<><div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs"><span>Sueldo base</span><span className="text-right tabular-nums">{money(item.base)}</span><span>Comisiones</span><span className="text-right tabular-nums">{money(item.commission)}</span>{item.commission_breakdown?.map(c=><Fragment key={c.role}><span className="pl-2 text-muted-foreground">{c.role==='vendedor'?'Ventas':c.role==='repartidor'?'Reparto':'Producción'}</span><span className="text-right text-muted-foreground tabular-nums">{money(c.amount)}</span></Fragment>)}<span>Extras</span><span className="text-right tabular-nums">{money(item.extras_total)}</span><span>Descuentos</span><span className="text-right tabular-nums">{money(item.deductions_total)}</span></div><div className="border-t pt-2 grid grid-cols-2 gap-y-1 text-sm"><strong>Neto</strong><strong className="text-right">{money(net(item))}</strong><span>Pagado</span><span className="text-right">{balance.conflict?'Conciliar':money(balance.paid)}</span><span>Pendiente aprobado</span><span className="text-right">{item.status==='approved'&&!balance.conflict?money(balance.due):'—'}</span></div></>:<p className="text-xs text-muted-foreground">{applicable?'Todavía no hay liquidación guardada.':'Este período no corresponde a su frecuencia de pago.'}</p>}
          {isCurrent&&applicable&&hasCommission(p.scheme)&&p.source_type&&<div className="border-t pt-2 space-y-1 text-xs"><div className="flex justify-between"><span>Comisión generada (actual)</span><strong>{generated===null?'Sin verificar':money(generated)}</strong></div>{earnedFor(p)?.map(c=><div key={c.role} className="flex justify-between text-muted-foreground"><span>{c.role==='vendedor'?'Ventas':c.role==='repartidor'?'Reparto':'Producción'}</span><span>{money(c.amount)}</span></div>)}{!item&&<p className="text-muted-foreground">Importe informativo; aún no aprobado ni pagado.</p>}</div>}
          {applicable&&(item||p.active)&&<div className="pt-1">{isCurrent?<span className="text-xs text-primary">Período seleccionado · acciones disponibles en la fila</span>:<Button variant="outline" size="sm" onClick={()=>setHalf(d.kind as 'first'|'second'|'month')}>Seleccionar este período</Button>}</div>}
         </div>;})}
        </div></td></tr>}
       </Fragment>;
      })}</tbody>
      <tfoot className="border-t bg-muted/50 font-semibold"><tr><td className="p-3">Total mostrado ({consolidatedRows.length})</td><td className="p-3 text-right whitespace-nowrap">{money(cents(visibleTotals.first))}</td><td className="p-3 text-right whitespace-nowrap">{money(cents(visibleTotals.second))}</td>{showOther&&<td className="p-3 text-right">{money(cents(visibleTotals.other))}</td>}<td className="p-3 text-right whitespace-nowrap">{money(cents(visibleTotals.paid))}</td><td className="p-3 text-right whitespace-nowrap">{money(cents(visibleTotals.due))}{visibleTotals.conflicts>0&&<p className="text-xs font-normal text-muted-foreground">Excluye conflictos</p>}</td><td className="p-3 text-right whitespace-nowrap">{consolidatedRows.some(({p})=>p.active&&hasCommission(p.scheme)&&p.source_type&&earnedTotal(p)===null)?'—':money(cents(consolidatedRows.reduce((sum,{p})=>sum+(earnedTotal(p)??0),0)))}</td><td colSpan={2}/></tr></tfoot>
     </table>
     {!consolidatedRows.length&&<p className="p-6 text-sm text-muted-foreground text-center">No hay personal para estos filtros.</p>}
    </CardContent>
  </Card>}
  {loading?<Card><CardContent className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground"><RefreshCw className="w-5 h-5 text-primary animate-spin"/> Consultando personal y liquidaciones...</CardContent></Card>:!error&&view==='people'&&<Card className="overflow-hidden"><CardHeader className="bg-muted/30 border-b p-4"><CardTitle className="text-base flex items-center gap-2"><UserRound className="w-5 h-5 text-primary"/> Fichas de personal</CardTitle><p className="text-xs text-muted-foreground">Datos laborales, modalidades y remuneraciones pactadas.</p></CardHeader><CardContent className="p-0 overflow-x-auto"><table className="w-full text-sm min-w-[850px]"><thead className="bg-primary/5 text-left text-xs text-muted-foreground"><tr><th className="p-3">Personal</th><th className="p-3">Modalidad</th>{view==='payroll'?<><th className="p-3 text-right">Base</th><th className="p-3 text-right">Comisión</th><th className="p-3 text-right">Neto</th><th className="p-3 text-right">Pagado</th><th className="p-3 text-right">Pendiente</th></>:<><th className="p-3">Contacto</th><th className="p-3">Ingreso / contrato</th><th className="p-3">Frecuencia</th><th className="p-3 text-right">Base pactada</th></>}<th className="p-3">Estado</th><th className="p-3">Acciones</th></tr></thead><tbody>{filtered.map(({p,l,b})=><tr key={p.id} className="border-t hover:bg-primary/5 transition-colors"><td className="p-3"><button className="font-semibold text-primary text-left hover:underline" onClick={()=>edit(p)}>{p.name}</button><p className="text-xs text-muted-foreground">{p.position||'Cargo sin definir'}{people.some(x=>x.payroll_parent_id===p.id)?' · Múltiples funciones':p.source_type?' · Vinculado':''}{!p.active?' · Retirado':''}</p></td><td className="p-3">{schemes[p.scheme]||p.scheme}</td>{view==='payroll'?<><td className="p-3 text-right">{l?money(l.base):p.base_monthly!=null?money(Number(p.base_monthly)/(half==='month'?1:2)):'—'}</td><td className="p-3 text-right">{l?money(l.commission):'—'}{l?.commission_breakdown?.map(x=><p className="text-xs text-muted-foreground" key={x.role}>{x.role}: {money(x.amount)}</p>)}</td><td className="p-3 text-right font-medium">{l?money(net(l)):'—'}</td><td className="p-3 text-right">{b&&!b.conflict?money(b.paid):'—'}</td><td className="p-3 text-right font-semibold">{l?.status==='approved'&&b&&!b.conflict?money(b.due):'—'}</td></>:<><td className="p-3"><p>{p.phone||'—'}</p><p className="text-xs text-muted-foreground">{p.email}</p></td><td className="p-3">{fmtDate(p.hired_on)}<p className="text-xs text-muted-foreground">{p.contract_type||'Sin definir'}</p></td><td className="p-3">{frequencies[p.frequency]}</td><td className="p-3 text-right">{p.base_monthly!=null?money(Number(p.base_monthly)/(p.frequency==='biweekly'?2:1)):'—'}<p className="text-xs text-muted-foreground">{p.frequency==='biweekly'?'Por quincena':'Por mes'}</p></td></>}<td className="p-3"><Badge variant={b?.conflict?'destructive':'outline'}>{view==='people'?(p.active?'Activo':'Inactivo'):p.scheme==='unconfigured'?'Sin configurar':b?.conflict?'Conciliar':!l?'Sin liquidar':l.status==='draft'?'Borrador':b?.due===0?'Pagado':b?.paid?'Parcial':'Pendiente'}</Badge></td><td className="p-3"><div className="flex flex-wrap gap-1">{view==='payroll'?<><Button size="sm" variant="outline" disabled={!p.active&&!l} onClick={()=>void openLiquidation(p,l)}><Calculator className="h-3.5 w-3.5 mr-1"/> {l?'Editar':'Liquidar'}</Button>{l?.status==='approved'&&b&&b.due>0&&!b.conflict&&<Button size="sm" onClick={()=>openPayment(p,l)}>Registrar pago</Button>}</>:<><Button size="sm" variant="outline" onClick={()=>edit(p)}>Editar ficha</Button>{p.active&&p.source_type&&<Button size="sm" variant="outline" onClick={()=>{setLinkTarget(p);setLinkId('');}}>Vincular perfil</Button>}</>}<Button size="sm" variant="ghost" onClick={()=>{setSelected(p);setHistoryOpen(true);}}><History className="h-4 w-4"/></Button><Button size="sm" variant="outline" disabled={busy} className={p.active?'text-destructive hover:text-destructive':''} onClick={()=>setArchiveTarget(p)}>{p.active?<><Trash2 className="h-3.5 w-3.5 mr-1"/> Retirar de planilla</>:<>Reincorporar</>}</Button></div></td></tr>)}</tbody></table>{!filtered.length&&<p className="p-6 text-sm text-muted-foreground text-center">No hay personal para estos filtros.</p>}</CardContent></Card>}
  <div className="flex gap-2 items-start text-xs text-muted-foreground"><ShieldCheck className="w-4 h-4 shrink-0"/><p>Registro interno administrativo, no planilla electrónica ni cálculo automático de beneficios legales. Las comisiones vinculadas se recalculan al liquidar con las tarifas de productos vigentes. Los pagos se registran, no se ejecutan transferencias.</p></div>
  <Dialog open={!!linkTarget} onOpenChange={v=>{if(!v&&!busy)setLinkTarget(null);}}><DialogContent><DialogHeader><DialogTitle>Vincular otra función</DialogTitle><DialogDescription>Selecciona únicamente otro perfil operativo de la misma persona. Sus comisiones se sumarán a esta ficha; el perfil secundario dejará de aparecer en planilla. Si existen liquidaciones previas, se requiere conciliación antes de vincular.</DialogDescription></DialogHeader><p className="font-semibold">{linkTarget?.name}</p><select className="h-10 w-full border rounded-md bg-background px-3 text-sm" value={linkId} onChange={e=>setLinkId(e.target.value)}><option value="">Seleccionar perfil</option>{people.filter(p=>p.id!==linkTarget?.id&&p.active&&p.source_type&&!p.payroll_parent_id).map(p=><option key={p.id} value={p.id}>{p.name} · {p.source_type}</option>)}</select><Button disabled={busy||!linkId} onClick={linkProfile}>Confirmar vínculo</Button></DialogContent></Dialog>
  <Dialog open={!!archiveTarget} onOpenChange={v=>{if(!v&&!busy)setArchiveTarget(null);}}><DialogContent><DialogHeader><DialogTitle>{archiveTarget?.active?'Retirar de la planilla':'Reincorporar a la planilla'}</DialogTitle><DialogDescription>{archiveTarget?.active?'Dejará de aparecer en la planilla activa. Sus liquidaciones, pagos, comisiones y cuentas operativas se conservan. Podrás reincorporarlo desde Retirados.':'Volverá a aparecer en la planilla activa. No se crean pagos ni liquidaciones automáticamente.'}</DialogDescription></DialogHeader><p className="font-semibold">{archiveTarget?.name}</p><div className="flex justify-end gap-2"><Button variant="outline" disabled={busy} onClick={()=>setArchiveTarget(null)}>Cancelar</Button><Button variant={archiveTarget?.active?'destructive':'default'} disabled={busy} onClick={()=>void changeActive()}>{archiveTarget?.active?'Confirmar retiro':'Reincorporar'}</Button></div></DialogContent></Dialog>
  <Dialog open={editOpen} onOpenChange={v=>{if(!busy)setEditOpen(v);}}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{editId?'Ficha de personal':'Nuevo personal'}</DialogTitle><DialogDescription>Datos contractuales y remuneración según frecuencia. Los campos desconocidos se pueden completar después.</DialogDescription></DialogHeader><div className="grid sm:grid-cols-2 gap-3">{([['name','Nombre completo'],['document','DNI / CE'],['phone','Teléfono'],['email','Correo'],['address','Dirección'],['emergency_contact','Contacto de emergencia'],['position','Cargo'],['department','Área'],['contract_type','Tipo de contrato'],['hired_on','Fecha de ingreso'],['ended_on','Fecha de cese'],['bank','Banco'],['account_reference','Referencia de cuenta (últimos 4 dígitos)']] as [keyof Form,string][]).map(([k,label])=><Fields key={k} label={label}><Input type={k==='hired_on'||k==='ended_on'?'date':k==='email'?'email':'text'} value={String(form[k])} onChange={e=>setForm(f=>({...f,[k]:e.target.value}))}/></Fields>)}<Fields label="Modalidad"><select className="h-10 w-full border rounded-md bg-background px-3 text-sm" value={form.scheme} onChange={e=>setForm(f=>({...f,scheme:e.target.value,base_monthly:e.target.value==='commission'?'0':f.base_monthly}))}>{Object.entries(schemes).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Fields><Fields label={'Sueldo base '+(form.frequency==='biweekly'?'quincenal':'mensual')+' (S/)'}><Input type="number" min="0" step=".01" disabled={form.scheme==='commission'} value={form.base_monthly} onChange={e=>setForm(f=>({...f,base_monthly:e.target.value}))}/></Fields><Fields label="Frecuencia de pago"><select className="h-10 w-full border rounded-md bg-background px-3 text-sm" value={form.frequency} onChange={e=>setForm(f=>({...f,frequency:e.target.value}))}>{Object.entries(frequencies).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Fields><div className="sm:col-span-2"><Fields label="Observaciones"><Textarea value={form.notes} onChange={e=>setForm(f=>({...f,notes:e.target.value}))}/></Fields></div><label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={form.active} onChange={e=>setForm(f=>({...f,active:e.target.checked}))}/> Personal activo</label></div><Button disabled={busy} onClick={savePerson}>Guardar ficha</Button></DialogContent></Dialog>
  <Dialog open={liqOpen} onOpenChange={v=>{if(!busy){if(!v){previewRequest.current++;setPulling(false);}setLiqOpen(v);}}}><DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Liquidación · {selectedPerson?.name}</DialogTitle><DialogDescription>{month} · {periodLabel} · {schemes[selectedPerson?.scheme||'unconfigured']} · Al aprobar se guarda el cálculo para registrar pagos. Puedes revisar y volver a aprobar si hay cambios.</DialogDescription></DialogHeader><div className="space-y-3"><Fields label="Sueldo base del período (S/)"><Input type="number" min="0" step=".01" value={selectedPerson?.scheme==='commission'?'0':draftBase} disabled={selectedPerson?.scheme==='commission'} onChange={e=>setDraftBase(e.target.value)}/></Fields>{selectedPerson&&hasCommission(selectedPerson.scheme)&&<Fields label="Comisiones (S/)">{selectedPerson.source_type?<><div className="flex items-center justify-between gap-2"><p className="font-semibold text-lg">{pulling?'Consultando…':preview===null?'Sin verificar':money(preview)}</p><Button size="sm" variant="outline" disabled={busy||pulling} onClick={()=>void pullCommissions(selectedPerson)}><RefreshCw className={'h-4 w-4 mr-1 '+(pulling?'animate-spin':'')}/> {pulling?'Consultando…':'Jalar comisiones'}</Button></div>{parts.map(x=><div key={x.role} className="flex justify-between text-sm border-b py-1"><span>{x.role==='vendedor'?'Comisión de ventas':x.role==='repartidor'?'Comisión de reparto':'Comisión de producción'}</span><strong>{money(x.amount)}</strong></div>)}{previewError&&<p className="text-xs text-destructive">{previewError}</p>}<p className="text-xs text-muted-foreground">Comisiones del período seleccionado, desde las operaciones del área Comisiones. No incluye pendientes de entrega ni retiros prepagados ya comisionados. El servidor vuelve a calcular al guardar.</p></>:<Input type="number" min="0" step=".01" value={draftCommission} onChange={e=>setDraftCommission(e.target.value)}/>}</Fields>}<Adjustments label="Extras, horas extras y bonos" items={extras} setItems={setExtras}/><Adjustments label="Descuentos autorizados" items={deductions} setItems={setDeductions}/><Fields label="Observaciones"><Textarea value={liqNotes} onChange={e=>setLiqNotes(e.target.value)}/></Fields><div className="rounded-lg border p-3 flex justify-between items-center"><span className="text-sm">Neto estimado del período</span><strong className="text-xl">{draftTotal==null?'—':money(draftTotal)}</strong></div>{selectedBalance&&<p className="text-xs text-muted-foreground">Ya registrado como pagado: {money(selectedBalance.paid)}. No se puede reducir la liquidación por debajo de lo pagado.</p>}<div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy||pulling||draftTotal==null||!!previewError||period>today()} onClick={()=>void saveLiquidation(false)}>Guardar borrador</Button><Button disabled={busy||pulling||draftTotal==null||!!previewError||period>today()} onClick={()=>void saveLiquidation(true)}>Aprobar liquidación</Button></div></div></DialogContent></Dialog>
  <Dialog open={payOpen} onOpenChange={v=>{if(!busy&&!pendingPayment)setPayOpen(v);}}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Registrar pago · {selectedPerson?.name}</DialogTitle><DialogDescription>Registra un pago ya realizado. No envía dinero. Saldo del período: {selectedBalance?money(selectedBalance.due):'—'}.</DialogDescription></DialogHeader><div className="space-y-3">{paymentWarning&&<p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{paymentWarning}</p>}<fieldset disabled={busy||!!pendingPayment} className="space-y-3"><Fields label={'Sueldo y extras netos (máx. '+money(selectedBalance?.salary||0)+')'}><Input type="number" min="0" max={selectedBalance?.salary} step=".01" value={salaryPay} onChange={e=>setSalaryPay(e.target.value)}/></Fields><Fields label={'Comisión neta (máx. '+money(selectedBalance?.commission||0)+')'}><Input type="number" min="0" max={selectedBalance?.commission} step=".01" value={commissionPay} onChange={e=>setCommissionPay(e.target.value)}/></Fields><Fields label="Fecha real de pago"><Input type="date" max={today()} value={paidOn} onChange={e=>setPaidOn(e.target.value)}/></Fields><Fields label="Medio de pago"><select className="h-10 w-full border rounded-md bg-background px-3 text-sm" value={method} onChange={e=>setMethod(e.target.value)}>{Object.entries(methods).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Fields><Fields label="Referencia o número de operación"><Input value={reference} onChange={e=>setReference(e.target.value)}/></Fields><Fields label="Observaciones"><Textarea value={payNotes} onChange={e=>setPayNotes(e.target.value)}/></Fields></fieldset><p className="font-bold text-lg">Total: {money(Number(salaryPay)+Number(commissionPay))}</p><Button disabled={busy||!paidOn||Number(salaryPay)+Number(commissionPay)<=0} onClick={savePayment}>{busy?'Verificando…':pendingPayment?'Verificar / reintentar':'Confirmar registro de pago'}</Button></div></DialogContent></Dialog>
  <Dialog open={historyOpen} onOpenChange={setHistoryOpen}><DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>Historial · {selectedPerson?.name}</DialogTitle><DialogDescription>Liquidaciones y pagos de todos los meses. Los pagos anulados se conservan en el historial.</DialogDescription></DialogHeader>{selectedPerson&&liquidations.filter(l=>l.person_id===selectedPerson.id).sort((a,b)=>b.period.localeCompare(a.period)).map(l=>{const b=balances(selectedPerson,l);return <div key={l.id} className="rounded-lg border p-3 space-y-2"><div className="flex items-center justify-between"><strong>{fmtDate(l.period)} – {fmtDate(new Date(Date.parse(l.period_end)-86400000).toISOString().slice(0,10))}</strong><Badge variant="outline">{l.status==='approved'?'Aprobada':'Borrador'}</Badge></div><p className="text-sm">Neto {money(net(l))} · Pagado {b.conflict?'Conciliar':money(b.paid)} · Pendiente {b.conflict||l.status!=='approved'?'—':money(b.due)}</p>{b.legacy>0&&<p className="text-xs">Pagos previos de comisiones: {money(b.legacy)}</p>}{payments.filter(p=>p.liquidation_id===l.id).sort((a,b)=>b.paid_on.localeCompare(a.paid_on)).map(p=><div key={p.id} className="flex flex-wrap gap-2 justify-between items-center rounded bg-muted/40 p-2 text-xs"><div><strong>{fmtDate(p.paid_on)} · {money(Number(p.salary_amount)+Number(p.commission_amount))}</strong><p>{methods[p.method]} · {p.reference||'Sin referencia'} · Base/extras {money(p.salary_amount)} · Comisión {money(p.commission_amount)}</p>{p.voided_at&&<p className="text-destructive">Anulado: {p.void_reason}</p>}</div>{!p.voided_at&&<Button variant="ghost" size="sm" onClick={()=>{setVoidTarget(p);setVoidReason('');}}>Anular registro</Button>}</div>)}</div>})}{selectedPerson&&!liquidations.some(l=>l.person_id===selectedPerson.id)&&<p className="text-sm text-muted-foreground">Todavía no tiene liquidaciones registradas.</p>}</DialogContent></Dialog>
  <Dialog open={!!voidTarget} onOpenChange={v=>{if(!v&&!busy)setVoidTarget(null);}}><DialogContent><DialogHeader><DialogTitle>Anular registro de pago</DialogTitle><DialogDescription>Se conserva la trazabilidad y se libera el saldo. Esto no devuelve dinero ni cancela una transferencia.</DialogDescription></DialogHeader><Textarea placeholder="Motivo de la anulación (mínimo 8 caracteres)" value={voidReason} onChange={e=>setVoidReason(e.target.value)}/><Button variant="destructive" disabled={busy||voidReason.trim().length<8} onClick={voidPayment}>Confirmar anulación</Button></DialogContent></Dialog>
 </div>;
}
