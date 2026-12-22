const $=id=>document.getElementById(id);
const allergyNames={peanut:'Peanut',tree_nut:'Tree nuts',dairy:'Dairy',gluten:'Gluten',soy:'Soy',egg:'Egg',shellfish:'Shellfish'};
let token=localStorage.getItem('twiggy_token')||'',profile=null,cart=null,busy=false,lastStatus={},speak=false,liveController=null;
function node(tag,text,cls){const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;return el;}
async function api(path,options={}){
  const response=await fetch(path,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...options.headers}});
  if(!response.ok){let body=await response.json().catch(()=>({}));throw Error(body.error||'Request failed');}
  return response.json();
}
function profileData(){return {city:$('city').value,diet:$('diet').value,address:$('address').value,budget:Number($('budget').value),allergens:[...$('allergens').querySelectorAll('input:checked')].map(el=>el.value)};}
for(const [value,name] of Object.entries(allergyNames)){
  const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=value;label.append(input,document.createTextNode(name));$('allergens').append(label);
}
function showProfile(p){
  profile=p;$('locationName').textContent=p.city;$('city').value=p.city;$('diet').value=p.diet;$('address').value=p.address||'';$('budget').value=p.budget;
  for(const input of $('allergens').querySelectorAll('input'))input.checked=p.allergens.includes(input.value);
  $('safeInfo').textContent=p.diet.toUpperCase()+' · '+(p.allergens.length?p.allergens.map(a=>allergyNames[a]).join(', ')+' avoided':'No listed allergens')+' · ₹'+p.budget+' budget';
}
async function establish(result){
  token=result.token;localStorage.setItem('twiggy_token',token);showProfile(result.user.profile);
  $('authFields').hidden=!!result.user.email;$('profileDialog').close();await syncCart();await syncOrders();startLiveOrders();
}
async function initialize(){
  if(token){try{const user=await api('/api/profile');showProfile(user.profile);$('authFields').hidden=!!user.email;await syncCart();await syncOrders();startLiveOrders();return;}catch{}}
  token='';localStorage.removeItem('twiggy_token');$('profileDialog').showModal();
}
async function saveProfile(e){
  e.preventDefault();$('profileError').textContent='';
  try{
    const data=profileData();
    if(!token){await establish(await api('/api/eval/token',{method:'POST',body:JSON.stringify(data)}));}
    else {const result=await api('/api/profile',{method:'PUT',body:JSON.stringify(data)});showProfile(result.profile);$('profileDialog').close();await syncCart();}
  }catch(err){$('profileError').textContent=err.message;}
}
async function account(signup){
  $('profileError').textContent='';
  try{await establish(await api('/api/auth/'+(signup?'signup':'login'),{method:'POST',body:JSON.stringify({email:$('email').value,password:$('password').value,profile:profileData()})}));}
  catch(err){$('profileError').textContent=err.message;}
}
$('profileForm').addEventListener('submit',saveProfile);$('login').onclick=()=>account(false);$('signup').onclick=()=>account(true);
$('profileButton').onclick=$('location').onclick=()=>{$('profileError').textContent='';$('profileDialog').showModal();};
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>$(b.dataset.close).close();
function money(n){return '₹'+Number(n).toLocaleString('en-IN');}
function showCart(data){
  cart=data;$('cartCount').textContent=data.items.reduce((acc,item)=>acc+item.quantity,0);$('cartItems').replaceChildren();
  if(!data.items.length){const empty=node('div','🛒','empty-cart');empty.append(node('h3','Your cart is empty'),node('p','Ask Genie to find something delicious.'));$('cartItems').append(empty);$('cartSummary').hidden=true;return;}
  for(const item of data.items){
    const row=node('div','','cart-item'),info=node('div',''),controls=node('div','');
    info.append(node('strong',item.name),node('small',item.restaurant_name),node('small',money(item.subtotal)));
    const minus=node('button','−'),plus=node('button','+');minus.setAttribute('aria-label','Decrease '+item.name);plus.setAttribute('aria-label','Increase '+item.name);
    minus.onclick=()=>changeQuantity(item,item.quantity-1);plus.onclick=()=>changeQuantity(item,item.quantity+1);
    controls.append(minus,node('span',' '+item.quantity+' '),plus);row.append(info,controls);$('cartItems').append(row);
  }
  $('cartSummary').hidden=false;$('subtotal').textContent=money(data.total);$('total').textContent=money(data.total);$('eta').textContent=data.eta_minutes+' min';
}
async function syncCart(){if(token)showCart(await api('/api/cart'));}
async function changeQuantity(item,qty){
  if(busy)return;try{showCart(await api('/api/cart/items',{method:'POST',body:JSON.stringify({dish_id:item.dish_id,quantity:qty,operation:'set'})}));}
  catch(error){bubble('agent',error.message);}
}
function bubble(kind,text){$('welcome')?.remove();const entry=node('div',text,'bubble '+kind);$('chatList').append(entry);$('chatList').scrollTop=$('chatList').scrollHeight;return entry;}
function trace(name){const el=node('div','✓ '+name.replaceAll('_',' '),'trace');$('chatList').append(el);$('chatList').scrollTop=$('chatList').scrollHeight;}
function setBusy(value){busy=value;$('send').disabled=value;$('message').disabled=value;}
async function sendMessage(message){
  if(!message.trim()||busy)return;
  if(!token){$('profileDialog').showModal();return;}
  showPage('chat');bubble('user',message);setBusy(true);$('message').value='';
  try{
    const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({message})});
    if(!response.ok)throw Error('Unable to start chat.');
    const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',replyBubble=null;
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      pending+=decoder.decode(value,{stream:true});let boundary;
      while((boundary=pending.indexOf('\n\n'))>=0){
        const line=pending.slice(0,boundary);pending=pending.slice(boundary+2);
        if(!line.startsWith('data: '))continue;
        const event=JSON.parse(line.slice(6));
        if(event.type==='tool')trace(event.name);
        if(event.type==='delta'){
          if(!replyBubble)replyBubble=bubble('agent','');
          replyBubble.textContent+=event.text;$('chatList').scrollTop=$('chatList').scrollHeight;
        }
        if(event.type==='reply'||event.type==='error'){
          if(replyBubble)replyBubble.textContent=event.text;else bubble('agent',event.text);
          if(event.cart)showCart(event.cart);
          if(event.order?.order_id)await syncOrders();
          if(speak&&'speechSynthesis'in window)speechSynthesis.speak(new SpeechSynthesisUtterance(event.text));
        }
      }
    }
    await syncCart();
  }catch(error){bubble('agent',error.message);}
  finally{setBusy(false);$('message').focus();}
}
$('chatForm').onsubmit=e=>{e.preventDefault();sendMessage($('message').value);};
$('message').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();$('chatForm').requestSubmit();}});
document.querySelectorAll('[data-prompt]').forEach(b=>b.onclick=()=>sendMessage(b.dataset.prompt));
$('preview').onclick=async()=>{
  if(busy)return;
  // Preview is routed through the chat agent so its confirmation state remains authoritative.
  sendMessage('review my cart');
};
function showPage(page){
  $('chatView').hidden=page!=='chat';$('ordersView').hidden=page==='chat';
  $('chatNav').classList.toggle('active',page==='chat');$('ordersNav').classList.toggle('active',page!=='chat');
}
$('chatNav').onclick=()=>showPage('chat');$('ordersNav').onclick=()=>{showPage('orders');syncOrders();};
$('newChat').onclick=async()=>{if(!busy&&token){await api('/api/chat/reset',{method:'POST'});showPage('chat');$('chatList').replaceChildren(node('div','Hi! What are you craving today?','bubble agent'));}};
async function syncOrders(){
  if(!token)return;try{renderOrders((await api('/api/orders')).orders);}catch{}
}
function renderOrders(orders){
    $('orderList').replaceChildren();
    if(!orders.length)$('orderList').append(node('p','No orders yet.','muted'));
    for(const o of orders){
      if(lastStatus[o.order_id]&&lastStatus[o.order_id]!==o.status&&o.status!=='CANCELLED')bubble('agent','Delivery update: '+o.order_id+' is '+o.status.replaceAll('_',' ').toLowerCase()+'.');
      lastStatus[o.order_id]=o.status;
      const row=node('article','','order-card');row.append(node('h3',o.order_id),node('p',o.items.map(i=>i.quantity+' × '+i.name).join(', ')),node('p',money(o.total)+' · '+new Date(o.placed_at).toLocaleString()),node('div',o.status.replaceAll('_',' '),'status'));
      if(['PLACED','ACCEPTED','PREPARING'].includes(o.status)){const cancel=node('button','Cancel order','secondary');cancel.onclick=()=>sendMessage('cancel order '+o.order_id);row.append(cancel);}
      $('orderList').append(row);
    }
}
async function startLiveOrders(){
  liveController?.abort();const controller=new AbortController();liveController=controller;
  try{
    const response=await fetch('/api/live-orders',{headers:{Authorization:'Bearer '+token},signal:controller.signal});
    if(!response.ok)throw Error('Tracking disconnected');
    const reader=response.body.getReader(),decoder=new TextDecoder();let pending='';
    for(;;){
      const {done,value}=await reader.read();if(done)break;pending+=decoder.decode(value,{stream:true});let boundary;
      while((boundary=pending.indexOf('\n\n'))>=0){
        const line=pending.slice(0,boundary);pending=pending.slice(boundary+2);
        if(line.startsWith('data: '))renderOrders(JSON.parse(line.slice(6)).orders);
      }
    }
  }catch{}finally{if(!controller.signal.aborted)setTimeout(startLiveOrders,3000);}
}
$('mcpLink').onclick=()=>{if(!token){$('profileDialog').showModal();return;}$('mcpUrl').value=location.origin+'/mcp';$('mcpToken').value=token;$('mcpDialog').showModal();};
$('copyConfig').onclick=async()=>{
  const config={mcpServers:{twiggy:{type:'http',url:location.origin+'/mcp',headers:{Authorization:'Bearer '+token}}}};
  await navigator.clipboard.writeText(JSON.stringify(config,null,2));$('copyConfig').textContent='Copied!';
};
$('voice').onclick=()=>{
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){bubble('agent','Voice recognition is unavailable in this browser. You can type your order.');return;}
  const recognition=new Recognition();recognition.lang='en-IN';recognition.onresult=e=>{$('message').value=e.results[0][0].transcript;speak=true;sendMessage($('message').value);};recognition.onerror=()=>bubble('agent','Microphone unavailable. Please type your order.');recognition.start();
};
initialize();
