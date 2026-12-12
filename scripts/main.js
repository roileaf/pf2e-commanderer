import { MODULE_ID } from "./constants.js";
import { CommanderEngine, activateChatCards } from "./engine.js";
import { hasCommanderFeatures } from "./foundry/runtime.js";
import { registerSocket } from "./foundry/socket.js";
import { registerPlantedBannerEffects } from "./foundry/banner-effects.js";
import { registerPlantBannerTempHp } from "./foundry/plant-banner-temp-hp.js";
import { registerBannerInteractions } from "./foundry/banner.js";
import { registerBannerObjects, registerBannerOwnershipSetting, syncBannerOwnership } from "./foundry/banner-object.js";
import { registerClaimTheFieldDamage } from "./foundry/claim-the-field.js";
import { registerBannerSaveRule, upgradeBannerSaves } from "./foundry/banner-saves.js";
import { registerBannerRecipientGuard } from "./foundry/banner-recipient-guard.js";
import { registerBannerRecovery } from "./foundry/banner-recovery.js";
import { openCommanderPanel, registerCommanderPanelLiveUpdates } from "./ui/panel.js";
import { registerCommanderTokenHud } from "./ui/token-hud.js";
import { registerBannerOverlay } from "./canvas/banner-overlay.js";
import { registerFeatWorkflows } from "./foundry/feats.js";
import { registerPassiveFeats } from "./foundry/passive-feats.js";
import { registerGuidedTactics } from "./foundry/guided-tactics.js";
import { registerFeatChatActions } from "./ui/feat-chat.js";
import { registerSundryReactions } from "./foundry/sundry.js";
import { registerOpenings } from "./foundry/openings.js";

const engine = new CommanderEngine();

registerCommanderTokenHud(() => engine);
registerBannerOverlay();
activateChatCards(engine);
registerFeatChatActions();
Hooks.once("init", registerBannerOwnershipSetting);
Hooks.once("setup", registerBannerSaveRule);

Hooks.once("ready", () => {
  registerSocket();
  registerFeatWorkflows();
  registerGuidedTactics();
  registerPassiveFeats();
  registerBannerInteractions();
  registerBannerObjects();
  registerClaimTheFieldDamage();
  void upgradeBannerSaves();
  void syncBannerOwnership();
  registerBannerRecipientGuard();
  registerBannerRecovery();
  registerSundryReactions();
  registerOpenings();
  registerPlantedBannerEffects();
  registerPlantBannerTempHp();
  registerCommanderPanelLiveUpdates();

  const module = game.modules.get(MODULE_ID);
  module.api = Object.freeze({
    execute: (item, actor = item?.actor) => engine.execute(item, actor),
    open: (actor) => openCommanderPanel(actor, engine),
  });
  console.info(`${MODULE_ID} | Ready`);
});

Hooks.on("getHeaderControlsActorSheetV2", (sheet, controls) => {
  const actor = sheet.document;
  if (!actor?.isOwner || !hasCommanderFeatures(actor)) return;
  controls.unshift({
    action: "pf2e-commanderer",
    icon: "fa-solid fa-flag",
    label: "Commander",
    onClick: () => openCommanderPanel(actor, engine),
  });
});
