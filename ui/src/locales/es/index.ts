// One file per area (TASK-144, TASK-146). guide.ts is a chunk of its own: i18n.ts loads it. Nothing here imports the app.
import common from "./common.ts";
import staticTexts from "./static.ts";
import main from "./main.ts";
import chat from "./chat.ts";
import messenger from "./messenger.ts";
import feed from "./feed.ts";
import identity from "./identity.ts";
import pages from "./pages.ts";

const es: Record<string, string> = { ...common, ...staticTexts, ...main, ...chat, ...messenger, ...feed, ...identity, ...pages };

export default es;
