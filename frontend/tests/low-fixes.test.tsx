import React from 'react';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import PostRead from '../src/pages/PostRead';
import { apiFetch, getPost } from '../src/services/api';
import { responseError } from '../src/services/http-error';
import { THEME_STORAGE_KEY, useDarkMode } from '../src/theme';

vi.mock('../src/services/api', () => ({ apiFetch: vi.fn(async () => new Response('{}')), getPost: vi.fn(), getPosts: vi.fn(async () => []) }));
vi.mock('framer-motion', () => ({ useScroll: () => ({ scrollYProgress: 0 }), useSpring: () => 0, motion: new Proxy({}, { get: (_target, tag: string) => (props: Record<string, unknown>) => React.createElement(tag, Object.fromEntries(Object.entries(props).filter(([key]) => !['style', 'initial', 'animate', 'whileInView', 'whileHover', 'viewport', 'transition'].includes(key)))) }) }));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); document.documentElement.classList.remove('dark'); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.mocked(apiFetch).mockClear(); });

it('reads API, validation and non-JSON error bodies without throwing a parse error', async () => {
  await expect(responseError(new Response('{"message":"Category exists"}', { status: 409 }), 'Failed')).resolves.toHaveProperty('message', 'Category exists');
  await expect(responseError(new Response('{"message":["email must be an email","email should not be empty"]}', { status: 400 }), 'Failed'))
    .resolves.toHaveProperty('message', 'email must be an email email should not be empty');
  await expect(responseError(new Response('<html>502 Bad Gateway</html>', { status: 502 }), 'Failed')).resolves.toHaveProperty('message', 'Failed');
  await expect(responseError(new Response('', { status: 500 }), 'Failed')).resolves.toHaveProperty('message', 'Failed');
});

it('remembers the chosen theme for the next visit', () => {
  const { result } = renderHook(() => useDarkMode());
  expect(result.current[0]).toBe(false);
  act(() => result.current[1]());
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  act(() => result.current[1]());
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
});

it('counts one view per article per browser session', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.mocked(getPost).mockResolvedValue({ id: 'p', slug: 'p', title: 'Story', content: '<p>Body</p>', createdAt: '2026-10-20T00:00:00Z' } as never);
  const views = () => vi.mocked(apiFetch).mock.calls.filter(([path]) => path === '/posts/p/view');
  for (let visit = 0; visit < 2; visit++) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/posts/p']}><Routes><Route path="/posts/:slug" element={<PostRead />} /></Routes></MemoryRouter></QueryClientProvider>);
    await screen.findByRole('heading', { name: 'Story' });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    cleanup();
  }
  expect(views()).toHaveLength(1);
});
