import { useState,useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { motion } from 'framer-motion';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { useTeam, useUpdateTeamMemberPassword } from '@/hooks/useTeam';
import { useImpersonation } from '@/hooks/useImpersonation';
import { toast } from 'sonner';
import { Plus, Search, UserCheck, Phone, Mail, Edit2, Trash2, RefreshCw, Eye, EyeOff, Copy, LogIn } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useSettings } from '@/contexts/SettingsContext';
import { generateSecurePassword } from '@/lib/passwordGenerator';

export default function VendedoresPage() {
  const { isAdmin } = useAuth();
  const { t } = useSettings();
  const { vendedores, loading, createVendedor, updateVendedor, deleteVendedor } = useTeam();
  const { updatePassword: updateTeamMemberPassword } = useUpdateTeamMemberPassword();
  const { impersonateUser, loading: impersonating } = useImpersonation();
  const [searchTerm, setSearchTerm] = useState('');
  const [checks,setChecks]=useState<Record<string,{total:number,blocked:number}>>({});
  useEffect(()=>{
    if(!isAdmin)return;
    let alive=true;
    async function loadChecks(){
      const day=new Date(Date.now()-5*3600000).toISOString().slice(0,10);
      const {data,error}=await (supabase as any).from('restricted_customer_checks').select('seller_id,outcome').gte('attempted_at',day+'T00:00:00-05:00').limit(5000);
      if(!alive||error)return;
      const stats:Record<string,{total:number,blocked:number}>={};
      for(const r of data||[]){const s=stats[r.seller_id]||(stats[r.seller_id]={total:0,blocked:0});s.total++;if(r.outcome==='blocked')s.blocked++;}
      setChecks(stats);
    }
    void loadChecks();const timer=setInterval(loadChecks,60000);
    return()=>{alive=false;clearInterval(timer);};
  },[isAdmin]);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [selectedVendedor, setSelectedVendedor] = useState<typeof vendedores[0] | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    active: true,
    restricted_access: true,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      if (selectedVendedor) {
        const saved = await updateVendedor(selectedVendedor.id, {
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          active: formData.active,
          restricted_access: formData.restricted_access,
        });
        if (!saved) return;
        
        // If password is provided and user has a linked auth account, update it
        if (formData.password && selectedVendedor.user_id) {
          const success = await updateTeamMemberPassword(selectedVendedor.user_id, formData.password);
          if (success) {
            toast.success('Contraseña actualizada');
          }
        } else if (formData.password && !selectedVendedor.user_id) {
          toast.warning('Este vendedor no tiene cuenta de usuario vinculada. La contraseña no se puede actualizar.');
        }
      } else {
        if (!formData.password) {
          toast.error('La contraseña es requerida');
          setIsSubmitting(false);
          return;
        }
        const created = await createVendedor({
          name: formData.name,
          email: formData.email,
          phone: formData.phone,
          password: formData.password,
          active: formData.active,
          restricted_access: formData.restricted_access,
        });
        if (!created) return;
      }
      handleCloseDialog();
    } catch (error) {
      toast.error('Error al guardar');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    try {
      await deleteVendedor(id);
      toast.success(`${name} eliminado`);
    } catch (error) {
      toast.error('Error al eliminar');
    }
  };

  const handleCloseDialog = () => {
    setIsDialogOpen(false);
    setSelectedVendedor(null);
    setFormData({ name: '', email: '', phone: '', password: '', active: true, restricted_access: true });
    setShowPassword(false);
  };

  const handleGeneratePassword = () => {
    const newPassword = generateSecurePassword();
    setFormData({ ...formData, password: newPassword });
    setShowPassword(true);
  };

  const handleCopyPassword = () => {
    navigator.clipboard.writeText(formData.password);
    toast.success('Contraseña copiada');
  };

  const handleEdit = (vendedor: typeof vendedores[0]) => {
    setSelectedVendedor(vendedor);
    setFormData({
      name: vendedor.name,
      email: vendedor.email || '',
      phone: vendedor.phone || '',
      password: '',
      active: vendedor.active ?? true,
      restricted_access: vendedor.restricted_access ?? false,
    });
    setIsDialogOpen(true);
  };

  const filtered = vendedores.filter((v) =>
    v.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (v.email?.toLowerCase().includes(searchTerm.toLowerCase()) ?? false)
  );

  if (!isAdmin) {
    return (
      <div className="p-4 md:p-6">
        <Card>
          <CardContent className="py-12 text-center">
            <p className="text-muted-foreground">No tienes acceso a esta sección</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">{t.vendedores}</h1>
        <Dialog
          open={isDialogOpen}
          onOpenChange={(open) => {
            setIsDialogOpen(open);
            if (!open) handleCloseDialog();
          }}
        >
          <DialogTrigger asChild>
            <Button className="gap-2">
              <Plus className="w-4 h-4" /> {t.newVendedor}
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {selectedVendedor ? t.editVendedor : t.newVendedor}
              </DialogTitle>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label>{t.name} *</Label>
                <Input
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>{t.email} *</Label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>{t.phone} *</Label>
                <Input
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>{selectedVendedor ? 'Nueva Contraseña (opcional)' : 'Contraseña *'}</Label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Input
                      type={showPassword ? 'text' : 'password'}
                      value={formData.password}
                      onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                      required={!selectedVendedor}
                      minLength={8}
                      placeholder={selectedVendedor ? 'Dejar vacío para no cambiar' : 'Mínimo 8 caracteres'}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0 top-0 h-full"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </Button>
                  </div>
                  <Button type="button" variant="outline" size="icon" onClick={handleGeneratePassword} title="Generar contraseña segura">
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                  {formData.password && (
                    <Button type="button" variant="outline" size="icon" onClick={handleCopyPassword} title="Copiar contraseña">
                      <Copy className="w-4 h-4" />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {selectedVendedor ? 'Ingresa una nueva contraseña solo si deseas cambiarla' : 'Usa el botón de refrescar para generar una contraseña segura'}
                </p>
              </div>
              <div className="flex items-center justify-between">
                <Label>{t.active}</Label>
                <Switch
                  checked={formData.active}
                  onCheckedChange={(checked) => setFormData({ ...formData, active: checked })}
                />
              </div>
              <div className="rounded-lg border p-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <Label>Vendedor restringido</Label>
                  <Switch checked={formData.restricted_access} onCheckedChange={restricted_access => setFormData({...formData,restricted_access})} />
                </div>
                <p className="text-xs text-muted-foreground">{formData.restricted_access ? 'Solo nuevos clientes propios y pedidos propios. Sin stock, cartera general ni reportes de terceros.' : 'Acceso normal de vendedor. Otórgalo solo a personal autorizado.'}</p>
              </div>
              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? 'Guardando...' : selectedVendedor ? t.save : t.create}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              placeholder={`${t.search}...`}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9"
            />
          </div>
        </CardContent>
      </Card>

      {loading ? (
        <div className="text-center py-12">
          <div className="animate-spin w-8 h-8 border-2 border-primary border-t-transparent rounded-full mx-auto"></div>
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center">
            <UserCheck className="w-16 h-16 mx-auto mb-4 text-muted-foreground/50" />
            <p className="text-muted-foreground">{t.noData}</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((v, i) => (
            <motion.div
              key={v.id}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: i * 0.03 }}
            >
              <Card className="card-interactive">
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold truncate">{v.name}</p>
                        <span
                          className={`px-2 py-0.5 text-xs rounded-full ${
                            v.active
                              ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200'
                              : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200'
                          }`}
                        >
                          {v.active ? t.active : t.inactive}
                        </span>
                      </div>
                      <div className="mt-2 space-y-1 text-sm text-muted-foreground">
                        {v.restricted_access && <div className="flex flex-wrap gap-1 items-center"><span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-amber-800 text-xs">Restringido</span><span className="text-xs">{checks[v.id]?.total||0}/30 verificaciones hoy</span>{(checks[v.id]?.blocked||0)>=5&&<span className="text-xs font-medium text-destructive">Alerta: {checks[v.id].blocked} rechazadas</span>}</div>}
                        <div className="flex items-center gap-2">
                          <Mail className="w-3.5 h-3.5" />
                          <span className="truncate">{v.email}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Phone className="w-3.5 h-3.5" />
                          {v.phone}
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-1">
                      {v.user_id && (
                        <Button 
                          variant="ghost" 
                          size="icon" 
                          onClick={() => impersonateUser(v.user_id!, v.name)}
                          disabled={impersonating}
                          title="Ingresar como este usuario"
                        >
                          <LogIn className="w-4 h-4 text-blue-600" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => handleEdit(v)}>
                        <Edit2 className="w-4 h-4" />
                      </Button>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <Trash2 className="w-4 h-4 text-destructive" />
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>¿Eliminar vendedor?</AlertDialogTitle>
                            <AlertDialogDescription>
                              Esta acción no se puede deshacer. Se eliminará {v.name} permanentemente.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
                            <AlertDialogAction onClick={() => handleDelete(v.id, v.name)}>
                              {t.delete}
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
