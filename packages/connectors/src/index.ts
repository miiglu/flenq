/**
 * @flenq/connectors — shared logic for the per-Worker channel connectors
 * (`docs/connectors-v1.md`). Channel-worker code (apps/connectors/*) consumes
 * these pure, unit-tested primitives. Start with Telegram (reference channel);
 * WhatsApp/Gmail/Email/SMS follow the same package layout.
 */
export * from "./telegram";