import { store } from '@/data';
import type { RedistributionRequest, SurplusListing, TransferRecord, UUID } from '@/types/domain';

export const redistributionService = {
  listings(): Promise<SurplusListing[]> {
    return store.select('surplus_listings', { order: { column: 'listed_at', ascending: false } });
  },
  requests(): Promise<RedistributionRequest[]> {
    return store.select('redistribution_requests', { order: { column: 'created_at', ascending: false } });
  },
  transfers(): Promise<TransferRecord[]> {
    return store.select('transfer_records', { order: { column: 'dispatched_at', ascending: false } });
  },
  createListing(batchId: UUID, quantity: number, notes?: string) {
    return store.rpc<string>('create_surplus_listing', { p_batch_id: batchId, p_quantity: quantity, p_notes: notes ?? null });
  },
  withdrawListing(id: UUID) {
    return store.rpc<null>('withdraw_surplus_listing', { p_listing_id: id });
  },
  request(listingId: UUID, quantity: number, reason: string) {
    return store.rpc<string>('request_redistribution', { p_listing_id: listingId, p_quantity: quantity, p_reason: reason });
  },
  review(requestId: UUID, approve: boolean, opts: { quantity?: number; notes?: string; regulatoryConfirmation?: boolean } = {}) {
    return store.rpc<null>('review_redistribution_request', {
      p_request_id: requestId, p_approve: approve, p_quantity_approved: opts.quantity ?? null,
      p_notes: opts.notes ?? null, p_regulatory_confirmation: opts.regulatoryConfirmation ?? false,
    });
  },
  cancel(requestId: UUID) {
    return store.rpc<null>('cancel_redistribution_request', { p_request_id: requestId });
  },
  dispatch(requestId: UUID, notes?: string) {
    return store.rpc<string>('dispatch_transfer', { p_request_id: requestId, p_notes: notes ?? null });
  },
  receive(transferId: UUID, condition: 'good' | 'damaged', notes?: string) {
    return store.rpc<string>('receive_transfer', { p_transfer_id: transferId, p_condition: condition, p_notes: notes ?? null });
  },
};
