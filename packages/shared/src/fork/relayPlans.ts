// microcode: the self-hosted relay (infra/relay/src/node) has no T3 Chat link, so its tunnel cap
// is the operator's default or per-account override. Clients use this to drop T3 Chat upgrade copy.
export const RELAY_OFFERS_T3CHAT_PLANS: boolean = false;
