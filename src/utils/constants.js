export const ROLES = Object.freeze({
  SUPER_ADMIN: 'super_admin',
  DEPARTMENT: 'department',
  ENGINEER: 'engineer',
  FIELD_SURVEYOR: 'field_surveyor',
  APPLICANT: 'applicant',
  ELECTRICITY_DEPARTMENT: 'department',
})

export const ROLE_WORKSPACE_PATHS = Object.freeze({
  [ROLES.SUPER_ADMIN]: '/super-admin',
  [ROLES.DEPARTMENT]: '/department',
  [ROLES.ENGINEER]: '/engineer',
  [ROLES.FIELD_SURVEYOR]: '/surveyor',
})