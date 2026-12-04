#!/usr/bin/env python3
"""Install the deny-only quality identity guard into the self-hosted Edge dispatcher."""
from pathlib import Path
import sys
p=Path(sys.argv[1])
s=p.read_text()
marker="Deno.serve(async (req: Request) => {"
if "const qualityToken = getAuthToken(req)" not in s:
    if s.count(marker)!=1:
        raise SystemExit("Unexpected dispatcher structure; no change")
    snippet="\n  // Deny-only check: an unverified claim never grants any privileges.\n  // Agents use only the allowlisted PostgREST quality RPCs, not Edge functions.\n  const qualityToken = getAuthToken(req)\n  if (req.method !== 'OPTIONS' && typeof qualityToken === 'string') {\n    try {\n      const claims = jose.decodeJwt(qualityToken)\n      if (claims.role === 'quality_field' || (claims.app_metadata as Record<string, unknown> | undefined)?.quality_agent === true) {\n        return Response.json({error:'Acceso exclusivo a Calidad y visitas'}, {status:403,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Expose-Headers':'x-quality-isolation','x-quality-isolation':'denied','Cache-Control':'no-store'}})\n      }\n    } catch { /* Existing authentication checks still govern other tokens. */ }\n  }\n"
    p.write_text(s.replace(marker,marker+snippet,1))
print("Quality Edge guard present")
