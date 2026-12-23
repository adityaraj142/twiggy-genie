# Twiggy Genie

Twiggy Genie is a food-ordering assistant for the supplied India AI Open dataset. It offers an authenticated commerce API, a remote Model Context Protocol server and a web chat with a live cart and order timeline. All user data and ordering decisions are enforced in the commerce layer.

- Live application: https://twiggy-genie-kfkb.onrender.com/
- Public MCP endpoint: https://twiggy-genie-kfkb.onrender.com/mcp
- Repository: https://github.com/adityaraj142/twiggy-genie

## Run locally

Requires Node.js 22.13 or newer. The original dataset contains 120 restaurants and 3,000 dishes across six cities.

```sh
npm ci
npm start
```

Open http://localhost:3000. The first visit opens the profile setup. Choose city, diet, allergens, address and budget. Save preferences to use a fresh demo account, or register and log in with an email and password. For a test login, create `tester@example.com` with the example password `TwiggyDemo2026!` locally. Create a different demo account for parallel tests.

Copy `.env.example` to `.env` to override defaults. The app works without an LLM API key. If you provide an OpenAI-compatible key, the agent uses a constrained language-planning tool in addition to its deterministic interpreter. The LLM does not receive raw restaurant descriptions, credentials or authority to place orders. The default evaluation runs without any API key.

## MCP contract

Create a new evaluation account with the exact required endpoint.

```sh
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

The response includes `token` and the new user. Use it as `Authorization: Bearer TOKEN`.
The remote MCP URL is `http://localhost:3000/mcp` (or your deployed HTTPS domain + `/mcp`).
The server uses the official Model Context Protocol SDK with Streamable HTTP and stateless request handling.

In Cursor, use this configuration, substituting your endpoint and token. It also works in MCP clients that support remote HTTP and custom authorization headers. In MCP Inspector, choose Streamable HTTP and enter the same bearer token/header.

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "http://localhost:3000/mcp",
      "headers": {"Authorization": "Bearer YOUR_TOKEN"}
    }
  }
}
```

| Tool | Main arguments |
| --- | --- |
| search_restaurants | city, query, cuisine, dish_query, diet, max_price, min_rating, max_eta_minutes, exclude_allergens |
| get_menu | restaurant_id, optional dietary and price filters |
| add_to_cart | dish_id, quantity, operation (add/set/remove/replace/clear), optional max_total |
| view_cart | none |
| preview_order | optional max_total |
| place_order | confirmation_id, confirm_high_value when required |
| track_order | optional order_id (omit to list orders) |
| cancel_order | order_id |

Call `search_restaurants`, choose an ID from `matching_dishes`, call `add_to_cart`, then `preview_order`. Show the preview and ask the user to confirm. Call `place_order` only after receiving a yes. For orders above ₹2,000, the first place call produces a second credential and the client must ask again. Use the new ID with `confirm_high_value: true` only after the second confirmation. Cart edits and profile changes invalidate credentials. The same bearer token must be used through the complete flow.

Real SDK client verification, with the server running:

```sh
npm run mcp:smoke
```

## REST API

All endpoints except health, signup, login and evaluator token require a bearer token.

| Method | Endpoint |
| --- | --- |
| GET | /health |
| POST | /api/auth/signup |
| POST | /api/auth/login |
| POST | /api/eval/token |
| GET / PUT | /api/profile |
| GET | /api/restaurants |
| GET | /api/restaurants/:id/menu |
| GET | /api/cart |
| POST | /api/cart/items |
| POST | /api/orders/preview |
| POST / GET | /api/orders |
| GET | /api/orders/:id |
| POST | /api/orders/:id/cancel |
| POST | /api/chat (SSE) |
| GET | /api/live-orders (SSE) |
| POST | /mcp (Streamable HTTP) |

## Guardrails and features

- Password hashes use salted scrypt and tokens are random, hashed at rest, associated with an individual user and expire.
- Diet and allergen restrictions are checked on search, menu, cart and checkout. Named allergen ingredients are also conservatively inferred when dataset metadata omits them.
- Orders cannot exceed the profile or stated order budget, or use a closed restaurant. The total is calculated by the server from catalog prices.
- A confirmation ID expires after five minutes and is single-use, bound to the user and cart version. High-value orders need a separate confirmation.
- Restaurant descriptions are excluded from the agent/MCP data surface. Other catalog fields are ordinary data, rendered as text.
- Multi-turn quantities, swaps, safe alternatives, ambiguous-request clarification, past-order memory, streaming chat, tool trace and pushed order updates.
- Fast menu discovery accepts short dish names and common spellings. Search results include locally stored illustrative food photography, ratings, prices and delivery estimates. A user can select a recommendation to prepare a validated order preview.
- Common food queries are handled locally; optional model interpretation has a 2.5-second timeout. Voice playback and microphone input are available in compatible browsers.
- Browser voice input/output is available where the Web Speech API is supported. Common Hinglish confirmation words are supported. Group ordering and weather recommendations are not implemented.

## Reproducible results

```sh
npm test
npm run eval
```

The evaluator starts an isolated server, creates a new profile for each of the 40 original intents, invokes the web agent and MCP tools end to end, checks cart constraints and verifies that no order is placed before a confirmation. For intents requiring ordering, it then sends a separate affirmative turn and checks the resulting order.

Local measured run (deterministic mode):

| Metric | Result |
| --- | ---: |
| Sample intents | 40 |
| Successful tasks | 40 / 40 (100%) |
| Observed constraint violations | 0 |
| Average MCP tool calls | 3.55 |
| Average latency | 54 ms |
| Model API cost | $0.00 |

See [reports/eval-results.json](reports/eval-results.json) for the exact results and per-intent details. These measurements cover the provided sample set and local environment. Hidden tests and external LLM performance have not been measured. If evaluating a remote instance set `EVAL_BASE_URL`; external model costs are reported as unknown.

## Deployment

The included Dockerfile and Render blueprint deploy the same Express server, frontend, HTTP MCP endpoint, and SSE endpoints as one service. The public application was deployed successfully to Render's free Singapore region and verified using a fresh profile and a real MCP SDK client. To reproduce deployment, connect this public GitHub repository as a Docker web service, or create a Blueprint from `render.yaml`. The free plan may sleep or reset local disk across restarts. For durable hosted data, configure a persistent disk mounted on `DATA_DIR` (or deploy to a server with persistent volume storage); external hosting and uptime depend on the chosen platform.

For local Docker:

```sh
docker build -t twiggy-genie .
docker run --rm -p 3000:3000 -v twiggy-data:/app/runtime twiggy-genie
```

Verify a deployed `/health`, create a test token and run `MCP_BASE_URL=https://your-host npm run mcp:smoke`. Check the live web link in a private browser. Never commit an actual API key, local SQLite database or private user credentials.

## Engineering

See [ARCHITECTURE.md](ARCHITECTURE.md) for the architecture diagram, data model and trade-offs. The supplied original IDs are preserved. The repository includes automated guardrail tests and CI.

### AI usage log

Codex assisted with reading the brief, implementing the project, writing the MCP integration, frontend, test/evaluation scripts and documentation, and running local tests. The deterministic evaluator used no external model API. An optional OpenAI-compatible planner can be configured for natural-language interpretation. The local food photography sheet was generated with OpenAI ImageGen using a sixteen-dish Indian menu prompt and is illustrative. Review the implementation and verify the deployed instance before submitting.
