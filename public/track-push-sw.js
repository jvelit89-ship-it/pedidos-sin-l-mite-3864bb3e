self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('push',event=>{
 let d;try{d=event.data.json();}catch{return;}
 if(!/^[A-Z0-9]{8}$/.test(d.code)||typeof d.message!=='string')return;
 event.waitUntil(self.registration.showNotification('Agua Santa María · Tu pedido',{body:d.message,tag:'order-'+d.code,data:{code:d.code},icon:'/favicon.ico'}));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();const code=event.notification.data?.code;
 if(/^[A-Z0-9]{8}$/.test(code||''))event.waitUntil(self.clients.openWindow('/track/'+code));
});
