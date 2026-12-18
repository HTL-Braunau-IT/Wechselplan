/**
 * Central access policy for the `/api` surface.
 *
 * Route handlers historically carried no auth of their own while
 * `middleware.ts` skipped `/api` entirely, which left the whole API open. The
 * table below is the single place that decides who may reach which endpoint;
 * it is consumed by the edge middleware (outer net) and by the `withX`
 * wrappers in `api-guard.ts` (defence in depth inside the handler).
 *
 * Anything not matched by a rule falls back to {@link DEFAULT_API_TIER}, so a
 * newly added route is protected by default rather than public by default.
 */

export type AccessTier = 'public' | 'session' | 'staff' | 'admin'

export const DEFAULT_API_TIER: AccessTier = 'staff'

export interface ApiAccessRule {
  /** Path prefix, matched against the request pathname. */
  prefix: string
  tier: AccessTier
  /** When set, the rule only applies to these HTTP methods. */
  methods?: readonly string[]
}

/**
 * Ordered most-specific-first; the first matching rule wins.
 */
export const API_ACCESS_RULES: readonly ApiAccessRule[] = [
  // NextAuth's own endpoints must stay reachable while signed out.
  { prefix: '/api/auth', tier: 'public' },
  // Public release metadata rendered in the header for signed-out visitors.
  { prefix: '/api/github/releases', tier: 'public' },
  // Container healthcheck and the deploy workflow's rollout gate, both of which
  // run before any session exists. Reports liveness only, never configuration.
  { prefix: '/api/health', tier: 'public', methods: ['GET'] },

  // Schedule times and break times are edited during schedule creation, which
  // is a teacher task despite the endpoints living under /api/admin.
  { prefix: '/api/admin/settings', tier: 'staff' },
  { prefix: '/api/admin/grades', tier: 'staff' },
  { prefix: '/api/admin/student-photos/upload', tier: 'staff' },
  { prefix: '/api/admin', tier: 'admin' },

  // Role administration.
  { prefix: '/api/roles', tier: 'admin' },
  { prefix: '/api/user-roles', tier: 'admin' },

  // Reachable by any signed-in user, including students.
  // Deprecated stub kept for older mobile-app builds; see the route.
  { prefix: '/api/entitlements', tier: 'session' },
  { prefix: '/api/me', tier: 'session' },
  { prefix: '/api/support', tier: 'session' },
  // Native app device push-token registration; any signed-in user registers
  // their own device.
  { prefix: '/api/push', tier: 'session' },
  // Any signed-in user may report a browser-side error into the admin log.
  { prefix: '/api/client-errors', tier: 'session', methods: ['POST'] },
  { prefix: '/api/school-years', tier: 'session', methods: ['GET'] },
  { prefix: '/api/students/class', tier: 'session', methods: ['GET'] },
  // Student photos are only rendered in the staff Notensammler grid; a student
  // reads their own portrait via /api/me/photo. Staff tier stops a student
  // session from enumerating every classmate's photo by integer id.
  { prefix: '/api/students/photo', tier: 'staff', methods: ['GET'] },
  { prefix: '/api/teachers/photo', tier: 'session', methods: ['GET'] },
  // Combining two classes into one is part of schedule creation, a teacher task.
  // Listed before the /api/classes admin rule below, which would otherwise catch it.
  { prefix: '/api/classes/combine', tier: 'staff', methods: ['POST', 'DELETE'] },
  { prefix: '/api/classes', tier: 'session', methods: ['GET'] },
  // Writing a class — in practice its Klassenvorstand/Klassenleiter — is an
  // administrative act. It used to be open to any teacher, which let anyone make
  // themselves class lead and from there mark the class as entered into Sokrates
  // and freeze every colleague's grades. Ordered after the GET rule above so
  // reads stay open to any signed-in user.
  { prefix: '/api/classes', tier: 'admin' },
  // The teacher schedule/roster view returns full class rosters and is a staff
  // task. Listed before the /api/schedules session rule below so it is not
  // caught by it — it must never be reachable by a student session, which could
  // otherwise pass an arbitrary teacher username and read that teacher's roster.
  { prefix: '/api/schedules/data', tier: 'staff', methods: ['GET'] },
  // Students read their own class schedule from the home page overview.
  { prefix: '/api/schedules', tier: 'session', methods: ['GET'] },

  // A student's own room for today / the next workshop day. Self-scoped: the
  // student is resolved from the session, never a param, so any signed-in user
  // may reach it and only ever sees their own placement. Listed before the staff
  // /api/raumplan rule below so it is not caught by it.
  { prefix: '/api/raumplan/me', tier: 'session', methods: ['GET'] },
  // Room-occupancy view. Returns full rosters/room bindings across the workshop,
  // so it is a staff task (same reasoning as /api/schedules/data). The staff
  // "where should I be?" picker under /api/raumplan/student is staff-only.
  { prefix: '/api/raumplan', tier: 'staff', methods: ['GET'] },

  // A teacher's own Beurteilungskriterien templates. Every handler scopes to the
  // session's teacher, so no teacher can read or edit a colleague's. (Students
  // read theirs through the session-tier /api/me/grading-criteria; share links
  // are rendered by the public /kriterien/[token] page, not an API route.)
  { prefix: '/api/grading-criteria', tier: 'staff' },

  // Internetsperre: any teacher may block or release any room that has a VLAN;
  // the log handler narrows non-admins to their own actions. The switch
  // settings and room↔VLAN mapping live under /api/admin/internetsperre (admin).
  { prefix: '/api/internetsperre', tier: 'staff' },

  // Unattended directory sync, authenticated by a shared secret header rather
  // than a session (see api/admin/sync/run). Declared public here so the
  // session check does not reject the cron caller; the handler enforces the
  // secret itself.
  { prefix: '/api/sync/run', tier: 'public' },
  // Unattended notification e-mail digest, same shared-secret model as the sync
  // trigger above (issue #96). Public only so the cron caller is not rejected by
  // the session check; the handler verifies the secret itself. Listed before the
  // default so it wins over the staff tier the rest of /api/notifications uses.
  { prefix: '/api/notifications/digest/run', tier: 'public' },
  // Online-Shell integration (classes/groups out, lesson marks in). Server to
  // server with a shared secret (ONLINE_SHELL_API_SECRET), not a session; public
  // only so the session check does not reject the caller. The handlers verify
  // the secret themselves via denyUnlessOnlineShell.
  { prefix: '/api/integrations/online-shell', tier: 'public' },
]

/**
 * Resolves the access tier required for a request.
 */
export function resolveAccessTier(pathname: string, method: string): AccessTier {
  const normalizedMethod = method.toUpperCase()

  for (const rule of API_ACCESS_RULES) {
    if (!pathname.startsWith(rule.prefix)) continue
    if (rule.methods && !rule.methods.includes(normalizedMethod)) continue
    return rule.tier
  }

  return DEFAULT_API_TIER
}

export function isStaffRole(role: unknown): boolean {
  return role === 'teacher' || role === 'admin'
}

export function satisfiesTier(tier: AccessTier, role: unknown, hasSession: boolean): boolean {
  switch (tier) {
    case 'public':
      return true
    case 'session':
      return hasSession
    case 'staff':
      return hasSession && isStaffRole(role)
    case 'admin':
      return hasSession && role === 'admin'
  }
}
