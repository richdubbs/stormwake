/** Multiplayer protocol constants, shared by the browser client and the host server. Pure data: no DOM, no node: imports. */
export const DEFAULT_PORT = 24565, PROTOCOL = 2, SUBPROTOCOL = 'stormwake';
export const SLOTS = 12, MAX_GUESTS = 7, NAME_MAX = 16, CODE_LENGTH = 8;
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const BOAT_IDS = ['valkyrie', 'ironclad', 'sunrunner', 'barracuda', 'trident', 'corsair', 'spectre', 'kraken', 'phantom', 'manta'] as const;
/**
 * Every course the protocol can name, in WIRE order. Append only: the first three keep their places, so a course added
 * later goes at the END (tests/net.protocol.test.ts pins the order). Which of them a host may pick is the catalog's
 * `playable` flag, not this list: the lobby offers only playable ones (ui/art/netLogic.ts onlineCourses) and the room
 * ignores a setup that names a locked one (net/room/Room.ts).
 */
export const TRACK_IDS = ['solaris', 'ironvale', 'synesthesia', 'frostmaw', 'kowloon', 'caldera'] as const;
export const MIN_LAPS = 1, MAX_LAPS = 5, DEFAULT_LAPS = 3;
export const GO_TICK = 480; // raceSeconds(tick) = (tick - GO_TICK) / 120
export const START_LEAD_MS = 1500, LOAD_TIMEOUT_MS = 120000, HOLD_MS = 60000, CONNECT_TIMEOUT_MS = 8000;
export const FINISH_DEADLINE_S = 120, AI_GRACE_S = 15, RACE_CAP_S = 600, RESULTS_SIM_MS = 180000;
export const MAX_CLIENT_FRAME = 2048, MAX_SERVER_FRAME = 16384;
export const HEADER_BYTES = 4, STATE_BYTES = 60, FX_BYTES = 28, FX_MAX = 16, AI_SEND_TICKS = 4, OFFLINE_QUEUE = 64;
export const humanSendTicks = (humans: number): number => (humans <= 4 ? 2 : 4);

/** Self-inverse slot <-> local id. mySlot < 0 (authority) is identity. */
export const swapSlot = (id: number, mySlot: number): number =>
  mySlot < 0 ? id : id === mySlot ? 0 : id === 0 ? mySlot : id;

export const CLOSE = {
  version: 4001, code: 4002, full: 4003, kicked: 4004, rate: 4005, protocol: 4006, shutdown: 4007, hello: 4008,
  replaced: 4009, blocked: 4010, idle: 4011,
} as const;
