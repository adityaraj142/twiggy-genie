import express from 'express';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AppError,authenticate,createUser,login,credentialsSchema,profileSchema,updateProfile,getUser,restaurants,dishes,saveConversation } from './store.js';
import { invokeTool,toolDefinitions,streamMcp } from './mcp.js';
import { listOrders,trackOrder } from './commerce.js';
import { runAgent } from './agent.js';

export function createApp() {
  const app=express();
  app.disable('x-powered-by');
  app.use(express.json({limit:'200kb'}));
  app.use((req,res,next)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    if(req.path.startsWith('/api/')||req.path==='/mcp')res.setHeader('Cache-Control','no-store');
    next();
  });
  const limits=new Map();
  const rateLimit=(max,windowMs)=> (req,res,next)=>{
    const key=req.path+'|'+req.ip;
    const now=Date.now(); let entry=limits.get(key);
    if(!entry||entry.until<now){entry={count:0,until:now+windowMs};limits.set(key,entry);}
    if(++entry.count>max)return res.status(429).json({error:'Too many requests. Try again later.'});
    for(const [k,v] of limits)if(v.until<now)limits.delete(k);
    next();
  };
  const auth=(req,res,next)=>{
    try {req.token=req.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];req.user=authenticate(req.token);next();}
    catch(error){res.setHeader('WWW-Authenticate','Bearer realm="twiggy"');next(error);}
  };
  app.get('/health',(_req,res)=>res.json({status:'ok',restaurants:restaurants.length,dishes:dishes.length}));
  app.post('/api/auth/signup',rateLimit(20,60000),(req,res)=>{
    const credentials=credentialsSchema.parse(req.body);
    const profile=profileSchema.parse(req.body.profile||{});
    res.status(201).json(createUser(profile,credentials));
  });
  app.post('/api/auth/login',rateLimit(20,60000),(req,res)=>res.json(login(credentialsSchema.parse(req.body))));
  app.post('/api/eval/token',rateLimit(100,60000),(req,res)=>{
    if(process.env.EVAL_ENABLED==='false')throw new AppError('Evaluation endpoint disabled.',404);
    res.json(createUser(profileSchema.parse(req.body)));
  });
  app.get('/api/profile',auth,(req,res)=>res.json(getUser(req.user.id)));
  app.put('/api/profile',auth,(req,res)=>{
    const profile={...req.user.profile,...req.body};
    if(req.body.city&&req.body.city!==req.user.profile.city&&req.body.lat===undefined&&req.body.lng===undefined){
      delete profile.lat;delete profile.lng;
    }
    res.json({profile:updateProfile(req.user.id,profile)});
  });
  app.get('/api/catalog',auth,(req,res)=>{
    res.json(invokeTool(req.user.id,'search_restaurants',{query:req.query.q||undefined,limit:20}));
  });
  app.get('/api/restaurants',auth,(req,res)=>{
    const args={...req.query};
    for(const key of ['max_price','min_price','min_rating','min_spice','max_spice','max_eta_minutes','max_delivery_minutes','limit'])if(args[key]!==undefined)args[key]=Number(args[key]);
    if(args.veg!==undefined)args.veg=args.veg==='true';
    if(args.open_only!==undefined)args.open_only=args.open_only!=='false';
    if(typeof args.exclude_allergens==='string')args.exclude_allergens=args.exclude_allergens.split(',');
    res.json(invokeTool(req.user.id,'search_restaurants',args));
  });
  app.get('/api/restaurants/:id/menu',auth,(req,res)=>res.json(invokeTool(req.user.id,'get_menu',{restaurant_id:req.params.id})));
  app.get('/api/cart',auth,(req,res)=>res.json(invokeTool(req.user.id,'view_cart',{})));
  app.post('/api/cart/items',auth,(req,res)=>res.json(invokeTool(req.user.id,'add_to_cart',req.body)));
  app.post('/api/orders/preview',auth,(req,res)=>res.json(invokeTool(req.user.id,'preview_order',req.body)));
  app.post('/api/orders',auth,(req,res)=>res.json(invokeTool(req.user.id,'place_order',req.body)));
  app.get('/api/orders',auth,(req,res)=>res.json(listOrders(req.user.id)));
  app.get('/api/orders/:id',auth,(req,res)=>res.json(trackOrder(req.user.id,{order_id:req.params.id})));
  app.post('/api/orders/:id/cancel',auth,(req,res)=>res.json(invokeTool(req.user.id,'cancel_order',{order_id:req.params.id})));
  app.post('/api/tools/:name',auth,(req,res)=>{
    if(!Object.hasOwn(toolDefinitions,req.params.name))throw new AppError('Tool not found.',404);
    res.json(invokeTool(req.user.id,req.params.name,req.body));
  });
  app.post('/mcp',auth,async(req,res)=>{
    const origin=req.get('Origin');
    if(origin){
      const allowed=[process.env.PUBLIC_URL,`https://${req.get('Host')}`,`http://${req.get('Host')}`].filter(Boolean);
      if(!allowed.includes(origin))return res.status(403).json({error:'Origin not allowed'});
    }
    await streamMcp(req,res);
  });
  app.get('/mcp',auth,(_req,res)=>res.status(405).set('Allow','POST').end());
  app.delete('/mcp',auth,(_req,res)=>res.status(405).set('Allow','POST').end());
  app.post('/api/chat',auth,async(req,res)=>{
    const {message}=z.object({message:z.string().trim().min(1).max(1000)}).parse(req.body);
    res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.flushHeaders();
    const write=(event)=>{if(!res.writableEnded)res.write(`data: ${JSON.stringify(event)}\n\n`);};
    const emit=(event)=>{
      if(event.type==='reply'){
        for(const part of event.text.match(/.{1,42}(?:\s|$)|.{1,42}/gs)||[])write({type:'delta',text:part});
      }
      write(event);
    };
    try{
      const baseUrl='http://127.0.0.1:'+req.socket.localPort;
      const result=await runAgent({userId:req.user.id,token:req.token,message,baseUrl,emit});
      emit({type:'done',tool_calls:result.tool_calls});
    }catch(error){emit({type:'error',text:error.message});}
    res.end();
  });
  app.post('/api/chat/reset',auth,(req,res)=>{saveConversation(req.user.id,{});res.json({ok:true});});
  app.get('/api/live-orders',auth,(req,res)=>{
    res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
    const send=()=>res.write(`data: ${JSON.stringify(listOrders(req.user.id))}\n\n`);
    send();const timer=setInterval(send,3000);req.on('close',()=>clearInterval(timer));
  });
  app.use(express.static(fileURLToPath(new URL('../public/',import.meta.url))));
  app.use((req,res)=>res.status(404).json({error:'Not found'}));
  app.use((error,req,res,_next)=>{
    if(res.headersSent)return res.end();
    const validation=error instanceof z.ZodError;
    const status=validation?400:error.status||500;
    const message=validation?error.issues.map(i=>i.path.join('.')+': '+i.message).join('; '):status===500?'Internal server error':error.message;
    if(status===500)console.error(error);
    res.status(status).json({error:message,code:validation?'VALIDATION_ERROR':error.code||'ERROR'});
  });
  return app;
}
const entry=process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url);
if(entry){
  const port=Number(process.env.PORT||3000);
  createApp().listen(port,'0.0.0.0',()=>console.log(`Twiggy Genie is running on http://localhost:${port}`));
}
