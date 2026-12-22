import test from 'node:test';
import assert from 'node:assert/strict';
import { createUser,authenticate,restaurants,dishes,restaurantById } from '../src/store.js';
import { searchRestaurants,addToCart,viewCart,previewOrder,placeOrder,trackOrder,cancelOrder,dishAllergens } from '../src/commerce.js';
const user=(profile={})=>createUser({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500,...profile});
const suitable=(u)=>searchRestaurants(u.user.id,{max_price:300}).restaurants[0].matching_dishes[0];
test('dataset contains original ids and full catalog',()=>{assert.equal(restaurants.length,120);assert.equal(dishes.length,3000);assert.equal(dishes[0].id,'D0001');});
test('bearer authentication and isolated carts',()=>{const a=user(),b=user();assert.equal(authenticate(a.token).id,a.user.id);assert.throws(()=>authenticate('bad'));addToCart(a.user.id,{dish_id:suitable(a).id});assert.equal(viewCart(b.user.id).total,0);});
test('allergen, diet, closed restaurant, and budget guardrails',()=>{
  const a=user(),id=a.user.id;
  const available=d=>{const r=restaurantById.get(d.restaurant_id);return r.city==='Bengaluru'&&r.is_open;};
  const allergic=dishes.find(d=>available(d)&&d.veg_type==='veg'&&dishAllergens(d).includes('peanut'));
  const meat=dishes.find(d=>available(d)&&d.veg_type==='nonveg');
  const closed=dishes.find(d=>!restaurantById.get(d.restaurant_id).is_open);
  assert.throws(()=>addToCart(id,{dish_id:allergic.id}),/allergen/i);
  assert.throws(()=>addToCart(id,{dish_id:meat.id}),/diet/i);
  assert.throws(()=>addToCart(id,{dish_id:closed.id}),/closed/i);
  assert.throws(()=>addToCart(id,{dish_id:suitable(a).id,quantity:99}),/budget/i);
  assert.equal(viewCart(id).items.length,0);
});
test('confirmation ownership, revision, expiration, replay, order lifecycle',()=>{
  const a=user(),b=user(),id=a.user.id,d=suitable(a);
  addToCart(id,{dish_id:d.id});let preview=previewOrder(id);
  assert.throws(()=>placeOrder(b.user.id,{confirmation_id:preview.confirmation_id}),/confirmation/i);
  addToCart(id,{dish_id:d.id,operation:'set',quantity:1});
  assert.throws(()=>placeOrder(id,{confirmation_id:preview.confirmation_id}),/confirmation/i);
  preview=previewOrder(id);const order=placeOrder(id,{confirmation_id:preview.confirmation_id});
  assert.equal(order.status,'PLACED');assert.equal(trackOrder(id,{order_id:order.order_id}).status,'PLACED');
  assert.throws(()=>trackOrder(b.user.id,{order_id:order.order_id}));
  assert.throws(()=>placeOrder(id,{confirmation_id:preview.confirmation_id}));
  assert.equal(cancelOrder(id,{order_id:order.order_id}).status,'CANCELLED');
});
test('orders above 2000 require fresh second confirmation',()=>{
  const a=user({budget:10000}),id=a.user.id,d=suitable(a);
  addToCart(id,{dish_id:d.id,quantity:Math.ceil(2001/d.price)});
  const first=previewOrder(id);
  const second=placeOrder(id,{confirmation_id:first.confirmation_id,confirm_high_value:true});
  assert.equal(second.status,'AWAITING_HIGH_VALUE_CONFIRMATION');
  assert.throws(()=>placeOrder(id,{confirmation_id:second.confirmation_id}),/second confirmation/i);
  assert.equal(placeOrder(id,{confirmation_id:second.confirmation_id,confirm_high_value:true}).status,'PLACED');
});
test('search filters and prompt injection isolation',()=>{
  const a=user(),result=searchRestaurants(a.user.id,{max_price:300,max_eta_minutes:30,min_spice:3});
  for(const r of result.restaurants){assert(!('description' in r));assert(r.is_open);for(const d of r.matching_dishes){assert(d.price<=300);assert(d.eta_minutes<=30);assert(d.spice_level>=3);assert(!d.allergens.includes('peanut'));}}
});
