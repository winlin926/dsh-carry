/** One foreground heartbeat cycle, shared by the phone boot runtime and the Host push observer. */
export const PUSH_HEARTBEAT_INTERVAL_MS = 30_000

/** Must stay comfortably above the heartbeat interval so one delayed pulse never makes a foreground phone look backgrounded. */
export const PUSH_FOREGROUND_GRACE_MS = 45_000
