import { hashPassword } from "@/lib/server/auth"
import { HttpError, json, readJson, route } from "@/lib/server/http"
import { User } from "@/lib/server/models"
import { countByOwner, userAdminDTO } from "@/lib/server/users"
import { userCreateSchema } from "@/lib/server/validators"

/** Every account, the admin first. */
export const GET = route(
  async (_req, _ctx, admin) => {
    const [users, notes, skills] = await Promise.all([
      User.find({}, { username: 1, role: 1, createdAt: 1, lastLoginAt: 1 }).sort({ role: 1, createdAt: 1 }).lean(),
      countByOwner("notes"),
      countByOwner("skills"),
    ])
    return json(users.map((u) => userAdminDTO(u, admin, notes, skills)))
  },
  { auth: "admin" },
)

/** Creates an account with the ID and password the admin chose. */
export const POST = route(
  async (req, _ctx, admin) => {
    const { username, password } = await readJson(req, userCreateSchema)
    try {
      const user = await User.create({ username, passwordHash: await hashPassword(password), role: "user" })
      return json(userAdminDTO(user.toObject(), admin), { status: 201 })
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new HttpError(409, `The user ID “${username}” is already taken.`)
      throw err
    }
  },
  { auth: "admin" },
)
