import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

import { captureError } from '@/lib/sentry'
import { denyUnlessAccess } from '@/lib/api-guard'
import { syncPlansQuietly } from '@/lib/holiday-plan-sync'
/**
 * Handles DELETE requests to remove a holiday entry by its ID.
 *
 * Awaits the provided `params` promise to obtain the holiday ID, deletes the corresponding record from the database, and returns a JSON response indicating success. If deletion fails, logs the error and returns a JSON error response with HTTP status 500.
 *
 * @param request - The incoming HTTP request.
 * @param params - An object containing a promise that resolves to an object with the holiday `id`.
 * @returns A JSON response indicating the result of the deletion operation.
 */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await denyUnlessAccess('staff')
  if (denied) return denied

  try {
    const resolvedParams = await params
    const holiday = await prisma.schoolHoliday.delete({
      where: {
        id: parseInt(resolvedParams.id),
      },
    })

    // Weeks the holiday covered become teaching weeks again in saved plans.
    const planSync = await syncPlansQuietly([holiday], error =>
      captureError(error, { type: 'holiday-plan-sync', location: 'api/settings/holidays/[id]' }),
    )
    return NextResponse.json({ success: true, planSync })
  } catch (error) {
    captureError(error, {
      location: 'api/settings/holidays/[id]',
      type: 'delete-holiday',
    })
    return NextResponse.json({ error: 'Failed to delete holiday' }, { status: 500 })
  }
}
