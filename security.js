export const ROLES = Object.freeze({ OWNER: "Owner", MANAGER: "Manager", STAFF: "Staff" });
export function hasRole(user, allowedRoles) {
  return Boolean(user && allowedRoles.includes(user.role));
}
export function canManageWorkspace(user) {
  return hasRole(user, [ROLES.OWNER, ROLES.MANAGER]);
}
export function canReviewApproval(user) {
  return hasRole(user, [ROLES.OWNER]);
}
export function validEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}
export function validPassword(password) {
  return typeof password === "string" && password.length >= 12 && password.length <= 200;
}
