import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const base=process.env.MCP_BASE_URL||'http://127.0.0.1:3000';
const response=await fetch(base+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:500})});
assert(response.ok);
const {token}=await response.json();
const client=new Client({name:'twiggy-smoke',version:'1.0'});
await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{Authorization:'Bearer '+token}}}));
try{
  const tools=await client.listTools();assert.equal(tools.tools.length,8);
  for(const tool of tools.tools){assert(tool.inputSchema);assert(tool.outputSchema);}
  const call=async(name,args)=>{const result=await client.callTool({name,arguments:args});assert(!result.isError,JSON.stringify(result));return result.structuredContent;};
  const found=await call('search_restaurants',{max_price:300,limit:3});assert(found.restaurants.length);
  const dish=found.restaurants[0].matching_dishes[0];await call('add_to_cart',{dish_id:dish.id});
  const preview=await call('preview_order',{});assert(preview.confirmation_id);
  const order=await call('place_order',{confirmation_id:preview.confirmation_id});assert(order.order_id);
  assert.equal((await call('track_order',{order_id:order.order_id})).order_id,order.order_id);
  const replay=await client.callTool({name:'place_order',arguments:{confirmation_id:preview.confirmation_id}});assert(replay.isError);
  console.log('PASS: real MCP SDK client, all 8 typed tools, search/cart/preview/place/track, confirmation replay prevented.');
}finally{await client.close();}
