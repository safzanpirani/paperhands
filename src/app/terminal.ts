/** Ctrl-C, a request to end, and a terminal that is closed: whatever ends us calls `leave`. Windows has only the first
 *  and the last; who ends a program there ends it at once. */
export function atEnd(leave: (signal: NodeJS.Signals) => void) {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, leave);
}
