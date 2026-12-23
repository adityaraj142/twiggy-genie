// Each food family maps to one tile in our local, illustrative photography sheet.
const foodFamilies = [
  ['dosa', /dosa/i], ['biryani', /biryani/i], ['paneer', /paneer/i], ['idli', /idli|medu vada|upma/i],
  ['noodles', /noodle|manchurian/i], ['pav', /pav|dabeli|roll/i], ['salad', /salad|sprouts|khichdi|bowl/i], ['dessert', /jamun|brownie|custard|rasmalai|chikki|dessert/i],
  ['chicken', /chicken|rogan josh/i], ['rice', /rice|egg/i], ['fish', /fish|prawn|crab/i], ['dal', /dal/i],
  ['chole', /chole|bhature/i], ['chaat', /puri|chaat/i], ['paratha', /paratha/i], ['thali', /thali/i],
];
export function foodPhoto(name, className='food-photo') {
  const family=foodFamilies.find(([,pattern])=>pattern.test(name))?.[0]||'thali';
  const image=document.createElement('div');
  image.className='food-photo '+className;
  image.dataset.food=family;
  image.setAttribute('role','img');
  image.setAttribute('aria-label','Illustrative food photograph for '+name);
  return image;
}
