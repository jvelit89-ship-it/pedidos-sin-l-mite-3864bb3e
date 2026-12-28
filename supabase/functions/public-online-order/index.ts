import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { limaDeliveryDate, resolveOnlineDeliveryDate } from "./delivery-date.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const body = await req.json();
    const action = body.action as string;
    // The edge proxy provides the originating IP when available. The database
    // also enforces an independent per-document limit.
    const ip = (req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip") || "unknown").split(",")[0].trim();
    const verify = async (companyId: string, documentId: string, phone: string) => {
      const { data, error } = await supabase.rpc("public_checkout_verify", {
        p_company: companyId, p_document: documentId, p_phone: phone, p_ip: ip,
      });
      if (error || !data?.allowed) return { allowed: false, customer_id: null };
      return { allowed: true, customer_id: data.customer_id as string | null };
    };

    // -------------------- INIT --------------------
    if (action === "init") {
      let companyId = body.companyId as string | null;
      if (!companyId) {
        const { data } = await supabase
          .from("companies")
          .select("id")
          .limit(1)
          .maybeSingle();
        companyId = data?.id ?? null;
      }
      if (!companyId) {
        return json({ error: "No company configured" }, 404);
      }

      const [comp, prods, vends, rules] = await Promise.all([
        supabase.from("companies").select("id, name").eq("id", companyId).maybeSingle(),
        supabase
          .from("products")
          .select("id, name, price, image_url")
          .eq("company_id", companyId)
          .eq("product_type", "final"),
        supabase
          .from("vendedores")
          .select("id, name")
          .eq("company_id", companyId)
          .eq("active", true),
        supabase
          .from("volume_pricing_rules")
          .select(
            "id, product_id, min_quantity, unit_price, promotion_days, is_online_exclusive",
          )
          .eq("company_id", companyId)
          .eq("is_active", true),
      ]);

      return json({
        company: comp.data,
        products: prods.data ?? [],
        vendedores: vends.data ?? [],
        pricingRules: rules.data ?? [],
        minimumDeliveryDate: limaDeliveryDate(),
      });
    }

    // A document alone must never reveal the customer's existence or profile.
    if (action === "lookup") {
      const documentId = String(body.documentId || "").trim();
      const companyId = String(body.companyId || "");
      const phone = String(body.phone || "").trim();
      const empty = { verified: false, customer: null, prices: [], loyalty: null, lastOrder: null };
      if (!companyId || !/^([0-9]{8}|[0-9]{11})$/.test(documentId) || !/^9[0-9]{8}$/.test(phone)) return json(empty);
      const checked = await verify(companyId, documentId, phone);
      if (!checked.allowed) return json({ error: "No fue posible validar. Intenta nuevamente más tarde." }, 429);
      if (!checked.customer_id) return json(empty);

      // Only after the registered phone matches may the checkout hydrate delivery details.
      const [profile, pricesResult, loyaltyResult, lastOrderResult] = await Promise.all([
        supabase.from("customers").select("name,business_name,address")
          .eq("id", checked.customer_id).eq("company_id", companyId).maybeSingle(),
        supabase.from("customer_product_prices").select("product_id,unit_price")
          .eq("customer_id", checked.customer_id).eq("company_id", companyId).eq("is_active", true),
        supabase.from("customer_loyalty_accounts")
          .select("points_balance,lifetime_points_earned,lifetime_spend,delivered_online_orders")
          .eq("customer_id", checked.customer_id).eq("company_id", companyId).maybeSingle(),
        supabase.from("orders")
          .select("total,order_items(product_id,quantity)")
          .eq("customer_id", checked.customer_id).eq("company_id", companyId)
          .neq("status", "cancelled").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
      if (profile.error || pricesResult.error || loyaltyResult.error || !profile.data) {
        return json({ error: "No fue posible cargar los datos. Intenta nuevamente." }, 503);
      }
      const loyalty = loyaltyResult.data;
      const points = Number(loyalty?.points_balance || 0);
      const spend = Number(loyalty?.lifetime_spend || 0);
      return json({
        verified: true,
        customer: { name: profile.data.name || profile.data.business_name || "", address: profile.data.address || "" },
        prices: pricesResult.data || [],
        loyalty: {
          points,
          lifetimePoints: Number(loyalty?.lifetime_points_earned || 0),
          lifetimeSpend: spend,
          deliveredOnlineOrders: Number(loyalty?.delivered_online_orders || 0),
          level: spend >= 5000 ? "Oro" : spend >= 2000 ? "Plata" : "Bronce",
        },
        lastOrder: lastOrderResult.error ? null : lastOrderResult.data || null,
      });
    }

    // -------------------- SUBMIT --------------------
    if (action === "submit") {
      const {
        companyId,
        documentId,
        documentType,
        name,
        phone,
        address,
        vendedorId,
        isFactoryDirect,
        redeemPoints,
        deliveryDate,
        items,
      } = body as {
        companyId: string;
        documentId: string;
        documentType: "dni" | "ruc";
        name: string;
        phone?: string;
        address?: string;
        vendedorId?: string | null;
        isFactoryDirect: boolean;
        redeemPoints?: number;
        deliveryDate?: string | null;
        items: Array<{
          product_id: string;
          quantity: number;
          unit_price: number;
        }>;
      };

      if (!companyId || !documentId || !Array.isArray(items) || !items.length || items.length > 30 || !["dni","ruc"].includes(documentType)) {
        return json({ error: "Datos incompletos" }, 400);
      }
      const scheduledDeliveryDate = resolveOnlineDeliveryDate(deliveryDate);
      if (!scheduledDeliveryDate) {
        return json({ error: "Selecciona una fecha de entrega válida, desde hoy en adelante." }, 400);
      }
      // Basic input validation
      if (documentType === "dni" && !/^\d{8}$/.test(documentId)) {
        return json({ error: "DNI inválido" }, 400);
      }
      if (documentType === "ruc" && !/^\d{11}$/.test(documentId)) {
        return json({ error: "RUC inválido" }, 400);
      }
      const safeName = String(name || "Cliente Sin Nombre").slice(0, 200);
      const safePhone = String(phone || "").slice(0, 20);
      const safeAddress = String(address || "").slice(0, 500);

      if (!safeName.trim() || !safeAddress.trim() || !/^9[0-9]{8}$/.test(safePhone)) return json({ error: "Completa tus datos de contacto" }, 400);
      if (items.some(i => !Number.isInteger(i.quantity) || i.quantity < 1 || i.quantity > 9999) ||
          new Set(items.map(i => i.product_id)).size !== items.length) return json({ error: "Cantidades inválidas" }, 400);
      const checked = await verify(companyId, documentId, safePhone);
      if (!checked.allowed) return json({ error: "No pudimos validar los datos. Intenta más tarde o comunícate con administración." }, 400);
      const { data: existing, error: existingError } = await supabase.from("customers")
        .select("id").eq("document_id", documentId).eq("company_id", companyId).maybeSingle();
      if (existingError) return json({error:"No se pudo validar el pedido"},400);
      // Never overwrite a master customer record from an unauthenticated checkout.
      if (existing && existing.id !== checked.customer_id) return json({error:"No pudimos validar los datos. Verifica el documento y celular registrado o comunícate con administración."},400);
      if (Number(redeemPoints || 0)>0 && !checked.customer_id) return json({error:"Verifica tu documento y celular para aplicar recompensas."},400);
      let customerId: string;
      if (existing) {
        customerId = existing.id;
      } else {
        const { data: created, error: cErr } = await supabase.from("customers").insert({
          company_id: companyId, document_id: documentId, name: safeName, phone: safePhone,
          address: safeAddress, customer_type: documentType === "ruc" ? "mayorista" : "minorista",
        }).select("id").single();
        if (cErr || !created) return json({error:"No se pudo registrar el pedido. Verifica los datos."},400);
        customerId = created.id;
      }

      // Re-validate prices/products server side
      const productIds = items.map((i) => i.product_id);
      const { data: prods } = await supabase
        .from("products")
        .select("id, name, price")
        .in("id", productIds)
        .eq("company_id", companyId)
        .eq("product_type", "final");
      if (!prods || prods.length !== productIds.length) {
        return json({ error: "Producto inválido" }, 400);
      }
      const productMap = new Map(prods.map((p) => [p.id, p]));

      // The server is authoritative for prices. Never trust unit_price sent by
      // the public browser.
      const [{ data: customerPrices }, { data: pricingRules }] = await Promise.all([
        supabase
          .from("customer_product_prices")
          .select("product_id, unit_price")
          .eq("customer_id", customerId)
          .eq("is_active", true)
          .in("product_id", productIds),
        supabase
          .from("volume_pricing_rules")
          .select("product_id, min_quantity, unit_price, promotion_days, is_online_exclusive")
          .eq("company_id", companyId)
          .eq("is_active", true)
          .in("product_id", productIds),
      ]);

      const customerPriceMap = new Map(
        (customerPrices || []).map((price) => [price.product_id, Number(price.unit_price)]),
      );
      const activeRules = pricingRules || [];
      const limaDay = new Date(Date.now() - 5 * 60 * 60 * 1000).getUTCDay();

      const safeItems = items.map((i) => {
        const p = productMap.get(i.product_id)!;
        const qty = Math.max(1, Math.floor(Number(i.quantity) || 0));
        let unit = Number(p.price);

        const customerPrice = customerPriceMap.get(i.product_id);
        if (customerPrice !== undefined) {
          unit = customerPrice;
        } else {
          const applicableRules = activeRules
            .filter((rule) => {
              if (rule.product_id !== i.product_id) return false;
              const days = Array.isArray(rule.promotion_days) ? rule.promotion_days : [];
              if (days.length > 0 && !days.includes(limaDay)) return false;
              return qty >= Number(rule.min_quantity);
            })
            .sort((a, b) => {
              const aHasDays = Array.isArray(a.promotion_days) && a.promotion_days.length > 0;
              const bHasDays = Array.isArray(b.promotion_days) && b.promotion_days.length > 0;
              if (aHasDays && !bHasDays) return -1;
              if (!aHasDays && bHasDays) return 1;
              if (a.is_online_exclusive && !b.is_online_exclusive) return -1;
              if (!a.is_online_exclusive && b.is_online_exclusive) return 1;
              return Number(b.min_quantity) - Number(a.min_quantity);
            });

          if (applicableRules.length > 0) {
            unit = Number(applicableRules[0].unit_price);
          }
        }

        if (!Number.isFinite(unit) || unit < 0) {
          throw new Error("Precio inválido");
        }

        return {
          product_id: p.id,
          product_name: p.name,
          quantity: qty,
          unit_price: unit,
          total: unit * qty,
        };
      });
      const total = safeItems.reduce((a, it) => a + it.total, 0);
      if (safeItems.some((row, index) => Math.abs(row.unit_price - Number(items[index].unit_price)) > 0.005 || !Number.isFinite(Number(items[index].unit_price)))) return json({error:"Las tarifas cambiaron. Regresa al paso de datos y vuelve a validar antes de confirmar."},409);

      let vendedorName = "Directo de Fábrica";
      if (!isFactoryDirect && vendedorId) {
        const { data: v } = await supabase
          .from("vendedores")
          .select("name")
          .eq("id", vendedorId)
          .eq("company_id", companyId)
          .maybeSingle();
        vendedorName = v?.name || "Vendedor";
      }

      const { data: order, error: oErr } = await supabase
        .from("orders")
        .insert({
          company_id: companyId,
          customer_id: customerId,
          customer_name: safeName,
          total,
          status: "pending",
          order_source: "online",
          is_factory_direct: !!isFactoryDirect,
          delivery_address: safeAddress,
          delivery_date: scheduledDeliveryDate,
          vendedor_id: !isFactoryDirect ? vendedorId : null,
          vendedor_name: vendedorName,
        })
        .select("id, tracking_code")
        .single();
      if (oErr) return json({ error: "No se pudo registrar el pedido" }, 400);

      const itemsWithOrder = safeItems.map((it) => ({
        ...it,
        order_id: order.id,
      }));
      const { error: iErr } = await supabase
        .from("order_items")
        .insert(itemsWithOrder);
      if (iErr) { await supabase.from("orders").delete().eq("id",order.id); return json({ error: "No se pudo registrar el detalle del pedido" }, 400); }

      let loyaltyDiscount = 0;
      const requestedRedeemPoints = Number(redeemPoints || 0);
      if (requestedRedeemPoints > 0) {
        const { data: discount, error: redeemError } = await supabase.rpc(
          "apply_loyalty_redemption",
          {
            p_customer_id: customerId,
            p_order_id: order.id,
            p_points: requestedRedeemPoints,
          },
        );

        if (redeemError) {
          console.error("Loyalty redemption error:", redeemError);
          await supabase.from("order_items").delete().eq("order_id", order.id);
          await supabase.from("orders").delete().eq("id", order.id);
          return json({
            error: redeemError.message.includes("INSUFFICIENT_POINTS")
              ? "No tienes puntos suficientes para esa recompensa."
              : "No se pudo aplicar la recompensa. Intenta nuevamente.",
          }, 400);
        }
        loyaltyDiscount = Number(discount || 0);
      }

      const [{ data: finalOrder }, { data: loyaltyAfter }] = await Promise.all([
        supabase
          .from("orders")
          .select("total, loyalty_points_redeemed, loyalty_discount_amount")
          .eq("id", order.id)
          .single(),
        supabase
          .from("customer_loyalty_accounts")
          .select("points_balance")
          .eq("customer_id", customerId)
          .maybeSingle(),
      ]);

      return json({
        success: true,
        orderId: order.id,
        trackingCode: order.tracking_code,
        deliveryDate: scheduledDeliveryDate,
        total: Number(finalOrder?.total ?? total),
        loyaltyDiscount,
        pointsRemaining: checked.customer_id ? Number(loyaltyAfter?.points_balance || 0) : null,
        projectedPoints: Math.max(0, Math.floor(Number(finalOrder?.total ?? total) / 5)),
      });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e: any) {
    console.error("public-online-order error", e);
    return json({ error: "Internal error" }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
