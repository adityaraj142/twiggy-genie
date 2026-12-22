# Architecture

```mermaid
flowchart LR
  U[Web browser] -->|Bearer and SSE| W[Express web and REST API]
  A[External MCP assistant] -->|Streamable HTTP + bearer| M[MCP server]
  W --> G[Genie ordering agent]
  G -->|Official MCP SDK client| M
  G -. optional structured parsing .-> L[OpenAI-compatible LLM]
  M --> C[Commerce services]
  W --> C
  C --> D[(SQLite)]
  C --> R[Original catalog JSON]
  D --> T[Time-based order status]
```

## Data model

```mermaid
erDiagram
  USER ||--o{ SESSION : authenticates
  USER ||--o{ CART_ITEM : owns
  USER ||--o{ CONFIRMATION : creates
  USER ||--o{ ORDER : places
  USER ||--o| CONVERSATION : maintains
  RESTAURANT ||--o{ DISH : offers
  DISH ||--o{ CART_ITEM : references
  USER {
    text id PK
    text email
    text password_hash
    text profile
    int cart_version
  }
  SESSION {
    text token_hash PK
    text user_id FK
    int expires_at
  }
  CART_ITEM {
    text user_id FK
    text dish_id
    int quantity
  }
  CONFIRMATION {
    text id PK
    text user_id FK
    int version
    int expires_at
    text snapshot
    int stage
    int used
  }
  ORDER {
    text id PK
    text user_id FK
    text snapshot
    int placed_at
    int cancelled_at
  }
```

Catalog JSON is read-only and indexed in memory with the original identifiers. SQLite stores per-user state. Profile contains diet, allergens, budget, city and delivery address/coordinates. When coordinates are not provided, the city's center is used as a transparent ETA approximation. The estimated delivery time is preparation time plus road-adjusted Haversine distance at 22 km/h and a 3-minute handoff. Orders have immutable item and price snapshots.

## Confirmation

The preview is generated in a transaction and takes a snapshot bound to the current cart revision, user and expiry. Placement repeats all safety checks, compares the snapshot and consumes the credential while atomically creating an order and clearing the cart. For totals above ₹2,000, the first confirmation is consumed and a fresh second-stage credential is issued. The user must explicitly confirm this stage. Replay, cross-user use, expired credentials and stale-cart confirmations are rejected. The simulator uses elapsed time to progress through PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. The server emits order snapshots over SSE.

## Trade-offs

- The agent has a reproducible offline interpreter, with an optional LLM planner for more varied language. No LLM is allowed to bypass commerce rules. The planner handles extraction rather than issuing arbitrary orders.
- Restaurant descriptions are not forwarded to the assistant or UI. This eliminates the supplied injection channel while retaining menu, ratings and price information.
- SQLite works well on one instance with a persistent filesystem and transactional writes. A horizontally scaled deployment would use a shared database and distributed conversation concurrency control.
- ETA is a simulation, not real road routing or an actual food-delivery integration. Order statuses advance every 15 seconds for demonstration.
- A bearer token is a credential. The web client stores it locally for repeat visits. Production deployment should use HTTPS, stronger rate-limit infrastructure, token revocation and a durable database with backups.
- Allergens are checked against dataset labels and common named ingredients. Real food ordering would also need verified kitchen cross-contamination data.
