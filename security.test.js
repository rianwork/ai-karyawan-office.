import test from "node:test";
import assert from "node:assert/strict";
import { ROLES, hasRole, canManageWorkspace, canReviewApproval, validEmail, validPassword } from "../src/security.js";

test("RBAC: Owner dapat mengelola dan meninjau approval",()=>{
 const owner={role:ROLES.OWNER};
 assert.equal(canManageWorkspace(owner),true);
 assert.equal(canReviewApproval(owner),true);
});
test("RBAC: Manager dapat mengelola tetapi tidak meninjau approval",()=>{
 const manager={role:ROLES.MANAGER};
 assert.equal(canManageWorkspace(manager),true);
 assert.equal(canReviewApproval(manager),false);
});
test("RBAC: Staff tidak dapat mengelola atau meninjau",()=>{
 const staff={role:ROLES.STAFF};
 assert.equal(canManageWorkspace(staff),false);
 assert.equal(canReviewApproval(staff),false);
});
test("Email dan password divalidasi",()=>{
 assert.equal(validEmail("owner@example.com"),true);
 assert.equal(validEmail("not-an-email"),false);
 assert.equal(validPassword("this-is-a-long-password"),true);
 assert.equal(validPassword("short"),false);
});
