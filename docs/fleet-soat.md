# Control de SOAT
- Fuente manual: https://www.apeseg.org.pe/consultas-soat/ (verificación humana Turnstile).
- API opcional de tercero: https://apisted.com/docs/apeseg/endpoint/apeseg-soat. Activar solo con acceso autorizado contratado.
- Aplicar migración 20261210080000_fleet_soat_checks.sql al PostgreSQL de pedidos.
- Variables de producción (solo servidor): APISTED_SOAT_TOKEN, SUPABASE_SERVICE_ROLE_KEY y CRON_SECRET.
- Cron Vercel diario 12:00 UTC (07:00 Lima); consulta solo placas actualmente autorizadas cuyo último resultado exitoso tiene al menos 7 días. Las fallas no alteran el resultado anterior. Las alertas de vencimiento se calculan en la interfaz diariamente.
- Verificar el cron y una consulta real antes de declarar automatización operativa. No se utiliza ni evade Turnstile.
