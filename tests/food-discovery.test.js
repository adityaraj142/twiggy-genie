import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server.js';
import { parseRequest } from '../src/food-search.js';

const profile={city:'Mumbai',diet:'veg',allergens:['peanut'],budget:500};

test('food parser recognizes short names, spelling variants and time-only limits',()=>{
  assert.equal(parseRequest('Dosa',profile).dish_query,'dosa');
  assert.equal(parseRequest('find briyani',profile).dish_query,'biryani');
  const request=parseRequest('show paneer under 300 arriving in 20 minutes',profile);
  assert.equal(request.dish_query,'paneer');
  assert.equal(request.max_total,300);
  assert.equal(request.max_eta_minutes,20);
  const timed=parseRequest('food under 30 minutes',profile);
  assert.equal(timed.max_total,undefined);
  assert.equal(timed.max_eta_minutes,30);
});

test('browse, choose a real recommended dish, review then explicitly confirm',async()=>{
  const app=createApp();
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  async function request(path,token,body){
    const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{})});
    assert.equal(response.status,200);
    return response;
  }
  async function message(token,text){
    const response=await request('/api/chat',token,{message:text});
    return (await response.text()).split('\n').filter(s=>s.startsWith('data: ')).map(s=>JSON.parse(s.slice(6))).find(s=>s.type==='reply');
  }
  try{
    const {token}=await(await request('/api/eval/token',null,profile)).json();
    const greeting=await message(token,'hi');
    assert.equal(greeting.action,'greeting');
    assert(greeting.suggestions.length);
    const found=await message(token,'show dosa under 300');
    assert.equal(found.action,'recommendations');
    assert(found.recommendations.length);
    assert(found.recommendations.every(d=>/dosa/i.test(d.name)&&d.price<=300&&!d.allergens.includes('peanut')&&d.veg_type==='veg'));
    assert.equal((await(await request('/api/cart',token)).json()).items.length,0);
    const picked=found.recommendations[0];
    const preview=await message(token,'choose '+picked.id);
    assert.equal(preview.action,'preview');
    assert.equal(preview.cart.items[0].dish_id,picked.id);
    assert.equal((await(await request('/api/orders',token)).json()).orders.length,0);
    const ordered=await message(token,'yes');
    assert.equal(ordered.action,'ordered');
    const unknown=await message(token,'find pizza');
    assert.equal(unknown.action,'alternative');
    assert(unknown.text.includes('pizza'));
    assert.equal((await(await request('/api/cart',token)).json()).items.length,0);
  } finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
