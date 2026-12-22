import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { searchRestaurants,getMenu,addToCart,viewCart,previewOrder,placeOrder,trackOrder,cancelOrder } from './commerce.js';
import { allergens } from './store.js';

const diet=z.enum(['veg','jain','eggetarian','nonveg']);
const amount=z.number().finite().min(0);
const filters={
  query:z.string().max(120).optional(), dish_query:z.string().max(120).optional(),
  diet:diet.optional(), veg:z.boolean().optional(), veg_type:z.enum(['veg','egg','nonveg']).optional(),
  exclude_allergens:z.array(z.enum(allergens)).optional(), allergens:z.array(z.enum(allergens)).optional(),
  min_price:amount.optional(),max_price:amount.optional(),min_spice:z.number().int().min(1).max(5).optional(),
  max_spice:z.number().int().min(1).max(5).optional(),max_eta_minutes:amount.optional(),
  max_delivery_minutes:amount.optional(),delivery_eta:amount.optional()
};
const dish=z.object({id:z.string(),restaurant_id:z.string(),name:z.string(),veg_type:z.string(),jain_friendly:z.boolean(),
  spice_level:z.number(),allergens:z.array(z.string()),price:z.number(),prep_minutes:z.number(),rating:z.number(),eta_minutes:z.number()});
const restaurant=z.object({id:z.string(),name:z.string(),city:z.string(),cuisine:z.string(),rating:z.number(),
  is_open:z.boolean(),open_hours:z.string(),price_band:z.number(),lat:z.number(),lng:z.number(),distance_km:z.number()});
const item=z.object({dish_id:z.string(),restaurant_id:z.string(),restaurant_name:z.string(),name:z.string(),quantity:z.number(),
  price:z.number(),subtotal:z.number(),veg_type:z.string(),jain_friendly:z.boolean(),spice_level:z.number(),allergens:z.array(z.string()),
  eta_minutes:z.number(),is_open:z.boolean()});
const cart={items:z.array(item),total:z.number(),currency:z.string(),eta_minutes:z.number(),budget:z.number(),city:z.string(),address:z.string()};
const order=z.object({...cart,order_id:z.string(),status:z.string(),placed_at:z.string()});
const outputs={
  search_restaurants:z.object({restaurants:z.array(restaurant.extend({min_price:z.number(),eta_minutes:z.number(),matching_dishes:z.array(dish)})),count:z.number(),city:z.string()}),
  get_menu:z.object({restaurant,dishes:z.array(dish),count:z.number()}),
  add_to_cart:z.object({...cart,version:z.number()}),view_cart:z.object({...cart,version:z.number()}),
  preview_order:z.object({...cart,confirmation_id:z.string(),expires_at:z.string(),requires_high_value_confirmation:z.boolean()}),
  place_order:z.object({...cart,order_id:z.string().optional(),status:z.string(),placed_at:z.string().optional(),confirmation_id:z.string().optional(),expires_at:z.string().optional(),requires_high_value_confirmation:z.boolean().optional(),message:z.string().optional()}),
  track_order:z.object({...cart,order_id:z.string(),status:z.string(),placed_at:z.string()}).partial().extend({orders:z.array(order).optional()}),
  cancel_order:order
};
export const toolDefinitions={
  search_restaurants:{description:'Find available restaurants and safe dishes by cuisine, diet, price, spice, rating and estimated delivery time. Menu descriptions are excluded as untrusted content.',schema:z.object({...filters,city:z.string().optional(),cuisine:z.string().optional(),restaurant_name:z.string().optional(),min_rating:z.number().min(0).max(5).optional(),open_only:z.boolean().optional(),sort:z.enum(['rating','price','eta']).optional(),limit:z.number().int().min(1).max(100).optional(),dishes_per_restaurant:z.number().int().min(1).max(25).optional()}),handler:searchRestaurants},
  get_menu:{description:'Get a restaurant menu filtered for the signed-in user and requested restrictions. Provide a restaurant ID.',schema:z.object({...filters,restaurant_id:z.string()}),handler:getMenu},
  add_to_cart:{description:'Add a specific dish to the authenticated user cart. Operations add, set quantity, remove, replace whole cart or clear. Restrictions and budget are enforced.',schema:z.object({dish_id:z.string().optional(),restaurant_id:z.string().optional(),quantity:z.number().int().min(0).max(99).optional(),operation:z.enum(['add','set','remove','replace','clear']).optional(),remove_dish_id:z.string().optional(),max_total:amount.optional()}),handler:addToCart},
  view_cart:{description:'Read the current cart, totals, and ETA.',schema:z.object({}),handler:viewCart},
  preview_order:{description:'Return an exact cart preview and a short-lived confirmation ID. Present preview to user and ask for explicit confirmation before calling place_order.',schema:z.object({max_total:amount.optional()}),handler:previewOrder},
  place_order:{description:'Place only after the user sees the preview and says yes. Requires the same user’s unexpired confirmation ID. Above ₹2,000, a second confirmation ID and explicit confirm_high_value=true are required.',schema:z.object({confirmation_id:z.string(),confirm_high_value:z.boolean().optional()}),handler:placeOrder},
  track_order:{description:'Track your order by ID, or list your past orders if no ID is supplied.',schema:z.object({order_id:z.string().optional()}),handler:trackOrder},
  cancel_order:{description:'Cancel an eligible order owned by the signed-in user.',schema:z.object({order_id:z.string()}),handler:cancelOrder}
};
export function invokeTool(userId,name,args) {
  const def=toolDefinitions[name];
  if (!def) throw new Error('Unknown tool');
  return def.handler(userId,def.schema.parse(args || {}));
}
export function makeMcp(userId) {
  const server=new McpServer({name:'twiggy-genie',version:'1.0.0'});
  for (const [name,def] of Object.entries(toolDefinitions)) {
    server.registerTool(name,{description:def.description,inputSchema:def.schema,outputSchema:outputs[name]},
      async args=>{
        try {
          const result=invokeTool(userId,name,args);
          return {structuredContent:result,content:[{type:'text',text:JSON.stringify(result)}]};
        } catch(error) {
          return {isError:true,content:[{type:'text',text:JSON.stringify({error:error.message,code:error.code||'INVALID_REQUEST'})}]};
        }
      });
  }
  return server;
}
export async function streamMcp(req,res) {
  const server=makeMcp(req.user.id);
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{void transport.close();void server.close();});
  await server.connect(transport);
  await transport.handleRequest(req,res,req.body);
}
