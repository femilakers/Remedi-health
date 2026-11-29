import type { AppRole } from '@/types/domain';

/** Capabilities checked in the UI. The database enforces the same rules (RLS + RPC checks). */
export type Capability =
  | 'inventory.view'
  | 'inventory.edit'
  | 'inventory.delete'
  | 'stock.receive_dispense'
  | 'stock.adjust_dispose'
  | 'batch.set_status'
  | 'forecast.generate'
  | 'redistribution.list'
  | 'redistribution.request'
  | 'redistribution.review'
  | 'transfer.manage'
  | 'reports.submit'
  | 'reports.review'
  | 'maternal.submit_review'
  | 'maternal.review'
  | 'maternal.edit_references'
  | 'facility.manage_members'
  | 'facility.verify'
  | 'audit.view';

const MATRIX: Record<Capability, AppRole[]> = {
  'inventory.view': ['hospital_admin', 'pharmacist', 'facility_staff', 'clinical_reviewer'],
  'inventory.edit': ['hospital_admin', 'pharmacist'],
  'inventory.delete': ['hospital_admin'],
  'stock.receive_dispense': ['hospital_admin', 'pharmacist', 'facility_staff'],
  'stock.adjust_dispose': ['hospital_admin', 'pharmacist'],
  'batch.set_status': ['hospital_admin', 'pharmacist'],
  'forecast.generate': ['hospital_admin', 'pharmacist'],
  'redistribution.list': ['hospital_admin', 'pharmacist'],
  'redistribution.request': ['hospital_admin', 'pharmacist'],
  'redistribution.review': ['hospital_admin', 'pharmacist'],
  'transfer.manage': ['hospital_admin', 'pharmacist'],
  'reports.submit': ['hospital_admin', 'pharmacist', 'facility_staff', 'clinical_reviewer'],
  'reports.review': ['platform_admin', 'clinical_reviewer'],
  'maternal.submit_review': ['hospital_admin', 'pharmacist', 'facility_staff', 'clinical_reviewer'],
  'maternal.review': ['platform_admin', 'clinical_reviewer'],
  'maternal.edit_references': ['platform_admin', 'clinical_reviewer'],
  'facility.manage_members': ['hospital_admin', 'platform_admin'],
  'facility.verify': ['platform_admin'],
  'audit.view': ['platform_admin', 'hospital_admin'],
};

export function can(role: AppRole | null | undefined, capability: Capability): boolean {
  if (!role) return false;
  return MATRIX[capability].includes(role);
}

export const ROLE_LABELS: Record<AppRole, string> = {
  platform_admin: 'Platform Administrator',
  hospital_admin: 'Hospital Administrator',
  pharmacist: 'Pharmacist',
  facility_staff: 'Healthcare Facility Staff',
  clinical_reviewer: 'Authorized Clinical Reviewer',
};
