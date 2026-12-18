export const runtime = 'nodejs'

import { NextResponse } from 'next/server'
import { requireAccess } from '@/lib/api-guard'
import { internetsperreDisabled, isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { loadSwitchConfig } from '@/lib/internetsperre/settings'
import { runExclusive, withSwitchSession } from '@/lib/internetsperre/switch-client'
import { internetsperreErrorResponse } from '@/lib/internetsperre/http'

/**
 * GET — what the switch has on every VLAN interface's routed-in slot right
 * now, keyed by VLAN id. Read-only; lets the admin check a mapping before a
 * teacher relies on it.
 */
export async function GET() {
  const gate = await requireAccess('admin')
  if (!gate.ok) return gate.response
  if (!isInternetsperreEnabled()) return internetsperreDisabled()
  try {
    const cfg = await loadSwitchConfig()
    if (!cfg) {
      return NextResponse.json({ error: 'Switch-Verbindung ist unvollständig' }, { status: 400 })
    }
    const states = await runExclusive(() => withSwitchSession(cfg, s => s.listVlanAcls()))
    return NextResponse.json({ vlans: Object.fromEntries(states) })
  } catch (error) {
    return internetsperreErrorResponse(error, 'api/admin/internetsperre/vlan-status')
  }
}
