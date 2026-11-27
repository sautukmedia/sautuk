import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import CategoriesTagsManager from '../src/pages/admin/CategoriesTagsManager';
import { apiFetch } from '../src/services/api';

vi.mock('../src/services/api', () => ({ apiFetch: vi.fn() }));

const inUse = 'इस श्रेणी में 2 प्रकाशित लेख हैं। श्रेणी हटाने से पहले उन लेखों को किसी अन्य श्रेणी में ले जाएँ।';
const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data }) as Response;
const deletes = () => vi.mocked(apiFetch).mock.calls.filter(([, options]) => options?.method === 'DELETE');

beforeEach(() => {
  vi.mocked(apiFetch).mockImplementation(async (path, options) => {
    if (options?.method === 'DELETE') return json({ statusCode: 409, message: inUse }, 409);
    if (path === '/categories') return json([{ id: 'cat', name: 'Politics', slug: 'politics' }]);
    return json([{ id: 'tag', name: 'Elections', slug: 'elections' }]);
  });
});
afterEach(() => { cleanup(); vi.mocked(apiFetch).mockReset(); });

function renderManager() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={client}><CategoriesTagsManager /></QueryClientProvider>);
}

it('asks before deleting a category and sends nothing when cancelled', async () => {
  renderManager();
  fireEvent.click(await screen.findByRole('button', { name: 'श्रेणी "Politics" हटाएँ' }));
  expect(screen.getByRole('dialog', { name: 'श्रेणी हटाएँ?' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'रद्द करें (Cancel)' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(deletes()).toHaveLength(0);
});

it('shows why a category used by published articles cannot be deleted', async () => {
  renderManager();
  fireEvent.click(await screen.findByRole('button', { name: 'श्रेणी "Politics" हटाएँ' }));
  fireEvent.click(screen.getByRole('button', { name: 'हां, हटाएं (Delete)' }));
  await waitFor(() => expect(screen.getByText(inUse)).toBeTruthy());
  expect(deletes()).toEqual([['/categories/cat', { method: 'DELETE' }]]);
});

it('asks before deleting a tag', async () => {
  renderManager();
  fireEvent.click(await screen.findByRole('button', { name: 'टैग "Elections" हटाएँ' }));
  expect(screen.getByRole('dialog', { name: 'टैग हटाएँ?' })).toBeTruthy();
  expect(deletes()).toHaveLength(0);
});
