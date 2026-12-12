import test from "node:test";
import assert from "node:assert/strict";
import { beginSundryResponse, endSundryResponse, registerSundryReactions, sundryTracksReactions } from "../scripts/foundry/sundry.js";

const scope = "pf2e-commanderer";
globalThis.game = undefined;
globalThis.Hooks = undefined;
globalThis.foundry = undefined;
globalThis.sundry = undefined;

function actorWithFlags() {
  const flags = {};
  return {
    flags, combatant: {},
    getFlag: (namespace, key) => namespace === scope ? flags[key] : undefined,
    setFlag: async (_namespace, key, value) => { flags[key] = value; },
    unsetFlag: async (_namespace, key) => { delete flags[key]; },
  };
}

function sundryWorld(t, { tracking = "reaction-only", active = true } = {}) {
  const used = [];
  t.mock.property(globalThis, "game", {
    combat: { id: "combat", round: 2 },
    modules: new Map([["sundry", { active }]]),
    settings: { get: (module, key) => module === "sundry" && key === "track.reaction-usage" ? tracking : undefined },
  });
  t.mock.property(globalThis, "sundry", { api: { reactionUsed: (actors) => used.push(...actors) } });
  return used;
}

test("Sundry integration stays inert without Sundry or with its tracker off", async (t) => {
  const actor = actorWithFlags();
  sundryWorld(t, { tracking: "off" });
  assert.equal(await beginSundryResponse(actor), false);
  game.modules.get("sundry").active = false;
  game.settings.get = () => "all";
  assert.equal(sundryTracksReactions(), false);
  assert.equal(await beginSundryResponse(actor), false);
  assert.deepEqual(actor.flags, {});
});

test("tactic responses hold back Sundry marks and record one reaction unless Drilled", async (t) => {
  const hooks = new Map();
  t.mock.property(globalThis, "Hooks", { on: (name, handler) => hooks.set(name, handler) });
  t.mock.property(globalThis, "foundry", { utils: { getProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object) } });
  registerSundryReactions();
  const used = sundryWorld(t);
  const actor = actorWithFlags();
  const mark = { slug: "effect-reaction-used", parent: actor, system: { badge: { value: 1 } } };
  const other = { slug: "effect-other", parent: actor };

  assert.equal(await beginSundryResponse(actor), true);
  assert.equal(hooks.get("preCreateItem")(mark), false, "off-turn Strike mark is vetoed mid-response");
  assert.equal(hooks.get("preUpdateItem")(mark, { system: { badge: { value: 2 } } }), false, "counter bump is vetoed");
  assert.equal(hooks.get("preCreateItem")(other), undefined, "unrelated effects pass");

  await endSundryResponse(actor, { spentReaction: false });
  assert.deepEqual(used, [], "Drilled response spends no reaction");
  assert.equal(hooks.get("preCreateItem")(mark), undefined, "later reactions are tracked again");

  await beginSundryResponse(actor);
  await endSundryResponse(actor, { spentReaction: true });
  assert.deepEqual(used, [actor], "normal response records exactly one reaction");

  actor.flags.sundryResponding = "combat:1";
  assert.equal(hooks.get("preCreateItem")(mark), undefined, "a stale flag from an earlier round never blocks marks");
});
