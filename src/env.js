import { createEnv } from '@t3-oss/env-nextjs'
import { z } from 'zod'

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    DATABASE_URL: z.string().url(),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // Root of at-rest secret encryption (crypto.ts scrypt KDF) AND the NextAuth
    // JWT signing secret — required, so a deployment without it fails at boot
    // rather than when an admin first saves a service password (finding 39).
    NEXTAUTH_SECRET: z.string(),
    // Microsoft Graph app credentials for the support-email sender. Optional so a
    // deployment that does not use support email still boots; declared here so
    // they go through the same validation contract as everything else.
    GRAPH_TENANT_ID: z.string().optional(),
    GRAPH_CLIENT_ID: z.string().optional(),
    GRAPH_CLIENT_SECRET: z.string().optional(),
    GRAPH_MAIL_FROM: z.string().optional(),
    GRAPH_MAIL_TO: z.string().optional(),
    // Photo cache TTL / source-priority knobs, read by the photo-source libs.
    ENTRA_STUDENT_PHOTO_CACHE_TTL_HOURS: z.string().optional(),
    ENTRA_TEACHER_PHOTO_CACHE_TTL_HOURS: z.string().optional(),
    ENTRA_STUDENT_PHOTO_SOURCE_PRIORITY: z.string().optional(),
    ENTRA_TEACHER_PHOTO_SOURCE_PRIORITY: z.string().optional(),
    // Entra is the only identity provider and the only directory source, so
    // these are required rather than optional: a deployment missing them can
    // neither log anyone in nor sync, and failing at boot beats failing at the
    // login page.
    ENTRA_TENANT_ID: z.string(),
    ENTRA_CLIENT_ID: z.string(),
    ENTRA_CLIENT_SECRET: z.string(),
    ENTRA_TEACHER_GROUP_ID: z.string().optional(),
    ENTRA_SYNC_CLASS_GROUP_IDS: z.string().optional(),
    ENTRA_SUPER_ADMIN_OBJECT_ID: z.string().optional(),
    ENTRA_SYNC_ENABLED: z.string().optional(),
    // Native app support: accept an Entra Bearer access token on /api in addition
    // to the NextAuth session cookie. Off unless AUTH_BEARER_ENABLED=true, so the
    // web-only surface is unchanged until a deployment opts in. AUDIENCE is the
    // `aud` the mobile access token carries; defaults to the web app's own
    // ENTRA_CLIENT_ID (and its api:// URI) when unset. See src/lib/bearer-auth.ts.
    AUTH_BEARER_ENABLED: z.string().optional(),
    ENTRA_API_AUDIENCE: z.string().optional(),
    SYNC_TRIGGER_SECRET: z.string().optional(),
    SYNC_MAX_DEACTIVATION_RATIO: z.string().optional(),
    // Shared secret for the Online-Shell integration (/api/integrations/online-shell).
    // Unset = the integration endpoints answer 503.
    ONLINE_SHELL_API_SECRET: z.string().optional(),
    GITHUB_TOKEN: z.string().optional(),
    // Optional: unset means this school has no Notenmanagement; NM routes answer
    // 503 and the transfer UI is hidden (src/lib/notenmanagement/config.ts).
    NOTENMANAGEMENT_BASE_URL: z.string().url().optional(),
    // Optional: "true" turns on the Internetsperre module (per-room internet block
    // on the core switch). Unset = tab and routes are off (src/lib/internetsperre/config.ts).
    INTERNETSPERRE_ENABLED: z.string().optional(),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    NEXT_PUBLIC_APP_VERSION: z.string().optional(),
    NEXT_PUBLIC_BUILD_DATE: z.string().optional(),
    NEXT_PUBLIC_ENTRA_TEACHER_GROUP_ID: z.string().optional(),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    NEXTAUTH_SECRET: process.env.NEXTAUTH_SECRET,
    GRAPH_TENANT_ID: process.env.GRAPH_TENANT_ID,
    GRAPH_CLIENT_ID: process.env.GRAPH_CLIENT_ID,
    GRAPH_CLIENT_SECRET: process.env.GRAPH_CLIENT_SECRET,
    GRAPH_MAIL_FROM: process.env.GRAPH_MAIL_FROM,
    GRAPH_MAIL_TO: process.env.GRAPH_MAIL_TO,
    ENTRA_STUDENT_PHOTO_CACHE_TTL_HOURS: process.env.ENTRA_STUDENT_PHOTO_CACHE_TTL_HOURS,
    ENTRA_TEACHER_PHOTO_CACHE_TTL_HOURS: process.env.ENTRA_TEACHER_PHOTO_CACHE_TTL_HOURS,
    ENTRA_STUDENT_PHOTO_SOURCE_PRIORITY: process.env.ENTRA_STUDENT_PHOTO_SOURCE_PRIORITY,
    ENTRA_TEACHER_PHOTO_SOURCE_PRIORITY: process.env.ENTRA_TEACHER_PHOTO_SOURCE_PRIORITY,
    ENTRA_TENANT_ID: process.env.ENTRA_TENANT_ID,
    ENTRA_CLIENT_ID: process.env.ENTRA_CLIENT_ID,
    ENTRA_CLIENT_SECRET: process.env.ENTRA_CLIENT_SECRET,
    ENTRA_TEACHER_GROUP_ID: process.env.ENTRA_TEACHER_GROUP_ID,
    ENTRA_SYNC_CLASS_GROUP_IDS: process.env.ENTRA_SYNC_CLASS_GROUP_IDS,
    ENTRA_SUPER_ADMIN_OBJECT_ID: process.env.ENTRA_SUPER_ADMIN_OBJECT_ID,
    ENTRA_SYNC_ENABLED: process.env.ENTRA_SYNC_ENABLED,
    AUTH_BEARER_ENABLED: process.env.AUTH_BEARER_ENABLED,
    ENTRA_API_AUDIENCE: process.env.ENTRA_API_AUDIENCE,
    SYNC_TRIGGER_SECRET: process.env.SYNC_TRIGGER_SECRET,
    SYNC_MAX_DEACTIVATION_RATIO: process.env.SYNC_MAX_DEACTIVATION_RATIO,
    ONLINE_SHELL_API_SECRET: process.env.ONLINE_SHELL_API_SECRET,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
    NOTENMANAGEMENT_BASE_URL: process.env.NOTENMANAGEMENT_BASE_URL,
    INTERNETSPERRE_ENABLED: process.env.INTERNETSPERRE_ENABLED,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
    NEXT_PUBLIC_BUILD_DATE: process.env.NEXT_PUBLIC_BUILD_DATE,
    NEXT_PUBLIC_ENTRA_TEACHER_GROUP_ID: process.env.NEXT_PUBLIC_ENTRA_TEACHER_GROUP_ID,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
})
