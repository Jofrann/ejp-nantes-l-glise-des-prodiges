import { base44 } from "@/api/base44Client";
import { isAdmin, isBureauLike } from "./permissions";
import { canViewAllEJPData } from "./ejpAccess";
export async function workspaceLanding(user) {
  if (isAdmin(user)) return "/app/admin";
  if (isBureauLike(user) && canViewAllEJPData(user)) return "/app/pilotage";
  try {
    const { data } = await base44.functions.invoke("getFijWorkspace");
    if (data.access?.coordination)
      return "/app/responsabilites/fij-coordination";
    if (data.permissions?.edit_members && data.fijs?.length)
      return "/app/responsabilites/fij-pilote";
    if (
      data.fijs?.some(
        (f) =>
          f.pilot_user_id === user.id ||
          f.copilot_user_id === user.id ||
          (!f.canonical_team && (f.co_pilot_user_ids || []).includes(user.id)),
      )
    )
      return "/app/responsabilites/fij-pilote";
  } catch {
    /* Les comptes sans espace FIJ configuré n'affichent pas l'ancien bureau STAR. */
  }
  return "/app";
}
