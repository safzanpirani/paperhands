// For programs that bring the tool to their agents themselves.
export { ACTIONS, actionSchema, Computer, COMPUTER_DESCRIPTION, computerSchema, type Action, type ComputerRequest, type ComputerResult, type Hand, type HandCall, type HandReply } from "./computer.ts";
export { machand } from "./machand.ts";
export { connector, machines, thisMachine, type Hosts } from "./machines.ts";
export { computerService, tidyRecord, type ComputerService, type Connect, type Machine, type Shown } from "./service.ts";
export { winhand } from "./winhand.ts";
