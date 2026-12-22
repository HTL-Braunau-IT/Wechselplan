/** Wire types shared by the Internetsperre routes and pages (no server imports). */

export interface RoomWithBlock {
  id: number
  name: string
  vlanId: number
  block: {
    id: number
    status: string
    startedById: number | null
    startedByName: string
    startedAt: string
    endsAt: string
    lastError: string | null
  } | null
}

export interface RoomPc {
  id: number
  name: string
  ip: string | null
  /** Seen by the switch within the last few minutes. */
  online: boolean
  isTeacher: boolean
  /** Keeps internet during the block; before a block, the default selection. */
  exempt: boolean
}

export interface RoomPcsView {
  /** False until an admin has set up baramundi. */
  configured: boolean
  /** False until the switch's object group is set: the list shows, ticks do nothing. */
  canExempt: boolean
  syncedAt: string | null
  syncError: string | null
  pcs: RoomPc[]
}

export interface BlockEventView {
  id: number
  at: string
  action: string
  roomName: string
  vlanId: number
  actorName: string | null
  detail: unknown
}

export interface InternetsperreOverview {
  configured: boolean
  rooms: RoomWithBlock[]
  /** Distinct "HH:MM" block end times from ScheduleTime, ascending. */
  lessonEnds: string[]
  me: { teacherId: number | null; isAdmin: boolean }
}
