import { allergens, dishes, restaurants } from './store.js';

const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const allergyAliases = { peanuts: 'peanut', groundnuts: 'peanut', nuts: 'tree_nut', 'tree nuts': 'tree_nut', milk: 'dairy', eggs: 'egg', 'shell fish': 'shellfish' };
const corrections = [
  [/\b(?:biriyani|briyani|biryaani)\b/g, 'biryani'], [/\b(?:panner|panir)\b/g, 'paneer'],
  [/\b(?:dosai|dhosha|dosha)\b/g, 'dosa'], [/\bidly\b/g, 'idli'],
  [/\b(?:noodels|noodls)\b/g, 'noodles'], [/\bparantha\b/g, 'paratha'],
  [/\b(?:golgappa|gol gappa|pani poori)\b/g, 'pani puri'], [/\bgulabjamun\b/g, 'gulab jamun'],
  [/\b(?:chiken|chickn)\b/g, 'chicken'], [/\b(?:vegie|veggie)\b/g, 'veg'],
  [/\b(?:chettinad|chettinadu)\b/g, 'chettinad'],
];
export function normalizeFoodText(value) {
  let text = String(value || '').toLowerCase().normalize('NFKC').replace(/[-‐‑–]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [pattern, replacement] of corrections) text = text.replace(pattern, replacement);
  return text;
}
const catalogNames = [...new Set(dishes.map(d => normalizeFoodText(d.name.replace(/\s*\([^)]*\)/g, ''))))];
const foodNames = [...new Set([
  ...catalogNames, 'chicken biryani', 'veg biryani', 'fried rice', 'hakka noodles',
  'biryani', 'paneer', 'dosa', 'idli', 'sambar', 'vada', 'upma', 'noodles', 'rice', 'paratha',
  'chicken', 'fish', 'prawn', 'crab', 'egg', 'salad', 'khichdi', 'chaat', 'thali', 'manchurian',
  'brownie', 'jamun', 'custard', 'chikki', 'roll', 'pizza', 'burger', 'momos', 'samosa',
])].sort((a,b) => b.length-a.length);
const cuisines = [...new Set(restaurants.map(r => r.cuisine.toLowerCase()))];
const restaurantNames = [...restaurants].sort((a,b)=>b.name.length-a.name.length);
export const quantityValue = value => words[value] || Number(value);
export function isBrowseRequest(text, constraints) {
  if (/\b(?:order|place|add|buy|place karo|mangao)\b/.test(text)) return false;
  if (/\b(?:search|find|show|browse|menu|suggest(?:ion)?s?|recommend(?:ation)?s?|options|available|looking for|what can|what should|what is good|what's good|best dishes)\b/.test(text)) return true;
  if (/\b(?:get me|give me|i want|i would like|i'll have|chahiye)\b/.test(text)) return false;
  return !!constraints.dish_query && !constraints.quantity && text.split(' ').length <= 3;
}
export function parseRequest(message, profile) {
  const text = normalizeFoodText(message);
  const constraints = { exclude_allergens: [...profile.allergens] };
  for (const name of [...allergens, ...Object.keys(allergyAliases)]) {
    const pattern = name.replace('_', '[ _-]');
    if (new RegExp('(?:no|without|free of|allergic to|allergy to|avoid)\\s+(?:any\\s+)?'+pattern+'s?\\b|'+pattern+'[ -]free', 'i').test(text)) {
      constraints.exclude_allergens.push(allergyAliases[name] || name);
    }
  }
  constraints.exclude_allergens = [...new Set(constraints.exclude_allergens)];
  const priceMatches = [...text.matchAll(/(?:under|below|within|budget(?: of)?|maximum|max|less than|up to)\s*(?:₹|rs\.?|inr)?\s*([\d,]+)\s*(minutes?|mins?|hours?|hrs?)?/gi)];
  const budget = priceMatches.find(match=>!match[2]) || text.match(/(?:₹|rs\.?|inr)\s*([\d,]+)|([\d,]+)\s*(?:rupees|rs\b)/i);
  if (budget) {
    const amount = Number((budget[1] || budget[2]).replace(/,/g, ''));
    if (amount > 0) constraints.max_total = amount;
  }
  const eta = text.match(/(?:in|within|under|less than|arrives in|delivery in)\s*(\d+)\s*(?:minutes?|mins?)/);
  if (eta && Number(eta[1]) > 0) constraints.max_eta_minutes = Number(eta[1]);
  if (/\b(?:jain)\b/.test(text)) constraints.diet = 'jain';
  else if (/\b(?:eggetarian)\b/.test(text)) constraints.diet = 'eggetarian';
  else if (/\b(?:vegetarian|veg|shakahari)\b/.test(text) && !/non\s*veg/.test(text)) constraints.diet = 'veg';
  if (/\b(?:less spicy|mild|not spicy|low spice|non spicy|kam teekha)\b/.test(text)) constraints.max_spice = 2;
  else if (/\b(?:spicy|teekha|tikha)\b/.test(text)) constraints.min_spice = 4;
  if (/\b(?:cheap|cheapest|lowest price|affordable|budget friendly)\b/.test(text)) constraints.sort = 'price';
  else if (/\b(?:fastest|quick|quickly|fast delivery|jaldi)\b/.test(text)) constraints.sort = 'eta';
  const quantity = text.match(/(?:make it|for|quantity|order|get me|give me|add)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
  if (quantity && quantityValue(quantity[1]) > 0 && quantityValue(quantity[1]) <= 99) constraints.quantity = quantityValue(quantity[1]);
  const explicitVariant = text.match(/\b(regular|large|special|combo)\b/);
  const foodText=text.replace(/(?:no|without|allergic to|allergy to|avoid)\s+(?:any\s+)?(?:eggs?|milk|peanuts?|groundnuts?|nuts?|tree nuts?|shellfish|soy|gluten|dairy)\b/g,'');
  const dish = foodNames.find(name => new RegExp('\\b'+name+'(?:s)?\\b').test(foodText));
  if (dish) {
    constraints.dish_query = dish === 'veg biryani' ? 'veg dum biryani' : dish;
    // A partial dish name may match multiple recipes, so a variant only narrows exact catalog names.
    if (explicitVariant && catalogNames.includes(constraints.dish_query)) constraints.dish_query += ' ('+explicitVariant[1]+')';
  }
  const restaurant = restaurantNames.find(r => text.includes(normalizeFoodText(r.name)));
  if (restaurant) constraints.restaurant_name = restaurant.name;
  else {
    const from = message.match(/\bfrom\s+([\w '&.-]+?)(?:,|\bwhatever\b|\bunder\b|\bplease\b|$)/i);
    if (from) constraints.restaurant_name = from[1].trim();
  }
  const cuisine = cuisines.find(name => text.includes(name) || name === 'desserts' && text.includes('dessert'));
  if (cuisine && !dish) constraints.cuisine = cuisine;
  if (/\b(light|healthy)\b/.test(text) && !constraints.dish_query && !constraints.cuisine) constraints.cuisine = 'healthy';
  return constraints;
}

export function hasFoodCriteria(text, constraints) {
  return !!(constraints.dish_query || constraints.cuisine || constraints.restaurant_name || constraints.max_total ||
    constraints.max_eta_minutes || constraints.min_spice || constraints.max_spice || constraints.diet || constraints.sort ||
    /\b(lunch|dinner|breakfast|meal|food|snack|khana|menu|recommend(?:ation)?s?|suggest(?:ion)?s?|dish|dishes|options|hungry|what (?:can|should) i eat)\b/.test(text));
}
export function rankedChoices(results, sort) {
  const choices = results.restaurants.flatMap(r => r.matching_dishes.map(d => ({ ...d, restaurant: r.name, cuisine: r.cuisine })));
  const compare = sort === 'price' ? (a,b) => a.price-b.price || b.rating-a.rating || a.eta_minutes-b.eta_minutes
    : sort === 'eta' ? (a,b) => a.eta_minutes-b.eta_minutes || b.rating-a.rating || a.price-b.price
    : (a,b) => b.rating-a.rating || a.eta_minutes-b.eta_minutes || a.price-b.price;
  return choices.sort(compare);
}
export function recommendationCards(choices) {
  const unique = [];
  const seen = new Set();
  for (const dish of choices) {
    const key = normalizeFoodText(dish.name);
    if (seen.has(key)) continue;
    seen.add(key); unique.push(dish);
    if (unique.length === 6) break;
  }
  return unique;
}
