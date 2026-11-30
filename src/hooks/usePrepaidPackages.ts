import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

export interface PrepaidPackage {
  id: string;
  customer_id: string;
  product_id: string;
  company_id: string;
  total_units: number;
  remaining_units: number;
  available_units?: number;
  unit_price: number;
  amount_paid: number;
  is_active: boolean;
  notes: string | null;
  vendedor_id: string | null;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  // joined
  products?: { name: string; sku: string };
  customers?: { name: string };
  vendedores?: { name: string };
}

export function usePrepaidPackages(customerId?: string) {
  const [packages, setPackages] = useState<PrepaidPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPackages = useCallback(async () => {
    setLoading(true);
    let query = (supabase as any)
      .from('customer_prepaid_packages')
      .select('*, products(name, sku), customers(name), vendedores(name)')
      .order('created_at', { ascending: false });

    if (customerId) {
      query = query.eq('customer_id', customerId);
    }

    const { data, error: err } = await query;
    if (err) {
      setError(err.message);
    } else {
      setPackages(data || []);
    }
    setLoading(false);
  }, [customerId]);

  useEffect(() => {
    fetchPackages();
  }, [fetchPackages]);

  const createPackage = useCallback(async (data: {
    customer_id: string;
    product_id: string;
    company_id: string;
    total_units: number;
    unit_price: number;
    amount_paid: number;
    notes?: string;
    expires_at?: string;
    vendedor_id?: string;
  }) => {
    const { error: err } = await (supabase as any)
      .from('customer_prepaid_packages')
      .insert({
        ...data,
        remaining_units: data.total_units,
        is_active: true,
      });

    if (err) {
      toast.error('Error al crear paquete prepagado');
      console.error(err);
      return false;
    }
    toast.success('Paquete prepagado creado');
    fetchPackages();
    return true;
  }, [fetchPackages]);

  const deactivatePackage = useCallback(async (packageId: string) => {
    const { error: err } = await (supabase as any)
      .from('customer_prepaid_packages')
      .update({ is_active: false })
      .eq('id', packageId);

    if (err) {
      toast.error('Error al desactivar paquete');
      return false;
    }
    toast.success('Paquete desactivado');
    fetchPackages();
    return true;
  }, [fetchPackages]);

  const getPrepaidBalance = useCallback(async (custId: string, productId: string): Promise<PrepaidPackage | null> => {
    const { data, error: err } = await (supabase as any).rpc('get_prepaid_available', { p_customer: custId, p_product: productId });
    if (err) throw new Error(err.message || 'No se pudo verificar el prepago');
    const rows = (data || []) as PrepaidPackage[];
    return rows.find(p => (p.available_units ?? 0) > 0) || rows[0] || null;
  }, []);


  return {
    packages,
    loading,
    error,
    refetch: fetchPackages,
    createPackage,
    deactivatePackage,
    getPrepaidBalance,
  };
}
