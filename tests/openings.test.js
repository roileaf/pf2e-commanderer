import test from "node:test";
import assert from "node:assert/strict";
import { buildOpeningRules, consumeOpenings, createOpening, expireOpenings } from "../scripts/foundry/openings.js";

const scope = "pf2e-commanderer";
globalThis.game = undefined;
globalThis.fromUuidSync = undefined;
globalThis.foundry = undefined;

const commander = (feats = []) => ({ uuid: "Actor.commander", name: "Commander", signature: "cmd", img: "c.svg",
  abilities: { int: { mod: 4 } }, items: feats.map((slug) => ({ slug })) });

function document(source, parent) {
  const doc = { ...source, id: `item${parent.items.length}`, parent };
  doc.uuid = `Actor.target.Item.${doc.id}`;
  doc.getFlag = (namespace, key) => namespace === scope ? doc.flags?.[scope]?.[key] : undefined;
  doc.update = async (changes) => {
    for (const [path, value] of Object.entries(changes)) {
      const keys = path.split(".");
      let node = doc;
      for (const key of keys.slice(0, -1)) node = node[key] ??= {};
      node[keys.at(-1)] = value;
    }
  };
  doc.delete = async () => { parent.items.splice(parent.items.indexOf(doc), 1); };
  return doc;
}

function targetActor() {
  const actor = { uuid: "Actor.target", signature: "tgt", items: [] };
  actor.createEmbeddedDocuments = async (_type, sources) => sources.map((source) => {
    const doc = document(source, actor);
    actor.items.push(doc);
    return doc;
  });
  actor.deleteEmbeddedDocuments = async (_type, ids) => { actor.items = actor.items.filter((item) => !ids.includes(item.id)); };
  return actor;
}

function world(t, actors) {
  t.mock.property(globalThis, "game", { time: { worldTime: 0 }, combat: null });
  t.mock.property(globalThis, "fromUuidSync", (uuid) => actors.find((actor) => actor.uuid === uuid) ?? null);
  t.mock.property(globalThis, "foundry", { utils: { escapeHTML: (text) => text } });
}

const message = (type, attacker, target = "Actor.target") => ({ actor: attacker, flags: { pf2e: { context: { type, target: { actor: target } } } } });
const guidingShot = { slug: "guiding-shot", name: "Guiding Shot", uuid: "Item.gs", img: "gs.svg" };

test("Guiding Shot opening hands its bonus to any attacker but the commander", () => {
  const rules = buildOpeningRules({ commander: commander(), slug: "guiding-shot", bonus: 2, damaged: false, targetSignature: "tgt", uuid: "Actor.target.Item.x" });
  assert.deepEqual(rules[0], { key: "EphemeralEffect", affects: "origin", selectors: ["attack-roll"], uuid: "Actor.target.Item.x",
    adjustName: false, predicate: [{ not: "origin:signature:cmd" }] });
  assert.deepEqual(rules[1], { key: "FlatModifier", selector: "attack-roll", type: "circumstance", value: 2,
    predicate: ["target:signature:tgt", { not: "self:signature:cmd" }] });
  assert.equal(rules.length, 2);
});

test("Set-Up Strike makes the target off-guard against the next non-commander attacker", () => {
  const rules = buildOpeningRules({ commander: commander(), slug: "set-up-strike", bonus: 1, damaged: false, targetSignature: "tgt", uuid: "u" });
  const ac = rules.find((rule) => rule.selector === "ac");
  assert.equal(ac.value, -2);
  assert.deepEqual(ac.predicate[1], { not: "origin:signature:cmd" });
  assert.equal(rules.some((rule) => rule.selector === "attack-roll" && rule.key === "FlatModifier"), false);
});

test("damaging hit adds Fortunate Blow and Targeting Strike only with the feats", () => {
  const plain = buildOpeningRules({ commander: commander(), slug: "guiding-shot", bonus: 1, damaged: true, targetSignature: "tgt", uuid: "u" });
  assert.equal(plain.length, 2);
  const rules = buildOpeningRules({ commander: commander(["targeting-strike", "fortunate-blow"]), slug: "guiding-shot", bonus: 1, damaged: true, targetSignature: "tgt", uuid: "u" });
  assert.deepEqual(rules[0].selectors, ["attack-roll", "attack-damage"]);
  assert.ok(rules.some((rule) => rule.key === "RollTwice"));
  assert.ok(rules.some((rule) => rule.damageCategory === "precision" && rule.value === 4));
});

test("first non-commander attack consumes the opening; the commander's own attack does not", async (t) => {
  const target = targetActor();
  const leader = commander();
  world(t, [target, leader]);
  await createOpening(target, leader, guidingShot, { bonus: 1, damaged: false });
  assert.equal(target.items.length, 1);
  assert.equal(target.items[0].system.rules[0].uuid, target.items[0].uuid, "ephemeral effect points at itself");
  await consumeOpenings(message("attack-roll", { signature: "cmd" }));
  assert.equal(target.items.length, 1, "commander's attack leaves the opening");
  await consumeOpenings(message("attack-roll", { signature: "ally" }, "Actor.other"));
  assert.equal(target.items.length, 1, "attacks on other creatures leave it");
  await consumeOpenings(message("attack-roll", { signature: "ally" }));
  assert.equal(target.items.length, 0);
});

test("with Targeting Strike the opening lasts through the attacker's damage roll only", async (t) => {
  const target = targetActor();
  const leader = commander(["targeting-strike"]);
  world(t, [target, leader]);
  await createOpening(target, leader, guidingShot, { bonus: 1, damaged: true });
  await consumeOpenings(message("attack-roll", { signature: "ally" }));
  const [opening] = target.items;
  assert.equal(opening.flags[scope].workflow.opening.attackerSignature, "ally");
  assert.deepEqual(opening.system.rules.map((rule) => rule.key), ["EphemeralEffect", "FlatModifier"]);
  assert.deepEqual(opening.system.rules[0].selectors, ["attack-damage"]);
  assert.deepEqual(opening.system.rules[1].predicate, ["target:signature:tgt", "self:signature:ally"]);
  await consumeOpenings(message("damage-roll", { signature: "someone-else" }));
  assert.equal(target.items.length, 1, "another creature's damage leaves it");
  await consumeOpenings(message("damage-roll", { signature: "ally" }));
  assert.equal(target.items.length, 0);
});

test("a new opening replaces the commander's old one and turn start clears them", async (t) => {
  const target = targetActor();
  const leader = commander();
  world(t, [target, leader]);
  await createOpening(target, leader, guidingShot, { bonus: 1, damaged: false });
  await createOpening(target, leader, guidingShot, { bonus: 2, damaged: false });
  assert.equal(target.items.length, 1);
  assert.equal(target.items[0].system.rules[1].value, 2);
  await expireOpenings(leader, [target]);
  assert.equal(target.items.length, 0);
});
