const fs=require('node:fs'),cp=require('node:child_process'),push=require('web-push');
const keys=JSON.parse(fs.readFileSync('/opt/innsanma-tracking-push/vapid.json','utf8'));
push.setVapidDetails('https://pedidos.innsanma.com',keys.publicKey,keys.privateKey);
function db(sql){return cp.execFileSync('docker',['exec','-i','supabase-db','psql','-X','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-Atq'],{input:sql,encoding:'utf8',maxBuffer:2e6}).trim();}
function endpointAllowed(endpoint){try{const u=new URL(endpoint);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&(['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(u.hostname)||u.hostname.endsWith('.push.apple.com')||u.hostname.endsWith('.notify.windows.com'));}catch{return false;}}
(async()=>{
 db("UPDATE tracking_push_outbox SET status='failed',completed_at=now() WHERE (status='sending' AND created_at<now()-interval '10 minutes') OR (status='pending' AND created_at<now()-interval '2 days'); DELETE FROM tracking_push_outbox WHERE created_at<now()-interval '30 days';");
 const rows=JSON.parse(db("WITH claimed AS (UPDATE tracking_push_outbox SET status='sending' WHERE id IN (SELECT id FROM tracking_push_outbox WHERE status='pending' ORDER BY id LIMIT 25 FOR UPDATE SKIP LOCKED) RETURNING *) SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'sid',s.id,'endpoint',s.endpoint,'p256dh',s.p256dh,'auth',s.auth_key,'message',c.message,'code',c.tracking_code)),'[]') FROM claimed c JOIN tracking_push_subscriptions s ON s.id=c.subscription_id;"));
 for(const r of rows){let ok=false;try{if(!endpointAllowed(r.endpoint))throw Error('Endpoint inválido');await push.sendNotification({endpoint:r.endpoint,keys:{p256dh:r.p256dh,auth:r.auth}},JSON.stringify({message:r.message,code:r.code}),{TTL:86400,timeout:10000});ok=true;}catch(e){if([404,410].includes(e.statusCode)&&/^[0-9a-f-]{36}$/.test(r.sid))db("DELETE FROM tracking_push_subscriptions WHERE id='"+r.sid+"';");}
 if(Number.isSafeInteger(r.id))db("UPDATE tracking_push_outbox SET status='"+(ok?'sent':'failed')+"',completed_at=now() WHERE id="+r.id+";");}
 if(rows.length)console.log(new Date().toISOString(),'processed',rows.length);
})().catch(()=>{console.error('Tracking push worker failed');process.exitCode=1;});
