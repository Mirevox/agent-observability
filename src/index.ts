import { loadConfig } from "./config.js";
import { logInfo } from "./log.js";
import { Simulator } from "./simulator.js";
import { attachProcessGuards, startServer } from "./server.js";
import { EventStore } from "./store.js";

attachProcessGuards();

const config = loadConfig();
const store = new EventStore(config.dataDir);
const simulator = new Simulator(store, config);

if (config.autoplay) {
  const runId = simulator.play();
  logInfo("autoplay simulation", { run_id: runId, simulated: true });
}

startServer(store, simulator, config);
