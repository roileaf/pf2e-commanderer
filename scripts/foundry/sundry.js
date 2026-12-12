// Optional integration with Sundry's reaction tracker. Sundry marks a spent reaction with an
// "Effect: Reaction Used" counter when a reaction item is posted or (optionally) an off-turn attack is
// rolled. During a tactic response Commanderer holds those automatic marks back and records the
// reaction itself, so a Drilled response never spends the squadmate's reaction and a non-Strike
// response still does. Everything is a no-op when Sundry is absent or its tracker is off.
import { FLAG_SCOPE } from "../constants.js";
import { combatRoundKey } from "../domain/rules.js";

const SUNDRY_ID = "sundry";
const USED_SLUG = "effect-reaction-used";
const RESPONDING_FLAG = "sundryResponding";
let registered = false;

export function sundryTracksReactions() {
  if (globalThis.game?.modules?.get?.(SUNDRY_ID)?.active !== true) return false;
  if (typeof globalThis.sundry?.api?.reactionUsed !== "function") return false;
  try { return game.settings.get(SUNDRY_ID, "track.reaction-usage") !== "off"; }
  catch { return false; }
}

function responding(actor) {
  const flag = actor?.getFlag?.(FLAG_SCOPE, RESPONDING_FLAG);
  return Boolean(flag && flag === combatRoundKey(globalThis.game?.combat));
}

function isUsedEffect(item) {
  return (item?.slug ?? item?.system?.slug) === USED_SLUG;
}

// Sundry creates its marks on the GM client while a response's chat cards arrive, so the veto runs
// wherever the effect is created. The flag carries the round so a stale one cannot block later marks.
export function registerSundryReactions() {
  if (registered) return;
  registered = true;
  Hooks.on("preCreateItem", (item) => {
    if (isUsedEffect(item) && responding(item.parent)) return false;
  });
  Hooks.on("preUpdateItem", (item, changes) => {
    if (!isUsedEffect(item) || !responding(item.parent)) return;
    const badge = foundry.utils.getProperty(changes, "system.badge.value");
    if (badge !== undefined && Number(badge) > Number(item.system?.badge?.value ?? 0)) return false;
  });
}

/** Hold Sundry's automatic marks back while this actor answers a tactic. */
export async function beginSundryResponse(actor) {
  if (!sundryTracksReactions()) return false;
  await actor.setFlag(FLAG_SCOPE, RESPONDING_FLAG, combatRoundKey(game.combat));
  return true;
}

/** Stop holding marks back; record one spent reaction when the response used it. */
export async function endSundryResponse(actor, { spentReaction = false } = {}) {
  if (actor?.getFlag?.(FLAG_SCOPE, RESPONDING_FLAG) !== undefined) await actor.unsetFlag(FLAG_SCOPE, RESPONDING_FLAG);
  if (spentReaction && actor?.combatant && sundryTracksReactions()) globalThis.sundry.api.reactionUsed([actor]);
}
