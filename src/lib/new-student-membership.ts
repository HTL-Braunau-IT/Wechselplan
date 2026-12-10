import { isCombinedClass } from '@/lib/combined-classes'
import { resolveSchoolYearId } from '@/lib/school-year'

/**
 * The nested `classMemberships` write for a student created by hand.
 *
 * `Student.classId` alone is not enough: the Notenliste and every other
 * year-scoped roster read `ClassMembership`, so a student without a row shows up
 * in the Wechselplan's groups but never in a teacher's Notenliste. Directory
 * sync writes the row itself; every manual create must spread this in.
 *
 * Empty when there is nothing valid to write: no class, no school year, or a
 * combined class, which never holds students of its own.
 */
export async function newStudentMembership(classId: unknown, rawSchoolYearId?: unknown) {
  const id = classId == null || classId === '' ? NaN : Number(classId)
  if (!Number.isInteger(id) || (await isCombinedClass(id))) return {}
  const schoolYearId = await resolveSchoolYearId(rawSchoolYearId)
  if (schoolYearId == null) return {}
  return { classMemberships: { create: { classId: id, schoolYearId } } }
}
