# Control CITV
- Portal oficial: https://rec.mtc.gob.pe/Citv/ArConsultaCitv. Consulta asistida por el usuario; no se automatiza el CAPTCHA.
- API opcional: https://apisted.com/docs/mtc/endpoint/mtc-revision-tecnica. Usar solo con acceso contratado/autorizado y validar datos reales antes de operar.
- Variables exclusivamente de servidor: APISTED_CITV_TOKEN (o APISTED_SOAT_TOKEN si el mismo token tiene permiso MTC), SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET.
- Cron diario 12:15 UTC, 07:15 Lima. Reconsulta cada placa autorizada si han pasado 7 días desde el último resultado exitoso. El aviso se calcula desde 7 días antes del vencimiento. Un error no reemplaza la última vigencia confirmada.
- Aplicar migración 20261210090000_fleet_citv_checks.sql. Validar cron y una consulta de producción con credenciales antes de afirmar que funciona automáticamente.
