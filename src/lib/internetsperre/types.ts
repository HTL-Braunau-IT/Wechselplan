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
