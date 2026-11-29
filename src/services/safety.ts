import { store } from '@/data';
import type {
  AdrReport, InteractionFlag, MaternalSafetyReference, MedicationReview, PregnancyStage, QualityReport, ReportFollowup,
  ReportStatus, UUID,
} from '@/types/domain';

export type ReferenceInput = Pick<
  MaternalSafetyReference,
  'generic_name' | 'drug_class' | 'summary' | 'pregnancy_considerations' | 'lactation_considerations' | 'evidence_status' |
  'source_title' | 'source_publisher' | 'source_url' | 'review_status'
>;

export const maternalService = {
  references(): Promise<MaternalSafetyReference[]> {
    return store.select('maternal_safety_references', { order: { column: 'generic_name' } });
  },
  interactionFlags(): Promise<InteractionFlag[]> {
    return store.select('medication_interaction_flags', { order: { column: 'drug_a' } });
  },
  saveReference(input: ReferenceInput, reviewerId: UUID, id?: UUID) {
    const patch = {
      ...input,
      generic_name: input.generic_name.trim().toLowerCase(),
      last_reviewed_at: input.review_status === 'approved' ? new Date().toISOString().slice(0, 10) : null,
      reviewed_by: input.review_status === 'approved' ? reviewerId : null,
    };
    return id ? store.update('maternal_safety_references', id, patch) : store.insert('maternal_safety_references', patch);
  },
  reviews(): Promise<MedicationReview[]> {
    return store.select('medication_reviews', { order: { column: 'created_at', ascending: false } });
  },
  submitReview(facilityId: UUID, input: { medicine_names: string[]; pregnancy_stage: PregnancyStage; lactating: boolean; concern: string; priority: 'routine' | 'urgent' }) {
    return store.insert('medication_reviews', { ...input, facility_id: facilityId });
  },
  decideReview(id: UUID, status: 'under_review' | 'info_required' | 'completed', notes: string) {
    return store.rpc<null>('review_medication_record', { p_review_id: id, p_status: status, p_notes: notes });
  },
};

export type QualityInput = Pick<QualityReport, 'category' | 'medicine_name' | 'batch_number' | 'manufacturer' | 'batch_id' | 'quantity_affected' | 'description'>;
export type AdrInput = Pick<AdrReport, 'medicine_name' | 'batch_number' | 'manufacturer' | 'reaction_description' | 'onset_date' | 'severity' | 'outcome' | 'patient_age_group' | 'pregnancy_related'>;

export const qualityService = {
  qualityReports(): Promise<QualityReport[]> {
    return store.select('quality_reports', { order: { column: 'created_at', ascending: false } });
  },
  adrReports(): Promise<AdrReport[]> {
    return store.select('adr_reports', { order: { column: 'created_at', ascending: false } });
  },
  followups(kind: 'quality' | 'adr', reportId: UUID): Promise<ReportFollowup[]> {
    return store.select('report_followups', { eq: { report_kind: kind, report_id: reportId }, order: { column: 'created_at' } });
  },
  submitQuality(facilityId: UUID, input: QualityInput) {
    return store.insert('quality_reports', { ...input, facility_id: facilityId });
  },
  submitAdr(facilityId: UUID, input: AdrInput) {
    return store.insert('adr_reports', { ...input, facility_id: facilityId });
  },
  updateStatus(kind: 'quality' | 'adr', id: UUID, status: ReportStatus, note: string, escalate = false) {
    return store.rpc<null>('update_report_status', { p_kind: kind, p_report_id: id, p_status: status, p_note: note, p_escalate_nafdac: escalate });
  },
  addFollowup(kind: 'quality' | 'adr', id: UUID, note: string) {
    return store.rpc<null>('add_report_followup', { p_kind: kind, p_report_id: id, p_note: note });
  },
};
