import test from "node:test";
import assert from "node:assert/strict";

import { itemChangeMatters, syncPassiveFeats } from "../scripts/foundry/passive-feats.js";

// Foundry's document methods assign parent and pack onto the options object they are given.
function companionWorld() {
  const operations = [];
  const record = (operation, parent) => {
    operation.parent = parent;
    operation.pack = null;
    operations.push(operation);
  };
  const companion = { id: "pet", uuid: "Actor.pet", items: [], getFlag: () => null };
  companion.createEmbeddedDocuments = async (_type, sources, operation = {}) => {
    record(operation, companion);
    for (const source of sources) {
      const item = { id: "aura", _source: source, flags: source.flags, system: source.system,
        getFlag: (scope, key) => source.flags[scope]?.[key] };
      item.update = async (changes, options = {}) => { record(options, companion); source.system.rules = changes["system.rules"]; };
      item.delete = async (options = {}) => { record(options, companion); companion.items = []; };
      companion.items.push(item);
    }
  };
  const flags = {
    companion: { actorUuid: companion.uuid, tokenUuid: "Scene.s.Token.pet", banner: true },
    squad: [{ actorUuid: companion.uuid }],
  };
  const commander = { id: "cmd", uuid: "Actor.cmd", level: 6, rollOptions: { all: {} },
    items: [{ slug: "commanders-companion" }], getFlag: (_scope, key) => flags[key] };
  return { commander, companion, flags, operations };
}

test("passive sync writes survive Foundry mutating the options object", async () => {
  const { commander, companion, flags, operations } = companionWorld();
  const patch = {
    game: { user: { id: "gm", isGM: true }, users: { activeGM: null }, actors: [commander, companion], combat: null, time: { worldTime: 0 } },
    canvas: { scene: { getFlag: () => ({}) }, tokens: { placeables: [] } },
    foundry: { utils: { escapeHTML: (text) => text } },
    fromUuid: async (uuid) => uuid === companion.uuid ? companion : null,
    fromUuidSync: () => null,
  };
  const previous = Object.fromEntries(Object.keys(patch).map((key) => [key, globalThis[key]]));
  Object.assign(globalThis, patch);
  try {
    await syncPassiveFeats();
    assert.equal(companion.items[0].system.rules[0].radius, 30, "the companion receives the banner aura");

    commander.items.push({ slug: "battle-tested-companion" });
    await syncPassiveFeats();
    assert.equal(companion.items[0].system.rules[0].radius, 40, "Battle-Tested Companion widens the aura");

    flags.companion.banner = false;
    await syncPassiveFeats();
    assert.equal(companion.items.length, 0, "detaching the banner removes the aura");

    assert.equal(operations.length, 3);
    assert.equal(new Set(operations).size, 3, "no write shares another write's options object");
    for (const operation of operations) assert.equal(itemChangeMatters({ type: "feat" }, operation), false, "the sync recognises its own write");
  } finally {
    Object.assign(globalThis, previous);
  }
});
