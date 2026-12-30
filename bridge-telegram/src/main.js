// Radica <-> Telegram bridge (tasks/071-telegram-bridge.md): the Matrix bridge loop with a Telegram client. Run: `node src/main.js`.
import { join } from "node:path";
import { run, log } from "../../bridge-matrix/src/main.js";
import { loadScanner } from "../../attester/src/imageScan.js";
import { createImages } from "./images.js";
import { loadTelegramConfig, createTelegramClient, TELEGRAM_NET } from "./telegram.js";

const config = loadTelegramConfig(process.env);
const client = createTelegramClient({ token: config.botToken, log, moderation: config.moderation });
const images = config.imageScan
  ? createImages({ fetchFile: client.fetchFile, loadScan: () => loadScanner(join(config.dataDir, "models"), { log }), log })
  : undefined;
await run({ config, client, net: TELEGRAM_NET, images });
