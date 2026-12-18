export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { loadSwitchConfig } from '@/lib/internetsperre/settings'
import { runExclusive, withSwitchSession } from '@/lib/internetsperre/switch-client'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

/** POST — log in, read hostname/firmware and check the ACL exists. Changes nothing. */
export async function POST() {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const cfg = await loadSwitchConfig()
    if (!cfg) {
      return NextResponse.json({ error: 'Switch-Verbindung ist unvollständig' }, { status: 400 })
    }
    const info = await runExclusive(() => withSwitchSession(cfg, s => s.systemInfo()))
    return NextResponse.json({ ok: true, aclName: cfg.aclName, ...info })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/test')
  }
}
