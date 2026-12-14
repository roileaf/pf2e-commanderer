import test from "node:test";
import assert from "node:assert/strict";

import { registerBannerOverlay, renderBannerOverlay } from "../scripts/canvas/banner-overlay.js";
import {
  actorChangeMatters,
  itemChangeMatters,
  registerPassiveFeats,
  sceneChangeMatters,
} from "../scripts/foundry/passive-feats.js";

function captureHooks() {
  const handlers = new Map();
  return {
    on(name, fn) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(fn);
    },
    fire(name, ...args) {
      for (const fn of handlers.get(name) ?? []) fn(...args);
    },
  };
}

class Container {
  constructor() {
    this.children = [];
    this.position = { set: (x, y) => { this.position.x = x; this.position.y = y; } };
    this.scale = { set() {} };
  }
  addChild(...children) {
    for (const child of children) {
      child.parent = this;
      this.children.push(child);
    }
  }
  removeChildren() { return this.children.splice(0); }
  destroy() { Container.destroyed += 1; }
}
Container.destroyed = 0;
class Graphics {
  beginFill() {} lineStyle() {} drawCircle() {} endFill() {} moveTo() {} lineTo() {} closePath() {}
  destroy() { Graphics.destroyed += 1; }
}
Graphics.destroyed = 0;

test("banner overlay redraws only for the tokens it draws, and not on pans or repeat renders", () => {
  const hooks = captureHooks();
  let frames = 0;
  const stage = new Container();
  stage.scale = { x: 1 };
  const commander = {
    id: "commander-token",
    actor: { id: "commander" },
    isVisible: true,
    center: { x: 100, y: 100 },
    mechanicalBounds: { x: 75, y: 75, width: 50, height: 50 },
    auras: new Map([["commanders-banner", { radiusPixels: 300, token: true, visible: true }]]),
  };
  const bystander = { id: "goblin", actor: { id: "goblin" }, auras: new Map(), isVisible: true };

  const previous = { Hooks: globalThis.Hooks, canvas: globalThis.canvas, PIXI: globalThis.PIXI, raf: globalThis.requestAnimationFrame };
  globalThis.Hooks = hooks;
  globalThis.PIXI = { Container, Graphics };
  globalThis.requestAnimationFrame = () => { frames += 1; };
  globalThis.canvas = { ready: true, stage, scene: { getFlag: () => ({}) }, tokens: { placeables: [commander, bystander] } };
  try {
    registerBannerOverlay();
    renderBannerOverlay();
    const overlay = stage.children[0];
    assert.equal(overlay.children.length, 2, "boundary and pin drawn");

    // Repeat render with nothing changed keeps the existing graphics.
    const before = Graphics.destroyed;
    const drawn = overlay.children.slice();
    renderBannerOverlay();
    assert.equal(Graphics.destroyed, before, "nothing destroyed");
    assert.deepEqual(overlay.children, drawn, "same graphics kept");

    // Moving the commander changes the drawing.
    commander.center = { x: 300, y: 100 };
    renderBannerOverlay();
    assert.notDeepEqual(overlay.children, drawn, "rebuilt after the commander moved");

    // Another token animating does not queue a render; the commander does.
    hooks.fire("refreshToken", bystander, { refreshPosition: true });
    assert.equal(frames, 0, "unrelated token refresh ignored");
    hooks.fire("refreshToken", commander, { refreshState: false, refreshPosition: false });
    assert.equal(frames, 0, "refresh without geometry or visibility flags ignored");
    hooks.fire("refreshToken", commander, { refreshPosition: true });
    assert.equal(frames, 1, "commander movement queues one render");

    // Pans without a zoom change are free; a zoom change re-renders.
    hooks.fire("canvasPan", globalThis.canvas, { x: 10, y: 10 });
    assert.equal(frames, 1, "plain pan ignored");
    renderBannerOverlay(); // settle the queued frame
    stage.scale.x = 2;
    hooks.fire("canvasPan", globalThis.canvas, { scale: 2 });
    assert.equal(frames, 2, "zoom change queues a render");
  } finally {
    globalThis.Hooks = previous.Hooks;
    globalThis.canvas = previous.canvas;
    globalThis.PIXI = previous.PIXI;
    globalThis.requestAnimationFrame = previous.raf;
  }
});

test("passive feat sync ignores damage, plain conditions, its own writes and unrelated scene edits", () => {
  // Before any sync has run, positional workflows are unknown, so conditions still count.
  assert.equal(itemChangeMatters({ type: "feat" }, {}), true, "feats can change the result");
  assert.equal(itemChangeMatters({ type: "armor" }, {}), true, "armor can change the result");
  assert.equal(itemChangeMatters({ type: "feat" }, { commandererPassiveSync: true }), false, "own writes ignored");
  assert.equal(actorChangeMatters({ name: "Renamed" }, {}), true, "identity changes count");
  assert.equal(actorChangeMatters({ flags: { "pf2e-commanderer": { squad: [] } } }, {}), true, "flag changes count");
  assert.equal(actorChangeMatters({ flags: {} }, { commandererPassiveSync: true }), false, "own flag writes ignored");
  assert.equal(actorChangeMatters({ _id: "a", _stats: { modifiedTime: 1 } }, {}), false, "bookkeeping only");
  assert.equal(sceneChangeMatters({ darkness: 0.5 }), false, "lighting edits ignored");
  assert.equal(sceneChangeMatters({ flags: { "pf2e-commanderer": { plantedBanners: {} } } }), true, "planted banners count");
});

test("with no positional workflow, damage and ordinary conditions do not rescan the world", async () => {
  const hooks = captureHooks();
  const timers = [];
  let scans = 0;
  const actors = Array.from({ length: 30 }, (_, index) => {
    const actor = { id: `a${index}`, uuid: `Actor.a${index}`, getFlag: () => null, rollOptions: { all: {} } };
    Object.defineProperty(actor, "items", { get() { scans += 1; return []; } });
    return actor;
  });
  const flush = async () => {
    while (timers.length) {
      timers.shift()();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  const previous = { Hooks: globalThis.Hooks, setTimeout: globalThis.setTimeout, game: globalThis.game, canvas: globalThis.canvas, ui: globalThis.ui, fromUuidSync: globalThis.fromUuidSync };
  Object.assign(globalThis, {
    Hooks: hooks,
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    game: { user: { id: "gm", isGM: true }, users: { activeGM: null }, actors, combat: null },
    canvas: { ready: true, scene: { getFlag: () => ({}) }, tokens: { placeables: [] } },
    ui: { notifications: { error() {} } },
    fromUuidSync: () => null,
  });
  try {
    registerPassiveFeats();
    hooks.fire("canvasReady");
    await flush();
    const afterInitial = scans;
    assert.ok(afterInitial > 0);

    hooks.fire("updateActor", actors[0], { system: { attributes: { hp: { value: 3 } } } }, {});
    hooks.fire("createItem", { type: "condition", flags: {} }, {});
    hooks.fire("deleteItem", { type: "effect", flags: {} }, {});
    hooks.fire("updateScene", {}, { darkness: 0.3 });
    await flush();
    assert.equal(scans, afterInitial, "no full rescan");

    hooks.fire("createItem", { type: "feat", flags: {} }, {});
    await flush();
    assert.ok(scans > afterInitial, "a new feat still resyncs");
  } finally {
    Object.assign(globalThis, previous);
  }
});
