import test from "node:test";
import assert from "node:assert/strict";
import { setUiLang } from "../src/i18n.ts";
import { notifLabel } from "../src/notifText.ts";
import { roomChatNotifText } from "../src/notifTrust.ts";

test("notifLabel: English is untouched; Italian translates Radica's sentences and keeps what they quote", async (c) => {
  c.after(() => setUiLang("en"));
  const cases: [string, string][] = [
    [roomChatNotifText(false), "ha inviato un messaggio in una stanza privata cifrata"],
    [roomChatNotifText(true), "ha pubblicato una novità in un canale broadcast"],
    ["liked your post.", "ha messo like al tuo post."],
    ['commented: "liked your post.\nok..."', 'ha commentato: "liked your post.\nok..."'],
    ['sent you an encrypted post-quantum mail: "a: "b" {who}"', 'ti ha inviato una mail cifrata post-quantum: "a: "b" {who}"'],
    ["mentioned you on the fediverse: (content warning: food)", "ti ha menzionato sul fediverso: (avviso sul contenuto: food)"],
    ['replied to your post on the fediverse: "hi"', 'ha risposto al tuo post sul fediverso: "hi"'],
    ["liked your post on the fediverse", "ha messo like al tuo post sul fediverso"],
    ["boosted your post on the fediverse", "ha condiviso il tuo post sul fediverso"],
    ["followed you on the fediverse", "ti segue sul fediverso"],
    ["Event starts in 12 min", "L'evento inizia tra 12 min"],
    ['reported your post in r/art: "spam"', 'ha segnalato il tuo post in r/art: "spam"'],
    ["reported @ada's post in r/art", "ha segnalato il post di @ada in r/art"],
    ["reported @ada@x.org's fediverse post", "ha segnalato il post del fediverso di @ada@x.org"],
    ["removed their own post (already moderated)", "ha rimosso il proprio post (già moderato)"],
    ["dismissed the report on @ada's post (already moderated)", "ha chiuso la segnalazione sul post di @ada (già moderato)"],
    ["banned @ada (already moderated)", "ha bandito @ada (già moderato)"],
    ["any other text: \"commented\"", "any other text: \"commented\""],
    ["", ""],
  ];
  for (const [en] of cases) assert.equal(notifLabel(en), en);
  await setUiLang("it");
  for (const [en, it] of cases) assert.equal(notifLabel(en), it);
});
