// The first file that Electron runs. It shows a box over everything for an error that nobody takes, and goes on running
// behind it. So somebody takes them before anything else is loaded: the program ends with the reason in the log, whoever
// waits for it hears that, and the next act starts it anew.
import { fail } from "./fail.ts";

process.on("uncaughtException", fail);
// These have never stopped it.
process.on("unhandledRejection", (error) => console.error(error));

// Electron begins only when this is through, and some settings have to stand by then.
await import(new URL("./program.js", import.meta.url).href).catch(fail);
