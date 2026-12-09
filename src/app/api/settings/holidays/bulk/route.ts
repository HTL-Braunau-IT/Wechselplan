import { NextResponse } from 'next/server'
import { db } from '@/server/db'
import { captureError } from '@/lib/sentry'
import { denyUnlessAccess } from '@/lib/api-guard'
import { holidayRangeError } from '@/lib/date-range'
import { syncPlansQuietly } from '@/lib/holiday-plan-sync'

/**
 * Most holidays one request may create. A school year has a dozen or two; the
 * cap keeps one request from writing (and re-checking every plan against) an
 * unbounded list.
 */
const MAX_BULK_HOLIDAYS = 200

/**
 * Handles bulk creation of school holidays from a POST request.
 *
 * Expects a JSON array of holiday objects, each with `name`, `startDate`, and `endDate` fields. Returns the created holiday records on success, or an error response if validation fails or an internal error occurs.
 *
 * @returns A JSON response containing the created holiday records, or an error message with the appropriate HTTP status code.
 */
export async function POST(request: Request) {
  const denied = await denyUnlessAccess('staff')
  if (denied) return denied

  try {
    const holidays = (await request.json()) as Array<{
      name: string
      startDate: string
      endDate: string
    }>

    if (!Array.isArray(holidays) || holidays.length === 0) {
      return NextResponse.json({ error: 'Invalid holidays data' }, { status: 400 })
    }
    if (holidays.length > MAX_BULK_HOLIDAYS) {
      return NextResponse.json(
        { error: `Too many holidays: at most ${MAX_BULK_HOLIDAYS} per request` },
        { status: 400 },
      )
    }

    for (const holiday of holidays) {
      const invalid = holidayRangeError(holiday.startDate, holiday.endDate)
      if (invalid) {
        return NextResponse.json({ error: `${holiday.name}: ${invalid}` }, { status: 400 })
      }
    }

    // Create all holidays in a transaction
    const createdHolidays = await db.$transaction(
      holidays.map(holiday =>
        db.schoolHoliday.create({
          data: {
            name: holiday.name,
            startDate: new Date(holiday.startDate),
            endDate: new Date(holiday.endDate),
          },
        }),
      ),
    )

    // Saved plans keep the holidays they were computed with; re-check them.
    await syncPlansQuietly(createdHolidays, error =>
      captureError(error, { location: 'api/settings/holidays/bulk', type: 'holiday-plan-sync' }),
    )
    return NextResponse.json(createdHolidays)
  } catch (error) {
    captureError(error, {
      location: 'api/settings/holidays/bulk',
      type: 'save-holidays',
    })
    return NextResponse.json({ error: 'Failed to save holidays' }, { status: 500 })
  }
}
