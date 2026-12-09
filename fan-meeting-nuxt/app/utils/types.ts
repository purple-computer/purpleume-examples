// The JSON of the routes, as the pages read it.

export type TicketStatus = 'unused' | 'queued' | 'called' | 'live' | 'used';

/** GET /api/turn */
export type Turn = { status: TicketStatus; name: string; position: number; turnSeconds: number; endsAt: number; now: number };

/** A fan in GET /api/host/state */
export type Fan = { id: string; name: string; status: TicketStatus; endsAt: number };

/** GET /api/host/state */
export type HostState = { current: Fan | null; queued: Fan[]; paused: boolean; now: number };

/** A row of GET /api/host/tickets */
export type TicketRow = { id: string; link: string; status: TicketStatus; name: string; turnSeconds: number };
