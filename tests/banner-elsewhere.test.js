import test from "node:test";
import assert from "node:assert/strict";

globalThis.game ??= undefined;
globalThis.canvas ??= undefined;
globalThis.Hooks ??= { on() {}, callAll() {} };
globalThis.ui ??= { notifications: { error: (message) => assert.fail(message) } };
globalThis.foundry ??= { applications: { api: { ApplicationV2: class {} } }, utils: { randomID: () => "request" } };
const { bannerSceneElsewhere } = await import("../scripts/foundry/banner.js");
const { CommanderPanel } = await import("../scripts/ui/panel.js");

const FLAG = "pf2e-commanderer";
const actor = { id: "commander", uuid: "Actor.commander", name: "Commander", rollOptions: { all: { "commanders-banner": true } }, items: [],
  getFlag: () => null };

function fakeScene(id, placement = null) {
  const flags = { plantedBanners: placement ? { commander: { actorId: actor.id, actorUuid: actor.uuid, ...placement } } : {} };
  return { id, name: `Scene ${id}`, tokens: new Map(),
    getFlag: (_scope, key) => flags[key],
    update: async (changes) => {
      assert.deepEqual(changes, { [`flags.${FLAG}.plantedBanners.-=commander`]: null });
      delete flags.plantedBanners.commander;
    } };
}

function mockWorld(t, { scenes, viewed, isGM = true }) {
  const collection = Object.assign([...scenes], { get: (id) => scenes.find((scene) => scene.id === id) });
  const user = { id: "gm", isGM, active: true };
  t.mock.property(globalThis, "game", { scenes: collection, user,
    users: Object.assign([user], { get: () => user, activeGM: user }),
    actors: Object.assign([], { get: () => actor }) });
  t.mock.property(globalThis, "canvas", { scene: viewed, tokens: { placeables: [] } });
}

test("a banner on another scene is found, but not the viewed scene's or another commander's", (t) => {
  const here = fakeScene("here");
  const old = fakeScene("old", { x: 0, y: 0 });
  mockWorld(t, { scenes: [here, old], viewed: here });
  assert.equal(bannerSceneElsewhere(actor), old);
  assert.equal(bannerSceneElsewhere(actor, old), null);
  assert.equal(bannerSceneElsewhere({ ...actor, uuid: "Scene.x.Token.y.Actor.commander" }), null);
});

test("GM Force retrieve frees a banner left on a scene nobody is viewing", async (t) => {
  const here = fakeScene("here");
  const old = fakeScene("old", { x: 0, y: 0 });
  mockWorld(t, { scenes: [here, old], viewed: here });
  const { registerBannerInteractions } = await import("../scripts/foundry/banner.js");
  registerBannerInteractions();
  let refreshed = 0;
  await CommanderPanel.forceRetrieveBanner.call({ actor, requestRefresh: () => { refreshed++; } });
  assert.equal(refreshed, 1);
  assert.equal(bannerSceneElsewhere(actor), null);
});
