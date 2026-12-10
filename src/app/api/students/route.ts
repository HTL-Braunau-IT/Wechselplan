import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { captureError } from '@/lib/sentry'
import { normalizeUsername } from '@/lib/username'
import { denyUnlessAccess } from '@/lib/api-guard'
import { resolveMemberClassIds } from '@/lib/combined-classes'
import { newStudentMembership } from '@/lib/new-student-membership'

interface CreateStudentRequest {
  firstName: string
  lastName: string
  username: string
  className: string
  /** Year the student joins the class in; defaults to the current one. */
  schoolYearId?: number
}

/**
 * Retrieves all students belonging to a specified class.
 *
 * Expects a `class` query parameter in the request URL. Returns a JSON array of students ordered by last name and first name. Responds with a 400 error if the `class` parameter is missing, or a 500 error if the database query fails.
 *
 * @returns A JSON response containing the list of students or an error message.
 */
export async function GET(request: Request) {
  const denied = await denyUnlessAccess('staff')
  if (denied) return denied

  const { searchParams } = new URL(request.url)
  const className = searchParams.get('class')

  if (!className) {
    return NextResponse.json({ error: 'Class parameter is required' }, { status: 400 })
  }

  try {
    // A combined class resolves to the union of its member classes' students;
    // a normal class resolves to itself. Students always keep their real class
    // and username — provenance comes from each student's real class name, not
    // from any username prefix.
    const classRecord = await prisma.class.findUnique({
      where: { name: className },
      select: { id: true, isCombined: true },
    })

    if (!classRecord) {
      return NextResponse.json([])
    }

    const rosterClassIds = await resolveMemberClassIds(classRecord.id)

    const students = await prisma.student.findMany({
      where: {
        classId: { in: rosterClassIds },
      },
      include: {
        class: {
          select: {
            name: true,
          },
        },
      },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
    })

    const processedStudents = students
      .map(student => {
        // Ensure we have valid student data
        if (!student?.id) {
          console.warn('Invalid student data:', student)
          return null
        }

        const studentData: {
          id: number
          firstName: string
          lastName: string
          class: string
          username: string
          originalClass?: string
        } = {
          id: student.id,
          firstName: student.firstName ?? '',
          lastName: student.lastName ?? '',
          class: student.class?.name ?? 'Unknown',
          username: student.username ?? '',
        }

        // For a combined class, surface which real class each student belongs to.
        if (classRecord.isCombined) {
          studentData.originalClass = student.class?.name ?? undefined
        }

        return studentData
      })
      .filter(Boolean) // Remove any null entries

    return NextResponse.json(processedStudents)
  } catch (error) {
    console.error('Error in students API:', error)
    captureError(error, {
      location: 'api/students',
      type: 'fetch-students',
      extra: {
        searchParams: Object.fromEntries(searchParams),
      },
    })
    return NextResponse.json({ error: 'Failed to fetch students' }, { status: 500 })
  }
}

/**
 * Handles HTTP POST requests to create a new student record.
 *
 * Expects a JSON body containing `firstName`, `lastName`, `username`, and `className`. Validates required fields, ensures the username is unique, and associates the student with an existing class, including its membership for the school year. Returns the created student as a JSON response, or an error response with an appropriate status code if validation fails or an error occurs.
 */
export async function POST(request: Request) {
  const denied = await denyUnlessAccess('staff')
  if (denied) return denied

  let requestBody: CreateStudentRequest = {
    firstName: '',
    lastName: '',
    username: '',
    className: '',
  }
  try {
    requestBody = await request.json()
    const { firstName, lastName, username: rawUsername, className, schoolYearId } = requestBody

    if (!firstName || !lastName || !rawUsername || !className) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }
    const username = normalizeUsername(rawUsername)
    if (!username) {
      return NextResponse.json({ error: 'Username is required' }, { status: 400 })
    }

    // Check if username already exists
    const existingStudent = await prisma.student.findUnique({
      where: { username },
    })

    if (existingStudent) {
      return NextResponse.json({ error: 'Username already exists' }, { status: 400 })
    }

    // Get the class ID from the class name
    const classRecord = await prisma.class.findUnique({
      where: { name: className },
    })

    if (!classRecord) {
      return NextResponse.json({ error: 'Class not found' }, { status: 404 })
    }

    // Students live in real classes only; one filed under a combined class would
    // appear in no roster at all.
    if (classRecord.isCombined) {
      return NextResponse.json(
        { error: 'Students cannot be added to a combined class' },
        { status: 400 },
      )
    }

    // Create the new student
    const student = await prisma.student.create({
      data: {
        firstName,
        lastName,
        username,
        classId: classRecord.id,
        ...(await newStudentMembership(classRecord.id, schoolYearId)),
      },
    })

    return NextResponse.json(student)
  } catch (error) {
    captureError(error, {
      location: 'api/students',
      type: 'create-students',
      extra: {
        requestBody,
      },
    })
    return NextResponse.json({ error: 'Failed to create student' }, { status: 500 })
  }
}
