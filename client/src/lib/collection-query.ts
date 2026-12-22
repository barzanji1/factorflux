import { keepPreviousData } from '@tanstack/react-query';
import { DEFAULT_PAGE_SIZE } from '../../../shared/pagination';
import { RECORD_INTENT_HEADER } from './record-query';

export type StaffScope = { id: string | number; role: string };
type List = '/api/invoices' | '/api/clients' | '/api/brokers';
type Filters = { page?: number; q?: string; processor?: string; loadType?: string; status?: string; paymentTerms?: string; creditGrade?: string; creditSort?: string };

/** Intent and mounted readers share one canonical request, including the viewer. */
export function collectionQuery<T>(endpoint: List, viewer: StaffScope | null | undefined, filters: Filters = {}, intent = false) {
  const params = new URLSearchParams({page: String(filters.page ?? 1), limit: String(DEFAULT_PAGE_SIZE), q: filters.q ?? ''});
  if (endpoint === '/api/invoices') {
    params.set('loadType', filters.loadType === 'all' ? '' : filters.loadType ?? '');
    params.set('status', filters.status ?? '');
  } else {
    if (filters.status) params.set('status', filters.status);
    if (filters.paymentTerms) params.set('paymentTerms', filters.paymentTerms);
    const processor = filters.processor ?? (viewer?.role === 'admin' || viewer?.role === 'manager' ? 'all' : 'me');
    if (processor === 'me') params.set('processor', 'me');
    if (filters.creditGrade && filters.creditGrade !== 'all') params.set('creditGrade', filters.creditGrade);
    if (filters.creditSort && filters.creditSort !== 'none') params.set('creditSort', filters.creditSort);
  }
  const search = params.toString();
  return {
    queryKey: [endpoint, 'list', viewer?.id, viewer?.role, search] as const,
    enabled: !!viewer?.id,
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    placeholderData: keepPreviousData,
    queryFn: async ({signal}: {signal: AbortSignal}): Promise<T> => {
      const response = await fetch(`${endpoint}?${search}`, {
        signal, credentials: 'include', headers: intent ? { [RECORD_INTENT_HEADER]: '1' } : undefined,
      });
      if (!response.ok) throw new Error(`List request failed (${response.status})`);
      return response.json();
    },
  };
}
