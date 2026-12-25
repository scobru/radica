// One file per area (tasks/143, Plan section 7). guide.ts is a chunk of its own: i18n.ts loads it. Nothing here imports the app.
import common from "./common.ts";
import staticTexts from "./static.ts";
import main from "./main.ts";
import chat from "./chat.ts";
import messenger from "./messenger.ts";
import feed from "./feed.ts";
import identity from "./identity.ts";
import pages from "./pages.ts";

const it: Record<string, string> = { ...common, ...staticTexts, ...main, ...chat, ...messenger, ...feed, ...identity, ...pages };

export default it;
