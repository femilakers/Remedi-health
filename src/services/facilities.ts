import { store } from '@/data';
import type { AuditLog, Facility, FacilityMembership, PlatformStats, Profile, UUID, VerificationStatus } from '@/types/domain';

export interface FacilityInput {
  name: string;
  facility_type: Facility['facility_type'];
  state: string;
  lga?: string;
  address?: string;
  license_number?: string;
  contact_email?: string;
  contact_phone?: string;
}

export const facilityService = {
  list(): Promise<Facility[]> {
    return store.select('facilities', { order: { column: 'name' } });
  },

  get(id: UUID) {
    return store.get('facilities', id);
  },

  register(input: FacilityInput) {
    return store.rpc<string>('register_facility', {
      p_name: input.name, p_type: input.facility_type, p_state: input.state, p_lga: input.lga ?? null,
      p_address: input.address ?? null, p_license: input.license_number ?? null, p_email: input.contact_email ?? null,
      p_phone: input.contact_phone ?? null,
    });
  },

  update(id: UUID, patch: Partial<Pick<Facility, 'name' | 'lga' | 'address' | 'license_number' | 'contact_email' | 'contact_phone'>>) {
    return store.update('facilities', id, patch);
  },

  requestMembership(code: string, role: 'pharmacist' | 'facility_staff' | 'clinical_reviewer') {
    return store.rpc<string>('request_membership', { p_facility_code: code, p_role: role });
  },

  myMemberships(userId: UUID): Promise<FacilityMembership[]> {
    return store.select('facility_memberships', { eq: { user_id: userId }, order: { column: 'created_at', ascending: false } });
  },

  memberships(facilityId: UUID): Promise<FacilityMembership[]> {
    return store.select('facility_memberships', { eq: { facility_id: facilityId }, order: { column: 'created_at', ascending: false } });
  },

  decideMembership(id: UUID, approve: boolean) {
    return store.rpc<null>('decide_membership', { p_membership_id: id, p_approve: approve });
  },

  setVerification(id: UUID, status: VerificationStatus, note?: string) {
    return store.rpc<null>('set_facility_verification', { p_facility_id: id, p_status: status, p_note: note ?? null });
  },

  stats() {
    return store.rpc<PlatformStats>('platform_stats');
  },

  profiles(): Promise<Profile[]> {
    return store.select('profiles', { order: { column: 'full_name' } });
  },

  getProfile(id: UUID) {
    return store.get('profiles', id);
  },

  updateProfile(id: UUID, patch: Pick<Profile, 'full_name' | 'professional_reg_number'>) {
    return store.update('profiles', id, patch);
  },

  auditLogs(limit = 300): Promise<AuditLog[]> {
    return store.select('audit_logs', { order: { column: 'created_at', ascending: false }, limit });
  },
};
