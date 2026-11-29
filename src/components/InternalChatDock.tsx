import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  AlertTriangle,
  BellRing,
  CheckCheck,
  Loader2,
  MessageCircle,
  Send,
  Settings2,
  Smile,
  ShieldAlert,
  Volume2,
  VolumeX,
  Vibrate,
  X,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

type AlertLevel = 'normal' | 'important' | 'super';

interface ChatMessage {
  id: string;
  company_id: string;
  sender_user_id: string;
  sender_name: string;
  sender_role: string;
  body: string;
  alert_level: AlertLevel;
  created_at: string;
}

interface ChatPreferences {
  sound_enabled: boolean;
  vibration_enabled: boolean;
  super_alert_enabled: boolean;
  last_read_at: string;
}

// A nudge is a one-shot important chat event, compatible with the existing message schema.
const NUDGE_BODY = '🔔 Zumbido';
const NUDGE_COOLDOWN_MS = 30000;
const isNudge = (message: ChatMessage) => message.alert_level === 'important' && message.body === NUDGE_BODY;
const EMOJI_GROUPS = [
  { label: 'Frecuentes', emojis: ['😀','😂','😊','😍','😎','😉','😅','🤣','🙂','😇','🤔','😮','😢','😡','😴','🙄','🤩','🥳'] },
  { label: 'Trabajo y respuestas', emojis: ['👍','👎','👌','🙌','👏','🤝','🙏','💪','✅','❌','⚠️','🚨','💯','🔥','❤️','👀','📌','📢'] },
  { label: 'Pedidos y reparto', emojis: ['🚚','📦','📍','🗺️','⏰','⏳','📞','📲','💰','💵','🧾','💧','🧊','🏭','🏠','🔧','🎉','⭐'] },
];

const DEFAULT_PREFS: ChatPreferences = {
  sound_enabled: true,
  vibration_enabled: true,
  super_alert_enabled: true,
  last_read_at: '1970-01-01T00:00:00.000Z',
};

const roleLabel: Record<string, string> = {
  superadmin: 'Superadmin',
  admin: 'Administración',
  vendedor: 'Vendedor',
  repartidor: 'Repartidor',
  operario: 'Producción',
};

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtor =
    window.AudioContext ||
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return AudioCtor ? new AudioCtor() : null;
}

function vibrationSupported() {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export default function InternalChatDock() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [preferences, setPreferences] = useState<ChatPreferences>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [showEmojis, setShowEmojis] = useState(false);
  const [nudgeNotice, setNudgeNotice] = useState<ChatMessage | null>(null);
  const [nudgeCooldown, setNudgeCooldown] = useState(0);
  const [alertLevel, setAlertLevel] = useState<AlertLevel>('normal');
  const [unreadCount, setUnreadCount] = useState(0);
  const [pendingSuperAlert, setPendingSuperAlert] = useState<ChatMessage | null>(null);
  const [acknowledgedIds, setAcknowledgedIds] = useState<Set<string>>(new Set());

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const nudgeTimerRef = useRef<number | null>(null);
  const lastNudgeRef = useRef(0);
  const sendingRef = useRef(false);
  const seenNudgesRef = useRef(new Set<string>());
  const lastReceivedNudgeRef = useRef(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const superAlertTimerRef = useRef<number | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const openRef = useRef(false);
  const preferencesRef = useRef(preferences);

  const canSendSuperAlert = user?.role === 'admin' || user?.role === 'superadmin';

  useEffect(() => {
    if (!nudgeCooldown) return;
    const timer = window.setInterval(() => setNudgeCooldown(Math.max(0, Math.ceil((lastNudgeRef.current + NUDGE_COOLDOWN_MS - Date.now()) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [nudgeCooldown > 0]);

  useEffect(() => () => { if (nudgeTimerRef.current !== null) window.clearTimeout(nudgeTimerRef.current); }, []);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    preferencesRef.current = preferences;
  }, [preferences]);

  const unlockAudio = useCallback(() => {
    if (!preferencesRef.current.sound_enabled) return;
    if (!audioContextRef.current) audioContextRef.current = getAudioContext();
    if (audioContextRef.current?.state === 'suspended') {
      void audioContextRef.current.resume();
    }
  }, []);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [unlockAudio]);

  const playPulse = useCallback((level: AlertLevel | 'nudge') => {
    if (!preferencesRef.current.sound_enabled) return;

    if (!audioContextRef.current) audioContextRef.current = getAudioContext();
    const ctx = audioContextRef.current;
    if (!ctx || ctx.state !== 'running') return;

    const pattern =
      level === 'nudge'
        ? [{ at: 0, freq: 130, length: 0.19 }, { at: 0.22, freq: 190, length: 0.19 }, { at: 0.44, freq: 130, length: 0.26 }]
        : level === 'super'
        ? [
            { at: 0, freq: 760, length: 0.15 },
            { at: 0.2, freq: 980, length: 0.18 },
            { at: 0.45, freq: 760, length: 0.16 },
            { at: 0.68, freq: 1080, length: 0.22 },
          ]
        : level === 'important'
          ? [
              { at: 0, freq: 740, length: 0.12 },
              { at: 0.18, freq: 920, length: 0.15 },
            ]
          : [{ at: 0, freq: 820, length: 0.11 }];

    for (const tone of pattern) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = level === 'nudge' ? 'sawtooth' : level === 'super' ? 'square' : 'sine';
      oscillator.frequency.value = tone.freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + tone.at);
      gain.gain.exponentialRampToValueAtTime(
        level === 'super' ? 0.12 : level === 'nudge' ? 0.08 : 0.06,
        ctx.currentTime + tone.at + 0.015,
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        ctx.currentTime + tone.at + tone.length,
      );
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(ctx.currentTime + tone.at);
      oscillator.stop(ctx.currentTime + tone.at + tone.length + 0.02);
    }
  }, []);

  const vibrateFor = useCallback((level: AlertLevel | 'nudge') => {
    if (!preferencesRef.current.vibration_enabled || !vibrationSupported()) return;

    if (level === 'nudge') {
      navigator.vibrate([180, 80, 180, 80, 280]);
    } else if (level === 'super') {
      navigator.vibrate([300, 120, 300, 120, 650, 180, 300]);
    } else if (level === 'important') {
      navigator.vibrate([180, 90, 220]);
    } else {
      navigator.vibrate(110);
    }
  }, []);

  const receiveNudge = useCallback((message: ChatMessage) => {
    if (seenNudgesRef.current.has(message.id)) return;
    seenNudgesRef.current.add(message.id);
    if (seenNudgesRef.current.size > 500) seenNudgesRef.current.delete(seenNudgesRef.current.values().next().value!);
    // Protect recipients from repeated group nudges, without dropping chat history.
    if (Date.now() - lastReceivedNudgeRef.current < 3000) return;
    lastReceivedNudgeRef.current = Date.now();
    setNudgeNotice(message);
    playPulse('nudge');
    vibrateFor('nudge');
    if (nudgeTimerRef.current !== null) window.clearTimeout(nudgeTimerRef.current);
    nudgeTimerRef.current = window.setTimeout(() => setNudgeNotice(null), 4500);
  }, [playPulse, vibrateFor]);

  const stopSuperAlert = useCallback(() => {
    if (superAlertTimerRef.current) {
      window.clearInterval(superAlertTimerRef.current);
      superAlertTimerRef.current = null;
    }
    if (vibrationSupported()) navigator.vibrate(0);
  }, []);

  const startSuperAlert = useCallback(
    (message: ChatMessage) => {
      if (!preferencesRef.current.super_alert_enabled) return;
      setPendingSuperAlert(message);
      stopSuperAlert();

      const fire = () => {
        playPulse('super');
        vibrateFor('super');
      };

      fire();
      superAlertTimerRef.current = window.setInterval(fire, 2400);
    },
    [playPulse, stopSuperAlert, vibrateFor],
  );

  const markRead = useCallback(async () => {
    if (!user?.id || !user.companyId) return;
    const now = new Date().toISOString();
    setUnreadCount(0);
    setPreferences((prev) => ({ ...prev, last_read_at: now }));

    const { error } = await (supabase as any)
      .from('internal_chat_preferences')
      .upsert(
        {
          user_id: user.id,
          company_id: user.companyId,
          sound_enabled: preferencesRef.current.sound_enabled,
          vibration_enabled: preferencesRef.current.vibration_enabled,
          super_alert_enabled: preferencesRef.current.super_alert_enabled,
          last_read_at: now,
          updated_at: now,
        },
        { onConflict: 'user_id' },
      );

    if (error) console.warn('Could not persist chat read state:', error.message);
  }, [user?.companyId, user?.id]);

  const acknowledgeSuperAlert = useCallback(
    async (message: ChatMessage) => {
      if (!user?.id || !user.companyId) return;

      const { error } = await (supabase as any)
        .from('internal_chat_acknowledgements')
        .upsert(
          {
            message_id: message.id,
            user_id: user.id,
            company_id: user.companyId,
            acknowledged_at: new Date().toISOString(),
          },
          { onConflict: 'message_id,user_id' },
        );

      if (error) {
        toast.error('No se pudo registrar el acuse de la Super Alerta');
        return;
      }

      setAcknowledgedIds((prev) => new Set(prev).add(message.id));
      setPendingSuperAlert(null);
      stopSuperAlert();
      void markRead();
    },
    [markRead, stopSuperAlert, user?.companyId, user?.id],
  );

  const loadChat = useCallback(async () => {
    if (!user?.id || !user.companyId) return;

    setLoading(true);
    try {
      const prefsResult = await (supabase as any)
        .from('internal_chat_preferences')
        .select('sound_enabled,vibration_enabled,super_alert_enabled,last_read_at')
        .eq('user_id', user.id)
        .maybeSingle();

      let loadedPrefs = DEFAULT_PREFS;
      if (prefsResult.data) {
        loadedPrefs = {
          sound_enabled: prefsResult.data.sound_enabled ?? true,
          vibration_enabled: prefsResult.data.vibration_enabled ?? true,
          super_alert_enabled: prefsResult.data.super_alert_enabled ?? true,
          last_read_at: prefsResult.data.last_read_at || DEFAULT_PREFS.last_read_at,
        };
      } else {
        await (supabase as any)
          .from('internal_chat_preferences')
          .insert({
            user_id: user.id,
            company_id: user.companyId,
            ...DEFAULT_PREFS,
          });
      }

      setPreferences(loadedPrefs);
      preferencesRef.current = loadedPrefs;

      const { data: messageRows, error: messageError } = await (supabase as any)
        .from('internal_chat_messages')
        .select('*')
        .eq('company_id', user.companyId)
        .order('created_at', { ascending: false })
        .limit(100);

      if (messageError) throw messageError;

      const loadedMessages = ((messageRows || []) as ChatMessage[]).reverse();
      setMessages(loadedMessages);
      const latestOwnNudge = [...loadedMessages].reverse().find(m => m.sender_user_id === user.id && isNudge(m));
      if (latestOwnNudge) {
        lastNudgeRef.current = Math.max(lastNudgeRef.current, Date.parse(latestOwnNudge.created_at));
        setNudgeCooldown(Math.max(0, Math.ceil((lastNudgeRef.current + NUDGE_COOLDOWN_MS - Date.now()) / 1000)));
      }

      const superIds = loadedMessages
        .filter((message) => message.alert_level === 'super' && message.sender_user_id !== user.id)
        .map((message) => message.id);

      let ackSet = new Set<string>();
      if (superIds.length > 0) {
        const { data: ackRows } = await (supabase as any)
          .from('internal_chat_acknowledgements')
          .select('message_id')
          .eq('user_id', user.id)
          .in('message_id', superIds);
        ackSet = new Set((ackRows || []).map((row: any) => row.message_id));
      }
      setAcknowledgedIds(ackSet);

      const unread = loadedMessages.filter(
        (message) =>
          message.sender_user_id !== user.id &&
          new Date(message.created_at).getTime() > new Date(loadedPrefs.last_read_at).getTime(),
      ).length;
      setUnreadCount(unread);

      const pending = [...loadedMessages]
        .reverse()
        .find(
          (message) =>
            message.alert_level === 'super' &&
            message.sender_user_id !== user.id &&
            !ackSet.has(message.id),
        );

      if (pending && loadedPrefs.super_alert_enabled) startSuperAlert(pending);
    } catch (error: any) {
      console.error('Internal chat load failed:', error);
      toast.error('No se pudo cargar el chat interno');
    } finally {
      setLoading(false);
    }
  }, [startSuperAlert, user?.companyId, user?.id]);

  useEffect(() => {
    void loadChat();
    return () => stopSuperAlert();
  }, [loadChat, stopSuperAlert]);

  useEffect(() => {
    if (!user?.companyId || !user.id) return;

    const channel = supabase
      .channel(`internal-chat-${user.companyId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'internal_chat_messages',
          filter: `company_id=eq.${user.companyId}`,
        },
        (payload: any) => {
          const incoming = payload.new as ChatMessage;
          setMessages((prev) =>
            prev.some((message) => message.id === incoming.id)
              ? prev
              : [...prev.slice(-99), incoming],
          );

          if (incoming.sender_user_id === user.id) return;

          if (openRef.current) {
            void markRead();
          } else {
            setUnreadCount((prev) => prev + 1);
          }

          if (isNudge(incoming)) {
            receiveNudge(incoming);
          } else if (incoming.alert_level === 'super') {
            startSuperAlert(incoming);
          } else {
            playPulse(incoming.alert_level);
            vibrateFor(incoming.alert_level);
          }
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [markRead, playPulse, receiveNudge, startSuperAlert, user?.companyId, user?.id, vibrateFor]);

  useEffect(() => {
    if (!open) return;
    void markRead();
    window.setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 100);
  }, [messages.length, open, markRead]);

  const updatePreference = useCallback(
    async (key: 'sound_enabled' | 'vibration_enabled' | 'super_alert_enabled', value: boolean) => {
      if (!user?.id || !user.companyId) return;

      const next = { ...preferencesRef.current, [key]: value };
      setPreferences(next);
      preferencesRef.current = next;

      const { error } = await (supabase as any)
        .from('internal_chat_preferences')
        .upsert(
          {
            user_id: user.id,
            company_id: user.companyId,
            ...next,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'user_id' },
        );

      if (error) toast.error('No se pudo guardar la preferencia de alertas');

      if (key === 'super_alert_enabled' && !value) {
        stopSuperAlert();
        setPendingSuperAlert(null);
      }
      if (key === 'sound_enabled' && value) unlockAudio();
    },
    [stopSuperAlert, unlockAudio, user?.companyId, user?.id],
  );

  const sendMessage = useCallback(async () => {
    const body = draft.trim();
    if (!body || !user?.id || !user.companyId || sending) return;

    if (alertLevel === 'super' && !canSendSuperAlert) {
      toast.error('La Super Alerta está reservada para Administración');
      return;
    }

    setSending(true);
    try {
      unlockAudio();
      const { error } = await (supabase as any)
        .from('internal_chat_messages')
        .insert({
          company_id: user.companyId,
          sender_user_id: user.id,
          sender_name: user.name || user.email || 'Usuario',
          sender_role: user.role,
          body,
          alert_level: alertLevel,
        });

      if (error) throw error;
      setDraft('');
      setAlertLevel('normal');
    } catch (error: any) {
      console.error('Chat send failed:', error);
      toast.error('No se pudo enviar el mensaje');
    } finally {
      setSending(false);
    }
  }, [
    alertLevel,
    canSendSuperAlert,
    draft,
    sending,
    unlockAudio,
    user?.companyId,
    user?.email,
    user?.id,
    user?.name,
    user?.role,
  ]);

  const sendNudge = useCallback(async () => {
    if (!user?.id || !user.companyId || sending || sendingRef.current) return;
    if (Date.now() - lastNudgeRef.current < NUDGE_COOLDOWN_MS) return;
    sendingRef.current = true;
    setSending(true);
    try {
      unlockAudio();
      const { error } = await (supabase as any).from('internal_chat_messages').insert({
        company_id: user.companyId,
        sender_user_id: user.id,
        sender_name: user.name || user.email || 'Usuario',
        sender_role: user.role,
        body: NUDGE_BODY,
        alert_level: 'important',
      });
      if (error) throw error;
      lastNudgeRef.current = Date.now();
      setNudgeCooldown(30);
      toast.success('Zumbido enviado al equipo');
    } catch {
      toast.error('No se pudo enviar el zumbido');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [user, sending, unlockAudio]);

  const insertEmoji = (emoji: string) => {
    const field = textareaRef.current;
    const start = field?.selectionStart ?? draft.length;
    const end = field?.selectionEnd ?? start;
    const next = draft.slice(0, start) + emoji + draft.slice(end);
    if (next.length > 2000) return;
    setDraft(next);
    window.requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  };

  const testAlerts = useCallback(() => {
    unlockAudio();
    playPulse('important');
    vibrateFor('important');
    toast.success(
      vibrationSupported()
        ? 'Prueba enviada: sonido + vibración'
        : 'Prueba enviada: sonido. Este dispositivo no expone vibración al navegador.',
    );
  }, [playPulse, unlockAudio, vibrateFor]);

  const latestMessages = useMemo(() => messages.slice(-100), [messages]);

  if (!user?.companyId) return null;

  return (
    <>
      <style>{`@keyframes chat-nudge-shake { 0%,100% {transform:translateX(0)} 15%,45%,75% {transform:translateX(-5px)} 30%,60%,90% {transform:translateX(5px)} } @media (prefers-reduced-motion:reduce) { .chat-nudge-shake { animation:none !important; } } .chat-nudge-shake {animation:chat-nudge-shake .48s ease-in-out 2;}`}</style>
      {nudgeNotice && !open && (
        <div role="status" className="chat-nudge-shake fixed bottom-36 right-4 z-[65] flex max-w-[calc(100%-2rem)] items-center gap-3 rounded-xl border border-amber-300 bg-card p-3 shadow-xl md:bottom-24">
          <BellRing className="h-6 w-6 shrink-0 text-amber-600" />
          <div><p className="font-semibold text-sm">¡Zumbido!</p><p className="text-xs text-muted-foreground">{nudgeNotice.sender_name} llama tu atención</p></div>
          <Button size="sm" variant="outline" onClick={() => { setOpen(true); unlockAudio(); setNudgeNotice(null); }}>Ver chat</Button>
        </div>
      )}
      {pendingSuperAlert && (
        <div className="fixed bottom-36 right-4 z-[70] w-[calc(100%-2rem)] max-w-sm animate-in slide-in-from-right-4 md:bottom-24">
          <div className="overflow-hidden rounded-2xl border-2 border-red-500 bg-red-50 shadow-2xl">
            <div className="flex items-center gap-2 bg-red-600 px-4 py-2 text-white">
              <BellRing className="h-5 w-5 animate-pulse" />
              <span className="font-black tracking-wide">SUPER ALERTA</span>
            </div>
            <div className="space-y-3 p-4">
              <div>
                <p className="text-xs font-semibold text-red-700">
                  {pendingSuperAlert.sender_name} · {roleLabel[pendingSuperAlert.sender_role] || pendingSuperAlert.sender_role}
                </p>
                <p className="mt-1 line-clamp-3 text-sm font-medium text-red-950">
                  {pendingSuperAlert.body}
                </p>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1 border-red-300"
                  onClick={() => {
                    setOpen(true);
                    void markRead();
                  }}
                >
                  Ver chat
                </Button>
                <Button
                  size="sm"
                  className="flex-1 bg-red-600 hover:bg-red-700"
                  onClick={() => void acknowledgeSuperAlert(pendingSuperAlert)}
                >
                  <CheckCheck className="h-4 w-4" />
                  Entendido
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        aria-label="Abrir chat interno"
        onClick={() => {
          unlockAudio();
          setOpen(true);
        }}
        className={cn(
          'fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full shadow-xl transition hover:scale-105 md:bottom-6 md:right-6',
          'bottom-20 bg-primary text-primary-foreground',
          pendingSuperAlert && 'bg-red-600 ring-4 ring-red-300',
          nudgeNotice && 'chat-nudge-shake ring-4 ring-amber-300',
        )}
      >
        {pendingSuperAlert ? (
          <BellRing className="h-6 w-6 animate-pulse" />
        ) : (
          <MessageCircle className="h-6 w-6" />
        )}
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1.5 py-0.5 text-center text-[11px] font-bold text-white ring-2 ring-background">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
        {pendingSuperAlert && (
          <span className="absolute inset-0 -z-10 animate-ping rounded-full bg-red-500/60" />
        )}
      </button>

      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) {
            unlockAudio();
            void markRead();
          }
        }}
      >
        <SheetContent
          side="right"
          className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-[440px]"
        >
          <div className="border-b bg-card px-4 py-4 pr-12">
            <SheetHeader className="space-y-1 text-left">
              <div className="flex items-center justify-between gap-3">
                <SheetTitle className="flex items-center gap-2">
                  <MessageCircle className="h-5 w-5 text-primary" />
                  Chat interno
                </SheetTitle>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setShowSettings((prev) => !prev)}
                  aria-label="Configurar alertas"
                >
                  <Settings2 className="h-4 w-4" />
                </Button>
              </div>
              <SheetDescription>
                Comunicación en tiempo real para todos los usuarios de la empresa.
              </SheetDescription>
            </SheetHeader>
          </div>

          {nudgeNotice && (
            <div role="status" className="chat-nudge-shake flex items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-amber-900">
              <BellRing className="h-5 w-5 shrink-0" /><span className="flex-1 text-sm font-semibold">¡Zumbido de {nudgeNotice.sender_name}!</span>
              <button type="button" aria-label="Cerrar zumbido" onClick={() => setNudgeNotice(null)}><X className="h-4 w-4" /></button>
            </div>
          )}
          {showSettings && (
            <div className="space-y-3 border-b bg-muted/30 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {preferences.sound_enabled ? (
                    <Volume2 className="h-4 w-4" />
                  ) : (
                    <VolumeX className="h-4 w-4" />
                  )}
                  <div>
                    <p className="text-sm font-medium">Sonido</p>
                    <p className="text-xs text-muted-foreground">Aviso al recibir mensajes</p>
                  </div>
                </div>
                <Switch
                  checked={preferences.sound_enabled}
                  onCheckedChange={(value) => void updatePreference('sound_enabled', value)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Vibrate className="h-4 w-4" />
                  <div>
                    <p className="text-sm font-medium">Vibración</p>
                    <p className="text-xs text-muted-foreground">
                      {vibrationSupported()
                        ? 'Disponible en este dispositivo'
                        : 'No disponible en este navegador'}
                    </p>
                  </div>
                </div>
                <Switch
                  checked={preferences.vibration_enabled}
                  disabled={!vibrationSupported()}
                  onCheckedChange={(value) => void updatePreference('vibration_enabled', value)}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BellRing className="h-4 w-4 text-red-600" />
                  <div>
                    <p className="text-sm font-medium">Super alerta</p>
                    <p className="text-xs text-muted-foreground">Zumbido persistente hasta confirmar</p>
                  </div>
                </div>
                <Switch
                  checked={preferences.super_alert_enabled}
                  onCheckedChange={(value) => void updatePreference('super_alert_enabled', value)}
                />
              </div>

              <Button variant="outline" size="sm" className="w-full" onClick={testAlerts}>
                Probar sonido y vibración
              </Button>
              <Button variant="outline" size="sm" className="w-full" onClick={() => { unlockAudio(); playPulse('nudge'); vibrateFor('nudge'); }}><BellRing className="h-4 w-4 mr-2" /> Probar zumbido</Button>
            </div>
          )}

          <ScrollArea className="min-h-0 flex-1 bg-muted/10">
            <div className="space-y-3 p-4">
              {loading ? (
                <div className="flex items-center justify-center py-12 text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Cargando chat...
                </div>
              ) : latestMessages.length === 0 ? (
                <div className="py-12 text-center">
                  <MessageCircle className="mx-auto h-10 w-10 text-muted-foreground/40" />
                  <p className="mt-3 text-sm font-medium">El chat está listo</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Envía el primer mensaje al equipo.
                  </p>
                </div>
              ) : (
                latestMessages.map((message) => {
                  const mine = message.sender_user_id === user.id;
                  const isSuper = message.alert_level === 'super';
                  const isBuzz = isNudge(message);
                  const isImportant = message.alert_level === 'important' && !isBuzz;
                  const acknowledged = acknowledgedIds.has(message.id);

                  return (
                    <div
                      key={message.id}
                      className={cn('flex', mine ? 'justify-end' : 'justify-start')}
                    >
                      <div
                        className={cn(
                          'max-w-[86%] rounded-2xl px-3.5 py-2.5 shadow-sm',
                          mine
                            ? 'rounded-br-md bg-primary text-primary-foreground'
                            : 'rounded-bl-md border bg-card',
                          isImportant && !mine && 'border-amber-300 bg-amber-50',
                          isSuper && !mine && 'border-2 border-red-400 bg-red-50',
                          isSuper && mine && 'bg-red-600',
                        )}
                      >
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              'text-[11px] font-bold',
                              mine ? 'text-primary-foreground/90' : 'text-foreground',
                            )}
                          >
                            {mine ? 'Tú' : message.sender_name}
                          </span>
                          <span
                            className={cn(
                              'text-[10px]',
                              mine ? 'text-primary-foreground/70' : 'text-muted-foreground',
                            )}
                          >
                            {roleLabel[message.sender_role] || message.sender_role}
                          </span>
                          {isBuzz && <Badge className="h-5 bg-amber-500 px-1.5 text-[9px] text-white">ZUMBIDO</Badge>}
                          {isImportant && (
                            <Badge
                              variant="outline"
                              className="h-5 border-amber-400 px-1.5 text-[9px] text-amber-700"
                            >
                              IMPORTANTE
                            </Badge>
                          )}
                          {isSuper && (
                            <Badge className="h-5 bg-red-600 px-1.5 text-[9px] text-white">
                              SUPER ALERTA
                            </Badge>
                          )}
                        </div>

                        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                          {isBuzz ? (mine ? '🔔 Enviaste un zumbido al equipo' : '🔔 Te enviaron un zumbido') : message.body}
                        </p>

                        <div
                          className={cn(
                            'mt-1.5 flex items-center justify-end gap-1 text-[10px]',
                            mine ? 'text-primary-foreground/65' : 'text-muted-foreground',
                          )}
                        >
                          {format(new Date(message.created_at), 'HH:mm', { locale: es })}
                        </div>

                        {isSuper && !mine && !acknowledged && (
                          <Button
                            size="sm"
                            className="mt-2 h-8 w-full bg-red-600 text-white hover:bg-red-700"
                            onClick={() => void acknowledgeSuperAlert(message)}
                          >
                            <CheckCheck className="h-4 w-4" />
                            Entendido
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>
          </ScrollArea>

          <div className="border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="mb-2 flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setAlertLevel('normal')}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs font-medium transition',
                  alertLevel === 'normal'
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                Normal
              </button>
              <button
                type="button"
                onClick={() => setAlertLevel('important')}
                className={cn(
                  'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition',
                  alertLevel === 'important'
                    ? 'border-amber-400 bg-amber-50 text-amber-800'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <AlertTriangle className="h-3 w-3" />
                Importante
              </button>
              {canSendSuperAlert && (
                <button
                  type="button"
                  onClick={() => setAlertLevel('super')}
                  className={cn(
                    'flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold transition',
                    alertLevel === 'super'
                      ? 'border-red-500 bg-red-600 text-white'
                      : 'border-red-200 text-red-600 hover:bg-red-50',
                  )}
                >
                  <ShieldAlert className="h-3 w-3" />
                  Super alerta
                </button>
              )}
            </div>

            {alertLevel === 'super' && (
              <div className="mb-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
                Sonará y vibrará repetidamente en los dispositivos compatibles hasta que cada usuario confirme.
              </div>
            )}

            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Button type="button" variant={showEmojis ? 'secondary' : 'outline'} size="sm" onClick={() => setShowEmojis(v => !v)} aria-expanded={showEmojis}><Smile className="mr-1.5 h-4 w-4 text-amber-500" /> Emojis</Button>
              <Button type="button" variant="outline" size="sm" className="border-amber-300 text-amber-700 dark:text-amber-400" onClick={() => void sendNudge()} disabled={sending || loading || nudgeCooldown > 0} title="Enviar un zumbido a todo el equipo"><BellRing className="mr-1.5 h-4 w-4" /> {nudgeCooldown > 0 ? `Zumbido (${nudgeCooldown}s)` : 'Zumbido'}</Button>
            </div>
            {showEmojis && <div className="mb-2 max-h-48 space-y-2 overflow-y-auto rounded-lg border bg-muted/20 p-2" aria-label="Selector de emojis">{EMOJI_GROUPS.map(group => <div key={group.label}><p className="px-1 text-[10px] font-semibold uppercase text-muted-foreground">{group.label}</p><div className="grid grid-cols-9 gap-1">{group.emojis.map(emoji => <button key={emoji} type="button" onMouseDown={e => e.preventDefault()} onClick={() => insertEmoji(emoji)} aria-label={'Insertar '+emoji} className="flex h-8 items-center justify-center rounded text-xl hover:bg-muted focus-visible:ring-2 focus-visible:ring-primary">{emoji}</button>)}</div></div>)}</div>}
            <div className="flex items-end gap-2">
              <Textarea
                ref={textareaRef}
                value={draft}
                maxLength={2000}
                rows={2}
                placeholder={
                  alertLevel === 'super'
                    ? 'Escribe la Super Alerta...'
                    : 'Escribe un mensaje al equipo...'
                }
                className="min-h-[52px] max-h-32 resize-none"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void sendMessage();
                  }
                }}
              />
              <Button
                size="icon"
                className={cn(
                  'h-12 w-12 shrink-0',
                  alertLevel === 'super' && 'bg-red-600 hover:bg-red-700',
                )}
                disabled={!draft.trim() || sending}
                onClick={() => void sendMessage()}
              >
                {sending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Enter envía · Shift+Enter nueva línea</span>
              <span>{draft.length}/2000</span>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
