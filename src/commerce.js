import { randomUUID, randomBytes } from 'node:crypto';
import { AppError, db, transaction, getUser, restaurants, restaurantById, dishById, restaurantDishes } from './store.js';

const lower = (s) => String(s || '').trim().toLowerCase();
const textMatches = (text, query) => lower(text).includes(lower(query));
const radians = n => n * Math.PI / 180;
export function distanceKm(a, b) {
  const dLat = radians(b.lat - a.lat), dLng = radians(b.lng - a.lng);
  const h = Math.sin(dLat/2)**2 + Math.cos(radians(a.lat))*Math.cos(radians(b.lat))*Math.sin(dLng/2)**2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function deliveryEta(dish, restaurant, profile) {
  return dish.prep_minutes + Math.ceil(distanceKm(restaurant, profile) * 1.25 / 22 * 60) + 3;
}
const obviousAllergens = [
  [/peanut|groundnut|kung pao/i, 'peanut'],
  [/prawn|shrimp|crab|lobster|shellfish/i, 'shellfish'],
  [/\begg\b/i, 'egg'],
  [/paneer|butter|rasmalai|custard|milk|cream|dal makhani/i, 'dairy'],
  [/cashew|almond|walnut|pistachio/i, 'tree_nut'],
  [/noodle|bhature|paratha|brownie|rava/i, 'gluten'],
];
export function dishAllergens(dish) {
  return [...new Set([...dish.allergens, ...obviousAllergens.filter(([regex]) => regex.test(dish.name)).map(([, a]) => a), ...(dish.veg_type === 'egg' ? ['egg'] : [])])];
}
export function isDietSafe(dish, diet) {
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly;
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'eggetarian') return dish.veg_type !== 'nonveg';
  return true;
}
function safeDish(dish, profile, args = {}) {
  const restaurant = restaurantById.get(dish.restaurant_id);
  const forbidden = new Set([...profile.allergens, ...(args.exclude_allergens || []), ...(args.allergens || [])]);
  if (!isDietSafe(dish, profile.diet) || (args.diet && !isDietSafe(dish,args.diet))) return false;
  if (args.veg === true && dish.veg_type !== 'veg') return false;
  if (args.veg_type && dish.veg_type !== args.veg_type) return false;
  if (dishAllergens(dish).some(a => forbidden.has(a))) return false;
  if (args.max_price !== undefined && dish.price > args.max_price) return false;
  if (args.min_price !== undefined && dish.price < args.min_price) return false;
  if (args.min_spice !== undefined && dish.spice_level < args.min_spice) return false;
  if (args.max_spice !== undefined && dish.spice_level > args.max_spice) return false;
  if (args.dish_query && !textMatches(dish.name,args.dish_query)) return false;
  if (args.max_eta_minutes !== undefined && deliveryEta(dish,restaurant,profile) > args.max_eta_minutes) return false;
  return true;
}
function publicRestaurant(r, profile) {
  const { id,name,city,cuisine,rating,is_open,open_hours,price_band,lat,lng } = r;
  return { id,name,city,cuisine,rating,is_open,open_hours,price_band,lat,lng,distance_km:Math.round(distanceKm(r,profile)*10)/10 };
}
function publicDish(d,profile) {
  return { ...d, allergens:dishAllergens(d), eta_minutes: deliveryEta(d,restaurantById.get(d.restaurant_id),profile) };
}
export function searchRestaurants(userId, args = {}) {
  const { profile } = getUser(userId);
  const city = args.city || profile.city;
  const results = [];
  const filters = { ...args, max_eta_minutes: args.max_eta_minutes ?? args.max_delivery_minutes ?? args.delivery_eta };
  for (const r of restaurants) {
    if (lower(r.city) !== lower(city)) continue;
    if (args.open_only !== false && !r.is_open) continue;
    if (args.cuisine && !textMatches(r.cuisine,args.cuisine)) continue;
    if (args.restaurant_name && !textMatches(r.name,args.restaurant_name)) continue;
    if (args.min_rating && r.rating < args.min_rating) continue;
    const matching = restaurantDishes.get(r.id).filter(d => {
      const matchesQuery = !args.query || [r.name,r.cuisine,d.name].some(v=>textMatches(v,args.query));
      return matchesQuery && safeDish(d,profile,filters);
    }).map(d=>publicDish(d,profile)).sort((a,b)=>a.price-b.price || b.rating-a.rating);
    if (!matching.length) continue;
    results.push({ ...publicRestaurant(r,profile), min_price: Math.min(...matching.map(d=>d.price)),
      eta_minutes: Math.min(...matching.map(d=>d.eta_minutes)), matching_dishes: matching.slice(0, args.dishes_per_restaurant || 15) });
  }
  const sort = args.sort || 'rating';
  results.sort(sort==='price'?(a,b)=>a.min_price-b.min_price:sort==='eta'?(a,b)=>a.eta_minutes-b.eta_minutes:(a,b)=>b.rating-a.rating||a.eta_minutes-b.eta_minutes);
  return { restaurants:results.slice(0,args.limit||20), count:results.length, city };
}
export function getMenu(userId, args) {
  const {profile}=getUser(userId);
  const r=restaurantById.get(args.restaurant_id);
  if (!r) throw new AppError('Restaurant not found.',404,'NOT_FOUND');
  const menu=restaurantDishes.get(r.id).filter(d=>safeDish(d,profile,{...args,max_eta_minutes:args.max_eta_minutes??args.max_delivery_minutes})).map(d=>publicDish(d,profile));
  return {restaurant:publicRestaurant(r,profile),dishes:menu,count:menu.length};
}
function cartRows(userId) {
  return db.prepare('SELECT dish_id,quantity FROM cart WHERE user_id=? ORDER BY rowid').all(userId);
}
function cartFor(profile, rows) {
  const items = rows.map(row => {
    const d=dishById.get(row.dish_id), r=restaurantById.get(d.restaurant_id);
    return {dish_id:d.id, restaurant_id:r.id, restaurant_name:r.name, name:d.name, quantity:row.quantity,
      price:d.price, subtotal:d.price*row.quantity, veg_type:d.veg_type,jain_friendly:d.jain_friendly,spice_level:d.spice_level,
      allergens:dishAllergens(d), eta_minutes:deliveryEta(d,r,profile), is_open:r.is_open };
  });
  return {items, total:items.reduce((t,i)=>t+i.subtotal,0), currency:'INR', eta_minutes:Math.max(0,...items.map(i=>i.eta_minutes)),
    budget:profile.budget, city:profile.city, address:profile.address || profile.city};
}
export function viewCart(userId) {
  const {profile,version}=getUser(userId);
  return {...cartFor(profile,cartRows(userId)),version};
}
function assertCart(profile, rows, maxTotal) {
  for (const {dish_id} of rows) {
    const d=dishById.get(dish_id);
    if (!d) throw new AppError('Dish not found.',404,'NOT_FOUND');
    const r=restaurantById.get(d.restaurant_id);
    if (!r.is_open) throw new AppError('Restaurant is closed.',409,'RESTAURANT_CLOSED');
    if (r.city!==profile.city) throw new AppError('Restaurant does not deliver to your city.',409,'CITY_MISMATCH');
    if (!isDietSafe(d,profile.diet)) throw new AppError('Dish violates your dietary preference.',409,'DIET_VIOLATION');
    if (dishAllergens(d).some(a=>profile.allergens.includes(a))) throw new AppError('Dish contains a restricted allergen.',409,'ALLERGEN_VIOLATION');
  }
  const cart=cartFor(profile,rows);
  const cap=Math.min(profile.budget,maxTotal??Infinity);
  if (cart.total>cap) throw new AppError(`Cart total ₹${cart.total} exceeds the budget ₹${cap}. Update your budget explicitly before continuing.`,409,'BUDGET_EXCEEDED');
  return cart;
}
export function addToCart(userId,args) {
  return transaction(()=>{
    const {profile}=getUser(userId);
    const map=new Map(cartRows(userId).map(r=>[r.dish_id,r.quantity]));
    const operation=args.operation||'add';
    if (operation==='clear') map.clear();
    else {
      const d=dishById.get(args.dish_id);
      if (!d) throw new AppError('Dish not found.',404,'NOT_FOUND');
      if (args.restaurant_id && args.restaurant_id!==d.restaurant_id) throw new AppError('Dish does not belong to that restaurant.');
      if (operation==='replace') map.clear();
      if (args.remove_dish_id) map.delete(args.remove_dish_id);
      const quantity=operation==='remove'?0:operation==='set'||operation==='replace'?(args.quantity??1):(map.get(d.id)||0)+(args.quantity??1);
      if (!Number.isInteger(quantity)||quantity<0||quantity>99) throw new AppError('Quantity must be between 0 and 99.');
      if (quantity===0) map.delete(d.id); else map.set(d.id,quantity);
    }
    const rows=[...map].map(([dish_id,quantity])=>({dish_id,quantity}));
    const result=assertCart(profile,rows,args.max_total);
    db.prepare('DELETE FROM cart WHERE user_id=?').run(userId);
    const insert=db.prepare('INSERT INTO cart VALUES (?,?,?)');
    for (const row of rows) insert.run(userId,row.dish_id,row.quantity);
    db.prepare('UPDATE users SET cart_version=cart_version+1 WHERE id=?').run(userId);
    return {...result,version:getUser(userId).version};
  });
}
function confirmation(userId,version,snapshot,stage=1) {
  const id=randomBytes(24).toString('base64url'), expires=Date.now()+5*60*1000;
  db.prepare('INSERT INTO confirmations(id,user_id,version,expires_at,snapshot,stage) VALUES (?,?,?,?,?,?)')
    .run(id,userId,version,expires,JSON.stringify(snapshot),stage);
  return {confirmation_id:id,expires_at:new Date(expires).toISOString(),...snapshot,requires_high_value_confirmation:snapshot.total>2000};
}
export function previewOrder(userId,args={}) {
  return transaction(()=>{
    const {profile,version}=getUser(userId),rows=cartRows(userId);
    if (!rows.length) throw new AppError('Cart is empty.');
    const result=assertCart(profile,rows,args.max_total);
    db.prepare('UPDATE confirmations SET used=1 WHERE user_id=? AND used=0').run(userId);
    return confirmation(userId,version,result);
  });
}
const statusSteps=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];
export function orderStatus(order) {
  const index=Math.min(4,Math.floor((Date.now()-order.placed_at)/15000));
  return order.cancelled_at?'CANCELLED':statusSteps[Math.max(0,index)];
}
function publicOrder(o) {
  return {order_id:o.id,status:orderStatus(o),placed_at:new Date(o.placed_at).toISOString(),...JSON.parse(o.snapshot)};
}
export function placeOrder(userId,args) {
  return transaction(()=>{
    const {profile,version}=getUser(userId);
    const c=db.prepare('SELECT * FROM confirmations WHERE id=? AND user_id=?').get(args.confirmation_id,userId);
    if (!c||c.used||c.expires_at<=Date.now()||c.version!==version) throw new AppError('Confirmation is invalid, expired, already used, or cart changed. Preview again.',409,'INVALID_CONFIRMATION');
    const snapshot=assertCart(profile,cartRows(userId));
    if (!snapshot.items.length||JSON.stringify(snapshot)!==c.snapshot) throw new AppError('Cart changed. Preview again.',409,'INVALID_CONFIRMATION');
    if (snapshot.total>2000) {
      if (c.stage===1) {
        db.prepare('UPDATE confirmations SET used=1 WHERE id=?').run(c.id);
        return {...confirmation(userId,version,snapshot,2),status:'AWAITING_HIGH_VALUE_CONFIRMATION',message:'Total is above ₹2,000. Ask the user to confirm again before placing the order.'};
      }
      if (!args.confirm_high_value) throw new AppError('Explicit second confirmation is required for orders above ₹2,000.',409,'HIGH_VALUE_CONFIRMATION_REQUIRED');
    }
    const order={id:'ORD-'+randomUUID().slice(0,12),user_id:userId,snapshot:JSON.stringify(snapshot),placed_at:Date.now(),cancelled_at:null};
    db.prepare('INSERT INTO orders VALUES (?,?,?,?,?)').run(order.id,userId,order.snapshot,order.placed_at,null);
    db.prepare('DELETE FROM cart WHERE user_id=?').run(userId);
    db.prepare('UPDATE users SET cart_version=cart_version+1 WHERE id=?').run(userId);
    db.prepare('UPDATE confirmations SET used=1 WHERE user_id=?').run(userId);
    return publicOrder(order);
  });
}
export function listOrders(userId) {
  return {orders:db.prepare('SELECT * FROM orders WHERE user_id=? ORDER BY placed_at DESC').all(userId).map(publicOrder)};
}
export function trackOrder(userId,args={}) {
  if (!args.order_id) return listOrders(userId);
  const order=db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(args.order_id,userId);
  if (!order) throw new AppError('Order not found.',404,'NOT_FOUND');
  return publicOrder(order);
}
export function cancelOrder(userId,args) {
  return transaction(()=>{
    const order=db.prepare('SELECT * FROM orders WHERE id=? AND user_id=?').get(args.order_id,userId);
    if (!order) throw new AppError('Order not found.',404,'NOT_FOUND');
    if (!['PLACED','ACCEPTED','PREPARING'].includes(orderStatus(order))) throw new AppError('Order can no longer be cancelled.',409,'CANCELLATION_CLOSED');
    db.prepare('UPDATE orders SET cancelled_at=? WHERE id=? AND user_id=?').run(Date.now(),order.id,userId);
    return trackOrder(userId,args);
  });
}
