import { app } from "electron";

/** Ends the program of the hands after a fault of its own. launch.ts finds the first line in the log. */
export function fail(error: unknown) {
  const { message, stack } = error instanceof Error ? error : new Error(String(error));
  console.error(`paperhands: The program that draws the hands has failed: ${message.split("\n")[0]}\n${stack}`);
  app.exit(1);
}
