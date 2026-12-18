import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionQuery } from './collection-query';
import { prefetchStaffRoute } from './route-intent';
import { queryClient } from './queryClient';

const employee = { id: 'fixture-1', role: 'employee' };

test('collection cache separates viewer, role, page, processor and invoice status', () => {
  const key = collectionQuery('/api/clients', employee).queryKey;
  assert.equal(key.at(-1)?.includes('processor=me'), true);
  assert.notDeepEqual(key, collectionQuery('/api/clients', {...employee, id: 'fixture-2'}).queryKey);
  assert.notDeepEqual(key, collectionQuery('/api/clients', {...employee, role: 'manager'}).queryKey);
  assert.notDeepEqual(key, collectionQuery('/api/clients', employee, {processor:'all'}).queryKey);
  assert.notDeepEqual(key, collectionQuery('/api/clients', employee, {page:2}).queryKey);
  assert.notDeepEqual(collectionQuery('/api/invoices', employee, {status:'funded'}).queryKey,
    collectionQuery('/api/invoices', employee).queryKey);
});

test('authorized intent and page share one read; stale refresh retains rows and logout clears them', async () => {
  const original = globalThis.fetch;
  const opts = collectionQuery('/api/invoices', employee, {status:'funded', page:1, q:'', loadType:'all'});
  let reads = 0;
  try {
    globalThis.fetch = async (path, init) => {
      assert.match(String(path), /status=funded/);
      assert.equal(init?.credentials, 'include');
      return Response.json({version: ++reads});
    };
    await Promise.all([1,2].map(() => prefetchStaffRoute('/invoices?status=funded', employee)));
    assert.equal(reads, 1);
    assert.deepEqual(await queryClient.fetchQuery(opts), {version:1});
    await queryClient.invalidateQueries({queryKey: ['/api/invoices'], refetchType:'none'});
    const refresh = queryClient.fetchQuery(opts);
    assert.deepEqual(queryClient.getQueryData(opts.queryKey), {version:1});
    assert.deepEqual(await refresh, {version:2});
    queryClient.clear();
    assert.equal(queryClient.getQueryData(opts.queryKey), undefined);
  } finally { globalThis.fetch = original; queryClient.clear(); }
});
