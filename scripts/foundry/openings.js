// Guiding Shot and Set-Up Strike openings live on the target as one effect. Its EphemeralEffect rule
// hands a copy of the effect to whoever attacks the target, so the next attack gets the bonus no matter
// which window rolls it (a Strike Hard response, a sheet Strike, a spell attack). The copy's rules are
// scoped to that attacker against that target, and the commander never benefits. The first eligible
// attack uses the opening up; with Targeting Strike it lasts through that attacker's damage roll.
import { FLAG_SCOPE } from "../constants.js";
import { hasFeat } from "../domain/feat-rules.js";
import { effect } from "./workflow.js";

const ATTACKS = new Set(["attack-roll", "spell-attack-roll"]);
const CREATURES = ["character", "npc", "familiar"];
let registered = false;
let chain = Promise.resolve();

export function openingOf(item) {
  return item?.getFlag?.(FLAG_SCOPE, "workflow")?.opening ?? null;
}

/**
 * Rules for an opening effect. Before the opening is used, any attacker except the commander gets it;
 * once `attackerSignature` is set only that attacker's damage roll still receives the precision damage.
 */
export function buildOpeningRules({ commander, slug, bonus, damaged, targetSignature, uuid, attackerSignature = null }) {
  const commanderSignature = commander.signature;
  const self = attackerSignature ? `self:signature:${attackerSignature}` : { not: `self:signature:${commanderSignature}` };
  const scoped = [`target:signature:${targetSignature}`, self];
  const attackRules = [];
  if (!attackerSignature) {
    if (slug === "guiding-shot") attackRules.push({ key: "FlatModifier", selector: "attack-roll", type: "circumstance", value: bonus, predicate: scoped });
    // Off-guard against the attack: the target's AC sees the attacker as origin.
    if (slug === "set-up-strike") attackRules.push({ key: "FlatModifier", selector: "ac", type: "circumstance", value: -2,
      predicate: [{ or: CREATURES.map((type) => `origin:type:${type}`) }, { not: `origin:signature:${commanderSignature}` }] });
    // PF2e would otherwise delete the whole effect after the fortune roll; consumeOpenings owns that.
    if (damaged && hasFeat(commander, "fortunate-blow")) attackRules.push({ key: "RollTwice", selector: "attack-roll", keep: "higher", removeAfterRoll: false, predicate: scoped });
  }
  const damageRules = damaged && hasFeat(commander, "targeting-strike") ? [{ key: "FlatModifier", selector: "attack-damage", damageCategory: "precision",
    value: commander.abilities?.int?.mod ?? commander.system.abilities.int.mod, predicate: scoped }] : [];
  const selectors = [...(attackerSignature ? [] : ["attack-roll"]), ...(damageRules.length ? ["attack-damage"] : [])];
  return [
    { key: "EphemeralEffect", affects: "origin", selectors, uuid, adjustName: false,
      predicate: [attackerSignature ? `origin:signature:${attackerSignature}` : { not: `origin:signature:${commanderSignature}` }] },
    ...attackRules,
    ...damageRules,
  ];
}

function openingsOn(actor, commanderUuid = null) {
  return [...(actor?.items ?? [])].filter((item) => openingOf(item)
    && (!commanderUuid || item.getFlag(FLAG_SCOPE, "workflow")?.commanderUuid === commanderUuid));
}

/** Put a fresh opening on the target, replacing this commander's earlier one there. */
export async function createOpening(target, commander, item, { bonus, damaged }) {
  const old = openingsOn(target, commander.uuid).map((existing) => existing.id);
  if (old.length) await target.deleteEmbeddedDocuments("Item", old);
  const opening = { slug: item.slug, bonus, damaged, targetSignature: target.signature, attackerSignature: null };
  const lasts = damaged && hasFeat(commander, "targeting-strike") ? " Targeting Strike's precision damage applies to that attack's damage roll." : "";
  const [created] = await effect(target, commander, item, { flags: { opening },
    description: `The next creature other than ${commander.name} to attack this target uses this opening.${lasts}` });
  await created.update({ "system.rules": buildOpeningRules({ commander, ...opening, uuid: created.uuid }) });
  return created;
}

/** Advance or end openings on the target of an attack or damage roll. */
export async function consumeOpenings(message) {
  const context = message?.flags?.pf2e?.context;
  const attacker = message?.actor;
  const target = context?.target?.actor ? globalThis.fromUuidSync?.(context.target.actor) : null;
  if (!attacker || !target || !(ATTACKS.has(context.type) || context.type === "damage-roll")) return;
  for (const item of openingsOn(target)) {
    const opening = openingOf(item);
    const commander = globalThis.fromUuidSync?.(item.getFlag(FLAG_SCOPE, "workflow").commanderUuid);
    if (!commander || attacker.signature === commander.signature) continue;
    if (context.type === "damage-roll") {
      if (opening.attackerSignature === attacker.signature) await item.delete();
      continue;
    }
    // A second attack means the first attacker's damage window has passed.
    const keepForDamage = !opening.attackerSignature && opening.damaged && hasFeat(commander, "targeting-strike");
    if (!keepForDamage) { await item.delete(); continue; }
    const used = { ...opening, attackerSignature: attacker.signature };
    await item.update({ [`flags.${FLAG_SCOPE}.workflow.opening`]: used,
      "system.rules": buildOpeningRules({ commander, ...used, uuid: item.uuid }) });
  }
}

/** Remove a commander's openings when their next turn begins. */
export async function expireOpenings(commander, actors) {
  for (const actor of actors) {
    const ids = openingsOn(actor, commander.uuid).map((item) => item.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  }
}

export function registerOpenings() {
  if (registered) return;
  registered = true;
  Hooks.on("createChatMessage", (message) => {
    if (!game.user.isGM || (game.users.activeGM && game.users.activeGM.id !== game.user.id)) return;
    // One at a time, so an attack and a follow-up message cannot both delete the same opening.
    chain = chain.then(() => consumeOpenings(message)).catch((error) => console.error(`${FLAG_SCOPE} | Opening update failed`, error));
  });
}
