import { Keyboard } from "grammy";
import { t } from "../i18n";

/** The reply keyboard pinned below the message input; /start and /menu share it. */
export function persistentKeyboard() {
  return new Keyboard()
    .text(t("kbd.futbol"))
    .text(t("kbd.basketball"))
    .text(t("kbd.tennis"))
    .row()
    .text(t("kbd.box"))
    .text(t("kbd.americano"))
    .text(t("kbd.baseball"))
    .row()
    .text(t("kbd.watchlist"))
    .text(t("kbd.settings"))
    .resized()
    .persistent();
}
