import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from '@/components/ui/input-otp';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Loader2, Trash2, AlertTriangle, Mail } from 'lucide-react';

interface DeleteOrdersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderIds: string[];
  deleteAll?: boolean;
  onSuccess: () => void;
  language?: 'es' | 'en';
}

export function DeleteOrdersDialog({
  open,
  onOpenChange,
  orderIds,
  deleteAll = false,
  onSuccess,
  language = 'es',
}: DeleteOrdersDialogProps) {
  const [step, setStep] = useState<'confirm' | 'otp'>('confirm');
  const [otpCode, setOtpCode] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const t = {
    es: {
      confirmTitle: '¿Eliminar pedidos?',
      confirmDescSingle: `¿Estás seguro de que deseas eliminar ${orderIds.length} pedido(s)?`,
      confirmDescAll: '¿Estás seguro de que deseas eliminar TODOS los pedidos?',
      confirmWarning: 'Los pedidos normales se eliminarán. Los retiros prepagados pendientes se anularán y liberarán su saldo, conservando su historial.',
      cancel: 'Cancelar',
      continue: 'Continuar',
      otpTitle: 'Verificación por email',
      otpDesc: 'Hemos enviado un código de 6 dígitos a tu correo electrónico. Ingresa el código para confirmar la eliminación.',
      verify: 'Verificar y confirmar',
      sendingOtp: 'Enviando código...',
      verifying: 'Verificando...',
      otpSent: 'Código enviado a tu email',
      otpError: 'Error al enviar código',
      verifyError: 'Código inválido o expirado',
      deleteSuccess: 'Pedidos eliminados correctamente',
    },
    en: {
      confirmTitle: 'Delete orders?',
      confirmDescSingle: `Are you sure you want to delete ${orderIds.length} order(s)?`,
      confirmDescAll: 'Are you sure you want to delete ALL orders?',
      confirmWarning: 'Regular orders will be deleted. Pending prepaid withdrawals will be cancelled, releasing their reserved balance.',
      cancel: 'Cancel',
      continue: 'Continue',
      otpTitle: 'Email verification',
      otpDesc: 'We have sent a 6-digit code to your email. Enter the code to confirm deletion.',
      verify: 'Verify and confirm',
      sendingOtp: 'Sending code...',
      verifying: 'Verifying...',
      otpSent: 'Code sent to your email',
      otpError: 'Error sending code',
      verifyError: 'Invalid or expired code',
      deleteSuccess: 'Orders deleted successfully',
    },
  };

  const texts = t[language];
  async function readableError(error:any,fallback:string){try{const r=await error?.context?.json();return typeof r?.error==='string'?r.error:fallback;}catch{return fallback;}}

  const handleClose = () => {
    setStep('confirm');
    setOtpCode('');
    setIsLoading(false);
    onOpenChange(false);
  };

  const handleSendOtp = async () => {
    setIsLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast.error('No session found');
        return;
      }

      const { data, error } = await supabase.functions.invoke('send-delete-otp', {
        body: { orderIds, deleteAll },
      });

      if (error) {
        console.error('Error sending OTP:', error);
        toast.error(await readableError(error,texts.otpError));
        return;
      }

      if(!data?.success){toast.error(data?.error||texts.otpError);return;}
      setOtpCode('');
      toast.success(texts.otpSent);
      setStep('otp');
    } catch (error) {
      console.error('Error:', error);
      toast.error(texts.otpError);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (otpCode.length !== 6) return;

    setIsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('verify-delete-otp', {
        body: { otpCode },
      });

      if (error) {
        console.error('Error verifying OTP:', error);
        toast.error(await readableError(error,texts.verifyError));
        return;
      }

      if (data?.success) {
        toast.success(language==='es'?`Operación completada: ${data.deletedCount||0} eliminados, ${data.cancelledCount||0} anulados`:`Completed: ${data.deletedCount||0} deleted, ${data.cancelledCount||0} cancelled`);
        onSuccess();
        handleClose();
      } else {
        toast.error(texts.verifyError);
      }
    } catch (error) {
      console.error('Error:', error);
      toast.error(texts.verifyError);
    } finally {
      setIsLoading(false);
    }
  };

  if (step === 'confirm') {
    return (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="w-5 h-5" />
              {texts.confirmTitle}
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2">
              <p>{deleteAll ? texts.confirmDescAll : texts.confirmDescSingle}</p>
              <p className="text-destructive font-medium">{texts.confirmWarning}</p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleClose}>{texts.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={e=>{e.preventDefault();void handleSendOtp();}}
              disabled={isLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {texts.sendingOtp}
                </>
              ) : (
                texts.continue
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Mail className="w-5 h-5" />
            {texts.otpTitle}
          </DialogTitle>
          <DialogDescription>{texts.otpDesc}</DialogDescription>
        </DialogHeader>
        <div className="flex justify-center py-6">
          <InputOTP
            maxLength={6}
            value={otpCode}
            onChange={setOtpCode}
          >
            <InputOTPGroup>
              <InputOTPSlot index={0} />
              <InputOTPSlot index={1} />
              <InputOTPSlot index={2} />
              <InputOTPSlot index={3} />
              <InputOTPSlot index={4} />
              <InputOTPSlot index={5} />
            </InputOTPGroup>
          </InputOTP>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" onClick={handleSendOtp} disabled={isLoading}>{language==='es'?'Reenviar código':'Resend code'}</Button>
          <Button variant="outline" onClick={handleClose} disabled={isLoading}>
            {texts.cancel}
          </Button>
          <Button
            variant="destructive"
            onClick={handleVerifyOtp}
            disabled={otpCode.length !== 6 || isLoading}
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                {texts.verifying}
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4 mr-2" />
                {texts.verify}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
