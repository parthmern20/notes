import type { SessionUser } from "./auth"
import { Note, Skill, type UserDoc } from "./models"
import type { UserAdminDTO } from "@/lib/types"

export type OwnerCounts = Map<string, number>

/** How many notes (or skills) each account has. */
export async function countByOwner(model: "notes" | "skills"): Promise<OwnerCounts> {
  const group = [{ $group: { _id: "$ownerId", n: { $sum: 1 } } }]
  const rows = model === "notes" ? await Note.aggregate<{ _id: unknown; n: number }>(group) : await Skill.aggregate<{ _id: unknown; n: number }>(group)
  return new Map(rows.map((r) => [String(r._id), r.n]))
}

export function userAdminDTO(
  u: Pick<UserDoc, "_id" | "username" | "role" | "createdAt" | "lastLoginAt">,
  admin: SessionUser,
  notes: OwnerCounts = new Map(),
  skills: OwnerCounts = new Map(),
): UserAdminDTO {
  const id = String(u._id)
  return {
    id,
    username: u.username,
    role: u.role,
    createdAt: u.createdAt.toISOString(),
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    notes: notes.get(id) ?? 0,
    skills: skills.get(id) ?? 0,
    you: admin.id.equals(u._id),
  }
}
