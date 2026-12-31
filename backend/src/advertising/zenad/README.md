These files are adapted from [ZenAd](https://github.com/jwoerner42/ZenAd/tree/8871919f9b872faca82eaca0bde1a9c0576c4c6d) (Apache-2.0, see LICENSE and NOTICE). This directory is the vendored source boundary.

- core, decision-engine, shared, verification, brand-safety and vast-generator come from packages/<name>/src/index.ts. Local imports replace workspace aliases. The core Drizzle re-export is omitted. Shared keeps the ID, clock and ranking helpers with Node UUIDs in place of nanoid and no logger or tracing setup.
- The decision engine accepts both formats for mixed-format feed slots and uses UTC for daily pacing to match the PostgreSQL ledger. When the app supplies viewer history, it rotates eligible campaigns of equal priority before comparing bids.
- The brand safety classifier supports optional whole-word matching for normalized ad text. Existing inventory checks keep substring matching.
- billing.ts, formats.ts and moderation.ts are from packages/billing/src/billing.ts and packages/creative/src/{formats,moderation}.ts.

The surrounding Nest adapter supplies the inventory, authenticated users, application-specific slots, persistence and Stripe credit reconciliation. Do not run ZenAd's demo reset SQL on the messaging database.
