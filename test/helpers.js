// Helpers for the Fiori draft flow via OData (same requests Fiori Elements sends).
export const base = '/odata/v4/planner'
const key = (ID, active) => `(ID=${ID},IsActiveEntity=${active})`

/** Creates a draft, optionally patches it, and activates it. Returns the activation response. */
export async function createActive({ POST }, entity, data) {
  const { data: draft } = await POST(`${base}/${entity}`, data)
  return POST(`${base}/${entity}${key(draft.ID, false)}/PlannerService.draftActivate`, {})
}

/** Edits an active record via draftEdit → PATCH → draftActivate. */
export async function editActive({ POST, PATCH }, entity, ID, changes) {
  await POST(`${base}/${entity}${key(ID, true)}/PlannerService.draftEdit`, { PreserveChanges: true })
  await PATCH(`${base}/${entity}${key(ID, false)}`, changes)
  return POST(`${base}/${entity}${key(ID, false)}/PlannerService.draftActivate`, {})
}

/** Discards a pending draft (cleanup after a failed activation). */
export function discardDraft({ DELETE }, entity, ID) {
  return DELETE(`${base}/${entity}${key(ID, false)}`)
}

export const activeKey = ID => key(ID, true)
export const draftKey = ID => key(ID, false)

/** Parses the sap-messages header (warnings returned with a successful request). */
export function sapMessages(response) {
  const raw = response.headers?.['sap-messages']
  return raw ? JSON.parse(raw) : []
}
