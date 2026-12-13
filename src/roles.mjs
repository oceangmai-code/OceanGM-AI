export const ROLES = ["admin", "member", "tester"];

export const ROLE_LABELS = {
  admin: "Admin",
  member: "Member",
  tester: "Data tester",
};

// What each access level may do. The console reads this from /v1/me so the
// UI and the API cannot drift apart, and the server enforces it per route.
export const ROLE_PERMISSIONS = {
  admin: {
    manageKeys: true,
    manageAccessLinks: true,
    manageProviders: true,
    viewAllUsage: true,
    viewOwnRequests: true,
    runContractTests: true,
    switchAccess: true,
  },
  tester: {
    manageKeys: false,
    manageAccessLinks: false,
    manageProviders: false,
    viewAllUsage: false,
    viewOwnRequests: true,
    runContractTests: true,
    switchAccess: false,
  },
  member: {
    manageKeys: false,
    manageAccessLinks: false,
    manageProviders: false,
    viewAllUsage: false,
    viewOwnRequests: true,
    runContractTests: false,
    switchAccess: false,
  },
};

// Access levels a credential may preview in the console, highest first.
export const ROLE_LEVELS = {
  admin: ["admin", "member", "tester"],
  tester: ["tester", "member"],
  member: ["member"],
};

export function normalizeRole(value) {
  const role = String(value == null ? "" : value).trim().toLowerCase().replace(/[_\s]+/g, "-");
  if (role === "admin") return "admin";
  if (role === "tester" || role === "data-tester" || role === "data") return "tester";
  return "member";
}

export function roleLabel(value) {
  return ROLE_LABELS[normalizeRole(value)];
}

export function defaultRpm(value) {
  const role = normalizeRole(value);
  if (role === "admin") return 240;
  if (role === "tester") return 120;
  return 60;
}
